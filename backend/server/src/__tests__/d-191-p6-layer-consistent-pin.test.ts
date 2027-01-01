/** D-191 P6 — layer-consistent slot pins.
 *
 * Covers the public chat turn and rpc seams for the layer/pin consistency fix:
 * a per-turn free-pool layer must not inherit a BYOK slot pin, while meaningful
 * BYOK pins still fail closed.
 */

import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  TIER1_TOOL_DESCRIPTORS,
  type AIOutput,
  type ChatDispatchContext,
  type ChatDispatchResult,
  type ChatModelRoutingLayer,
  type ChatModelSourceId,
  type InternalToolRegistry,
  type RecuedServerSignature,
  type ToolEntry,
} from '@recued/contracts';

import {
  createChatOrchestrator,
  type ChatOrchestrator,
  type ChatTurnInput,
  type ExecuteChatAiCall,
} from '../chat-orchestrator.js';
import {
  handleSend,
  handleSessionCreate,
  handleSetModelPref,
  type ChatRpcDeps,
} from '../chat-handler.js';
import {
  createChatStore,
  ensureChatSchema,
  type ChatStore,
} from '../storage/chat-store.js';

const selfSignature: RecuedServerSignature = {
  server_kind: 'recued',
  version: '1.0.0',
  instance_id: 'inst-test',
};

const aiOk: AIOutput = { response: 'ok', events: [], tool_calls: [] };

const openDbs: Database.Database[] = [];

afterEach(() => {
  for (const db of openDbs.splice(0).reverse()) db.close();
});

const makeDb = (): Database.Database => {
  const db = new Database(':memory:');
  ensureChatSchema(db);
  openDbs.push(db);
  return db;
};

