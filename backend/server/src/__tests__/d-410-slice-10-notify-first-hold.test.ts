/** D-410 slice 10, part 2, step 2a — a call held for its time (Notify first, §4.1): the owner is told it goes unless they
 *  stop it, and when its time comes it goes, as nobody's approval.
 *
 *  Through the real `holdTier1Call`, `createPreflightResumer`, receipt stores, boot sweep and retention; only the tool
 *  registry, the authority resolver and the grant gate are doubles. Each call that goes is paired with the same hold
 *  approved by the owner, or the same hold asking instead, so nothing passes by refusing everything, and nothing an
 *  approval records passes by recording nothing. */
import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import {
  AI_AUTOMATION_ACTION_OUTCOMES, AI_AUTOMATION_NOTIFY_FIRST_LONGEST_WAIT_MS, aiAutomationActionWords, aiAutomationAskRows, aiAutomationTurnSource,
  decideInsideAiAutomation,
  isCheckpoint, isExecutionSource, TIER1_HOLD_CATALOG_SLUG,
  type AIOutput, type ChatDispatchContext, type ChatDispatchResult, type ChatPriorToolCall, type Checkpoint,
  type DishAiAutomation, type ExecutionSource, type InternalToolRegistry, type RecuedServerSignature, type ToolEntry,
} from '@recued/contracts';
import type { PreflightNotifier } from '@recued/gateway';
// Step 2b-1 — the server's holds for its automation's items.
import { buildPreflightAsk, raisePreflightAsk } from '@recued/gateway';
import { isGatedActionTerminal, type KindGrantOffer } from '@recued/contracts';
import { createAiAutomationNotifyHolds, notifyFirstNoticeOf, notifyFirstWhatOf, type AiAutomationNotifyHoldsDeps } from '../ai-automation/notify-first-holds.js';
import {
  createAuditLogStore, createCheckpointStore, createInMemoryCollection,
  type ActivityEntry, type AuditEntry, type CheckpointStore,
} from '@recued/storage';
import { createManifestRegistry } from '../manifest-loader.js';
import { createRecipeStore } from '../recipe-store.js';
import { createGatedActionStore, type GatedActionRecord } from '../gated-action-store.js';
import { createMcpActionStore, type McpActionRecord } from '../mcp-action-store.js';
import { createPreflightResumer, type PreflightRunSettled } from '../preflight-resumer.js';
import { holdTier1Call, RAW_OP_NOT_WAITING_FOR_ITS_TIME, resumeRawOp, type RawOpDispatchDeps } from '../raw-op-dispatch.js';
import { rawHoldAskContext, sweepAwaitingCheckpoints } from '../preflight-boot-sweep.js';
import { createCheckpointRetention, NOTIFY_FIRST_HOLD_OUTLIVED_MS } from '../checkpoint-retention.js';
import { heldCallUnstopped } from '../held-call-colleague.js';
import type { ExecuteHandlerDeps } from '../execute-handler.js';
import { createWriteRuleStore, type WriteRuleStore } from '../storage/write-rule-store.js';
import { createHeldChatWrites, type HeldWriteSettlement } from '../chat-held-writes.js';
import {
  createHeldResultContinuations, HELD_RESULT_QUEUE_FAMILY, heldResultFallback, heldResultRecord,
  type HeldResultContinuation,
} from '../chat-held-results.js';
import {
  createChatOrchestrator, HELD_RESULT_TURN_NOTE, HELD_RESULT_UNCONFIRMED_SENTENCE, HELD_RESULT_UNSTOPPED_TURN_NOTE,
  HELD_RESULTS_COLLEAGUE_TURN_NOTE, heldResultsTurnNote, type ChatTurnInput, type ExecuteChatAiCall,
} from '../chat-orchestrator.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';
// D-410 slice 10, part 2's step 2b-2 — the round's own reply for a call kept for its time.
import { heldRoundReply } from '../chat-turn-executor.js';

const NOW = Date.parse('2026-12-07T12:00:00Z');
const DAY = 86_400_000;
const EVENT = { summary: 'Dentist', start_at: NOW + 3_600_000, end_at: NOW + 7_200_000, timezone: 'Europe/Dublin' };
/** An AI app the owner runs: its approved calls carry the owner's approval, so a go that carried it would show. */
const OWNER_CLI: ExecutionSource = {
  channel: 'mcp', actor: 'contracted_user', agent_id: 'a', tool_call_id: 't', mcp_token_id: 'tok-owner-cli', contract_id: 'tok-owner-cli',
};
/** An AI automation's case, as its turns call. */
const CASE: ExecutionSource = aiAutomationTurnSource({
  dish_id: 'dsh_desk', recipe_id: 'front-desk', case_id: 'case_1', incident_rank: 'routine',
  settings: { switched_over: true, grid: { preset: 'hands_off' } } as DishAiAutomation,
});

const entry = (name: string): ToolEntry => ({
  name, tier: 1, description: name, arg_schema: { type: 'object' }, topic_tags: [], classification: 'write', concurrency_safe: false,
});

