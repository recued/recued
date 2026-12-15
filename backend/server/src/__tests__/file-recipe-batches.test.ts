import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, expect, it } from 'vitest';
import type { FileRecipeBatchStart, RecipeDefinition } from '@recued/contracts';
import { createAuditLogStore, createInMemoryCollection, type ActivityEntry, type AuditEntry } from '@recued/storage';
import { createStorageGate } from '@recued/storage-gate';
import { createInboundFileCollection } from '../collections/file/inbound-file-collection.js';
import { createCollectionRegistry } from '../collections/registry.js';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { buildRpcUserExecutionSource, handleExecute } from '../execute-handler.js';
import { makeFileReadRpcHandlers } from '../file-read-rpc-handler.js';
import { createFileRecipeBatches } from '../file-recipe-batches.js';
import { createManifestRegistry } from '../manifest-loader.js';
import type { ClientTokenRecord } from '../pairing/client-tokens.js';
import { createRecipeStore } from '../recipe-store.js';
import { createSQLiteCollection } from '../sqlite-collection.js';
import { createEncryptedBlobStore } from '../storage/blob-store.js';
import { createRecipeBatchStore } from '../storage/recipe-batch-store.js';
import type { WsClient } from '../ws-server.js';

const NOW = 1_790_000_000_000;
const client = { ws: null, realm: 'test', connected_at: NOW, display_name: 'Files', instance_id: 'owner',
  client_token_id: 'owner-token', client_kind: 'webclient' } satisfies WsClient;
const token: ClientTokenRecord = {
  token_id: client.client_token_id, issued_at: NOW, client_kind: 'webclient', client_label: null,
  revoked_at: null, revocation_reason: null, last_used_at: null, metadata: { instance_id: client.instance_id },
};
const recipe: RecipeDefinition = {
  recipe_id: 'review-file', version: 1, ttl: 0,
  metadata: { name: 'Review file', description: 'Check a saved document.', author: 'Owner', supported_platforms: [] },
  variables: {
    source: { label: 'Document', type: 'file_ref', accept_mime_types: ['text/*'] },
    tone: { label: 'Tone', type: 'enum', options: ['short', 'full'], default: 'short' },
  },
  prefetch_steps: [],
  steps: [{ id: 'result', transform: 'template', template: '{{config.source}} · {{config.tone}}' }],
  output: { render: [{ type: 'text', source: 'step.result' }] },
};

const cleanups: Array<() => void> = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });

