/** D-410 slice 10, part 3, step 3b — a batch its AI automation held past its limits (§17.1), answered Release or Hold, on
 *  the server: raised from kept holds as the hour's batch is (`raiseRoundGather`, held), and answered through the
 *  composed notification block (`composeNotificationBlock`, which registers the answer's handlers and Hold's host). Its
 *  Hold gives every call an approval of its own, listed and sent nowhere (the owner's ruling, 2026-12-08: "Each waits
 *  for you").
 *
 *  Through the real `holdTier1Call`, receipts, checkpoints, resumer, block, audit and hold sweep; only the tool
 *  registry, the authority resolver, the grant gate and the event bus are doubles. Each Hold is paired with the same
 *  batch released, so "nothing ran" is the Hold's; each "listed, never told" with the batch itself told; and the card's
 *  change with the same card refused on a round's gathered approval. */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  aiAutomationTurnSource,
  type ChatDispatchResult, type Checkpoint, type DishAiAutomation, type InternalToolRegistry, type ToolEntry,
} from '@recued/contracts';
import { isHeldBatchAsk, PREFLIGHT_HANDLER_KIND } from '@recued/gateway';
import {
  createAuditLogStore, createCheckpointStore, createInMemoryCollection,
  type ActivityEntry, type AuditEntry,
} from '@recued/storage';

import { createHeldBatchHold } from '../ai-automation/held-batch-hold.js';
import { raiseRoundGather, type RoundMember } from '../chat-gather.js';
import { createHeldPlanAskAnswerer } from '../chat-held-writes.js';
import { composeNotificationBlock } from '../composition/bin/wire-notification-block.js';
import type { EventBus } from '../events/bus.js';
import type { ExecuteHandlerDeps } from '../execute-handler.js';
import { createGatedActionStore, type GatedActionRecord } from '../gated-action-store.js';
import { createManifestRegistry } from '../manifest-loader.js';
import { createMcpActionStore, type McpActionRecord } from '../mcp-action-store.js';
import { ensureCheckpointSchema } from '../memory-schema.js';
import { sweepAwaitingCheckpoints } from '../preflight-boot-sweep.js';
import { holdTier1Call, type RawOpDispatchDeps } from '../raw-op-dispatch.js';
import { createRecipeStore } from '../recipe-store.js';
import { createSQLiteCollection } from '../sqlite-collection.js';
import { createAnnotationStore } from '../storage/annotation-store.js';
import { createBlobStore } from '../storage/blob-store.js';
import { ensureSourceDependencyEntitySchema } from '../storage/source-dependency-entity-store.js';

const NOW = Date.parse('2026-12-08T12:00:00Z');
const HOUR = 3_600_000;
const cleanups: Array<() => void> = [];
afterEach(() => { for (const clean of cleanups.splice(0)) clean(); });

const entry = (name: string): ToolEntry => ({
  name, tier: 1, description: name, arg_schema: { type: 'object' }, topic_tags: [], classification: 'write', concurrency_safe: false,
});
/** The automation's case `n`, as its turns call. */
const caseOf = (n: number) => aiAutomationTurnSource({
  dish_id: 'dsh_desk', recipe_id: 'front-desk', case_id: `case_${String(n)}`, incident_rank: 'routine',
  settings: { switched_over: true, grid: { preset: 'hands_off' } } as DishAiAutomation,
});
const visit = (n: number) => ({
  summary: `Visit ${String(n)}`, start_at: NOW + n * HOUR, end_at: NOW + n * HOUR + HOUR / 2, timezone: 'Europe/Dublin',
});

