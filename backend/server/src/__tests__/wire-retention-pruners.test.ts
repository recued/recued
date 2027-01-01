import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Checkpoint } from '@recued/contracts';
import { buildAuditEntry } from '@recued/storage';

import { createInMemoryCollection, createRecuedPlanStore } from '@recued/storage';
import type { RecuedPlan } from '@recued/contracts';
import {
  composeRetentionPruners,
  WEBHOOK_RETENTION_BATCH,
  WEBHOOK_RETENTION_BATCHES_PER_TICK,
  ENGAGEMENT_LEDGER_COMPACT_BATCH,
  ENGAGEMENT_LEDGER_BATCHES_PER_TICK,
  COMMIT_SECRETS_BATCH,
  COMMIT_SECRETS_BATCHES_PER_TICK,
  LEDGER_RETENTION_BATCH,
  LEDGER_RETENTION_BATCHES_PER_TICK,
} from '../composition/bin/wire-retention-pruners.js';
import { HELD_WRITE_EXPIRED_MESSAGE } from '../chat-held-writes.js';
import { createGatedActionStore, type GatedActionRecord } from '../gated-action-store.js';

type RegisteredInterval = {
  name: string;
  intervalMs: number;
  tick: () => Promise<void> | void;
  fireImmediate: boolean;
};

const makeBackgroundServices = () => ({
  registerInterval: vi.fn(),
  register: vi.fn(),
});

const makeRuntimeConfig = (value: number | Error = 3600) => ({
  get: vi.fn(() => {
    if (value instanceof Error) {
      throw value;
    }

    return value;
  }),
});

const makeAuditRetention = () => ({
  runSafe: vi.fn(),
});

const makeS2sPreviewStore = () => ({
  pruneExpired: vi.fn(),
});

const makeCorrectionEventsStore = () => ({
  pruneOlderThan: vi.fn(),
});

const composeWithDeps = (overrides: Record<string, unknown> = {}) => {
  const backgroundServices = makeBackgroundServices();
  composeRetentionPruners({
    backgroundServices,
    runtimeConfig: makeRuntimeConfig(),
    auditRetention: undefined,
    s2sPreviewStore: undefined,
    correctionEventsStore: undefined,
    ...overrides,
  } as any);

  return backgroundServices.registerInterval.mock.calls.map(
    ([registration]) => registration,
  ) as RegisteredInterval[];
};

afterEach(() => {
  vi.useRealTimers();
});

describe('composeRetentionPruners per-pruner gating', () => {
  it('registers no intervals when all three stores are absent', () => {
    expect(composeWithDeps()).toHaveLength(0);
  });

  it('registers only audit-prune when audit retention is present', () => {
    const registrations = composeWithDeps({
      auditRetention: makeAuditRetention(),
    });

    expect(registrations).toHaveLength(1);
    expect(registrations[0].name).toBe('audit-prune');
  });

  it('registers only s2s-preview-prune when the s2s preview store is present', () => {
    const registrations = composeWithDeps({
      s2sPreviewStore: makeS2sPreviewStore(),
    });

    expect(registrations).toHaveLength(1);
    expect(registrations[0].name).toBe('s2s-preview-prune');
  });

  it('registers only correction-events-prune when the correction events store is present', () => {
    const registrations = composeWithDeps({
      correctionEventsStore: makeCorrectionEventsStore(),
    });

    expect(registrations).toHaveLength(1);
    expect(registrations[0].name).toBe('correction-events-prune');
  });

  it('registers callback retention only when both mailbox and token stores are present', () => {
    const mailbox = {
      list: vi.fn(async () => []),
      read: vi.fn(),
      compareAndSet: vi.fn(),
    };
    const tokenStore = {
      getTokenById: vi.fn(() => null),
      drainAuthorityChanges: vi.fn(async () => undefined),
    };

    expect(composeWithDeps({ mcpRecipeCallbackStore: mailbox })).toHaveLength(0);
    expect(composeWithDeps({ mcpRecipeCallbackTokenStore: tokenStore })).toHaveLength(0);
    const registrations = composeWithDeps({
      mcpRecipeCallbackStore: mailbox,
      mcpRecipeCallbackTokenStore: tokenStore,
    });

    expect(registrations).toHaveLength(1);
    expect(registrations[0]).toMatchObject({
      name: 'mcp-recipe-callback-prune',
      intervalMs: 3_600_000,
      fireImmediate: true,
    });
  });

  it('registers all pruners in audit, s2s, correction order', () => {
    const registrations = composeWithDeps({
      auditRetention: makeAuditRetention(),
      s2sPreviewStore: makeS2sPreviewStore(),
      correctionEventsStore: makeCorrectionEventsStore(),
    });

    expect(registrations.map((registration) => registration.name)).toEqual([
      'audit-prune',
      's2s-preview-prune',
      'correction-events-prune',
    ]);
  });
});

