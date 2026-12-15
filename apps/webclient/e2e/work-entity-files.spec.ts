import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { RECUED_BUILTIN_SOURCE_ID, WORK_ENTITY_KINDS } from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { createInboundFileCollection } from '../../../backend/server/src/collections/file/inbound-file-collection.js';
import { attachFile } from '../../../backend/server/src/collections/file/attach-file.js';
import { createCollectionRegistry } from '../../../backend/server/src/collections/registry.js';
import { makeFileReadRpcHandlers } from '../../../backend/server/src/file-read-rpc-handler.js';
import { createAnnotationStore } from '../../../backend/server/src/storage/annotation-store.js';
import { createEncryptedBlobStore } from '../../../backend/server/src/storage/blob-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../../../backend/server/src/storage/work-entity-store.js';
import { makeWorkEntityCrudHandlers } from '../../../backend/server/src/work-entity-crud-handler.js';
import { createWorkEntityDispatchers } from '../../../backend/server/src/work-entity-ingredients.js';
import { createNoteFiles, createProjectFiles } from '../../../backend/server/src/work-entity-files.js';
import { createWorkEntityResolver } from '../../../backend/server/src/work-entity-resolver.js';
import { makeUploadHandlers } from '../../../backend/server/src/upload-handler.js';
import { createWebclientUploadService } from '../../../backend/server/src/upload/webclient-upload-service.js';
import { webclientCaller } from './helpers/handler-fixtures.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

