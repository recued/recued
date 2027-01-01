/** D-149 P3 § A.2 + § A.18 — path-router dispatch ratchet.
 *
 *  Acceptance per spec + Codex review folds:
 *    - Health probe `/reception/_health` still returns 200 ok.
 *    - Unknown path returns the vendor-agnostic 404 floor.
 *    - Missing token returns 401.
 *    - Wrong-kind token (token for endpoint A presented at endpoint B
 *      URL) returns 401 (Must Hold I-10 cross-endpoint isolation).
 *    - Revoked endpoint returns 410.
 *    - Pre-verify rate limit fires BEFORE HMAC compute (Must Hold I-10).
 *    - Codex P1 #3 fold — rate-limit buckets keyed on server-wide hash,
 *      so a bot rotating endpoint_ids cannot bypass the global cap.
 *    - Behind a proxy, each visitor it names is counted on their own, and
 *      nobody can write themselves a new name (`network/visitor.ts`).
 */

import Database from 'better-sqlite3';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { describe, expect, it } from 'vitest';
import { ensureReceptionSchema } from '../storage/reception-store.js';
import { createPublicEndpointRegistryStore } from '../storage/public-endpoint-registry-store.js';
import { createReceptionRateLimiter } from '../ports/reception/rate-limiter.js';
import { createReceptionRegistryCache } from '../ports/reception/registry-cache.js';
import { createReceptionPortHandler } from '../ports/reception/handler.js';
import { createVisitorOf } from '../network/visitor.js';
import {
  computeBearerHmac,
  deriveReceptionPepper,
  hashSourceIpEndpointScoped,
  hashSourceIpServerWide,
} from '../ports/reception/server-secret-pepper.js';
import { RpcError } from '@recued/contracts';

const NOW = 1_700_000_000_000;
const PEPPER = deriveReceptionPepper(Buffer.alloc(32, 0xAA));

const buildEnv = () => {
  const db = new Database(':memory:');
  ensureReceptionSchema(db);
  const store = createPublicEndpointRegistryStore(db);
  const cache = createReceptionRegistryCache();
  const limiter = createReceptionRateLimiter({ db });
  return { db, store, cache, limiter };
};

const fakeReq = (method: string, url: string, options?: {
  remoteAddress?: string;
  xff?: string;
  accept?: string;
}): IncomingMessage => {
  const socket = new Socket();
  Object.defineProperty(socket, 'remoteAddress', {
    value: options?.remoteAddress ?? '203.0.113.5',
  });
  const req = new IncomingMessage(socket);
  req.method = method;
  req.url = url;
  if (options?.xff) {
    (req.headers as Record<string, string>)['x-forwarded-for'] = options.xff;
  }
  if (options?.accept) req.headers.accept = options.accept;
  return req;
};

const fakeRes = () => {
  // Lightweight stub — track status + body, ignore Node's stream semantics.
  let statusCode = 200;
  let bodyChunks: string[] = [];
  const headers: Record<string, string> = {};
  const res = {
    statusCode,
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
    getHeader(name: string) {
      return headers[name.toLowerCase()];
    },
    writeHead(code: number) {
      statusCode = code;
      res.statusCode = code;
    },
    end(body?: string) {
      if (body !== undefined) bodyChunks.push(body);
    },
    write(body: string) {
      bodyChunks.push(body);
    },
    get body() {
      return bodyChunks.join('');
    },
    get status() {
      return res.statusCode;
    },
  } as unknown as ServerResponse & { status: number; body: string };
  return res;
};

const seedEnabledEndpoint = (
  store: ReturnType<typeof createPublicEndpointRegistryStore>,
  input: {
    endpoint_id: string;
    kind:
      | 'reception_page'
      | 'scheduling_link'
      | 'intake_form'
      | 'drop_link'
      | 'approval_link'
      | 'status_link';
    secret: string;
    revoked?: boolean;
    expires_at?: number;
  },
): void => {
  const packetKind = {
    reception_page: 'reception_page_packet',
    scheduling_link: 'scheduling_link_packet',
    intake_form: 'intake_form_packet',
    drop_link: 'drop_link_packet',
    approval_link: 'approval_link_packet',
    status_link: 'status_link_packet',
  }[input.kind];
  store.create({
    endpoint_id: input.endpoint_id,
    kind: input.kind,
    packet_declaration: {
      packet_kind: packetKind as never,
      source_query_ref: { kind: 'data.calendar.combined' },
    } as never,
    bearer_secret_hmac: computeBearerHmac(input.secret, PEPPER),
    created_at: NOW,
    created_by_client_id: 'client-A',
    expires_at: input.expires_at ?? NOW + 24 * 60 * 60 * 1000,
    long_lived_acknowledged_at: null,
    metadata: {},
  });
  store.enable(input.endpoint_id, NOW);
  if (input.revoked) {
    store.revoke({ endpoint_id: input.endpoint_id, now: NOW, reason: null });
  }
};

