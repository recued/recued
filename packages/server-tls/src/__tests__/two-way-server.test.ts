/** D-425 § 3 — the public port speaks https for every name whose certificate
 *  the server holds, and plain http to a proxy in front of it.
 *
 *  ⛔ Every listener here is built the way production builds it: with an EMPTY
 *  certificate holder and a certificate per name. The tests from before filled
 *  the holder by hand, which production never does, so they passed while no
 *  server ever answered over https. */

import { afterEach, describe, expect, it } from 'vitest';
import { once } from 'node:events';
import { createServer as createHttpServer, request as httpRequest, type IncomingMessage, type RequestListener } from 'node:http';
import { createServer as createHttpsServer, request as httpsRequest } from 'node:https';
import { connect as netConnect, type AddressInfo, type Server, type Socket } from 'node:net';
import { connect as tlsConnect, createSecureContext, type TLSSocket } from 'node:tls';
import type { PathResolution, PathRole, TLSDomainCertChain } from '@recued/contracts';
import { PATH_ROLES } from '@recued/contracts';
import { createCertChainHolder } from '../cert-chain.js';
import { createPathListenerSet, type PathListenerSet, type PathListenerSetOptions } from '../path-listener-set.js';
import { createTwoWayServer } from '../two-way-server.js';
import { selfSigned } from './helpers/self-signed.js';

const SHOP = 'shop.example.test';
const OTHER = 'other.example.test';
const shop = selfSigned(SHOP);

const chainFor = (domain: string, own: { cert_pem: string; private_key_pem: string }): TLSDomainCertChain => ({
  domain, cert_pem: own.cert_pem, private_key_pem: own.private_key_pem, source: 'byo_upload',
} as TLSDomainCertChain);

const paths = (publicRoles: readonly PathRole[]): Record<PathRole, PathResolution> =>
  Object.fromEntries(PATH_ROLES.map((role) => [role, { lan: false, public: publicRoles.includes(role) }])) as
    Record<PathRole, PathResolution>;

interface Answer { status: number; body: string; policies: string[] }

const visit = (port: number, options: {
  name?: string; path?: string; plain?: boolean; ca?: string; body?: Buffer;
} = {}): Promise<Answer> => new Promise((resolve, reject) => {
  const { name = SHOP, path = '/health', plain = false, ca = shop.cert_pem, body } = options;
  const req = (plain ? httpRequest : httpsRequest)({
    host: '127.0.0.1', port, path, method: body ? 'POST' : 'GET', agent: false,
    headers: { host: name, ...(body ? { 'content-length': body.length } : {}) },
    ...(plain ? {} : { servername: name, ca }),
  }, (res) => {
    let text = '';
    res.setEncoding('utf8');
    res.on('data', (part: string) => { text += part; });
    res.on('end', () => resolve({
      status: res.statusCode!, body: text, policies: res.headersDistinct['content-security-policy'] ?? [],
    }));
  });
  req.on('error', reject);
  req.end(body);
});

/** What the server saw: whether it was https, how much came, and from where. */
const tell: RequestListener = (req, res) => {
  let bytes = 0;
  req.on('data', (part: Buffer) => { bytes += part.length; });
  req.on('end', () => {
    const { encrypted } = req.socket as TLSSocket;
    res.end(JSON.stringify({ https: encrypted === true, bytes, from: req.socket.remoteAddress }));
  });
};

/** Until the connection is gone, whether it was ended or cut off. */
const closed = (visitor: Socket): Promise<void> => new Promise((done) => {
  visitor.on('error', () => { /* cut off */ });
  visitor.once('close', () => done());
  visitor.resume();
});

let set: PathListenerSet | null = null;
const open: Array<{ destroy(): void }> = [];
const servers: Server[] = [];
afterEach(async () => {
  for (const one of open.splice(0)) one.destroy();
  for (const one of servers.splice(0)) await new Promise<void>((done) => { one.close(() => done()); });
  await set?.stop();
  set = null;
});

