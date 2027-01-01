/** D-425 § 2, D-426 §§ 2, 3 — a name or a path that opens another program
 *  on this computer, with real servers and sockets on both sides. */

import { once } from 'node:events';
import { createServer, request as httpRequest, type IncomingHttpHeaders, type IncomingMessage, type Server } from 'node:http';
import { connect, createServer as createNetServer, type AddressInfo, type Server as NetServer, type Socket } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProgramHandover, type ProgramHandoverOptions } from '../program-handover.js';
import type { PortRequestHandler } from '../types.js';

const NAME = 'customers.example.test';
const VISITOR = '203.0.113.7';

const open: Array<{ destroy(): void }> = [];
const servers: NetServer[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const one of open.splice(0)) one.destroy();
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((done) => {
    (server as Server).closeAllConnections?.();
    server.close(() => done());
  })));
});

const listen = async (server: NetServer, port = 0): Promise<number> => {
  servers.push(server);
  server.on('connection', (socket: Socket) => { open.push(socket); });
  await new Promise<void>((done) => { server.listen(port, '127.0.0.1', done); });
  return (server.address() as AddressInfo).port;
};

const text = async (from: AsyncIterable<unknown>): Promise<string> => {
  let all = '';
  for await (const part of from) all += String(part);
  return all;
};

/** The public door: `NAME` opens the program on `port`. The caller counts as a
 *  visitor from the internet, unless it is `nearby` (on this computer). */
const door = async (port: number, options: {
  nearby?: boolean; own?: number[]; reception?: ProgramHandoverOptions['reception'];
  limits?: ProgramHandoverOptions['limits']; visitorOf?: ProgramHandoverOptions['visitorOf'];
} = {}) => {
  const log = vi.fn();
  const own = vi.fn<PortRequestHandler>((_req, res) => { res.end('Recued'); });
  const handover = createProgramHandover({
    programs: { portFor: (name) => (name === NAME ? port : null), any: () => true },
    ...(options.reception ? { reception: options.reception } : {}),
    ...(options.limits ? { limits: options.limits } : {}),
    ...(options.visitorOf ? { visitorOf: options.visitorOf } : {}),
    isOwnPort: (asked) => options.own?.includes(asked) === true,
    log,
  });
  const server = createServer(handover.request(own));
  const ownUpgrade = vi.fn((_req: IncomingMessage, socket: Socket) => { socket.end('HTTP/1.1 404 Not Found\r\n\r\n'); });
  server.on('upgrade', handover.upgrade(ownUpgrade));
  if (options.nearby !== true) {
    server.prependListener('connection', (socket: Socket) => {
      Object.defineProperty(socket, 'remoteAddress', { value: VISITOR });
    });
  }
  return { at: await listen(server), server, log, own, ownUpgrade };
};

interface Answer {
  status: number; headers: IncomingHttpHeaders; policies: string[]; body: string; message: string | undefined;
}
const visit = (at: number, options: {
  method?: string; path?: string; headers?: Record<string, string | string[]>; body?: string | Buffer; name?: string;
} = {}): Promise<Answer> => new Promise((resolve, reject) => {
  const req = httpRequest({
    host: '127.0.0.1', port: at, agent: false, method: options.method ?? 'GET', path: options.path ?? '/',
    // As a browser asks.
    headers: { host: options.name ?? NAME, connection: 'keep-alive', ...options.headers },
  }, (res) => {
    text(res).then((body) => resolve({
      status: res.statusCode!, headers: res.headers, body, message: res.statusMessage,
      policies: res.headersDistinct['content-security-policy'] ?? [],
    }), reject);
  });
  req.on('error', reject);
  // Node's client stops listening once it has the answer, though it may still
  // be sending when a test ends.
  req.on('socket', (socket) => { socket.on('error', () => undefined); });
  req.end(options.body);
});

/** What the program saw of each request. */
interface Seen { method: string; url: string; headers: IncomingHttpHeaders; body: string }
const program = async (answer?: (req: IncomingMessage, body: string) => string) => {
  const seen: Seen[] = [];
  const port = await listen(createServer((req, res) => {
    void text(req).then((body) => {
      seen.push({ method: req.method!, url: req.url!, headers: req.headers, body });
      res.end(answer?.(req, body) ?? 'the program');
    });
  }));
  return { port, seen };
};

/** Says something on a bare socket and gives back all that comes. */
const say = (at: number, words: string): Promise<string> => new Promise((resolve) => {
  const socket = connect(at, '127.0.0.1', () => socket.write(words));
  open.push(socket);
  let all = '';
  socket.setEncoding('latin1');
  socket.on('data', (part: string) => { all += part; });
  socket.on('error', () => undefined);
  socket.on('close', () => resolve(all));
});

describe('which name opens what', () => {
  it('hands the program its own name, however it is written, and Recued every other one', async () => {
    const { port, seen } = await program();
    const { at, own } = await door(port);
    for (const name of [NAME, `${NAME}:443`, `${NAME}.`, 'Customers.Example.TEST']) {
      expect((await visit(at, { name })).body).toBe('the program');
    }
    expect(own).not.toHaveBeenCalled();
    for (const name of ['recued.example.test', `x.${NAME}`, '203.0.113.9', 'localhost']) {
      expect((await visit(at, { name })).body).toBe('Recued');
    }
    expect(seen).toHaveLength(4);
  });

  it('never opens a port of Recued itself, though the name says so', async () => {
    const { port, seen } = await program();
    const { at, log } = await door(port, { own: [port] });
    expect((await visit(at)).status).toBe(502);
    expect(await say(at, `GET / HTTP/1.1\r\nHost: ${NAME}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`))
      .toMatch(/^HTTP\/1\.1 502 /);
    expect(seen).toEqual([]);
    expect(log).toHaveBeenCalledWith('warn', expect.any(String), expect.objectContaining({
      reason: 'this is a port of Recued itself',
    }));
  });

  it('does not pass on an address the visitor made up in place of a path', async () => {
    const { port, seen } = await program();
    const { at } = await door(port);
    expect(await say(at, `GET http://other.example/ HTTP/1.1\r\nHost: ${NAME}\r\nConnection: close\r\n\r\n`))
      .toMatch(/^HTTP\/1\.1 502 /);
    expect(seen).toEqual([]);
  });
});