const BROWSER = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';
/** One link behind each way in. */
const doors = ['', '/approve/endpoint-A?t=private-token', '/claim', '/poll/a-link', `/lookup/${'s'.repeat(43)}`];
const unused = () => { throw new Error('asked before the gate'); };
const behindTheDoors = {
  getSellerClaimStore: unused, availabilityPolls: {} as never, getReceptionManageCredentialStore: unused,
  getIntakeFormSubmissionStore: unused, getReceptionUploadService: unused,
};

describe('D-149 P3 § A.2 — health probe + 404 floor', () => {
  it('GET /reception/_health returns 200 ok (no deps)', async () => {
    const handler = createReceptionPortHandler();
    const res = fakeRes();
    await handler(fakeReq('GET', '/reception/_health'), res);
    expect(res.status).toBe(200);
  });

  it('GET /reception/_health returns 200 ok (with deps)', async () => {
    const env = buildEnv();
    const handler = createReceptionPortHandler({
      getStore: () => env.store,
      getCache: () => env.cache,
      getRateLimiter: () => env.limiter,
      getPepper: () => PEPPER,
      now: () => NOW,
    });
    const res = fakeRes();
    await handler(fakeReq('GET', '/reception/_health'), res);
    expect(res.status).toBe(200);
  });

  it('GET /unknown returns 404 (no fingerprint disclosure)', async () => {
    const env = buildEnv();
    const handler = createReceptionPortHandler({
      getStore: () => env.store,
      getCache: () => env.cache,
      getRateLimiter: () => env.limiter,
      getPepper: () => PEPPER,
      now: () => NOW,
    });
    const res = fakeRes();
    await handler(fakeReq('GET', '/unknown'), res);
    expect(res.status).toBe(404);
  });

  it('GET /reception/scheduling/<missing> returns 401 (no fingerprint)', async () => {
    const env = buildEnv();
    const handler = createReceptionPortHandler({
      getStore: () => env.store,
      getCache: () => env.cache,
      getRateLimiter: () => env.limiter,
      getPepper: () => PEPPER,
      now: () => NOW,
    });
    const res = fakeRes();
    await handler(fakeReq('GET', '/reception/scheduling/missing-endpoint?t=foo'), res);
    expect(res.status).toBe(401);
  });
});

describe('D-188 — master pause closes the reception door', () => {
  const handlerWith = (isPaused: boolean) => {
    const env = buildEnv();
    return createReceptionPortHandler({
      getStore: () => env.store,
      getCache: () => env.cache,
      getRateLimiter: () => env.limiter,
      getPepper: () => PEPPER,
      now: () => NOW,
      isPaused: () => isPaused,
    });
  };

  it('a paused server returns 503 server_paused for a reception path (before token verify)', async () => {
    const handler = handlerWith(true);
    const res = fakeRes();
    // This path normally 401s (missing endpoint); pause short-circuits to 503 first.
    await handler(fakeReq('GET', '/reception/scheduling/missing-endpoint?t=foo'), res);
    expect(res.status).toBe(503);
    expect(res.body).toContain('server_paused');
  });

  it('the _health probe stays OPEN while paused (monitoring must survive a pause)', async () => {
    const handler = handlerWith(true);
    const res = fakeRes();
    await handler(fakeReq('GET', '/reception/_health'), res);
    expect(res.status).toBe(200);
  });

  it('not paused → the reception path behaves normally (401 for the missing endpoint)', async () => {
    const handler = handlerWith(false);
    const res = fakeRes();
    await handler(fakeReq('GET', '/reception/scheduling/missing-endpoint?t=foo'), res);
    expect(res.status).toBe(401);
  });
});