const harness = (opts: {
  writeRules?: WriteRuleStore; draining?: () => boolean; checkpointStore?: CheckpointStore;
  /** Between the go's read of the hold's receipt and its claim. */
  beforeClaim?: (receipts: ReturnType<typeof createGatedActionStore>, action: GatedActionRecord) => Promise<void>;
} = {}) => {
  let clock = NOW;
  const calls: Array<{ name: string; args: unknown; ctx: ChatDispatchContext }> = [];
  const registry: InternalToolRegistry = {
    list: () => [entry('calendar.create')],
    listByTier: (tier) => (tier === 1 ? [entry('calendar.create')] : []),
    getByName: (name) => (name === 'calendar.create' ? entry(name) : null),
    dispatch: async (name, args, ctx): Promise<ChatDispatchResult> => {
      calls.push({ name, args, ctx });
      return { ok: true, result: { created: true, event_id: 'evt-1' } };
    },
    subscribeRefresh: () => () => undefined,
  };
  const checkpointStore = opts.checkpointStore ?? createCheckpointStore(createInMemoryCollection<Checkpoint>());
  const asks: Array<{ handler: { kind: string; payload: Record<string, unknown> } }> = [];
  const preflightNotifier = {
    ask: async (_message: unknown, _options: unknown, handler: unknown) => {
      asks.push({ handler: handler as never });
      return { ask_id: `ask-${asks.length}` };
    },
    notify: async () => undefined,
    registerAskHandler: () => {},
  } as unknown as PreflightNotifier;
  const receipts = createGatedActionStore(createInMemoryCollection<GatedActionRecord>());
  let reads = 0;
  const gatedActionStore: typeof receipts = opts.beforeClaim === undefined ? receipts : {
    ...receipts,
    getByCheckpoint: async (id: string) => {
      const read = await receipts.getByCheckpoint(id);
      reads += 1;
      if (reads === 1 && read !== null) await opts.beforeClaim!(receipts, read);
      return read;
    },
  };
  const mcpActionStore = createMcpActionStore(createInMemoryCollection<McpActionRecord>());
  let seq = 0;
  const deps = {
    recipeStore: createRecipeStore('/nonexistent'),
    executorConfig: { manifests: createManifestRegistry('/nonexistent') },
    baseVault: {},
    internalRegistry: registry,
    tier1Registry: () => registry,
    ownerAdmitAll: true,
    mcpTokenId: 'tok-owner-cli',
    checkpointStore,
    preflightNotifier,
    gatedActionStore,
    mcpActionStore,
    approvalResumeAuthority: {
      resolve: ({ execution_source }: { execution_source: ExecutionSource }) => ({ admitted: true, execution_source }),
    },
    opAdmissionGate: { isOpGranted: () => true, isFrozenByPause: () => false },
    newId: () => `id-${(seq += 1)}`,
    now: () => clock,
    ...(opts.writeRules !== undefined ? { writeRules: opts.writeRules } : {}),
    ...(opts.draining !== undefined ? { isDraining: opts.draining } : {}),
  };
  const settled: PreflightRunSettled[] = [];
  const resumer = createPreflightResumer({
    auditLog: createAuditLogStore(createInMemoryCollection<AuditEntry>(), createInMemoryCollection<ActivityEntry>()),
    gatedActionStore,
    mcpActionStore,
    getExecuteDeps: () => deps as unknown as ExecuteHandlerDeps,
    onRunSettled: (run) => { settled.push(run); },
  });
  /** A Tier-1 call held: for its time when `itsTime`, and kept from asking when `keep` says so. */
  const hold = async (source: ExecutionSource, o: { itsTime?: boolean; keep?: boolean } = {}) => {
    reads = -100;
    const outcome = await holdTier1Call(deps as unknown as RawOpDispatchDeps, {
      tool: 'calendar.create', args: EVENT, executionSource: source,
      ...(o.keep !== undefined ? { deferAsk: () => o.keep! } : {}),
      ...(o.itsTime === true ? { waitsForItsTime: true as const } : {}),
    });
    expect(outcome.kind).toBe('held');
    const run_id = (outcome as { run_id: string }).run_id;
    const [checkpoint] = (await checkpointStore.list()).filter((cp) => cp.run_id === run_id);
    reads = 0;
    return { run_id, checkpoint: checkpoint! };
  };
  const receipt = async (checkpoint: Checkpoint) => await receipts.getByCheckpoint(checkpoint.checkpoint_id);
  return { deps, calls, asks, settled, resumer, hold, receipt, checkpointStore, gatedActionStore, tick: (ms: number) => { clock += ms; } };
};

describe('a call held for its time (§4.1)', () => {
  it('is marked on its checkpoint, raises no ask, and its receipt waits; held for a round instead, it carries no mark', async () => {
    const h = harness();
    const { checkpoint } = await h.hold(CASE, { itsTime: true, keep: true });
    expect(checkpoint.raw_op).toMatchObject({ waiting_for: 'notify_first', tier1_tool: 'calendar.create',
      catalog_slug: TIER1_HOLD_CATALOG_SLUG, op_args: EVENT });
    expect(isCheckpoint(checkpoint)).toBe(true);
    expect(h.asks).toEqual([]);
    expect(await h.receipt(checkpoint)).toMatchObject({ status: 'awaiting_approval' });
    expect(h.calls).toEqual([]);
    // Kept by what keeps a round's calls, it waits for the round's ask, not for its time.
    const round = await h.hold(CASE, { keep: true });
    expect(round.checkpoint.raw_op).not.toHaveProperty('waiting_for');
  });

  it('asks at once, as any hold does, when its automation does not take it; with no keeper it is no hold for its time', async () => {
    const h = harness();
    const declined = await h.hold(CASE, { itsTime: true, keep: false });
    const unkept = await h.hold(CASE, { itsTime: true });
    expect(h.asks.map((ask) => ask.handler.payload.checkpoint_id))
      .toEqual([declined.checkpoint.checkpoint_id, unkept.checkpoint.checkpoint_id]);
    for (const { checkpoint } of [declined, unkept]) {
      expect(await h.receipt(checkpoint)).toMatchObject({ status: 'awaiting_approval', current_ask_id: expect.any(String) });
    }
    // A checkpoint is written once: the one its automation declined keeps its mark, and its receipt points at its ask.
    expect(declined.checkpoint.raw_op).toMatchObject({ waiting_for: 'notify_first' });
    expect(unkept.checkpoint.raw_op).not.toHaveProperty('waiting_for');
  });

  it('is only ever a Tier-1 call\'s: a checkpoint marked for its time without one is no checkpoint', () => {
    expect(isExecutionSource(CASE)).toBe(true);
    const marked = (tier1: boolean): unknown => ({ checkpoint_id: 'cp', run_id: 'r', step_state: {}, created_at: 1,
      raw_op: { ...(tier1
        ? { tier1_tool: 'calendar.create', op_id: 'calendar.create', operation: 'calendar.create',
          catalog_slug: TIER1_HOLD_CATALOG_SLUG, connection_name: '' }
        : { op_id: 'acme.payout.create', catalog_slug: 'acme', operation: 'payout.create', connection_name: 'acme' }),
      op_args: {}, execution_source: CASE, risk_tier: 'write', waiting_for: 'notify_first' } });
    expect(isCheckpoint(marked(true))).toBe(true);
    expect(isCheckpoint(marked(false))).toBe(false);
  });
});

