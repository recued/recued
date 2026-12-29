/** A device that comes or goes is announced to the open pages.
 *
 *  ⛔ Settings → Devices went on saying "Online now" of a Browser Bridge that had been removed from Chrome, and "Offline"
 *  of one that had just been paired. The server knew both at once: `pair.list` was right the moment it was asked, and
 *  nobody asked, since only a pairing, a rename and a revoke were announced. Driven over real sockets against
 *  `startServer`, each device reading the list the page reads.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import WebSocket from 'ws';
import Database from 'better-sqlite3';
import { WS_VERSION_SUBPROTOCOL, encodeBearerSubprotocol } from '@recued/contracts';

import { startServer, type RunningServer } from '../server.js';
import { createManifestRegistry } from '../manifest-loader.js';
import { createRecipeStore } from '../recipe-store.js';
import { createClientTokenStore } from '../pairing/client-tokens.js';
import { createPairedInstancesStore } from '../paired-instances-store.js';
import { createEventBus } from '../events/bus.js';
import { SELF_HOST_OWNER_ID } from '../ws-server.js';

const FAST_ARGON2 = { t: 1, m: 8, p: 1 };

let server: RunningServer;
let db: Database.Database;
const bearers: Record<string, string> = {};
const open: WebSocket[] = [];

const connect = (name: string): Promise<WebSocket> =>
  new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws`, [
      WS_VERSION_SUBPROTOCOL,
      encodeBearerSubprotocol(bearers[name]!),
    ]);
    open.push(ws);
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });

let requestSeq = 0;
const rpc = <T>(ws: WebSocket, method: string, args: unknown): Promise<T> =>
  new Promise((resolve, reject) => {
    const request_id = `r${++requestSeq}`;
    const timer = setTimeout(() => reject(new Error(`${method} timed out`)), 3000);
    const onMessage = (raw: Buffer): void => {
      const msg = JSON.parse(raw.toString()) as { type?: string; request_id?: string; result?: T; error?: unknown };
      if (msg.type !== 'rpc_result' || msg.request_id !== request_id) return;
      ws.off('message', onMessage);
      clearTimeout(timer);
      if (msg.error !== undefined) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result as T);
    };
    ws.on('message', onMessage);
    ws.send(JSON.stringify({ type: 'rpc', request_id, method, args }));
  });

/** The page: what it is told, and what the list says when it asks. */
const openPage = async () => {
  const ws = await connect('laptop');
  const told: string[] = [];
  ws.on('message', (raw: Buffer) => {
    const msg = JSON.parse(raw.toString()) as { type?: string; event?: { kind: string; op: string } };
    if (msg.type === 'server_event' && msg.event?.kind === 'pair.list_changed') told.push(msg.event.op);
  });
  await rpc(ws, 'events.subscribe', { kinds: ['pair.list_changed'] });
  const online = async (): Promise<string[]> =>
    (await rpc<{ devices: Array<{ display_name: string; connected: boolean }> }>(ws, 'pair.list', {}))
      .devices.filter((d) => d.connected).map((d) => d.display_name).sort();
  return { ws, told, online };
};

/** Until the server holds this many connections; every event it sent before is then read off by one more round trip. */
const settled = async (page: { online(): Promise<string[]> }, connections: number): Promise<string[]> => {
  for (let i = 0; i < 200 && server.wsServer.clientCount() !== connections; i += 1) await new Promise((r) => setTimeout(r, 10));
  expect(server.wsServer.clientCount()).toBe(connections);
  return page.online();
};

beforeEach(async () => {
  db = new Database(':memory:');
  const clientTokens = createClientTokenStore(db, { argon2_params: FAST_ARGON2 });
  const paired = createPairedInstancesStore(db);
  for (const [name, kind] of [['laptop', 'webclient'], ['bridge', 'bridge'], ['phone', 'webclient']] as const) {
    const issued = await clientTokens.issue({
      client_kind: kind, client_label: name, metadata: { issued_via: '/auth/pair', instance_id: `inst-${name}` },
    });
    bearers[name] = `${issued.token_id}.${issued.bearer}`;
    paired.addOrRefresh({ instance_id: `inst-${name}`, user_id: SELF_HOST_OWNER_ID, display_name: name, kind });
  }
  server = await startServer(0, {
    executeDeps: {
      recipeStore: createRecipeStore('/nonexistent'),
      executorConfig: { manifests: createManifestRegistry('/nonexistent') },
      baseVault: {},
    },
    clientTokens,
    pairedInstances: paired,
    eventsDeps: { bus: createEventBus() },
  });
  server.wsServer.maxInstances = 0;
});

afterEach(async () => {
  for (const ws of open.splice(0)) {
    try { ws.close(); } catch { /* closed */ }
  }
  await server.close();
  db.close();
});

describe('a device that comes or goes is announced to the open pages', () => {
  it('a Bridge that connects and one that is gone, each when the list already says so', async () => {
    const page = await openPage();
    const bridge = await connect('bridge');
    expect(await settled(page, 2)).toEqual(['bridge', 'laptop']);
    expect(page.told).toEqual(['presence']);

    // Removed from Chrome: no goodbye, the socket is just gone.
    bridge.terminate();
    expect(await settled(page, 1)).toEqual(['laptop']);
    expect(page.told).toEqual(['presence', 'presence']);
  });

  it('a second tab of the same browser is no news, and neither is closing one of two', async () => {
    const page = await openPage();
    const first = await connect('phone');
    await settled(page, 2);
    const second = await connect('phone');
    await settled(page, 3);
    first.close();
    expect(await settled(page, 2)).toEqual(['laptop', 'phone']);
    expect(page.told).toEqual(['presence']);

    second.close();
    expect(await settled(page, 1)).toEqual(['laptop']);
    expect(page.told).toEqual(['presence', 'presence']);
  });

  it('a connection that breaks reports an error and a close, and is announced once', async () => {
    const page = await openPage();
    const bridge = await connect('bridge');
    await settled(page, 2);
    bridge.removeAllListeners('error');
    bridge.on('error', () => { /* the server closes it for the broken frame */ });
    const closed = new Promise((resolve) => bridge.on('close', resolve));
    (bridge as unknown as { _socket: { write(data: Buffer): void } })._socket.write(Buffer.from([0xff, 0xff, 0xff, 0xff]));
    await closed;
    expect(await settled(page, 1)).toEqual(['laptop']);
    expect(page.told).toEqual(['presence', 'presence']);
  });

  it('a revoked device is announced as revoked, not as gone too', async () => {
    const page = await openPage();
    const bridge = await connect('bridge');
    await settled(page, 2);
    const closed = new Promise((resolve) => bridge.on('close', resolve));
    await rpc(page.ws, 'pair.revoke', { instance_id: 'inst-bridge' });
    await closed;
    expect(await settled(page, 1)).toEqual(['laptop']);
    expect(page.told).toEqual(['presence', 'revoked']);
  });
});
