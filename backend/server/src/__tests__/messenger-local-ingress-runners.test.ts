import { closedUnansweredWords, type NotificationBlock, type RemoteChannel } from '@recued/notification';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { STOP_GRACE_MS } from '../lifecycle/settle-within.js';
import {
  createDiscordGatewayRunner,
  createSlackSocketRunner,
  createTelegramPollRunner,
  type MessengerLocalIngressRunner,
  type WebSocketLike,
} from '../messenger-ingress/local-runners.js';
import type { MessengerIngressStateStore } from '../storage/messenger-ingress-state-store.js';
import { composeDiscordPressReply } from '../composition/bin/wire-discord-press-reply.js';
import { composeInboundAnswerDispatcher, type MessengerWebhookDispatch } from '../composition/bin/wire-inbound-answer-dispatcher.js';

const CREDENTIAL_FINGERPRINT = 'credential-fingerprint-a';

const eventually = async (predicate: () => boolean): Promise<void> => {
  for (let i = 0; i < 50; i++) {
    if (predicate()) return;
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  throw new Error('condition was not reached');
};

/** Let every queued continuation run. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await new Promise<void>((resolve) => setImmediate(resolve));
};

/** A dispatch that does not finish until the test lets it: a turn's admission
 *  waiting on a slow attachment download, say. */
const heldDispatch = () => {
  const releases: Array<() => void> = [];
  const dispatch = vi.fn((_event: Parameters<MessengerWebhookDispatch>[0]) =>
    new Promise<void>((resolve) => { releases.push(resolve); }));
  return { dispatch, release: () => { for (const release of releases.splice(0)) release(); } };
};

/** Stop the runner on fake time and say whether the stop settled within the
 *  grace. ⚠ Only `setTimeout` is faked, so `eventually`'s `setImmediate` and
 *  the runner's own promises keep running; the dispatch held above never ends,
 *  so without a bound the stop would not settle at all. */
const stopWithinGrace = async (runner: MessengerLocalIngressRunner): Promise<boolean> => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  let settled = false;
  const stopping = runner.stop().then(() => { settled = true; });
  await vi.advanceTimersByTimeAsync(STOP_GRACE_MS);
  await settle();
  vi.useRealTimers();
  if (settled) await stopping;
  return settled;
};

afterEach(() => {
  vi.useRealTimers();
});

const memoryState = (): MessengerIngressStateStore => {
  const rows = new Map<string, Parameters<MessengerIngressStateStore['put']>[0]>();
  return {
    get(vendor, connectionName) {
      const row = rows.get(`${vendor}/${connectionName}`);
      return row
        ? { ...row, updated_at: row.updated_at ?? 1 }
        : null;
    },
    put(row) { rows.set(`${row.vendor}/${row.connection_name}`, row); },
    delete(vendor, connectionName) { rows.delete(`${vendor}/${connectionName}`); },
  };
};

class FakeSocket implements WebSocketLike {
  readyState = 0;
  sent: string[] = [];
  /** The codes this side closed with, politely. */
  closes: number[] = [];
  terminated = false;
  /** The other end never answers a closing frame — a socket left half-dead by
   *  a sleep. A polite close then never finishes, as `ws` would wait 30 s. */
  unanswered = false;
  private listeners = new Map<string, Array<(...args: never[]) => void>>();

  on(event: 'open' | 'message' | 'close' | 'error', listener: (...args: never[]) => void): this {
    const current = this.listeners.get(event) ?? [];
    current.push(listener);
    this.listeners.set(event, current);
    return this;
  }

  emit(event: string, ...args: unknown[]): void {
    for (const listener of this.listeners.get(event) ?? []) {
      listener(...args as never[]);
    }
  }

  open(): void {
    this.readyState = 1;
    this.emit('open');
  }

  message(value: unknown): void {
    this.emit('message', Buffer.from(JSON.stringify(value)));
  }

  send(data: string): void { this.sent.push(data); }

  close(code = 1000, reason = ''): void {
    if (this.readyState === 3) return;
    this.closes.push(code);
    if (this.unanswered) {
      this.readyState = 2;
      return;
    }
    this.readyState = 3;
    this.emit('close', code, Buffer.from(reason));
  }

  /** As `ws`: the connection is dropped, so it closes whatever the other end does. */
  terminate(): void {
    if (this.readyState === 3) return;
    this.terminated = true;
    this.readyState = 3;
    this.emit('close', 1006, Buffer.from(''));
  }
}