describe('D-149 P3 § A.18 — token presentation + verify', () => {
  it('missing token returns 401', async () => {
    const env = buildEnv();
    seedEnabledEndpoint(env.store, {
      endpoint_id: 'endpoint-A',
      kind: 'scheduling_link',
      secret: 'bearer-A',
    });
    const handler = createReceptionPortHandler({
      getStore: () => env.store,
      getCache: () => env.cache,
      getRateLimiter: () => env.limiter,
      getPepper: () => PEPPER,
      now: () => NOW,
    });
    const res = fakeRes();
    await handler(fakeReq('GET', '/reception/scheduling/endpoint-A'), res);
    expect(res.status).toBe(401);
  });

  it('correct bearer round-trips to the per-kind handler (503 stub at P3)', async () => {
    const env = buildEnv();
    seedEnabledEndpoint(env.store, {
      endpoint_id: 'endpoint-A',
      kind: 'scheduling_link',
      secret: 'bearer-A',
    });
    const handler = createReceptionPortHandler({
      getStore: () => env.store,
      getCache: () => env.cache,
      getRateLimiter: () => env.limiter,
      getPepper: () => PEPPER,
      now: () => NOW,
    });
    const res = fakeRes();
    await handler(
      fakeReq('GET', '/reception/scheduling/endpoint-A?t=bearer-A'),
      res,
    );
    // P4-P9 wires the per-kind handlers; P3 ships the 503 not_implemented stub.
    expect(res.status).toBe(503);
  });

  it('revoked endpoint returns 410', async () => {
    const env = buildEnv();
    seedEnabledEndpoint(env.store, {
      endpoint_id: 'endpoint-A',
      kind: 'scheduling_link',
      secret: 'bearer-A',
      revoked: true,
    });
    const handler = createReceptionPortHandler({
      getStore: () => env.store,
      getCache: () => env.cache,
      getRateLimiter: () => env.limiter,
      getPepper: () => PEPPER,
      now: () => NOW,
    });
    const res = fakeRes();
    await handler(
      fakeReq('GET', '/reception/scheduling/endpoint-A?t=bearer-A'),
      res,
    );
    expect(res.status).toBe(410);
  });

  it.each(['expired', 'revoked'] as const)('gives browser GET and POST approval visits a neutral HTML page when %s', async state => {
    const env = buildEnv();
    try {
      seedEnabledEndpoint(env.store, { endpoint_id: 'private-approval', kind: 'approval_link', secret: 'private-token',
        ...(state === 'expired' ? { expires_at: NOW - 1 } : { revoked: true }) });
      const handler = createReceptionPortHandler({ getStore: () => env.store, getCache: () => env.cache,
        getRateLimiter: () => env.limiter, getPepper: () => PEPPER, now: () => NOW });
      for (const method of ['GET', 'POST']) {
        const res = fakeRes();
        await handler(fakeReq(method, '/reception/approve/private-approval?t=private-token', { accept: 'text/html,application/xhtml+xml;q=0.9' }), res);
        expect(res.status).toBe(410);
        expect(res.getHeader('content-type')).toBe('text/html; charset=utf-8');
        expect(res.getHeader('cache-control')).toBe('no-store');
        expect(res.getHeader('referrer-policy')).toBe('no-referrer');
        expect(res.getHeader('x-frame-options')).toBe('DENY');
        expect(res.body).toContain('This link is unavailable');
        expect(res.body).toContain('Ask the sender for a new link.');
        expect(res.body).toContain("script-src 'none'");
        expect(res.body).not.toMatch(/private-approval|private-token|<form|<script/);
      }
    } finally { env.db.close(); }
  });

  it.each([undefined, 'application/json', '*/*', 'text/html;q=0,application/json'])('keeps expired link API responses in JSON for Accept %s', async accept => {
    const env = buildEnv();
    try {
      seedEnabledEndpoint(env.store, { endpoint_id: 'expired-approval', kind: 'approval_link', secret: 'bearer-A', expires_at: NOW - 1 });
      seedEnabledEndpoint(env.store, { endpoint_id: 'expired-intake', kind: 'intake_form', secret: 'bearer-A', expires_at: NOW - 1 });
      const handler = createReceptionPortHandler({ getStore: () => env.store, getCache: () => env.cache,
        getRateLimiter: () => env.limiter, getPepper: () => PEPPER, now: () => NOW });
      for (const path of ['/reception/approve/expired-approval', '/reception/intake/expired-intake']) {
        const res = fakeRes();
        await handler(fakeReq('GET', `${path}?t=bearer-A`, { accept }), res);
        expect(res.status).toBe(410);
        expect(res.getHeader('content-type')).toMatch(/application\/json/);
        expect(res.getHeader('vary')).toBe('Accept');
        expect(JSON.parse(res.body)).toEqual({ error: { code: 'gone' } });
      }
    } finally { env.db.close(); }
  });

  it('returns JSON for resumable upload operations even when the client accepts HTML', async () => {
    const env = buildEnv();
    try {
      seedEnabledEndpoint(env.store, { endpoint_id: 'closed-drop', kind: 'drop_link', secret: 'bearer-A', revoked: true });
      const handler = createReceptionPortHandler({ getStore: () => env.store, getCache: () => env.cache,
        getRateLimiter: () => env.limiter, getPepper: () => PEPPER, now: () => NOW });
      for (const [method, path] of [['GET', '/uploads'], ['POST', '/uploads/fixture-upload/finalize']] as const) {
        const res = fakeRes();
        await handler(fakeReq(method, `/reception/drop/closed-drop${path}?t=bearer-A`, { accept: 'text/html' }), res);
        expect(res.status).toBe(410);
        expect(res.getHeader('content-type')).toMatch(/application\/json/);
        expect(JSON.parse(res.body)).toEqual({ error: { code: 'gone' } });
      }
    } finally { env.db.close(); }
  });

  it('cross-endpoint token reuse — token for A presented at B fails 401', async () => {
    const env = buildEnv();
    seedEnabledEndpoint(env.store, {
      endpoint_id: 'endpoint-A',
      kind: 'scheduling_link',
      secret: 'bearer-A',
    });
    seedEnabledEndpoint(env.store, {
      endpoint_id: 'endpoint-B',
      kind: 'scheduling_link',
      secret: 'bearer-B',
    });
    const handler = createReceptionPortHandler({
      getStore: () => env.store,
      getCache: () => env.cache,
      getRateLimiter: () => env.limiter,
      getPepper: () => PEPPER,
      now: () => NOW,
    });
    const res = fakeRes();
    await handler(
      fakeReq('GET', '/reception/scheduling/endpoint-B?t=bearer-A'),
      res,
    );
    expect(res.status).toBe(401);
  });
});