/** As the server composes it. */
const start = async (options: Partial<PathListenerSetOptions> = {}): Promise<number> => {
  set = createPathListenerSet({
    resolution: paths(['health', 'ws']),
    handlers: Object.fromEntries(PATH_ROLES.map((role) => [role, tell])),
    cert_chain: createCertChainHolder(null),
    tls_domain_lookup: (name) => (name === SHOP ? chainFor(SHOP, shop) : null),
    lan_port: 0,
    public_port: 0,
    public_bind_address: '127.0.0.1',
    ...options,
  });
  const door = (await set.start()).find((status) => status.listener === 'public')!;
  expect(door).toMatchObject({ listening: true, tls: true });
  return door.port;
};

describe('the public port, as the server composes it', () => {
  it('answers https for a name whose certificate the server holds', async () => {
    const port = await start();
    expect(await visit(port)).toEqual({
      status: 200, body: JSON.stringify({ https: true, bytes: 0, from: '127.0.0.1' }), policies: [],
    });
  });

  it('answers plain http on the same port, as a proxy in front of it sends', async () => {
    const port = await start();
    expect(await visit(port, { plain: true })).toEqual({
      status: 200, body: JSON.stringify({ https: false, bytes: 0, from: '127.0.0.1' }), policies: [],
    });
  });

  it('puts the visitor’s scheme beside self in a Reception program’s policy on the same port', async () => {
    const program = createHttpServer((_req, res) => {
      res.writeHead(200, { 'content-security-policy': "script-src 'self'" }).end();
    });
    servers.push(program);
    program.listen(0, '127.0.0.1');
    await once(program, 'listening');
    const local = (program.address() as AddressInfo).port;
    const port = await start({
      resolution: paths(['reception']),
      reception_programs: { portFor: (word) => word === 'shop' ? local : null, isPaused: () => false },
    });
    const path = '/reception/shop/';
    expect((await visit(port, { path })).policies).toContain(`script-src 'self' https://${SHOP}`);
    expect((await visit(port, { path, plain: true })).policies).toContain(`script-src 'self' http://${SHOP}`);
  });

  it('takes what a visitor sends in full, either way', async () => {
    const port = await start();
    const body = Buffer.alloc(3_000_000, 'x');
    for (const plain of [false, true]) {
      expect(JSON.parse((await visit(port, { plain, body })).body)).toMatchObject({ https: !plain, bytes: body.length });
    }
  });

  it('uses a certificate from the moment it is stored, on the port that is already open', async () => {
    const stored = new Map<string, TLSDomainCertChain>();
    const port = await start({ tls_domain_lookup: (name) => stored.get(name) ?? null });
    await expect(visit(port)).rejects.toThrow();
    stored.set(SHOP, chainFor(SHOP, shop));
    expect((await visit(port)).status).toBe(200);
    // Renewed: the new one is served from then on.
    const renewed = selfSigned(SHOP);
    stored.set(SHOP, chainFor(SHOP, renewed));
    expect((await visit(port, { ca: renewed.cert_pem })).status).toBe(200);
    await expect(visit(port)).rejects.toThrow();
  });

  it('closes a caller that asks for a name without a certificate, or for none', async () => {
    const port = await start();
    await expect(visit(port, { name: OTHER })).rejects.toThrow();
    const nameless = tlsConnect({ host: '127.0.0.1', port, rejectUnauthorized: false });
    open.push(nameless);
    const [error] = await once(nameless, 'error') as [Error];
    expect(error).toBeInstanceOf(Error);
  });

  it('closes a caller whose name is not switched on, though the certificate is there', async () => {
    let on = false;
    const port = await start({
      hostname_binding_lookup: (name) => (on
        ? { hostname: name, cert_source: 'byo_uploaded', tls_topology: 'server_terminated' } : null),
    });
    await expect(visit(port)).rejects.toThrow();
    on = true;
    expect((await visit(port)).status).toBe(200);
  });

  it('keeps an open WebSocket over https while other paths change', async () => {
    const upgraded: Socket[] = [];
    const port = await start({
      upgradeHandlers: {
        ws: (_req: IncomingMessage, socket) => {
          upgraded.push(socket as Socket);
          open.push(socket);
          socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n');
        },
      },
    });
    const visitor = tlsConnect({ host: '127.0.0.1', port, servername: SHOP, ca: shop.cert_pem });
    open.push(visitor);
    await once(visitor, 'secureConnect');
    visitor.write(`GET /ws HTTP/1.1\r\nHost: ${SHOP}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`);
    const [head] = await once(visitor, 'data') as [Buffer];
    expect(head.toString()).toMatch(/^HTTP\/1\.1 101 /);

    const after = await set!.applyResolution(paths(['health', 'ws', 'webhooks']));
    expect(after.find((status) => status.listener === 'public')).toMatchObject({ listening: true, port, tls: true });
    upgraded[0]!.write('still here');
    const [text] = await once(visitor, 'data') as [Buffer];
    expect(text.toString()).toBe('still here');
  });

  it('stops with a visitor still connected over https', async () => {
    const port = await start();
    const visitor = tlsConnect({ host: '127.0.0.1', port, servername: SHOP, ca: shop.cert_pem });
    open.push(visitor);
    await once(visitor, 'secureConnect');
    const gone = closed(visitor);
    await set!.stop();
    await gone;
    expect(set!.status().every((status) => !status.listening)).toBe(true);
  });
});