describe('when its time comes, it goes, as nobody\'s approval', () => {
  it('runs once, with no owner\'s approval on it, and its receipt and settled result say nobody stopped it', async () => {
    const h = harness();
    const { checkpoint, run_id } = await h.hold(OWNER_CLI, { itsTime: true, keep: true });
    expect(await h.resumer.goUnstopped(checkpoint)).toBe('completed');
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]).toMatchObject({ name: 'calendar.create', args: EVENT, ctx: { ai_automation_unreviewed: true } });
    expect(h.calls[0]!.ctx).not.toHaveProperty('owner_approved');
    expect(await h.checkpointStore.get(checkpoint.checkpoint_id)).toBeNull();
    expect(await h.receipt(checkpoint)).toMatchObject({ status: 'succeeded',
      status_message: 'Nobody stopped it in its time, so it went through.' });
    expect(h.settled).toEqual([expect.objectContaining({ run_id, execution_source: OWNER_CLI,
      result: expect.objectContaining({ success: true, kind: 'completed', unstopped: true }) })]);
    expect(heldCallUnstopped(h.settled[0]!.result)).toBe(true);
    // Its time come again, it is gone: nothing runs twice.
    expect(await h.resumer.goUnstopped(checkpoint)).toBe('skipped');
    expect(h.calls).toHaveLength(1);
  });

  it('the same hold the owner approves runs as their approval, and reads as one', async () => {
    const h = harness();
    const { checkpoint } = await h.hold(OWNER_CLI, { itsTime: true, keep: true });
    await h.resumer.resumeRun(checkpoint, {});
    expect(h.calls[0]!.ctx).toMatchObject({ owner_approved: true });
    expect(h.calls[0]!.ctx).not.toHaveProperty('ai_automation_unreviewed');
    expect(await h.receipt(checkpoint)).toMatchObject({ status: 'succeeded', status_message: 'It went through.' });
    expect(heldCallUnstopped(h.settled[0]!.result)).toBe(false);
  });

  it('an automation\'s reply that goes unstopped is marked automatic; the owner\'s approval of the same reply is not', async () => {
    const unstopped = harness();
    const went = await unstopped.hold(CASE, { itsTime: true, keep: true });
    await unstopped.resumer.goUnstopped(went.checkpoint);
    expect(unstopped.calls[0]!.ctx).toMatchObject({ execution_source: CASE, ai_automation_unreviewed: true });
    const approved = harness();
    const read = await approved.hold(CASE, { itsTime: true, keep: true });
    await approved.resumer.resumeRun(read.checkpoint, {});
    expect(approved.calls).toHaveLength(1);
    expect(approved.calls[0]!.ctx).not.toHaveProperty('ai_automation_unreviewed');
  });

  it('step 2c-1 — run under its proposal\'s reviewed change, it tells that change nobody approved it; the owner\'s yes does not', async () => {
    const through = async (go: (h: ReturnType<typeof harness>, checkpoint: Checkpoint) => Promise<unknown>) => {
      const h = harness();
      const seen: Array<{ readonly run_id: string; readonly unstopped?: true }> = [];
      Object.assign(h.deps, { runApprovedTier1Write: async (call: { run_id: string; unstopped?: true },
        dispatch: () => Promise<ChatDispatchResult>) => { seen.push(call); return await dispatch(); } });
      const { checkpoint, run_id } = await h.hold(CASE, { itsTime: true, keep: true });
      await go(h, checkpoint);
      expect(h.calls).toHaveLength(1);
      expect(seen).toEqual([expect.objectContaining({ run_id })]);
      return seen[0]!;
    };
    expect(await through((h, checkpoint) => h.resumer.goUnstopped(checkpoint))).toMatchObject({ unstopped: true });
    expect(await through((h, checkpoint) => h.resumer.resumeRun(checkpoint, {}))).not.toHaveProperty('unstopped');
  });

  it('teaches nothing an owner\'s yes teaches: three that went on three days suggest no rule; three approved do', async () => {
    const days = async (go: (h: ReturnType<typeof harness>, checkpoint: Checkpoint) => Promise<unknown>) => {
      const writeRules = createWriteRuleStore(new Database(':memory:'));
      const h = harness({ writeRules });
      for (let day = 0; day < 3; day += 1) {
        const { checkpoint } = await h.hold(OWNER_CLI, { itsTime: true, keep: true });
        await go(h, checkpoint);
        h.tick(DAY);
      }
      expect(h.calls).toHaveLength(3);
      return writeRules.listSuggestions(NOW + 2 * DAY);
    };
    expect(await days((h, checkpoint) => h.resumer.goUnstopped(checkpoint))).toEqual([]);
    expect(await days((h, checkpoint) => h.resumer.resumeRun(checkpoint, {}))).toHaveLength(1);
  });
});

