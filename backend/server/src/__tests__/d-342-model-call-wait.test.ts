/** D-342 §70 (2026-12-12; the owner: "Lift Node's limit, but when user send another message after a hanged call, say
 *  maybe 10 or 15 min, it can determinate the previous hang one?") — through the real queue, orchestrator and turn, on
 *  a scripted model whose call for the first message never answers until it is stopped. The watch is given a short
 *  time (`hung_ms`) in place of its 10 minutes; its own rules: `d-342-model-call-watch.test.ts`. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AIOutput, InternalToolRegistry, RecuedServerSignature } from '@recued/contracts';
import { handleSend } from '../chat-handler.js';
import { createChatModelCallWatch } from '../chat-model-call-watch.js';
import { createChatOrchestrator, type ChatAiCallOptions, type ExecuteChatAiCall } from '../chat-orchestrator.js';
import { modelCallStoppedMessage } from '../chat-turn-executor.js';
import { withQueuedChatTurns } from '../chat-turn-queue.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';

const signature: RecuedServerSignature = { server_kind: 'recued', version: '1', instance_id: 'test' };
const registry: InternalToolRegistry = { list: () => [], listByTier: () => [], getByName: () => null,
  dispatch: async () => ({ ok: true, result: {} }), subscribeRefresh: () => () => undefined };
const cleanups: Array<() => void> = [];
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); });
const pause = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms); });
const ANSWER: AIOutput = { response: 'Answered.', events: [], tool_calls: [] };

/** The queue and a real orchestrator on one watch. The model hangs the owner's main calls `hang` names (1, 2, … in the
 *  order they start) until they are stopped, and answers every other call at once. */
const setup = (opts: { hung_ms: number; hang: (n: number) => boolean; sessions?: readonly string[]; answer?: (n: number) => AIOutput }) => {
  const db = new Database(':memory:'); ensureChatSchema(db);
  const store = createChatStore(db);
  for (const id of opts.sessions ?? ['s']) store.createSession({ id });
  const watch = createChatModelCallWatch({ hung_ms: opts.hung_ms });
  const calls: Array<ChatAiCallOptions | undefined> = [];
  const main: ChatAiCallOptions[] = [];
  const executeAiCall: ExecuteChatAiCall = async (_manifest, _input, callOpts) => {
    calls.push(callOpts);
    if (callOpts?.unbounded_wait !== true) return { body: ANSWER };
    main.push(callOpts);
    if (!opts.hang(main.length)) return { body: opts.answer?.(main.length) ?? ANSWER };
    return new Promise((_, reject) => {
      callOpts.signal?.addEventListener('abort', () => reject(new Error('LLM call was cancelled')), { once: true });
    });
  };
  const raw = createChatOrchestrator({ chatStore: store, registry, selfSignature: signature, executeAiCall, modelCallWatch: watch });
  const orchestrator = withQueuedChatTurns(raw, { db, store, pollMs: 10, modelCallWatch: watch });
  cleanups.push(() => { orchestrator.turnQueue!.close(); if (db.open) db.close(); });
  const send = (session_id: string, message: string) => handleSend({ store, orchestrator, selfSignature: signature },
    { session_id, message, submission_id: `${session_id}-${message}`, picker_state: { current: 'self' } });
  const conversation = async (session_id: string) => (await store.listMessages(session_id)).map((m) => [m.role, m.content]);
  return { store, raw, orchestrator, calls, main, send, conversation };
};