describe('D-240 slice 4 — reception credential retention', () => {
  const credentialStore = () => ({
    purge: vi.fn(() => 0),
    listDeferred: vi.fn(() => []),
    resolveDeferred: vi.fn(() => true),
    issue: vi.fn(),
    peek: vi.fn(),
    consume: vi.fn(),
  });

  it('⛔⛔ REGISTERS — the whole slice turns on this, and `purge` had no caller at all', () => {
    // D-210 Appendix B shipped `purge` and never registered it, so
    // `reception_manage_credentials` has been append-only — and D-240 slice 2's
    // `ceiling_at` backstop was resting on a collector that never ran. A
    // registration that compiles but is never reached would repeat exactly that,
    // one layer up. So this asserts the NAME appears.
    const names = composeWithDeps({ receptionCredentialStore: credentialStore() })
      .map((r) => r.name);
    expect(names).toContain('reception-credential-retention');
  });

  it('⚠ and does NOT register without the store — the db-less posture', () => {
    expect(composeWithDeps().map((r) => r.name))
      .not.toContain('reception-credential-retention');
  });

  it('the tick PURGES, with the injected clock', () => {
    const store = credentialStore();
    const [registration] = composeWithDeps({
      receptionCredentialStore: store,
      now: () => 4_242,
    }).filter((r) => r.name === 'reception-credential-retention');
    registration!.tick();
    expect(store.purge).toHaveBeenCalledWith(4_242);
  });

  it('⛔ STAMPS BEFORE IT PURGES — reversed costs an interval of retention', () => {
    const order: string[] = [];
    const store = {
      ...credentialStore(),
      listDeferred: vi.fn(() => { order.push('stamp'); return []; }),
      purge: vi.fn(() => { order.push('purge'); return 0; }),
    };
    const [registration] = composeWithDeps({
      receptionCredentialStore: store,
      receptionRecordCompletion: () => null,
    }).filter((r) => r.name === 'reception-credential-retention');
    registration!.tick();
    expect(order).toEqual(['stamp', 'purge']);
  });

  it('⚠ purges even with NO completion reader — the collector is not optional', () => {
    // The stamp needs a reader; the collector does not. Gating both on the
    // reader would leave a server with no work-entity store append-only forever.
    const store = credentialStore();
    const [registration] = composeWithDeps({ receptionCredentialStore: store })
      .filter((r) => r.name === 'reception-credential-retention');
    registration!.tick();
    expect(store.purge).toHaveBeenCalled();
    expect(store.listDeferred).not.toHaveBeenCalled();
  });

  it('a throwing pass does not crash the tick', () => {
    const store = { ...credentialStore(), purge: vi.fn(() => { throw new Error('db gone'); }) };
    const [registration] = composeWithDeps({ receptionCredentialStore: store })
      .filter((r) => r.name === 'reception-credential-retention');
    expect(() => registration!.tick()).not.toThrow();
  });
});

describe('composeRetentionPruners MCP recipe callback retention', () => {
  it('runs the real mailbox sweep with the injected clock and contains failures', async () => {
    const mailbox = {
      list: vi.fn(async () => []),
      read: vi.fn(),
      compareAndSet: vi.fn(),
    };
    const tokenStore = {
      getTokenById: vi.fn(() => null),
      drainAuthorityChanges: vi.fn(async () => undefined),
    };
    const registrations = composeWithDeps({
      mcpRecipeCallbackStore: mailbox,
      mcpRecipeCallbackTokenStore: tokenStore,
      now: () => 999_000,
    });

    await expect(registrations[0]!.tick()).resolves.toBeUndefined();
    expect(mailbox.list).toHaveBeenCalledWith('mcp.recipe-callback');

    mailbox.list.mockRejectedValueOnce(new Error('shared store unavailable'));
    await expect(registrations[0]!.tick()).resolves.toBeUndefined();
  });

  it('registers a shutdown drain for authority-triggered cleanup', async () => {
    const backgroundServices = makeBackgroundServices();
    const tokenStore = {
      getTokenById: vi.fn(() => null),
      drainAuthorityChanges: vi.fn(async () => undefined),
    };
    composeRetentionPruners({
      backgroundServices: backgroundServices as any,
      runtimeConfig: makeRuntimeConfig() as any,
      auditRetention: undefined,
      s2sPreviewStore: undefined,
      correctionEventsStore: undefined,
      mcpRecipeCallbackStore: {
        list: vi.fn(async () => []),
        read: vi.fn(),
        compareAndSet: vi.fn(),
      },
      mcpRecipeCallbackTokenStore: tokenStore,
    });

    expect(backgroundServices.register).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'mcp-recipe-callback-authority-drain',
        kind: 'emitter',
      }),
    );
    const service = backgroundServices.register.mock.calls[0]![0] as {
      stop: () => Promise<void> | void;
    };
    await service.stop();
    expect(tokenStore.drainAuthorityChanges).toHaveBeenCalledOnce();
  });
});

describe('composeRetentionPruners D-214 expiry handoff', () => {
  it('finalizes the exact chat turn carried by the expired run source', async () => {
    const now = 4_000_000_000;
    const cp: Checkpoint = {
      checkpoint_id: 'cp-chat',
      run_id: 'run-chat',
      recipe_id: 'mail.send',
      gated_step_id: 'send',
      step_state: {},
      created_at: 1,
    };
    let deleted = false;
    let current = buildAuditEntry({
      recipe_id: 'mail.send',
      recipe_hash: 'hash',
      commit_status: 'awaiting_approval',
      duration_ms: 1,
      errors: [],
      config_snapshot: {},
      trigger_url: null,
      trigger_source: 'manual',
      instance_id: 'server',
      run_id: 'run-chat',
      now: 1,
      checkpoint_id: 'cp-chat',
      execution_source: {
        channel: 'chat',
        actor: 'user_self',
        chat_session_id: 'session-chat',
        user_id: 'owner',
        turn_id: 'turn-chat',
      },
    });
    const checkpointStore = {
      list: vi.fn(async () => [cp]),
      get: vi.fn(async () => deleted ? null : cp),
      delete: vi.fn(async () => {
        deleted = true;
      }),
    };
    const auditLog = {
      get: vi.fn(async () => current),
      append: vi.fn(async (entry) => {
        current = entry;
      }),
      logActivity: vi.fn(async () => undefined),
    };
    const finalizeTurn = vi.fn(async () => undefined);
    const registrations = composeWithDeps({
      checkpointStore,
      auditLog,
      executionCaseLifecycle: { finalizeTurn },
      runtimeConfig: {
        get: vi.fn(() => 30),
      },
      now: () => now,
    });

    expect(registrations).toHaveLength(1);
    expect(registrations[0]!.name).toBe('checkpoint-stale-prune');
    registrations[0]!.tick();
    await vi.waitFor(() => {
      expect(finalizeTurn).toHaveBeenCalledWith({
        session_id: 'session-chat',
        turn_id: 'turn-chat',
      });
    });
    expect(deleted).toBe(true);
    expect(current.commit_status).toBe('failed');
  });
});

