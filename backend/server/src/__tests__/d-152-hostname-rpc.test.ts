/** D-152 — collection.hostname.* rpc surface. */

import { randomUUID } from 'node:crypto';
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import type { Socket } from 'node:net';
import { Duplex } from 'node:stream';

import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';

import { createServerHandlerSet, type ServerConfig } from '../index.js';
import { createHostnameSniBindingLookup } from '../hostname/sni-dispatch.js';
import {
  createPublicAddressService,
  createSqlitePublicAddressStore,
} from '../public-address.js';
import {
  handleHostnameAdd,
  handleHostnameAddressUses,
  handleHostnameSetAddressUse,
  handleHostnameGet,
  handleHostnameList,
  handleHostnameRemove,
  handleHostnameSetProgram,
  handleHostnameUpdate,
  handleHostnameVerifyOwnership,
  type HostnameRpcDeps,
} from '../hostname-handler.js';
import { createHostnameRegistryStore } from '../storage/hostname-registry.js';
import { createClientTokenStore } from '../pairing/client-tokens.js';

const NOW = 1_700_000_000_000;
const CALLER = { instance_id: 'client-1' };

class MemorySocket extends Duplex {
  peer: MemorySocket | undefined;
  remoteAddress = '127.0.0.1';
  remotePort = 12345;
  localAddress = '127.0.0.1';
  localPort = 80;

  _read(): void {
    // Peer writes push directly into this readable side.
  }

  _write(
    chunk: Buffer | string,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    if (this.peer && !this.peer.destroyed) {
      this.peer.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    callback();
  }

  _final(callback: (error?: Error | null) => void): void {
    if (this.peer && !this.peer.destroyed) {
      this.peer.push(null);
    }
    callback();
  }

  setTimeout(): this {
    return this;
  }

  setNoDelay(): this {
    return this;
  }

  setKeepAlive(): this {
    return this;
  }
}

const createSocketPair = (): { client: MemorySocket; server: MemorySocket } => {
  const client = new MemorySocket();
  const server = new MemorySocket();
  client.peer = server;
  server.peer = client;
  return { client, server };
};

const connectWs = (httpServer: HttpServer, token: string): Promise<WebSocket> =>
  new Promise((resolve, reject) => {
    const ws = new WebSocket(
      `ws://127.0.0.1/ws?token=${encodeURIComponent(token)}`,
      {
        createConnection: () => {
          const pair = createSocketPair();
          process.nextTick(() => {
            httpServer.emit('connection', pair.server as unknown as Socket);
          });
          return pair.client as unknown as Socket;
        },
      },
    );
    let settled = false;
    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err instanceof Error ? err : new Error(String(err)));
    };
    ws.once('open', () => {
      if (settled) return;
      settled = true;
      resolve(ws);
    });
    ws.once('error', fail);
    ws.once('unexpected-response', (_req, res) => {
      fail(new Error(`unexpected response ${res.statusCode}`));
    });
  });

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const waitForClose = (ws: WebSocket): Promise<void> =>
  new Promise((resolve) => {
    if (ws.readyState === WebSocket.CLOSED) {
      resolve();
      return;
    }
    ws.once('close', () => resolve());
  });

const closeWs = async (ws: WebSocket): Promise<void> => {
  if (ws.readyState === WebSocket.CLOSED) return;
  const closed = waitForClose(ws);
  if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
    ws.close();
  }
  await Promise.race([
    closed,
    wait(250).then(() => {
      if (ws.readyState !== WebSocket.CLOSED) {
        ws.terminate();
      }
    }),
  ]);
};

interface RpcReply {
  ok: boolean;
  result?: unknown;
  error?: { code: string; message: string };
}

const waitForMessage = (
  ws: WebSocket,
  predicate: (msg: Record<string, unknown>) => boolean,
): Promise<Record<string, unknown>> =>
  new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      ws.off('message', onMessage);
      reject(new Error('waitForMessage timeout'));
    }, 3_000);
    const onMessage = (data: WebSocket.RawData) => {
      const msg = JSON.parse(data.toString()) as Record<string, unknown>;
      if (!predicate(msg)) return;
      clearTimeout(timeout);
      ws.off('message', onMessage);
      resolve(msg);
    };
    ws.on('message', onMessage);
  });

