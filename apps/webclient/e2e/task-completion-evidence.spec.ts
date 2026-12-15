import { createHash } from 'node:crypto';
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { RECUED_BUILTIN_SOURCE_ID, WORK_ENTITY_KINDS } from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { createInboundFileCollection } from '../../../backend/server/src/collections/file/inbound-file-collection.js';
import { createCollectionRegistry } from '../../../backend/server/src/collections/registry.js';
import { makeFileReadRpcHandlers } from '../../../backend/server/src/file-read-rpc-handler.js';
import { createEncryptedBlobStore } from '../../../backend/server/src/storage/blob-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../../../backend/server/src/storage/work-entity-store.js';
import { makeWorkEntityCrudHandlers } from '../../../backend/server/src/work-entity-crud-handler.js';
import { createWorkEntityDispatchers } from '../../../backend/server/src/work-entity-ingredients.js';
import { createWorkEntityResolver } from '../../../backend/server/src/work-entity-resolver.js';
import { createTaskCompletionEvidence } from '../../../backend/server/src/work-entity-task-completion.js';
import { webclientCaller } from './helpers/handler-fixtures.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

const original = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4J6EOAANVAT4k1BHdAAAAAElFTkSuQmCC', 'base64');
const replacement = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMQ0fwDAAGOATpOGmIJAAAAAElFTkSuQmCC', 'base64');

test('a reopened task still previews the exact photo saved with its completion', async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), 'task-completion-e2e-'));
  const db = new Database(':memory:');
  const bus = createWarehouseEventBus();
  try {
    ensureWorkEntitySchema(db);
    const store = createWorkEntityStore(db);
    const now = Date.parse('2026-12-02T10:00:00Z');
    for (const kind of WORK_ENTITY_KINDS) store.registerSource({ id: RECUED_BUILTIN_SOURCE_ID(kind), top_tier_kind: kind,
      source_kind: 'builtin', source_label: 'Recued', write_capable: true, registered_at: now });
    const task = store.writeTask({ id: 'inspect-emergency-lights', source_id: RECUED_BUILTIN_SOURCE_ID('task'),
      title: 'Check the emergency lights', body: 'Inspect both exits.' }, now);
    const blobs = createEncryptedBlobStore(join(dir, 'cas'), () => new Uint8Array(32).fill(42));
    const files = createInboundFileCollection({ db, blobs, slug: 'received', bus,
      gate: createStorageGate({ quota: 10_000_000, reservePct: 10, surface: 'collection:file:received' }) });
    const registry = createCollectionRegistry();
    registry.register(files);
    const photo = await files.ingest({ source_id: 'result-photo', filename: 'Inspection.png',
      bytes: original, mime_type: 'image/png', origin: 'webclient_upload', scan_status: 'clean' });
    const fileLifecycle = files.attachmentLifecycle!;
    const taskCompletionEvidence = createTaskCompletionEvidence({ db, store, files: fileLifecycle });
    const resolver = createWorkEntityResolver(store);
    const dispatchers = createWorkEntityDispatchers({ store, resolver, now: () => now + 10_000 });
    const handlers = { ...makeWorkEntityCrudHandlers({ store, resolver, dispatchers, taskCompletionEvidence })!.handlers,
      ...makeFileReadRpcHandlers({ getFileReadDeps: () => ({ registry, blobs }) })!.handlers };
    const owner = webclientCaller('task-evidence-browser');
    await page.exposeFunction('__taskCompletionEvidenceRpc', async (method: string, args: never) => {
      try {
        if (method === 'work_entity.source.list') return { result: { sources: store.listSources() } };
        const handler = handlers[method as keyof typeof handlers];
        return handler ? { result: await handler(args, owner) } : undefined;
      } catch (error) {
        return { error: { code: String((error as { code?: string }).code ?? 'unavailable'),
          message: error instanceof Error ? error.message : String(error) } };
      }
    });
    await page.addInitScript(() => Object.assign(window, { __connectionsFixture: (method: string, args: unknown) =>
      (window as unknown as { __taskCompletionEvidenceRpc(method: string, args: unknown): Promise<unknown> })
        .__taskCompletionEvidenceRpc(method, args) }));
    await page.setViewportSize({ width: 390, height: 600 });
    await page.goto(`${HARNESS_URL}?data=today#data/task/${task.id}`);
    const reader = page.locator('.work-entity-task-reader');
    await reader.getByRole('button', { name: 'Complete with evidence', exact: true }).click();
    const modal = page.getByRole('dialog', { name: 'Complete with evidence' });
    const complete = modal.getByRole('button', { name: 'Complete task', exact: true });
    await expect(complete).toBeDisabled();
    await modal.getByLabel('Completion note').fill('Replaced the left fixture.');
    await modal.getByRole('button', { name: 'Choose a saved file' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose completion file' });
    await picker.getByRole('radio', { name: /Inspection.png/ }).check();
    await picker.getByRole('button', { name: 'Use this file', exact: true }).click();
    await expect(modal.getByText('Inspection.png', { exact: true })).toBeVisible();
    await expect(complete).toBeInViewport();
    await complete.click();
    await expect(reader.getByRole('button', { name: 'Reopen', exact: true })).toBeVisible();
    await expect(modal).toBeHidden();

    // Use the replace-in-place path so the evidence must retain its own version.
    await files.updateLibraryFile!({ record_id: photo.record_id,
      revision: fileLifecycle.preview(photo.record_id).version_history!.revision, mode: 'replace_current' }, {
      upload_id: 'replacement-photo', filename: 'Inspection.png', mime_type: 'image/png',
      content_hash: await blobs.put(replacement), size_bytes: replacement.length,
    }, () => {});
    expect((await files.readBytes(photo.record_id)).bytes).toEqual(replacement);
    await reader.getByRole('button', { name: 'Reopen', exact: true }).click();
    await expect(reader.getByRole('button', { name: 'Complete with evidence', exact: true })).toBeVisible();
    await page.reload();
    await reader.getByText('Activity timeline', { exact: true }).click();
    const entry = reader.getByRole('region', { name: 'Task completions' });
    await expect(entry).toContainText('Replaced the left fixture.');
    await expect(reader.locator('.work-entity-task-notes').first()).toHaveText('Inspect both exits.');
    await entry.getByRole('button', { name: 'Inspection.png', exact: true }).click();
    const photoPreview = page.locator('dialog[data-file-preview]').getByRole('img', { name: 'Inspection.png', exact: true });
    await expect(photoPreview).toBeVisible();
    const digest = await photoPreview.evaluate(async image => {
      const bytes = await (await fetch((image as HTMLImageElement).src)).arrayBuffer();
      return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
        byte => byte.toString(16).padStart(2, '0')).join('');
    });
    expect(digest).toBe(createHash('sha256').update(original).digest('hex'));

    await page.keyboard.press('Escape');
    const older = fileLifecycle.preview(photo.record_id).version_history!.older[0]!;
    const scope = { kind: 'version', version_id: older.file_id } as const;
    const impact = fileLifecycle.preview(photo.record_id, scope);
    expect(impact.task_completion_attachment_count).toBe(1);
    fileLifecycle.mutate(photo.record_id, 'delete', impact.revision, () => {}, undefined, scope);
    await page.reload();
    await reader.getByText('Activity timeline', { exact: true }).click();
    await expect(entry).toContainText('Replaced the left fixture.');
    await expect(entry).toContainText('Inspection.png · Original version unavailable');
    await expect(entry.getByRole('button', { name: 'Inspection.png', exact: true })).toHaveCount(0);
  } finally {
    bus.dispose();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