const fixture = async (page: Page, markdownImport = false) => {
  const dir = mkdtempSync(join(tmpdir(), 'work-files-e2e-'));
  const db = new Database(':memory:');
  const bus = createWarehouseEventBus();
  const close = () => { bus.dispose(); db.close(); rmSync(dir, { recursive: true, force: true }); };
  try {
    ensureWorkEntitySchema(db);
    const store = createWorkEntityStore(db);
    const now = Date.parse('2026-11-23T12:00:00Z');
    for (const kind of WORK_ENTITY_KINDS) store.registerSource({ id: RECUED_BUILTIN_SOURCE_ID(kind), top_tier_kind: kind,
      source_kind: 'builtin', source_label: 'Recued', write_capable: true, registered_at: now });
    const project = store.writeProject({ id: 'studio-remodel', source_id: 'recued.project', title: 'Studio remodel' }, now);
    const note = store.writeNote({ id: 'site-visit', source_id: 'recued.note', title: 'Site visit', body: 'Inspection notes.' }, now);
    const blobs = createEncryptedBlobStore(join(dir, 'cas'), () => new Uint8Array(32).fill(25));
    const registry = createCollectionRegistry();
    const files = createInboundFileCollection({ db, blobs, slug: 'received', bus,
      gate: createStorageGate({ quota: 10_000_000, reservePct: 10, surface: 'collection:file:received' }) });
    registry.register(files);
    const lifecycle = files.attachmentLifecycle!;
    const links = createAnnotationStore({ db, blobs, now: () => now + 1000 });
    const projectFiles = createProjectFiles({ db, store, links, files: lifecycle })!;
    const noteFiles = createNoteFiles({ db, store, links, files: lifecycle })!;
    const ingest = (source_id: string, filename: string, body: string, origin: 'reception_drop' | 'webclient_upload') =>
      files.ingest({ source_id, filename, bytes: Buffer.from(body), mime_type: 'text/plain', origin, scan_status: 'clean' });
    const upload = await ingest('reception-1', 'Measurements.txt', 'The window is 120 cm wide.', 'reception_drop');
    await attachFile({ file_id: upload.record_id, to_collection: 'project', to_id: project.id }, {
      registry, annotationDeps: { store: links },
    });
    const quote = await ingest('quote-1', 'Signed quote.txt', 'The approved quote includes two windows.', 'webclient_upload');
    const resolver = createWorkEntityResolver(store);
    const dispatchers = createWorkEntityDispatchers({ store, resolver });
    const owner = webclientCaller('work-files-browser', { token_instance_id: 'work-files-browser' });
    const uploads = markdownImport ? createWebclientUploadService({ db, blobs, inboundFileCollection: files, uploadsRoot: join(dir, 'uploads') }) : undefined;
    const uploadHandlers = uploads && makeUploadHandlers({ service: uploads })!.handlers;
    if (uploads) await page.routeWebSocket(/\/ws\/upload$/, socket => {
      socket.onMessage(async message => {
        if (typeof message === 'string') throw new Error('Expected a binary file chunk');
        socket.send(JSON.stringify(await uploads.handleChunkFrame('work-files-browser', message)));
      });
    });
    const handlers = { ...makeWorkEntityCrudHandlers({ store, resolver, dispatchers, projectFiles, noteFiles })!.handlers,
      ...makeFileReadRpcHandlers({ getFileReadDeps: () => ({ registry, blobs }) })!.handlers };
    await page.exposeFunction('__workFilesRpc', async (method: string, args: unknown) => {
      try {
        if (method === 'work_entity.source.list') return { result: { sources: store.listSources(), note_versions_available: true,
          ...(markdownImport ? { note_markdown_import_available: true } : {}) } };
        const query = args as { platform?: string; slug?: string; record_id?: string } | undefined;
        if (method === 'collection.get' && query?.platform === 'file' && query.slug === 'received') {
          return { result: { record: query.record_id ? files.get(query.record_id) : null } };
        }
        const handler = handlers[method as keyof typeof handlers] ?? uploadHandlers?.[method as keyof typeof uploadHandlers];
        return handler ? { result: await handler(args as never, owner) } : undefined;
      } catch (error) {
        return { error: { code: String((error as { code?: string }).code ?? 'unavailable'),
          message: error instanceof Error ? error.message : String(error) } };
      }
    });
    await page.addInitScript(() => Object.assign(window, { __connectionsFixture: (method: string, args: unknown) =>
      (window as unknown as { __workFilesRpc(method: string, args: unknown): Promise<unknown> }).__workFilesRpc(method, args) }));

    const revised = Buffer.from('The revised proposal includes three windows.');
    const replaceQuote = async (mode: 'add_version' | 'replace_current' = 'replace_current') => files.updateLibraryFile!({ record_id: quote.record_id,
      revision: lifecycle.preview(quote.record_id).version_history!.revision, mode },
    { upload_id: 'revised-quote', filename: 'Revised quote.txt', mime_type: 'text/plain',
      content_hash: await blobs.put(revised), size_bytes: revised.length }, () => {});
    return { dir, files, lifecycle, blobs, note, project, quote, owner, handlers, replaceQuote, revised, close };
  } catch (error) {
    close();
    throw error;
  }
};