const callRpc = async (
  ws: WebSocket,
  method: string,
  args: unknown = {},
): Promise<RpcReply> => {
  const requestId = `req-${randomUUID()}`;
  const reply = waitForMessage(
    ws,
    (msg) => msg.type === 'rpc_result' && msg.request_id === requestId,
  );
  ws.send(JSON.stringify({
    type: 'rpc',
    request_id: requestId,
    method,
    args,
  }));
  const msg = await reply;
  const error = msg.error as RpcReply['error'] | undefined;
  return {
    ok: error === undefined,
    ...(msg.result !== undefined ? { result: msg.result } : {}),
    ...(error !== undefined ? { error } : {}),
  };
};

interface RpcHarness {
  connect(): Promise<WebSocket>;
  close(): Promise<void>;
}

const createRpcHarness = (config: ServerConfig): RpcHarness => {
  // The caller is a paired device: its identity comes from the token it
  // connects with, as for a real one.
  const tokenDb = new Database(':memory:');
  openDbs.push(tokenDb);
  const clientTokens = createClientTokenStore(tokenDb, { argon2_params: { t: 1, m: 8, p: 1 } });
  const handlerSet = createServerHandlerSet({ ...config, clientTokens });
  const httpServer = createHttpServer();
  const wsUpgrade = handlerSet.upgradeHandlers.ws;
  if (!wsUpgrade) {
    handlerSet.close();
    throw new Error('ws upgrade handler not composed');
  }
  httpServer.on('upgrade', wsUpgrade);
  handlerSet.wsHandle.maxInstances = 0;

  const openSockets = new Set<WebSocket>();

  return {
    async connect() {
      const issued = await clientTokens.issue({
        client_kind: 'webclient',
        client_label: 'D-152 test client',
        metadata: { instance_id: CALLER.instance_id },
      });
      const ws = await connectWs(httpServer, `${issued.token_id}.${issued.bearer}`);
      openSockets.add(ws);
      ws.once('close', () => openSockets.delete(ws));
      return ws;
    },
    async close() {
      for (const ws of [...openSockets]) {
        await closeWs(ws);
      }
      openSockets.clear();
      handlerSet.close();
      httpServer.removeAllListeners();
    },
  };
};

const openDbs: Database.Database[] = [];
const openHarnesses: RpcHarness[] = [];

afterEach(async () => {
  for (const harness of openHarnesses.splice(0)) {
    await harness.close();
  }
  for (const db of openDbs.splice(0).reverse()) {
    db.close();
  }
});

const makeDeps = (overrides: Partial<HostnameRpcDeps> = {}): HostnameRpcDeps => {
  const db = new Database(':memory:');
  openDbs.push(db);
  let nextId = 0;
  return {
    store: createHostnameRegistryStore(db, {
      now: () => NOW + nextId,
      newId: () => `host-${++nextId}`,
    }),
    serverIdentityId: 'server-1',
    ...overrides,
  };
};