describe('a call that asks instead never goes on its own', () => {
  it('one whose receipt points at an ask is left for that answer, and one not held for its time never goes: nothing runs', async () => {
    const h = harness();
    const asking = await h.hold(CASE, { itsTime: true, keep: false });
    const owners = await h.hold(CASE);
    const before = await h.receipt(asking.checkpoint);
    expect(await h.resumer.goUnstopped(asking.checkpoint)).toBe('skipped');
    // Not claimed and given back: never touched.
    expect(await h.receipt(asking.checkpoint)).toEqual(before);
    expect(await h.resumer.goUnstopped(owners.checkpoint)).toBe('skipped');
    expect(await resumeRawOp(h.deps as unknown as RawOpDispatchDeps, owners.checkpoint, { unstopped: true }))
      .toEqual({ kind: 'skipped', reason: RAW_OP_NOT_WAITING_FOR_ITS_TIME });
    expect(h.calls).toEqual([]);
    for (const { checkpoint } of [asking, owners]) {
      expect(await h.checkpointStore.get(checkpoint.checkpoint_id)).not.toBeNull();
      expect(await h.receipt(checkpoint)).toMatchObject({ status: 'awaiting_approval', current_ask_id: expect.any(String) });
    }
    expect(h.settled).toEqual([]);
    // Their asks still answer them.
    await h.resumer.resumeRun(asking.checkpoint, {});
    await h.resumer.resumeRun(owners.checkpoint, {});
    expect(h.calls).toHaveLength(2);
  });

  it('one that began to ask as it was about to go: its receipt waits for that answer again, and nothing ran', async () => {
    // Its ask is linked between the go's read of its receipt and its claim.
    const h = harness({ beforeClaim: async (receipts, action) => {
      await receipts.linkApproval(action.action_ref, action.action_ref, 'ask-late');
    } });
    const { checkpoint } = await h.hold(CASE, { itsTime: true, keep: true });
    expect(await h.resumer.goUnstopped(checkpoint)).toBe('skipped');
    expect(h.calls).toEqual([]);
    expect(await h.checkpointStore.get(checkpoint.checkpoint_id)).not.toBeNull();
    expect(await h.receipt(checkpoint)).toMatchObject({ status: 'awaiting_approval', current_ask_id: 'ask-late',
      current_checkpoint_id: checkpoint.checkpoint_id, status_message: 'Waiting for the owner\'s answer.' });
    expect(h.settled).toEqual([]);
    // Its owner's answer then runs it.
    await h.resumer.resumeRun(checkpoint, {});
    expect(h.calls).toHaveLength(1);
  });

  it('while the server stops it does not start: the hold still waits for its time', async () => {
    let draining = true;
    const h = harness({ draining: () => draining });
    const { checkpoint } = await h.hold(CASE, { itsTime: true, keep: true });
    await expect(h.resumer.goUnstopped(checkpoint)).rejects.toThrow();
    expect(h.calls).toEqual([]);
    expect((await h.checkpointStore.get(checkpoint.checkpoint_id))?.raw_op).toMatchObject({ waiting_for: 'notify_first' });
    expect(await h.receipt(checkpoint)).toMatchObject({ status: 'awaiting_approval' });
    draining = false;
    expect(await h.resumer.goUnstopped(checkpoint)).toBe('completed');
  });
});

describe('a restart and its retention leave it to its automation', () => {
  const marked = (overrides: Partial<Checkpoint> = {}): Checkpoint => ({
    checkpoint_id: 'cp-time', run_id: 'run-time', step_state: {}, created_at: NOW,
    raw_op: { tier1_tool: 'calendar.create', op_id: 'calendar.create', operation: 'calendar.create',
      catalog_slug: TIER1_HOLD_CATALOG_SLUG, connection_name: '', op_args: EVENT, execution_source: CASE, risk_tier: 'write',
      waiting_for: 'notify_first' },
    ...overrides,
  });
  const unmarked = (): Checkpoint => {
    const { waiting_for: _mark, ...raw } = marked().raw_op!;
    return { ...marked(), raw_op: raw };
  };

  it('the boot sweep raises no ask for one waiting for its time; one that asks instead has its lost ask raised again', async () => {
    const sweep = async (checkpoint: Checkpoint, o: { linked?: string; open?: string } = {}) => {
      const ask = vi.fn().mockResolvedValue({ ask_id: 'ask-new' });
      const store = createCheckpointStore(createInMemoryCollection<Checkpoint>());
      await store.write(checkpoint);
      const actions = createGatedActionStore(createInMemoryCollection<GatedActionRecord>());
      if (o.linked !== undefined) {
        const action = await actions.createHeld({ run_id: 'run-time', gated_step_id: 'raw_op', checkpoint_id: 'cp-time',
          ingredient_slug: TIER1_HOLD_CATALOG_SLUG, operation_id: 'calendar.create' });
        await actions.linkApproval(action.action_ref, action.action_ref, o.linked);
      }
      const result = await sweepAwaitingCheckpoints({
        checkpointStore: store,
        auditLog: createAuditLogStore(createInMemoryCollection<AuditEntry>(), createInMemoryCollection<ActivityEntry>()),
        notifier: { ask, registerAskHandler: vi.fn() } as unknown as PreflightNotifier,
        gatedActionStore: actions,
        listUnresolvedAsks: async () => (o.open !== undefined
          ? [{ ask_id: o.open, status: 'open', handler_kind: 'gateway.preflight', handler_payload: { checkpoint_id: 'cp-time' } }]
          : []) as never,
      });
      return { result, ask, receipt: await actions.getByCheckpoint('cp-time') };
    };
    // Waiting for its time: its automation's item is its ask.
    const waiting = await sweep(marked());
    expect(waiting.result).toMatchObject({ inspected: 1, raised: 0, alreadyPaired: 0, failed: 0 });
    expect(waiting.ask).not.toHaveBeenCalled();
    // Its receipt is repaired all the same, so its time can still let it go.
    expect(waiting.receipt).toMatchObject({ status: 'awaiting_approval' });
    expect(waiting.receipt).not.toHaveProperty('current_ask_id');
    // Asking instead, its ask lost: raised again, as the same hold without the mark is.
    for (const asked of [await sweep(marked(), { linked: 'ask-lost' }), await sweep(unmarked())]) {
      expect(asked.result).toMatchObject({ inspected: 1, raised: 1 });
      expect(asked.ask).toHaveBeenCalledTimes(1);
      expect(asked.receipt).toMatchObject({ current_ask_id: 'ask-new' });
    }
    // Its ask raised and never linked: paired, not raised twice.
    const open = await sweep(marked(), { open: 'ask-open' });
    expect(open.result).toMatchObject({ inspected: 1, raised: 0, alreadyPaired: 1 });
    expect(open.receipt).toMatchObject({ current_ask_id: 'ask-open' });
  });

  it('retention keeps one waiting for its time its longest wait and a day, then ends it with its receipt, as nobody answered', async () => {
    const run = async (age: number, linked?: string) => {
      const checkpointStore = createCheckpointStore(createInMemoryCollection<Checkpoint>());
      const actions = createGatedActionStore(createInMemoryCollection<GatedActionRecord>());
      const checkpoint = marked({ created_at: NOW - age });
      await checkpointStore.write(checkpoint);
      const action = await actions.createHeld({ run_id: 'run-time', gated_step_id: 'raw_op', checkpoint_id: 'cp-time',
        ingredient_slug: TIER1_HOLD_CATALOG_SLUG, operation_id: 'calendar.create' });
      if (linked !== undefined) await actions.linkApproval(action.action_ref, action.action_ref, linked);
      const expired = vi.fn();
      const result = await createCheckpointRetention({
        checkpointStore,
        auditLog: createAuditLogStore(createInMemoryCollection<AuditEntry>(), createInMemoryCollection<ActivityEntry>()),
        gatedActionStore: actions,
        askHooks: {
          getAsk: vi.fn().mockResolvedValue(linked !== undefined ? { status: 'open', handler_payload: { checkpoint_id: 'cp-time' } } : null),
          cancelAsk: vi.fn(), listUnresolvedAsks: vi.fn().mockResolvedValue([]),
        },
        now: () => NOW,
        config: () => ({ staleAfterDays: 30 }),
        onRawOpExpired: expired,
      }).run();
      return { result, expired, left: await checkpointStore.get('cp-time'), receipt: await actions.get(action.action_ref) };
    };
    // Past the general raw hold's garbage grace, within its own: kept, its receipt waiting.
    expect(NOTIFY_FIRST_HOLD_OUTLIVED_MS).toBe(AI_AUTOMATION_NOTIFY_FIRST_LONGEST_WAIT_MS + DAY);
    const kept = await run(NOTIFY_FIRST_HOLD_OUTLIVED_MS - 1);
    expect(kept.left).not.toBeNull();
    expect(kept.receipt).toMatchObject({ status: 'awaiting_approval' });
    expect(kept.expired).not.toHaveBeenCalled();
    const ended = await run(NOTIFY_FIRST_HOLD_OUTLIVED_MS);
    expect(ended.result).toMatchObject({ expired: 1, failed: 0 });
    expect(ended.left).toBeNull();
    expect(ended.receipt).toMatchObject({ status: 'cancelled', result: { code: 'RECIPE_APPROVAL_TIMEOUT' } });
    expect(ended.expired).toHaveBeenCalledWith(expect.objectContaining({ checkpoint_id: 'cp-time' }));
    // One that asks instead is any raw hold: its open ask keeps it to the owner's own horizon, 30 days here.
    const asking = await run(NOTIFY_FIRST_HOLD_OUTLIVED_MS, 'ask-1');
    expect(asking.left).not.toBeNull();
    expect(asking.receipt).toMatchObject({ status: 'awaiting_approval', current_ask_id: 'ask-1' });
    expect(asking.expired).not.toHaveBeenCalled();
  });
});