describe('D-149 P3 — whom a visit is counted for', () => {
  /** One page load each, of an approval link: 60 an hour for one visitor. */
  const load = async (from: string, chains: readonly (string | undefined)[], setting?: string) => {
    const env = buildEnv();
    seedEnabledEndpoint(env.store, { endpoint_id: 'endpoint-A', kind: 'approval_link', secret: 'bearer-A' });
    const handler = createReceptionPortHandler({
      getStore: () => env.store, getCache: () => env.cache, getRateLimiter: () => env.limiter, getPepper: () => PEPPER, now: () => NOW,
      ...(setting === undefined ? {} : { visitorOf: createVisitorOf(() => setting) }),
    });
    let turnedAway = 0;
    for (const chain of chains) {
      const res = fakeRes();
      await handler(fakeReq('GET', '/reception/approve/endpoint-A?t=bearer-A', { remoteAddress: from, ...(chain ? { xff: chain } : {}) }), res);
      if (res.status === 429) turnedAway += 1;
    }
    const logged = new Set(env.store.readAccessLog({ endpoint_id: 'endpoint-A' }).map((row) => row.source_ip_hash));
    return { turnedAway, logged };
  };
  const eighty = Array.from({ length: 80 }, (_, n) => `203.0.113.${n + 1}`);
  const hash = (address: string) => hashSourceIpEndpointScoped(address, 'endpoint-A', PEPPER);

  it('eighty customers behind a proxy are eighty visitors, each logged and blocked as themselves', async () => {
    const { turnedAway, logged } = await load('127.0.0.1', eighty, 'own network');
    expect(turnedAway).toBe(0);
    expect(logged).toEqual(new Set(eighty.map(hash)));
  });

  it('⛔ one of them who asks again and again is stopped, whatever they write themselves', async () => {
    const { turnedAway, logged } = await load('127.0.0.1', eighty.map((lie) => `${lie}, 198.51.100.9`), 'own network');
    expect(turnedAway).toBe(20);
    expect(logged).toEqual(new Set([hash('198.51.100.9')]));
  });

  it('a proxy that names nobody has room for them all', async () => {
    expect((await load('127.0.0.1', eighty.map(() => undefined), 'own network')).turnedAway).toBe(0);
  });

  it.each(doors)(
    'at every door it is the visitor, or the proxy for many: /reception%s', async (path) => {
      const counted: unknown[] = [];
      const handler = createReceptionPortHandler({
        getStore: () => ({ appendAccessLog: () => undefined }) as never, getCache: unused, getPepper: () => PEPPER, now: () => NOW,
        getRateLimiter: () => ({ consumePreVerify: (input: unknown) => { counted.push(input); return { ok: false, bucket_kind: 'per_ip_global', retry_after_at: NOW }; } }) as never,
        ...behindTheDoors, visitorOf: createVisitorOf(() => 'own network'),
      });
      for (const xff of ['192.0.2.1, 203.0.113.9', undefined]) {
        const res = fakeRes();
        await handler(fakeReq('GET', `/reception${path}`, { remoteAddress: '127.0.0.1', ...(xff ? { xff } : {}) }), res);
        expect(res.status).toBe(429);
      }
      expect(counted).toMatchObject([
        { source_ip_hash: hashSourceIpServerWide('203.0.113.9', PEPPER), many: false },
        { source_ip_hash: hashSourceIpServerWide('127.0.0.1', PEPPER), many: true },
      ]);
    });

  it('⛔ nobody else may name a visitor: one from the internet, or a proxy the owner takes off the list', async () => {
    for (const [from, setting] of [['198.51.100.9', 'own network'], ['127.0.0.1', 'none'], ['198.51.100.9', undefined]] as const) {
      const { turnedAway, logged } = await load(from, eighty, setting);
      expect(turnedAway, setting).toBe(20);
      expect(logged, setting).toEqual(new Set([hash(from)]));
    }
  });
});

