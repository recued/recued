/** The server's step cache and the records a step names, over the real stores (2026-12-24).
 *
 *  The engine reads such a record before it makes the step's key (`packages/engine/src/__tests__/stored-records-in-steps.test.ts`).
 *  This holds the server's half: the cache, the stores and the overlay of forgotten memories reach the same run. */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createInMemoryStore } from '@recued/cache';
import type { RecipeDefinition } from '@recued/contracts';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { handleExecute, type ExecuteHandlerDeps } from '../execute-handler.js';
import { createManifestRegistry } from '../manifest-loader.js';
import type { MemoryRedactionRecord } from '../memory-rpc-handler.js';
import { createRecipeStore } from '../recipe-store.js';
import { createSQLiteCollection } from '../sqlite-collection.js';
import { createAnnotationStore } from '../storage/annotation-store.js';
import { createBlobStore } from '../storage/blob-store.js';
import { createSharedStore } from '../storage/shared-store.js';
import { createUserMemoryStore, type UserMemoryRow, type UserMemoryStore } from '../user-memory-store.js';

let dir: string;
let db: Database.Database;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'stored-records-')); db = new Database(join(dir, 'server.db')); });
afterEach(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

const recipeOf = (memoryId: string): RecipeDefinition => ({
  recipe_id: 'morning-line',
  version: 1,
  ttl: 300,
  requires: ['read_memory'],
  metadata: { name: 'Morning line', description: 'Reads three stored records.', author: 'local', supported_platforms: [], tags: [] },
  variables: {},
  prefetch_steps: [],
  steps: [
    { id: 'note', transform: 'default', value: '{{data.shared.client.7.note}}', fallback: 'none' },
    { id: 'memory', transform: 'default', value: `{{data.memory.${memoryId}.summary}}`, fallback: 'none' },
    { id: 'mail', transform: 'default', value: '{{data.mail.m1.annotations.summary}}', fallback: 'none' },
    { id: 'line', transform: 'template', template: '{{step.note}} | {{step.memory}} | {{step.mail}}' },
  ],
  output: { sidebar: [{ type: 'summary', source: 'step.line' }] },
}) as unknown as RecipeDefinition;

it('a step says what the record says now, and nothing of a memory the owner had forgotten', async () => {
  const blobs = createBlobStore(join(dir, 'blobs'));
  const sharedStore = createSharedStore({ db, blobs });
  const annotationStore = createAnnotationStore({ db, blobs });
  const userMemoryStore = createUserMemoryStore(createSQLiteCollection<UserMemoryRow>(db, 'user_memory'), blobs, { db });
  const memoryRedactionStore = createSQLiteCollection<MemoryRedactionRecord>(db, 'memory_redactions');
  const memory = await userMemoryStore.create({ kind: 'note', summary: 'Ada likes mornings' } as Parameters<UserMemoryStore['create']>[0]);
  const recipeStore = createRecipeStore('/nonexistent');
  recipeStore.register(recipeOf(memory.memory_id));
  const deps: ExecuteHandlerDeps = {
    recipeStore,
    executorConfig: { manifests: createManifestRegistry('/nonexistent'), cacheStore: createInMemoryStore(), instanceId: 'pair-1' },
    baseVault: {},
    instanceId: 'pair-1',
    sharedStore,
    annotationStore,
    userMemoryStore,
    memoryRedactionStore,
  };
  const line = async (): Promise<unknown> => {
    const { output } = await handleExecute(deps, { recipe_id: 'morning-line', trigger_source: 'manual' }) as
      { output: { render: Array<{ data: unknown }> } };
    return output.render[0]?.data;
  };
  const write = (note: string) => sharedStore.write('client.7', { note }, { author_id: 'test' });
  const annotate = (value: string) => annotationStore.annotate({
    target_collection: 'mail', target_id: 'm1', key: 'summary', value, authored_by_recipe_id: 'test', source_record_hash: value,
  });

  await write('call back');
  await annotate('asks for a quote');
  expect(await line()).toBe('call back | Ada likes mornings | asks for a quote');
  // The same again, from the cache.
  expect(await line()).toBe('call back | Ada likes mornings | asks for a quote');

  await write('called');
  await annotate('accepts the quote');
  expect(await line()).toBe('called | Ada likes mornings | accepts the quote');

  await sharedStore.delete('client.7');
  await memoryRedactionStore.set(memory.memory_id, { memory_id: memory.memory_id, redacted_at: Date.now() });
  expect(await line()).toBe('none | none | accepts the quote');
});