describe('what it is called in the automation\'s log', () => {
  it('an outcome of its own, never an approval', () => {
    expect(AI_AUTOMATION_ACTION_OUTCOMES).toContain('went');
    expect(aiAutomationActionWords({ tool_name: 'case.reply', decision: 'ask', outcome: 'went' }))
      .toMatchObject({ became: 'Done after you were told: nobody stopped it' });
  });
});

describe('what its conversation and its automation are told when it went', () => {
  const CHAT: ExecutionSource = { channel: 'chat', actor: 'user_self', chat_session_id: 'session', turn_id: 'turn', user_id: 'owner' };
  const continuation = (over: Partial<HeldResultContinuation> = {}): HeldResultContinuation => ({
    session_id: 'session', turn_id: 'turn', run_id: 'hold-1', tool_name: 'calendar.create', tier: 1,
    outcome: 'ran', title: 'Add a calendar event', called_at: 1_000, settled_at: 5_000, unstopped: true, source: CHAT, ...over,
  });

  it('the settled write tells its automation and its conversation it went unstopped; an approval\'s tells neither', async () => {
    const settle = async (result: unknown) => {
      const plan = { plan_id: 'p1', session_id: 'session', turn_id: 'turn', tool: 'calendar.create', tier: 1, args: EVENT,
        status: 'proposed', created_at: 1, hold: { run_id: 'hold-1' } };
      const observed: HeldWriteSettlement[] = [];
      const continued: HeldResultContinuation[] = [];
      const held = createHeldChatWrites({
        plans: { findByHoldRun: async () => plan, resolve: async (_id: string, status: string) => ({ ...plan, status, resolved_at: 2 }),
          markConsumed: async () => undefined, recordExecution: async () => undefined, answerMessageId: () => undefined,
          lapseHold: async () => undefined } as never,
        chatStore: { appendMessage: async () => undefined } as never,
        broadcast: { emit: () => {} }, signature: { server_kind: 'recued', version: 'test', instance_id: 'went' } as never,
        now: () => 3,
        observeSettlement: (settled) => { observed.push(settled); },
        continueConversation: async (next) => { continued.push(next); return true; },
      });
      expect(await held.settle({ execution_source: CHAT, run_id: 'hold-1', tool_name: 'calendar.create', result, ts: 3 })).toBe(true);
      return { observed, continued };
    };
    const went = await settle({ success: true, kind: 'completed', result: { created: true }, unstopped: true });
    expect(went.observed).toEqual([expect.objectContaining({ run_id: 'hold-1', outcome: 'ran', unstopped: true })]);
    expect(went.continued).toEqual([expect.objectContaining({ outcome: 'ran', unstopped: true })]);
    const approved = await settle({ success: true, kind: 'completed', result: { created: true } });
    expect(approved.observed[0]).not.toHaveProperty('unstopped');
    expect(approved.continued[0]).not.toHaveProperty('unstopped');
  });

  it('Recued\'s record of it says nobody stopped it, never that it was approved; the owner\'s own reads as it did', () => {
    expect(heldResultRecord('ran', 'Add a calendar event', undefined, true))
      .toBe('Nobody stopped it, so it went when its time came: Add a calendar event.');
    expect(heldResultRecord('failed', undefined, undefined, true))
      .toBe('Nobody stopped it, but it did not go through when its time came: the action that waited for its time.');
    expect(heldResultFallback(continuation())).toBe(heldResultRecord('ran', 'Add a calendar event', undefined, true));
    expect(heldResultFallback(continuation())).not.toContain('Approved');
    expect(heldResultRecord('ran', 'Add a calendar event')).toBe('Approved: Add a calendar event.');
  });

  it('the turn\'s note says nobody stopped it, for one call; among several it says their wait ended', () => {
    const ok: ChatPriorToolCall = { tool_name: 't', tier: 1, args: {}, status: 'ok', started_at: 1, completed_at: 2 };
    const errored: ChatPriorToolCall = { ...ok, status: 'error', reason: 'execution_error' };
    expect(heldResultsTurnNote([ok], 0, 1)).toBe(HELD_RESULT_UNSTOPPED_TURN_NOTE);
    expect(heldResultsTurnNote([ok, ok], 0, 1)).toBe(HELD_RESULTS_COLLEAGUE_TURN_NOTE);
    expect(heldResultsTurnNote([ok], 0, 0)).toBe(HELD_RESULT_TURN_NOTE);
    expect(heldResultsTurnNote([errored], 0, 1)).toContain(HELD_RESULT_UNCONFIRMED_SENTENCE.trim());
    expect(HELD_RESULT_UNSTOPPED_TURN_NOTE).not.toContain('The owner answered');
    expect(HELD_RESULT_UNSTOPPED_TURN_NOTE.endsWith(' The owner sent no new message.]')).toBe(true);
  });

  it('the queued turn carries the record, and counts its calls for the note, folded or alone', async () => {
    const submitted: Array<Record<string, unknown>> = [];
    let handler: ((command: never, turn: string, active: () => void, complete: () => void) => Promise<unknown>) | undefined;
    const queue = {
      submit: async (command: Record<string, unknown>, _submission: string, _repeat?: boolean, before?: (turn_id: string) => undefined) => {
        before?.(`queued-${String(submitted.length + 1)}`);
        submitted.push(command);
        return { turn_id: `queued-${String(submitted.length)}`, status: 'queued', disposition: 'accepted' };
      },
      register: (family: string, run: typeof handler) => { expect(family).toBe(HELD_RESULT_QUEUE_FAMILY); handler = run; },
      routing: () => ({ current: 'byok' }),
    };
    const runTurn = vi.fn(async (_input: ChatTurnInput) => ({ turn_id: 'turn-2' }));
    const continuations = createHeldResultContinuations({ queue: queue as never, runTurn });
    expect(await continuations.continueWith(continuation())).toBe(true);
    expect(submitted[0]).toMatchObject({ message: 'Nobody stopped it, so it went when its time came: Add a calendar event.',
      input: { held_unstopped: 1 } });
    await handler!(submitted[0] as never, 'turn-2', vi.fn(), vi.fn());
    expect(runTurn).toHaveBeenLastCalledWith(expect.objectContaining({ held_unstopped_answers: 1 }));
    // The owner's own answer counts none.
    expect(await continuations.continueWith(continuation({ run_id: 'run-2', unstopped: undefined }))).toBe(true);
    expect(submitted[1]!.input).not.toHaveProperty('held_unstopped');
    await handler!(submitted[1] as never, 'turn-3', vi.fn(), vi.fn());
    expect(runTurn.mock.lastCall![0]).not.toHaveProperty('held_unstopped_answers');
  });

  it('the continuation\'s turn opens with its note and record, not an approval\'s', async () => {
    const signature: RecuedServerSignature = { server_kind: 'recued', version: '1', instance_id: 'test' };
    const db = new Database(':memory:');
    try {
      ensureChatSchema(db);
      const chatStore = createChatStore(db);
      chatStore.createSession({ id: 's-app', now: NOW - 1_000 });
      const packets: Array<{ user_message: string }> = [];
      const executeAiCall = vi.fn<ExecuteChatAiCall>(async (_manifest, input) => {
        try { packets.push(JSON.parse(input['llm.prompt'] as string) as { user_message: string }); } catch { /* not a packet */ }
        return { body: { response: 'It is in your calendar.', events: [], tool_calls: [] } } as { body: AIOutput };
      });
      const registry: InternalToolRegistry = {
        list: () => [], listByTier: () => [], getByName: () => null,
        dispatch: vi.fn(async (): Promise<ChatDispatchResult> => ({ ok: true, result: {} })), subscribeRefresh: () => () => undefined,
      };
      const orchestrator = createChatOrchestrator({ chatStore, registry, selfSignature: signature, executeAiCall, now: () => NOW } as never);
      const record = heldResultRecord('ran', 'Add a calendar event', undefined, true);
      await orchestrator.runTurn({ session_id: 's-app', message: record, picker_state: { current: 'self' },
        held_results: [{ tool_name: 'calendar.create', tier: 1, args: EVENT, status: 'ok', started_at: 1, completed_at: 2 }],
        held_unstopped_answers: 1 });
      expect(packets[0]!.user_message).toBe(`${HELD_RESULT_UNSTOPPED_TURN_NOTE}\n${record}`);
    } finally {
      db.close();
    }
  });
});

