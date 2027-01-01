/** D-419 slice 3 (§5.7) — a goal's turns in its own Chat's line, over the real queue: only a turn this server put there runs,
 *  once, and the goal is told how each ended. What a turn does is in `goal-work.test.ts`, and through the server's own Chat in
 *  `../../__tests__/d-419-goal-turns-composed.test.ts`. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Database from 'better-sqlite3';
import { CHAT_TOOL_BUDGET_EXHAUSTED_MESSAGE, type Goal } from '@recued/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ChatOrchestrator, ChatTurnAck, ChatTurnInput } from '../../chat-orchestrator.js';
import { withQueuedChatTurns } from '../../chat-turn-queue.js';
import { createChatStore, ensureChatSchema } from '../../storage/chat-store.js';
import { createChatTurnQueueStore } from '../../storage/chat-turn-queue-store.js';
import { GOAL_TURN_QUEUE_FAMILY, createGoalTurns } from '../goal-turns.js';
import type { GoalTurn } from '../goal-work.js';

const cleanups: (() => void)[] = [];
afterEach(() => { for (const clean of cleanups.splice(0).reverse()) clean(); });

const boot = (runTurn: (input: ChatTurnInput) => Promise<ChatTurnAck>, path = ':memory:', said = async (_session: string, turn_id: string): Promise<string | undefined> => `The answer of ${turn_id}`) => {
  const db = new Database(path); ensureChatSchema(db);
  // Every server here is this one process: what an earlier one left running is some other process's, gone.
  createChatTurnQueueStore(db); db.prepare('UPDATE chat_turn_queue SET worker_pid = 999999 WHERE worker_pid IS NOT NULL').run();
  const store = createChatStore(db);
  const { turnQueue } = withQueuedChatTurns({ runTurn } as ChatOrchestrator, { db, store, pollMs: 5 }); const queue = turnQueue!;
  const close = (): void => { queue.close(); if (db.open) db.close(); }; cleanups.push(close);
  const turns = createGoalTurns({ queue, runTurn, timeZone: () => 'Europe/Madrid', said,
    modelPrefFor: (chosen) => ({ current: 'byok', model_hint: 'quality', source_id: chosen }) });
  const status = async (session = 'goal_g1') => (await queue.snapshot(session)).turns.map((turn) => turn.status);
  return { queue, store, turns, close, status };
};
const turn = (wake_id: string, over: Partial<GoalTurn> = {}): GoalTurn & { readonly began: string[] } => {
  const began: string[] = [];
  return { goal: { goal_id: 'g1', words: 'Everything owed is paid', work: { uses: { kinds: ['mail'], packs: [] }, quota: { turns: 10, past: 'ask' }, model: 'slot_2' } } as unknown as Goal,
    source: { goal_id: 'g1', wake_id, uses: { kinds: ['mail'], packs: [] } }, session_id: 'goal_g1', message: 'What the model reads', shown: 'What its Chat shows', opens: [],
    begun: (turn_id) => { began.push(turn_id); }, began, ...over };
};

describe('D-419 — a goal\'s turn in its Chat\'s line', () => {
  it('opens its Chat under the goal\'s words, runs once under the goal\'s own source and model, and says what it answered', async () => {
    const ran: ChatTurnInput[] = [];
    const { turns, store, status } = boot(async (input) => { ran.push(input); return { turn_id: input.queue_turn_id!, answered: true }; });
    const one = turn('w1'); const end = await turns.run(one);
    expect(end).toEqual({ kind: 'answered', text: `The answer of ${one.began[0]!}` });
    expect(store.getSession('goal_g1')).toMatchObject({ title: 'Everything owed is paid' });
    expect(ran).toEqual([expect.objectContaining({ session_id: 'goal_g1', message: 'What its Chat shows', model_message: 'What the model reads', time_zone: 'Europe/Madrid',
      goal_turn: one.source, queue_turn_id: one.began[0], model_pref: { current: 'byok', model_hint: 'quality', source_id: 'slot_2' } })]);
    expect(ran[0]).not.toHaveProperty('goal_opens');
    // The next one, of the very same words, is another turn, with what is read for it before it starts.
    const opens = [{ tool: 'mail.read', args: { slug: 'work', record_id: 'mail:1' } }];
    await turns.run(turn('w2', { opens })); expect(ran).toHaveLength(2); expect(ran[1]).toMatchObject({ goal_opens: opens }); expect(await status()).toEqual(['completed', 'completed']);
  });

  it.each<[string, () => Promise<ChatTurnAck>, string]>([
    ['no model answered', async () => ({ turn_id: 't' }), 'failed'],
    ['it broke', async () => { throw new Error('The model is away.'); }, 'failed'],
  ])('⛔ %s: it failed, and is never said to have worked', async (_name, runTurn, kind) => {
    expect(await boot(runTurn).turns.run(turn('w1'))).toEqual({ kind });
  });

  it.each([CHAT_TOOL_BUDGET_EXHAUSTED_MESSAGE, `So far this turn reached https://a.example/. ${CHAT_TOOL_BUDGET_EXHAUSTED_MESSAGE}`])('⛔ out of rounds, it said nothing: %s', async (words) => {
    const { turns } = boot(async (input) => ({ turn_id: input.queue_turn_id!, answered: true }), ':memory:', async () => words);
    expect(await turns.run(turn('w1'))).toEqual({ kind: 'answered' });
  });
  it('⛔ an answer of notes for Chat alone, with no word, is none: it failed, and is tried again', async () => {
    const { turns } = boot(async (input) => ({ turn_id: input.queue_turn_id!, answered: true }), ':memory:', async () => ' ');
    expect(await turns.run(turn('w1'))).toEqual({ kind: 'failed' });
  });

  it('stopped by its owner or its goal, it says so, whatever the model says afterwards', async () => {
    let release = (): void => {}; const held = new Promise<void>((resolve) => { release = resolve; });
    const { turns } = boot(async (input) => { await held; return { turn_id: input.queue_turn_id!, answered: true }; });
    const one = turn('w1'); const end = turns.run(one);
    await vi.waitFor(() => { expect(one.began).toHaveLength(1); });
    await turns.stop('goal_g1', one.began[0]!); release();
    expect(await end).toEqual({ kind: 'stopped' });
  });

  it('⛔ one an earlier server left in line never runs: a goal\'s turns start from its record', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'goal-turns-')); const path = join(dir, 'chat.sqlite'); cleanups.push(() => { rmSync(dir, { recursive: true, force: true }); });
    // It was in line, behind the owner's own question, when that server stopped.
    const first = boot(async () => await new Promise<ChatTurnAck>(() => {}), path);
    first.queue.ensureSession('goal_g1');
    await first.queue.submit({ family: 'chat', session_id: 'goal_g1', message: 'How is it going?', input: { session_id: 'goal_g1', message: 'How is it going?', picker_state: { current: 'self' } } }, 'mine');
    const cut = first.turns.run(turn('w1'));
    await vi.waitFor(async () => { expect(await first.status()).toEqual(['running', 'queued']); });
    first.close(); expect(await cut).toEqual({ kind: 'cut' });

    const ran = vi.fn(async (input: ChatTurnInput): Promise<ChatTurnAck> => ({ turn_id: input.queue_turn_id!, answered: true }));
    const next = boot(ran, path);
    await vi.waitFor(async () => { expect((await next.status()).at(-1)).toBe('cancelled'); });
    expect(ran.mock.calls.filter(([input]) => input.goal_turn !== undefined)).toEqual([]);
    // Nor one its owner sends again from the Chat.
    const { turn_id } = (await next.queue.snapshot('goal_g1')).turns.at(-1)!;
    await next.queue.retry('goal_g1', turn_id, 'again').catch(() => undefined);
    await vi.waitFor(async () => { expect((await next.status()).filter((one) => one === 'queued' || one === 'running')).toEqual([]); });
    expect(ran.mock.calls.filter(([input]) => input.goal_turn !== undefined)).toEqual([]);
    // Its own next turn does.
    expect(await next.turns.run(turn('w2'))).toMatchObject({ kind: 'answered' });
  });

  it('one that cannot be put in line costs nothing, and says so', async () => {
    const { turns, queue } = boot(async () => ({ turn_id: 't', answered: true }));
    vi.spyOn(queue, 'submit').mockRejectedValueOnce(new Error('disk full'));
    const one = turn('w1'); expect(await turns.run(one)).toEqual({ kind: 'refused' }); expect(one.began).toEqual([]);
    expect(GOAL_TURN_QUEUE_FAMILY).toBe('goal');
  });
});
