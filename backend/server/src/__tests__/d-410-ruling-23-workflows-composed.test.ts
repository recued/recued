/** D-410 ruling 23, step 23b — the workflow store, through the server's own composition: the storage makes it on the
 *  server's database, and the execute deps every run and the trigger and Records watcher wiring read hold it, with the
 *  dish and group stores a knot's place is read from. The units hand it in themselves; this is the composition that
 *  must. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createRuntimeConfigStore } from '@recued/config';
import type { Checkpoint } from '@recued/contracts';
import { buildAuditEntry } from '@recued/storage';

import { createBootTrace } from '../cli/boot-trace.js';
import { composeAppContext } from '../serve/compose-app-context.js';
import { composeCollectionContext } from '../serve/compose-collection-context.js';
import { composeExecutionContext, createExecutionLateBoundRefs } from '../serve/compose-execution-context.js';
import { composeStorageContext } from '../serve/compose-storage-context.js';
import { unlockServerVault } from './helpers/unlocked-vault.js';

describe('D-410 ruling 23, step 23b — the workflow store, through the server\'s own composition', () => {
  it('kept on the server\'s database, and handed to the runs with the stores a knot\'s place is read from', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'workflows-composed-'));
    const dbPath = join(dir, 'server.db');
    const runtimeConfig = createRuntimeConfigStore({});
    const storage = await composeStorageContext({ dbPath, runtimeConfig,
      bootTrace: createBootTrace({ entrypoint: 'serve-entry', profile: 'serve', command: 'serve', env: {} }),
      vaultQuotas: { perPublisherBytes: 1_000_000, totalBytes: 5_000_000 } });
    try {
      const lateBound = createExecutionLateBoundRefs();
      const app = composeAppContext({ db: storage.db, dbPath, envLlmConfig: storage.envLlmConfig, gateRegistry: storage.gateRegistry,
        auditLog: storage.auditLog, eventBus: storage.eventBus, serverInstanceId: storage.serverInstanceId, recipeStore: storage.recipeStore,
        pairedInstances: storage.pairedInstances, workEntityStore: storage.workEntityStoreRef, chatLateBound: lateBound });
      await unlockServerVault(app.keys!);
      const collection = composeCollectionContext({ db: storage.db, dbPath, runtimeConfig, manifests: storage.manifests,
        baseVault: storage.baseVault, auditLog: storage.auditLog, cacheBlobs: app.cacheBlobs, warehouseBus: app.warehouseBus,
        contactStore: app.contactStoreRef, mailFactStore: storage.mailFactStoreRef, gateRegistry: storage.gateRegistry,
        accountStore: storage.accountStore, eventBus: storage.eventBus, keys: app.keys, connectionStore: app.connectionStoreRef,
        workEntityStore: storage.workEntityStoreRef, enrichmentCascade: app.enrichmentCascadeRef });
      const context = await composeExecutionContext({ storage, app, collection, baseVault: storage.baseVault, lateBound, env: {} });
      expect(context.executeDeps.workflows).toBe(storage.workflowStore);
      // Step 23c — and their states, which a record's change on the warehouse bus reaches.
      const states = context.executeDeps.workflowStates!;
      expect(states).toBeDefined();
      expect(context.executeDeps.dishStore).toBeDefined();
      expect(context.executeDeps.dishGroupStore).toBeDefined();
      expect(context.executeDeps.warehouseBus).toBe(app.warehouseBus);
      // On the server's own database.
      const workflow = storage.workflowStore.recordWorkflow({ container: 'dish:dsh_pay',
        record: { kind: 'work', entity: 'task', id: 'bill-1' } });
      expect(storage.db.prepare('SELECT workflow_id FROM workflows').all()).toEqual([{ workflow_id: workflow.workflow_id }]);
      storage.workflowStore.join({ chain_id: 'run-composed', workflow_id: workflow.workflow_id, branch_id: 'run-composed' });
      await states.knotEnded('run-composed', 'refused_by_owner');
      // The bill is no task the work store keeps: gone, so its workflow ended by its record.
      expect(storage.workflowStore.get(workflow.workflow_id)).toMatchObject({ state: 'ended', end: { by: 'record', state: 'deleted' } });
      const vendor = storage.workflowStore.recordWorkflow({ container: 'dish:dsh_sales',
        record: { kind: 'vendor', vendor: 'hubspot', entity: 'deal', connection: 'acme', id: 'hubspot_deal_acme_42' } });
      storage.workflowStore.join({ chain_id: 'run-deal', workflow_id: vendor.workflow_id, branch_id: 'run-deal' });
      await states.knotEnded('run-deal', 'done');
      expect(storage.workflowStore.get(vendor.workflow_id)?.state).toBe('stalled');
      app.warehouseBus!.emit({ platform: 'connection.api.hubspot.deal', slug: 'acme', entity_type: 'deal', event_kind: 'updated',
        record_id: 'hubspot_deal_acme_42', at: Date.now(), record: { close_state: 'won', name: 'Acme' } });
      await vi.waitFor(() => expect(storage.workflowStore.get(vendor.workflow_id)).toMatchObject({ state: 'ended',
        end: { by: 'record', state: 'won' } }));
      // Step 23d — the withdrawal is bound where the approvals are composed: a run of the same recipe held for an
      // earlier version of the bill is withdrawn as a newer one joins.
      const bill = storage.workflowStore.recordWorkflow({ container: 'dish:dsh_bills',
        record: { kind: 'work', entity: 'task', id: 'bill-9' } });
      await storage.checkpointStore!.write({ checkpoint_id: 'cp-held', run_id: 'run-held', recipe_id: 'pay-bills',
        gated_step_id: 'pay', step_state: {}, created_at: Date.now() } as Checkpoint);
      await storage.auditLog!.append(buildAuditEntry({ recipe_id: 'pay-bills', recipe_hash: 'hash', commit_status: 'awaiting_approval',
        duration_ms: 1, errors: [], config_snapshot: {}, trigger_url: null, trigger_source: 'manual', instance_id: 'server',
        run_id: 'run-held', now: Date.now(), checkpoint_id: 'cp-held' }));
      storage.workflowStore.join({ chain_id: 'run-held', workflow_id: bill.workflow_id, branch_id: 'run-held', recipe_id: 'pay-bills' });
      const newer = storage.workflowStore.join({ chain_id: 'run-newer', workflow_id: bill.workflow_id, branch_id: 'run-newer',
        recipe_id: 'pay-bills' });
      expect(await states.knotJoined(newer)).toEqual(['run-held']);
      expect((await storage.auditLog!.get('run-held'))?.commit_status).toBe('failed');
      expect(await storage.checkpointStore!.get('cp-held')).toBeNull();
      expect(storage.workflowStore.knotOf('run-held')).toMatchObject({ reason: 'replaced', replaced_by: 'run-newer' });
    } finally {
      storage.db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