// D-188 — the owner's pause (the emergency stop: nothing leaves) holds the stale-approval sweep: it
// withdraws prompts from Slack and Telegram and tells the owner, and an approval cannot be
// approved during a pause, so expiring one then would end it without a chance.
describe('composeRetentionPruners D-188 — the stale-approval sweep waits while paused', () => {
  it('expires nothing while paused, and sweeps once resumed', async () => {
    let paused = true;
    const list = vi.fn(async () => []);
    const registrations = composeWithDeps({
      checkpointStore: { list, get: vi.fn(async () => null), delete: vi.fn(async () => undefined) },
      auditLog: { get: vi.fn(async () => null), append: vi.fn(async () => undefined), logActivity: vi.fn(async () => undefined) },
      runtimeConfig: { get: vi.fn(() => 30) },
      isPaused: () => paused,
    });
    const sweep = registrations.find((r) => r.name === 'checkpoint-stale-prune')!;
    await sweep.tick();
    expect(list).not.toHaveBeenCalled();
    paused = false;
    await sweep.tick();
    expect(list).toHaveBeenCalled();
  });
});

describe('composeRetentionPruners D-337 slice R — a held recipe run that expired reaches its conversation', () => {
  // Before, only a held write's expiry was told to the chat (`onRawOpExpired`): a held recipe
  // run's conversation never heard, its call kept "waiting to hear back", and the model's next
  // turn read it as pending.
  const NOW = 4_000_000_000;
  const chatSource = {
    channel: 'chat', actor: 'user_self', chat_session_id: 'session-chat', user_id: 'owner', turn_id: 'turn-chat',
  } as const;
  const expireOne = async (execution_source: typeof chatSource | undefined) => {
    const cp: Checkpoint = {
      checkpoint_id: 'cp-recipe', run_id: 'run-recipe', recipe_id: 'kitchen/remove-event',
      gated_step_id: 'remove', step_state: {}, created_at: 1,
    };
    let deleted = false;
    let current = buildAuditEntry({
      recipe_id: 'kitchen/remove-event', recipe_hash: 'hash', commit_status: 'awaiting_approval',
      duration_ms: 1, errors: [], config_snapshot: {}, trigger_url: null, trigger_source: 'manual',
      instance_id: 'server', run_id: 'run-recipe', now: 1, checkpoint_id: 'cp-recipe',
      ...(execution_source !== undefined ? { execution_source } : {}),
    });
    const chatRunSettledSink = vi.fn();
    const registrations = composeWithDeps({
      checkpointStore: {
        list: vi.fn(async () => [cp]),
        get: vi.fn(async () => deleted ? null : cp),
        delete: vi.fn(async () => { deleted = true; }),
      },
      auditLog: {
        get: vi.fn(async () => current),
        append: vi.fn(async (entry) => { current = entry; }),
        logActivity: vi.fn(async () => undefined),
      },
      chatRunSettledSink,
      runtimeConfig: { get: vi.fn(() => 30) },
      now: () => NOW,
    });
    // The whole pass, `onExpired` included, so a sink not called is one never called.
    await registrations.find((r) => r.name === 'checkpoint-stale-prune')!.tick();
    expect(deleted).toBe(true);
    return { chatRunSettledSink, retired: () => current };
  };

  it('tells the chat\'s run-settled sink, under the run\'s own source, in a held write\'s words', async () => {
    const { chatRunSettledSink, retired } = await expireOne(chatSource);
    expect(retired().commit_status).toBe('failed');
    expect(chatRunSettledSink).toHaveBeenCalledTimes(1);
    expect(chatRunSettledSink).toHaveBeenCalledWith({
      execution_source: chatSource,
      run_id: 'run-recipe',
      tool_name: 'kitchen/remove-event',
      result: { success: false, expired: true, message: HELD_WRITE_EXPIRED_MESSAGE },
      ts: NOW,
    });
  });

  it('⛔ CONTROL: a run nothing started from a conversation tells no one', async () => {
    const { chatRunSettledSink, retired } = await expireOne(undefined);
    expect(retired().commit_status).toBe('failed');
    expect(chatRunSettledSink).not.toHaveBeenCalled();
  });
});

