/** D-410 ruling 19 — the AI's advice on the owner's ask, through the server's own composition: the advisor the
 *  listeners publish (`publishAskAdvisor`) reaches the notification block the execution context composed, through
 *  the getter it threads (compose-execution-context → composeExecuteDeps → composeNotificationBlock). The units hand
 *  the block its advisor themselves; this is the composition that must. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createRuntimeConfigStore } from '@recued/config';
import type { Checkpoint } from '@recued/contracts';

import { createBootTrace } from '../cli/boot-trace.js';
import type { OwnerAskAdvisor } from '../owner-ask-advice.js';
import { composeAppContext } from '../serve/compose-app-context.js';
import { composeCollectionContext } from '../serve/compose-collection-context.js';
import { composeExecutionContext, createExecutionLateBoundRefs } from '../serve/compose-execution-context.js';
import { composeStorageContext } from '../serve/compose-storage-context.js';
import { unlockServerVault } from './helpers/unlocked-vault.js';

describe('D-410 ruling 19 — the advice, through the server\'s own composition', () => {
  it('an ask the block stores reaches the advisor published after it, and the owner\'s answer is kept beside it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ask-advice-composed-'));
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
      const block = context.notificationBlock!;
      expect(block).toBeDefined();
      // D-410 ruling 20 — and the AI's second confirmation on a check reaches the gate's deps, composed here.
      expect(typeof context.executeDeps.ownerCheckAiConfirm).toBe('function');
      // D-410 ruling 22 — a held call a colleague's answer continued is told to its chat through the sink the chat
      // publishes later: its getter reaches the execute deps. Slice 1c — and the owner's reminder of a colleague's ask
      // comes from the mailer that emails it.
      expect(typeof context.executeDeps.getRunSettledSink).toBe('function');
      expect(typeof context.executeDeps.deliverOwnerCheckPersonAsk).toBe('function');
      expect(typeof context.executeDeps.remindOwnerCheckPersonAsk).toBe('function');
      // Ruling 23, step 23f — and the word to a colleague that a newer version replaced their request, from that mailer:
      // a request no newer version replaced is told nothing.
      expect(await context.executeDeps.tellOwnerCheckPersonReplaced?.('ask-person-unknown')).toEqual({ sent: 0 });
      // Published after the block was composed, as the listeners publish it.
      const onAsk = vi.fn(async (_ask: unknown) => undefined);
      const decided = vi.fn();
      const advisor: OwnerAskAdvisor = { onAsk, adviceOf: () => null, decided };
      context.publishAskAdvisor!(advisor);
      await context.executeDeps.checkpointStore!.write({ checkpoint_id: 'cp-composed', run_id: 'run-composed',
        recipe_id: 'refund-on-request', gated_step_id: 'refund', step_state: {}, created_at: Date.now() } as Checkpoint);
      const { ask_id } = await block.ask({ text: 'Approve the refund?' },
        [{ id: 'approve', label: 'Approve' }, { id: 'deny', label: 'Deny' }],
        { kind: 'gateway.preflight', payload: { checkpoint_id: 'cp-composed', run_id: 'run-composed',
          recipe_id: 'refund-on-request', gated_step_id: 'refund' } });
      expect(onAsk).toHaveBeenCalledTimes(1);
      expect(onAsk.mock.calls[0]![0]).toMatchObject({ ask_id, handler_kind: 'gateway.preflight',
        handler_payload: { checkpoint_id: 'cp-composed' } });
      await block.submitAnswer({ ask_id, option: 'deny', via: 'ui' });
      await vi.waitFor(() => expect(decided).toHaveBeenCalledWith('cp-composed', 'declined'));
      // D-410 ruling 22, step 3a — and kept as the owner's decision of its chain, through the store the storage composed.
      await vi.waitFor(() => expect(storage.runDecisionStore.forChain('run-composed')).toEqual([expect.objectContaining({
        by: 'owner', verdict: 'refused', via: 'ui', step_id: 'refund' })]));
      expect(context.executeDeps.runDecisions).toBe(storage.runDecisionStore);
      // Withdrawn: the next ask reaches no advisor.
      context.publishAskAdvisor!(undefined);
      await block.ask({ text: 'Approve?' }, [{ id: 'approve', label: 'Approve' }],
        { kind: 'gateway.preflight', payload: { checkpoint_id: 'cp-other', run_id: 'run-other', recipe_id: 'r', gated_step_id: 's' } });
      expect(onAsk).toHaveBeenCalledTimes(1);
    } finally {
      storage.db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
