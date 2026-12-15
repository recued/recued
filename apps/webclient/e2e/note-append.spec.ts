import { expect, test } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { RECUED_BUILTIN_SOURCE_ID, WORK_ENTITY_KINDS, type NoteAppendApplyRequest } from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { createInboundFileCollection } from '../../../backend/server/src/collections/file/inbound-file-collection.js';
import { createAnnotationStore } from '../../../backend/server/src/storage/annotation-store.js';
import { createEncryptedBlobStore } from '../../../backend/server/src/storage/blob-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../../../backend/server/src/storage/work-entity-store.js';
import { makeWorkEntityCrudHandlers } from '../../../backend/server/src/work-entity-crud-handler.js';
import { createNoteFiles } from '../../../backend/server/src/work-entity-files.js';
import { createWorkEntityDispatchers } from '../../../backend/server/src/work-entity-ingredients.js';
import { createWorkEntityResolver } from '../../../backend/server/src/work-entity-resolver.js';
import { handleWorkEntitySourceList } from '../../../backend/server/src/work-entity-source-handler.js';
import { webclientCaller } from './helpers/handler-fixtures.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 570 } });

test('appends a reviewed section and chosen files from Notes after a stale preview and a lost save reply', async ({ page }) => {
  const temp = mkdtempSync(join(tmpdir(), 'recued-note-append-e2e-'));
  const db = new Database(':memory:');
  const bus = createWarehouseEventBus();
  try {
    ensureWorkEntitySchema(db);
    const store = createWorkEntityStore(db), resolver = createWorkEntityResolver(store);
    const source_id = RECUED_BUILTIN_SOURCE_ID('note');
    for (const kind of WORK_ENTITY_KINDS) store.registerSource({
      id: RECUED_BUILTIN_SOURCE_ID(kind), top_tier_kind: kind, source_kind: 'builtin', source_label: 'Recued', write_capable: true,
    });
    const text = 'Check the signed handover.\n\n' + 'Confirm the shift checklist before closing.\n\n'.repeat(30);
    const source = store.writeNote({ id: 'shift-notes', source_id, title: 'Friday handover', body: text }, 1000);
    const destination = store.writeNote({ id: 'handover-log', source_id, title: 'Handover log', body: 'Next shift.' }, 1001);
    const blobs = createEncryptedBlobStore(join(temp, 'cas'), () => new Uint8Array(32).fill(6));
    const files = createInboundFileCollection({ db, bus, blobs, slug: 'received',
      gate: createStorageGate({ quota: 1_000_000, reservePct: 10, surface: 'collection:file:received' }) });
    const lifecycle = files.attachmentLifecycle!;
    const noteFiles = createNoteFiles({ db, store, links: createAnnotationStore({ db, blobs }), files: lifecycle })!;
    for (const filename of ['Signed handover.txt', 'Working notes.txt']) {
      const { record_id: file_id } = await files.ingest({ bytes: Buffer.from(filename), filename, mime_type: 'text/plain',
        origin: 'webclient_upload', source_id: filename, scan_status: 'clean' });
      noteFiles.attach({ note_id: source.id, note_created_at: source.created_at, file_id, selection_revision: lifecycle.selection(file_id).selection_revision });
    }
    const dispatchers = createWorkEntityDispatchers({ store, resolver, bus });
    const handlers = makeWorkEntityCrudHandlers({ store, resolver, dispatchers, noteFiles })!.handlers;
    const owner = webclientCaller('note-append-browser');
    let loseReply = true;
    const requests: NoteAppendApplyRequest[] = [];
    await page.exposeFunction('__noteAppendRpc', async (method: string, input: never) => {
      if (method === 'work_entity.source.list') {
        return { result: await handleWorkEntitySourceList({ resolver, noteAppendAvailable: true }) };
      }
      const handler = handlers[method as keyof typeof handlers];
      if (!handler) return undefined;
      try {
        if (method === 'work_entity.note.append.apply') requests.push(input);
        const result = await handler(input, owner);
        if (method === 'work_entity.note.append.apply' && loseReply) {
          loseReply = false;
          return { error: { code: 'timeout', message: 'The save reply was lost.' } };
        }
        return { result };
      } catch (error) {
        return { error: { code: String((error as { code?: string }).code ?? 'unavailable'),
          message: error instanceof Error ? error.message : String(error) } };
      }
    });
    await page.addInitScript(() => Object.assign(window, {
      __connectionsFixture: (method: string, input: unknown) =>
        (window as unknown as { __noteAppendRpc(method: string, input: unknown): Promise<unknown> }).__noteAppendRpc(method, input),
    }));
    await page.goto(`${HARNESS_URL}?journey=verification#data/note/${source.id}`);
    const reader = page.locator('.work-entity-note-reader');
    await reader.getByRole('button', { name: 'Append to another note', exact: true }).click();
    const picker = page.getByRole('dialog', { name: 'Choose an existing note' });
    const query = picker.getByRole('searchbox', { name: 'Find an existing note' });
    await query.fill('handover'); await query.press('Enter');
    const target = picker.getByRole('button', { name: 'Use note Handover log', exact: true });
    await expect(target).toBeVisible();
    await expect(picker.getByRole('button', { name: 'Use note Friday handover' })).toHaveCount(0);
    await target.click();
    const review = page.getByRole('dialog', { name: 'Review note append' });
    const append = review.getByRole('button', { name: 'Append to note', exact: true });
    const cancel = review.getByRole('button', { name: 'Cancel', exact: true });
    const section = review.getByLabel('Section to append', { exact: true });
    const signed = review.getByRole('checkbox', { name: /^Signed handover\.txt/ });
    const working = review.getByRole('checkbox', { name: /^Working notes\.txt/ });
    await expect(review.getByText('Append to Handover log', { exact: true })).toBeVisible();
    await expect(section).toContainText('Check the signed handover.');
    await expect(signed).toBeChecked();
    await working.uncheck();
    await expect(append).toBeInViewport();
    await expect(cancel).toBeInViewport();
    await expect(append).toBeEnabled();
    await append.focus();
    await expect(append).toBeFocused();

    store.writeNote({ ...store.readNote(source.id)!, body: text + 'Bring the updated checklist.' }, 2000);
    await append.click();
    await expect(review.getByRole('status')).toContainText('A note or its files changed.');
    expect(store.readNote(destination.id)?.body).toBe(destination.body);
    await review.getByRole('button', { name: 'Review again', exact: true }).click();
    await expect(section).toContainText('Bring the updated checklist.');
    await expect(working).not.toBeChecked();
    await append.click();
    const retry = review.getByRole('button', { name: 'Retry append', exact: true });
    await expect(retry).toBeEnabled();
    await expect(signed).toBeDisabled();
    await retry.click();

    await expect(page).toHaveURL(/#data\/note\/handover-log$/u);
    await expect(reader.getByRole('heading', { name: 'Handover log', exact: true })).toBeVisible();
    await expect(reader.getByRole('status').filter({ hasText: 'Section appended.' })).toBeVisible();
    expect(requests).toHaveLength(3);
    expect(requests[1]).toEqual(requests[2]);
    expect(store.readNote(destination.id)?.body.match(/## From Friday handover/gu)).toHaveLength(1);
    expect(noteFiles.list({ note_id: destination.id, note_created_at: destination.created_at }).attachments
      .map(file => file.filename)).toEqual(['Signed handover.txt']);
    await reader.getByRole('button', { name: 'Formatted', exact: true }).click();
    await reader.getByRole('link', { name: 'Open source note', exact: true }).click();
    await expect(reader.getByRole('heading', { name: 'Friday handover', exact: true })).toBeVisible();
  } finally {
    bus.dispose(); db.close();
    rmSync(temp, { recursive: true, force: true });
  }
});