const harness = () => {
  const db = new Database(':memory:');
  cleanups.push(() => db.close());
  ensureSourceDependencyEntitySchema(db);
  const dir = mkdtempSync(join(tmpdir(), 'held-batch-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  let paused = false;
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const registry: InternalToolRegistry = {
    list: () => [entry('calendar.create')],
    listByTier: (tier) => (tier === 1 ? [entry('calendar.create')] : []),
    getByName: (name) => (name === 'calendar.create' ? entry(name) : null),
    dispatch: async (name, args): Promise<ChatDispatchResult> => {
      calls.push({ name, args: args as Record<string, unknown> });
      return { ok: true, result: { created: true } };
    },
    subscribeRefresh: () => () => undefined,
  };
  const checkpointStore = createCheckpointStore(createSQLiteCollection<Checkpoint>(db, 'checkpoints'));
  ensureCheckpointSchema(db);
  const auditLog = createAuditLogStore(
    createSQLiteCollection<AuditEntry>(db, 'audit_log'), createSQLiteCollection<ActivityEntry>(db, 'activity_log'));
  const stored = createGatedActionStore(createInMemoryCollection<GatedActionRecord>());
  /** A receipt whose next link fails once, as a busy store's would. */
  let failLink: string | undefined;
  const receipts: typeof stored = {
    ...stored,
    linkApproval: async (action_ref, approval_ref, current_ask_id) => {
      if (failLink !== undefined && action_ref === failLink) {
        failLink = undefined;
        throw new Error('the receipt store is busy');
      }
      return stored.linkApproval(action_ref, approval_ref, current_ask_id);
    },
  };
  const mcpActionStore = createMcpActionStore(createInMemoryCollection<McpActionRecord>());
  /** What the clients are told: an ask a Bridge shows as a notice, one listed only, one closed. */
  const frames: Array<{ readonly kind: string; readonly ask_id?: string }> = [];
  const eventBus = {
    cursor: () => 0, subscribe: () => undefined, unsubscribe: () => undefined, replay: () => [], subscriberCount: () => 0,
    emit: (event: { kind: string; ask_id?: string }) => { frames.push(event); return { cursor: frames.length, ...event }; },
  } as unknown as EventBus;
  let seq = 0;
  let deps: Record<string, unknown> | undefined;
  const composed = composeNotificationBlock({
    db, auditLog, checkpointStore, eventBus, gatedActionStore: receipts, mcpActionStore,
    annotationStore: createAnnotationStore({
      db, blobs: createBlobStore(join(dir, 'blobs')), now: () => NOW, newId: () => `annotation-${String((seq += 1))}`,
    }),
    getExecuteDeps: () => deps as unknown as ExecuteHandlerDeps,
    isServerPaused: () => paused,
  });
  const { block } = composed;
  deps = {
    recipeStore: createRecipeStore('/nonexistent'),
    executorConfig: { manifests: createManifestRegistry('/nonexistent') },
    baseVault: {},
    internalRegistry: registry,
    tier1Registry: () => registry,
    ownerAdmitAll: true,
    mcpTokenId: 'tok-owner-cli',
    checkpointStore,
    preflightNotifier: block,
    gatedActionStore: receipts,
    mcpActionStore,
    approvalResumeAuthority: {
      resolve: ({ execution_source }: { execution_source: unknown }) => ({ admitted: true, execution_source }),
    },
    opAdmissionGate: { isOpGranted: () => true, isFrozenByPause: () => false },
    newId: () => `id-${String((seq += 1))}`,
    now: () => NOW,
  };
  /** `count` calls of the automation, each from a case of its own, held and kept for the hour's batch. */
  const keep = async (count: number): Promise<RoundMember[]> => {
    const kept: RoundMember[] = [];
    for (let n = 1; n <= count; n += 1) {
      const outcome = await holdTier1Call(deps as unknown as RawOpDispatchDeps, {
        tool: 'calendar.create', args: visit(n), executionSource: caseOf(n),
        deferAsk: (hold) => {
          kept.push({ ...hold, tool_name: 'calendar.create', call_key: `calendar.create#${String(n)}` });
          return true;
        },
      });
      expect(outcome).toMatchObject({ kind: 'held', gathered: true });
    }
    return kept;
  };
  /** The hour's batch of `count` kept calls, raised as the automation raises it. */
  const batch = async (count = 3) => {
    const kept = await keep(count);
    await raiseRoundGather(kept, { held: true });
    const asks = await block.listOpenAsks();
    expect(asks).toHaveLength(1);
    return { kept, ask: asks[0]! };
  };
  const receiptAsk = async (member: RoundMember) =>
    (await receipts.getByCheckpoint(member.checkpoint.checkpoint_id))?.current_ask_id;
  const answersTo = async (ask_id: string) =>
    (await auditLog.listActivities()).filter((row) => row.target === ask_id).map((row) => row.action);
  const ran = () => calls.map((call) => call.args.summary);
  const receiptOf = async (member: RoundMember) => (await receipts.getByCheckpoint(member.checkpoint.checkpoint_id))!;
  return {
    block, calls, frames, receipts, checkpointStore, auditLog, keep, batch, receiptAsk, answersTo, ran,
    pause: () => { paused = true; },
    failLinkOnce: async (member: RoundMember) => { failLink = (await receiptOf(member)).action_ref; },
    /** Its receipt settled while its hold stays, as a withdrawn call's can be. */
    settle: async (member: RoundMember) => {
      await receipts.finish((await receiptOf(member)).action_ref, { status: 'cancelled', status_message: 'withdrawn', result: null });
    },
  };
};

describe('D-410 slice 10, part 3 — the hour\'s batch, raised to be answered Release or Hold', () => {
  it('is one ask of Release and Hold, told as an ask, each hold\'s receipt pointing at it; the same holds gathered '
    + 'from a turn are asked Approve or Deny', async () => {
    const h = harness();
    const { kept, ask } = await h.batch();
    expect(ask.options.map((option) => option.id)).toEqual(['release', 'hold']);
    expect(isHeldBatchAsk(ask)).toBe(true);
    expect(h.frames.filter((frame) => frame.ask_id === ask.ask_id).map((frame) => frame.kind)).toEqual(['notification.ask']);
    for (const member of kept) expect(await h.receiptAsk(member)).toBe(ask.ask_id);

    const round = harness();
    await raiseRoundGather(await round.keep(3));
    const [asked] = await round.block.listOpenAsks();
    expect(asked!.options.map((option) => option.id)).toEqual(expect.arrayContaining(['approve', 'deny']));
    expect(isHeldBatchAsk(asked!)).toBe(false);
  });

  it('a batch of one is its call\'s own ask, answered Approve or Deny', async () => {
    const h = harness();
    await raiseRoundGather(await h.keep(1), { held: true });
    const [own] = await h.block.listOpenAsks();
    expect(own!.handler_kind).toBe(PREFLIGHT_HANDLER_KIND);
    expect(own!.options.map((option) => option.id)).toEqual(expect.arrayContaining(['approve', 'deny']));
    expect(own!.options.map((option) => option.id)).not.toContain('hold');
  });

  it('the server composes its automations to raise the hour\'s batch held', () => {
    const source = readFileSync(fileURLToPath(new URL('../serve/compose-ai-automation.ts', import.meta.url)), 'utf8');
    expect(source.match(/\n\s*raiseKept: \(calls\) => raiseRoundGather\(calls, \{ held: true \}\),\n/gu)).toHaveLength(1);
    expect(source).not.toMatch(/raiseKept: raiseRoundGather,/u);
  });
});

describe('D-410 slice 10, part 3 — Release and Hold', () => {
  it('Release lets every call go, as an Approve of each, kept as an allow', async () => {
    const h = harness();
    const { ask } = await h.batch();
    expect(await h.block.submitAnswer({ ask_id: ask.ask_id, option: 'release', via: 'ui' })).toBe('answered');
    expect(h.ran()).toEqual(['Visit 1', 'Visit 2', 'Visit 3']);
    expect(await h.block.listOpenAsks()).toEqual([]);
    expect(await h.answersTo(ask.ask_id)).toEqual(['approval_allow']);
  });

  it('Hold lets none go: the batch closes, and each call keeps an approval of its own, listed and never told, its '
    + 'receipt pointing at it; kept as a hold', async () => {
    const h = harness();
    const { kept, ask } = await h.batch();
    h.frames.length = 0;
    expect(await h.block.submitAnswer({ ask_id: ask.ask_id, option: 'hold', via: 'ui' })).toBe('answered');
    expect(h.ran()).toEqual([]);
    const own = await h.block.listOpenAsks();
    expect(own.map((each) => each.handler_payload.run_id)).toEqual(kept.map((member) => member.run_id));
    for (const each of own) {
      expect(each).toMatchObject({ handler_kind: PREFLIGHT_HANDLER_KIND, listed_only: true, fanout_channels: ['ui'] });
      expect(each.options.map((option) => option.id)).toEqual(expect.arrayContaining(['approve', 'deny']));
    }
    // The app's lists hear of each as listed, never as an ask a Bridge shows as a notice; the batch's closes.
    expect(h.frames.filter((frame) => frame.kind === 'notification.ask')).toEqual([]);
    expect(h.frames.filter((frame) => frame.kind === 'notification.ask_listed').map((frame) => frame.ask_id))
      .toEqual(own.map((each) => each.ask_id));
    expect(h.frames.filter((frame) => frame.kind === 'notification.ask_closed').map((frame) => frame.ask_id))
      .toEqual([ask.ask_id]);
    for (const [i, member] of kept.entries()) {
      expect(await h.receiptAsk(member)).toBe(own[i]!.ask_id);
      expect(await h.checkpointStore.get(member.checkpoint.checkpoint_id)).not.toBeNull();
    }
    expect(await h.answersTo(ask.ask_id)).toEqual(['approval_hold']);
  });

  it('each held call is then answered on its own: one approved goes, one denied does not, and the third waits',
    async () => {
      const h = harness();
      const { ask } = await h.batch();
      await h.block.submitAnswer({ ask_id: ask.ask_id, option: 'hold', via: 'ui' });
      const own = await h.block.listOpenAsks();
      expect(await h.block.submitAnswer({ ask_id: own[0]!.ask_id, option: 'approve', via: 'ui' })).toBe('answered');
      expect(await h.block.submitAnswer({ ask_id: own[1]!.ask_id, option: 'deny', via: 'ui' })).toBe('answered');
      expect(h.ran()).toEqual(['Visit 1']);
      expect((await h.block.listOpenAsks()).map((each) => each.ask_id)).toEqual([own[2]!.ask_id]);
    });

  it('a Hold replayed gives no call a second ask, and passes over a call answered since', async () => {
    const h = harness();
    const { kept, ask } = await h.batch();
    await h.block.submitAnswer({ ask_id: ask.ask_id, option: 'hold', via: 'ui' });
    const own = await h.block.listOpenAsks();
    await h.block.submitAnswer({ ask_id: own[0]!.ask_id, option: 'approve', via: 'ui' });
    const holdEach = createHeldBatchHold({ checkpointStore: h.checkpointStore, gatedActionStore: h.receipts, block: h.block });
    await holdEach(ask.handler_payload.members as Array<Record<string, unknown>>);
    expect((await h.block.listOpenAsks()).map((each) => each.ask_id)).toEqual([own[1]!.ask_id, own[2]!.ask_id]);
    expect(await h.receiptAsk(kept[1]!)).toBe(own[1]!.ask_id);
    expect(await h.receiptAsk(kept[2]!)).toBe(own[2]!.ask_id);
    expect(h.ran()).toEqual(['Visit 1']);
  });

  it('passes over a call whose receipt settled while its hold stayed', async () => {
    const h = harness();
    const { kept, ask } = await h.batch();
    await h.settle(kept[1]!);
    await h.block.submitAnswer({ ask_id: ask.ask_id, option: 'hold', via: 'ui' });
    expect((await h.block.listOpenAsks()).map((each) => each.handler_payload.run_id))
      .toEqual([kept[0]!.run_id, kept[2]!.run_id]);
  });

  it('tries every call when one\'s ask cannot be kept on its receipt; replayed, the answer keeps it and raises no second',
    async () => {
      const h = harness();
      const { kept, ask } = await h.batch();
      await h.failLinkOnce(kept[1]!);
      expect(await h.block.submitAnswer({ ask_id: ask.ask_id, option: 'hold', via: 'ui' })).toBe('answered');
      const own = await h.block.listOpenAsks();
      expect(own.map((each) => each.handler_payload.run_id)).toEqual(kept.map((member) => member.run_id));
      expect(await h.receiptAsk(kept[0]!)).toBe(own[0]!.ask_id);
      expect(await h.receiptAsk(kept[1]!)).toBe(ask.ask_id);
      expect(await h.receiptAsk(kept[2]!)).toBe(own[2]!.ask_id);
      // The block replays the answer, as at boot.
      await h.block.recoverPendingAsks();
      expect((await h.block.listOpenAsks()).map((each) => each.ask_id)).toEqual(own.map((each) => each.ask_id));
      expect(await h.receiptAsk(kept[1]!)).toBe(own[1]!.ask_id);
      expect((await h.block.listUnresolvedAsks()).map((each) => each.ask_id)).not.toContain(ask.ask_id);
      expect(h.ran()).toEqual([]);
    });

  it('after a restart each held call keeps its own ask: the hold sweep raises none', async () => {
    const h = harness();
    const { ask } = await h.batch();
    await h.block.submitAnswer({ ask_id: ask.ask_id, option: 'hold', via: 'ui' });
    const before = (await h.block.listOpenAsks()).map((each) => each.ask_id);
    const result = await sweepAwaitingCheckpoints({
      checkpointStore: h.checkpointStore, auditLog: h.auditLog, notifier: h.block, gatedActionStore: h.receipts,
      listUnresolvedAsks: () => h.block.listUnresolvedAsks(),
    });
    expect(result).toMatchObject({ raised: 0, alreadyPaired: 3 });
    expect((await h.block.listOpenAsks()).map((each) => each.ask_id)).toEqual(before);
  });

  it('while Recued is paused, the batch takes Hold, never Release', async () => {
    const h = harness();
    const { ask } = await h.batch();
    h.pause();
    await expect(h.block.submitAnswer({ ask_id: ask.ask_id, option: 'release', via: 'ui' }))
      .rejects.toMatchObject({ code: 'server_paused' });
    expect(h.ran()).toEqual([]);
    expect(await h.block.submitAnswer({ ask_id: ask.ask_id, option: 'hold', via: 'ui' })).toBe('answered');
    expect(await h.block.listOpenAsks()).toHaveLength(3);
    expect(h.ran()).toEqual([]);
  });
});

describe('D-410 slice 10, part 3 — a card of one of its calls, in that call\'s case', () => {
  it.each([['approve' as const], ['deny' as const]])(
    'holds the batch and answers its own call alone, with the card\'s change (%s)', async (option) => {
      const h = harness();
      const { kept, ask } = await h.batch();
      const before = vi.fn(async () => undefined);
      const together = vi.fn();
      const answer = createHeldPlanAskAnswerer(h.block);
      expect(await answer(kept[1]!.run_id, option, before, { edited: true, together })).toBe('answered');
      expect(before).toHaveBeenCalledTimes(option === 'approve' ? 1 : 0);
      expect(together).not.toHaveBeenCalled();
      expect(h.ran()).toEqual(option === 'approve' ? ['Visit 2'] : []);
      const left = await h.block.listOpenAsks();
      expect(left.map((each) => each.handler_payload.run_id)).toEqual([kept[0]!.run_id, kept[2]!.run_id]);
      expect(left.every((each) => each.listed_only === true)).toBe(true);
      expect(await h.answersTo(ask.ask_id)).toEqual(['approval_hold']);
    },
  );

  it('answers its own call though the Hold could not yet keep another call\'s ask on its receipt', async () => {
    const h = harness();
    const { kept, ask } = await h.batch();
    await h.failLinkOnce(kept[2]!);
    expect(await createHeldPlanAskAnswerer(h.block)(kept[1]!.run_id, 'approve')).toBe('answered');
    expect(h.ran()).toEqual(['Visit 2']);
    expect(await h.receiptAsk(kept[2]!)).toBe(ask.ask_id);
  });

  it('control: the same card on a round\'s gathered approval of the same calls takes no change, and answers nothing',
    async () => {
      const h = harness();
      const kept = await h.keep(3);
      await raiseRoundGather(kept);
      const before = vi.fn(async () => undefined);
      expect(await createHeldPlanAskAnswerer(h.block)(kept[1]!.run_id, 'approve', before, { edited: true })).toBe('ignored');
      expect(before).not.toHaveBeenCalled();
      expect(h.ran()).toEqual([]);
      expect(await h.block.listOpenAsks()).toHaveLength(1);
    });
});