describe('D-149 — somebody who comes too often', () => {
  /** Every limit is used up, or only the link's own day. */
  const visit = async (method: string, path: string, accept: string | undefined, wait: number, day = false) => {
    const env = buildEnv();
    try {
      for (const [endpoint_id, kind] of [['endpoint-A', 'approval_link'], ['endpoint-D', 'drop_link']] as const) {
        seedEnabledEndpoint(env.store, { endpoint_id, kind, secret: 'private-token' });
      }
      const full = { ok: false, bucket_kind: 'per_ip_global', retry_after_at: NOW + wait } as const;
      const handler = createReceptionPortHandler({
        getStore: () => env.store, getCache: () => env.cache, getPepper: () => PEPPER, now: () => NOW,
        getRateLimiter: () => ({ ...env.limiter, consumePreVerify: () => (day ? { ok: true } : full), consumePostVerify: () => full }),
        ...behindTheDoors,
      });
      const res = fakeRes();
      await handler(fakeReq(method, `/reception${path}`, { ...(accept ? { accept } : {}) }), res);
      expect(res.status).toBe(429);
      expect(res.getHeader('retry-after')).toBe(String(Math.max(1, Math.ceil(wait / 1000))));
      expect(res.getHeader('vary')).toBe('Accept');
      return res;
    } finally { env.db.close(); }
  };

  it.each(doors)('reads when to come back, at every door: /reception%s', async (path) => {
    const res = await visit('GET', path, BROWSER, 11.2 * 60_000);
    expect(res.getHeader('content-type')).toBe('text/html; charset=utf-8');
    expect(res.getHeader('cache-control')).toBe('no-store');
    expect(res.body).toContain('Please try again in 12 minutes');
    expect(res.body).toContain('There were too many visits from your internet connection.');
    expect(res.body).not.toMatch(/did not arrive|endpoint-A|private-token|<form|<script/);
  });

  it('reads that what they sent did not arrive, and how to send it again', async () => {
    expect((await visit('POST', doors[1]!, BROWSER, 40_000)).body)
      .toContain('What you sent just now did not arrive. There were too many visits from your internet connection. Reload this page in a minute, and your browser sends it again.');
  });

  it('reads that the link has had its visits for today', async () => {
    const { body } = await visit('GET', doors[1]!, BROWSER, 6.5 * 3_600_000, true);
    expect(body).toContain('Please try again in 7 hours');
    expect(body).toContain('This link has had too many visits today. If it can’t wait, get in touch another way.');
  });

  it.each([undefined, '*/*', 'application/json', 'text/html;q=0,*/*'])('a script or a program gets the code it knows, for Accept %s', async (accept) => {
    for (const path of doors) expect(JSON.parse((await visit('POST', path, accept, 1_000)).body), path).toEqual({ error: { code: 'rate_limited' } });
    expect(JSON.parse((await visit('GET', doors[1]!, accept, 1_000, true)).body)).toEqual({ error: { code: 'capacity_full' } });
  });

  it('so does each step of an upload, whatever it asks for', async () => {
    for (const method of ['GET', 'POST']) {
      expect(JSON.parse((await visit(method, '/drop/endpoint-D/uploads?t=private-token', BROWSER, 1_000)).body)).toEqual({ error: { code: 'rate_limited' } });
    }
    expect((await visit('POST', '/drop/endpoint-D?t=private-token', BROWSER, 1_000)).body).toContain('What you sent just now did not arrive.');
  });
});

