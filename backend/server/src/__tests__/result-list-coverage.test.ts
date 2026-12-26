/** A real cache round trip. The same displayed rows can come from quite different lists. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import type { RecipeDefinition } from '@recued/contracts';
import { createAskStore, createNotificationBlock, createNotificationSettingsStore, createUiChannel } from '@recued/notification';
import { createAuditLogStore, createCommitStore, createInMemoryCollection } from '@recued/storage';
import { expect, it, vi } from 'vitest';

import { pageOf, piecesOf } from '../../../../apps/webclient/src/__tests__/helpers/recipe-result-page.js';
import { readToolResult } from '../../../../apps/webclient/src/chat/tool-rows.js';
import { handleExecute, type ExecuteHandlerDeps } from '../execute-handler.js';
import { createManifestRegistry } from '../manifest-loader.js';
import { renderReceptionOutputBlocks } from '../ports/reception/handlers/reception-page-render.js';
import { createRecipeStore } from '../recipe-store.js';
import { projectRunResultForAgent, withoutRenderAlias } from '../run-result-agent-projection.js';
import { createBlobStore } from '../storage/blob-store.js';
import { createSQLiteCacheStore } from '../storage/index.js';

const recipe = {
  recipe_id: 'orders', version: 1, ttl: 60, requires: [],
  metadata: { name: 'Orders', description: 'Recent orders.', author: 'recued-core', supported_platforms: [],
    tags: ['orders'], variant_group: 'orders', budget_ms: 30000 },
  variables: { orders: { label: 'Orders', type: 'array' }, limit: { label: 'Max rows to show', type: 'number', default: 2 } },
  steps: [
    { id: 'few', transform: 'slice', array: '{{config.orders}}', start: 0, end: '{{config.limit}}' },
    { id: 'table', transform: 'to_table', array: '{{step.few}}', columns: [{ field: 'name', label: 'Order' }] },
  ],
  output: { render: [{ type: 'table', source: 'step.table', label: 'Orders' }] },
};

it('rebuilds the count on a SQLite hit from this run’s list, keeping the cached values unchanged', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'result-orders-'));
  const db = new Database(':memory:');
  try {
    const cacheStore = createSQLiteCacheStore(db, createBlobStore(join(dir, 'blobs')));
    const get = vi.spyOn(cacheStore, 'get');
    const recipeStore = createRecipeStore(dir);
    recipeStore.register(recipe as unknown as RecipeDefinition);
    const deps = {
      recipeStore, baseVault: {}, instanceId: 'orders', executorConfig: { manifests: createManifestRegistry(), kernelDispatchers: {}, cacheStore },
      auditLog: createAuditLogStore(createInMemoryCollection(), createInMemoryCollection()),
      commitStore: createCommitStore(createInMemoryCollection()),
      checkpointStore: { write: vi.fn(), get: vi.fn(), delete: vi.fn(), listByRun: vi.fn(), list: vi.fn(), size: vi.fn() },
      preflightNotifier: createNotificationBlock({ askStore: createAskStore(createInMemoryCollection()),
        channels: [createUiChannel({ busSink: () => undefined })], settingsStore: createNotificationSettingsStore(createInMemoryCollection()) }),
    } as unknown as ExecuteHandlerDeps;
    const orders = ['One', 'Two', 'Three', 'Four'].map((name) => ({ name }));
    const run = async (count: number) => {
      get.mockClear();
      const result = await handleExecute(deps, {
        recipe_id: recipe.recipe_id, config: { orders: orders.slice(0, count), limit: 2 }, context: {}, trigger_source: 'manual',
        execution_source: { channel: 'user', actor: 'user_self', user_id: 'owner', client_token_id: 'test' },
      });
      expect(result.errors).toEqual([]);
      const wire = JSON.parse(JSON.stringify(result)) as { output: Parameters<typeof pageOf>[1] };
      const hits = (await Promise.all(get.mock.results.map(({ value }) => value))).flatMap((hit) => hit ? [hit.value] : []);
      const chat = readToolResult('orders: ' + JSON.stringify({ ok: true, result: wire }));
      const texts = [
        piecesOf(pageOf(recipe, wire.output)).join(' '), piecesOf(renderReceptionOutputBlocks(wire.output.render)).join(' '),
        chat.summary.map(({ value }) => value).join(' '), JSON.stringify(withoutRenderAlias(projectRunResultForAgent(result))),
      ];
      for (const text of texts) {
        if (count === 2) expect(text).not.toMatch(/Showing 2 of|Raise /u);
        else expect(text).toContain(`Showing 2 of ${count}.`);
      }
      return { hits, table: wire.output.render[0]!.data };
    };
    const cold = await run(3);
    expect(cold.hits).toEqual([]);
    expect((await run(3)).hits).toEqual([orders.slice(0, 2), cold.table]);
    // The table still hits even when its two input rows now represent a different share.
    expect((await run(4)).hits).toContainEqual(cold.table);
    expect((await run(2)).hits).toContainEqual(cold.table);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
