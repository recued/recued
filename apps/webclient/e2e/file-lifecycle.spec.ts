import { test, expect, type Browser, type BrowserContextOptions, type Locator, type Page, type Request } from '@playwright/test';
import { build } from 'esbuild';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { decodeUploadChunkFrame, remoteFileRecordId, type CloudFileSelection, type FileAttachmentSelection, type FileDownloadLinkCreated, type FileDownloadSetCreated, type UploadCreateRpcRequest } from '@recued/contracts';
import type { createFileLifecycleFixture as Factory } from './harness/file-lifecycle-backend.js';
import { showSecretLink } from './helpers/secret-link.js';

const setup = async (browser: Browser, fullApp = false, libraryCount = 0, savedListSupported = true, cloudUpdate = false,
  recipientDownloads = false, contextOptions?: BrowserContextOptions) => {
  const target = resolve(`node_modules/.cache/file-lifecycle-${crypto.randomUUID()}.mjs`);
  await mkdir(resolve(target, '..'), { recursive: true });
  await build({ entryPoints: [new URL('./harness/file-lifecycle-backend.ts', import.meta.url).pathname], outfile: target,
    bundle: true, platform: 'node', format: 'esm', packages: 'external', resolveExtensions: ['.ts', '.js', '.json'], logLevel: 'silent' });
  const { createFileLifecycleFixture } = await import(pathToFileURL(target).href) as { createFileLifecycleFixture: typeof Factory };
  const pages: Page[] = [];
  const fixture = await createFileLifecycleFixture({ emit: event => { for (const page of pages) void page.evaluate(event => {
    (window as unknown as { queueTestEvent?(e: unknown): void }).queueTestEvent?.(event);
  }, { ...event, cursor: Date.now() }).catch(() => {}); } }, false, cloudUpdate, { recipientDownloads });
  let fileId = fixture.fileId;
  if (cloudUpdate) {
    const cloud = fixture.cloudSource!, record_id = remoteFileRecordId('google.work.file', 'runbook');
    cloud.add('runbook', 'Runbook.txt', { mime_type: 'text/plain' });
    cloud.respond('Original cloud runbook.', 'text/plain');
    const selected = await fixture.rpc('data.file.attachments.remote.get', { record_id }) as CloudFileSelection;
    const imported = await fixture.rpc('data.file.attachments.import', { record_id, selection_revision: selected.selection_revision,
      import_id: crypto.randomUUID() }) as FileAttachmentSelection;
    fileId = imported.file_id;
  }
  for (let i = 1; i < libraryCount; i++) await fixture.files!.ingest({ filename: `Invoice ${String(i).padStart(3, '0')}.txt`,
    bytes: Buffer.from(`Invoice body ${i}`), mime_type: 'text/plain', origin: 'webclient_upload', source_id: `saved-test-${i}`, scan_status: 'clean' });
  const context = await browser.newContext(contextOptions);
  const calls: string[] = []; let loseAck = false, restoreSupport = true, failUsage = false;
  let downloadLinkPageSize: number | undefined, failSetRevoke = false;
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
      if (method === 'data.file.download_links.revoke_set' && failSetRevoke) {
        failSetRevoke = false;
        await route.fulfill({ json: { error: { code: 'unavailable', message: 'The server could not revoke this link. Try again.' } } });
        return;
      }
      let result = await fixture.rpc(method, method === 'data.file.download_links.list_active' && downloadLinkPageSize
        ? { ...args, limit: downloadLinkPageSize } : args ?? {});
      if (method === 'data.file.usage' && !restoreSupport && result && typeof result === 'object') {
        const legacy = { ...result }; Reflect.deleteProperty(legacy, 'can_restore'); result = legacy;
      }
      if (['data.file.mutate', 'data.file.rename'].includes(method) && loseAck) { loseAck = false; throw new Error('Acknowledgement lost'); }
      await route.fulfill({ json: { result } });
    } catch (error) { await route.fulfill({ json: { error: String(error) } }); }
  });
  const data = await context.newPage(); const chat = await context.newPage(); pages.push(data, chat);
  if (fullApp) {
    await data.addInitScript(recipientDownloads => {
      Object.assign(window, { __connectionsFixture: async (method: string, args: unknown) => {
        if (['collection.listInstances', 'collection.list', 'collection.get', 'data.file.usage', 'data.file.mutate', 'data.file.rename', 'data.file.versions.restore', 'data.file.versions.text', 'data.file.read', 'data.file.attachments.list', 'data.file.attachments.preview', 'data.file.attachments.convert', 'data.file.attachments.cloud_update', 'upload.create', 'upload.probe', 'upload.finalize', 'upload.delete'].includes(method)
          || method.startsWith('data.file.download_links.') || method.startsWith('reception.file_version_request.')
          || (recipientDownloads && method === 'collection.mail.list')) {
          const response = await fetch('/file-lifecycle-rpc', { method: 'POST', body: JSON.stringify({ method, args }) });
          const envelope = await response.json();
          return envelope.error ? { error: typeof envelope.error === 'string' ? { code: 'bad_request', message: envelope.error } : envelope.error } : envelope;
        }
        if (method === 'data.file.attachments.sources') return { result: { sources: [] } };
        return undefined;
      } });
    }, recipientDownloads);
    await data.goto(`/full-app-harness.html?journey=verification${libraryCount ? '#data/files' : `#data/files/record/received/${encodeURIComponent(fileId)}`}`);
    await data.waitForFunction(() => window.__app?.ready === true);
  } else {
    await data.goto(`/file-lifecycle-harness.html?file=${encodeURIComponent(fixture.fileId)}`);
    await expect(data.locator('body')).toHaveAttribute('data-ready', 'true');
  }
  await chat.goto('/chat-queue-harness.html');
  await expect(chat.locator('body')).toHaveAttribute('data-ready', 'true');
  return { data, chat, fileId, fixture, calls, loseAck: () => { loseAck = true; }, failUsage: () => { failUsage = true; },
    downloadLinkPageSize: (size: number) => { downloadLinkPageSize = size; },
    failSetRevoke: () => { failSetRevoke = true; },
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
const moreFileActions = (page: Page) => page.getByLabel('More file actions', { exact: true });
const openActiveFileLinks = async (page: Page) => {
  await moreFileActions(page).click();
  await page.getByRole('button', { name: 'Active download links', exact: true }).click();
};

const openUsage = async (page: Page) => { await page.getByRole('button', { name: 'Manage file', exact: true }).click();
  await expect(page.locator('[data-file-lifecycle]')).toContainText('1 message in 1 conversation'); };

const saveTextVersion = async (fixture: Awaited<ReturnType<typeof Factory>>, filename: string, text: string) => {
  const bytes = Buffer.from(text);
  const record_id = fixture.fileId;
  const files = fixture.files!;
  await files.updateLibraryFile!({
    record_id, revision: files.attachmentLifecycle!.preview(record_id).version_history!.revision, mode: 'add_version',
  }, { upload_id: crypto.randomUUID(), filename, mime_type: 'text/plain',
    content_hash: await fixture.blobs!.put(bytes), size_bytes: bytes.length }, () => {});
};

test('checks a saved cloud copy and saves the previewed update as a version of the same file', async ({ browser }) => {
  const f = await setup(browser, true, 0, true, true);
  try {
    await f.data.setViewportSize({ width: 390, height: 844 });
    const lifecycle = f.fixture.files!.attachmentLifecycle!;
    const original = lifecycle.preview(f.fileId).version_history!;
    await f.data.getByRole('button', { name: 'Manage file', exact: true }).click();
    const checkOriginal = async () => {
      await f.data.getByRole('button', { name: 'Update file', exact: true }).click();
      await f.data.getByRole('button', { name: 'Check original', exact: true }).click();
    };
    await checkOriginal();
    await expect(f.data.getByText('Already up to date.', { exact: true })).toBeVisible();
    expect(lifecycle.preview(f.fileId).version_history!.older).toEqual([]);

    const cloud = f.fixture.cloudSource!;
    cloud.add('runbook', 'Runbook.txt', { mime_type: 'text/plain', revision: 'v2' });
    cloud.respond('Revised cloud runbook.', 'text/plain');
    await checkOriginal();
    const dialog = f.data.getByRole('dialog', { name: 'Check original', exact: true });
    await expect(dialog.getByText('Revised cloud runbook.', { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(lifecycle.preview(f.fileId).version_history!.revision).toBe(original.revision);
    await f.data.getByRole('button', { name: 'Check original', exact: true }).click();
    await expect(dialog.getByText('Revised cloud runbook.', { exact: true })).toBeVisible();
    cloud.respond('A newer change after preview.', 'text/plain');
    await dialog.getByRole('button', { name: 'Save as new version', exact: true }).click();
    await expect(f.data.getByText('New file version saved.', { exact: true })).toBeVisible();
    await f.data.getByRole('button', { name: 'Version history', exact: true }).click();
    await expect(f.data.getByRole('region', { name: 'Version history', exact: true })).toContainText('Current · Runbook.txt');
    const history = lifecycle.preview(f.fileId).version_history!;
    expect(history.older).toHaveLength(1);
    expect(history.older[0]?.content_hash).toBe(original.current_content_hash);
    const body = await f.fixture.rpc('data.file.read', { record_id: f.fileId }) as { bytes_b64: string };
    expect(Buffer.from(body.bytes_b64, 'base64').toString()).toBe('Revised cloud runbook.');
    expect(cloud.downloads()).toBe(4);
  } finally { await f.close(); }
});

test('requests a new library version and reviews the upload against the changed current version', async ({ browser }) => {
  const f = await setup(browser, true);
  try {
    await f.data.setViewportSize({ width: 390, height: 844 });
    await openUsage(f.data);
    await f.data.getByRole('button', { name: 'Update file', exact: true }).click();
    await f.data.getByRole('button', { name: 'Request a new version', exact: true }).click();
    const request = f.data.getByRole('dialog', { name: 'Request a new version' });
    const sender = request.getByLabel('Your name or business, as the person you ask reads it');
    await request.getByRole('button', { name: 'Create upload link', exact: true }).click();
    await expect(sender).toBeFocused(); // The page behind the link says who asks, so an empty name creates none.
    await sender.fill('Kelvin Studio');
    await request.getByRole('button', { name: 'Create upload link', exact: true }).click();
    const link = request.getByLabel('One-time upload link');
    await showSecretLink(link, request.getByRole('button', { name: 'Show the link', exact: true }));
    await expect(link).toHaveValue(/^https:\/\/uploads\.example\.test\/reception\/drop\//);
    const endpointId = new URL(await link.inputValue()).pathname.split('/').at(-1)!;
    await f.fixture.receiveRequestedVersion(endpointId, 'Revised instructions from the supplier');
    const record_id = f.fixture.fileId;
    expect(await f.fixture.rpc('reception.file_version_request.get', { record_id })).toMatchObject({ sender_name: 'Kelvin Studio' });
    const lifecycle = f.fixture.files!.attachmentLifecycle!;
    await f.fixture.rpc('data.file.rename', { record_id, revision: lifecycle.preview(record_id).revision, filename: 'Current instructions.pdf' });
    // As the notice of its arrival opens it.
    await request.getByRole('button', { name: 'Close', exact: true }).click();
    await f.data.goto(`/full-app-harness.html?journey=notice#data/files/record/received/${encodeURIComponent(record_id)}/new-version`);
    const dialog = f.data.getByRole('dialog', { name: 'A new version has arrived' });
    await expect(dialog).toContainText('The library file changed since you requested the upload.');
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(f.data.getByRole('region', { name: 'File management' })).toContainText('A new version of this file has arrived.');
    await f.data.getByRole('button', { name: 'Look at the new version', exact: true }).click();
    await expect(dialog).toContainText('Current instructions.pdf');
    await dialog.getByRole('button', { name: 'Preview upload', exact: true }).click();
    const preview = f.data.getByRole('dialog', { name: 'File preview' });
    await expect(preview.getByLabel('File text')).toHaveText('Revised instructions from the supplier');
    await preview.getByRole('button', { name: 'Close preview', exact: true }).click();
    await dialog.getByRole('button', { name: 'Add as new version', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(f.data.locator('[data-file-lifecycle-notice]')).toHaveText('New file version saved.');
    await f.data.getByRole('button', { name: 'Version history', exact: true }).click();
    await expect(f.data.getByRole('region', { name: 'Version history', exact: true })).toContainText('Current instructions.pdf');
    expect((await f.fixture.files!.readBytes(record_id)).bytes.toString()).toBe('Revised instructions from the supplier');
  } finally { await f.close(); }
});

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

test('Saved files exposes browsing on a short phone and keeps the searched page through preview and download', async ({ browser }) => {
  const f = await setup(browser, true, 137, true, false, false, {
    viewport: { width: 390, height: 620 }, isMobile: true, hasTouch: true,
  });
  try {
    const search = f.data.getByRole('searchbox', { name: 'Search saved files' });
    const rows = f.data.locator('[data-collection-record]');
    await expect(rows).toHaveCount(30);
    await expect(search).toBeInViewport({ ratio: 1 });
    await expect(rows.nth(1)).toBeInViewport({ ratio: 1 });
    await search.fill('Invoice'); await f.data.getByRole('button', { name: 'Search files', exact: true }).tap();
    await expect(f.data.locator('[data-saved-file-status]')).toContainText('for “Invoice”');
    for (const count of [60, 90]) { await f.data.getByRole('button', { name: 'Load more files', exact: true }).click(); await expect(rows).toHaveCount(count); }
    const row = rows.nth(79); const id = (await row.getAttribute('data-collection-record'))!;
    const filename = f.fixture.files!.get(id)!.hot_fields.filename;
    const reads = f.calls.filter(method => method === 'data.file.attachments.list').length;
    await search.fill('Unsubmitted search');
    await row.scrollIntoViewIfNeeded(); await row.tap();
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

test('Files uploads from the picker and drop target and retains an in-flight upload when narrowed', async ({ browser }) => {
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
    await expect(dropTarget).toHaveText('Upload file');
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

test('creates a download link for an older version and revokes it after reopening File management', async ({ browser }) => {
  const f = await setup(browser, true);
  try {
    const id = f.fixture.fileId;
    const files = f.fixture.files!;
    const bytes = Buffer.from('a revised document');
    await files.updateLibraryFile!({
      record_id: id, revision: files.attachmentLifecycle!.preview(id).version_history!.revision, mode: 'add_version',
    }, {
      upload_id: crypto.randomUUID(), filename: 'Revised document.txt', mime_type: 'text/plain',
      content_hash: await f.fixture.blobs!.put(bytes), size_bytes: bytes.length,
    }, () => {});
    await f.data.setViewportSize({ width: 390, height: 560 });
    await openUsage(f.data);
    const openLinks = f.data.getByRole('button', { name: 'Download links', exact: true });
    await openLinks.click();
    const dialog = f.data.getByRole('dialog', { name: 'Download links' });
    const selected = files.attachmentLifecycle!.preview(id).version_history!.older[0]!;
    await dialog.getByLabel('File version').selectOption(selected.file_id);
    await dialog.getByLabel('Link expires in').selectOption('hour');
    await dialog.getByRole('button', { name: 'Create download link' }).click();
    await showSecretLink(dialog.getByRole('textbox', { name: 'Download link', exact: true }), dialog.getByRole('button', { name: 'Show the link', exact: true }));
    await expect(dialog.getByRole('textbox', { name: 'Download link', exact: true })).toHaveValue(/^https:\/\/downloads\.example\.test\/reception\/download\//);
    const active = dialog.getByRole('region', { name: 'Active download links' });
    await expect(active).toContainText('Attachment.pdf');
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(openLinks).toBeFocused();

    await openLinks.click();
    await expect(active).toContainText('Attachment.pdf');
    await active.getByRole('button', { name: 'Revoke link' }).click();
    await expect(dialog.getByRole('status')).toHaveText('Download link revoked.');
    await expect(active).toContainText('No active links for this file.');
  } finally { await f.close(); }
});

test('creates and verifies a Specific recipient download link on a phone', async ({ browser }) => {
  const f = await setup(browser, true, 0, true, false, true);
  const guestContext = await browser.newContext({ viewport: { width: 390, height: 560 }, ignoreHTTPSErrors: true });
  const forwardedContext = await browser.newContext({ ignoreHTTPSErrors: true });
  try {
    await f.fixture.serveDownloads();
    await f.data.setViewportSize({ width: 390, height: 560 });
    await openUsage(f.data);
    await f.data.getByRole('button', { name: 'Download links', exact: true }).click();
    const dialog = f.data.getByRole('dialog', { name: 'Download links', exact: true });
    await dialog.getByLabel('Who can download').selectOption('recipient');
    await dialog.getByLabel('Recipient email').fill('customer@example.test');
    const sender = dialog.getByLabel('Send code from');
    await expect(sender.getByRole('option')).toHaveCount(2);
    await sender.selectOption('work');
    const create = dialog.getByRole('button', { name: 'Create download link', exact: true });
    await expect(create).toBeInViewport();
    await create.click();
    const link = dialog.getByRole('textbox', { name: 'Download link', exact: true });
    await showSecretLink(link, dialog.getByRole('button', { name: 'Show the link', exact: true }));
    await expect(link).toHaveValue(/^https:\/\/127\.0\.0\.1:\d+\/reception\/download\//);
    const shared = await link.inputValue();
    expect(f.calls).toContain('data.file.download_links.create_recipient');
    expect(f.calls).not.toContain('data.file.download_links.create');

    const guest = await guestContext.newPage();
    await guest.goto(shared);
    await expect(guest.getByRole('heading', { name: 'Verify to download' })).toBeVisible();
    await expect(guest.locator('body')).not.toContainText('Attachment.pdf');
    await expect(guest.locator('body')).not.toContainText('customer@example.test');
    expect(f.fixture.deliveredCodes).toHaveLength(0);
    await guest.getByRole('button', { name: 'Email a code', exact: true }).click();
    await expect(guest.getByRole('status')).toHaveText('Code sent.');
    expect(f.fixture.deliveredCodes).toMatchObject([{ email: 'customer@example.test', sender: 'work' }]);
    await guest.getByLabel('Verification code', { exact: true }).fill(f.fixture.deliveredCodes[0]!.code);
    await guest.getByRole('button', { name: 'Verify code', exact: true }).click();
    await expect(guest.getByRole('heading', { name: 'Ready to download' })).toBeVisible();
    const downloadLink = guest.getByRole('link', { name: 'Download file', exact: true });
    const forwarded = await forwardedContext.newPage();
    await forwarded.goto(new URL((await downloadLink.getAttribute('href'))!, shared).href);
    await expect(forwarded.getByRole('heading', { name: 'Verify to download' })).toBeVisible();
    await expect(forwarded.getByRole('link', { name: 'Download file', exact: true })).toHaveCount(0);
    const [download] = await Promise.all([guest.waitForEvent('download'), downloadLink.click()]);
    expect(download.suggestedFilename()).toBe('Attachment.pdf');
    expect(await readFile((await download.path())!, 'utf8')).toBe('%PDF-original-file');

    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await f.data.goto('/full-app-harness.html?journey=verification#data/files');
    await openActiveFileLinks(f.data);
    const active = f.data.getByRole('dialog', { name: 'Active download links', exact: true });
    const row = active.getByRole('button', { name: /Attachment\.pdf Specific recipient/ });
    await row.click();
    const details = active.getByRole('region', { name: 'Selected download link', exact: true });
    await expect(details).toContainText('Specific recipient · customer@example.test · Verified');
    await expect(details).toContainText('1 verified download');
    const prepare = details.getByRole('button', { name: 'Prepare replacement' });
    await prepare.click();
    const replacement = f.data.getByRole('dialog', { name: 'Prepare replacement' });
    await expect(replacement.getByLabel('Who can download')).toBeDisabled();
    await expect(replacement.getByLabel('Who can download')).toHaveValue('recipient');
    await expect(replacement.getByLabel('Recipient email')).toHaveValue('customer@example.test');
    await expect(replacement.getByLabel('Recipient email')).not.toBeEditable();
    await replacement.getByLabel('Send code from').selectOption('work');
    await replacement.getByRole('button', { name: 'Create download link', exact: true }).click();
    const nextUrl = await showSecretLink(replacement.getByRole('textbox', { name: 'Download link', exact: true }),
      replacement.getByRole('button', { name: 'Show the link', exact: true }));
    expect(nextUrl).not.toBe(shared);
    await forwarded.goto(nextUrl);
    await expect(forwarded.getByRole('heading', { name: 'Verify to download' })).toBeVisible();
    await replacement.getByRole('button', { name: 'Revoke previous link' }).click();
    await expect(replacement.getByText('Download link revoked.', { exact: true })).toBeVisible();
    expect((await guest.goto(shared))?.status()).toBe(404);
    expect((await forwarded.goto(nextUrl))?.status()).toBe(200);
    await replacement.getByRole('button', { name: 'Close', exact: true }).click();
    await row.click();
    await expect(details).toContainText('Specific recipient · customer@example.test');
    await expect(details).not.toContainText('1 verified download');
    await details.getByRole('button', { name: 'Revoke link', exact: true }).click();
    await expect(row).toHaveCount(0);
    const ended = await forwarded.goto(nextUrl);
    expect(ended?.status()).toBe(404);
  } finally {
    await forwardedContext.close();
    await guestContext.close();
    await f.close();
  }
});

test('finds and revokes a saved file link without affecting another file’s download', async ({ browser, request }) => {
  const f = await setup(browser, true, 2);
  try {
    await f.data.setViewportSize({ width: 390, height: 560 });
    await f.fixture.serveDownloads();
    const files = f.fixture.files!;
    const first = f.fixture.fileId;
    const second = files.list({ platform: 'file', slug: 'received', limit: 10 })
      .find(row => row.hot_fields.filename === 'Invoice 001.txt')!.record_id;
    await saveTextVersion(f.fixture, 'Intermediate draft.txt', 'Private draft');
    await saveTextVersion(f.fixture, 'Revised document.txt', 'a revised document');
    const histories = [first, second].map(id => files.attachmentLifecycle!.preview(id).version_history!);
    const share = async (record_id: string, version: typeof histories[number]['current']) =>
      await f.fixture.rpc('data.file.download_links.create', {
        record_id, version_id: version.file_id, selection_revision: version.selection_revision,
        request_id: crypto.randomUUID(), lifetime: 'day',
      }) as FileDownloadLinkCreated;
    const older = await share(first, histories[0]!.older.find(file => file.filename === 'Attachment.pdf')!);
    const current = await share(second, histories[1]!.current);
    const original = await request.get(older.share_url);
    expect(original.ok()).toBe(true);
    expect(await original.text()).toBe('%PDF-original-file');

    const opener = moreFileActions(f.data);
    const dialog = f.data.getByRole('dialog', { name: 'Active download links', exact: true });
    const oldRow = dialog.getByRole('button', { name: /Revised document\.txt Older version/ });
    const currentRow = dialog.getByRole('button', { name: /Invoice 001\.txt Current version/ });
    const details = dialog.getByRole('region', { name: 'Selected download link', exact: true });
    await openActiveFileLinks(f.data);
    await expect(oldRow).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
    await oldRow.click();
    await expect(details).toContainText('Older version · Attachment.pdf');
    await expect(details).toContainText('Expires');
    await expect(details).toContainText(/1 completed download · Last /);
    await expect(oldRow).toContainText('Expires soon');
    const compare = details.getByRole('button', { name: 'Compare versions of Attachment.pdf' });
    await compare.click();
    const comparing = f.data.getByRole('dialog', { name: 'Compare versions', exact: true });
    await expect(comparing.getByLabel('Earlier version').locator('option:checked')).toContainText('Attachment.pdf');
    await expect(comparing.getByLabel('Later version').locator('option:checked')).toContainText('Revised document.txt');
    await f.data.keyboard.press('Escape');
    await expect(compare).toBeFocused();
    await f.data.keyboard.press('Escape');
    await expect(opener).toBeFocused();

    await openActiveFileLinks(f.data);
    await currentRow.click();
    await expect(details).toContainText('Current version');
    await expect(details).toContainText('No recorded downloads');
    await details.getByRole('button', { name: 'Open file', exact: true }).click();
    const fileHeading = f.data.getByRole('heading', { name: 'Invoice 001.txt', exact: true });
    await expect(fileHeading).toBeFocused();
    await expect(f.data).toHaveURL(new RegExp(`#data/files/record/received/${encodeURIComponent(second)}$`));
    await f.data.goBack();

    await openActiveFileLinks(f.data);
    await oldRow.click();
    await details.getByRole('button', { name: 'Revoke link', exact: true }).click();
    await expect(dialog.getByRole('status')).toHaveText('Download link revoked.');
    await expect(oldRow).toHaveCount(0);
    await expect(currentRow).toBeVisible();
    expect((await request.get(older.share_url)).status()).toBe(404);
    const remaining = await request.get(current.share_url);
    expect(remaining.ok()).toBe(true);
    expect(await remaining.text()).toBe('Invoice body 1');
  } finally { await f.close(); }
});

test('shares selected saved versions and revokes their link from Files', async ({ browser }) => {
  const f = await setup(browser, true, 3);
  try {
    await f.data.setViewportSize({ width: 390, height: 480 });
    const share = f.data.getByRole('button', { name: 'Share selected files', exact: true });
    const select = (name: string) => f.data.getByRole('checkbox', { name: `Select ${name}`, exact: true });
    await select('Attachment.pdf').check();
    await expect(share).toHaveCount(0);
    await select('Invoice 001.txt').check();
    await share.click();

    const review = f.data.getByRole('dialog', { name: 'Share selected files', exact: true });
    const list = review.getByRole('list', { name: 'Files to share' });
    await expect(list.getByRole('listitem')).toHaveCount(2);
    await expect(list).toContainText('Attachment.pdf');
    await expect(list).toContainText('Invoice 001.txt');
    await expect(list.getByRole('listitem').first()).toContainText('Saved');
    await expect(review.getByRole('button', { name: 'Cancel' })).toBeInViewport();
    const create = review.getByRole('button', { name: 'Create download link', exact: true });
    await expect(create).toBeInViewport();
    await review.getByLabel('Link expires in').selectOption('hour');
    await create.click();
    await showSecretLink(review.getByRole('textbox', { name: 'Download link', exact: true }), review.getByRole('button', { name: 'Show the link', exact: true }));
    await expect(review.getByRole('textbox', { name: 'Download link', exact: true }))
      .toHaveValue(/^https:\/\/downloads\.example\.test\/reception\/download\/set\/[^?]+\?t=/);
    await expect(review.getByRole('status')).toContainText('Link created for 2 files.');
    await review.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(share).toBeFocused();

    await openActiveFileLinks(f.data);
    const active = f.data.getByRole('dialog', { name: 'Active download links', exact: true });
    await active.getByRole('button', { name: /^2 shared files/ }).click();
    const details = active.getByRole('region', { name: 'Selected download link', exact: true });
    const versions = details.getByRole('list', { name: 'Shared versions', exact: true });
    await expect(versions.getByText('Attachment.pdf', { exact: true })).toBeVisible();
    await expect(versions.getByText('Invoice 001.txt', { exact: true })).toBeVisible();
    await details.getByRole('button', { name: 'Revoke shared link', exact: true }).click();
    await expect(active.getByRole('status')).toHaveText('Download link revoked. No active download links.');
    expect(f.calls.filter(method => method === 'data.file.download_links.create_set')).toHaveLength(1);
    expect(f.calls.filter(method => method === 'data.file.download_links.revoke_set')).toHaveLength(1);
  } finally { await f.close(); }
});

test('keeps a shared set selected while paging and reports a refused revoke beside its control', async ({ browser }) => {
  const f = await setup(browser, true, 4);
  try {
    await f.data.setViewportSize({ width: 1280, height: 620 });
    const files = f.fixture.files!;
    const share = async (filenames: string[], lifetime: 'hour' | 'day') => {
      const records = files.list({ platform: 'file', slug: 'received', limit: 10 });
      return await f.fixture.rpc('data.file.download_links.create_set', {
        request_id: crypto.randomUUID(), lifetime,
        files: filenames.map(filename => {
          const record_id = records.find(row => row.hot_fields.filename === filename)!.record_id;
          const version = files.attachmentLifecycle!.selection(record_id);
          return { record_id, version_id: version.file_id, selection_revision: version.selection_revision };
        }),
      }) as FileDownloadSetCreated;
    };
    const first = await share(['Attachment.pdf', 'Invoice 001.txt'], 'hour');
    await share(['Invoice 002.txt', 'Invoice 003.txt'], 'day');
    f.downloadLinkPageSize(1);
    await openActiveFileLinks(f.data);
    const dialog = f.data.getByRole('dialog', { name: 'Active download links', exact: true });
    const firstRow = dialog.getByRole('button', { name: /^2 shared files.*Attachment\.pdf.*Invoice 001\.txt/ });
    const secondRow = dialog.getByRole('button', { name: /^2 shared files.*Invoice 002\.txt.*Invoice 003\.txt/ });
    const detail = dialog.getByRole('region', { name: 'Selected download link', exact: true });
    await firstRow.click();
    await expect(detail).toContainText('Attachment.pdf');
    const more = dialog.getByRole('button', { name: 'Load more links', exact: true });
    await expect(more).toBeInViewport();
    await more.click();
    await expect(secondRow).toBeFocused();
    await expect(firstRow).toHaveAttribute('aria-expanded', 'true');
    await expect(detail).toContainText('Attachment.pdf');

    await secondRow.click();
    await expect(detail).toContainText('Invoice 003.txt');
    const revoke = detail.getByRole('button', { name: 'Revoke shared link', exact: true });
    f.failSetRevoke();
    await revoke.click();
    const error = detail.getByRole('alert');
    await expect(error).toHaveText('The server could not revoke this link. Try again.');
    await expect(error).toBeInViewport({ ratio: 1 });
    await expect(revoke).toBeFocused();
    await expect(secondRow).toHaveAttribute('aria-expanded', 'true');

    await revoke.click();
    await expect(dialog.getByRole('status')).toHaveText('Download link revoked.');
    await expect(secondRow).toHaveCount(0);
    await expect(firstRow).toBeFocused();
    const active = await f.fixture.rpc('data.file.download_links.list_active', { include_sets: true }) as { sets: FileDownloadSetCreated['link'][] };
    expect(active.sets.map(link => link.link_id)).toEqual([first.link.link_id]);
  } finally { await f.close(); }
});

test('publishes a replacement on the shared file page and keeps both versions’ download history', async ({ browser }) => {
  const f = await setup(browser, true, 2);
  try {
    await f.data.setViewportSize({ width: 390, height: 480 });
    await f.fixture.serveDownloads();
    const files = f.fixture.files!;
    const invoice = files.list({ platform: 'file', slug: 'received', limit: 10 })
      .find(row => row.hot_fields.filename === 'Invoice 001.txt')!.record_id;
    const lifecycle = files.attachmentLifecycle!;
    const shared = await f.fixture.rpc('data.file.download_links.create_set', {
      request_id: crypto.randomUUID(), lifetime: 'hour',
      files: [invoice, f.fileId].map(record_id => {
        const selected = lifecycle.selection(record_id);
        return { record_id, version_id: selected.file_id, selection_revision: selected.selection_revision };
      }),
    }) as FileDownloadSetCreated;
    const guest = await f.data.context().newPage();
    await guest.goto(shared.share_url);
    const oldLink = await guest.getByRole('link', { name: 'Invoice 001.txt', exact: true }).getAttribute('href');
    const prior = new URL(oldLink!, shared.share_url);
    expect(await (await fetch(prior)).text()).toBe('Invoice body 1');

    await openActiveFileLinks(f.data);
    const active = f.data.getByRole('dialog', { name: 'Active download links', exact: true });
    const sharedRow = active.getByRole('button', { name: /^2 shared files/ });
    const details = active.getByRole('region', { name: 'Selected download link', exact: true });
    await sharedRow.click();
    const opener = details.getByRole('button', { name: 'Replace shared version of Invoice 001.txt', exact: true });
    await expect(opener).toBeVisible();

    const bytes = Buffer.from('Corrected invoice');
    await files.updateLibraryFile!({
      record_id: invoice, revision: lifecycle.preview(invoice).version_history!.revision, mode: 'add_version',
    }, {
      upload_id: crypto.randomUUID(), filename: 'Invoice corrected.txt', mime_type: 'text/plain',
      content_hash: await f.fixture.blobs!.put(bytes), size_bytes: bytes.length,
    }, () => {});
    await opener.click();
    const editor = f.data.getByRole('dialog', { name: 'Replace shared version', exact: true });
    await expect(editor.getByText(/Currently shared.*Invoice 001\.txt/)).toBeVisible();
    const choice = editor.getByRole('combobox', { name: 'Replacement version', exact: true });
    await expect(choice).toBeVisible();
    await choice.selectOption(invoice, { timeout: 10_000 });
    const publish = editor.getByRole('button', { name: 'Replace shared version', exact: true });
    await expect(publish).toBeInViewport();
    expect(await (await fetch(prior)).text()).toBe('Invoice body 1');
    await publish.click();
    await expect(editor).toBeHidden();
    await expect(active.getByRole('status')).toHaveText('Shared version replaced.');
    await expect(active.getByRole('button', { name: 'Replace shared version of Invoice corrected.txt', exact: true })).toBeFocused();

    await guest.goto(prior.href);
    await guest.getByRole('link', { name: 'Reopen the shared page', exact: true }).click();
    await expect(guest).toHaveURL(shared.share_url);
    const updated = await guest.getByRole('link', { name: 'Invoice corrected.txt', exact: true }).getAttribute('href');
    const response = await fetch(new URL(updated!, shared.share_url));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('Corrected invoice');

    await active.getByRole('button', { name: 'Close', exact: true }).click();
    await openActiveFileLinks(f.data);
    await sharedRow.click();
    await expect(details.getByText(/1 completed download · Last /)).toBeVisible();
    await details.getByText('Earlier version downloads', { exact: true }).click();
    const history = details.getByRole('list', { name: 'Earlier version downloads', exact: true });
    await expect(history.getByRole('listitem')).toContainText('Invoice 001.txt');
    await expect(history.getByRole('listitem')).toContainText(/2 completed downloads · Last /);
    expect(f.calls.filter(method => method === 'data.file.download_links.replace_set_version')).toHaveLength(1);
  } finally { await f.close(); }
});

test('compares the selected saved copies after an upload and uses approval for a converted version', async ({ browser }) => {
  const f = await setup(browser, true);
  try {
    await f.data.setViewportSize({ width: 390, height: 560 });
    await saveTextVersion(f.fixture, 'Earlier scope.txt', 'Statement of work\nDue Friday\nReview on delivery');
    await saveTextVersion(f.fixture, 'Reviewed scope.txt', 'Statement of work\nDue Monday\nReview on delivery');
    await openUsage(f.data);
    await f.data.getByRole('button', { name: 'Version history', exact: true }).click();
    const opener = f.data.getByRole('button', { name: 'Compare versions', exact: true });
    await opener.click();
    const dialog = f.data.getByRole('dialog', { name: 'Compare versions', exact: true });
    const result = dialog.getByRole('region', { name: 'Text changes', exact: true });
    const compare = dialog.getByRole('button', { name: 'Compare text', exact: true });
    const earlier = dialog.getByRole('combobox', { name: 'Earlier version', exact: true });
    const later = dialog.getByRole('combobox', { name: 'Later version', exact: true });
    expect(await earlier.evaluate((select: HTMLSelectElement) => select.selectedOptions[0]?.textContent)).toContain('Earlier scope.txt');
    expect(await later.evaluate((select: HTMLSelectElement) => select.selectedOptions[0]?.textContent)).toContain('Reviewed scope.txt');

    await saveTextVersion(f.fixture, 'New upload.txt', 'Due Thursday');
    await compare.click();
    await expect(result).toContainText('− Due Friday');
    await expect(result).toContainText('+ Due Monday');
    await expect(result).not.toContainText('Due Thursday');

    const conversion = f.fixture.previewConversion;
    conversion.readers = ['markitdown']; conversion.mode = 'hold'; conversion.text = 'Statement of work\nDue Wednesday\nReview on delivery';
    await earlier.selectOption({ label: await earlier.locator('option').filter({ hasText: 'Attachment.pdf' }).textContent() ?? '' });
    await compare.click();
    await expect(dialog.getByRole('link', { name: /Review approval/ })).toBeVisible();
    await conversion.approve();
    await expect(result).toContainText('Compared extracted text');
    await expect(result).toContainText('− Due Wednesday');
    await expect(result).toContainText('+ Due Monday');
    expect(conversion.runs).toBe(1);
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(opener).toBeFocused();
  } finally { await f.close(); }
});

for (const layout of [
  { name: 'desktop', viewport: { width: 1280, height: 620 }, touch: false },
  { name: 'phone', viewport: { width: 390, height: 620 }, touch: true },
]) {
  test(`keeps both saved versions in reach while reading file changes on ${layout.name}`, async ({ browser }) => {
    const f = await setup(browser, true, 0, true, false, false, {
      viewport: layout.viewport, hasTouch: layout.touch, isMobile: layout.touch,
    });
    try {
      const text = (date: string) => Array.from({ length: 16 }, (_, index) =>
        `Section ${index + 1}\n${date} handover for section ${index + 1}\nConfirm acceptance with the project lead`).join('\n\n');
      const prefix = 'Workshop refurbishment service agreement and provisional installation acceptance checklist ';
      const tenderName = prefix + 'tender.txt';
      const reviewedName = prefix + 'reviewed.txt';
      const signedName = prefix + 'signed.txt';
      await saveTextVersion(f.fixture, tenderName, text('Thursday'));
      await saveTextVersion(f.fixture, reviewedName, text('Friday'));
      await saveTextVersion(f.fixture, signedName, text('Monday'));
      const activate = (control: Locator) => layout.touch ? control.tap() : control.click();
      await openUsage(f.data);
      await activate(f.data.getByRole('button', { name: 'Version history', exact: true }));
      const opener = f.data.getByRole('button', { name: 'Compare versions', exact: true });
      await activate(opener);
      const dialog = f.data.getByRole('dialog', { name: 'Compare versions', exact: true });
      const result = dialog.getByRole('region', { name: 'Text changes', exact: true });
      const earlier = dialog.getByRole('combobox', { name: 'Earlier version', exact: true });
      const later = dialog.getByRole('combobox', { name: 'Later version', exact: true });
      const compare = dialog.getByRole('button', { name: 'Compare text', exact: true });
      await activate(compare);
      const lastChange = result.getByText('+ Monday handover for section 16', { exact: true });
      await lastChange.scrollIntoViewIfNeeded();
      await expect(lastChange).toBeInViewport({ ratio: 1 });
      await expect(earlier).toBeInViewport({ ratio: 1 });
      await expect(later).toBeInViewport({ ratio: 1 });
      await expect(dialog.getByText(reviewedName, { exact: true })).toBeInViewport({ ratio: 1 });
      await expect(dialog.getByText(signedName, { exact: true })).toBeInViewport({ ratio: 1 });
      await expect(compare).toBeInViewport({ ratio: 1 });

      const tender = earlier.locator('option').filter({ hasText: tenderName });
      await earlier.selectOption(await tender.getAttribute('value') ?? '');
      await expect(result).toBeHidden();
      await expect(dialog.getByText(tenderName, { exact: true })).toBeInViewport({ ratio: 1 });
      await activate(compare);
      await expect(result.getByText('− Thursday handover for section 1', { exact: true })).toBeInViewport({ ratio: 1 });
      await expect(result.getByText('+ Monday handover for section 1', { exact: true })).toBeVisible();
      await expect(result.getByText(/Friday handover/)).toHaveCount(0);
      await activate(dialog.getByRole('button', { name: 'Close', exact: true }));
      await expect(opener).toBeFocused();
    } finally { await f.close(); }
  });
}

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