describe('step 2b-1 — what the server does to a hold for its automation\'s item', () => {
  const WAIT = 10 * 60_000;
  /** The owner's asks as the block lists them: each the harness raised under the id it was given, open until the owner
   *  answers it (`answered`). */
  const blockOf = (h: ReturnType<typeof harness>, answered: ReadonlySet<string>): AiAutomationNotifyHoldsDeps['block'] => ({
    ...h.deps.preflightNotifier,
    listUnresolvedAsks: async () => h.asks.map((asked, at) => ({
      ask_id: `ask-${String(at + 1)}`, status: 'open', handler_kind: asked.handler.kind, handler_payload: asked.handler.payload,
    })).filter((ask) => !answered.has(ask.ask_id)),
  }) as unknown as AiAutomationNotifyHoldsDeps['block'];
  const holdsOf = (h: ReturnType<typeof harness>, answered: ReadonlySet<string> = new Set()) => createAiAutomationNotifyHolds({
    goUnstopped: h.resumer.goUnstopped, resumer: h.resumer, checkpointStore: h.checkpointStore,
    gatedActionStore: h.gatedActionStore, block: blockOf(h, answered),
  });

  it('asking instead raises its own ask once, its receipt pointing at it, and then it never goes on its own', async () => {
    const h = harness();
    const { checkpoint } = await h.hold(CASE, { itsTime: true, keep: true });
    expect(h.asks).toEqual([]);
    const holds = holdsOf(h);
    expect(await holds.askInstead(checkpoint)).toBe('asked');
    expect(h.asks).toHaveLength(1);
    expect(h.asks[0]!.handler).toMatchObject({ kind: 'gateway.preflight', payload: { checkpoint_id: checkpoint.checkpoint_id } });
    expect((await h.receipt(checkpoint))?.current_ask_id).toBe('ask-1');
    // Asked again (a pass after a restart): the one ask.
    expect(await holds.askInstead(checkpoint)).toBe('asked');
    expect(h.asks).toHaveLength(1);
    expect(await holds.go(checkpoint)).toBe('skipped');
    expect(h.calls).toEqual([]);
  });

  it('its ask answered, its call not yet run: asking again raises nothing, and that answer decides', async () => {
    const h = harness();
    const { checkpoint } = await h.hold(CASE, { itsTime: true, keep: true });
    const answered = new Set<string>();
    expect(await holdsOf(h, answered).askInstead(checkpoint)).toBe('asked');
    // The owner answered it; the server stopped before the answer ran its call.
    answered.add('ask-1');
    expect(await holdsOf(h, answered).askInstead(checkpoint)).toBe('asked');
    expect(h.asks).toHaveLength(1);
    expect((await h.receipt(checkpoint))?.current_ask_id).toBe('ask-1');
  });

  it('an ask a restart cut off before its link is linked, never raised twice', async () => {
    const h = harness();
    const { checkpoint } = await h.hold(CASE, { itsTime: true, keep: true });
    await raisePreflightAsk(h.deps.preflightNotifier, { checkpoint, context: rawHoldAskContext(checkpoint, checkpoint.raw_op!) });
    expect((await h.receipt(checkpoint))?.current_ask_id).toBeUndefined();
    expect(await holdsOf(h).askInstead(checkpoint)).toBe('asked');
    expect(h.asks).toHaveLength(1);
    expect((await h.receipt(checkpoint))?.current_ask_id).toBe('ask-1');
    expect(await holdsOf(h).go(checkpoint)).toBe('skipped');
  });

  it('its go runs it once, as nobody\'s approval; its Stop is the owner\'s no: nothing runs, its receipt settled, its checkpoint consumed', async () => {
    const went = harness();
    const a = await went.hold(CASE, { itsTime: true, keep: true });
    expect(await holdsOf(went).go(a.checkpoint)).toBe('completed');
    expect(went.calls).toHaveLength(1);
    const stopped = harness();
    const b = await stopped.hold(CASE, { itsTime: true, keep: true });
    await holdsOf(stopped).stop(b.checkpoint);
    expect(stopped.calls).toEqual([]);
    expect(await stopped.checkpointStore.get(b.checkpoint.checkpoint_id)).toBeNull();
    const receipt = await stopped.receipt(b.checkpoint);
    expect(receipt !== null && isGatedActionTerminal(receipt.status)).toBe(true);
    expect(receipt?.status).toBe('denied');
    // Nothing is left to let go, nor to ask about.
    expect(await holdsOf(stopped).go(b.checkpoint)).toBe('skipped');
    expect(await holdsOf(stopped).askInstead(b.checkpoint)).toBe('gone');
    expect(stopped.calls).toEqual([]);
    expect(stopped.asks).toEqual([]);
  });

  it('its notice says what its hold\'s ask says, titled with when it goes and closing with it where the ask asks "Approve?"', async () => {
    const h = harness();
    const { checkpoint } = await h.hold(CASE, { itsTime: true, keep: true });
    const ask = buildPreflightAsk({ checkpoint, context: rawHoldAskContext(checkpoint, checkpoint.raw_op!) }).message;
    expect(ask.title).toMatch(/^Approve: /u);
    expect(ask.text).toMatch(/\n\nApprove\?$/u);
    const notice = holdsOf(h).notice(checkpoint, WAIT);
    expect(notice.title).toBe(ask.title!.replace(/^Approve: /u, 'Goes in 10 minutes: '));
    expect(notice.text).toBe(`${ask.text.replace(/\n\nApprove\?$/u, '')}\n\nThis goes in 10 minutes unless you stop it.`);
    // Its message on the phone says what the call changes. It waits for no yes, so it does not say that it does.
    expect(ask.plain!.text).toContain('This changes your data in Recued, so it waits for your yes.');
    expect(notice.plain?.text).toBe(
      `${ask.plain!.text.replace(', so it waits for your yes.', '.').replace(/\n\nApprove\?$/u, '')}\n\nThis goes in 10 minutes unless you stop it.`);
    // A message that does not close with the question keeps what it says and adds the line.
    expect(notifyFirstNoticeOf({ text: 'Send the reply.' }, WAIT)).toEqual({
      title: 'Goes in 10 minutes unless you stop it', text: 'Send the reply.\n\nThis goes in 10 minutes unless you stop it.',
    });
  });

  it('in a case, its notice says what a Stop does; its ask, raised instead, says what a Deny does; neither says it waits for a yes and goes', async () => {
    const h = harness();
    const { checkpoint } = await h.hold(CASE, { itsTime: true, keep: true });
    const rows = aiAutomationAskRows(decideInsideAiAutomation({
      automationId: 'dsh_desk', grid: { preset: 'hands_off' }, incident: 'routine', action: 4, actionBecause: 'Reply', term: 'reply',
      send: { isReply: true, reachLimited: true },
    }), { inCase: true });
    const does = 'the case becomes yours, and its AI only drafts in it until you hand it back';
    expect(rows.at(-1)).toEqual({ label: 'If you deny', value: does });
    const inCase = { ...checkpoint, preflight_context: { ...checkpoint.preflight_context, ai_automation_rows: rows } } as Checkpoint;
    const ask = buildPreflightAsk({ checkpoint: inCase, context: rawHoldAskContext(inCase, inCase.raw_op!) }).message;
    const notice = holdsOf(h).notice(inCase, WAIT);
    for (const said of [ask.text, ask.plain!.text]) expect(said).toContain(`If you deny: ${does}`);
    for (const said of [notice.text, notice.plain!.text]) {
      expect(said).toContain(`If you stop it: ${does}`);
      expect(said).not.toContain('If you deny');
      expect(said).not.toMatch(/Case:|Its grid|rank \d of 5/u);
    }
    expect(notice.plain!.text).not.toMatch(/waits? for your yes|Approve/u);
    // The checkpoint keeps its rows as they were: asked about instead, it is denied, not stopped.
    expect(inCase.preflight_context?.ai_automation_rows).toEqual(rows);
  });

  it('what it does, as the owner\'s day lists it, is what its hold\'s ask says after "Approve: "', async () => {
    const h = harness();
    const { checkpoint } = await h.hold(CASE, { itsTime: true, keep: true });
    const ask = buildPreflightAsk({ checkpoint, context: rawHoldAskContext(checkpoint, checkpoint.raw_op!) }).message;
    expect(ask.title).toMatch(/^Approve: ./u);
    expect(holdsOf(h).what(checkpoint)).toBe(ask.title!.slice('Approve: '.length));
    // A title that is no question keeps what it says; with none, what the ask says first.
    expect(notifyFirstWhatOf({ title: 'Approve: Reply to an email', text: 'Send it?' })).toBe('Reply to an email');
    expect(notifyFirstWhatOf({ title: ' Send the weekly report ', text: 'Send it?' })).toBe('Send the weekly report');
    expect(notifyFirstWhatOf({ title: '  ', text: '\n  Reply to Ana \nApprove?' })).toBe('Reply to Ana');
    expect(notifyFirstWhatOf({ text: 'Reply to Ana' })).toBe('Reply to Ana');
    expect(notifyFirstWhatOf({ title: 'Approve: ', text: 'Reply to Ana' })).toBe('Reply to Ana');
  });

  it('its notice offers nothing its hold\'s ask offers beside Approve: an Allow in this chat says nothing there', async () => {
    const h = harness();
    const { checkpoint } = await h.hold(CASE, { itsTime: true, keep: true });
    const offer: KindGrantOffer = {
      channel: 'chat', actor: 'user_self', channel_session_id: 'chat:chat-a', ingredient_slug: TIER1_HOLD_CATALOG_SLUG,
      operation_id: 'calendar.create', risk_tier: 'write', name: 'Create an event', ttl_ms: 3_600_000, max_uses: 100,
    };
    const offering = { ...checkpoint, preflight_context: { ...checkpoint.preflight_context, kind_grant: offer } } as Checkpoint;
    const asked = buildPreflightAsk({ checkpoint: offering, context: rawHoldAskContext(offering, offering.raw_op!) });
    const plain = buildPreflightAsk({ checkpoint, context: rawHoldAskContext(checkpoint, checkpoint.raw_op!) });
    // The offer is in its ask: words and an answer of its own.
    expect(asked.message.text).not.toBe(plain.message.text);
    expect(asked.options.length).toBeGreaterThan(plain.options.length);
    expect(holdsOf(h).notice(offering, WAIT)).toEqual(holdsOf(h).notice(checkpoint, WAIT));
  });
});