describe('composeRetentionPruners D-410 ruling 23, step 23a — an expired approval ends its knot', () => {
  // A held run whose approval expired was retired `failed` and published nothing: a workflow listening for its failure
  // never heard. Its outcome is now published, with why, and the knot keeps its exit, whether or not a chat is there.
  const NOW = 4_000_000_000;
  const exits = () => ({ forChain: vi.fn(() => []), recordExit: vi.fn() });

  it('a held run: its run-outcome event, `failed` because nobody answered, and its exit', async () => {
    const cp: Checkpoint = {
      checkpoint_id: 'cp-recipe', run_id: 'run-recipe', recipe_id: 'kitchen/remove-event',
      gated_step_id: 'remove', step_state: {}, created_at: 1,
      // D-428 §5.3 — an email that failed its sender check started it, which its outcome says.
      starting_email: 'failed',
    };
    let deleted = false;
    let current = { ...buildAuditEntry({
      recipe_id: 'kitchen/remove-event', recipe_hash: 'hash', commit_status: 'awaiting_approval',
      duration_ms: 1, errors: [], config_snapshot: {}, trigger_url: null, trigger_source: 'manual',
      instance_id: 'server', run_id: 'run-recipe', now: 1, checkpoint_id: 'cp-recipe',
    }), dish_id: 'dsh_rm' };
    const runDecisions = exits();
    const emit = vi.fn();
    const workflowStates = { knotEnded: vi.fn(async () => undefined), sweep: vi.fn(async () => 0) };
    const registrations = composeWithDeps({
      checkpointStore: {
        list: vi.fn(async () => [cp]),
        get: vi.fn(async () => deleted ? null : cp),
        delete: vi.fn(async () => { deleted = true; }),
      },
      auditLog: {
        get: vi.fn(async () => current),
        append: vi.fn(async (entry) => { current = entry; }),
        logActivity: vi.fn(async () => undefined),
      },
      runDecisions,
      warehouseBus: { emit },
      // D-410 ruling 23, step 23b — the run is a knot of a bill's workflow, which its outcome names.
      workflows: { knotOf: vi.fn((chain_id: string) => (chain_id === 'run-recipe'
        ? { chain_id, workflow_id: 'wf_bill', branch_id: 'run-first', at: 1 } : undefined)) },
      // D-410 ruling 23, step 23c — and its knot ends, nobody having answered.
      workflowStates,
      runtimeConfig: { get: vi.fn(() => 30) },
      now: () => NOW,
    });
    await registrations.find((r) => r.name === 'checkpoint-stale-prune')!.tick();
    expect(deleted).toBe(true);
    expect(current.commit_status).toBe('failed');
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit.mock.calls[0]![0]).toMatchObject({ platform: 'run', slug: 'kitchen/remove-event', entity_type: 'dsh_rm',
      event_kind: 'failed', record_id: 'run-recipe', record: { outcome: 'failed', reason: 'nobody_answered',
        workflow_id: 'wf_bill', branch_id: 'run-first', starting_email: 'failed' } });
    expect(runDecisions.recordExit).toHaveBeenCalledWith({ chain_id: 'run-recipe', kind: 'run', reason: 'nobody_answered',
      recipe_id: 'kitchen/remove-event', dish_id: 'dsh_rm' });
    expect(workflowStates.knotEnded).toHaveBeenCalledWith('run-recipe', 'nobody_answered');
  });

  it('step 23c: the workflows not ended are checked hourly, never while the server is paused', async () => {
    const sweep = vi.fn(async () => 3);
    let paused = false;
    const registrations = composeWithDeps({ workflowStates: { knotEnded: vi.fn(), sweep }, isPaused: () => paused });
    const tick = registrations.find((r) => r.name === 'workflow-states')!;
    expect(tick).toMatchObject({ intervalMs: 3_600_000 });
    await tick.tick();
    expect(sweep).toHaveBeenCalledTimes(1);
    paused = true;
    await tick.tick();
    expect(sweep).toHaveBeenCalledTimes(1);
    // A sweep that throws is the next pass's to retry.
    paused = false;
    sweep.mockRejectedValueOnce(new Error('disk I/O error'));
    await expect(tick.tick()).resolves.toBeUndefined();
    expect(composeWithDeps().some((r) => r.name === 'workflow-states')).toBe(false);
  });

  it('a held call: its exit, nobody having answered, and the conversation it came from', async () => {
    const raw: Checkpoint = {
      checkpoint_id: 'cp-raw', run_id: 'run-raw', step_state: {}, created_at: NOW - 40 * 86_400_000,
      raw_op: {
        op_id: 'seller.mail.send', catalog_slug: 'mail', operation: 'send', connection_name: 'work-mail',
        op_args: { to: 'team@example.test' }, risk_tier: 'write',
        execution_source: { channel: 'chat', actor: 'user_self', chat_session_id: 's1', user_id: 'owner' },
      },
    } as Checkpoint;
    let deleted = false;
    const runDecisions = exits();
    const registrations = composeWithDeps({
      checkpointStore: {
        list: vi.fn(async () => [raw]),
        get: vi.fn(async () => deleted ? null : raw),
        delete: vi.fn(async () => { deleted = true; }),
      },
      auditLog: { get: vi.fn(async () => null), append: vi.fn(async () => undefined), logActivity: vi.fn(async () => undefined) },
      gatedActionStore: createGatedActionStore(createInMemoryCollection<GatedActionRecord>(),
        { newActionRef: () => 'action-raw', now: () => NOW }),
      runDecisions,
      runtimeConfig: { get: vi.fn(() => 30) },
      now: () => NOW,
    });
    await registrations.find((r) => r.name === 'checkpoint-stale-prune')!.tick();
    expect(deleted).toBe(true);
    expect(runDecisions.recordExit).toHaveBeenCalledWith({ chain_id: 'run-raw', kind: 'call', reason: 'nobody_answered',
      conversation: { channel: 'chat', session_id: 's1' } });
  });
});