test('imports a Markdown folder with one shared file and opens its retained version from a note', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 740 });
  const f = await fixture(page, true);
  const folder = join(f.dir, 'Client handbook');
  try {
    await mkdir(join(folder, 'assets'), { recursive: true });
    const original = 'Signed layout requirements for the studio.';
    await Promise.all([
      writeFile(join(folder, 'Handbook.md'), '[Signed brief](assets/Brief.txt)\n\n[Missing](assets/Missing.txt)'),
      writeFile(join(folder, 'Decisions.md'), '[Project brief](assets/Brief.txt)'),
      writeFile(join(folder, 'assets', 'Brief.txt'), original),
      writeFile(join(folder, 'assets', 'Unlinked.txt'), 'Should stay in the folder.'),
    ]);
    await page.goto(`${HARNESS_URL}?journey=verification#data/note`);
    await page.getByRole('button', { name: 'More note actions', exact: true }).click();
    await page.getByRole('button', { name: 'Import Markdown folder', exact: true }).click();
    const review = page.getByRole('dialog', { name: 'Import Markdown folder' });
    await review.getByLabel('Markdown folder', { exact: true }).setInputFiles(folder);
    await expect(review.getByRole('status')).toContainText('1 linked file to attach.');
    await review.getByText('Unresolved links (1)', { exact: true }).click();
    await expect(review.getByText('assets/Missing.txt', { exact: true })).toBeVisible();
    const savedUploads = () => f.files.list({ platform: 'file', slug: 'received' })
      .filter(file => file.source_id.startsWith('markdown-folder:'));
    expect(savedUploads()).toHaveLength(0);
    await review.getByRole('button', { name: 'Import 2 notes', exact: true }).click();
    await expect(review.getByRole('status')).toHaveText('Imported 2 notes. Attached 1 linked file.');
    expect(savedUploads()).toHaveLength(1);
    const saved = savedUploads()[0]!;
    const noteTarget = async (name: string) => {
      const href = await review.getByRole('link', { name: `Open ${name}`, exact: true }).getAttribute('href');
      const id = decodeURIComponent(href!.split('/').at(-1)!);
      const result = await f.handlers['work_entity.get']({ kind: 'note', id }, f.owner);
      if (result.entity?._kind !== 'note') throw new Error('Imported note unavailable');
      const page = await f.handlers['work_entity.note.files.list']({ note_id: id, note_created_at: result.entity.created_at }, f.owner);
      expect(page.attachments).toHaveLength(1);
      return page.attachments[0]!.file!.record_id;
    };
    const version = await noteTarget('Handbook');
    expect(await noteTarget('Decisions')).toBe(version);
    const revised = Buffer.from('Updated requirements.');
    await f.files.updateLibraryFile!({ record_id: saved.record_id,
      revision: f.lifecycle.preview(saved.record_id).version_history!.revision, mode: 'replace_current' },
    { upload_id: 'replacement', filename: 'Brief.txt', mime_type: 'text/plain', content_hash: await f.blobs.put(revised),
      size_bytes: revised.length }, () => {});
    await review.getByRole('link', { name: 'Open Handbook', exact: true }).click();
    const reader = page.locator('.work-entity-note-reader');
    await reader.getByRole('button', { name: 'Formatted', exact: true }).click();
    const link = reader.getByRole('link', { name: 'Signed brief', exact: true });
    const address = `#data/files/record/received/${encodeURIComponent(version)}`;
    await expect(link).toHaveAttribute('href', address);
    await link.click();
    await expect(page).toHaveURL(url => url.hash === address);
    await page.getByRole('button', { name: 'Preview file', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'File preview', exact: true })).toContainText(original);
  } finally {
    f.close();
  }
});

const attachQuote = async (dialog: Locator) => {
  const saved = dialog.getByRole('region', { name: 'Saved files', exact: true });
  await saved.getByRole('searchbox', { name: 'Search file names' }).fill('Signed quote');
  await saved.getByRole('radio', { name: /Signed quote.txt/ }).check();
  await dialog.getByRole('button', { name: 'Attach selected file', exact: true }).click();
};

const removeQuote = async (dialog: Locator, kind: 'project' | 'note') => {
  await dialog.getByLabel('Actions for Signed quote.txt', { exact: true }).click();
  await dialog.getByRole('button', { name: `Remove Signed quote.txt from ${kind}`, exact: true }).click();
};

