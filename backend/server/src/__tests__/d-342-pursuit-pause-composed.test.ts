/**
 * D-342 §53 (2026-12-11; the owner: "yes go ahead with 1") — a pause started on a pursuit's page, through the server's own
 * storage, app and collection contexts. Yours reaches the closing records the chat writes to (`closingRecordsRef`), which the
 * composition makes after it: the unit tests hand each service its records, so only this shows the server wires them.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRuntimeConfigStore } from '@recued/config';
import { PURSUIT_CLASS_ID, shiftAssetDate, type ExecutionSource } from '@recued/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { createBootTrace } from '../cli/boot-trace.js';
import { composeAppContext } from '../serve/compose-app-context.js';
import { composeCollectionContext } from '../serve/compose-collection-context.js';
import { composeStorageContext } from '../serve/compose-storage-context.js';
import { createExecutionLateBoundRefs } from '../serve/compose-execution-context.js';
import { createProactiveHistoryStore } from '../storage/proactive-history-store.js';
import { createProactiveProposalStore } from '../storage/proactive-proposal-store.js';
import { unlockServerVault } from './helpers/unlocked-vault.js';

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

/** The server's own storage, app and collection contexts, its vault unlocked (as `d-325-rule-situations.test.ts` composes them). */
const composedServer = async () => {
  const dir = mkdtempSync(join(tmpdir(), 'recued-pursuit-pause-')); dirs.push(dir);
  const dbPath = join(dir, 'server.db'); const runtimeConfig = createRuntimeConfigStore({});
  const storage = await composeStorageContext({ dbPath, runtimeConfig,
    bootTrace: createBootTrace({ entrypoint: 'serve-entry', profile: 'serve', command: 'serve', env: {} }),
    vaultQuotas: { perPublisherBytes: 1_000_000, totalBytes: 5_000_000 } });
  try {
    const app = composeAppContext({ db: storage.db, dbPath, envLlmConfig: storage.envLlmConfig, gateRegistry: storage.gateRegistry,
      auditLog: storage.auditLog, eventBus: storage.eventBus, serverInstanceId: storage.serverInstanceId, recipeStore: storage.recipeStore,
      pairedInstances: storage.pairedInstances, workEntityStore: storage.workEntityStoreRef, chatLateBound: createExecutionLateBoundRefs() });
    await unlockServerVault(app.keys!);
    const collection = composeCollectionContext({ db: storage.db, dbPath, runtimeConfig, manifests: storage.manifests,
      baseVault: storage.baseVault, auditLog: storage.auditLog, cacheBlobs: app.cacheBlobs, warehouseBus: app.warehouseBus,
      contactStore: app.contactStoreRef, mailFactStore: storage.mailFactStoreRef, gateRegistry: storage.gateRegistry,
      accountStore: storage.accountStore, eventBus: storage.eventBus, keys: app.keys, connectionStore: app.connectionStoreRef,
      workEntityStore: storage.workEntityStoreRef, enrichmentCascade: app.enrichmentCascadeRef,
      ...(app.closingRecordsRef ? { closingRecordsRef: app.closingRecordsRef } : {}) });
    return { storage, app, collection };
  } catch (error) { storage.db.close(); throw error; }
};

describe('D-342 §53 — a pause started on a pursuit’s page, composed', () => {
  it('is kept in the closing records the chat writes to, which hold the pursuit off until its day', async () => {
    const { storage, app, collection } = await composedServer();
    try {
      const run = storage.workEntityStoreRef!.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name: 'Run a 10k',
        class_id: PURSUIT_CLASS_ID } as never, Date.now());
      const closing = app.closingRecordsRef!.current!;
      const until = shiftAssetDate(closing.today(), { amount: 14, unit: 'days' });
      const owner = { channel: 'user', actor: 'user_self', user_id: 'owner', client_token_id: 'paired' } as ExecutionSource;
      await collection.yours!.command({ action: 'pursuit.pause', id: run.id, until, reason: 'moving house' }, owner);
      expect(closing.pausedUntil(run.id)).toBe(until);
      expect(createProactiveHistoryStore(storage.db, createProactiveProposalStore(storage.db)).listedEpisodes({ subject: { collection: 'asset', id: run.id } }, 10))
        .toEqual([expect.objectContaining({ title: 'Run a 10k', outcome: 'skipped', declined: true, until, reason: 'moving house' })]);
      // Its page says Paused until only where something would bring it up (a fresh server sends no suggestions): the unit
      //   tests read that page with them on.
    } finally { storage.db.close(); }
  }, 60_000);
});