describe('D-152 collection.hostname.* handlers', () => {
  it('performs CRUD over safe projections and drives ownership proof into SNI binding', async () => {
    const deps = makeDeps();

    const added = await handleHostnameAdd(
      deps,
      {
        hostname: 'App.Example',
        cert_source: 'byo_uploaded',
        cert_blob_id: 'blob-secret',
        cert_fingerprint: 'fp-app',
        verification_method: 'cert_proof',
        verification_token_hash: 'sha256:not-returned',
        listener_ports: [443, 8448],
      },
      CALLER,
    );
    expect(added.hostname).toMatchObject({
      hostname: 'app.example',
      cert_source: 'byo_uploaded',
      cert_fingerprint: 'fp-app',
      ownership_status: 'pending',
      enabled: false,
      listener_ports: [443, 8448],
    });
    expect(added.hostname).not.toHaveProperty('cert_blob_id');
    expect(added.hostname).not.toHaveProperty('verification_token_hash');
    expect(added.hostname).not.toHaveProperty('private_key_pem');

    await handleHostnameUpdate(
      deps,
      { hostname: 'app.example', enabled: true },
      CALLER,
    );
    expect(createHostnameSniBindingLookup(deps.store)('app.example')).toBeNull();

    const proof = await handleHostnameVerifyOwnership(
      deps,
      {
        hostname: 'app.example',
        method: 'cert_proof',
        cert_matches_hostname: true,
      },
      CALLER,
    );
    expect(proof).toMatchObject({
      ok: true,
      hostname: 'app.example',
      status: 'verified',
    });
    expect(createHostnameSniBindingLookup(deps.store)('APP.EXAMPLE')).toEqual({
      hostname: 'app.example',
      cert_source: 'byo_uploaded',
      tls_topology: 'server_terminated',
    });

    await handleHostnameAdd(
      deps,
      { hostname: 'proxy.example', cert_source: 'byo_external' },
      CALLER,
    );
    expect(await handleHostnameList(deps, undefined, CALLER)).toMatchObject({
      hostnames: [
        { hostname: 'app.example' },
        { hostname: 'proxy.example' },
      ],
    });
    expect(await handleHostnameGet(deps, { hostname: 'app.example' }, CALLER))
      .toMatchObject({ hostname: { hostname: 'app.example' } });

    expect(await handleHostnameRemove(deps, { hostname: 'proxy.example' }, CALLER))
      .toEqual({ removed: true });
    expect(await handleHostnameRemove(deps, { hostname: 'proxy.example' }, CALLER))
      .toEqual({ removed: false });
  });

  it('resets BYO ownership when proof configuration changes through update', async () => {
    const deps = makeDeps();
    await handleHostnameAdd(
      deps,
      {
        hostname: 'ready.example',
        cert_source: 'byo_uploaded',
        ownership_status: 'verified',
        verification_method: 'cert_proof',
        enabled: true,
      },
      CALLER,
    );
    expect(createHostnameSniBindingLookup(deps.store)('ready.example')).toMatchObject({
      hostname: 'ready.example',
    });

    const updated = await handleHostnameUpdate(
      deps,
      {
        hostname: 'ready.example',
        verification_method: 'dns_txt',
        verification_token_hash: 'sha256:new-proof',
      },
      CALLER,
    );

    expect(updated.hostname).toMatchObject({
      hostname: 'ready.example',
      ownership_status: 'pending',
      verification_method: 'dns_txt',
      enabled: true,
    });
    expect(createHostnameSniBindingLookup(deps.store)('ready.example')).toBeNull();
  });

  /** ⛔ A row that ALREADY EXISTS was registered by the `pro-cert-enrollment`
   *  background service, which orders its certificate on its own cadence and
   *  retries on its own backoff. Issuing here as well means two racing attempts
   *  for one hostname — and CAs rate-limit FAILED validations (LE: 5 per
   *  account per hostname per hour), so a racing pair can exhaust the limit and
   *  block both. Observed live in a single run. */
  it('DEFERS issuance when the row already exists — the enrollment service owns it', async () => {
    const issueInitialDomain = vi.fn(async () => ({
      ok: true as const,
      new_fingerprint: 'should-not-be-used',
      cert_expires_at: NOW + 1,
    }));
    const deps = makeDeps({ initialAcmeIssuer: () => ({ issueInitialDomain }) });

    // Stand in for the background service having registered it already.
    deps.store.upsert({
      server_identity_id: 'srv-1',
      hostname: 'alice.recued.net',
      cert_source: 'recued_acme',
      ownership_status: 'verified',
      ddns_managed: true,
      enabled: true,
    });

    const added = await handleHostnameAdd(
      deps,
      { hostname: 'Alice.Recued.Net', cert_source: 'recued_acme', enabled: true },
      CALLER,
    );

    expect(issueInitialDomain).not.toHaveBeenCalled();
    // Returning the row is the honest answer, not a silent no-op: no
    // `cert_fingerprint` IS the pending state the UI renders.
    expect(added.hostname).toMatchObject({ hostname: 'alice.recued.net' });
    expect(added.hostname.cert_fingerprint).toBeUndefined();
  });

  it('issues the first cert for a verified recued_acme hostname and mirrors cert metadata', async () => {
    const issueInitialDomain = vi.fn(async () => ({
      ok: true as const,
      new_fingerprint: 'fresh-fp',
      cert_expires_at: NOW + 90 * 24 * 60 * 60 * 1000,
    }));
    const deps = makeDeps({
      initialAcmeIssuer: () => ({ issueInitialDomain }),
    });

    const added = await handleHostnameAdd(
      deps,
      {
        hostname: 'Alice.Recued.Net',
        cert_source: 'recued_acme',
        enabled: true,
      },
      CALLER,
    );

    expect(issueInitialDomain).toHaveBeenCalledTimes(1);
    expect(issueInitialDomain).toHaveBeenCalledWith({
      domain: 'alice.recued.net',
    });
    expect(added.hostname).toMatchObject({
      hostname: 'alice.recued.net',
      cert_source: 'recued_acme',
      ownership_status: 'verified',
      cert_fingerprint: 'fresh-fp',
      cert_expires_at: NOW + 90 * 24 * 60 * 60 * 1000,
    });
    expect(deps.store.get('alice.recued.net')).toMatchObject({
      cert_fingerprint: 'fresh-fp',
      cert_expires_at: NOW + 90 * 24 * 60 * 60 * 1000,
    });
  });
});