const abortedFetch = (signal: AbortSignal | null | undefined): Promise<Response> =>
  new Promise((_resolve, reject) => {
    const abort = (): void => reject(new DOMException('aborted', 'AbortError'));
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
  });

describe('local messenger ingress runners', () => {
  it('Telegram deletes the webhook, dispatches in order, then durably advances offset', async () => {
    const stateStore = memoryState();
    stateStore.put({
      vendor: 'telegram',
      connection_name: 'telegram',
      mode: 'poll',
      credential_fingerprint: 'replaced-credential',
      state: { offset: 9_999 },
    });
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    let request = 0;
    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), body: JSON.parse(String(init?.body)) });
      request++;
      if (request === 1) return Response.json({ ok: true, result: true });
      if (request === 2) {
        return Response.json({
          ok: true,
          result: [{ update_id: 41, message: { text: 'hello' } }],
        });
      }
      return abortedFetch(init?.signal);
    });
    const dispatch = vi.fn(async (_event: Parameters<MessengerWebhookDispatch>[0]) => undefined);
    const runner = createTelegramPollRunner({
      connectionName: 'telegram',
      credentialFingerprint: CREDENTIAL_FINGERPRINT,
      botToken: 'bot-token',
      stateStore,
      dispatch,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    runner.start();
    await eventually(() => dispatch.mock.calls.length === 1);
    expect(calls[0]!.url).toContain('/deleteWebhook');
    expect(calls[0]!.body).toEqual({ drop_pending_updates: false });
    expect(calls[1]!.url).toContain('/getUpdates');
    expect(calls[1]!.body).toMatchObject({
      offset: 0,
      allowed_updates: ['message', 'callback_query'],
    });
    expect(dispatch.mock.calls[0]![0]).toMatchObject({
      connection_name: 'telegram',
      update_id: '41',
    });
    expect(stateStore.get('telegram', 'telegram')?.state).toEqual({ offset: 42 });
    expect(stateStore.get('telegram', 'telegram')?.credential_fingerprint)
      .toBe(CREDENTIAL_FINGERPRINT);
    await runner.stop();
  });

  it('Telegram never acknowledges an update past a failed durable cursor write', async () => {
    const durable = memoryState();
    let putCalls = 0;
    const stateStore: MessengerIngressStateStore = {
      get: durable.get,
      delete: durable.delete,
      put(row) {
        putCalls++;
        if (putCalls === 1) throw new Error('sqlite unavailable');
        durable.put(row);
      },
    };
    const pollBodies: Record<string, unknown>[] = [];
    let request = 0;
    const fetchImpl = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      request++;
      if (request === 1) return Response.json({ ok: true, result: true });
      pollBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      if (request <= 3) {
        return Response.json({
          ok: true,
          result: [{ update_id: 41, message: { text: 'retry me' } }],
        });
      }
      return abortedFetch(init?.signal);
    });
    const dispatch = vi.fn(async (_event: Parameters<MessengerWebhookDispatch>[0]) => undefined);
    const runner = createTelegramPollRunner({
      connectionName: 'telegram',
      credentialFingerprint: CREDENTIAL_FINGERPRINT,
      botToken: 'bot-token',
      stateStore,
      dispatch,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      random: () => 0,
    });

    runner.start();
    await new Promise<void>((resolve) => setTimeout(resolve, 600));
    await eventually(() => dispatch.mock.calls.length === 2);
    expect(pollBodies[0]).toMatchObject({ offset: 0 });
    expect(pollBodies[1]).toMatchObject({ offset: 0 });
    expect(durable.get('telegram', 'telegram')?.state).toEqual({ offset: 42 });
    await runner.stop();
  });

  it('Telegram stops on rejected credentials without leaking the bot token in status', async () => {
    const states: Array<{ state: string; detail?: string }> = [];
    const runner = createTelegramPollRunner({
      connectionName: 'telegram',
      credentialFingerprint: CREDENTIAL_FINGERPRINT,
      botToken: 'secret-bot-token',
      stateStore: memoryState(),
      dispatch: vi.fn(async () => undefined),
      fetchImpl: vi.fn(async () => Response.json(
        { ok: false, description: 'rejected secret-bot-token' },
        { status: 401 },
      )) as unknown as typeof fetch,
      onState: (state, detail) => states.push({ state, ...(detail ? { detail } : {}) }),
    });

    runner.start();
    await eventually(() => states.some(({ state }) => state === 'error'));
    expect(states.at(-1)).toEqual({ state: 'error', detail: 'Telegram deleteWebhook: rejected ***' });
    await runner.stop();
  });

  it('Slack opens Socket Mode and acknowledges only after shared dispatch succeeds', async () => {
    const socket = new FakeSocket();
    let socketCreated = false;
    let release!: () => void;
    const dispatched = new Promise<void>((resolve) => { release = resolve; });
    const dispatch = vi.fn((_event: Parameters<MessengerWebhookDispatch>[0]) => dispatched);
    const fetchImpl = vi.fn(async (_input: string | URL | Request, _init?: RequestInit) => Response.json({
      ok: true,
      url: 'wss://wss-primary.slack.com/link/?ticket=opaque',
    }));
    const runner = createSlackSocketRunner({
      connectionName: 'slack',
      credentialFingerprint: CREDENTIAL_FINGERPRINT,
      appToken: 'xapp-test',
      stateStore: memoryState(),
      dispatch,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      webSocketFactory: () => { socketCreated = true; return socket; },
    });

    runner.start();
    await eventually(() => socketCreated);
    socket.open();
    socket.message({
      envelope_id: 'env-1',
      type: 'events_api',
      payload: { event_id: 'Ev-1', type: 'event_callback', event: { type: 'message' } },
    });
    await eventually(() => dispatch.mock.calls.length === 1);
    expect(socket.sent).toEqual([]);
    release();
    await eventually(() => socket.sent.length === 1);
    expect(JSON.parse(socket.sent[0]!)).toEqual({ envelope_id: 'env-1' });
    expect(fetchImpl.mock.calls[0]![1]).toMatchObject({
      method: 'POST',
      headers: { Authorization: 'Bearer xapp-test' },
    });
    await runner.stop();
  });

  it('Slack refuses a Socket Mode ticket outside Slack-owned WSS hosts', async () => {
    const states: string[] = [];
    const socketFactory = vi.fn(() => new FakeSocket());
    const runner = createSlackSocketRunner({
      connectionName: 'slack',
      credentialFingerprint: CREDENTIAL_FINGERPRINT,
      appToken: 'xapp-test',
      stateStore: memoryState(),
      dispatch: vi.fn(async () => undefined),
      fetchImpl: vi.fn(async () => Response.json({
        ok: true,
        url: 'wss://attacker.example/link/?ticket=stolen',
      })) as unknown as typeof fetch,
      webSocketFactory: socketFactory,
      onState: (state) => states.push(state),
      random: () => 0,
    });

    runner.start();
    await eventually(() => states.includes('retrying'));
    expect(socketFactory).not.toHaveBeenCalled();
    await runner.stop();
  });

  it('Discord identifies, persists READY, dispatches messages, and defers interactions over HTTP', async () => {
    const socket = new FakeSocket();
    let socketCreated = false;
    const stateStore = memoryState();
    const dispatch = vi.fn(async (_event: Parameters<MessengerWebhookDispatch>[0]) => undefined);
    let releaseInteractionAck!: () => void;
    const interactionAck = new Promise<Response>((resolve) => {
      releaseInteractionAck = () => resolve(new Response(null, { status: 204 }));
    });
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/gateway/bot')) {
        return Response.json({ url: 'wss://gateway.discord.gg' });
      }
      if (url.includes('/interactions/I-1/tok/callback')) {
        return interactionAck;
      }
      throw new Error(`unexpected URL ${url}`);
    });
    const runner = createDiscordGatewayRunner({
      connectionName: 'discord',
      credentialFingerprint: CREDENTIAL_FINGERPRINT,
      botToken: 'discord-token',
      stateStore,
      dispatch,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      webSocketFactory: () => { socketCreated = true; return socket; },
      random: () => 1,
    });

    runner.start();
    await eventually(() => socketCreated);
    socket.open();
    socket.message({ op: 10, d: { heartbeat_interval: 60_000 } });
    await eventually(() => socket.sent.length === 1);
    expect(JSON.parse(socket.sent[0]!)).toMatchObject({
      op: 2,
      d: { token: 'discord-token', intents: 37377 },
    });
    socket.message({
      op: 0,
      t: 'READY',
      s: 10,
      d: { session_id: 'session-1', resume_gateway_url: 'wss://gateway-us-east1-b.discord.gg' },
    });
    expect(stateStore.get('discord', 'discord')?.state).toMatchObject({
      sequence: 10,
      session_id: 'session-1',
    });
    socket.message({
      op: 0,
      t: 'MESSAGE_CREATE',
      s: 11,
      d: { id: 'M-1', channel_id: 'C-1', content: 'hello', author: { id: 'U-1' } },
    });
    socket.message({
      op: 0,
      t: 'INTERACTION_CREATE',
      s: 12,
      d: { id: 'I-1', token: 'tok', type: 3, channel_id: 'C-1', data: {} },
    });
    await eventually(() => dispatch.mock.calls.length === 2);
    // A slow callback response must not hold the actual approval/message
    // dispatch or the sequence cursor behind it.
    expect(dispatch.mock.calls[0]![0]).toMatchObject({ interaction_id: 'M-1' });
    expect(dispatch.mock.calls[1]![0]).toMatchObject({ interaction_id: 'I-1' });
    expect(fetchImpl.mock.calls.some(([url]) => String(url).includes('/interactions/I-1/tok/callback'))).toBe(true);
    await eventually(() => stateStore.get('discord', 'discord')?.state.sequence === 12);
    expect(stateStore.get('discord', 'discord')?.state).toMatchObject({ sequence: 12 });
    releaseInteractionAck();
    await runner.stop();
    // A terminated socket leaves the session resumable, so its state is kept
    // for the next runner's RESUME (see the stop tests below).
    expect(socket.terminated).toBe(true);
    expect(socket.closes).toEqual([]);
    expect(stateStore.get('discord', 'discord')?.state).toEqual({
      sequence: 12, session_id: 'session-1', resume_gateway_url: 'wss://gateway-us-east1-b.discord.gg',
    });
  });

  it('Discord: a press settled before its acknowledgement has arrived is told what became of it all the same', async () => {
    const socket = new FakeSocket();
    let socketCreated = false;
    const stateStore = memoryState();
    // As Discord does it: a follow-up to a press it has no acknowledgement of yet finds nothing there.
    let acknowledged = false;
    let acknowledge: (() => void) | undefined;
    const followUps: Array<{ early: boolean; body: unknown }> = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/gateway/bot')) return Response.json({ url: 'wss://gateway.discord.gg' });
      if (url.endsWith('/interactions/I-1/tok/callback')) {
        await new Promise<void>((resolve) => { acknowledge = resolve; });
        acknowledged = true;
        return new Response(null, { status: 204 });
      }
      if (url === 'https://discord.com/api/v10/webhooks/900/tok') {
        followUps.push({ early: !acknowledged, body: JSON.parse(String(init?.body)) });
        return acknowledged ? Response.json({ id: 'R-1' }) : Response.json({ code: 10015, message: 'Unknown Webhook' }, { status: 404 });
      }
      throw new Error(`unexpected URL ${url}`);
    }) as typeof fetch;
    const warned = vi.fn();
    const { messengerDispatchers } = composeInboundAnswerDispatcher({
      block: { restoreAskDeliveries: async () => {}, submitAnswer: async () => 'closed', getAsk: async () => ({ status: 'handled', replaced: true }) } as unknown as NotificationBlock,
      messengerChannels: { discord: { name: 'discord', parseInboundMessage: () => null,
        parseInboundReply: () => ({ ask_id: 'ask-1', option: 'approve', via: 'discord' }) } as unknown as RemoteChannel },
      discordPressReply: composeDiscordPressReply({ fetchImpl }),
      log: (level, message) => { if (level === 'warn') warned(message); },
    });
    const runner = createDiscordGatewayRunner({
      connectionName: 'discord', credentialFingerprint: CREDENTIAL_FINGERPRINT, botToken: 'discord-token', stateStore,
      dispatch: messengerDispatchers.discord!, fetchImpl,
      webSocketFactory: () => { socketCreated = true; return socket; }, random: () => 1,
    });
    runner.start();
    await eventually(() => socketCreated);
    socket.open();
    socket.message({ op: 10, d: { heartbeat_interval: 60_000 } });
    socket.message({ op: 0, t: 'READY', s: 10, d: { session_id: 'session-1', resume_gateway_url: 'wss://gateway-us-east1-b.discord.gg' } });
    socket.message({ op: 0, t: 'INTERACTION_CREATE', s: 11, d: { id: 'I-1', application_id: '900', token: 'tok', type: 3, channel_id: 'C-1',
      user: { id: 'owner' }, data: { custom_id: 'ask-1|approve', component_type: 2 } } });
    await eventually(() => followUps.length === 1);
    expect(followUps[0]!.early).toBe(true);
    acknowledge!();
    await vi.waitFor(() => { expect(stateStore.get('discord', 'discord')?.state.sequence).toBe(11); }, { timeout: 4_000 });
    expect(followUps.slice(1)).toEqual([{ early: false, body: { content: closedUnansweredWords({ replaced: true }), flags: 64 } }]);
    expect(warned).not.toHaveBeenCalled();
    await runner.stop();
  });

  it('Discord drops guild traffic outside the bound channel and still advances the cursor', async () => {
    const socket = new FakeSocket();
    let socketCreated = false;
    const stateStore = memoryState();
    const dispatch = vi.fn(async (_event: Parameters<MessengerWebhookDispatch>[0]) => undefined);
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/gateway/bot')) return Response.json({ url: 'wss://gateway.discord.gg' });
      if (url.includes('/callback')) return new Response(null, { status: 204 });
      throw new Error(`unexpected URL ${url}`);
    });
    const runner = createDiscordGatewayRunner({
      connectionName: 'discord',
      credentialFingerprint: CREDENTIAL_FINGERPRINT,
      botToken: 'discord-token',
      boundChannelId: 'C-BOUND',
      stateStore,
      dispatch,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      webSocketFactory: () => { socketCreated = true; return socket; },
      random: () => 1,
    });

    runner.start();
    await eventually(() => socketCreated);
    socket.open();
    socket.message({ op: 10, d: { heartbeat_interval: 60_000 } });
    await eventually(() => socket.sent.length === 1);
    socket.message({
      op: 0,
      t: 'READY',
      s: 10,
      d: { session_id: 'session-1', resume_gateway_url: 'wss://gateway-us-east1-b.discord.gg' },
    });

    // The message the Gateway delivers ONLY because the bot can read the
    // channel — the exact payload that would reach the warehouse bus if the
    // filter were gone. `GUILD_MESSAGES` has no per-channel subscription, so
    // this is the arrival every unrelated channel in every joined guild makes.
    socket.message({
      op: 0,
      t: 'MESSAGE_CREATE',
      s: 11,
      d: { id: 'M-OTHER', channel_id: 'C-OTHER', content: 'unrelated', author: { id: 'U-9' } },
    });
    // An interaction is NOT filtered: it can only exist on a prompt Recued
    // posted, and the downstream press path re-gates on the bound conversation.
    socket.message({
      op: 0,
      t: 'INTERACTION_CREATE',
      s: 12,
      d: { id: 'I-1', token: 'tok', type: 3, channel_id: 'C-OTHER', data: {} },
    });
    socket.message({
      op: 0,
      t: 'MESSAGE_CREATE',
      s: 13,
      d: { id: 'M-BOUND', channel_id: 'C-BOUND', content: 'hello', author: { id: 'U-1' } },
    });

    await eventually(() => dispatch.mock.calls.length === 2);
    expect(dispatch.mock.calls[0]![0]).toMatchObject({ interaction_id: 'I-1' });
    expect(dispatch.mock.calls[1]![0]).toMatchObject({ interaction_id: 'M-BOUND' });
    // The filtered message was consumed, not skipped: leaving the sequence at
    // 10 would make every reconnect replay it forever.
    await eventually(() => stateStore.get('discord', 'discord')?.state.sequence === 13);
    // Every message has now drained through the queue, so the unbound one was
    // dropped outright rather than merely arriving later.
    expect(dispatch).toHaveBeenCalledTimes(2);
    await runner.stop();
  });

  it('Discord discards an invalid persisted resume URL and obtains a fresh Gateway URL', async () => {
    const socket = new FakeSocket();
    const stateStore = memoryState();
    stateStore.put({
      vendor: 'discord',
      connection_name: 'discord',
      mode: 'socket',
      credential_fingerprint: CREDENTIAL_FINGERPRINT,
      state: {
        sequence: 8,
        session_id: 'stale-session',
        resume_gateway_url: 'wss://attacker.example',
      },
    });
    const fetchImpl = vi.fn(async () => Response.json({ url: 'wss://gateway.discord.gg' }));
    let socketCreated = false;
    const runner = createDiscordGatewayRunner({
      connectionName: 'discord',
      credentialFingerprint: CREDENTIAL_FINGERPRINT,
      botToken: 'discord-token',
      stateStore,
      dispatch: vi.fn(async () => undefined),
      fetchImpl: fetchImpl as unknown as typeof fetch,
      webSocketFactory: () => { socketCreated = true; return socket; },
    });

    runner.start();
    await eventually(() => socketCreated);
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://discord.com/api/v10/gateway/bot',
      expect.objectContaining({ headers: { Authorization: 'Bot discord-token' } }),
    );
    await runner.stop();
  });

  it('Discord converts a synchronous READY state-write failure into a retry', async () => {
    const socket = new FakeSocket();
    const durable = memoryState();
    const stateStore: MessengerIngressStateStore = {
      get: durable.get,
      delete: durable.delete,
      put() { throw new Error('sqlite unavailable'); },
    };
    const states: string[] = [];
    let socketCreated = false;
    const runner = createDiscordGatewayRunner({
      connectionName: 'discord',
      credentialFingerprint: CREDENTIAL_FINGERPRINT,
      botToken: 'discord-token',
      stateStore,
      dispatch: vi.fn(async () => undefined),
      fetchImpl: vi.fn(async () => Response.json({
        url: 'wss://gateway.discord.gg',
      })) as unknown as typeof fetch,
      webSocketFactory: () => { socketCreated = true; return socket; },
      onState: (state) => states.push(state),
      random: () => 0,
    });

    runner.start();
    await eventually(() => socketCreated);
    socket.open();
    socket.message({ op: 10, d: { heartbeat_interval: 60_000 } });
    expect(() => socket.message({
      op: 0,
      t: 'READY',
      s: 1,
      d: {
        session_id: 'session-1',
        resume_gateway_url: 'wss://gateway.discord.gg',
      },
    })).not.toThrow();
    await eventually(() => states.includes('retrying'));
    expect(socket.readyState).toBe(3);
    await runner.stop();
  });

  it('Discord discards a non-resumable session before reconnecting with IDENTIFY', async () => {
    const firstSocket = new FakeSocket();
    const secondSocket = new FakeSocket();
    const sockets = [firstSocket, secondSocket];
    const socketUrls: string[] = [];
    const stateStore = memoryState();
    stateStore.put({
      vendor: 'discord',
      connection_name: 'discord',
      mode: 'socket',
      credential_fingerprint: CREDENTIAL_FINGERPRINT,
      state: {
        sequence: 8,
        session_id: 'expired-session',
        resume_gateway_url: 'wss://gateway-us-east1-b.discord.gg',
      },
    });
    const fetchImpl = vi.fn(async () => Response.json({ url: 'wss://gateway.discord.gg' }));
    const runner = createDiscordGatewayRunner({
      connectionName: 'discord',
      credentialFingerprint: CREDENTIAL_FINGERPRINT,
      botToken: 'discord-token',
      stateStore,
      dispatch: vi.fn(async () => undefined),
      fetchImpl: fetchImpl as unknown as typeof fetch,
      webSocketFactory: (url) => {
        socketUrls.push(url);
        const socket = sockets.shift();
        if (!socket) throw new Error('unexpected extra socket');
        return socket;
      },
      random: () => 0,
    });

    runner.start();
    await eventually(() => socketUrls.length === 1);
    expect(socketUrls[0]).toContain('gateway-us-east1-b.discord.gg');
    firstSocket.open();
    firstSocket.message({ op: 10, d: { heartbeat_interval: 60_000 } });
    await eventually(() => firstSocket.sent.length === 1);
    expect(JSON.parse(firstSocket.sent[0]!)).toMatchObject({ op: 6 });

    firstSocket.close(4009, 'session timed out');
    expect(stateStore.get('discord', 'discord')).toBeNull();
    await new Promise<void>((resolve) => setTimeout(resolve, 550));
    await eventually(() => socketUrls.length === 2);
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://discord.com/api/v10/gateway/bot',
      expect.objectContaining({ headers: { Authorization: 'Bot discord-token' } }),
    );
    expect(socketUrls[1]).toContain('gateway.discord.gg');
    secondSocket.open();
    secondSocket.message({ op: 10, d: { heartbeat_interval: 60_000 } });
    await eventually(() => secondSocket.sent.length === 1);
    expect(JSON.parse(secondSocket.sent[0]!)).toMatchObject({ op: 2 });
    await runner.stop();
  });

  it('Discord treats rejected bot credentials as terminal instead of retrying forever', async () => {
    const states: string[] = [];
    const fetchImpl = vi.fn(async () => Response.json(
      { message: '401: Unauthorized' },
      { status: 401 },
    ));
    const runner = createDiscordGatewayRunner({
      connectionName: 'discord',
      credentialFingerprint: CREDENTIAL_FINGERPRINT,
      botToken: 'bad-token',
      stateStore: memoryState(),
      dispatch: vi.fn(async () => undefined),
      fetchImpl: fetchImpl as unknown as typeof fetch,
      webSocketFactory: () => { throw new Error('socket must not be opened'); },
      onState: (state) => states.push(state),
    });

    runner.start();
    await eventually(() => states.includes('error'));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(states.at(-1)).toBe('error');
    await runner.stop();
  });
});