describe('composeRetentionPruners checkpoint-stale-prune — a call held for a colleague who wrote back', () => {
  it('is kept while their ask is open, however old, and cleared once it is not', async () => {
    const NOW = Date.parse('2026-12-25T09:00:00.000Z');
    const raw: Checkpoint = {
      checkpoint_id: 'cp-raw', run_id: 'run-raw', step_state: {}, created_at: NOW - 40 * 86_400_000,
      raw_op: {
        op_id: 'acme.pay', catalog_slug: 'acme', operation: 'pay', connection_name: 'acme', op_args: {}, risk_tier: 'write',
        waiting_for: 'colleague', execution_source: { channel: 'chat', actor: 'user_self', chat_session_id: 's1', user_id: 'owner' },
      },
    } as Checkpoint;
    const remove = vi.fn(async () => undefined);
    let open: { checkpoint_id: string } | undefined = { checkpoint_id: 'cp-raw' };
    const colleagueAsks = { waitingFor: vi.fn((_run_id: string) => open) };
    const registrations = composeWithDeps({
      checkpointStore: { list: vi.fn(async () => [raw]), get: vi.fn(async () => raw), delete: remove },
      auditLog: { get: vi.fn(async () => null), append: vi.fn(async () => undefined), logActivity: vi.fn(async () => undefined) },
      gatedActionStore: createGatedActionStore(createInMemoryCollection<GatedActionRecord>(), { newActionRef: () => 'action-raw', now: () => NOW }),
      colleagueAsks, runtimeConfig: { get: vi.fn(() => 30) }, now: () => NOW,
    });
    const tick = registrations.find((r) => r.name === 'checkpoint-stale-prune')!.tick;
    await tick();
    expect(colleagueAsks.waitingFor).toHaveBeenCalledWith('run-raw');
    expect(remove).not.toHaveBeenCalled();
    // An ask of the run's at a later hold is not this one's; none at all: it was lost.
    open = { checkpoint_id: 'cp-newer' };
    await tick();
    expect(remove).toHaveBeenCalledTimes(1);
    open = undefined;
    await tick();
    expect(remove).toHaveBeenCalledTimes(2);
  });
});

describe('composeRetentionPruners audit-prune', () => {
  it.each([
    [120, 120_000],
    [30, 60_000],
    [3600, 3_600_000],
  ])('uses %i seconds as %i milliseconds', (seconds, intervalMs) => {
    const runtimeConfig = makeRuntimeConfig(seconds);
    const registrations = composeWithDeps({
      runtimeConfig,
      auditRetention: makeAuditRetention(),
    });

    expect(runtimeConfig.get).toHaveBeenCalledWith('audit.prune_interval_s');
    expect(registrations[0]).toMatchObject({
      name: 'audit-prune',
      intervalMs,
      fireImmediate: true,
    });
  });

  it('falls back to one hour when runtime config throws', () => {
    const registrations = composeWithDeps({
      runtimeConfig: makeRuntimeConfig(new Error('config unavailable')),
      auditRetention: makeAuditRetention(),
    });

    expect(registrations[0].intervalMs).toBe(3_600_000);
    expect(registrations[0].fireImmediate).toBe(true);
  });

  it('invokes runSafe from the tick', () => {
    const auditRetention = makeAuditRetention();
    const registrations = composeWithDeps({ auditRetention });

    registrations[0].tick();

    expect(auditRetention.runSafe).toHaveBeenCalledTimes(1);
  });

  it('contains a rejected runSafe promise', async () => {
    const auditRetention = makeAuditRetention();
    const rejected = Promise.reject(new Error('best-effort audit failure'));
    rejected.catch(() => {});
    auditRetention.runSafe.mockReturnValue(rejected);
    const registrations = composeWithDeps({ auditRetention });

    await expect(registrations[0].tick()).resolves.toBeUndefined();
    expect(auditRetention.runSafe).toHaveBeenCalledTimes(1);
  });
});

describe('composeRetentionPruners s2s-preview-prune', () => {
  it('registers the fixed one-hour interval and fireImmediate', () => {
    const registrations = composeWithDeps({
      s2sPreviewStore: makeS2sPreviewStore(),
    });

    expect(registrations[0]).toMatchObject({
      name: 's2s-preview-prune',
      intervalMs: 3_600_000,
      fireImmediate: true,
    });
  });

  it('passes the injected now value to pruneExpired', () => {
    const s2sPreviewStore = makeS2sPreviewStore();
    const registrations = composeWithDeps({
      s2sPreviewStore,
      now: () => 999_000,
    });

    registrations[0].tick();

    expect(s2sPreviewStore.pruneExpired).toHaveBeenCalledWith(999_000);
  });

  it('passes Date.now when now is undefined', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_234_567);
    const s2sPreviewStore = makeS2sPreviewStore();
    const registrations = composeWithDeps({ s2sPreviewStore });

    registrations[0].tick();

    expect(s2sPreviewStore.pruneExpired).toHaveBeenCalledWith(1_234_567);
  });

  it('swallows pruneExpired throws', () => {
    const s2sPreviewStore = makeS2sPreviewStore();
    s2sPreviewStore.pruneExpired.mockImplementation(() => {
      throw new Error('prune failed');
    });
    const registrations = composeWithDeps({ s2sPreviewStore });

    expect(() => registrations[0].tick()).not.toThrow();
  });
});