describe('D-149 — somebody who is refused', () => {
  const visit = async (method: string, path: string, accept?: string, over: Partial<Parameters<typeof createReceptionPortHandler>[0]> = {}) => {
    const env = buildEnv();
    try {
      for (const [endpoint_id, kind] of [['endpoint-A', 'approval_link'], ['endpoint-off', 'approval_link'], ['endpoint-D', 'drop_link'],
        ['endpoint-F', 'intake_form'], ['endpoint-B', 'scheduling_link'], ['endpoint-S', 'status_link'],
        ['endpoint-gone', 'intake_form'], ['endpoint-once', 'drop_link']] as const) {
        seedEnabledEndpoint(env.store, { endpoint_id, kind, secret: 'private-token' });
      }
      env.store.disable('endpoint-off', NOW);
      env.store.revoke({ endpoint_id: 'endpoint-gone', now: NOW, reason: null });
      env.store.revoke({ endpoint_id: 'endpoint-once', now: NOW, reason: 'one_time_drop_consumed' });
      const handler = createReceptionPortHandler({
        getStore: () => env.store, getCache: () => env.cache, getRateLimiter: () => env.limiter, getPepper: () => PEPPER, now: () => NOW,
        ...behindTheDoors, ...over,
      });
      const res = fakeRes();
      await handler(fakeReq(method, `/reception${path}`, { ...(accept ? { accept } : {}) }), res);
      return res;
    } finally { env.db.close(); }
  };
  const paused = { isPaused: () => true };
  const locked = { getPepper: () => { throw new RpcError('not_configured', 'locked', 503); } };
  const blocked = { getIpBlockStore: () => ({ isBlocked: () => true }) as never };
  const wrong: readonly (readonly [string, number])[] = [
    ['/approve/endpoint-A', 401], // without its key
    ['/approve/endpoint-A?t=private-tok', 401],
    ['/approve/endpoint-?t=private-token', 401], // there is no such link
    ['/approve/endpoint-off?t=private-token', 401],
    ['/status/endpoint-A?t=private-token', 401], // another kind's
    ['/appr', 404],
    ['/lookup/', 404],
    ...['/approve/endpoint-A', '/drop/endpoint-D', '/intake/endpoint-F', '/scheduling/endpoint-B', '/status/endpoint-S']
      .map(link => [`${link}/more?t=private-token`, 404] as const),
  ];

  it('⛔ reads the same for every wrong link, whatever is wrong with it', async () => {
    const pages = new Set<string>();
    for (const [path, status] of wrong) {
      const res = await visit('GET', path, BROWSER);
      expect(res.status, path).toBe(status);
      expect(res.getHeader('content-type'), path).toBe('text/html; charset=utf-8');
      expect(res.getHeader('cache-control'), path).toBe('no-store');
      expect(res.getHeader('vary'), path).toBe('Accept');
      pages.add(res.body);
    }
    expect(pages.size).toBe(1);
    const [page] = pages;
    expect(page).toContain('This link doesn’t work');
    expect(page).toContain('Part of it may be missing. Open it again from where you got it, or ask the sender for a new link.');
    expect(page).not.toMatch(/endpoint-|private-|<form|<script/);
  });

  it.each(doors)('reads at every door that it is closed, or that they are blocked: /reception%s', async (path) => {
    for (const closed of [paused, locked]) {
      const res = await visit('GET', path, BROWSER, closed);
      expect(res.status).toBe(503);
      expect(res.body).toContain('Closed for the moment');
      expect(res.body).toContain('Please come back later. If it can’t wait, get in touch another way.');
    }
    const res = await visit('GET', path, BROWSER, blocked);
    expect(res.status).toBe(403);
    expect(res.body).toContain('You can’t use this page');
    expect(res.body).toContain('This page doesn’t accept visits from your internet connection. If that is a mistake, get in touch another way.');
  });

  it('the page of a paused server has its style sheet', async () => {
    const page = await visit('GET', '/', BROWSER, paused);
    const style = /<link rel="stylesheet" href="\/reception([^"]+)">/.exec(page.body)![1]!;
    expect((await visit('GET', style, 'text/css,*/*;q=0.1', paused)).status).toBe(200);
  });

  it('reads that what they sent did not arrive', async () => {
    const lost = 'What you sent just now did not arrive.', offer = doors[1]!;
    for (const [path, over, then] of [
      ['/approve/endpoint-off?t=private-token', {}, 'Ask the sender for a new link.'],
      ['/intake/endpoint-gone?t=private-token', {}, 'Ask the sender for a new link.'],
      [offer, paused, 'Please open the page again later, and send it once more. If it can’t wait, get in touch another way.'],
      [offer, locked, 'Please open the page again later, and send it once more. If it can’t wait, get in touch another way.'],
      [offer, blocked, 'This page doesn’t accept visits from your internet connection. If that is a mistake, get in touch another way.'],
    ] as const) expect((await visit('POST', path, BROWSER, over)).body, `${path}: ${then}`).toContain(`>${lost} ${then}<`);
  });

  it('⛔ nobody reads that of a file that did arrive: a one-time link closes itself after it', async () => {
    const res = await visit('POST', '/drop/endpoint-once?t=private-token', BROWSER);
    expect(res.status).toBe(410);
    expect(res.body).toContain('This link is unavailable');
    expect(res.body).not.toContain('did not arrive');
  });

  it('a script or a program gets the code it knows, and so does each step of an upload, whatever it asks for', async () => {
    const codes = async (path: string, accept?: string) => Promise.all([{}, paused, locked, blocked].map(async (over) => {
      const res = await visit('POST', path, accept, over);
      return [res.status, JSON.parse(res.body).error.code];
    }));
    const refused = [[401, 'unauthorized'], [503, 'server_paused'], [503, 'not_configured'], [403, 'forbidden']];
    for (const accept of [undefined, '*/*', 'application/json', 'text/html;q=0,*/*']) {
      expect(await codes('/approve/endpoint-A?t=wrong', accept), String(accept)).toEqual(refused);
    }
    for (const step of ['/uploads', '/uploads/one/finalize']) expect(await codes(`/drop/endpoint-D${step}?t=wrong`, BROWSER), step).toEqual(refused);
  });
});

describe('D-149 P3 Codex P1 #3 fold — server-wide IP rate-limit', () => {
  it('rotating endpoint IDs does not let a single IP bypass per_ip_global', async () => {
    const env = buildEnv();
    for (let i = 0; i < 5; i++) {
      seedEnabledEndpoint(env.store, {
        endpoint_id: `endpoint-${i}`,
        kind: 'scheduling_link',
        secret: `bearer-${i}`,
      });
    }
    const handler = createReceptionPortHandler({
      getStore: () => env.store,
      getCache: () => env.cache,
      getRateLimiter: () => env.limiter,
      getPepper: () => PEPPER,
      now: () => NOW,
    });
    // Burn the global per_ip_global bucket (60 req/min) across the 5
    // endpoint IDs (12 hits each = 60 total). Pre-fold the per-endpoint
    // hash would key each bucket separately so this would all succeed.
    let rateLimitedCount = 0;
    for (let i = 0; i < 70; i++) {
      const endpoint = `endpoint-${i % 5}`;
      const secret = `bearer-${i % 5}`;
      const res = fakeRes();
      await handler(
        fakeReq('GET', `/reception/scheduling/${endpoint}?t=${secret}`),
        res,
      );
      if (res.status === 429) rateLimitedCount += 1;
    }
    // Post-fold — global bucket exhausts after 60 → at least 10 of 70
    // requests get 429.
    expect(rateLimitedCount).toBeGreaterThan(0);
  });
});

