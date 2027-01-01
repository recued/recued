import type { ChatDeliverySnapshot, FileLifecyclePreview } from '@recued/contracts';
import { test, expect, type Browser, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { createFileLifecycleFixture as Factory } from './harness/file-lifecycle-backend.js';
import { openMessageBox } from './helpers/message-box.js';

let createFixture: typeof Factory;
const target = resolve(`node_modules/.cache/chat-cloud-files-${crypto.randomUUID()}.mjs`);
test.beforeAll(async () => {
  await mkdir(resolve(target, '..'), { recursive: true });
  await build({ entryPoints: [new URL('./harness/file-lifecycle-backend.ts', import.meta.url).pathname], outfile: target,
    bundle: true, platform: 'node', format: 'esm', packages: 'external', resolveExtensions: ['.ts', '.js', '.json'], logLevel: 'silent' });
  createFixture = (await import(pathToFileURL(target).href) as { createFileLifecycleFixture: typeof Factory }).createFileLifecycleFixture;
});
test.afterAll(async () => { await rm(target, { force: true }); });

const setup = async (browser: Browser, messenger = false, connectedPdf = false) => {
  const context = await browser.newContext(); const page = await context.newPage();
  const pageErrors: string[] = []; page.on('pageerror', error => { pageErrors.push(error.message); });
  const fixture = await createFixture({ emit: event => { void page.evaluate(event => {
    (window as unknown as { queueTestEvent?(e: unknown): void }).queueTestEvent?.(event);
  }, { ...event, cursor: Date.now() }).catch(() => {}); } }, messenger, true, { connectedPdf });
  const calls: Array<{ method: string; args: Record<string, unknown> }> = []; let loseAck = false;
  const failures = new Map<string, string>(); const holds = new Map<string, Promise<void>>();
  await context.route('**/existing-files-rpc', async route => {
    const { method, args } = route.request().postDataJSON(); calls.push({ method, args });
    try {
      const hold = holds.get(method); if (hold) { holds.delete(method); await hold; }
      const failure = failures.get(method);
      if (failure) { failures.delete(method); throw new Error(failure); }
      const result = await fixture.rpc(method, args ?? {});
      if (method === 'data.file.attachments.import' && loseAck) { loseAck = false; throw new Error('Import acknowledgement lost'); }
      await route.fulfill({ json: { result } });
    } catch (error) { await route.fulfill({ json: { error: String(error) } }).catch(() => {}); }
  });
  await page.goto('/existing-files-harness.html#chat/session/s');
  const input = page.locator('[data-recued-chat-route-input]'); await expect(input).toBeVisible();
  const dialog = page.getByRole('dialog', { name: 'Choose from Files' });
  const pick = async () => {
    await openMessageBox(page);
    await page.getByRole('button', { name: 'Attach a file', exact: true }).click();
    await page.getByRole('button', { name: 'Choose from Files', exact: true }).click();
    await expect(dialog.getByRole('combobox')).toContainText('Google Drive · Work drive');
    await dialog.getByRole('combobox').selectOption('google.work.file');
    await expect(dialog.getByRole('checkbox', { name: /Cloud report.pdf/ })).toBeVisible();
  };
  return { context, page, input, dialog, fixture, calls, pick,
    failNext: (method: string, message: string) => { failures.set(method, message); },
    /** Park the next call to `method` until the returned release runs. */
    holdNext: (method: string) => {
      let release!: () => void; holds.set(method, new Promise<void>(done => { release = done; })); return () => release();
    },
    chips: page.locator('[data-recued-chat-route-attachment]'),
    loseAck: () => { loseAck = true; },
    close: async () => { fixture.release(); await context.close(); fixture.close(); expect(pageErrors).toEqual([]); },
  };
};

/** Choose Google Drive in Data → Files with its first page held; returns the
 *  release. It opens by itself beside Saved files (e9886593f), and an opening
 *  load draws nothing until it lands, so there is nothing to type into; the
 *  race these tests cover is CHOOSING a source. So: Saved files, then Drive. */
const chooseDriveWithItsLoadHeld = async (f: Awaited<ReturnType<typeof setup>>): Promise<() => void> => {
  const drive = f.page.getByRole('button', { name: 'Google Drive · Work drive', exact: true });
  const saved = f.page.getByRole('button', { name: 'Saved files On this server', exact: true });
  await f.page.evaluate(() => { location.hash = '#data/files'; });
  await expect(drive).toHaveAttribute('aria-pressed', 'true');
  await saved.click(); await expect(saved).toHaveAttribute('aria-pressed', 'true');
  const release = f.holdNext('data.file.attachments.remote.list');
  await drive.click();
  return release;
};

const openDataCloudFile = async (f: Awaited<ReturnType<typeof setup>>, filename = 'Cloud report.pdf') => {
  await f.page.evaluate(() => { location.hash = '#data/files'; });
  await f.page.getByRole('button', { name: 'Google Drive · Work drive', exact: true }).click();
  await f.page.getByRole('button', { name: `Details for ${filename}`, exact: true }).click();
  await f.page.getByRole('button', { name: 'Import and use in Chat', exact: true }).click();
  const dialog = f.page.getByRole('dialog', { name: 'Import and use in Chat' });
  await expect(dialog.getByRole('button', { name: 'Shared conversation', exact: true })).toBeVisible();
  return dialog;
};

const prepareFileChat = async (f: Awaited<ReturnType<typeof setup>>, origin: 'saved' | 'cloud') => {
  await f.page.evaluate(() => { location.hash = '#data/files'; });
  await f.page.getByRole('button', { name: origin === 'saved' ? 'Saved files On this server' : 'Google Drive · Work drive', exact: true }).click();
  await f.page.getByRole('button', { name: 'Details for ' + (origin === 'saved' ? 'Attachment.pdf' : 'Cloud report.pdf'), exact: true }).click();
  const name = origin === 'saved' ? 'Use in Chat' : 'Import and use in Chat';
  const dialog = f.page.getByRole('dialog', { name, exact: true });
  return {
    dialog,
    trigger: f.page.getByRole('button', { name, exact: true }),
    query: dialog.getByRole('searchbox', { name: 'Find a conversation' }),
    getMethod: origin === 'saved' ? 'data.file.attachments.get' : 'data.file.attachments.remote.get',
  };
};
const settle = (page: Page) => page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
const fileChatReply = (page: Page, method: string) => page.waitForResponse(response =>
  response.url().endsWith('/existing-files-rpc') && response.request().postDataJSON().method === method);

for (const origin of ['saved', 'cloud'] as const) {
  for (const read of ['file', 'conversations'] as const) {
    for (const width of [390, 1280]) {
      test(`file-to-Chat ${origin} can type while ${read} loads at ${width}px`, async ({ browser }) => {
        const f = await setup(browser); let release: (() => void) | undefined;
        try {
          await f.page.setViewportSize({ width, height: 900 });
          const { dialog, trigger, query, getMethod } = await prepareFileChat(f, origin);
          release = f.holdNext(read === 'file' ? getMethod : 'chat.sessions.list');
          await trigger.focus(); await f.page.keyboard.press('Enter');
          await expect(dialog.getByRole('status').filter({ hasText: 'Loading conversations…' })).toBeVisible();
          await expect(query).toBeFocused({ timeout: 2_000 });
          await expect(query).toBeEnabled(); await f.page.keyboard.type('Shar');
          await expect(dialog.getByText('No conversations match your search.', { exact: true })).toBeHidden();
          release();
          await expect(dialog.getByRole('button', { name: 'Shared conversation', exact: true })).toBeVisible();
          await expect(query).toBeFocused(); await f.page.keyboard.type('ed');
          await expect(query).toHaveValue('Shared');
          expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
          expect(f.fixture.cloudSource!.downloads()).toBe(0);
          expect(f.calls.some(call => call.method === 'chat.send' || call.method === 'data.file.attachments.import')).toBe(false);
        } finally { release?.(); await f.close(); }
      });
    }

    test(`file-to-Chat ${origin} closes while ${read} loads and retires the reply`, async ({ browser }) => {
      const f = await setup(browser); let release: (() => void) | undefined;
      try {
        const { dialog, trigger, query, getMethod } = await prepareFileChat(f, origin);
        const address = f.page.url(); const method = read === 'file' ? getMethod : 'chat.sessions.list';
        release = f.holdNext(method);
        await trigger.focus(); await f.page.keyboard.press('Enter');
        await expect(query).toBeFocused(); await f.page.keyboard.type('unmatched');
        if (read === 'file') {
          await dialog.getByRole('button', { name: 'Cancel', exact: true }).focus(); await f.page.keyboard.press('Enter');
        } else await f.page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0); await expect(trigger).toBeFocused();
        const reply = fileChatReply(f.page, method); release(); await reply; await settle(f.page);
        await expect(dialog).toHaveCount(0); await expect(trigger).toBeFocused();
        expect(f.page.url()).toBe(address);
        expect(f.calls.some(call => call.method === 'chat.send' || call.method === 'data.file.attachments.import')).toBe(false);
      } finally { release?.(); await f.close(); }
    });
  }

  test(`file-to-Chat ${origin} explains an empty search and keeps New chat available`, async ({ browser }) => {
    const f = await setup(browser);
    try {
      const { dialog, trigger, query } = await prepareFileChat(f, origin);
      await trigger.focus(); await f.page.keyboard.press('Enter');
      await expect(dialog.getByRole('button', { name: 'Shared conversation', exact: true })).toBeVisible();
      await query.fill('unmatched-conversation');
      const empty = dialog.getByRole('status').filter({ hasText: 'No conversations match your search.' });
      await expect(empty).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Shared conversation', exact: true })).toHaveCount(0);
      await expect(dialog.getByRole('button', { name: 'New chat', exact: true })).toBeVisible();
      await query.fill('shared'); await expect(empty).toBeHidden();
      await expect(dialog.getByRole('button', { name: 'Shared conversation', exact: true })).toBeVisible();
      await query.fill(''); await expect(empty).toBeHidden();
      await dialog.getByRole('button', { name: 'New chat', exact: true }).focus(); await f.page.keyboard.press('Enter');
      if (origin === 'saved') {
        await expect(f.page).toHaveURL(/#chat\/new$/); await expect(f.chips).toContainText('Attachment.pdf');
      } else {
        await expect(dialog).toContainText('Selected conversation: New chat');
        await expect(dialog.getByRole('button', { name: 'Import and use in Chat', exact: true })).toBeEnabled();
      }
      expect(f.calls.some(call => call.method === 'chat.send' || call.method === 'data.file.attachments.import')).toBe(false);
    } finally { await f.close(); }
  });

  test(`file-to-Chat ${origin} retries keep the query and respect a later focus move`, async ({ browser }) => {
    const f = await setup(browser); let release: (() => void) | undefined;
    try {
      const { dialog, trigger, query, getMethod } = await prepareFileChat(f, origin);
      f.failNext(getMethod, 'File read unavailable');
      await trigger.focus(); await f.page.keyboard.press('Enter');
      await expect(dialog).toContainText('File read unavailable');
      await expect(query).toBeFocused(); await f.page.keyboard.type('Shar');
      f.failNext(getMethod, 'File read still unavailable'); release = f.holdNext(getMethod);
      await dialog.getByRole('button', { name: 'Retry', exact: true }).focus(); await f.page.keyboard.press('Enter');
      await expect(query).toBeFocused(); await f.page.keyboard.type('ed');
      release(); await expect(dialog).toContainText('File read still unavailable');
      await expect(query).toBeFocused(); await expect(query).toHaveValue('Shared');
      release = f.holdNext(getMethod);
      await dialog.getByRole('button', { name: 'Retry', exact: true }).focus(); await f.page.keyboard.press('Enter');
      await expect(query).toBeFocused();
      const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true }); await cancel.focus();
      release(); await expect(dialog.getByRole('button', { name: 'Shared conversation', exact: true })).toBeVisible();
      await expect(cancel).toBeFocused(); await expect(query).toHaveValue('Shared');
      expect(f.calls.some(call => call.method === 'chat.send' || call.method === 'data.file.attachments.import')).toBe(false);
    } finally { release?.(); await f.close(); }
  });
}