test('opens Reception uploads and preserves the chosen saved version on the project', async ({ page }) => {
  const f = await fixture(page);
  try {
    await expect(f.handlers['work_entity.project.files.list']({
      project_id: f.project.id, project_created_at: f.project.created_at,
    }, { ...f.owner, instance_id: null })).rejects.toMatchObject({ code: 'unauthorized' });
    await page.setViewportSize({ width: 1280, height: 620 });
    await page.goto(`${HARNESS_URL}?data=today#data/project/${f.project.id}`);
    const filesAction = page.locator('[data-project-overview]').getByRole('button', { name: 'Files', exact: true });
    const dialog = page.getByRole('dialog', { name: 'Project files', exact: true });
    const preview = dialog.getByRole('region', { name: 'File preview', exact: true });
    await filesAction.click();
    const measurements = dialog.getByRole('button', { name: 'Measurements.txt', exact: true });
    await measurements.click();
    await expect(preview).toContainText('The window is 120 cm wide.');
    await expect(measurements).toBeInViewport();
    await page.keyboard.press('Escape');
    await expect(preview).toBeHidden();
    await expect(measurements).toBeFocused();
    const attach = dialog.getByRole('button', { name: 'Attach file', exact: true });
    await expect(attach).toBeInViewport();
    await attach.click();

    await expect(measurements).toBeInViewport();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await attachQuote(dialog);
    await expect(dialog.getByRole('button', { name: 'Signed quote.txt', exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(filesAction).toBeFocused();

    await f.replaceQuote();

    await filesAction.click();
    await dialog.getByRole('button', { name: 'Signed quote.txt', exact: true }).click();
    await expect(preview).toContainText('The approved quote includes two windows.');
    const expand = preview.getByRole('button', { name: 'Open full size', exact: true });
    await expand.click();
    const fullPreview = page.getByRole('dialog', { name: 'File preview', exact: true });
    await expect(fullPreview).toContainText('The approved quote includes two windows.');
    await page.keyboard.press('Escape');
    await expect(expand).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(preview).toBeHidden();
    await removeQuote(dialog, 'project');
    await expect(dialog.getByRole('button', { name: 'Signed quote.txt', exact: true })).toHaveCount(0);
    expect((await f.files.readBytes(f.quote.record_id)).bytes.toString()).toBe(f.revised.toString());
    await expect(dialog.getByRole('button', { name: 'Measurements.txt', exact: true })).toBeVisible();
  } finally {
    f.close();
  }
});

test('uses the exact attachment on a note and links back from version deletion review', async ({ page }) => {
  const f = await fixture(page);
  try {
    await expect(f.handlers['work_entity.note.files.list']({
      note_id: f.note.id, note_created_at: f.note.created_at,
    }, { ...f.owner, client_kind: 'bridge' })).rejects.toMatchObject({ code: 'unauthorized' });
    await page.setViewportSize({ width: 390, height: 600 });
    const noteHash = `#data/note/${f.note.id}`;
    await page.goto(`${HARNESS_URL}?data=today${noteHash}`);
    const filesAction = page.locator('.work-entity-note-reader').getByRole('button', { name: 'Files', exact: true });
    const dialog = page.getByRole('dialog', { name: 'Note files', exact: true });
    const preview = dialog.getByRole('region', { name: 'File preview', exact: true });
    await filesAction.click();
    const attach = dialog.getByRole('button', { name: 'Attach file', exact: true });
    await expect(attach).toBeInViewport();
    await attach.click();
    await attachQuote(dialog);
    await expect(dialog.getByRole('button', { name: 'Signed quote.txt', exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(filesAction).toBeFocused();

    await f.replaceQuote();
    await page.evaluate(hash => window.__app.setHash(hash), `#data/files/record/received/${encodeURIComponent(f.quote.record_id)}`);
    await page.getByRole('button', { name: 'Manage file', exact: true }).click();
    const panel = page.getByRole('region', { name: 'File management' });
    const noteLink = panel.getByRole('list', { name: 'Where used' }).getByRole('link', { name: 'Note "Site visit"', exact: true });
    await expect(noteLink).toHaveAttribute('href', noteHash);
    await panel.getByRole('button', { name: 'Version history', exact: true }).click();
    const history = panel.getByRole('region', { name: 'Version history' });
    await history.locator('summary').filter({ hasText: 'Signed quote.txt' }).click();
    await history.getByRole('button', { name: 'Delete this version', exact: true }).click();
    await expect(panel).toContainText('Permanent deletion makes 1 note attachment unavailable.');
    await expect(noteLink).toHaveAttribute('href', noteHash);
    await panel.getByRole('button', { name: 'Cancel deletion', exact: true }).click();
    await noteLink.click();

    await filesAction.click();
    await dialog.getByRole('button', { name: 'Signed quote.txt', exact: true }).click();
    await expect(preview).toContainText('The approved quote includes two windows.');
    await page.keyboard.press('Escape');
    await expect(preview).toBeHidden();
    await removeQuote(dialog, 'note');
    await expect(dialog.getByRole('list', { name: 'Attached files' })).toBeHidden();
    expect((await f.files.readBytes(f.quote.record_id)).bytes.toString()).toBe(f.revised.toString());
  } finally {
    f.close();
  }
});

test.describe('project files on touch', () => {
  test.use({ viewport: { width: 390, height: 620 }, hasTouch: true, isMobile: true });

  test('restores the attachment position and keeps a stale saved-file choice recoverable', async ({ page }) => {
    const f = await fixture(page);
    try {
      const address = { project_id: f.project.id, project_created_at: f.project.created_at };
      for (let number = 1; number <= 42; number++) {
        const file = await f.files.ingest({ source_id: `review-${number}`, filename: `Site review ${number} - meeting notes and decisions.txt`,
          bytes: Buffer.from(`Review ${number}`), mime_type: 'text/plain', origin: 'webclient_upload', scan_status: 'clean' });
        await f.handlers['work_entity.project.files.attach']({
          ...address, file_id: file.record_id, selection_revision: f.lifecycle.selection(file.record_id).selection_revision,
        }, f.owner);
      }
      await page.goto(`${HARNESS_URL}?data=today#data/project/${f.project.id}`);
      const files = page.locator('[data-project-overview]').getByRole('button', { name: 'Files', exact: true });
      await files.click();
      const dialog = page.getByRole('dialog', { name: 'Project files', exact: true });
      const attached = dialog.getByRole('list', { name: 'Attached files', exact: true });
      const more = dialog.getByRole('button', { name: 'Load more files', exact: true });
      await expect(more).toBeInViewport();
      await more.click();
      await expect(attached.getByRole('listitem')).toHaveCount(43);
      const older = attached.getByRole('listitem').last().getByRole('button');
      await older.scrollIntoViewIfNeeded();
      const position = () => attached.evaluate(list => list.parentElement!.scrollTop);
      const before = await position();
      expect(before).toBeGreaterThan(0);
      const inlinePreview = dialog.getByRole('region', { name: 'File preview', exact: true });
      await older.click();
      await expect(attached).toBeHidden();
      await inlinePreview.getByRole('button', { name: 'Back to attachments', exact: true }).click();
      await expect(older).toBeFocused();
      await expect.poll(position).toBe(before);

      const attach = dialog.getByRole('button', { name: 'Attach file', exact: true });
      const confirm = dialog.getByRole('button', { name: 'Attach selected file', exact: true });
      await attach.click();
      const saved = dialog.getByRole('region', { name: 'Saved files', exact: true });
      const search = saved.getByRole('searchbox', { name: 'Search file names' });
      await search.fill('quote');
      await saved.getByRole('radio', { name: /Signed quote.txt/ }).check();
      const inspect = saved.getByRole('button', { name: 'Preview Signed quote.txt', exact: true });
      await inspect.click();
      await expect(inlinePreview).toContainText('The approved quote includes two windows.');
      await inlinePreview.getByRole('button', { name: 'Back to saved files', exact: true }).click();
      await expect(inspect).toBeFocused();
      await expect(saved.getByRole('radio', { name: /Signed quote.txt/ })).toBeChecked();

      await f.replaceQuote();
      await confirm.click();
      const error = dialog.getByRole('alert').filter({ hasText: 'The file changed.' });
      await expect(error).toBeInViewport();
      await expect(search).toHaveValue('quote');
      await expect(confirm).toBeHidden();
      const reload = dialog.getByRole('button', { name: 'Reload saved files', exact: true });
      await expect(reload).toBeInViewport();
      await expect(reload).toBeFocused();
      await reload.click();
      const revised = saved.getByRole('radio', { name: /Revised quote.txt/ });
      await expect(revised).toBeEnabled();
      await expect(revised).not.toBeChecked();
      await expect(confirm).toBeDisabled();

      await saved.getByRole('button', { name: 'Back to attachments', exact: true }).click();
      await expect(attach).toBeFocused();
      await expect.poll(position).toBe(before);
      await attach.click();
      await expect(search).toHaveValue('quote');
      await revised.check();
      await confirm.click();
      const linked = attached.getByRole('button', { name: 'Revised quote.txt', exact: true });
      await expect(linked).toBeFocused();
      await linked.click();
      await expect(inlinePreview).toContainText(f.revised.toString());
      await dialog.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(files).toBeFocused();
    } finally {
      f.close();
    }
  });
});

test('restores a note with the exact filed quote after a newer version is saved', async ({ page }) => {
  const f = await fixture(page);
  try {
    const address = { note_id: f.note.id, note_created_at: f.note.created_at };
    const attachCurrentQuote = () => f.handlers['work_entity.note.files.attach']({
      ...address, file_id: f.quote.record_id, selection_revision: f.lifecycle.selection(f.quote.record_id).selection_revision,
    }, f.owner);
    const earlierPin = await attachCurrentQuote();
    const originalId = earlierPin.file!.record_id;
    const originalFileLink = `#data/files/record/received/${encodeURIComponent(originalId)}`;
    await f.handlers['work_entity.upsert']({ kind: 'note', id: f.note.id,
      body: `Inspection notes.\n\n[Open signed quote](${originalFileLink})` }, f.owner);
    await f.handlers['work_entity.upsert']({ kind: 'note', id: f.note.id, body: 'Revised inspection notes.' }, f.owner);
    await f.replaceQuote('add_version');
    await f.handlers['work_entity.note.files.detach']({ ...address, link_id: earlierPin.link_id }, f.owner);
    await attachCurrentQuote();
    expect(f.lifecycle.getVersion(originalId)).toBeNull();

    await page.setViewportSize({ width: 390, height: 700 });
    await page.goto(`${HARNESS_URL}?journey=verification#data/note/${f.note.id}`);
    const reader = page.locator('.work-entity-note-reader');
    await expect(reader).toContainText('Revised inspection notes.');
    await reader.getByRole('button', { name: 'Version history', exact: true }).click();
    const history = page.getByRole('dialog', { name: 'Version history', exact: true });
    const changes = history.getByRole('region', { name: 'Attachment changes', exact: true });
    await expect(changes).toContainText('Add Signed quote.txt');
    await expect(changes).toContainText('Remove Revised quote.txt');
    const include = changes.getByRole('checkbox', { name: 'Include attachment changes', exact: true });
    await expect(include).not.toBeChecked();
    await include.check();
    await history.getByRole('button', { name: 'Restore this version', exact: true }).click();
    await expect(history).toHaveCount(0);
    await expect(reader).toContainText('Inspection notes.');
    const { attachments } = await f.handlers['work_entity.note.files.list'](address, f.owner);
    expect(attachments).toMatchObject([{ filename: 'Signed quote.txt', file: { record_id: originalId } }]);
    const link = reader.getByRole('link', { name: 'Open signed quote', exact: true });
    if (!(await link.isVisible())) await reader.getByRole('button', { name: 'Formatted', exact: true }).click();
    await expect(link).toHaveAttribute('href', originalFileLink);
    await link.click();
    await expect(page).toHaveURL(url => url.hash === originalFileLink);
    await page.getByRole('button', { name: 'Preview file', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'File preview', exact: true })).toContainText('The approved quote includes two windows.');
    expect((await f.files.readBytes(f.quote.record_id)).bytes).toEqual(f.revised);
  } finally {
    f.close();
  }
});