const hasOwn = (value: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(value, key);

const mintCounter = (prefix: string): (() => string) => {
  let n = 0;
  return () => `${prefix}-${++n}`;
};

const nextClock = (): (() => number) => {
  let t = 1_000;
  return () => {
    t += 5;
    return t;
  };
};

const emptyRegistry = (): InternalToolRegistry => ({
  list: () => [],
  listByTier: () => [],
  getByName: () => null,
  dispatch: vi.fn(
    async (
      _name: string,
      _args: unknown,
      _ctx: ChatDispatchContext,
    ): Promise<ChatDispatchResult> => ({ ok: true, result: { ok: true } }),
  ) as InternalToolRegistry['dispatch'],
  subscribeRefresh: () => () => undefined,
});

const rpcDeps = (
  store: ChatStore,
  orchestrator: ChatOrchestrator,
): ChatRpcDeps =>
  ({
    store,
    orchestrator,
    broadcast: { emit: vi.fn() },
    auditLog: undefined,
    selfSignature,
    now: () => 1_000,
    mintId: mintCounter('rpc'),
  }) as unknown as ChatRpcDeps;

const pinSessionSource = (
  deps: ChatRpcDeps,
  sessionId: string,
  sourceId: ChatModelSourceId,
  current: ChatModelRoutingLayer = 'byok',
): void => {
  handleSetModelPref(deps, {
    session_id: sessionId,
    model_pref: { current, source_id: sourceId },
  });
};

interface TurnHarness {
  store: ChatStore;
  orchestrator: ChatOrchestrator;
  deps: ChatRpcDeps;
  aiInputs: Record<string, unknown>[];
}

const makeTurnHarness = (sessionId = 'sess'): TurnHarness => {
  const db = makeDb();
  const store = createChatStore(db);
  const aiInputs: Record<string, unknown>[] = [];
  const executeAiCall: ExecuteChatAiCall = vi.fn(async (_manifest, aiInput) => {
    aiInputs.push(aiInput);
    return { body: aiOk };
  });
  const orchestrator = createChatOrchestrator({
    chatStore: store,
    registry: emptyRegistry(),
    selfSignature,
    executeAiCall,
    mintId: mintCounter(sessionId),
    now: nextClock(),
  });
  store.createSession({ id: sessionId, now: 1_000 });
  return { store, orchestrator, deps: rpcDeps(store, orchestrator), aiInputs };
};

interface HandlerHarness {
  deps: ChatRpcDeps;
  runTurnInputs: ChatTurnInput[];
  orchestrator: ChatOrchestrator;
}

const makeHandlerHarness = async (): Promise<HandlerHarness> => {
  const db = makeDb();
  const store = createChatStore(db);
  const runTurnInputs: ChatTurnInput[] = [];
  const orchestrator = {
    runTurn: vi.fn(async (input: ChatTurnInput) => {
      runTurnInputs.push(input);
      return { turn_id: `turn-${runTurnInputs.length}` };
    }),
    dispatch: { dispatchTool: vi.fn() },
  } as unknown as ChatOrchestrator;
  const deps = rpcDeps(store, orchestrator);
  await handleSessionCreate(deps, { title: 'pin tests' });
  return { deps, runTurnInputs, orchestrator };
};

const sendArgs = (
  model_pref: NonNullable<Parameters<typeof handleSend>[1]['model_pref']>,
): Parameters<typeof handleSend>[1] => ({
  session_id: 'rpc-1',
  message: 'hello',
  picker_state: { current: 'self' },
  model_pref,
});

describe('D-191 P6 — chat turn layer-consistent slot pins', () => {
  it('drops a session slot pin when a free_pool turn override resolves the force layer to free', async () => {
    const { orchestrator, deps, aiInputs } = makeTurnHarness();
    pinSessionSource(deps, 'sess', 'slot_1');

    await orchestrator.runTurn({
      session_id: 'sess',
      message: 'use the pool',
      picker_state: { current: 'self' },
      model_pref: { current: 'free_pool' },
    });

    expect(aiInputs).toHaveLength(1);
    expect(aiInputs[0]!['llm.force_layer']).toBe('free');
    expect(hasOwn(aiInputs[0]!, 'llm.pin_slot')).toBe(false);
  });

  it('preserves a byok session slot pin when the turn has no model override', async () => {
    const { orchestrator, deps, aiInputs } = makeTurnHarness();
    pinSessionSource(deps, 'sess', 'slot_1');

    await orchestrator.runTurn({
      session_id: 'sess',
      message: 'use my configured model',
      picker_state: { current: 'self' },
    });

    expect(aiInputs).toHaveLength(1);
    expect(aiInputs[0]!['llm.force_layer']).toBe('byok');
    expect(aiInputs[0]!['llm.pin_slot']).toBe('slot_1');
  });

  it('maps a local display-layer turn override to byok and preserves the session slot pin', async () => {
    const { orchestrator, deps, aiInputs } = makeTurnHarness();
    pinSessionSource(deps, 'sess', 'slot_2');

    await orchestrator.runTurn({
      session_id: 'sess',
      message: 'use the local-badged slot',
      picker_state: { current: 'self' },
      model_pref: { current: 'local' as ChatModelRoutingLayer },
    });

    expect(aiInputs).toHaveLength(1);
    expect(aiInputs[0]!['llm.force_layer']).toBe('byok');
    expect(aiInputs[0]!['llm.pin_slot']).toBe('slot_2');
  });
});

describe('D-191 P6 — the running note is written by the model its chat runs on', () => {
  /** One turn that reads something and answers, in a store that closes such a turn with a note. */
  const noteOf = async (session: string, model_pref: NonNullable<ChatTurnInput['model_pref']>): Promise<{ note: Record<string, unknown>; answer: Record<string, unknown> }> => {
    const { readSessionCarry: _read, writeSessionCarry: _write, deleteSessionCarry: _delete, ...store } = createChatStore(makeDb());
    store.createSession({ id: session, now: 1_000 });
    store.setRollingBriefEnabled(true);
    const catalog: ToolEntry[] = [{ ...TIER1_TOOL_DESCRIPTORS['work.read'], tier: 1 }];
    const notes: Record<string, unknown>[] = [];
    const answers: Record<string, unknown>[] = [];
    const orchestrator = createChatOrchestrator({
      chatStore: store,
      registry: { ...emptyRegistry(), list: () => catalog, listByTier: () => catalog, getByName: (name) => catalog.find((tool) => tool.name === name) ?? null },
      selfSignature,
      executeAiCall: async (_manifest, aiInput) => {
        if ('tool_results_since' in JSON.parse(String(aiInput['llm.prompt']))) {
          notes.push(aiInput);
          return { body: { intent: 'Look at the task', constraints: [], pending: [], findings: ['It is open.'], completed: [] } };
        }
        answers.push(aiInput);
        return { body: { response: answers.length === 1 ? '' : 'It is open.', events: [], tool_calls: answers.length === 1 ? [{ tool: 'work.read', args: { kind: 'task', id: 't1' } }] : [] } };
      },
      mintId: mintCounter(session),
      now: nextClock(),
    });
    await orchestrator.runTurn({ session_id: session, message: 'how is the task?', picker_state: { current: 'self' }, model_pref });
    expect(notes).toHaveLength(1);
    return { note: notes[0]!, answer: answers[0]! };
  };
  const modelOf = (input: Record<string, unknown>): Record<string, unknown> =>
    Object.fromEntries(['llm.model_hint', 'llm.force_layer', 'llm.pin_slot'].filter((key) => hasOwn(input, key)).map((key) => [key, input[key]]));

  // Until 2026-12-29 its call named none of the three: a chat pinned to a model on its owner's own computer had its note
  // written by the free pool's model, or by the other slot's.
  it('on a picked slot: by that slot alone', async () => {
    const { note, answer } = await noteOf('note-slot', { current: 'byok', source_id: 'slot_1' });
    expect(modelOf(note)).toEqual({ 'llm.model_hint': 'fast', 'llm.force_layer': 'byok', 'llm.pin_slot': 'slot_1' });
    expect(modelOf(note)).toEqual(modelOf(answer));
  });

  it('on the free pool, or on their own keys with no slot picked: by what the answer is asked of', async () => {
    const pool = await noteOf('note-pool', { current: 'free_pool' });
    expect(modelOf(pool.note)).toEqual({ 'llm.model_hint': 'fast', 'llm.force_layer': 'free' });
    const keys = await noteOf('note-keys', { current: 'byok', model_hint: 'quality' });
    expect(modelOf(keys.note)).toEqual({ 'llm.model_hint': 'quality', 'llm.force_layer': 'byok' });
    expect(modelOf(keys.note)).toEqual(modelOf(keys.answer));
  });

  // The matcher takes a pinned slot only at a speed it has: asked for another, there is no note at all.
  it('on a slot that thinks: at that speed', async () => {
    const { note, answer } = await noteOf('note-thinks', { current: 'byok', source_id: 'slot_2', model_hint: 'thinking' });
    expect(modelOf(note)).toEqual({ 'llm.model_hint': 'thinking', 'llm.force_layer': 'byok', 'llm.pin_slot': 'slot_2' });
    expect(modelOf(note)).toEqual(modelOf(answer));
  });
});

describe('D-191 P6 — chat.send forwards optional model_pref.source_id', () => {
  it('forwards a valid slot source_id from chat.send model_pref', async () => {
    const { deps, runTurnInputs, orchestrator } = await makeHandlerHarness();

    await handleSend(deps, sendArgs({ current: 'byok', source_id: 'slot_2' }));

    expect(orchestrator.runTurn).toHaveBeenCalledTimes(1);
    expect(runTurnInputs[0]!.model_pref).toEqual({
      current: 'byok',
      source_id: 'slot_2',
    });
  });

  it('leniently drops malformed chat.send model_pref.source_id values without dropping current', async () => {
    const { deps, runTurnInputs, orchestrator } = await makeHandlerHarness();

    await handleSend(deps, sendArgs({ current: 'free_pool', source_id: 'garbage' }));
    await handleSend(
      deps,
      sendArgs({
        current: 'free_pool',
        source_id: 42,
      } as unknown as NonNullable<Parameters<typeof handleSend>[1]['model_pref']>),
    );

    expect(orchestrator.runTurn).toHaveBeenCalledTimes(2);
    expect(runTurnInputs[0]!.model_pref?.current).toBe('free_pool');
    expect(runTurnInputs[0]!.model_pref).not.toBeUndefined();
    expect(hasOwn(runTurnInputs[0]!.model_pref!, 'source_id')).toBe(false);
    expect(runTurnInputs[1]!.model_pref?.current).toBe('free_pool');
    expect(runTurnInputs[1]!.model_pref).not.toBeUndefined();
    expect(hasOwn(runTurnInputs[1]!.model_pref!, 'source_id')).toBe(false);
  });

  it('forwards free_pool as a valid chat.send model_pref.source_id', async () => {
    const { deps, runTurnInputs, orchestrator } = await makeHandlerHarness();

    await handleSend(deps, sendArgs({ current: 'free_pool', source_id: 'free_pool' }));

    expect(orchestrator.runTurn).toHaveBeenCalledTimes(1);
    expect(runTurnInputs[0]!.model_pref).toEqual({
      current: 'free_pool',
      source_id: 'free_pool',
    });
  });
});