describe('the server that listens for both', () => {
  /** Node's own timeouts, short enough for a test. */
  const quick = { headersTimeout: 200, requestTimeout: 400, connectionsCheckingInterval: 50 };
  const listen = async (first_byte_timeout_ms?: number): Promise<{ port: number; server: Server; connections: () => Promise<number> }> => {
    const plain = createHttpServer(quick, tell);
    const secure = createHttpsServer({
      ...quick,
      SNICallback: (_name, cb) => cb(null, createSecureContext({ cert: shop.cert_pem, key: shop.private_key_pem })),
    }, tell);
    const server = createTwoWayServer({ plain, secure, ...(first_byte_timeout_ms ? { first_byte_timeout_ms } : {}) });
    servers.push(server);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return {
      port: (server.address() as AddressInfo).port,
      server,
      connections: () => new Promise((resolve, reject) => {
        server.getConnections((error, count) => (error ? reject(error) : resolve(count)));
      }),
    };
  };
  const until = async (is: () => Promise<boolean>): Promise<void> => {
    for (let i = 0; i < 200 && !(await is()); i += 1) await new Promise((done) => { setTimeout(done, 10); });
  };

  it('ends a request that is never finished, over plain http and over https', async () => {
    const { port, connections } = await listen();
    const plain = netConnect(port, '127.0.0.1');
    const secure = tlsConnect({ host: '127.0.0.1', port, servername: SHOP, ca: shop.cert_pem });
    await Promise.all([plain, secure].map((visitor) => {
      open.push(visitor);
      visitor.write('GET / HTTP/1.1\r\nHost: half');
      return closed(visitor);
    }));
    await until(async () => (await connections()) === 0);
    expect(await connections()).toBe(0);
  });

  it('ends a connection that never says anything', async () => {
    const { port } = await listen(60);
    const visitor = netConnect(port, '127.0.0.1');
    open.push(visitor);
    await closed(visitor);
    expect(visitor.destroyed).toBe(true);
  });

  it('keeps nothing of a visitor that left, with a word or without', async () => {
    const { port, connections } = await listen();
    await new Promise<void>((done) => { const silent = netConnect(port, '127.0.0.1', () => silent.end(done)); open.push(silent); });
    await visit(port);
    await visit(port, { plain: true });
    const secure = tlsConnect({ host: '127.0.0.1', port, servername: SHOP, ca: shop.cert_pem });
    open.push(secure);
    await once(secure, 'secureConnect');
    secure.end();
    // Hangs up in the middle of a TLS hello.
    const half = netConnect(port, '127.0.0.1');
    open.push(half);
    half.end(Buffer.from([0x16, 3, 1, 2, 0]));
    await until(async () => (await connections()) === 0);
    expect(await connections()).toBe(0);
  });

  it('answers what is neither with a bad request', async () => {
    const { port } = await listen();
    const visitor = netConnect(port, '127.0.0.1');
    open.push(visitor);
    visitor.write(Buffer.from([0, 1, 2, 3, 13, 10, 13, 10]));
    const [text] = await once(visitor, 'data') as [Buffer];
    expect(text.toString()).toMatch(/^HTTP\/1\.1 400 /);
  });
});