describe('composeRetentionPruners correction-events-prune', () => {
  it('registers the fixed daily interval and fireImmediate', () => {
    const registrations = composeWithDeps({
      correctionEventsStore: makeCorrectionEventsStore(),
    });

    expect(registrations[0]).toMatchObject({
      name: 'correction-events-prune',
      intervalMs: 86_400_000,
      fireImmediate: true,
    });
  });

  it('passes the injected now value to pruneOlderThan', () => {
    const correctionEventsStore = makeCorrectionEventsStore();
    const registrations = composeWithDeps({
      correctionEventsStore,
      now: () => 999_000,
    });

    registrations[0].tick();

    expect(correctionEventsStore.pruneOlderThan).toHaveBeenCalledWith(999_000);
  });

  it('passes Date.now when now is undefined', () => {
    vi.useFakeTimers();
    vi.setSystemTime(7_654_321);
    const correctionEventsStore = makeCorrectionEventsStore();
    const registrations = composeWithDeps({ correctionEventsStore });

    registrations[0].tick();

    expect(correctionEventsStore.pruneOlderThan).toHaveBeenCalledWith(7_654_321);
  });

  it('swallows pruneOlderThan throws', () => {
    const correctionEventsStore = makeCorrectionEventsStore();
    correctionEventsStore.pruneOlderThan.mockImplementation(() => {
      throw new Error('prune failed');
    });
    const registrations = composeWithDeps({ correctionEventsStore });

    expect(() => registrations[0].tick()).not.toThrow();
  });
});

describe('composeRetentionPruners now seam and call independence', () => {
  it('passes the injected now value to both time-based pruners', () => {
    const s2sPreviewStore = makeS2sPreviewStore();
    const correctionEventsStore = makeCorrectionEventsStore();
    const registrations = composeWithDeps({
      s2sPreviewStore,
      correctionEventsStore,
      now: () => 999_000,
    });

    registrations[0].tick();
    registrations[1].tick();

    expect(s2sPreviewStore.pruneExpired).toHaveBeenCalledWith(999_000);
    expect(correctionEventsStore.pruneOlderThan).toHaveBeenCalledWith(999_000);
  });

  it('keeps registrations from separate helper calls independent', () => {
    const firstStore = makeS2sPreviewStore();
    const secondStore = makeS2sPreviewStore();
    const firstRegistrations = composeWithDeps({
      s2sPreviewStore: firstStore,
      now: () => 111,
    });
    const secondRegistrations = composeWithDeps({
      s2sPreviewStore: secondStore,
      now: () => 222,
    });

    firstRegistrations[0].tick();
    secondRegistrations[0].tick();

    expect(firstStore.pruneExpired).toHaveBeenCalledWith(111);
    expect(secondStore.pruneExpired).toHaveBeenCalledWith(222);
  });
});

// D-201 (2026-11-28, the owner: "hook up the webhook store's auto cleanup") — the webhook delivery store's
// retention had no caller, so its 7- and 45-day windows held only when the owner pruned by hand.
describe('D-201 — the webhook delivery store\'s retention runs on its own', () => {
  const store = (results: boolean[]) => {
    const calls: Array<[number, number]> = [];
    let i = 0;
    return {
      calls,
      pruneBatch: vi.fn((at: number, limit: number) => {
        calls.push([at, limit]);
        const more = results[i] ?? false;
        i += 1;
        return { payloads_deleted: 0, outbox_rows_deleted: 0, events_deleted: 0, deliveries_deleted: 0, rejected_summaries_deleted: 0, more };
      }),
    };
  };

  it('⛔⛔ REGISTERS, hourly and at start-up — its `prune` had no caller at all', () => {
    const registration = composeWithDeps({ webhookDeliveryStore: store([]) })
      .find((r) => r.name === 'webhook-delivery-retention');
    expect(registration).toMatchObject({ intervalMs: 3_600_000, fireImmediate: true });
  });

  it('⚠ and does NOT register without the store — the db-less posture', () => {
    expect(composeWithDeps().map((r) => r.name)).not.toContain('webhook-delivery-retention');
  });

  it('works a batch at a time with the injected clock, while a batch says there is more', async () => {
    const s = store([true, true, false, true]);
    const [registration] = composeWithDeps({ webhookDeliveryStore: s, now: () => 4_242 })
      .filter((r) => r.name === 'webhook-delivery-retention');
    await registration!.tick();
    // Three batches: the third said it was done, so the fourth result is never asked for.
    expect(s.calls).toEqual([[4_242, WEBHOOK_RETENTION_BATCH], [4_242, WEBHOOK_RETENTION_BATCH], [4_242, WEBHOOK_RETENTION_BATCH]]);
  });

  it('⛔ stops at its batches a tick: shutdown waits for a tick in flight, so a backlog drains over ticks', async () => {
    const s = store(Array.from({ length: WEBHOOK_RETENTION_BATCHES_PER_TICK + 10 }, () => true));
    const [registration] = composeWithDeps({ webhookDeliveryStore: s })
      .filter((r) => r.name === 'webhook-delivery-retention');
    await registration!.tick();
    expect(s.calls).toHaveLength(WEBHOOK_RETENTION_BATCHES_PER_TICK);
  });

  it('⛔ lets the server run between batches', async () => {
    // Something queued on the event loop while the tick works runs before its second batch.
    const order: string[] = [];
    const s = {
      pruneBatch: vi.fn(() => {
        order.push('batch');
        if (order.length === 1) setImmediate(() => order.push('server'));
        return { payloads_deleted: 0, outbox_rows_deleted: 0, events_deleted: 0, deliveries_deleted: 0, rejected_summaries_deleted: 0, more: order.filter((o) => o === 'batch').length < 2 };
      }),
    };
    const [registration] = composeWithDeps({ webhookDeliveryStore: s })
      .filter((r) => r.name === 'webhook-delivery-retention');
    await registration!.tick();
    expect(order).toEqual(['batch', 'server', 'batch']);
  });

  it('a throwing batch does not crash the tick', async () => {
    const s = { pruneBatch: vi.fn(() => { throw new Error('db gone'); }) };
    const [registration] = composeWithDeps({ webhookDeliveryStore: s })
      .filter((r) => r.name === 'webhook-delivery-retention');
    await expect(Promise.resolve(registration!.tick())).resolves.toBeUndefined();
  });
});