describe('D-149 P3 bin.ts Codex P2 #1 fold — locked-vault posture', () => {
  it('getPepper throwing RpcError(not_configured, 503) maps to 503 visitor response', async () => {
    const env = buildEnv();
    seedEnabledEndpoint(env.store, {
      endpoint_id: 'endpoint-A',
      kind: 'scheduling_link',
      secret: 'bearer-A',
    });
    const handler = createReceptionPortHandler({
      getStore: () => env.store,
      getCache: () => env.cache,
      getRateLimiter: () => env.limiter,
      getPepper: () => {
        throw new RpcError(
          'not_configured',
          'reception: pepper unavailable — FileVault locked or KeyManager uninitialised',
          503,
        );
      },
      now: () => NOW,
    });
    const res = fakeRes();
    await handler(
      fakeReq('GET', '/reception/scheduling/endpoint-A?t=bearer-A'),
      res,
    );
    expect(res.status).toBe(503);
    expect(res.body).toContain('not_configured');
  });

  it('non-RpcError throws from getPepper propagate to the path-router 500 fallback', async () => {
    const env = buildEnv();
    seedEnabledEndpoint(env.store, {
      endpoint_id: 'endpoint-A',
      kind: 'scheduling_link',
      secret: 'bearer-A',
    });
    const handler = createReceptionPortHandler({
      getStore: () => env.store,
      getCache: () => env.cache,
      getRateLimiter: () => env.limiter,
      getPepper: () => {
        throw new Error('boom');
      },
      now: () => NOW,
    });
    // Generic Error rejects the returned promise (path-listener-set's
    // `safeDispatch` would catch + emit a 500 `internal_error`); the
    // handler does NOT swallow the throw on purpose so misconfigurations
    // remain loud.
    await expect(
      handler(
        fakeReq('GET', '/reception/scheduling/endpoint-A?t=bearer-A'),
        fakeRes(),
      ),
    ).rejects.toThrow(/boom/);
  });
});

describe('D-149 P3 — access log writes every outcome', () => {
  it('rate-limited requests still write to the access log', async () => {
    const env = buildEnv();
    seedEnabledEndpoint(env.store, {
      endpoint_id: 'endpoint-A',
      kind: 'drop_link',
      secret: 'bearer-A',
    });
    const handler = createReceptionPortHandler({
      getStore: () => env.store,
      getCache: () => env.cache,
      getRateLimiter: () => env.limiter,
      getPepper: () => PEPPER,
      now: () => NOW,
    });
    // drop_link cap = 60/hour per IP. The 61st hit gets rate-limited.
    for (let i = 0; i < 62; i++) {
      const res = fakeRes();
      await handler(
        fakeReq('GET', '/reception/drop/endpoint-A?t=bearer-A'),
        res,
      );
    }
    const log = env.store.readAccessLog({ endpoint_id: 'endpoint-A' });
    const rateLimited = log.filter((r) => r.outcome === 'rate_limited');
    expect(rateLimited.length).toBe(2);
  });
});

// ────────────────────────────────────────────────────────────────
// WatchSource generalization — reception arrival bus emits
// ────────────────────────────────────────────────────────────────