/** A drain step awaits each stop with 5 s, and a step that runs out makes an
 *  update refuse to swap. These hold the in-flight work open for good — a
 *  dispatch that never ends, a peer that never answers a closing frame — and
 *  require the stop to settle anyway, the work to receive the abort or the
 *  terminate, and nothing queued to be lost. */
describe('stopping a local messenger ingress runner within the grace', () => {
  const slackTicket = () => vi.fn(async (_input: string | URL | Request, _init?: RequestInit) =>
    Response.json({ ok: true, url: 'wss://wss-primary.slack.com/link/?ticket=opaque' }));
  const slackEvent = (n: number) => ({
    envelope_id: `env-${n}`,
    type: 'events_api',
    payload: { event_id: `Ev-${n}`, type: 'event_callback', event: { type: 'message' } },
  });

  it('Slack terminates a half-dead socket, waits no longer than the grace, and starts nothing queued', async () => {
    const socket = new FakeSocket();
    socket.unanswered = true;
    let socketCreated = false;
    const { dispatch, release } = heldDispatch();
    const runner = createSlackSocketRunner({
      connectionName: 'slack',
      credentialFingerprint: CREDENTIAL_FINGERPRINT,
      appToken: 'xapp-test',
      stateStore: memoryState(),
      dispatch,
      fetchImpl: slackTicket() as unknown as typeof fetch,
      webSocketFactory: () => { socketCreated = true; return socket; },
    });
    runner.start();
    await eventually(() => socketCreated);
    socket.open();
    socket.message(slackEvent(1));
    socket.message(slackEvent(2));
    await eventually(() => dispatch.mock.calls.length === 1);

    expect(await stopWithinGrace(runner)).toBe(true);
    // Dropped — never the polite close, whose closing frame this peer never answers.
    expect(socket.terminated).toBe(true);
    expect(socket.closes).toEqual([]);

    // The held dispatch ends after the stop. Neither envelope is acknowledged,
    // so Slack sends both again, and the one queued behind it never started.
    release();
    await settle();
    expect(socket.sent).toEqual([]);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it('Discord terminates, waits no longer than the grace, and keeps the session so the restart resumes and Discord replays', async () => {
    const stateStore = memoryState();
    const socket = new FakeSocket();
    socket.unanswered = true;
    let socketCreated = false;
    let ackSignal: AbortSignal | null | undefined;
    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/gateway/bot')) return Response.json({ url: 'wss://gateway.discord.gg' });
      if (url.includes('/interactions/I-1/tok/callback')) {
        ackSignal = init?.signal;
        return abortedFetch(init?.signal);
      }
      throw new Error(`unexpected URL ${url}`);
    });
    const { dispatch, release } = heldDispatch();
    const options = {
      connectionName: 'discord',
      credentialFingerprint: CREDENTIAL_FINGERPRINT,
      botToken: 'discord-token',
      stateStore,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      random: () => 1,
    };
    const runner = createDiscordGatewayRunner({
      ...options,
      dispatch,
      webSocketFactory: () => { socketCreated = true; return socket; },
    });
    runner.start();
    await eventually(() => socketCreated);
    socket.open();
    socket.message({ op: 10, d: { heartbeat_interval: 60_000 } });
    await eventually(() => socket.sent.length === 1);
    socket.message({
      op: 0,
      t: 'READY',
      s: 10,
      d: { session_id: 'session-1', resume_gateway_url: 'wss://gateway-us-east1-b.discord.gg' },
    });
    socket.message({
      op: 0,
      t: 'MESSAGE_CREATE',
      s: 11,
      d: { id: 'M-1', channel_id: 'C-1', content: 'held', author: { id: 'U-1' } },
    });
    socket.message({
      op: 0,
      t: 'INTERACTION_CREATE',
      s: 12,
      d: { id: 'I-1', token: 'tok', type: 3, channel_id: 'C-1', data: {} },
    });
    await eventually(() => dispatch.mock.calls.length === 1 && ackSignal !== undefined);

    expect(await stopWithinGrace(runner)).toBe(true);
    expect(socket.terminated).toBe(true);
    // Never 1000, which would end the session at Discord.
    expect(socket.closes).toEqual([]);
    // The interaction acknowledgement in flight received the stop.
    expect(ackSignal?.aborted).toBe(true);

    release();
    await settle();
    // The press queued behind the held message never started, and neither
    // was recorded: the cursor is still READY's, with the session kept.
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(stateStore.get('discord', 'discord')?.state).toEqual({
      sequence: 10, session_id: 'session-1', resume_gateway_url: 'wss://gateway-us-east1-b.discord.gg',
    });

    // The restart resumes that session from 10, so Discord replays 11 and 12.
    const next = new FakeSocket();
    const urls: string[] = [];
    const restarted = createDiscordGatewayRunner({
      ...options,
      dispatch: vi.fn(async (_event: Parameters<MessengerWebhookDispatch>[0]) => undefined),
      webSocketFactory: (url) => { urls.push(url); return next; },
    });
    restarted.start();
    await eventually(() => urls.length === 1);
    expect(urls[0]).toContain('gateway-us-east1-b.discord.gg');
    next.open();
    next.message({ op: 10, d: { heartbeat_interval: 60_000 } });
    await eventually(() => next.sent.length === 1);
    expect(JSON.parse(next.sent[0]!)).toMatchObject({
      op: 6, d: { token: 'discord-token', session_id: 'session-1', seq: 10 },
    });
    await restarted.stop();
  });

  it('Discord forgets the session only when the socket could not be terminated and was closed with 1000', async () => {
    const stateStore = memoryState();
    const socket = new FakeSocket();
    // A minimal socket with no `terminate`: the stop can only close it politely.
    (socket as { terminate?: unknown }).terminate = undefined;
    let socketCreated = false;
    const runner = createDiscordGatewayRunner({
      connectionName: 'discord',
      credentialFingerprint: CREDENTIAL_FINGERPRINT,
      botToken: 'discord-token',
      stateStore,
      dispatch: vi.fn(async () => undefined),
      fetchImpl: vi.fn(async () => Response.json({ url: 'wss://gateway.discord.gg' })) as unknown as typeof fetch,
      webSocketFactory: () => { socketCreated = true; return socket; },
      random: () => 1,
    });
    runner.start();
    await eventually(() => socketCreated);
    socket.open();
    socket.message({ op: 10, d: { heartbeat_interval: 60_000 } });
    await eventually(() => socket.sent.length === 1);
    socket.message({
      op: 0,
      t: 'READY',
      s: 10,
      d: { session_id: 'session-1', resume_gateway_url: 'wss://gateway-us-east1-b.discord.gg' },
    });
    expect(stateStore.get('discord', 'discord')).not.toBeNull();

    await runner.stop();
    expect(socket.closes).toEqual([1000]);
    expect(stateStore.get('discord', 'discord')).toBeNull();
  });

  it('Telegram waits no longer than the grace for a dispatch, and keeps the offset so both updates come again', async () => {
    const stateStore = memoryState();
    stateStore.put({
      vendor: 'telegram',
      connection_name: 'telegram',
      mode: 'poll',
      credential_fingerprint: CREDENTIAL_FINGERPRINT,
      state: { offset: 41 },
    });
    const polls: Array<{ offset: unknown; signal: AbortSignal | null | undefined }> = [];
    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith('/deleteWebhook')) return Response.json({ ok: true, result: true });
      polls.push({ offset: (JSON.parse(String(init?.body)) as { offset: unknown }).offset, signal: init?.signal });
      if (polls.length === 1) {
        return Response.json({
          ok: true,
          result: [{ update_id: 41, message: { text: 'held' } }, { update_id: 42, message: { text: 'next' } }],
        });
      }
      return abortedFetch(init?.signal);
    });
    const { dispatch, release } = heldDispatch();
    const options = {
      connectionName: 'telegram',
      credentialFingerprint: CREDENTIAL_FINGERPRINT,
      botToken: 'bot-token',
      stateStore,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    };
    const runner = createTelegramPollRunner({ ...options, dispatch });
    runner.start();
    await eventually(() => dispatch.mock.calls.length === 1);

    expect(await stopWithinGrace(runner)).toBe(true);
    release();
    await settle();
    // 42 never started, and 41 — whose dispatch ended after the stop — is not
    // counted as received: Telegram still holds both.
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(stateStore.get('telegram', 'telegram')?.state).toEqual({ offset: 41 });

    // The restart asks from 41 again; its long poll ends on the stop's abort.
    const restarted = createTelegramPollRunner({
      ...options,
      dispatch: vi.fn(async (_event: Parameters<MessengerWebhookDispatch>[0]) => undefined),
    });
    restarted.start();
    await eventually(() => polls.length === 2);
    expect(polls[1]!.offset).toBe(41);
    await restarted.stop();
    expect(polls[1]!.signal?.aborted).toBe(true);
  });
});