// 2026-11-28 (the owner: "do 1") — two more cleanups that had no caller.
describe('the engagement ledger\'s compaction and each plan\'s own retention run on their own', () => {
  it('⛔⛔ the ledger compacts hourly and at start-up, a batch at a time, until a batch comes back short', async () => {
    const calls: Array<[number, number | undefined]> = [];
    const results = [ENGAGEMENT_LEDGER_COMPACT_BATCH, ENGAGEMENT_LEDGER_COMPACT_BATCH, 17, ENGAGEMENT_LEDGER_COMPACT_BATCH];
    const ledger = { compactInboundEventLedger: vi.fn((now: number, limit?: number) => { calls.push([now, limit]); return results[calls.length - 1] ?? 0; }) };
    const [registration] = composeWithDeps({ engagementLedger: ledger, now: () => 777 })
      .filter((r) => r.name === 'engagement-inbound-ledger-compact');
    expect(registration).toMatchObject({ intervalMs: 3_600_000, fireImmediate: true });
    await registration!.tick();
    expect(calls).toEqual([[777, ENGAGEMENT_LEDGER_COMPACT_BATCH], [777, ENGAGEMENT_LEDGER_COMPACT_BATCH], [777, ENGAGEMENT_LEDGER_COMPACT_BATCH]]);
    // And never more than its batches a tick.
    const full = { compactInboundEventLedger: vi.fn(() => ENGAGEMENT_LEDGER_COMPACT_BATCH) };
    const [again] = composeWithDeps({ engagementLedger: full }).filter((r) => r.name === 'engagement-inbound-ledger-compact');
    await again!.tick();
    expect(full.compactInboundEventLedger).toHaveBeenCalledTimes(ENGAGEMENT_LEDGER_BATCHES_PER_TICK);
  });

  it('⛔⛔ each plan goes once its own days are up; one whose days cannot be read stays', async () => {
    const DAY = 86_400_000;
    const NOW = 1_000 * DAY;
    const plan = (plan_id: string, ageDays: number, retain_for_days: unknown) =>
      ({ plan_id, started_at: NOW - ageDays * DAY, audit_policy: { retain_for_days, high_assurance: false, redact_user_request: false } });
    const stored = [plan('old-90', 100, 90), plan('young-90', 30, 90), plan('old-365', 100, 365), plan('zero', 1, 0),
      plan('broken', 500, 'ninety'), plan('negative', 500, -1)];
    const deleted: string[] = [];
    const plans = {
      list: vi.fn(async (opts?: { order?: string }) => { expect(opts).toEqual({ order: 'asc' }); return stored; }),
      delete: vi.fn(async (id: string) => { deleted.push(id); return true; }),
    };
    const [registration] = composeWithDeps({ recuedPlanStore: plans, now: () => NOW })
      .filter((r) => r.name === 'recued-plan-retention');
    expect(registration).toMatchObject({ intervalMs: 86_400_000, fireImmediate: true });
    await registration!.tick();
    expect(deleted).toEqual(['old-90', 'zero']);
  });

  it('⚠ neither registers without its store, and a failing pass does not crash the tick', async () => {
    const names = composeWithDeps().map((r) => r.name);
    expect(names).not.toContain('engagement-inbound-ledger-compact');
    expect(names).not.toContain('recued-plan-retention');
    const [ledgerTick] = composeWithDeps({ engagementLedger: { compactInboundEventLedger: () => { throw new Error('db gone'); } } })
      .filter((r) => r.name === 'engagement-inbound-ledger-compact');
    await expect(Promise.resolve(ledgerTick!.tick())).resolves.toBeUndefined();
    const [planTick] = composeWithDeps({ recuedPlanStore: { list: async () => { throw new Error('db gone'); }, delete: async () => true } })
      .filter((r) => r.name === 'recued-plan-retention');
    await expect(Promise.resolve(planTick!.tick())).resolves.toBeUndefined();
  });
});