const fixture = () => {
  const dir = mkdtempSync(join(tmpdir(), 'file-batches-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const db = new Database(':memory:');
  cleanups.push(() => db.close());
  const blobs = createEncryptedBlobStore(join(dir, 'cas'), () => new Uint8Array(32).fill(7));
  const bus = createWarehouseEventBus();
  cleanups.push(() => bus.dispose());
  const files = createInboundFileCollection({ db, blobs, slug: 'received', bus,
    gate: createStorageGate({ quota: 10_000_000, reservePct: 10, surface: 'collection:file:received' }), now: () => NOW });
  const lifecycle = files.attachmentLifecycle!;
  const registry = createCollectionRegistry();
  registry.register(files);
  const recipes = createRecipeStore(join(dir, 'recipes'), db);
  recipes.save(recipe, 'owner', 'inline', NOW);
  recipes.save({ ...recipe, recipe_id: 'multiple-files', variables: {
    ...recipe.variables, other: { label: 'Other document', type: 'file_ref[]' },
  } }, 'owner', 'inline', NOW);
  const auditLog = createAuditLogStore(createSQLiteCollection<AuditEntry>(db, 'file_batch_test_logs'), createInMemoryCollection<ActivityEntry>());
  const consumed: Array<{ text: string; tone: unknown }> = [];
  const runtime = () => {
    const batches = createFileRecipeBatches({ db, files: lifecycle, recipes, auditLog, canRun: () => true,
      tokens: { get: id => id === token.token_id ? token : null }, now: () => NOW,
      async execute(input, bindRun) {
        let runId = '';
        const execution = await handleExecute({
          recipeStore: recipes, executorConfig: { manifests: createManifestRegistry(dir) }, baseVault: {}, auditLog, instanceId: 'file-batch-fixture',
        }, {
          recipe_id: input.recipe_id, config: input.config, trigger_source: 'manual', instance_id: input.actor.instance_id,
          execution_source: buildRpcUserExecutionSource({ client_token_id: input.actor.token_id, instance_id: input.actor.instance_id }),
        }, { beforeRunStart: id => { bindRun(id); runId = id; }, retainRunAudit: true });
        if (execution.success) {
          const inputFile = await files.readBytes(input.config.source as string);
          consumed.push({ text: inputFile.bytes.toString(), tone: input.config.tone });
          const bytes = Buffer.from(`Output for ${inputFile.bytes.toString()}`);
          const content_hash = await blobs.put(bytes);
          await files.ingest({ bytes, content_hash, filename: 'Report.txt', mime_type: 'text/plain',
            origin: 'tool_output', source_id: `${runId}:keep:${content_hash}` });
        }
        return execution;
      },
    });
    const rpc = makeFileReadRpcHandlers({ getFileReadDeps: () => ({ registry, blobs }), recipeBatches: batches })!.handlers;
    const review = async (file_ids: string[]): Promise<FileRecipeBatchStart> => {
      const preview = await rpc['data.file.recipe_batch.preview']!({ file_ids }, client);
      expect(preview.recipes.map(row => row.recipe_id)).toEqual([recipe.recipe_id]);
      return { file_ids, request_id: randomUUID(), recipe_id: recipe.recipe_id, recipe_revision: preview.recipes[0]!.revision,
        selection_revision: preview.selection_revision, settings: { tone: 'full' } };
    };
    const start = (request: FileRecipeBatchStart) => rpc['data.file.recipe_batch.start']!(request, client);
    return { batches, rpc, review, start };
  };
  const ingest = async (filename: string, text: string) => (await files.ingest({
    bytes: Buffer.from(text), filename, mime_type: 'text/plain', origin: 'webclient_upload', source_id: randomUUID(), scan_status: 'clean',
  })).record_id;
  const replace = async (record_id: string, text: string) => {
    const bytes = Buffer.from(text);
    const content_hash = await blobs.put(bytes);
    await files.updateLibraryFile!({
      record_id, revision: lifecycle.preview(record_id).version_history!.revision, mode: 'replace_current',
    }, {
      upload_id: randomUUID(), filename: 'Revised.txt', mime_type: 'text/plain', content_hash, size_bytes: bytes.length,
    }, () => {});
  };
  return { db, lifecycle, auditLog, consumed, runtime, ingest, replace };
};

it('runs the reviewed bytes with shared settings and reopens exact run and output links', async () => {
  const f = fixture();
  const ids = [await f.ingest('First.txt', 'first version'), await f.ingest('Second.txt', 'second file')];
  const first = f.runtime();
  const request = await first.review(ids);
  const batch = await first.start(request);
  expect(await first.start(request)).toEqual(batch);
  expect(createRecipeBatchStore(f.db, 'records').claim()).toBeNull();
  expect(f.lifecycle.preview(ids[0]!).held_by).toContainEqual({ kind: 'recipe', label: 'File recipe batch', blocks: true });

  await f.replace(ids[0]!, 'new bytes');
  await first.batches.stop();
  const reopened = f.runtime();
  await reopened.batches.tick();
  await reopened.batches.tick();
  expect(f.consumed).toEqual([{ text: 'first version', tone: 'full' }, { text: 'second file', tone: 'full' }]);
  const { batches } = await reopened.rpc['data.file.recipe_batch.list']!({ include_batch_id: batch.batch_id }, client);
  expect(batches[0]?.items.map(i => [i.filename, i.state, i.outputs?.[0]?.filename])).toEqual([
    ['First.txt', 'succeeded', 'Report.txt'], ['Second.txt', 'succeeded', 'Report.txt'],
  ]);
  expect(batches[0]?.items[0]?.outputs?.[0]?.file_id).not.toBe(batches[0]?.items[1]?.outputs?.[0]?.file_id);
  for (const item of batches[0]!.items) {
    expect(await f.auditLog.get(item.run_id!)).toMatchObject({ trigger_source: 'manual', commit_status: 'succeeded' });
  }
  expect(f.lifecycle.preview(ids[0]!).in_use).toBe(false);
});

it('requires fresh review and pairing, and releases retained inputs when queued files are stopped', async () => {
  const f = fixture();
  const id = await f.ingest('First.txt', 'first version');
  const runtime = f.runtime();
  const stale = await runtime.review([id]);
  await f.replace(id, 'new bytes');
  await expect(runtime.start(stale)).rejects.toMatchObject({ code: 'file_recipe_batch_changed' });
  const fresh = await runtime.review([id]);
  await expect(runtime.rpc['data.file.recipe_batch.start']!(fresh, { ...client, client_kind: 'bridge' }))
    .rejects.toMatchObject({ code: 'unauthorized' });
  await expect(runtime.start({ ...fresh, settings: { source: id } })).rejects.toMatchObject({ code: 'bad_request' });

  const batch = await runtime.start(fresh);
  expect(f.lifecycle.preview(id).in_use).toBe(true);
  const stopped = await runtime.rpc['data.file.recipe_batch.stop']!({ batch_id: batch.batch_id }, client);
  expect(stopped.items[0]?.state).toBe('cancelled');
  expect(f.lifecycle.preview(id).in_use).toBe(false);
  await runtime.batches.tick();
  expect(f.consumed).toEqual([]);
});
