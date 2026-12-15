import { expect, test, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { mkdir, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { createQueueFixture as CreateQueueFixture } from './harness/chat-queue-backend.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { installTaskNoteSourceFixture } from './helpers/task-note-source-fixture.js';

installFullAppHooks();

const composer = (page: Page) => page.locator('[data-recued-chat-route-input]');
const draftPanel = (page: Page) => page.getByRole('region', { name: 'Saved Chat draft' });
const save = async (page: Page) => {
  await page.getByLabel('More Things you can do here', { exact: true }).click();
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
};

test('two browsers resume exact Chat context and choose which edit is sent', async ({ browser }) => {
  const bundle = resolve(`node_modules/.cache/d265-e2e/saved-draft-${crypto.randomUUID()}.mjs`);
  await mkdir(dirname(bundle), { recursive: true });
  try {
    await build({ entryPoints: [fileURLToPath(new URL('./harness/chat-queue-backend.ts', import.meta.url))],
      outfile: bundle, bundle: true, platform: 'node', format: 'esm', packages: 'external', logLevel: 'silent' });
    const { createQueueFixture } = await import(pathToFileURL(bundle).href) as { createQueueFixture: typeof CreateQueueFixture };
    await exerciseSavedDraft(browser, createQueueFixture);
  } finally {
    await rm(bundle, { force: true });
  }
});

const exerciseSavedDraft = async (browser: import('@playwright/test').Browser, createQueueFixture: typeof CreateQueueFixture) => {
  const pages: Page[] = [];
  const firstText = '  Compare this note with the question.\n';
  const secondText = 'Compare the note with the latest answer.';
  const firstEdit = 'Keep the comparison focused on the deadline.';
  const sends: Array<Record<string, unknown>> = [];
  let cursor = Date.now();
  const backend = createQueueFixture({ emit(event) {
    const next = { ...event, cursor: ++cursor };
    for (const page of pages) void page.evaluate(event => {
      window.__app?.fireMessage({ type: 'server_event', event });
    }, next).catch(() => {});
  } }, false, false, { savedDrafts: true });
  const contexts = await Promise.all([
    browser.newContext({ viewport: { width: 390, height: 844 } }),
    browser.newContext({ viewport: { width: 1280, height: 900 } }),
  ]);
  try {
    await backend.seedReplyHistory();
    for (const [index, context] of contexts.entries()) {
      context.setDefaultTimeout(12_000);
      const page = await context.newPage();
      pages.push(page);
      const data = await installTaskNoteSourceFixture(page, { searchable: true, async caller(method, args) {
        if (!method.startsWith('chat.')) return undefined;
        if (method === 'chat.send') sends.push(structuredClone(args));
        try {
          return { result: await backend.rpc(method, args, index === 0 ? 'phone' : 'laptop') };
        } catch (error) {
          return { error: { code: (error as { code?: string }).code ?? 'internal', message: (error as Error).message } };
        }
      } });
      data.seedNote('saved-client-note', { title: 'Saved client note', body: 'Client evidence.' });
      await page.goto(`${HARNESS_URL}?journey=verification#chat/session/s`);
      await page.waitForFunction(() => window.__app?.ready === true);
      await expect(composer(page)).toBeVisible();
    }
    const [phone, laptop] = pages as [Page, Page];
    await phone.locator('[data-chat-reply-action="question-2"]').click();
    await composer(phone).fill(firstText);
    await phone.getByRole('button', { name: 'Add records', exact: true }).click();
    const picker = phone.locator('dialog[data-record-link-insert-dialog]');
    const query = picker.getByRole('searchbox', { name: 'Search records' });
    await query.fill('Saved client note');
    await query.press('Enter');
    await picker.getByRole('button', { name: 'Select link to Saved client note', exact: true }).click();
    await picker.getByRole('button', { name: 'Use 1 record', exact: true }).click();
    await save(phone);
    await expect(draftPanel(phone)).toContainText('Draft saved on this server.');
    await expect(draftPanel(laptop).getByRole('button', { name: 'Resume draft', exact: true })).toBeVisible();
    await expect(composer(laptop)).toHaveValue('');
    expect((await backend.snapshot()).turns).toHaveLength(0);
    await laptop.reload();

    await draftPanel(laptop).getByRole('button', { name: 'Resume draft', exact: true }).click();
    await expect(composer(laptop)).toHaveValue(firstText);
    await expect(laptop.locator('[data-chat-selected-records]').getByRole('link', { name: 'Saved client note' })).toBeVisible();
    await expect(laptop.locator('[data-chat-reply-draft="question-2"]')).toContainText('Second question');

    await composer(phone).fill(firstEdit);
    await composer(laptop).fill(secondText);
    await save(laptop);
    await expect(draftPanel(phone).getByRole('button', { name: 'Resume draft', exact: true })).toBeVisible();
    await save(phone);
    await draftPanel(phone).getByText('View the saved version', { exact: true }).click();
    await expect(draftPanel(phone)).toContainText(secondText);
    await expect(composer(phone)).toHaveValue(firstEdit);
    await draftPanel(phone).getByRole('button', { name: 'Keep this version' }).click();
    await expect(draftPanel(phone)).toContainText('Draft saved on this server.');

    await laptop.locator('[data-recued-chat-route-send]').click();
    await expect(draftPanel(laptop)).toContainText('Choose which draft to keep');
    expect((await backend.snapshot()).turns).toHaveLength(0);
    await expect(composer(laptop)).toHaveValue(secondText);
    await draftPanel(laptop).getByRole('button', { name: 'Use saved draft' }).click();
    await expect(composer(laptop)).toHaveValue(firstEdit);
    await laptop.locator('[data-recued-chat-route-send]').click();
    await expect(draftPanel(laptop)).toHaveCount(0);
    await expect(draftPanel(phone)).toHaveCount(0);
    expect(sends.at(-1)).toMatchObject({ reply_to_message_id: 'question-2', message: expect.stringContaining('saved-client-note') });
    expect((await backend.snapshot()).turns.map(turn => turn.message)).toEqual([String(sends.at(-1)?.message)]);

    await composer(phone).fill('Draft to discard');
    await save(phone);
    await draftPanel(phone).getByRole('button', { name: 'Save this version' }).click();
    await draftPanel(laptop).getByRole('button', { name: 'Discard saved draft', exact: true }).click();
    await expect(draftPanel(phone)).toHaveCount(0);
    await expect(composer(phone)).toHaveValue('Draft to discard');
    expect((await backend.snapshot()).turns).toHaveLength(1);
  } finally {
    await Promise.allSettled(contexts.map(context => context.close()));
    backend.close();
  }
};
