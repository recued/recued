/** D-342 §72 (2026-12-12; the owner: "do the typing during the turn that continues after an approval") — the owner
 *  approves in a messenger and waits there while the conversation carries on by itself (D-337): that turn runs as a
 *  held result, not a messenger turn, and showed nothing for its 22 to 26 s live. The bridge now shows the bot typing in
 *  a session's messenger conversation (`ChatMessengerBridge.typing`), and the held result's turn does so until its
 *  answer is saved. The messenger turn's own typing (§69): `d-342-messenger-typing.test.ts`. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TransportSendResult, TypingRef } from '@recued/transport';
import { createChatMessengerBridge, type MessengerDeliveryAdapter } from '../chat-messenger-bridge.js';
import { composeMessengerTurnIngest } from '../composition/bin/wire-messenger-turn.js';
import { createHeldResultContinuations, HELD_RESULT_QUEUE_FAMILY } from '../chat-held-results.js';
import type { ChatTurnInput } from '../chat-orchestrator.js';
import type { ChatTurnQueue } from '../chat-turn-queue.js';
import type { QueuedChatCommand } from '../storage/chat-turn-queue-store.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';

const cleanups: Array<() => void> = [];
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); });
const settled = (): Promise<void> => new Promise((done) => { setTimeout(done, 20); });

const bridgeFixture = () => {
  const db = new Database(':memory:'); ensureChatSchema(db);
  const started: Array<{ ref: TypingRef; stop: ReturnType<typeof vi.fn> }> = [];
  const sent: TypingRef[] = [];
  const bridge = createChatMessengerBridge({ db, store: createChatStore(db), pollMs: 5,
    startTyping: (sender, ref) => {
      const stop = vi.fn();
      started.push({ ref, stop });
      void sender.sendTyping(ref);
      return stop;
    } });
  cleanups.push(() => { bridge.close(); if (db.open) db.close(); });
  let account = 'telegram:999';
  const register = (canType = true) => bridge.register('telegram', {
    resolve: async () => ({ token: '123:abc', recipient: '42', account }),
    send: async (): Promise<TransportSendResult> => ({ ok: true }),
    ...(canType ? { sendTyping: async (ref: TypingRef): Promise<TransportSendResult> => { sent.push(ref); return { ok: true }; } } : {}),
  });
  const bound = bridge.bind('telegram', '42', 'telegram:999');
  return { bridge, bound, started, sent, register, rebind: (next: string) => { account = next; } };
};

describe('D-342 §72 — the bridge shows the bot typing in a session\'s messenger conversation', () => {
  it('in the conversation the session is bound to, with its credential, until stopped', async () => {
    const { bridge, bound, started, sent, register } = bridgeFixture();
    register();
    const stop = bridge.typing(bound.session_id);
    await vi.waitFor(() => expect(started).toHaveLength(1));
    expect(started[0]!.ref).toEqual({ recipient: '42', token: '123:abc' });
    expect(sent).toEqual([{ recipient: '42', token: '123:abc' }]);
    stop();
    expect(started[0]!.stop).toHaveBeenCalled();
  });

  it('nothing for a session bound to no messenger, a vendor that cannot type, or a connection no longer the binding\'s', async () => {
    const { bridge, bound, started, register, rebind } = bridgeFixture();
    register();
    bridge.typing('an-app-chat')();
    register(false);
    bridge.typing(bound.session_id);
    register();
    rebind('telegram:another-bot');
    bridge.typing(bound.session_id);
    await settled();
    expect(started).toEqual([]);
  });

  it('nothing once stopped before the credential is read', async () => {
    const { bridge, bound, started, register } = bridgeFixture();
    register();
    bridge.typing(bound.session_id)();
    await settled();
    expect(started).toEqual([]);
  });
});

describe('D-342 §72 — the turn that carries on after an approval shows typing', () => {
  const command = (input: Record<string, unknown> = {}): QueuedChatCommand => ({
    family: HELD_RESULT_QUEUE_FAMILY, session_id: 'messenger:telegram:42', message: 'Approved: Record your day.',
    input: { held_results: [{ tool_name: 'episode.record', tier: 1, status: 'ok', args: {}, started_at: 1, completed_at: 2 }], ...input },
  });
  const fixture = (runTurn: (input: ChatTurnInput) => Promise<{ turn_id: string; answered?: boolean }>,
    turns?: Record<string, unknown>) => {
    let handler: Parameters<ChatTurnQueue['register']>[1] | undefined;
    const queue = { submit: vi.fn(), routing: () => undefined,
      register: (family: string, execute: Parameters<ChatTurnQueue['register']>[1]) => { if (family === HELD_RESULT_QUEUE_FAMILY) handler = execute; } };
    const stop = vi.fn();
    const typing = vi.fn(() => stop);
    createHeldResultContinuations({ queue: queue as never, runTurn: runTurn as never, typing, later: () => undefined,
      ...(turns !== undefined ? { turns: turns as never } : {}) });
    const complete = vi.fn();
    return { run: (next = command()) => handler!(next, 'turn-1', () => undefined, complete), typing, stop, complete };
  };

  it('from the turn\'s start until its answer is saved', async () => {
    let atCommit = -1;
    const f = fixture(async (input) => {
      expect(f.typing).toHaveBeenCalledWith('messenger:telegram:42');
      expect(f.stop).not.toHaveBeenCalled();
      input.complete_turn?.();
      atCommit = f.stop.mock.calls.length;
      return { turn_id: 'turn-1', answered: true };
    });
    await f.run();
    expect(atCommit).toBe(1);
    expect(f.complete).toHaveBeenCalledTimes(1);
  });

  it('stops when the turn fails', async () => {
    const f = fixture(async () => { throw new Error('the model call failed'); });
    await expect(f.run()).rejects.toThrow('the model call failed');
    expect(f.typing).toHaveBeenCalledTimes(1);
    expect(f.stop).toHaveBeenCalled();
  });

  it('shows none for a try again with nothing left to say', async () => {
    const runTurn = vi.fn(async () => ({ turn_id: 'turn-1' }));
    const f = fixture(runTurn, { record: vi.fn(), untoldIn: () => false });
    await f.run(command({ held_retry: true, held_retry_attempt: 1 }));
    expect(runTurn).not.toHaveBeenCalled();
    expect(f.typing).not.toHaveBeenCalled();
  });
});

describe('D-342 §72 — the messenger wiring gives the bridge each vendor\'s typing', () => {
  it("Telegram's, which posts its typing; Slack has none", async () => {
    const adapters = new Map<string, MessengerDeliveryAdapter>();
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ ok: true, result: true }), { status: 200, headers: { 'content-type': 'application/json' } }));
    const ingest = composeMessengerTurnIngest({
      orchestrator: { turnQueue: { register: vi.fn() }, messengerBridge: { register: (vendor: string, adapter: MessengerDeliveryAdapter) => {
        adapters.set(vendor, adapter);
      } } } as never,
      connectionStore: { get: () => undefined } as never,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(ingest).toBeDefined();
    expect(adapters.get('slack')?.sendTyping).toBeUndefined();
    await expect(adapters.get('telegram')!.sendTyping!({ recipient: '42', token: '123:abc' })).resolves.toEqual({ ok: true });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toBe('https://api.telegram.org/bot123:abc/sendChatAction');
    expect(JSON.parse(String(init?.body))).toEqual({ chat_id: '42', action: 'typing' });
  });
});