describe('D-410 slice 10, step 2b-2 — a round that only kept calls says what goes unless the owner stops it (§4.1, §3.6)', () => {
  it('its words: what goes unless the owner stops it, apart from what waits for their approval', () => {
    expect(heldRoundReply(['Send the weekly digest']))
      .toBe('Waiting for your approval: Send the weekly digest. Once you answer it, this conversation carries on by itself.');
    expect(heldRoundReply([], ['Reply to an email', 'Reply to an email']))
      .toBe('Goes unless you stop it: Reply to an email. Once it goes or you stop it, this conversation carries on by itself.');
    expect(heldRoundReply(['Add a task'], ['Reply to an email']))
      .toBe('Waiting for your approval: Add a task. Goes unless you stop it: Reply to an email. This conversation carries on '
        + 'by itself as each is answered, goes or is stopped.');
    expect(heldRoundReply([], ['Reply to an email'])).not.toContain('approv');
  });

  const ENTRY: ToolEntry = { name: 'recued-core/weekly-digest', tier: 2, description: 'A recipe.', arg_schema: { type: 'object' },
    topic_tags: [], classification: 'unknown', concurrency_safe: false };
  /** A turn whose round makes the given calls, each held as the dispatch says, through the real orchestrator. */
  const turnOf = async (held: ReadonlyArray<ChatDispatchResult>) => {
    const db = new Database(':memory:');
    try {
      ensureChatSchema(db);
      const store = createChatStore(db);
      store.createSession({ id: 'session', now: 1_000 });
      let dispatched = 0;
      const registry: InternalToolRegistry = {
        list: () => [ENTRY], listByTier: (tier) => (tier === 2 ? [ENTRY] : []),
        getByName: (name) => (name === ENTRY.name ? ENTRY : null), subscribeRefresh: () => () => {},
        dispatch: async () => held[dispatched++]!,
      };
      let rounds = 0;
      const app = createChatOrchestrator({
        chatStore: store, registry, selfSignature: { server_kind: 'recued', version: '1', instance_id: 'test' },
        broadcast: { emit: () => {} }, recipeTitle: (ref) => (ref === ENTRY.name ? 'Send the weekly digest' : undefined),
        executeAiCall: async () => {
          rounds += 1;
          return { body: { response: 'Sent.', events: [], tool_calls: held.map((_one, n) => ({ tool: ENTRY.name, args: { n } })) } };
        },
      });
      await app.runTurn({ session_id: 'session', message: 'Send the weekly digest', picker_state: { current: 'self' } });
      const answer = (await store.listMessages('session')).find((message) => message.role === 'assistant');
      return { rounds, said: answer?.content };
    } finally {
      db.close();
    }
  };
  const waits = (plan: string, its_time: boolean): ChatDispatchResult => ({
    ok: false, reason: 'awaiting_approval', detail: `plan_id=${plan}.`, awaiting_plan_id: plan,
    ...(its_time ? { held_for_its_time: true as const } : {}),
  });

  it('a turn whose round only kept calls for their time ends on those words, with no further model call', async () => {
    expect(await turnOf([waits('plan_1', true)])).toEqual({
      rounds: 1, said: 'Goes unless you stop it: Send the weekly digest. Once it goes or you stop it, this conversation carries on by itself.',
    });
    // One of each: both said, each for what it is.
    expect(await turnOf([waits('plan_1', false), waits('plan_2', true)])).toEqual({
      rounds: 1, said: 'Waiting for your approval: Send the weekly digest. Goes unless you stop it: Send the weekly digest. '
        + 'This conversation carries on by itself as each is answered, goes or is stopped.',
    });
    // A held call with no such mark waits for the owner's approval, as before.
    expect((await turnOf([waits('plan_1', false)])).said)
      .toBe('Waiting for your approval: Send the weekly digest. Once you answer it, this conversation carries on by itself.');
  });
});