test('file-to-Chat navigation during a read cannot revive the chooser or steal composer focus', async ({ browser }) => {
  const f = await setup(browser); let release: (() => void) | undefined;
  try {
    const { dialog, trigger, getMethod } = await prepareFileChat(f, 'cloud');
    release = f.holdNext(getMethod);
    await trigger.focus(); await f.page.keyboard.press('Enter'); await expect(dialog).toBeVisible();
    await f.page.evaluate(() => { location.hash = '#chat/new'; });
    await expect(dialog).toHaveCount(0); await expect(f.input).toBeVisible(); await f.input.focus();
    const reply = fileChatReply(f.page, getMethod); release(); await reply; await settle(f.page);
    await expect(dialog).toHaveCount(0); await expect(f.input).toBeFocused(); await expect(f.chips).toHaveCount(0);
    expect(f.calls.some(call => call.method === 'chat.send' || call.method === 'data.file.attachments.import')).toBe(false);
  } finally { release?.(); await f.close(); }
});

test('file-to-Chat import retry restores keyboard focus without overriding a move to Close', async ({ browser }) => {
  const f = await setup(browser); let release: (() => void) | undefined;
  try {
    const dialog = await openDataCloudFile(f);
    await dialog.getByRole('button', { name: 'Shared conversation', exact: true }).click();
    f.loseAck(); release = f.holdNext('data.file.attachments.import');
    await dialog.getByRole('button', { name: 'Import and use in Chat', exact: true }).focus(); await f.page.keyboard.press('Enter');
    const pending = dialog.getByRole('status').filter({ hasText: /^Saving / });
    await expect(pending).toBeFocused();
    await expect(dialog.getByRole('searchbox')).toBeDisabled();
    release(); await expect(dialog).toContainText('Import acknowledgement lost');
    const retry = dialog.getByRole('button', { name: 'Retry import', exact: true }); await expect(retry).toBeFocused();
    f.failNext('data.file.attachments.import', 'Import temporarily unavailable'); release = f.holdNext('data.file.attachments.import');
    await f.page.keyboard.press('Enter'); await expect(pending).toBeFocused();
    await dialog.getByRole('button', { name: 'Close', exact: true }).focus();
    release(); await expect(dialog).toContainText('Import temporarily unavailable');
    await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
    await retry.focus(); await f.page.keyboard.press('Enter');
    await expect(f.page).toHaveURL(/#chat\/session\/s$/); await expect(f.chips).toHaveCount(1);
    const imports = f.calls.filter(call => call.method === 'data.file.attachments.import');
    expect(imports).toHaveLength(3); expect(imports.map(call => call.args)).toEqual([imports[0]!.args, imports[0]!.args, imports[0]!.args]);
    expect(f.fixture.cloudSource!.downloads()).toBe(1);
    expect(f.calls.some(call => call.method === 'chat.send')).toBe(false);
  } finally { release?.(); await f.close(); }
});

test('Data browses connected files and imports into the shared Messenger conversation through the production shell', async ({ browser }, testInfo) => {
  const f = await setup(browser, true);
  try {
    const deliveries = () => f.fixture.rpc('chat.deliveries.list', { session_id: 's' }) as Promise<ChatDeliverySnapshot>;
    await expect.poll(async () => (await deliveries()).deliveries.find(d => d.message_id === 'file-message')?.state).toBe('unknown');
    const historical = (await deliveries()).deliveries.find(d => d.message_id === 'file-message')!;
    await f.fixture.rpc('chat.delivery.skip', { session_id: 's', delivery_id: historical.delivery_id, submission_id: 'skip-data-seed', accept_unknown: true });
    f.fixture.cloudSource!.add('one', 'Cloud report', { mime_type: 'application/vnd.google-apps.document' });
    const dialog = await openDataCloudFile(f, 'Cloud report');
    const detailHash = new URL(f.page.url()).hash;
    expect(f.fixture.cloudSource!.downloads()).toBe(0);
    await expect(dialog.getByRole('button', { name: 'Import and use in Chat', exact: true })).toBeDisabled();
    await dialog.getByRole('button', { name: 'Shared conversation', exact: true }).click();
    await f.page.setViewportSize({ width: 390, height: 844 });
    expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await dialog.screenshot({ path: testInfo.outputPath('data-cloud-import-mobile.png') });
    expect(f.fixture.cloudSource!.downloads()).toBe(0);
    await dialog.getByRole('button', { name: 'Import and use in Chat', exact: true }).click();
    await expect(f.page).toHaveURL(/#chat\/session\/s$/);
    await expect(f.chips).toContainText('Cloud report.docx');
    expect(f.calls.some(call => call.method === 'chat.send')).toBe(false);
    f.fixture.cloudSource!.add('one', 'Changed remote name.pdf', { revision: 'v2' });
    f.fixture.cloudSource!.connections.delete('api', 'work');
    await f.input.fill('Read the copy chosen in Data');
    await f.page.locator('[data-recued-chat-route-send]').click(); f.fixture.release();
    await expect(f.input).toHaveValue('');
    await expect.poll(() => f.fixture.uploads.some(bytes => bytes.toString() === 'native-document-export')).toBe(true);
    expect(f.fixture.cloudSource!.downloads()).toBe(1);
    expect(detailHash).toContain('remote%3Agoogle.work.file');
    const send = f.calls.find(call => call.method === 'chat.send')!;
    expect(JSON.stringify(send.args.attachments)).not.toContain('file:remote:');
  } finally { await f.close(); }
});

test('Chat reads a selected connected PDF temporarily and cites the original in Files', async ({ browser }) => {
  const f = await setup(browser, false, true);
  try {
    await f.page.setViewportSize({ width: 390, height: 844 });
    f.fixture.previewConversion.text = 'Effective date: December 15, 2026.';
    await f.page.evaluate(() => { location.hash = '#data/files'; });
    await f.page.getByRole('button', { name: 'Google Drive · Work drive', exact: true }).click();
    await f.page.getByRole('button', { name: 'Details for Cloud report.pdf', exact: true }).click();
    const address = new URL(f.page.url()).hash;
    const retained = f.fixture.files!.totalBytes();
    await f.page.getByRole('button', { name: 'Ask about this file', exact: true }).click();
    const selected = f.page.getByRole('group', { name: 'Selected PDF', exact: true });
    await expect(selected.getByRole('link', { name: 'Cloud report.pdf' })).toHaveAttribute('href', address);
    await expect(f.input).toHaveValue('');
    expect(f.fixture.cloudSource!.downloads()).toBe(0);
    expect(f.calls.some(call => call.method === 'chat.send')).toBe(false);

    await f.input.fill('When does this supplier price list take effect?');
    await f.page.locator('[data-recued-chat-route-send]').click();
    f.fixture.release();
    const source = f.page.getByRole('region', { name: 'Sources for this answer' }).getByRole('link', { name: 'Cloud report.pdf' });
    await expect(f.page.getByText('Effective date: December 15, 2026.', { exact: false })).toBeVisible();
    await expect(source).toBeVisible();
    expect(f.fixture.cloudSource!.downloads()).toBe(1);
    expect(f.fixture.files!.totalBytes()).toBe(retained);
    expect(f.calls.some(call => call.method === 'data.file.attachments.import')).toBe(false);
    await source.click();
    await expect(f.page.getByRole('button', { name: 'Ask about this file', exact: true })).toBeVisible();
    expect(new URL(f.page.url()).hash.startsWith(address)).toBe(true);
  } finally { await f.close(); }
});

test('Data imports to a new draft only after confirmation and restores an exact remote file link on reload', async ({ browser }) => {
  const f = await setup(browser);
  try {
    let dialog = await openDataCloudFile(f);
    await f.page.keyboard.press('Escape');
    expect(f.fixture.cloudSource!.downloads()).toBe(0);
    await f.page.reload();
    await f.page.getByRole('button', { name: 'Import and use in Chat', exact: true }).click();
    dialog = f.page.getByRole('dialog', { name: 'Import and use in Chat' });
    await dialog.getByRole('button', { name: 'New chat', exact: true }).click();
    await dialog.getByRole('button', { name: 'Import and use in Chat', exact: true }).click();
    await expect(f.page).toHaveURL(/#chat\/new$/); await expect(f.chips).toContainText('Cloud report.pdf');
    expect(f.calls.some(call => call.method === 'chat.send' || call.method === 'chat.session.create')).toBe(false);
    expect(f.fixture.cloudSource!.downloads()).toBe(1);
  } finally { await f.close(); }
});

for (const [kind, extension] of [
  ['document', 'docx'], ['spreadsheet', 'xlsx'], ['presentation', 'pptx'],
] as const) test(`a Google ${kind} lights up in both file pickers and Data retains its advertised export`, async ({ browser }) => {
  const f = await setup(browser);
  try {
    f.fixture.cloudSource!.add('native', 'Native plan', { mime_type: `application/vnd.google-apps.${kind}`, size: 60 * 1024 * 1024 });
    await f.pick();
    const option = f.dialog.getByRole('checkbox', { name: /Native plan/ });
    await expect(option).toBeEnabled(); await expect(f.dialog).toContainText(`Saves as Native plan.${extension}`);
    await f.page.keyboard.press('Escape');
    const dialog = await openDataCloudFile(f, 'Native plan');
    await expect(dialog).toContainText(`Saves as Native plan.${extension}`);
    await dialog.getByRole('button', { name: 'Shared conversation', exact: true }).click();
    await dialog.getByRole('button', { name: 'Import and use in Chat', exact: true }).click();
    await expect(f.chips).toContainText(`Native plan.${extension}`);
    const saved = f.fixture.files!.list({ platform: 'file', slug: 'received' }).find(file => file.hot_fields.filename === `Native plan.${extension}`)!;
    expect((await f.fixture.files!.readBytes(saved.record_id)).bytes.toString()).toBe('native-document-export');
    expect(saved.hot_fields.cloud_capture).toMatchObject({ filename: 'Native plan', export_as: { filename: `Native plan.${extension}` } });
    expect(f.fixture.cloudSource!.downloads()).toBe(1);
  } finally { await f.close(); }
});

test('Data import retries recover the same saved file after a lost ACK and disconnection', async ({ browser }) => {
  const f = await setup(browser);
  try {
    const dialog = await openDataCloudFile(f);
    await dialog.getByRole('button', { name: 'Shared conversation', exact: true }).click(); f.loseAck();
    await dialog.getByRole('button', { name: 'Import and use in Chat', exact: true }).click();
    await expect(dialog).toContainText('Import acknowledgement lost');
    f.fixture.cloudSource!.connections.delete('api', 'work');
    await dialog.getByRole('button', { name: 'Reload file', exact: true }).click();
    await expect(dialog).toContainText('cloud file or connection changed');
    await dialog.getByRole('button', { name: 'Retry import', exact: true }).click();
    await expect(f.chips).toHaveCount(1);
    const requests = f.calls.filter(call => call.method === 'data.file.attachments.import');
    expect(requests).toHaveLength(2); expect(requests[0]!.args).toEqual(requests[1]!.args);
    expect(f.fixture.cloudSource!.downloads()).toBe(1);
  } finally { await f.close(); }
});

test('Data can reload a changed selection and explain unavailable formats without downloading', async ({ browser }) => {
  const f = await setup(browser);
  try {
    const dialog = await openDataCloudFile(f);
    await dialog.getByRole('button', { name: 'Shared conversation', exact: true }).click();
    f.fixture.cloudSource!.add('one', 'Updated document', { mime_type: 'application/vnd.google-apps.form', revision: 'v2' });
    await dialog.getByRole('button', { name: 'Import and use in Chat', exact: true }).click();
    await expect(dialog).toContainText('cloud file or connection changed');
    await dialog.getByRole('button', { name: 'Reload file', exact: true }).click();
    await expect(dialog).toContainText('This Google file cannot be exported here');
    await expect(dialog.getByRole('button', { name: 'Import and use in Chat', exact: true })).toBeDisabled();
    expect(f.fixture.cloudSource!.downloads()).toBe(0);
  } finally { await f.close(); }
});

test('leaving Data during import and returning to the same file cannot revive a late handoff', async ({ browser }) => {
  const f = await setup(browser); let release!: () => void;
  try {
    const dialog = await openDataCloudFile(f); const address = new URL(f.page.url()).hash;
    const held = new Promise<void>(done => { release = done; }); f.fixture.cloudSource!.beforeFetch(() => held);
    await dialog.getByRole('button', { name: 'Shared conversation', exact: true }).click();
    await dialog.getByRole('button', { name: 'Import and use in Chat', exact: true }).click();
    await expect.poll(() => f.fixture.cloudSource!.downloads()).toBe(1);
    await f.page.evaluate(() => { location.hash = '#chat/new'; }); await expect(dialog).toHaveCount(0);
    await expect(f.input).toBeVisible();
    await f.page.evaluate(hash => { location.hash = hash; }, address);
    await expect(f.page.getByRole('button', { name: 'Import and use in Chat', exact: true })).toBeVisible();
    release();
    await expect.poll(() => f.fixture.files!.list({ platform: 'file', slug: 'received' }).length).toBe(2);
    expect(new URL(f.page.url()).hash).toBe(address);
    await f.page.evaluate(() => { location.hash = '#chat/new'; });
    await expect(f.chips).toHaveCount(0);
    expect(f.calls.some(call => call.method === 'chat.send')).toBe(false);
  } finally { release?.(); await f.close(); }
});

test('Data searches and pages source metadata, and a source-list failure keeps saved files reachable', async ({ browser }) => {
  const f = await setup(browser);
  try {
    await f.page.setViewportSize({ width: 1440, height: 900 });
    for (let i = 0; i < 35; i++) f.fixture.cloudSource!.add(`invoice-${String(i).padStart(2, '0')}`, `Invoice ${i}.pdf`);
    f.failNext('data.file.attachments.sources', 'Sources temporarily unavailable');
    await f.page.evaluate(() => { location.hash = '#data/files'; });
    await expect(f.page.getByRole('alert')).toContainText('Sources temporarily unavailable');
    await expect(f.page.locator('[data-collection-record]').filter({ hasText: 'Attachment.pdf' })).toBeVisible();
    const toolbar = f.page.getByRole('group', { name: 'File actions', exact: true });
    const more = toolbar.getByLabel('More file actions', { exact: true });
    const connect = toolbar.getByText('Connect a source', { exact: true });
    const google = toolbar.getByRole('link', { name: 'Google Drive', exact: true });
    await expect(connect).toBeHidden();
    await expect(google).toBeHidden();
    await more.press('Enter');
    await connect.press('Enter');
    await expect(google).toHaveAttribute('href', '#connections/others/enroll/google');
    await google.press('Escape'); await expect(connect).toBeFocused();
    await expect(google).toBeHidden();
    await connect.press('Escape'); await expect(more).toBeFocused();
    await expect(connect).toBeHidden();
    await f.page.getByRole('button', { name: 'Reload file sources', exact: true }).click();
    const drive = toolbar.getByRole('button', { name: 'Google Drive · Work drive', exact: true });
    await drive.click();
    await expect(drive).toHaveAttribute('aria-pressed', 'true');
    await expect(drive).toBeFocused();
    await f.page.getByRole('searchbox', { name: 'Search cloud files', exact: true }).fill('clients invoice');
    await f.page.getByRole('searchbox', { name: 'Search cloud files', exact: true }).press('Enter');
    await expect(f.page.locator('[data-collection-record]')).toHaveCount(30);
    f.failNext('data.file.attachments.remote.list', 'Page temporarily unavailable');
    await f.page.getByRole('button', { name: 'Load more files', exact: true }).click();
    await expect(f.page.getByRole('alert')).toContainText('Page temporarily unavailable');
    await expect(f.page.locator('[data-collection-record]')).toHaveCount(30);
    await f.page.getByRole('button', { name: 'Load more files', exact: true }).click();
    await expect(f.page.locator('[data-collection-record]')).toHaveCount(35);
    expect(f.fixture.cloudSource!.downloads()).toBe(0);
  } finally { await f.close(); }
});

// ⛔ The two races behind a "36 rows for 35" flake in the test above, made
// deterministic: the first page of a source lands while the owner is already
// searching it. Each let "Load more" page a search the owner never ran.
test('Data keeps a search typed while a source is loading when its first page repaints', async ({ browser }) => {
  const f = await setup(browser);
  try {
    for (let i = 0; i < 35; i++) f.fixture.cloudSource!.add(`invoice-${String(i).padStart(2, '0')}`, `Invoice ${i}.pdf`);
    const search = f.page.getByRole('searchbox', { name: 'Search cloud files', exact: true });
    const rows = f.page.locator('[data-collection-record]');
    const release = await chooseDriveWithItsLoadHeld(f);
    await search.click(); await f.page.keyboard.type('clients');
    release(); await expect(rows).toHaveCount(30);
    await expect(search).toBeFocused(); await f.page.keyboard.type(' invoice');
    await expect(search).toHaveValue('clients invoice'); await f.page.keyboard.press('Enter');
    // The source's own opening, the held page, and the search.
    await expect.poll(() => f.calls.filter(call => call.method === 'data.file.attachments.remote.list').length).toBe(3);
    await expect(rows).toHaveCount(30);
    await f.page.getByRole('button', { name: 'Load more files', exact: true }).click();
    await expect(rows).toHaveCount(35);
    // The source's own opening, then the held page, then the search's two.
    expect(f.calls.filter(call => call.method === 'data.file.attachments.remote.list').map(call => call.args.query))
      .toEqual(['', '', 'clients invoice', 'clients invoice']);
  } finally { await f.close(); }
});

test('Data searches on Enter while a source is still loading instead of dropping it', async ({ browser }) => {
  const f = await setup(browser);
  try {
    for (let i = 0; i < 35; i++) f.fixture.cloudSource!.add(`invoice-${String(i).padStart(2, '0')}`, `Invoice ${i}.pdf`);
    const search = f.page.getByRole('searchbox', { name: 'Search cloud files', exact: true });
    const rows = f.page.locator('[data-collection-record]');
    const release = await chooseDriveWithItsLoadHeld(f);
    await search.fill('clients invoice'); await search.press('Enter');
    await expect(rows).toHaveCount(30); release();
    await f.page.getByRole('button', { name: 'Load more files', exact: true }).click();
    await expect(rows).toHaveCount(35);
    expect(f.calls.filter(call => call.method === 'data.file.attachments.remote.list').map(call => call.args.query))
      .toEqual(['', '', 'clients invoice', 'clients invoice']);
  } finally { await f.close(); }
});

test('an exact link to a disconnected file source still offers the remaining saved-file library', async ({ browser }) => {
  const f = await setup(browser);
  try {
    await openDataCloudFile(f); await f.page.keyboard.press('Escape');
    f.fixture.cloudSource!.connections.delete('api', 'work');
    await f.page.reload();
    await expect(f.page.getByRole('alert')).toContainText('source this record came from is gone');
    // Saved files are on this server, and the chip says so (e9886593f).
    await f.page.getByRole('button', { name: 'Saved files On this server', exact: true }).click();
    await expect(f.page.locator('[data-collection-record]').filter({ hasText: 'Attachment.pdf' })).toBeVisible();
    expect(f.fixture.cloudSource!.downloads()).toBe(0);
  } finally { await f.close(); }
});

test('warehouse broadcasts during a cloud import preserve its pending Data-to-Chat handoff', async ({ browser }) => {
  const f = await setup(browser); let release!: () => void;
  try {
    const dialog = await openDataCloudFile(f);
    const held = new Promise<void>(done => { release = done; }); f.fixture.cloudSource!.beforeFetch(() => held);
    await dialog.getByRole('button', { name: 'Shared conversation', exact: true }).click();
    await dialog.getByRole('button', { name: 'Import and use in Chat', exact: true }).click();
    await expect.poll(() => f.fixture.cloudSource!.downloads()).toBe(1);
    await f.page.evaluate(() => {
      (window as unknown as { queueTestEvent(e: unknown): void }).queueTestEvent({
        kind: 'warehouse', collection: 'file', op: 'insert', id: 'another-file', cursor: Date.now() + 10_000,
      });
    });
    // Cross the production route's 400 ms warehouse-refresh debounce.
    await f.page.waitForTimeout(650);
    await expect(dialog).toBeVisible();
    release();
    await expect(f.chips).toContainText('Cloud report.pdf');
    expect(f.fixture.cloudSource!.downloads()).toBe(1);
    expect(f.calls.some(call => call.method === 'chat.send')).toBe(false);
  } finally { release?.(); await f.close(); }
});

test('cloud selection imports a copy into a dirty draft and sends retained bytes to the shared Messenger session', async ({ browser }) => {
  const f = await setup(browser, true);
  try {
    // The fixture deliberately loses the first historical upload's receipt.
    const deliveries = () => f.fixture.rpc('chat.deliveries.list', { session_id: 's' }) as Promise<ChatDeliverySnapshot>;
    await expect.poll(async () => (await deliveries()).deliveries.find(d => d.message_id === 'file-message')?.state).toBe('unknown');
    const historical = (await deliveries()).deliveries.find(d => d.message_id === 'file-message')!;
    await f.fixture.rpc('chat.delivery.skip', { session_id: 's', delivery_id: historical.delivery_id, submission_id: 'skip-seed', accept_unknown: true });
    await f.input.fill('Keep my text and read the cloud file'); await f.pick();
    expect(f.fixture.cloudSource!.downloads()).toBe(0);
    await expect(f.dialog).toContainText('Import saves the current download as a copy');
    await f.dialog.getByRole('checkbox', { name: /Cloud report.pdf/ }).check();
    await f.dialog.getByRole('button', { name: 'Import and attach 1 file', exact: true }).click();
    await expect(f.dialog).toHaveCount(0); await expect(f.chips).toContainText('Cloud report.pdf');
    await expect(f.input).toHaveValue('Keep my text and read the cloud file');
    expect(f.calls.some(call => call.method === 'chat.send')).toBe(false);
    expect(f.fixture.cloudSource!.downloads()).toBe(1);
    f.fixture.cloudSource!.connections.delete('api', 'work');
    await f.page.locator('[data-recued-chat-route-send]').click(); f.fixture.release();
    await expect(f.input).toHaveValue('');
    await expect.poll(async () => (await f.fixture.messages()).some(message => message.content === 'Keep my text and read the cloud file')).toBe(true);
    await expect.poll(() => f.fixture.uploads.some(bytes => bytes.toString() === '%PDF-cloud-attachment')).toBe(true);
    const send = f.calls.find(call => call.method === 'chat.send')!;
    expect(JSON.stringify(send.args.attachments)).not.toContain('file:remote:');
    const imported = f.fixture.files!.list({ platform: 'file', slug: 'received' }).find(file => file.hot_fields.filename === 'Cloud report.pdf')!;
    expect(imported.hot_fields.origin).toBe('connection_download');
    const conversation = await f.fixture.rpc('data.file.attachments.conversation', { session_id: 's' }) as { files: Array<{ source_file_id: string }> };
    expect(conversation.files.some(file => file.source_file_id === imported.record_id)).toBe(true);
  } finally { await f.close(); }
});

test('cloud browsing filters names and paths before pagination and explains unsupported downloads', async ({ browser }) => {
  const f = await setup(browser);
  try {
    for (let i = 0; i < 34; i++) f.fixture.cloudSource!.add(`z-${String(i).padStart(2, '0')}`, `Invoice ${i}.pdf`);
    f.fixture.cloudSource!.add('native', 'Google Form', { mime_type: 'application/vnd.google-apps.form' });
    await f.pick();
    await expect(f.dialog.getByRole('checkbox', { name: /Google Form/ })).toBeDisabled();
    await expect(f.dialog).toContainText('This Google file cannot be exported here');
    await f.dialog.getByRole('searchbox').fill('clients invoice');
    await expect(f.dialog.getByRole('checkbox')).toHaveCount(30);
    await f.dialog.getByRole('button', { name: 'Load more files' }).click();
    await expect(f.dialog.getByRole('checkbox')).toHaveCount(34);
    expect(f.fixture.cloudSource!.downloads()).toBe(0);
    await f.page.keyboard.press('Escape'); await expect(f.dialog).toHaveCount(0);
  } finally { await f.close(); }
});

test('captured cloud details stay visible in Conversation files and Data after source changes and deletion', async ({ browser }, testInfo) => {
  const f = await setup(browser);
  try {
    const connection = f.fixture.cloudSource!.connections.get('api', 'work')!;
    f.fixture.cloudSource!.connections.upsert({ ...connection, display_name: 'Work drive <img src=x>' });
    f.fixture.cloudSource!.add('one', 'Cloud report.pdf', { path: '/Clients/<b>original</b>.pdf' });
    await f.pick(); await f.dialog.getByRole('checkbox', { name: /Cloud report.pdf/ }).check();
    await f.dialog.getByRole('button', { name: 'Import and attach 1 file', exact: true }).click();
    await expect(f.dialog).toHaveCount(0);
    const imported = f.fixture.files!.list({ platform: 'file', slug: 'received' })
      .find(file => file.hot_fields.filename === 'Cloud report.pdf')!;
    f.fixture.cloudSource!.add('one', 'Changed name.pdf', { path: '/Moved/Changed.pdf', revision: 'v3' });
    f.fixture.cloudSource!.connections.delete('api', 'work');
    await f.input.fill('Keep this captured file'); await f.page.locator('[data-recued-chat-route-send]').click();
    f.fixture.release(); await expect(f.input).toHaveValue('');
    await expect.poll(async () => (await f.fixture.messages()).some(message => message.content === 'Keep this captured file')).toBe(true);
    await f.page.locator('[data-chat-conversation-files-open]').click();
    const conversation = f.page.getByRole('dialog', { name: 'Conversation files' });
    const row = conversation.locator('[data-conversation-file]').filter({ hasText: 'Cloud report.pdf' });
    const capture = row.getByRole('region', { name: 'Cloud source' });
    await expect(capture).toContainText('Saved copy from Google Drive · Work drive <img src=x>');
    await expect(capture).toContainText('Captured');
    await capture.getByText('Source details', { exact: true }).click();
    await expect(capture).toContainText('/Clients/<b>original</b>.pdf');
    await expect(capture).toContainText('Cloud version seen in the file list');
    await expect(capture).toContainText('v1');
    await expect(capture).toContainText('The downloaded cloud version was not verified.');
    await expect(capture).toContainText(imported.hot_fields.content_hash);
    await expect(capture).not.toContainText('Changed name.pdf');
    await expect(capture.locator('img,b')).toHaveCount(0);
    await f.page.setViewportSize({ width: 390, height: 844 });
    expect(await conversation.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await conversation.screenshot({ path: testInfo.outputPath('cloud-source-capture-mobile.png') });
    await row.getByRole('link', { name: 'Open in Data' }).click();
    await expect(conversation).toHaveCount(0);
    const dataCapture = f.page.getByRole('region', { name: 'Cloud source' });
    await expect(dataCapture).toContainText('Saved copy from Google Drive · Work drive <img src=x>');
    await dataCapture.getByText('Source details', { exact: true }).click();
    await expect(dataCapture).toContainText('/Clients/<b>original</b>.pdf');
    await expect(dataCapture.locator('img,b')).toHaveCount(0);
    const usage = () => f.fixture.rpc('data.file.usage', { record_id: imported.record_id }) as Promise<FileLifecyclePreview>;
    await expect.poll(async () => (await usage()).in_use).toBe(false);
    await f.fixture.rpc('data.file.mutate', { record_id: imported.record_id, action: 'delete', revision: (await usage()).revision });
    await f.page.evaluate(() => { location.hash = '#chat/session/s'; });
    await f.page.locator('[data-chat-conversation-files-open]').click();
    await expect(row).toContainText('File deleted');
    await expect(row.getByRole('region', { name: 'Cloud source' })).toContainText('Google Drive · Work drive <img src=x>');
    expect(f.fixture.cloudSource!.downloads()).toBe(1);
  } finally { await f.close(); }
});

test('a lost import ACK reuses its receipt after disconnection and adds only one file', async ({ browser }) => {
  const f = await setup(browser);
  try {
    await f.input.fill('Preserve the draft'); await f.pick();
    await f.dialog.getByRole('checkbox', { name: /Cloud report.pdf/ }).check(); f.loseAck();
    await f.dialog.getByRole('button', { name: 'Import and attach 1 file', exact: true }).click();
    await expect(f.dialog).toContainText('Import acknowledgement lost');
    f.fixture.cloudSource!.connections.delete('api', 'work');
    await f.dialog.getByRole('button', { name: 'Import and attach 1 file', exact: true }).click();
    await expect(f.dialog).toHaveCount(0); await expect(f.chips).toHaveCount(1);
    await expect(f.input).toHaveValue('Preserve the draft');
    expect(f.fixture.cloudSource!.downloads()).toBe(1);
    const imports = f.calls.filter(call => call.method === 'data.file.attachments.import');
    expect(imports).toHaveLength(2); expect(imports[0]!.args.import_id).toBe(imports[1]!.args.import_id);
  } finally { await f.close(); }
});

test('a partial batch retries the failed download and preserves the successful copy', async ({ browser }) => {
  const f = await setup(browser);
  try {
    await f.page.setViewportSize({ width: 390, height: 640 });
    f.fixture.cloudSource!.add('two', 'Second cloud file.pdf');
    f.fixture.cloudSource!.beforeFetch(async () => { if (f.fixture.cloudSource!.downloads() === 2) throw new Error('Download interrupted'); });
    await f.pick(); await f.dialog.getByRole('checkbox', { name: /Cloud report.pdf/ }).check();
    await f.dialog.getByRole('checkbox', { name: /Second cloud file.pdf/ }).check();
    await f.dialog.getByRole('button', { name: 'Import and attach 2 files', exact: true }).click();
    await expect(f.dialog).toContainText('1 of 2 files ready to attach.');
    await expect(f.dialog.getByRole('button', { name: 'Attach ready files' })).toBeInViewport({ ratio: 1 });
    await expect(f.dialog.getByRole('button', { name: 'Import and attach 2 files', exact: true })).toBeInViewport({ ratio: 1 });
    await expect(f.dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeInViewport({ ratio: 1 });
    await f.dialog.getByRole('button', { name: 'Import and attach 2 files', exact: true }).click();
    await expect(f.chips).toHaveCount(2); expect(f.fixture.cloudSource!.downloads()).toBe(3);
    expect(f.fixture.files!.list({ platform: 'file', slug: 'received' })).toHaveLength(3);
    expect(f.calls.filter(call => call.method === 'chat.send')).toHaveLength(0);
  } finally { await f.close(); }
});

test('a short-screen cloud picker keeps Close reachable during a pending import', async ({ browser }) => {
  const f = await setup(browser); let release: (() => void) | undefined;
  try {
    await f.page.setViewportSize({ width: 844, height: 390 });
    for (let index = 0; index < 35; index++) f.fixture.cloudSource!.add(`picker-${index}`, `Picker file ${index}.pdf`);
    const pending = new Promise<void>(done => { release = done; });
    f.fixture.cloudSource!.beforeFetch(() => pending);
    await f.input.fill('Keep this cloud file draft'); await f.pick();
    await expect(f.dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeInViewport({ ratio: 1 });
    await f.dialog.getByRole('checkbox', { name: /Cloud report.pdf/ }).check();
    await f.dialog.getByRole('button', { name: 'Import and attach 1 file', exact: true }).click();
    await expect.poll(() => f.fixture.cloudSource!.downloads()).toBe(1);
    const close = f.dialog.getByRole('button', { name: 'Close', exact: true });
    await expect(close).toBeInViewport({ ratio: 1 }); await close.click();
    await expect(f.dialog).toHaveCount(0);
    await expect(f.page.getByRole('button', { name: 'Attach a file', exact: true })).toBeFocused();
    release?.();
    await expect.poll(() => f.fixture.files!.list({ platform: 'file', slug: 'received' }).length).toBe(2);
    await expect(f.chips).toHaveCount(0); await expect(f.input).toHaveValue('Keep this cloud file draft');
    expect(f.calls.filter(call => call.method === 'data.file.attachments.import')).toHaveLength(1);
    expect(f.calls.some(call => call.method === 'chat.send')).toBe(false);
  } finally { release?.(); await f.close(); }
});

test('closing during import leaves the saved copy in Files and never attaches it to a later conversation', async ({ browser }) => {
  const f = await setup(browser); let release!: () => void;
  try {
    const held = new Promise<void>(resolve => { release = resolve; }); f.fixture.cloudSource!.beforeFetch(() => held);
    await f.pick(); await f.dialog.getByRole('checkbox', { name: /Cloud report.pdf/ }).check();
    await f.dialog.getByRole('button', { name: 'Import and attach 1 file', exact: true }).click();
    await expect.poll(() => f.fixture.cloudSource!.downloads()).toBe(1);
    await f.page.evaluate(() => { location.hash = '#chat/new'; });
    await expect(f.dialog).toHaveCount(0); release();
    await expect.poll(() => f.fixture.files!.list({ platform: 'file', slug: 'received' }).length).toBe(2);
    await expect(f.chips).toHaveCount(0); await expect(f.input).toHaveValue('');
    expect(f.calls.some(call => call.method === 'chat.send')).toBe(false);
    await f.page.getByRole('button', { name: 'Attach a file', exact: true }).click();
    await f.page.getByRole('button', { name: 'Choose from Files', exact: true }).click();
    await expect(f.dialog.getByRole('checkbox', { name: /Cloud report.pdf/ })).toBeVisible();
  } finally { release?.(); await f.close(); }
});

test('a changed cloud selection cannot be imported until it is selected again', async ({ browser }) => {
  const f = await setup(browser);
  try {
    await f.input.fill('Keep the reviewed draft'); await f.pick();
    await f.dialog.getByRole('checkbox', { name: /Cloud report.pdf/ }).check();
    f.fixture.cloudSource!.add('one', 'New cloud name.pdf', { revision: 'v2' });
    await f.dialog.getByRole('button', { name: 'Import and attach 1 file', exact: true }).click();
    await expect(f.dialog).toContainText('cloud file or connection changed'); expect(f.fixture.cloudSource!.downloads()).toBe(0);
    await f.dialog.getByRole('checkbox', { name: /Cloud report.pdf/ }).uncheck();
    await f.dialog.getByRole('searchbox').fill('New cloud');
    await f.dialog.getByRole('checkbox', { name: /New cloud name.pdf/ }).check();
    await f.dialog.getByRole('button', { name: 'Import and attach 1 file', exact: true }).click();
    await expect(f.chips).toContainText('New cloud name.pdf'); await expect(f.input).toHaveValue('Keep the reviewed draft');
  } finally { await f.close(); }
});

test('selections can be removed after switching sources without downloading them', async ({ browser }) => {
  const f = await setup(browser);
  try {
    await f.pick(); await f.dialog.getByRole('checkbox', { name: /Cloud report.pdf/ }).check();
    await f.dialog.getByRole('combobox').selectOption('');
    await f.dialog.getByRole('button', { name: 'Remove Cloud report.pdf' }).click();
    await f.dialog.getByRole('checkbox', { name: /Attachment.pdf/ }).check();
    await f.dialog.getByRole('button', { name: 'Attach 1 file', exact: true }).click();
    await expect(f.chips).toContainText('Attachment.pdf'); expect(f.fixture.cloudSource!.downloads()).toBe(0);
  } finally { await f.close(); }
});

test('a partial import can attach ready files without retrying the failed file', async ({ browser }) => {
  const f = await setup(browser);
  try {
    f.fixture.cloudSource!.add('two', 'Unavailable cloud file.pdf');
    f.fixture.cloudSource!.beforeFetch(async () => { if (f.fixture.cloudSource!.downloads() > 1) throw new Error('Provider unavailable'); });
    await f.pick(); await f.dialog.getByRole('checkbox', { name: /Cloud report.pdf/ }).check();
    await f.dialog.getByRole('checkbox', { name: /Unavailable cloud file.pdf/ }).check();
    await f.dialog.getByRole('button', { name: 'Import and attach 2 files', exact: true }).click();
    await f.dialog.getByRole('button', { name: 'Attach ready files' }).click();
    await expect(f.chips).toHaveCount(1); await expect(f.chips).toContainText('Cloud report.pdf');
    expect(f.fixture.cloudSource!.downloads()).toBe(2);
  } finally { await f.close(); }
});
