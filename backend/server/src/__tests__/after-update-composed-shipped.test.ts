/** D-446 — the step at the start, through the server's own composition: it asks the stores that the server writes to, and tells the
 *  owner through its notifier. One thing of each kind that a point can ask about, in the real stores; a source that the
 *  composition leaves out fails here. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createRuntimeConfigStore } from '@recued/config';
import type { Goal, RecipeDefinition } from '@recued/contracts';

import { createAfterUpdateStore } from '../after-update/after-update.js';
import { AFTER_UPDATE_POINTS } from '../after-update/points.js';
import { createBootTrace } from '../cli/boot-trace.js';
import type { KeyManager } from '../key-manager.js';
import { createScheduleStore } from '../schedule-store.js';
import { composeAppContext } from '../serve/compose-app-context.js';
import { composeCollectionContext } from '../serve/compose-collection-context.js';
import { composeExecutionContext, createExecutionLateBoundRefs } from '../serve/compose-execution-context.js';
import { composeStorageContext } from '../serve/compose-storage-context.js';
import { createEventTriggersStore } from '../triggers/store.js';
import { unlockServerVault } from './helpers/unlocked-vault.js';

const compose = async (dbPath: string) => {
  const runtimeConfig = createRuntimeConfigStore({});
  let keys: KeyManager | undefined;
  const storage = await composeStorageContext({ dbPath, runtimeConfig, getVaultKey: () => keys?.keyProvider('vault')() ?? null,
    bootTrace: createBootTrace({ entrypoint: 'serve-entry', profile: 'serve', command: 'serve', env: {} }),
    vaultQuotas: { perPublisherBytes: 1_000_000, totalBytes: 5_000_000 } });
  const lateBound = createExecutionLateBoundRefs();
  const app = composeAppContext({ db: storage.db, dbPath, envLlmConfig: storage.envLlmConfig, gateRegistry: storage.gateRegistry,
    auditLog: storage.auditLog, eventBus: storage.eventBus, serverInstanceId: storage.serverInstanceId, recipeStore: storage.recipeStore,
    pairedInstances: storage.pairedInstances, workEntityStore: storage.workEntityStoreRef, chatLateBound: lateBound });
  keys = app.keys!;
  await unlockServerVault(keys);
  const collection = composeCollectionContext({ db: storage.db, dbPath, runtimeConfig, manifests: storage.manifests,
    baseVault: storage.baseVault, auditLog: storage.auditLog, cacheBlobs: app.cacheBlobs, warehouseBus: app.warehouseBus,
    contactStore: app.contactStoreRef, mailFactStore: storage.mailFactStoreRef, gateRegistry: storage.gateRegistry,
    accountStore: storage.accountStore, eventBus: storage.eventBus, keys: app.keys, connectionStore: app.connectionStoreRef,
    workEntityStore: storage.workEntityStoreRef, enrichmentCascade: app.enrichmentCascadeRef });
  const context = await composeExecutionContext({ storage, app, collection, baseVault: storage.baseVault, lateBound, env: {} });
  return { storage, app, context };
};

describe('after an update, through the server’s own composition', () => {
  let dir: string, server: Awaited<ReturnType<typeof compose>>, pushed: unknown[];
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'after-update-composed-'));
    server = await compose(join(dir, 'server.db'));
    pushed = [];
    server.storage.eventBus.subscribe({ test: 'after-update' }, { kinds: ['notification.notify'] }, (event) => pushed.push(event));
  });
  afterEach(() => { server.storage.db.close(); rmSync(dir, { recursive: true, force: true }); });
  const shown = () => createAfterUpdateStore(server.storage.db).list().points;

  it('says nothing on a new server, which has nothing set up', async () => {
    expect(await server.context.afterUpdate!()).toBe(0);
    expect([shown(), pushed]).toEqual([[], []]);
    expect(createAfterUpdateStore(server.storage.db).unseen()).toEqual([]);
  });

  it('tells an owner what concerns them, once, by what each store holds', async () => {
    const { storage, app, context } = server, { db } = storage;
    const recipe = (recipe_id: string, name: string) => storage.recipeStore.save({ recipe_id, version: 1, ttl: 300, variables: {},
      metadata: { name, description: 'A test.', author: 'me', supported_platforms: [] }, steps: [] } as unknown as RecipeDefinition, 'me', 'inline');
    recipe('scan-regulation-compliance-hubspot', 'Law scan');
    recipe('welcome', 'Welcome new contacts');
    recipe('send-to-person', 'Send a letter');
    context.executeDeps.dishStore!.set({ dish_id: 'dsh_letter', recipe_id: 'send-to-person', publisher_id: 'me', name: 'Monthly letter', is_default: true,
      config_overlay: { body_template: 'Your link: {{link}} Thanks' }, enabled: true, created_at: 1 });
    createEventTriggersStore(db).create({ recipe_id: 'welcome', publisher_id: 'me', pattern: 'data.contact.**.created', enabled: true, origin: 'user', created_at: 1 } as never);
    createScheduleStore(db).set({ schedule_id: 's1', recipe_id: 'send-to-person', publisher_id: 'me', dish_id: 'dsh_letter', cron_expression: '0 8 1 * *', enabled: false,
      created_at: 1, last_run_at: 2, next_run_at: null, last_status: 'error', last_error: 'Limit reached' } as never);
    app.connectionStoreRef!.upsert({ kind: 'api', name: 'help', display_name: 'Help desk', enrolled_at: 1, updated_at: 1, auth_ciphertext: 'sealed',
      config_json: JSON.stringify({ vendor: 'zendesk', base_url: 'https://acme.zendesk.com' }) } as never);
    app.contractStoreRef!.put('installed_pack', ['aiven-organization-access'], { pack_slug: 'aiven-organization-access', version: '1', publisher: 'recued-core', installed_at: 1 });
    app.sellerStoreRef!.upsertTier({ tier_id: 't1', door_id: 'main', lifecycle_source: 'stripe', entitlement_key: 'basic', display_name: 'Basic',
      template_contract_id: 'ct_template', usage_policy_json: {}, now: 1 });
    app.sellerStoreRef!.upsertCustomer({ customer_id: 'c1', lifecycle_source: 'stripe', source_customer_id: 'cus_1', door_id: 'main', tier_id: 't1',
      contract_id: 'ct_1', access_state: 'active', now: 1 });
    app.llmManager!.setSlot1({ provider: 'openai', model: 'gpt-4.1', api_key: 'sk-made-up' });
    storage.mailFactStoreRef!.createTemplate({ origin: { kind: 'owner' }, active: true, definition: { name: 'Approvals', type: 'bill', entrance: { from: ['a@b.example'] },
      rules: [{ target: { variable: 'state' }, source: 'body', find: { kind: 'keyword_map', cases: [{ contains: 'Approved', value: 'yes' }] } }], html: false, ai: 'off' } } as never);
    storage.goalStore.save({ goal_id: 'goal_00001', words: 'Ten new customers', state: 'running', created_at: 10, updated_at: 10, started_at: 10, revision: 1,
      automations: [], work: { uses: { kinds: ['web'], packs: [] }, quota: { turns_per_day: 4 } } } as unknown as Goal, null, { at: 10 });
    db.prepare(`INSERT INTO commits (key, data) VALUES ('c-1', '{"status":"cancelled"}')`).run();

    const expected = {
      'openai-models-end': ['gpt-4.1'], 'zendesk-tokens-end': ['Help desk'], 'stopped-by-a-limit': ['Monthly letter'],
      'payment-emails-on-one-line': ['Send a letter'], 'law-scan-withdrawn': ['Law scan'], 'no-read-as-yes': ['Approvals'],
      'stopped-run-may-have-sent': [], 'imports-start-nothing': ['Welcome new contacts'], 'customers-at-read-only': [], 'aiven-logs-read-freely': [],
      'goals-look-where-you-say': ['Ten new customers'], 'goals-ask-before-naming': ['Ten new customers'],
    };
    expect(await context.afterUpdate!()).toBe(Object.keys(expected).length);
    expect(Object.fromEntries(shown().map(({ id, names }) => [id, names]))).toEqual(expected);
    expect(shown().map(({ id }) => id), 'in the order of the list').toEqual(AFTER_UPDATE_POINTS.map(({ id }) => id).filter((id) => id in expected));
    expect(pushed).toEqual([expect.objectContaining({ kind: 'notification.notify', title: 'After the update: 12 things to look at', link_url: '#settings/updates' })]);
    const [told] = (await storage.auditLog!.listActivities()).filter(({ target }) => target === 'after-update');
    expect(JSON.parse(told!.detail!)).toMatchObject({ title: 'After the update: 12 things to look at', text: expect.stringContaining('. And 9 more. ') });

    expect(await context.afterUpdate!()).toBe(0);
    expect(pushed).toHaveLength(1);
  });
});