describe('D-152 collection.hostname.* WS wiring', () => {
  it('reaches the hostname store through createServerHandlerSet and ws-server dispatch', async () => {
    const deps = makeDeps();
    const harness = createRpcHarness({
      hostnameDeps: deps,
    });
    openHarnesses.push(harness);
    const ws = await harness.connect();

    expect(await callRpc(ws, 'collection.hostname.add', {
      hostname: 'token.example',
      cert_source: 'byo_external',
      verification_method: 'http_token',
      verification_token_hash: 'sha256:expected',
      enabled: true,
    })).toMatchObject({
      ok: true,
      result: {
        hostname: {
          hostname: 'token.example',
          ownership_status: 'pending',
          tls_topology: 'upstream_terminated',
        },
      },
    });

    expect(await callRpc(ws, 'collection.hostname.verifyOwnership', {
      hostname: 'token.example',
      method: 'http_token',
      observed_token_hash: 'sha256:expected',
    })).toMatchObject({
      ok: true,
      result: {
        ok: true,
        hostname: 'token.example',
        status: 'verified',
      },
    });
    expect(deps.store.get('token.example')).toMatchObject({
      ownership_status: 'verified',
      verification_token_hash: 'sha256:expected',
    });
  });

  it('reads and sets the addresses handed out, over ws, and refuses what cannot be picked', async () => {
    const db = new Database(':memory:');
    openDbs.push(db);
    const store = createHostnameRegistryStore(db, { now: () => NOW });
    store.upsert({
      server_identity_id: 'server-1',
      hostname: 'alice.recued.net',
      cert_source: 'recued_acme',
      cert_fingerprint: 'sha256:ab',
      ownership_status: 'verified',
      listener_ports: [443],
      ddns_managed: true,
      enabled: true,
    });
    const deps: HostnameRpcDeps = {
      store,
      serverIdentityId: 'server-1',
      publicAddress: createPublicAddressService({
        configured: () => undefined,
        hostnames: store,
        store: createSqlitePublicAddressStore(db),
        now: () => NOW,
      }),
      countRegisteredWebhooks: () => 2,
    };
    const harness = createRpcHarness({ hostnameDeps: deps });
    openHarnesses.push(harness);
    const ws = await harness.connect();

    expect(await callRpc(ws, 'collection.hostname.addressUses', {})).toMatchObject({
      ok: true,
      result: {
        uses: [
          { use: 'webhooks', source: 'automatic', base_url: 'https://alice.recued.net' },
          { use: 'reception', source: 'automatic', base_url: 'https://alice.recued.net' },
          { use: 'customer_access', source: 'automatic', base_url: 'https://alice.recued.net' },
        ],
        choices: [{ hostname: 'alice.recued.net', base_url: 'https://alice.recued.net' }],
        registered_webhooks: 2,
      },
    });
    expect(await callRpc(ws, 'collection.hostname.setAddressUse', {
      use: 'reception',
      hostname: 'alice.recued.net',
    })).toMatchObject({
      ok: true,
      result: {
        uses: [
          { use: 'webhooks', source: 'automatic' },
          { use: 'reception', source: 'owner', hostname: 'alice.recued.net' },
          { use: 'customer_access', source: 'automatic' },
        ],
      },
    });
    expect(await callRpc(ws, 'collection.hostname.setAddressUse', {
      use: 'reception',
      hostname: 'other.example.com',
    })).toMatchObject({ ok: false, error: { code: 'bad_request' } });
    expect(await callRpc(ws, 'collection.hostname.setAddressUse', {
      use: 'email',
      hostname: null,
    })).toMatchObject({ ok: false, error: { code: 'bad_request' } });
    expect(await callRpc(ws, 'collection.hostname.setAddressUse', {
      use: 'reception',
      hostname: 7,
    })).toMatchObject({ ok: false, error: { code: 'bad_request' } });
  });

  it('address uses need a paired caller and a wired resolver', async () => {
    const deps = makeDeps();
    await expect(handleHostnameAddressUses(deps, undefined, CALLER))
      .rejects.toMatchObject({ code: 'not_configured' });
    await expect(handleHostnameSetAddressUse(deps, { use: 'webhooks', hostname: null }, CALLER))
      .rejects.toMatchObject({ code: 'not_configured' });
    await expect(handleHostnameAddressUses(deps, undefined, { instance_id: null }))
      .rejects.toMatchObject({ code: 'permission_denied' });
  });

  describe('collection.hostname.setProgram', () => {
    const OPEN = { port: 443, listening: true } as const;
    const withName = (publicPort?: HostnameRpcDeps['publicPort']): HostnameRpcDeps => {
      const deps = makeDeps(publicPort ? { publicPort } : {});
      deps.store.upsert({ server_identity_id: 'server-1', hostname: 'shop.example', cert_source: 'byo_uploaded' });
      return deps;
    };

    it('changes what a name opens, and answers with the public port as it is after that', async () => {
      const opened: Array<number | undefined> = [];
      const deps = withName({
        settle: async () => {
          opened.push(deps.store.get('shop.example')?.program_port);
          return OPEN;
        },
        ownPorts: () => [7717, 443],
      });
      const harness = createRpcHarness({ hostnameDeps: deps });
      openHarnesses.push(harness);
      const ws = await harness.connect();
      expect(await callRpc(ws, 'collection.hostname.setProgram', { hostname: 'Shop.Example', port: 8791 })).toMatchObject({
        ok: true, result: { hostname: { hostname: 'shop.example', program_port: 8791 }, public_port: OPEN },
      });
      const back = await callRpc(ws, 'collection.hostname.setProgram', { hostname: 'shop.example', port: null });
      expect(back).toMatchObject({ ok: true, result: { public_port: OPEN } });
      expect((back.result as { hostname: object }).hostname).not.toHaveProperty('program_port');
      // The port was settled after the name was written, each time.
      expect(opened).toEqual([8791, undefined]);
    });

    it('refuses what is no port, a port of Recued itself, and a name it does not have, and changes nothing', async () => {
      const settle = vi.fn(async () => OPEN);
      const deps = withName({ settle, ownPorts: () => [7717, 443] });
      const set = (hostname: string, port: unknown) =>
        handleHostnameSetProgram(deps, { hostname, port: port as number }, CALLER);
      for (const port of [0, 65_536, 80.5, '8791', undefined, true]) {
        await expect(set('shop.example', port)).rejects.toMatchObject({ code: 'bad_request' });
      }
      await expect(set('shop.example', 7717)).rejects.toMatchObject({ code: 'port_is_recueds' });
      await expect(set('other.example', 8791)).rejects.toMatchObject({ code: 'not_found' });
      await expect(set('not a name', 8791)).rejects.toMatchObject({ code: 'invalid_hostname' });
      expect(deps.store.get('shop.example')).not.toHaveProperty('program_port');
      expect(settle).not.toHaveBeenCalled();
    });

    it('needs a paired client, and a server that has a public port to open', async () => {
      const args = { hostname: 'shop.example', port: 8791 };
      await expect(handleHostnameSetProgram(withName(), args, CALLER)).rejects.toMatchObject({ code: 'not_configured' });
      const deps = withName({ settle: async () => OPEN, ownPorts: () => [] });
      await expect(handleHostnameSetProgram(deps, args, { instance_id: null }))
        .rejects.toMatchObject({ code: 'permission_denied' });
      expect(deps.store.get('shop.example')).not.toHaveProperty('program_port');
    });
  });

  it('returns not_configured when the hostname deps are not wired', async () => {
    const harness = createRpcHarness({});
    openHarnesses.push(harness);
    const ws = await harness.connect();

    expect(await callRpc(ws, 'collection.hostname.list', {})).toMatchObject({
      ok: false,
      error: { code: 'not_configured' },
    });
  });
});