describe('a path under Reception', () => {
  const name = 'recued.example.test:8443';
  const prefix = '/reception/shop';
  const path = `${prefix}/`;
  const reception = (port: number) => ({
    isPublic: () => true, isPaused: () => false,
    portFor: (word: string) => word === 'shop' ? port : null,
  });

  it('takes only the exact word, leaving the rest byte for byte and the cookies behind', async () => {
    const { port, seen } = await program();
    const { at } = await door(port, { reception: reception(port), nearby: true });
    const rest = '//a/../%2f?q=%3f&x=&x=1';
    const headers = { cookie: 'mine=1', 'x-forwarded-prefix': '/wrong', 'x-forwarded-for': VISITOR, origin: 'null' };
    await visit(at, { name, path: prefix + rest, method: 'POST', body: 'order', headers });
    expect(seen).toMatchObject([{
      method: 'POST', url: rest, body: 'order',
      headers: { host: name, 'x-forwarded-prefix': prefix, 'x-forwarded-for': VISITOR, origin: 'null' },
    }]);
    expect(seen[0]!.headers.cookie).toBeUndefined();

    // A whole name still gets the entire path and the cookies, without a sandbox.
    expect((await visit(at, { path, headers })).policies).toEqual([]);
    expect(seen[1]).toMatchObject({ url: path, headers: { cookie: 'mine=1', 'x-forwarded-prefix': '/wrong' } });
    for (const other of ['/reception/Shop/', '/reception/sh%6fp/', '/reception/shopping/', '/x/../reception/shop/']) {
      expect((await visit(at, { name, path: other })).body).toBe('Recued');
    }
    expect(seen).toHaveLength(2);
  });

  it('redirects and answers preflights locally, and sends ordinary OPTIONS through', async () => {
    const { port, seen } = await program();
    const { at } = await door(port, { reception: reception(port) });
    const query = '?x=%2F?&a=1';
    expect(await visit(at, { name, path: prefix + query })).toMatchObject({
      status: 308, headers: { location: path + query },
    });
    const headers = { 'access-control-request-method': 'PATCH', 'access-control-request-headers': 'x-one, x-two' };
    expect(await visit(at, { name, path, method: 'OPTIONS', headers })).toMatchObject({
      status: 204, body: '', headers: {
        'access-control-allow-origin': '*', 'access-control-allow-methods': 'PATCH', 'access-control-allow-headers': 'x-one, x-two',
      },
    });
    expect(seen).toEqual([]);
    await visit(at, { name, path, method: 'OPTIONS' });
    expect(seen).toMatchObject([{ url: '/', method: 'OPTIONS' }]);
  });

  it('keeps separate policies, expands self only for a proper Host and replaces address-wide headers even on errors', async () => {
    const addressWide = ['set-cookie', 'clear-site-data', 'service-worker-allowed', 'strict-transport-security',
      'alt-svc', 'nel', 'report-to', 'accept-ch', 'critical-ch', 'access-control-allow-credentials', 'access-control-max-age'];
    const policies = ["default-src 'none'; script-src 'self' 'nonce-x'", "connect-src 'self'"];
    const port = await listen(createServer((_req, res) => {
      for (const key of addressWide) res.setHeader(key, 'true');
      res.setHeader('content-security-policy', policies);
      res.writeHead(403, {
        'access-control-allow-origin': 'null', 'access-control-expose-headers': 'x-test',
        'x-content-type-options': 'other', 'x-test': 'kept',
      }).end('no');
    }));
    const { at } = await door(port, { reception: reception(port) });
    const answer = await visit(at, { name, path, headers: { 'x-forwarded-proto': 'https' } });
    expect(answer).toMatchObject({ status: 403, body: 'no', headers: {
      'x-content-type-options': 'nosniff', 'access-control-allow-origin': '*', 'access-control-expose-headers': '*', 'x-test': 'kept',
    } });
    for (const key of addressWide) expect(answer.headers).not.toHaveProperty(key);
    const sandbox = 'sandbox allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox'
      + ' allow-downloads allow-top-navigation-by-user-activation allow-top-navigation-to-custom-protocols';
    expect(answer.policies).toEqual([
      `default-src 'none'; script-src 'self' http://${name} 'nonce-x'`, `connect-src 'self' http://${name}`, sandbox,
    ]);
    for (const host of ['bad..test', 'bad.test:65536', 'bad.test;other']) {
      expect((await visit(at, { name: host, path })).policies).toEqual([...policies, sandbox]);
    }
  });

  it('lets a sandboxed page load its own resources even with same-origin program defaults', async () => {
    const port = await listen(createServer((_req, res) => {
      res.writeHead(200, {
        'cross-origin-resource-policy': 'same-origin', 'cross-origin-opener-policy': 'same-origin',
        'content-type': 'text/javascript',
      }).end('run()');
    }));
    const { at } = await door(port, { reception: reception(port) });
    const answer = await visit(at, { name, path });
    expect(answer.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(answer.headers['cross-origin-opener-policy']).toBeUndefined();
    expect(answer.policies).toEqual([expect.stringMatching(/^sandbox /)]);
    const wholeName = await visit(at, { path });
    expect(wholeName.headers['cross-origin-resource-policy']).toBe('same-origin');
    expect(wholeName.headers['cross-origin-opener-policy']).toBe('same-origin');
  });

  it('leaves the cached type and policies alone on 304 while still filtering the other headers', async () => {
    const port = await listen(createServer((_req, res) => {
      res.writeHead(304, {
        etag: '"same"', 'content-type': 'text/html', 'content-security-policy': "default-src 'self'", 'set-cookie': 'x=1',
      }).end();
    }));
    const { at } = await door(port, { reception: reception(port) });
    const answer = await visit(at, { name, path, headers: { 'if-none-match': '"same"' } });
    expect(answer).toMatchObject({ status: 304, body: '', policies: [], headers: {
      etag: '"same"', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'cross-origin',
    } });
    expect(answer.headers['content-type']).toBeUndefined();
    expect(answer.headers['set-cookie']).toBeUndefined();
  });

  it('exempts only a single PDF type and only from the added sandbox', async () => {
    let type: string | string[] | undefined;
    const port = await listen(createServer((_req, res) => {
      if (type) res.setHeader('content-type', type);
      res.writeHead(200, { 'content-security-policy': "default-src 'none'", 'set-cookie': 'mine=1' }).end();
    }));
    const { at } = await door(port, { reception: reception(port) });
    for (type of [undefined, 'application/pdfx', 'application/pdf; version=1, text/html', ['application/pdf', 'application/pdf']]) {
      expect((await visit(at, { name, path })).policies).toEqual(["default-src 'none'", expect.stringMatching(/^sandbox /)]);
    }
    type = 'Application/PDF; version=1.7; name="one, two.pdf"';
    const answer = await visit(at, { name, path });
    expect(answer.policies).toEqual(["default-src 'none'"]);
    expect(answer.headers['x-content-type-options']).toBe('nosniff');
    expect(answer.headers['set-cookie']).toBeUndefined();
  });

  it('checks the port again on every visit and reports an outage once until recovery', async () => {
    const { port, seen } = await program();
    const own = [port];
    const { at, log } = await door(port, { reception: reception(port), own });
    for (const url of [path, path + 'next']) {
      expect(await visit(at, { name, path: url })).toMatchObject({
        status: 502, body: expect.stringContaining('not open right now'), headers: { 'x-content-type-options': 'nosniff' },
      });
    }
    expect(seen).toHaveLength(0);
    expect(log).toHaveBeenCalledOnce();
    own.pop();
    expect((await visit(at, { name, path })).body).toBe('the program');
    own.push(port);
    expect((await visit(at, { name, path })).status).toBe(502);
    expect(log.mock.calls.map(([level]) => level)).toEqual(['warn', 'info', 'warn']);
  });

  it('shows the same short page on pause as on a failed connection, including upgrades and HEAD', async () => {
    const { port, seen } = await program();
    let paused = false;
    const { at, log } = await door(port, { reception: { ...reception(port), isPaused: () => paused }, own: [port] });
    const closed = await visit(at, { name, path });
    expect(closed.status).toBe(502);
    paused = true;
    const headers = {
      'content-type': 'text/html; charset=utf-8', 'content-length': String(Buffer.byteLength(closed.body)),
      'cache-control': 'no-store', 'cross-origin-resource-policy': 'cross-origin',
    };
    expect(await visit(at, { name, path })).toMatchObject({ status: 503, headers, body: closed.body });
    expect(await visit(at, { name, path, method: 'HEAD' })).toMatchObject({ status: 503, headers, body: '' });
    const upgrade = await say(at, `GET ${path} HTTP/1.1\r\nHost: ${name}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`);
    expect(upgrade).toMatch(/^HTTP\/1\.1 503 /);
    expect(upgrade.split('\r\n\r\n')[1]).toBe(closed.body);
    expect(seen).toHaveLength(0);
    expect(log).toHaveBeenCalledOnce();
  });

  it('uses the same switches and fence for accepted and refused WebSockets', async () => {
    const seen: IncomingMessage[] = [];
    const server = createServer();
    server.on('upgrade', (req: IncomingMessage, socket: Socket) => {
      seen.push(req);
      const status = req.url === '/live?x=1'
        ? '101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket' : '403 Forbidden\r\nContent-Length: 2';
      socket.end(`HTTP/1.1 ${status}\r\nSet-Cookie: mine=1\r\n\r\nok`);
    });
    const port = await listen(server);
    let paused = false;
    const { at } = await door(port, { reception: { ...reception(port), isPaused: () => paused } });
    const ask = (url: string) => say(at, `GET ${url} HTTP/1.1\r\nHost: ${name}\r\nConnection: Upgrade\r\n`
      + 'Upgrade: websocket\r\nCookie: mine=1\r\nX-Forwarded-Prefix: /wrong\r\n\r\n');
    for (const [url, status] of [['live?x=1', 101], ['refused', 403]] as const) {
      const answer = await ask(path + url);
      expect(answer.startsWith(`HTTP/1.1 ${status} `)).toBe(true);
      expect(answer).toContain('content-security-policy: sandbox ');
      expect(answer).not.toMatch(/set-cookie/i);
      expect(seen.at(-1)).toMatchObject({ url: '/' + url, headers: { 'x-forwarded-prefix': prefix } });
      expect(seen.at(-1)!.headers.cookie).toBeUndefined();
    }
    expect(await ask(prefix)).toContain(`location: ${path}\r\n`);
    paused = true;
    expect(await ask(path)).toMatch(/^HTTP\/1\.1 503 /);
    expect(await ask('/reception/unknown/')).toMatch(/^HTTP\/1\.1 404 /);
    expect(seen).toHaveLength(2);
  });
});

describe('D-426 — when a path fills up', () => {
  const name = 'recued.example.test';
  const path = '/reception/shop/';
  const reception = (port: number) => ({
    isPublic: () => true, isPaused: () => false,
    portFor: (_word: string): number | null => port,
  });
  const one = { concurrent: 1, burst: 100, perSecond: 10 };
  const limited = { word: one, waiting: 0 };
  const exhaust = { word: { ...one, burst: 1 }, waiting: 1, now: () => 0 };
  const fakeWait = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

  it('leaves room for another network behind a local proxy and ignores a remote visitor’s forwarded addresses', async () => {
    const { port, seen } = await program();
    const limits = { address: { ...one, burst: 1 }, waiting: 0, now: () => 0 };
    const proxy = await door(port, { reception: reception(port), limits, nearby: true });
    const direct = await door(port, { reception: reception(port), limits });
    const ask = async (at: number, from: string) =>
      (await visit(at, { name, path, headers: { 'x-forwarded-for': from } })).status;
    expect(await ask(proxy.at, '192.0.2.1, 2001:db8::1')).toBe(200);
    expect(await ask(proxy.at, '192.0.2.2, 2001:db8::2')).toBe(503);
    expect(await ask(proxy.at, '192.0.2.2, 2001:db8:0:1::1')).toBe(200);
    expect(await ask(direct.at, '192.0.2.1')).toBe(200);
    expect(await ask(direct.at, '192.0.2.2')).toBe(503);
    expect(seen).toHaveLength(3);
  });

  it('counts for whom a proxy in front of Recued names, wherever it is', async () => {
    const { port } = await program();
    const { at } = await door(port, {
      reception: reception(port), limits: { address: { ...one, burst: 1 }, waiting: 0, now: () => 0 },
      visitorOf: (req) => String(req.headers['x-test-named']),
    });
    const ask = async (named: string) => (await visit(at, { name, path, headers: { 'x-test-named': named } })).status;
    expect(await ask('192.0.2.1')).toBe(200);
    expect(await ask('192.0.2.1')).toBe(503);
    expect(await ask('192.0.2.2')).toBe(200);
    expect(await ask('2001:db8::1')).toBe(200);
    expect(await ask('2001:db8::2')).toBe(503);
  });

  it('waits once across hostnames, leaves other words and local answers alone and logs only a refusal', async () => {
    const { port, seen } = await program();
    const { at, server, log } = await door(port, { reception: reception(port), limits: exhaust });
    expect((await visit(at, { name, path })).status).toBe(200);
    fakeWait();
    const arrived = once(server, 'request');
    const second = visit(at, { name: 'another.test', path });
    await arrived;
    await vi.advanceTimersByTimeAsync(999);
    expect(log).not.toHaveBeenCalled();
    expect(seen).toHaveLength(1);
    expect((await visit(at, { name, path: path.slice(0, -1) })).status).toBe(308);
    const headers = { 'access-control-request-method': 'POST' };
    expect((await visit(at, { name, path, method: 'OPTIONS', headers })).status).toBe(204);
    expect((await visit(at, { name, path: '/reception/queue/' })).status).toBe(200);
    expect((await visit(at, { path })).status).toBe(200);
    await vi.advanceTimersByTimeAsync(1);
    const busy = await second;
    expect(busy).toMatchObject({ status: 503, headers: {
      'access-control-allow-origin': '*', 'access-control-expose-headers': '*', 'cache-control': 'no-store',
    } });
    const delay = Number(busy.headers['retry-after']);
    expect(delay).toBeGreaterThanOrEqual(5);
    expect(delay).toBeLessThanOrEqual(15);
    expect(busy.body).toContain(`<meta http-equiv="refresh" content="${delay}">`);
    expect(busy.body).toContain('This page is very busy right now. It tries again by itself in a few seconds.');
    expect(log.mock.calls).toEqual([['warn', expect.any(String), { word: 'shop', limit: 'word_rate' }]]);
    expect(seen).toHaveLength(3);
  });

  it('spreads busy page retries from 5 to 15 seconds with the same delay in the header and page', async () => {
    const { port } = await program();
    const { at } = await door(port, { reception: reception(port), limits: { ...exhaust, waiting: 0 } });
    expect((await visit(at, { name, path })).status).toBe(200);
    const random = vi.spyOn(Math, 'random');
    try {
      for (const [draw, seconds] of [[0, 5], [0.5, 10], [0.999, 15]] as const) {
        random.mockReturnValue(draw);
        const busy = await visit(at, { name, path });
        expect(busy.headers['retry-after']).toBe(String(seconds));
        expect(busy.body).toContain(`<meta http-equiv="refresh" content="${seconds}">`);
      }
    } finally {
      random.mockRestore();
    }
  });

  it('holds an upload unread, then looks up the program again and forwards the original bytes', async () => {
    const first = await program();
    const next = await program(() => 'new');
    let current = first.port;
    const { at, server, log } = await door(first.port, {
      reception: { ...reception(first.port), portFor: () => current },
      limits: { word: { ...one, burst: 1, perSecond: 1 } },
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    await visit(at, { name, path });
    const arrived = once(server, 'request');
    const upload = visit(at, { name, path: path + 'a', method: 'POST', body: 'an order' });
    const [waiting] = await arrived as [IncomingMessage];
    await vi.advanceTimersByTimeAsync(999);
    expect(waiting.readableDidRead).toBe(false);
    expect(first.seen).toHaveLength(1);
    current = next.port;
    await vi.advanceTimersByTimeAsync(1);
    expect(await upload).toMatchObject({ status: 200, body: 'new' });
    expect(next.seen).toMatchObject([{ method: 'POST', url: '/a', body: 'an order' }]);
    expect(log).not.toHaveBeenCalled();
  });

  it('rechecks pause, exposure and the path switch after a wait', async () => {
    const { port, seen } = await program();
    let state = 'on';
    const { at, server, log } = await door(port, { reception: {
      isPublic: () => state !== 'private', isPaused: () => state === 'paused', portFor: () => state === 'off' ? null : port,
    }, limits: exhaust });
    await visit(at, { name, path });
    fakeWait();
    for (const change of ['paused', 'private', 'off']) {
      state = 'on';
      const arrived = once(server, 'request');
      const pending = visit(at, { name, path });
      await arrived;
      state = change;
      await vi.advanceTimersByTimeAsync(1000);
      const answer = await pending;
      expect(answer.headers['retry-after']).toBeUndefined();
      expect(answer.body).toContain(change === 'paused' ? 'not open right now' : 'Recued');
    }
    expect(log).not.toHaveBeenCalled();
    expect(seen).toHaveLength(1);
  });

  it('closes a refused upload after the answer, and a departing visitor frees the one waiting place', async () => {
    const { port, seen } = await program();
    const { at, server, log } = await door(port, { reception: reception(port), limits: exhaust });
    await visit(at, { name, path });
    fakeWait();
    const arrived = once(server, 'request');
    const visitor = connect(at, '127.0.0.1', () => visitor.write(`GET ${path} HTTP/1.1\r\nHost: ${name}\r\n\r\n`));
    open.push(visitor);
    const [, response] = await arrived;
    const left = once(response, 'close');
    const answer = await say(at, `POST ${path} HTTP/1.1\r\nHost: ${name}\r\nContent-Length: 900000\r\n\r\nstart`);
    expect(answer).toMatch(/^HTTP\/1\.1 503 /);
    expect(answer).toMatch(/connection: close/i);
    expect(answer).toContain('This page is very busy right now. Please try again in a few seconds.');
    expect(answer).not.toContain('refresh');
    expect(log.mock.calls).toEqual([['warn', expect.any(String), { word: 'shop', limit: 'waiting' }]]);
    visitor.destroy();
    await left;
    expect(vi.getTimerCount()).toBe(0);
    const incoming = once(server, 'request');
    const pending = visit(at, { name, path, method: 'HEAD' });
    await incoming;
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toMatchObject({ status: 503, body: '', headers: { 'retry-after': expect.any(String) } });
    expect(log).toHaveBeenCalledOnce();
    expect(seen).toHaveLength(1);
  });

  it('keeps a place during the drain after a program refuses an upload, until completion or disconnect', async () => {
    const port = await listen(createServer((req, res) => {
      if (req.method === 'POST') res.writeHead(413, { connection: 'close', 'content-length': 2 }).end('no');
      else res.end('ready');
    }));
    const { at, server } = await door(port, { reception: reception(port), limits: limited });
    for (const abort of [false, true]) {
      const incoming = once(server, 'request');
      const visitor = connect(at, '127.0.0.1');
      open.push(visitor);
      const answer = once(visitor, 'data');
      visitor.write(`POST ${path} HTTP/1.1\r\nHost: ${name}\r\nContent-Length: 10\r\n\r\nfirst`);
      const [req] = await incoming as [IncomingMessage];
      expect(String((await answer)[0])).toMatch(/^HTTP\/1\.1 413 /);
      expect((await visit(at, { name, path })).status).toBe(503);
      // A deliberately incomplete body can raise a parse error before close.
      const ended = new Promise<void>((done) => (abort ? req.socket : req).once('close', () => done()));
      if (abort) visitor.destroy();
      else visitor.write(' last');
      await ended;
      expect((await visit(at, { name, path })).body).toBe('ready');
    }
  });

  it('counts a stream through visitor departure and frees the place even on a broken answer or a 502', async () => {
    let dropped!: Promise<unknown>;
    const port = await listen(createServer((req, res) => {
      if (req.url === '/stream') { dropped = once(res, 'close'); res.write('first'); }
      else if (req.url === '/half') { res.writeHead(200, { 'content-length': 100, connection: 'close' }).end('half'); }
      else res.end('next');
    }));
    const own: number[] = [];
    const { at } = await door(port, { reception: reception(port), limits: limited, own });
    const req = httpRequest({ host: '127.0.0.1', port: at, path: path + 'stream', headers: { host: name }, agent: false });
    const ready = once(req, 'response');
    req.end();
    await ready;
    expect((await visit(at, { name, path })).status).toBe(503);
    req.destroy();
    await dropped;
    own.push(port);
    expect((await visit(at, { name, path })).status).toBe(502);
    own.pop();
    await expect(visit(at, { name, path: path + 'half' })).rejects.toThrow();
    expect((await visit(at, { name, path })).body).toBe('next');
  });
});

describe('a request and its answer', () => {
  it('reach the other side whole', async () => {
    const seen: Seen[] = [];
    const port = await listen(createServer((req, res) => {
      void text(req).then((body) => {
        seen.push({ method: req.method!, url: req.url!, headers: req.headers, body });
        res.writeHead(201, 'Made', {
          'content-type': 'text/plain', 'set-cookie': ['a=1', 'b=2'], 'x-made-by': 'the program', 'keep-alive': 'timeout=99',
        });
        res.write('one ');
        res.end('two');
      });
    }));
    const { at } = await door(port);
    const answer = await visit(at, {
      method: 'PUT', path: '/orders/7?part=%C3%A9&x=1', body: 'the body',
      headers: { cookie: 'session=1', 'content-type': 'text/plain', 'x-two': ['1', '2'] },
    });
    expect(answer).toMatchObject({
      status: 201, message: 'Made', body: 'one two',
      headers: { 'set-cookie': ['a=1', 'b=2'], 'x-made-by': 'the program', 'content-type': 'text/plain' },
    });
    expect(answer.headers['keep-alive']).not.toBe('timeout=99');
    expect(seen).toEqual([expect.objectContaining({
      method: 'PUT', url: '/orders/7?part=%C3%A9&x=1', body: 'the body',
      headers: expect.objectContaining({ host: NAME, cookie: 'session=1', 'x-two': '1, 2' }),
    })]);
  });

  it('come as they are written, not when all is there', async () => {
    let more = (): void => undefined;
    const port = await listen(createServer((_req, res) => {
      res.write('first');
      more = () => res.end(' last');
    }));
    const { at } = await door(port);
    const parts: string[] = [];
    await new Promise<void>((done, reject) => {
      const req = httpRequest({ host: '127.0.0.1', port: at, headers: { host: NAME }, agent: false }, (res) => {
        res.setEncoding('utf8');
        res.on('data', (part: string) => { parts.push(part); if (parts.length === 1) more(); });
        res.on('end', done);
      });
      req.on('error', reject);
      req.end();
    });
    expect(parts).toEqual(['first', ' last']);
  });

  it.each(['HEAD', 'DELETE', 'OPTIONS'])('work for %s', async (method) => {
    const { port, seen } = await program();
    const { at } = await door(port);
    expect(await visit(at, { method })).toMatchObject({ status: 200, body: method === 'HEAD' ? '' : 'the program' });
    expect(seen).toMatchObject([{ method, body: '' }]);
  });
});

describe('who visits', () => {
  const SAID = {
    'x-forwarded-for': '10.0.0.1', 'x-forwarded-proto': 'https', 'x-forwarded-host': 'bank.example', 'x-forwarded-port': '1',
    'x-real-ip': '10.0.0.1', forwarded: 'for=10.0.0.1', 'cf-connecting-ip': '10.0.0.1', 'true-client-ip': '10.0.0.1',
  };

  it('is what Recued says, not what the visitor wrote', async () => {
    const { port, seen } = await program();
    const { at } = await door(port);
    await visit(at, { headers: SAID });
    expect(seen[0]!.headers).toMatchObject({
      'x-forwarded-for': VISITOR, 'x-forwarded-proto': 'http', 'x-forwarded-host': NAME, host: NAME,
    });
    for (const name of ['x-forwarded-port', 'x-real-ip', 'forwarded', 'cf-connecting-ip', 'true-client-ip']) {
      expect(seen[0]!.headers).not.toHaveProperty(name);
    }
  });

  it('is what a proxy on this same computer says', async () => {
    const { port, seen } = await program();
    const { at } = await door(port, { nearby: true });
    await visit(at, { headers: SAID });
    expect(seen[0]!.headers).toMatchObject(SAID);
    await visit(at);
    expect(seen[1]!.headers).toMatchObject({ 'x-forwarded-for': '127.0.0.1', 'x-forwarded-proto': 'http' });
  });

  it('is whom a proxy in front of Recued names, and what else it wrote still comes only from this computer', async () => {
    for (const nearby of [false, true]) {
      const { port, seen } = await program();
      const { at } = await door(port, { nearby, visitorOf: () => '198.51.100.9' });
      await visit(at, { headers: SAID });
      expect(seen[0]!.headers['x-forwarded-for']).toBe('198.51.100.9');
      expect(seen[0]!.headers['x-real-ip']).toBe(nearby ? SAID['x-real-ip'] : undefined);
    }
  });

  it('is whoever the connection is from, when the proxy names nobody', async () => {
    const { port, seen } = await program();
    const { at } = await door(port, { visitorOf: () => null });
    await visit(at, { headers: SAID });
    expect(seen[0]!.headers['x-forwarded-for']).toBe(VISITOR);
  });
});

describe('one request stays one request', () => {
  // The body, read as a request of its own, would come with any headers.
  const HIDDEN = `GET /hidden HTTP/1.1\r\nHost: ${NAME}\r\nX-Forwarded-For: 10.0.0.1\r\n\r\n`;
  it.each([
    ['chunked, where a body is not expected', `Transfer-Encoding: chunked\r\nConnection: close\r\n\r\n${HIDDEN.length.toString(16)}\r\n${HIDDEN}\r\n0\r\n\r\n`],
    ['its length called a header of the connection', `Content-Length: ${String(HIDDEN.length)}\r\nConnection: close, content-length\r\n\r\n${HIDDEN}`],
    ['its framing called a header of the connection', `Transfer-Encoding: chunked\r\nConnection: close, transfer-encoding\r\n\r\n${HIDDEN.length.toString(16)}\r\n${HIDDEN}\r\n0\r\n\r\n`],
  ])('with a body %s', async (_what, rest) => {
    const { port, seen } = await program();
    const { at } = await door(port);
    expect(await say(at, `GET /shown HTTP/1.1\r\nHost: ${NAME}\r\n${rest}`)).toMatch(/^HTTP\/1\.1 200 /);
    expect(seen).toMatchObject([{ url: '/shown', body: HIDDEN }]);
  });
});

describe('a program that is not there', () => {
  it('is said in a page, and once in the log until it answers again', async () => {
    const { port } = await program();
    await new Promise<void>((done) => { servers.pop()!.close(() => done()); });
    const { at, log } = await door(port);
    const answer = await visit(at);
    expect(answer).toMatchObject({ status: 502, headers: { 'cache-control': 'no-store', 'content-type': 'text/html; charset=utf-8' } });
    expect(answer.body).toContain('This page is not open right now. Please try again in a few minutes.');
    expect((await visit(at, { method: 'HEAD' })).status).toBe(502);
    expect(log.mock.calls).toEqual([['warn', expect.any(String), { name: NAME, port, reason: 'ECONNREFUSED' }]]);

    await listen(createServer((_req, res) => { res.end('back'); }), port);
    expect((await visit(at)).body).toBe('back');
    await visit(at);
    expect(log.mock.calls.slice(1)).toEqual([['info', expect.any(String), { name: NAME, port }]]);
  });

  it('is said to a visitor in the middle of a large upload too', async () => {
    const { port } = await program();
    await new Promise<void>((done) => { servers.pop()!.close(() => done()); });
    const { at } = await door(port);
    expect((await visit(at, { method: 'POST', body: Buffer.alloc(8 * 1024 * 1024, 97) })).status).toBe(502);
  });

  it('that says no before an upload is through is heard', async () => {
    const port = await listen(createServer((req, res) => {
      res.writeHead(413, { connection: 'close' }).end('too large');
      res.on('finish', () => setTimeout(() => req.socket.destroy(), 20));
    }));
    const { at, log } = await door(port);
    expect(await visit(at, { method: 'POST', body: Buffer.alloc(8 * 1024 * 1024, 97) }))
      .toMatchObject({ status: 413, body: 'too large' });
    expect(log).not.toHaveBeenCalled();
  });

  // Break the connection with the next write of the upload still to come.
  const resetDuringUpload = (reply: string) => listen(createNetServer((socket) => {
    socket.once('data', () => socket.write(reply, () => socket.resetAndDestroy()));
  }));

  it('is heard even when it resets the connection as soon as it has refused an upload', async () => {
    const port = await resetDuringUpload('HTTP/1.1 413 Too Large\r\nContent-Length: 9\r\n\r\ntoo large');
    const { at, log } = await door(port);
    // A fixed length writes the bytes alone. A chunk writes its frame with them.
    const body = Buffer.alloc(2 * 1024 * 1024, 97);
    for (const headers of [undefined, { 'transfer-encoding': 'chunked' }]) {
      expect(await visit(at, { method: 'POST', body, headers })).toMatchObject({ status: 413, body: 'too large' });
    }
    expect(log).not.toHaveBeenCalled();
  });

  it('that breaks off before finishing the headers leaves the visitor free to ask again after the 502', async () => {
    const port = await resetDuringUpload('HTTP/1.1 413 Too Large\r\nContent-Length: 9\r\n');
    const { at } = await door(port);
    const body = 'a'.repeat(2 * 1024 * 1024);
    const answers = await say(at, `POST / HTTP/1.1\r\nHost: ${NAME}\r\nContent-Length: ${body.length}\r\n\r\n${body}`
      + 'GET / HTTP/1.1\r\nHost: recued.example.test\r\nConnection: close\r\n\r\n');
    expect(answers).toMatch(/^HTTP\/1\.1 502 /);
    expect(answers).toMatch(/HTTP\/1\.1 200 [\s\S]*Recued$/);
  });

  it('that breaks off in the middle of an answer is not taken for a whole one', async () => {
    const port = await listen(createServer((req, res) => {
      res.write('half');
      setTimeout(() => req.socket.destroy(), 20);
    }));
    const { at } = await door(port);
    await expect(visit(at)).rejects.toThrow();
  });

  it('is not blamed for a visitor who left', async () => {
    let gone: Promise<unknown> | undefined;
    const port = await listen(createServer((req) => {
      gone = new Promise((done) => { req.socket.once('close', done); });
      visitor.destroy();
    }));
    const { at, log } = await door(port);
    const visitor = connect(at, '127.0.0.1', () => visitor.write(`GET / HTTP/1.1\r\nHost: ${NAME}\r\n\r\n`));
    open.push(visitor);
    await vi.waitFor(() => expect(gone).toBeDefined());
    await gone;
    expect(log).not.toHaveBeenCalled();
  });
});

describe('a WebSocket', () => {
  const HELLO = (name = NAME) =>
    `GET /live?x=1 HTTP/1.1\r\nHost: ${name}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nX-Forwarded-For: 10.0.0.1\r\n`
    + 'Sec-WebSocket-Key: abc\r\n\r\n';

  /** Says hello and gives a line-by-line view of what comes. */
  const talk = async (at: number, words: string) => {
    const socket = connect(at, '127.0.0.1');
    open.push(socket);
    let all = '';
    socket.setEncoding('latin1');
    socket.on('data', (part: string) => { all += part; });
    socket.on('error', () => undefined);
    const closed = new Promise<void>((done) => { socket.once('close', () => done()); });
    socket.write(words);
    return { socket, closed, all: () => all, has: (what: string) => vi.waitFor(() => expect(all).toContain(what)) };
  };

  const liveProgram = async () => {
    const seen: IncomingMessage[] = [];
    const sockets: Socket[] = [];
    const server = createServer();
    server.on('upgrade', (req: IncomingMessage, socket: Socket, head: Buffer) => {
      seen.push(req);
      sockets.push(socket);
      socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: xyz\r\n\r\nwelcome');
      socket.write(`[${head.toString()}]`);
      socket.on('data', (part) => { socket.write(`<${part.toString()}>`); });
      socket.on('end', () => socket.end());
      socket.on('error', () => undefined);
    });
    return { port: await listen(server), seen, sockets };
  };

  it('shares a place with HTTP through the last byte and frees waiting and open sockets on departure', async () => {
    const { port, seen, sockets } = await liveProgram();
    const name = 'recued.example.test';
    const path = '/reception/shop/live';
    const hello = HELLO(name).replace('/live', path);
    const { at, server } = await door(port, {
      reception: { isPublic: () => true, isPaused: () => false, portFor: () => port },
      limits: { word: { concurrent: 1, burst: 20, perSecond: 1 }, waiting: 1 },
    });
    const first = await talk(at, hello);
    await first.has('welcome');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const incoming = once(server, 'upgrade');
    const next = await talk(at, hello);
    const [, pending] = await incoming;
    expect((await visit(at, { name, path })).status).toBe(503);
    const gone = once(pending, 'close');
    next.socket.destroy();
    await gone;
    expect(vi.getTimerCount()).toBe(0);
    const waiting = once(server, 'upgrade');
    const refused = say(at, hello);
    await waiting;
    await vi.advanceTimersByTimeAsync(1000);
    expect(await refused).toMatch(/^HTTP\/1\.1 503 [\s\S]*retry-after: \d+[\s\S]*very busy/);
    expect(seen).toHaveLength(1);
    sockets[0]!.end();
    await first.closed;
    vi.useRealTimers();
    const last = await talk(at, hello);
    await last.has('welcome');
    expect(seen).toHaveLength(2);
  });

  it('hands a waiting upgrade on once with its first bytes intact when a stream ends', async () => {
    const { port, seen } = await liveProgram();
    const hello = HELLO('recued.example.test').replace('/live', '/reception/shop/live');
    const { at, server } = await door(port, {
      reception: { isPublic: () => true, isPaused: () => false, portFor: () => port },
      limits: { word: { concurrent: 1, burst: 2, perSecond: 1 } },
    });
    const came = once(server, 'upgrade');
    const first = await talk(at, hello);
    const [, held] = await came;
    await first.has('welcome');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const arrived = once(server, 'upgrade');
    const second = await talk(at, hello + 'early');
    await arrived;
    // The place is free when the visitor's side closes at the door. The program's side closes a moment before that.
    const gone = once(held, 'close');
    first.socket.destroy();
    await gone;
    await vi.advanceTimersByTimeAsync(999);
    expect(seen).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    vi.useRealTimers();
    await second.has('early');
    expect(seen).toHaveLength(2);
  });

  it('goes both ways, from the first byte on', async () => {
    const { port, seen } = await liveProgram();
    const { at, ownUpgrade } = await door(port);
    const talking = await talk(at, `${HELLO()}early`);
    await talking.has('Sec-WebSocket-Accept: xyz'.toLowerCase());
    expect(talking.all()).toMatch(/^HTTP\/1\.1 101 Switching Protocols\r\n/);
    await talking.has('welcome');
    await talking.has('early');
    talking.socket.write('hello');
    await talking.has('<hello>');
    expect(seen[0]).toMatchObject({
      url: '/live?x=1',
      headers: { host: NAME, upgrade: 'websocket', 'sec-websocket-key': 'abc', 'x-forwarded-for': VISITOR },
    });
    expect(ownUpgrade).not.toHaveBeenCalled();
  });

  it('knows whom a proxy in front of Recued names', async () => {
    const { port, seen } = await liveProgram();
    const { at } = await door(port, { visitorOf: () => '198.51.100.9' });
    await (await talk(at, HELLO())).has('welcome');
    expect(seen[0]!.headers['x-forwarded-for']).toBe('198.51.100.9');
  });

  it('ends on both sides, with the last words said', async () => {
    const { port, sockets } = await liveProgram();
    const { at } = await door(port);
    const first = await talk(at, HELLO());
    await first.has('welcome');
    const last = 'x'.repeat(2 * 1024 * 1024);
    sockets[0]!.end(last);
    await first.closed;
    expect(first.all().endsWith(last)).toBe(true);

    const second = await talk(at, HELLO());
    await second.has('welcome');
    const gone = new Promise<void>((done) => { sockets[1]!.once('close', () => done()); });
    second.socket.destroy();
    await gone;
  });

  it('is answered as the program answers when it says no, and with the page when it is not there', async () => {
    const { port } = await program(() => 'sign in first');
    const { at } = await door(port);
    const refused = await talk(at, HELLO());
    await refused.closed;
    expect(refused.all()).toMatch(/^HTTP\/1\.1 200 OK\r\n[\s\S]*connection: close\r\n[\s\S]*sign in first$/);

    const nothing = await listen(createNetServer((socket) => socket.destroy()));
    const { at: other } = await door(nothing);
    const none = await talk(other, HELLO());
    await none.closed;
    expect(none.all()).toMatch(/^HTTP\/1\.1 502 [\s\S]*not open right now/);
  });

  it('ends nothing but itself when the program resets the line after its answer', async () => {
    const server = createServer();
    server.on('upgrade', (_req: IncomingMessage, socket: Socket) => {
      socket.write('HTTP/1.1 403 Forbidden\r\nContent-Length: 2\r\n\r\nno', () => socket.resetAndDestroy());
    });
    const { at } = await door(await listen(server));
    // An error nobody hears would be reported as one of this file.
    for (let round = 0; round < 10; round += 1) {
      await Promise.all(Array.from({ length: 10 }, () => say(at, HELLO())));
    }
  });

  it('for another name is Recued\'s own', async () => {
    const { port, seen } = await liveProgram();
    const { at, ownUpgrade } = await door(port);
    expect(await say(at, HELLO('recued.example.test'))).toMatch(/^HTTP\/1\.1 404 /);
    expect(ownUpgrade).toHaveBeenCalledOnce();
    expect(seen).toEqual([]);
  });
});