describe('each plan\'s own retention, over the real plan store', () => {
  it('⛔ reads the days a real, validated plan carries, and deletes only the plans past them', async () => {
    const DAY = 86_400_000;
    const NOW = 1_800_000_000_000;
    const store = createRecuedPlanStore(createInMemoryCollection<RecuedPlan>());
    // As the plan store's own tests build one: the validator gates every append.
    const plan = (plan_id: string, ageDays: number, retain_for_days: number): RecuedPlan => ({
      plan_id, goal_id: 'goal-1', user_request: 'compose a reply', considered_sources: [], capacity_checks: [],
      included_context: [], omitted_context: [], selection_trace: { recipe_candidates_considered: 0, recipe_candidates_selected: [],
        recipe_candidates_dropped: [], commitment_context_pulled: false, commitment_rows_count: 0, catalog_section_counts: {},
        catalog_short_circuited: false },
      model_tier: 'fast', ai_provider: 'anthropic', ai_model_id: 'claude-haiku-4-5', primitive_calls: [], status: 'completed',
      user_visible_internal_steps: [], user_response: 'ok', user_events: [], provenance_links: [],
      audit_policy: { retain_for_days, high_assurance: false, redact_user_request: false },
      started_at: NOW - ageDays * DAY, completed_at: NOW - ageDays * DAY + 1_000,
    } as RecuedPlan);
    await store.append(plan('past-its-90', 120, 90));
    await store.append(plan('within-its-90', 60, 90));
    await store.append(plan('within-its-365', 120, 365));
    const [registration] = composeWithDeps({ recuedPlanStore: store, now: () => NOW })
      .filter((r) => r.name === 'recued-plan-retention');
    await registration!.tick();
    const left = (await store.list({ order: 'asc' })).map((p) => p.plan_id).sort();
    expect(left).toEqual(['within-its-365', 'within-its-90']);
  });
});

// D-173 D10 (2026-11-28) — the cleanup of turned-away Reception requests: registered whenever it can run;
// whether it clears anything is the owner's setting, read inside each pass.
describe('the Reception inbox cleanup', () => {
  it('registers hourly and at start-up, runs the pass, and a failing pass does not crash the tick', async () => {
    let ran = 0;
    const [registration] = composeWithDeps({ receptionInboxCleanup: async () => { ran += 1; } })
      .filter((r) => r.name === 'reception-inbox-cleanup');
    expect(registration).toMatchObject({ intervalMs: 3_600_000, fireImmediate: true });
    await registration!.tick();
    expect(ran).toBe(1);
    expect(composeWithDeps().map((r) => r.name)).not.toContain('reception-inbox-cleanup');
    const [failing] = composeWithDeps({ receptionInboxCleanup: async () => { throw new Error('db gone'); } })
      .filter((r) => r.name === 'reception-inbox-cleanup');
    await expect(Promise.resolve(failing!.tick())).resolves.toBeUndefined();
  });
});


// D-403 (2026-11-28, the owner: "do these") — two ledgers nothing trimmed: the Records outbox's delivery receipts
// ("Receipts only") and the schedules' and triggers' occurrences ("Unread + 90-day window").
describe('the run log\'s pass over the passwords and keys of before (D-443)', () => {
  it('goes at start-up and every hour, a batch at a time, until it has nothing left or the hour\'s share is done', async () => {
    const batches = [true, true, false], hideBatch = vi.fn(() => ({ hidden: 1, more: batches.shift() ?? true }));
    const [pass] = composeWithDeps({ commitSecrets: { hideBatch }, now: () => 4_242 }).filter((one) => one.name === 'commit-secrets-pass');
    expect(pass).toMatchObject({ intervalMs: 3_600_000, fireImmediate: true });
    await pass!.tick();
    expect(hideBatch.mock.calls).toEqual(Array(3).fill([4_242, COMMIT_SECRETS_BATCH]));
    await pass!.tick();
    expect(hideBatch).toHaveBeenCalledTimes(3 + COMMIT_SECRETS_BATCHES_PER_TICK);
  });

  it('is not there without a database, and a failure waits for the next hour', async () => {
    expect(composeWithDeps().map((one) => one.name)).not.toContain('commit-secrets-pass');
    const [pass] = composeWithDeps({ commitSecrets: { hideBatch: () => { throw new Error('busy'); } } }).filter((one) => one.name === 'commit-secrets-pass');
    await expect(Promise.resolve(pass!.tick())).resolves.toBeUndefined();
  });
});

describe('the Records receipts\' and the occurrence ledgers\' passes', () => {
  const passes = [
    ['records-receipt-retention', 'recordsReceipts'],
    ['occurrence-ledger-retention', 'occurrenceLedgers'],
  ] as const;

  for (const [name, dep] of passes) {
    it(`${name}: hourly and at start-up, a batch at a time with the injected clock, at most its batches a tick`, async () => {
      const calls: Array<[number, number]> = [];
      const more = [true, true, false, true];
      const ledger = { pruneBatch: vi.fn((now: number, limit: number) => { calls.push([now, limit]); return { more: more[calls.length - 1] ?? false }; }) };
      const [registration] = composeWithDeps({ [dep]: ledger, now: () => 4_242 }).filter((r) => r.name === name);
      expect(registration).toMatchObject({ intervalMs: 3_600_000, fireImmediate: true });
      await registration!.tick();
      // The third batch said it was done, so the fourth result is never asked for.
      expect(calls).toEqual([[4_242, LEDGER_RETENTION_BATCH], [4_242, LEDGER_RETENTION_BATCH], [4_242, LEDGER_RETENTION_BATCH]]);
      const full = { pruneBatch: vi.fn(() => ({ more: true })) };
      const [again] = composeWithDeps({ [dep]: full }).filter((r) => r.name === name);
      await again!.tick();
      expect(full.pruneBatch).toHaveBeenCalledTimes(LEDGER_RETENTION_BATCHES_PER_TICK);
    });

    it(`${name}: not registered without its ledger, and a failing batch does not crash the tick`, async () => {
      expect(composeWithDeps().map((r) => r.name)).not.toContain(name);
      const [failing] = composeWithDeps({ [dep]: { pruneBatch: () => { throw new Error('db gone'); } } }).filter((r) => r.name === name);
      await expect(Promise.resolve(failing!.tick())).resolves.toBeUndefined();
    });
  }
});