describe('D-342 §70 — a hung call and the owner\'s next message', () => {
  it('waits however long while nobody writes, then a new message stops it; the new message is answered', async () => {
    const { main, send, conversation } = setup({ hung_ms: 150, hang: (n) => n === 1 });
    await send('s', 'A');
    await vi.waitFor(() => expect(main).toHaveLength(1));
    expect(main[0]!.unbounded_wait).toBe(true);
    await pause(400);
    expect(main[0]!.signal!.aborted).toBe(false);
    await send('s', 'B');
    await vi.waitFor(async () => expect(await conversation('s')).toEqual([
      ['user', 'A'], ['assistant', modelCallStoppedMessage('new_message')], ['user', 'B'], ['assistant', 'Answered.'],
    ]), { timeout: 5_000 });
    expect(modelCallStoppedMessage('new_message'))
      .toBe('Stopped: the AI had not answered in 10 minutes, and you sent a new message.');
  });

  it('a message sent sooner waits for the call to reach its time', async () => {
    const { main, send, conversation } = setup({ hung_ms: 500, hang: (n) => n === 1 });
    await send('s', 'A');
    await vi.waitFor(() => expect(main).toHaveLength(1));
    await send('s', 'B');
    await pause(150);
    expect(main[0]!.signal!.aborted).toBe(false);
    await vi.waitFor(async () => expect(await conversation('s')).toEqual([
      ['user', 'A'], ['assistant', modelCallStoppedMessage('new_message')], ['user', 'B'], ['assistant', 'Answered.'],
    ]), { timeout: 5_000 });
  });

  it('a call stopped after tools ran says so', async () => {
    const { main, send, conversation } = setup({ hung_ms: 150, hang: (n) => n === 2,
      answer: (n) => (n === 1 ? { response: '', events: [], tool_calls: [{ tool: 'notes.search', args: { query: 'race' } }] } : ANSWER) });
    await send('s', 'A');
    await vi.waitFor(() => expect(main).toHaveLength(2));
    await pause(200);
    await send('s', 'B');
    await vi.waitFor(async () => expect((await conversation('s')).filter(([role]) => role === 'assistant')).toEqual([
      ['assistant', `${modelCallStoppedMessage('new_message')} Some tools had already run; check their results before trying again.`],
      ['assistant', 'Answered.'],
    ]), { timeout: 5_000 });
  });

  it("a turn of Recued's own queued behind it is no message of the owner's: the call goes on", async () => {
    const { main, send, orchestrator } = setup({ hung_ms: 150, hang: (n) => n === 1 });
    await send('s', 'A');
    await vi.waitFor(() => expect(main).toHaveLength(1));
    await orchestrator.turnQueue!.submit({ family: 'scheduled_prompt', session_id: 's', message: 'Morning summary', input: {} },
      'scheduled-1');
    await pause(400);
    expect(main[0]!.signal!.aborted).toBe(false);
  });

  it("the owner's cancel stops the call at once, and the turn ends with no answer", async () => {
    const { main, send, conversation, orchestrator } = setup({ hung_ms: 60_000, hang: (n) => n === 1 });
    const a = await send('s', 'A');
    await vi.waitFor(() => expect(main).toHaveLength(1));
    await orchestrator.turnQueue!.cancel('s', a.turn_id);
    expect((main[0]!.signal!.reason as { why?: string }).why).toBe('cancelled');
    await vi.waitFor(async () => expect((await orchestrator.turnQueue!.snapshot('s')).turns[0]?.status).toBe('cancelled'));
    expect(await conversation('s')).toEqual([['user', 'A']]);
  });

  it('every slot held by a hung call: a turn waiting for one stops each call past its time; younger ones go on', async () => {
    const sessions = ['s1', 's2', 's3', 's4', 's5'];
    const { main, send, conversation } = setup({ hung_ms: 300, hang: (n) => n <= 4, sessions });
    // Two calls well past their time when the fifth turn comes, two just started.
    for (const s of ['s1', 's2']) await send(s, 'A');
    await vi.waitFor(() => expect(main).toHaveLength(2));
    await pause(450);
    for (const s of ['s3', 's4']) await send(s, 'A');
    await vi.waitFor(() => expect(main).toHaveLength(4));
    await send('s5', 'E');
    await vi.waitFor(async () => expect(await conversation('s5')).toEqual([['user', 'E'], ['assistant', 'Answered.']]),
      { timeout: 5_000 });
    for (const s of ['s1', 's2']) {
      expect(await conversation(s)).toEqual([['user', 'A'], ['assistant', modelCallStoppedMessage('queue_full')]]);
    }
    expect(modelCallStoppedMessage('queue_full'))
      .toBe('Stopped: the AI had not answered in 10 minutes, and other conversations were waiting for their turn.');
    // The fifth turn had its slot: the younger two, past their time now, still wait for their answers.
    await pause(600);
    for (const s of ['s3', 's4']) expect(await conversation(s)).toEqual([['user', 'A']]);
    expect(main.slice(2).every((opts) => opts.signal?.aborted === false)).toBe(true);
  });

  it("a background turn keeps Node's limit: its call goes out unwatched", async () => {
    const { raw, calls } = setup({ hung_ms: 150, hang: () => false });
    await raw.runTurn({ session_id: 's', message: 'Morning summary', picker_state: { current: 'self' },
      scheduled_prompt: { schedule_id: 'sch', occurrence_id: 'occ', revision: 1, due_at: 1, cron: '0 7 * * *' } });
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((opts) => opts?.unbounded_wait === undefined)).toBe(true);
  });
});