describe('WatchSource — verified mutation arrivals emit onto the warehouse bus', () => {
  const makeBus = () => {
    const events: Array<Record<string, unknown>> = [];
    return {
      events,
      bus: {
        emit: (event: unknown) => {
          events.push(event as Record<string, unknown>);
        },
      },
    };
  };

  it('a verified POST submit emits data.reception.<kind>.request.created + marks the source', async () => {
    const env = buildEnv();
    seedEnabledEndpoint(env.store, {
      endpoint_id: 'endpoint-A',
      kind: 'intake_form',
      secret: 'bearer-A',
    });
    const { bus, events } = makeBus();
    const marks: Array<[string, number]> = [];
    const handler = createReceptionPortHandler({
      getStore: () => env.store,
      getCache: () => env.cache,
      getRateLimiter: () => env.limiter,
      getPepper: () => PEPPER,
      now: () => NOW,
      warehouseBus: bus,
      markSourceEvent: (key, at) => marks.push([key, at]),
    });

    const res = fakeRes();
    await handler(fakeReq('POST', '/reception/intake/endpoint-A?t=bearer-A'), res);

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      platform: 'reception',
      slug: 'intake_form',
      entity_type: 'request',
      event_kind: 'created',
      at: NOW,
      record: { endpoint_id: 'endpoint-A', kind: 'intake_form', action: 'submit' },
    });
    expect(typeof events[0]?.record_id).toBe('string');
    expect(marks).toEqual([['reception/intake_form', NOW]]);
  });

  it('a GET view render emits nothing', async () => {
    const env = buildEnv();
    seedEnabledEndpoint(env.store, {
      endpoint_id: 'endpoint-B',
      kind: 'intake_form',
      secret: 'bearer-B',
    });
    const { bus, events } = makeBus();
    const handler = createReceptionPortHandler({
      getStore: () => env.store,
      getCache: () => env.cache,
      getRateLimiter: () => env.limiter,
      getPepper: () => PEPPER,
      now: () => NOW,
      warehouseBus: bus,
    });

    const res = fakeRes();
    await handler(fakeReq('GET', '/reception/intake/endpoint-B?t=bearer-B'), res);

    expect(events).toHaveLength(0);
  });

  it('an unverified POST (wrong token) emits nothing', async () => {
    const env = buildEnv();
    seedEnabledEndpoint(env.store, {
      endpoint_id: 'endpoint-C',
      kind: 'intake_form',
      secret: 'bearer-C',
    });
    const { bus, events } = makeBus();
    const handler = createReceptionPortHandler({
      getStore: () => env.store,
      getCache: () => env.cache,
      getRateLimiter: () => env.limiter,
      getPepper: () => PEPPER,
      now: () => NOW,
      warehouseBus: bus,
    });

    const res = fakeRes();
    await handler(fakeReq('POST', '/reception/intake/endpoint-C?t=wrong'), res);

    expect(res.status).toBe(401);
    expect(events).toHaveLength(0);
  });

  it('a throwing bus subscriber never fails the visitor request', async () => {
    const env = buildEnv();
    seedEnabledEndpoint(env.store, {
      endpoint_id: 'endpoint-D',
      kind: 'intake_form',
      secret: 'bearer-D',
    });
    const handler = createReceptionPortHandler({
      getStore: () => env.store,
      getCache: () => env.cache,
      getRateLimiter: () => env.limiter,
      getPepper: () => PEPPER,
      now: () => NOW,
      warehouseBus: {
        emit: () => {
          throw new Error('subscriber exploded');
        },
      },
    });

    const res = fakeRes();
    await handler(fakeReq('POST', '/reception/intake/endpoint-D?t=bearer-D'), res);
    // The request proceeded past the emit — whatever the per-kind
    // handler answers (503 stub here), it is NOT a thrown 500.
    expect(res.status).not.toBe(500);
  });

  it('invalid-shape mutation paths (bad verb / extra segment) emit NOTHING (codex fold)', async () => {
    const env = buildEnv();
    seedEnabledEndpoint(env.store, {
      endpoint_id: 'endpoint-E',
      kind: 'scheduling_link',
      secret: 'bearer-E',
    });
    seedEnabledEndpoint(env.store, {
      endpoint_id: 'endpoint-F',
      kind: 'intake_form',
      secret: 'bearer-F',
    });
    const { bus, events } = makeBus();
    const handler = createReceptionPortHandler({
      getStore: () => env.store,
      getCache: () => env.cache,
      getRateLimiter: () => env.limiter,
      getPepper: () => PEPPER,
      now: () => NOW,
      warehouseBus: bus,
    });

    // scheduling_link POST with a non-`book` verb → 404, no doorbell.
    const res1 = fakeRes();
    await handler(
      fakeReq('POST', '/reception/scheduling/endpoint-E/bogus?t=bearer-E'),
      res1,
    );
    expect(res1.status).toBe(404);

    // intake_form POST with an extra path segment → 404, no doorbell.
    const res2 = fakeRes();
    await handler(fakeReq('POST', '/reception/intake/endpoint-F/extra?t=bearer-F'), res2);
    expect(res2.status).toBe(404);

    expect(events).toHaveLength(0);
  });

  it('a valid-shape mutation on a 503-degraded substrate still emits (doorbell rings while the drain is down)', async () => {
    const env = buildEnv();
    seedEnabledEndpoint(env.store, {
      endpoint_id: 'endpoint-G',
      kind: 'scheduling_link',
      secret: 'bearer-G',
    });
    const { bus, events } = makeBus();
    const handler = createReceptionPortHandler({
      getStore: () => env.store,
      getCache: () => env.cache,
      getRateLimiter: () => env.limiter,
      getPepper: () => PEPPER,
      now: () => NOW,
      warehouseBus: bus,
    });

    const res = fakeRes();
    await handler(fakeReq('POST', '/reception/scheduling/endpoint-G/book?t=bearer-G'), res);
    expect(res.status).toBe(503);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      slug: 'scheduling_link',
      record: { endpoint_id: 'endpoint-G', kind: 'scheduling_link', action: 'submit' },
    });
  });
});
