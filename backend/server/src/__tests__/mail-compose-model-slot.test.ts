import { afterEach, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { createInMemoryStore } from '@recued/cache';
import { DRAFT_COMPOSED_MAIL_RECIPE_ID } from '@recued/contracts';
import type { LLMConfig } from '@recued/llm';
import { BUNDLED_FOUNDATION_RECIPES } from '../bundled-foundation.generated.js';
import { makeExecuteHandlers } from '../execute-handler.js';
import { preInstallFoundationPacks } from '../foundation-pack-pre-install.js';
import { createManifestRegistry } from '../manifest-loader.js';
import { createRecipeStore } from '../recipe-store.js';
import type { WsClient } from '../ws-server.js';

afterEach(() => vi.unstubAllGlobals());

it('routes protected mail drafting to the selected slot after an Automatic run and refuses an unavailable slot', async () => {
  const config: LLMConfig = {
    slot_1: { provider: 'openai-compatible', base_url: 'https://slot-one.example.test/v1', model: 'everyday', api_key: 'fixture-one', speed: 'quality' },
    slot_2: { provider: 'openai-compatible', base_url: 'https://slot-two.example.test/v1', model: 'deliberate', api_key: 'fixture-two', speed: 'thinking' },
  };
  const providerCalls: Array<{ host: string; model: string; messages: unknown }> = [];
  vi.stubGlobal('fetch', async (url: string | URL, init?: RequestInit) => {
    const host = new URL(url).hostname;
    if (host !== 'slot-one.example.test' && host !== 'slot-two.example.test') throw Error('Unexpected provider');
    const { model, messages } = JSON.parse(String(init?.body)) as { model: string; messages: unknown };
    providerCalls.push({ host, model, messages });
    return Response.json({
      choices: [{ message: { content: 'Draft from ' + model }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 8, completion_tokens: 5, total_tokens: 13 },
    });
  });
  const db = new Database(':memory:');
  try {
    const recipeStore = createRecipeStore(undefined, db);
    await preInstallFoundationPacks({ recipeStore });
    expect(recipeStore.getStored(DRAFT_COMPOSED_MAIL_RECIPE_ID)).toMatchObject({
      version: BUNDLED_FOUNDATION_RECIPES[DRAFT_COMPOSED_MAIL_RECIPE_ID]!.version, pack_slug: 'mail-compose-foundation' });
    const { handlers } = makeExecuteHandlers({
      recipeStore,
      executorConfig: { manifests: createManifestRegistry(), resolveLlmConfig: () => config, cacheStore: createInMemoryStore() },
      baseVault: {},
      instanceId: 'mail-compose-model-test',
    })!;
    const client = { client_kind: 'webclient', instance_id: 'paired-owner' } as WsClient;
    const draft = { brief: 'Tell lead@example.test I will review the scope.', to: ['lead@example.test'],
      original_from: 'lead@example.test', original_body: 'Can you review the scope?' };

    const automatic = await handlers.execute({ recipe_id: DRAFT_COMPOSED_MAIL_RECIPE_ID, config: draft, trigger_source: 'manual' }, client);
    expect(automatic).toMatchObject({ success: true, output: { render: [{ type: 'text', data: 'Draft from everyday' }] } });
    expect(providerCalls[0]).toMatchObject({ host: 'slot-one.example.test', model: 'everyday' });

    const selected = await handlers['mail.compose.draft']({ model_slot: 'slot_2', config: draft }, client);
    expect(selected).toMatchObject({ success: true, output: { render: [{ type: 'text', data: 'Draft from deliberate' }] } });
    expect(providerCalls).toHaveLength(2);
    expect(providerCalls[1]).toMatchObject({ host: 'slot-two.example.test', model: 'deliberate' });
    expect(JSON.stringify(providerCalls[1]?.messages)).not.toContain('lead@example.test');

    delete config.slot_2;
    const unavailable = await handlers['mail.compose.draft']({ model_slot: 'slot_2', config: draft }, client);
    expect(unavailable.success).toBe(false);
    expect(providerCalls).toHaveLength(2);
  } finally {
    db.close();
  }
});
