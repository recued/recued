/** D-148 P6 — MCP port handler: bearer + rate limits + JSON-RPC dispatch. */

import { describe, expect, it } from 'vitest';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { LifecycleState } from '@recued/contracts';
import { Readable } from 'node:stream';
import { createRateLimiter, type RateLimiter } from '../ports/common/rate-limit.js';
import { KITCHEN_DRAFT_SOURCE_MAX_BYTES } from '@recued/contracts';
import {
  createMcpPortHandler,
  MCP_MAX_BODY_BYTES,
  MCP_LEGACY_SSE_IDLE_AFTER_MS,
  MCP_MAX_CONCURRENT_VERIFICATIONS,
  MCP_MAX_IDLE_LEGACY_SSE_SESSIONS_PER_TOKEN,
  MCP_MAX_IN_FLIGHT_GLOBAL,
  MCP_MAX_IN_FLIGHT_PER_TOKEN,
  MCP_MAX_LEGACY_SSE_SESSIONS_PER_TOKEN,
  MCP_PER_IP_BURST,
} from '../ports/mcp/handler.js';

class FakeRes {
  statusCode = 0;
  headers: Record<string, string> = {};
  body: string | null = null;
  destroyed = false;
  writableEnded = false;
  setHeader(key: string, value: string): void { this.headers[key.toLowerCase()] = value; }
  getHeader(key: string): string | undefined { return this.headers[key.toLowerCase()]; }
  flushHeaders(): void {}
  write(body: string): boolean {
    this.body = `${this.body ?? ''}${body}`;
    return true;
  }
  once(): this { return this; }
  end(body?: string): void {
    if (body !== undefined) this.body = `${this.body ?? ''}${body}`;
    else if (this.body === null) this.body = '';
    this.writableEnded = true;
  }
}

interface BuildReqOptions {
  url?: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  /** Both ends of its connection. Without it, nobody knows where it came from. */
  socket?: { remoteAddress: string; localAddress: string };
}

const buildReq = ({ url = '/mcp', method = 'POST', headers = {}, body = '', socket }: BuildReqOptions = {}): IncomingMessage => {
  const stream = Readable.from([Buffer.from(body, 'utf-8')]) as unknown as IncomingMessage;
  (stream as unknown as { url: string }).url = url;
  (stream as unknown as { method: string }).method = method;
  (stream as unknown as { headers: Record<string, string> }).headers = headers;
  if (socket !== undefined) (stream as unknown as { socket: typeof socket }).socket = socket;
  return stream;
};

const json = (res: FakeRes): unknown => JSON.parse(res.body ?? 'null');

const deferred = <T>() => {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

const flush = async (): Promise<void> => {
  await new Promise<void>((resolve) => { setImmediate(resolve); });
};

describe('createMcpPortHandler', () => {
  it('delivers requested progress on the current SSE response, then ends with the final result', async () => {
    const frame = { jsonrpc: '2.0' as const, method: 'notifications/progress' as const,
      params: { progressToken: 'work', progress: 1, message: 'Recipe steps: 1 of 3' } };
    const result = { jsonrpc: '2.0', id: 1, result: { ok: true } };
    const handler = createMcpPortHandler({ verifier: () => true,
      limiter: createRateLimiter({ capacity: 60, refill_window_ms: 60_000 }),
      dispatch: async (_envelope, _token, send) => { send?.(frame); return result; } });
    const res = new FakeRes();
    await handler(buildReq({ headers: { authorization: 'Bearer mcp-progress', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'example' } }) }),
    res as unknown as ServerResponse);
    expect(res.headers['content-type']).toBe('text/event-stream');
    expect(res.body).toBe(`data: ${JSON.stringify(frame)}\n\ndata: ${JSON.stringify(result)}\n\n`);
    expect(res.writableEnded).toBe(true);
    const jsonOnly = new FakeRes();
    await handler(buildReq({ headers: { authorization: 'Bearer mcp-progress', accept: 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'example' } }) }),
    jsonOnly as unknown as ServerResponse);
    expect(json(jsonOnly)).toEqual(result);
  });
  const buildHandler = (overrides: { capacity?: number } = {}) => {
    let t = 0;
    const limiter = createRateLimiter({
      capacity: overrides.capacity ?? 60,
      refill_window_ms: 60_000,
      now: () => t,
    });
    const dispatch = async (envelope: unknown): Promise<unknown> => {
      const msg = envelope as { id?: number; method?: string };
      if (typeof msg.id === 'undefined') return null; // notification
      if (msg.method === 'missing/method') {
        return {
          jsonrpc: '2.0',
          id: msg.id,
          error: { code: -32601, message: 'Method not found' },
        };
      }
      return { jsonrpc: '2.0', id: msg.id, result: { ok: true, method: msg.method } };
    };
    const handler = createMcpPortHandler({
      verifier: (tok) => tok === 'mcp-1',
      limiter,
      dispatch,
      // Isolate the per-TOKEN tests from the (tighter) per-IP default burst:
      // these fixtures fire >20 calls from one socket-less 'unknown' IP to
      // exercise the per-token quota, so give them a generous per-IP budget.
      per_ip_limiter: createRateLimiter({ capacity: 100_000, refill_window_ms: 60_000, now: () => t }),
      now: () => t,
    });
    return { handler, advance: (ms: number) => { t += ms; } };
  };

  // D-332 — the request cap, at its edge. It was 256 KiB and refused Kitchen imports of
  // shipped packs; nothing tested it.
  it('takes a request of exactly MCP_MAX_BODY_BYTES and refuses one byte more with 413', async () => {
    const { handler } = buildHandler();
    const sized = (bytes: number): string => {
      const shell = (filler: string) => JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call',
        params: { name: 'recued_ingredient_kitchen-draft-import', arguments: { source: filler } } });
      return shell('a'.repeat(bytes - Buffer.byteLength(shell(''))));
    };
    const fits = new FakeRes();
    await handler(buildReq({ body: sized(MCP_MAX_BODY_BYTES), headers: { authorization: 'Bearer mcp-1' } }),
      fits as unknown as ServerResponse);
    expect(fits.statusCode).toBe(200);
    const over = new FakeRes();
    await handler(buildReq({ body: sized(MCP_MAX_BODY_BYTES + 1), headers: { authorization: 'Bearer mcp-1' } }),
      over as unknown as ServerResponse);
    expect(over.statusCode).toBe(413);
    expect(json(over)).toEqual({ error: { code: 'payload_too_large' } });
  });

  it('carries a Kitchen import of a source at its limit, escaped like the worst shipped pack', () => {
    // Measured 2026-10-28 over the 1,074 shipped packs: JSON escaping adds at most 15.7 %.
    // A source at the limit whose quotes make up that share, in a full import call with
    // the longest request_id and title, must fit, or raising one limit broke the other.
    const quotes = Math.ceil(KITCHEN_DRAFT_SOURCE_MAX_BYTES * 0.157);
    const source = '"'.repeat(quotes) + 'a'.repeat(KITCHEN_DRAFT_SOURCE_MAX_BYTES - quotes);
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
      name: 'recued_ingredient_kitchen-draft-import',
      arguments: { kind: 'pack', source, request_id: 'r'.repeat(128), title: 't'.repeat(200) },
    } });
    expect(Buffer.byteLength(source)).toBe(KITCHEN_DRAFT_SOURCE_MAX_BYTES);
    expect(Buffer.byteLength(body)).toBeGreaterThan(KITCHEN_DRAFT_SOURCE_MAX_BYTES * 1.15);
    expect(Buffer.byteLength(body)).toBeLessThanOrEqual(MCP_MAX_BODY_BYTES);
  });

  it('returns 200 + JSON-RPC response on a valid call', async () => {
    const { handler } = buildHandler();
    const res = new FakeRes();
    await handler(
      buildReq({
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
        headers: { authorization: 'Bearer mcp-1' },
      }),
      res as unknown as ServerResponse,
    );
    expect(res.statusCode).toBe(200);
    const body = json(res) as { jsonrpc: string; id: number; result: { method: string } };
    expect(body.jsonrpc).toBe('2.0');
    expect(body.result.method).toBe('tools/list');
  });

  it('accepts a matching modern protocol header and request metadata', async () => {
    const { handler } = buildHandler();
    const res = new FakeRes();
    await handler(
      buildReq({
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/list',
          params: {
            _meta: {
              'io.modelcontextprotocol/protocolVersion': '2026-07-28',
              'io.modelcontextprotocol/clientCapabilities': {},
            },
          },
        }),
        headers: {
          authorization: 'Bearer mcp-1',
          'mcp-protocol-version': '2026-07-28',
          'mcp-method': 'tools/list',
        },
      }),
      res as unknown as ServerResponse,
    );

    expect(res.statusCode).toBe(200);
  });

  it('returns HTTP 404 with -32601 for an unknown modern method', async () => {
    const { handler } = buildHandler();
    const res = new FakeRes();
    await handler(
      buildReq({
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 22,
          method: 'missing/method',
          params: {
            _meta: {
              'io.modelcontextprotocol/protocolVersion': '2026-07-28',
              'io.modelcontextprotocol/clientCapabilities': {},
            },
          },
        }),
        headers: {
          authorization: 'Bearer mcp-1',
          'mcp-protocol-version': '2026-07-28',
          'mcp-method': 'missing/method',
        },
      }),
      res as unknown as ServerResponse,
    );
    expect(res.statusCode).toBe(404);
    expect((json(res) as { error: { code: number } }).error.code).toBe(-32601);
  });

  it('rejects a mismatched browser Origin before dispatch', async () => {
    const { handler } = buildHandler();
    const res = new FakeRes();
    await handler(
      buildReq({
        headers: {
          authorization: 'Bearer mcp-1',
          host: 'mcp.example.test',
          origin: 'https://attacker.example',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      }),
      res as unknown as ServerResponse,
    );
    expect(res.statusCode).toBe(403);
  });

  it('answers 503 until the server is running, before reading a credential, and /health throughout', async () => {
    let state: LifecycleState = 'booting'; let verified = 0; let dispatched = 0;
    const handler = createMcpPortHandler({
      verifier: (tok) => { verified += 1; return tok === 'mcp-1'; },
      limiter: createRateLimiter({ capacity: 60, refill_window_ms: 60_000 }),
      dispatch: async (envelope) => {
        dispatched += 1; const msg = envelope as { id: number; method: string };
        return { jsonrpc: '2.0', id: msg.id, result: { ok: true, method: msg.method } };
      },
      per_ip_limiter: createRateLimiter({ capacity: 100_000, refill_window_ms: 60_000 }),
      lifecycle_state: () => state,
    });
    const call = async (url = '/mcp', method = 'POST'): Promise<FakeRes> => {
      const res = new FakeRes();
      await handler(buildReq({ url, method, headers: { authorization: 'Bearer mcp-1' },
        body: method === 'POST' ? JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) : '' }), res as unknown as ServerResponse);
      return res;
    };
    const starting = await call();
    expect(starting.statusCode).toBe(503); expect(starting.headers['retry-after']).toBe('1');
    expect(json(starting)).toEqual({ error: { code: 'not_ready', message: 'The server is starting; retry shortly.' } });
    expect((await call('/mcp/catalog', 'GET')).statusCode).toBe(503);
    expect((await call('/health', 'GET')).statusCode).toBe(200);
    expect({ verified, dispatched }).toEqual({ verified: 0, dispatched: 0 });
    state = 'running';
    expect((await call()).statusCode).toBe(200); expect(dispatched).toBe(1);
    state = 'draining';
    const stopping = await call();
    expect(stopping.statusCode).toBe(503); expect(json(stopping)).toMatchObject({ error: { code: 'draining' } });
    expect(dispatched).toBe(1);
  });

  it('returns HTTP 400 when modern metadata has no matching protocol header', async () => {
    const { handler } = buildHandler();
    const res = new FakeRes();
    await handler(
      buildReq({
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/list',
          params: {
            _meta: {
              'io.modelcontextprotocol/protocolVersion': '2026-07-28',
              'io.modelcontextprotocol/clientCapabilities': {},
            },
          },
        }),
        headers: { authorization: 'Bearer mcp-1' },
      }),
      res as unknown as ServerResponse,
    );

    expect(res.statusCode).toBe(400);
    expect((json(res) as { error: { code: number } }).error.code).toBe(-32020);
  });

  // Recorded 2026-10-24 from @modelcontextprotocol/sdk 1.32.2, the copy Cline
  // 3.0.73 ships: after a legacy `initialize`, every request names the revision
  // it settled on in this header, over a body with no `_meta`.
  const SDK_LEGACY_HEADERS = {
    authorization: 'Bearer mcp-1',
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': '2024-11-05',
  };

  it('accepts the legacy requests an SDK client sends after its handshake', async () => {
    const { handler } = buildHandler();
    const initialized = new FakeRes();
    await handler(
      buildReq({
        headers: SDK_LEGACY_HEADERS,
        body: '{"method":"notifications/initialized","jsonrpc":"2.0"}',
      }),
      initialized as unknown as ServerResponse,
    );
    expect(initialized.statusCode).toBe(202);

    const list = new FakeRes();
    await handler(
      buildReq({
        headers: SDK_LEGACY_HEADERS,
        body: '{"method":"tools/list","jsonrpc":"2.0","id":1}',
      }),
      list as unknown as ServerResponse,
    );
    expect(list.statusCode).toBe(200);
    expect((json(list) as { result: { method: string } }).result.method).toBe('tools/list');
  });

  it('reads every legacy-era revision in the header as legacy, not only the settled one', async () => {
    const { handler } = buildHandler();
    for (const version of ['2025-11-25', '2025-06-18', '2025-03-26']) {
      const res = new FakeRes();
      await handler(
        buildReq({
          headers: { ...SDK_LEGACY_HEADERS, 'mcp-protocol-version': version },
          body: '{"method":"tools/list","jsonrpc":"2.0","id":1}',
        }),
        res as unknown as ServerResponse,
      );
      expect(res.statusCode, version).toBe(200);
      expect((json(res) as { result: { method: string } }).result.method, version).toBe('tools/list');
    }
  });

  it('still refuses the modern revision, or an unknown one, over a body with no _meta', async () => {
    const { handler } = buildHandler();
    for (const version of ['2026-07-28', '2099-01-01']) {
      const res = new FakeRes();
      await handler(
        buildReq({
          headers: { ...SDK_LEGACY_HEADERS, 'mcp-protocol-version': version },
          body: '{"method":"tools/list","jsonrpc":"2.0","id":1}',
        }),
        res as unknown as ServerResponse,
      );
      expect(res.statusCode, version).toBe(400);
      if (version === '2026-07-28') {
        expect((json(res) as { error: { code: number } }).error.code).toBe(-32020);
      }
    }
  });

  it('returns HTTP 400 with supported versions for an unknown revision', async () => {
    const { handler } = buildHandler();
    const res = new FakeRes();
    await handler(
      buildReq({
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/list',
          params: {
            _meta: {
              'io.modelcontextprotocol/protocolVersion': '2099-01-01',
              'io.modelcontextprotocol/clientCapabilities': {},
            },
          },
        }),
        headers: {
          authorization: 'Bearer mcp-1',
          'mcp-protocol-version': '2099-01-01',
        },
      }),
      res as unknown as ServerResponse,
    );

    expect(res.statusCode).toBe(400);
    expect((json(res) as { error: { code: number; data: { supported: string[] } } }).error)
      .toMatchObject({
        code: -32022,
        data: { supported: ['2026-07-28', '2025-11-25', '2025-06-18', '2024-11-05'] },
      });
  });

  it('returns HTTP 400 when modern method routing headers are missing', async () => {
    const { handler } = buildHandler();
    const res = new FakeRes();
    await handler(
      buildReq({
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 5,
          method: 'tools/list',
          params: {
            _meta: {
              'io.modelcontextprotocol/protocolVersion': '2026-07-28',
              'io.modelcontextprotocol/clientCapabilities': {},
            },
          },
        }),
        headers: {
          authorization: 'Bearer mcp-1',
          'mcp-protocol-version': '2026-07-28',
        },
      }),
      res as unknown as ServerResponse,
    );

    expect(res.statusCode).toBe(400);
    expect((json(res) as { error: { code: number } }).error.code).toBe(-32020);
  });

  it('validates the modern Mcp-Name header against tools/call params', async () => {
    const { handler } = buildHandler();
    const res = new FakeRes();
    await handler(
      buildReq({
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 6,
          method: 'tools/call',
          params: {
            name: 'search',
            arguments: {},
            _meta: {
              'io.modelcontextprotocol/protocolVersion': '2026-07-28',
              'io.modelcontextprotocol/clientCapabilities': {},
            },
          },
        }),
        headers: {
          authorization: 'Bearer mcp-1',
          'mcp-protocol-version': '2026-07-28',
          'mcp-method': 'tools/call',
          'mcp-name': 'wrong-tool',
        },
      }),
      res as unknown as ServerResponse,
    );

    expect(res.statusCode).toBe(400);
    expect((json(res) as { error: { code: number } }).error.code).toBe(-32020);
  });

  it('decodes a base64-sentinel Mcp-Name before comparing it to the body', async () => {
    // The spec requires servers to DECODE an encoded `Mcp-Name` before
    // comparing it to the body value. Comparing our own re-encoded form
    // instead rejects any conforming client whose encoding choice differs
    // from ours — the value below is plain ASCII, so Recued would not encode
    // it, but a client is free to.
    const { handler } = buildHandler();
    const res = new FakeRes();
    await handler(
      buildReq({
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 7,
          method: 'tools/call',
          params: {
            name: 'get_weather',
            arguments: {},
            _meta: {
              'io.modelcontextprotocol/protocolVersion': '2026-07-28',
              'io.modelcontextprotocol/clientCapabilities': {},
            },
          },
        }),
        headers: {
          authorization: 'Bearer mcp-1',
          'mcp-protocol-version': '2026-07-28',
          'mcp-method': 'tools/call',
          'mcp-name': '=?base64?Z2V0X3dlYXRoZXI=?=',
        },
      }),
      res as unknown as ServerResponse,
    );

    expect(res.statusCode).toBe(200);
  });

  it('still rejects an encoded Mcp-Name that decodes to the wrong tool', async () => {
    const { handler } = buildHandler();
    const res = new FakeRes();
    await handler(
      buildReq({
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 8,
          method: 'tools/call',
          params: {
            name: 'get_weather',
            arguments: {},
            _meta: {
              'io.modelcontextprotocol/protocolVersion': '2026-07-28',
              'io.modelcontextprotocol/clientCapabilities': {},
            },
          },
        }),
        headers: {
          authorization: 'Bearer mcp-1',
          'mcp-protocol-version': '2026-07-28',
          'mcp-method': 'tools/call',
          // base64 of 'delete_everything'
          'mcp-name': '=?base64?ZGVsZXRlX2V2ZXJ5dGhpbmc=?=',
        },
      }),
      res as unknown as ServerResponse,
    );

    expect(res.statusCode).toBe(400);
    expect((json(res) as { error: { code: number } }).error.code).toBe(-32020);
  });

  it('400s a modern request missing the required clientCapabilities', async () => {
    // `clientCapabilities` is REQUIRED per request; the spec is explicit that
    // on HTTP the malformed-request status MUST be 400. This returned 200
    // beside the -32602 body, which a dual-era client never inspects — it only
    // reads bodies on a 4xx.
    const { handler } = buildHandler();
    const res = new FakeRes();
    await handler(
      buildReq({
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 9,
          method: 'tools/list',
          params: {
            _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' },
          },
        }),
        headers: {
          authorization: 'Bearer mcp-1',
          'mcp-protocol-version': '2026-07-28',
          'mcp-method': 'tools/list',
        },
      }),
      res as unknown as ServerResponse,
    );

    expect(res.statusCode).toBe(400);
    expect((json(res) as { error: { code: number } }).error.code).toBe(-32602);
  });

  it('400s a protocol error the DISPATCHER raised, not just ones it caught', async () => {
    // A legacy-shaped request (no header, no _meta) skips this door's own
    // validation entirely, so an UnsupportedProtocolVersionError from the
    // dispatcher used to ride out on a 200. The HTTP status for a
    // protocol-defined error is the transport's obligation either way.
    let t = 0;
    const handler = createMcpPortHandler({
      verifier: (tok) => tok === 'mcp-1',
      limiter: createRateLimiter({ capacity: 60, refill_window_ms: 60_000, now: () => t }),
      per_ip_limiter: createRateLimiter({ capacity: 1000, refill_window_ms: 60_000, now: () => t }),
      dispatch: async (envelope) => ({
        jsonrpc: '2.0',
        id: (envelope as { id?: number }).id,
        error: {
          code: -32022,
          message: 'server/discover requires modern MCP request metadata.',
          data: { supported: ['2026-07-28', '2024-11-05'] },
        },
      }),
    });
    const res = new FakeRes();
    await handler(
      buildReq({
        body: JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'server/discover' }),
        headers: { authorization: 'Bearer mcp-1' },
      }),
      res as unknown as ServerResponse,
    );

    expect(res.statusCode).toBe(400);
    expect((json(res) as { error: { code: number } }).error.code).toBe(-32022);
  });

  it('returns 202 on accepted JSON-RPC notifications (no id)', async () => {
    const { handler } = buildHandler();
    const res = new FakeRes();
    await handler(
      buildReq({
        body: JSON.stringify({ jsonrpc: '2.0', method: 'cancel' }),
        headers: { authorization: 'Bearer mcp-1' },
      }),
      res as unknown as ServerResponse,
    );
    expect(res.statusCode).toBe(202);
  });

  it('returns 401 when bearer is missing', async () => {
    const { handler } = buildHandler();
    const res = new FakeRes();
    await handler(
      buildReq({ body: '{}' }),
      res as unknown as ServerResponse,
    );
    expect(res.statusCode).toBe(401);
  });

  it('returns 401 when bearer is invalid', async () => {
    const { handler } = buildHandler();
    const res = new FakeRes();
    await handler(
      buildReq({ body: '{}', headers: { authorization: 'Bearer wrong' } }),
      res as unknown as ServerResponse,
    );
    expect(res.statusCode).toBe(401);
  });

  it('opens the legacy 2024 HTTP+SSE endpoint on GET', async () => {
    const { handler } = buildHandler();
    const res = new FakeRes();
    await handler(
      buildReq({ method: 'GET', headers: { authorization: 'Bearer mcp-1' } }),
      res as unknown as ServerResponse,
    );
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/event-stream');
    expect(res.body).toMatch(/^event: endpoint\ndata: \/mcp\?sessionId=/);
  });

  it('delivers legacy POST responses on the authenticated SSE session', async () => {
    const { handler } = buildHandler();
    const stream = new FakeRes();
    await handler(
      buildReq({ method: 'GET', headers: { authorization: 'Bearer mcp-1' } }),
      stream as unknown as ServerResponse,
    );
    const endpoint = /data: ([^\n]+)/.exec(stream.body ?? '')?.[1];
    expect(endpoint).toBeTruthy();

    const post = new FakeRes();
    await handler(
      buildReq({
        url: endpoint,
        headers: { authorization: 'Bearer mcp-1' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'initialize' }),
      }),
      post as unknown as ServerResponse,
    );
    expect(post.statusCode).toBe(202);
    expect(stream.body).toContain('event: message');
    expect(stream.body).toContain('"id":9');
  });

  it('delivers the SSE posts of an SDK client, which name the settled revision', async () => {
    const { handler } = buildHandler();
    const stream = new FakeRes();
    await handler(
      buildReq({ method: 'GET', headers: { authorization: 'Bearer mcp-1', accept: 'text/event-stream' } }),
      stream as unknown as ServerResponse,
    );
    const endpoint = /data: ([^\n]+)/.exec(stream.body ?? '')?.[1];
    expect(endpoint).toBeTruthy();

    const post = new FakeRes();
    await handler(
      buildReq({
        url: endpoint,
        headers: { ...SDK_LEGACY_HEADERS, accept: '*/*' },
        body: '{"method":"tools/list","jsonrpc":"2.0","id":1}',
      }),
      post as unknown as ServerResponse,
    );
    expect(post.statusCode).toBe(202);
    expect(stream.body).toContain('"result":{"ok":true,"method":"tools/list"}');
  });

  // The `GET` a Streamable HTTP client opens as its optional server stream is
  // answered with a legacy session it never posts to. Recorded from the same
  // SDK: it opens one right after `notifications/initialized`.
  const openLegacyStream = async (
    handler: ReturnType<typeof createMcpPortHandler>,
  ): Promise<FakeRes> => {
    const stream = new FakeRes();
    await handler(
      buildReq({
        method: 'GET',
        headers: { authorization: 'Bearer mcp-1', accept: 'text/event-stream' },
      }),
      stream as unknown as ServerResponse,
    );
    return stream;
  };

  it('frees the slot of a legacy SSE session that has carried no request, once it is idle', async () => {
    const { handler, advance } = buildHandler();
    for (let n = 0; n < MCP_MAX_LEGACY_SSE_SESSIONS_PER_TOKEN; n++) {
      expect((await openLegacyStream(handler)).statusCode).toBe(200);
    }
    // Inside the window they still hold their slots: a legacy client takes a
    // moment to post `initialize`.
    expect((await openLegacyStream(handler)).statusCode).toBe(503);

    advance(MCP_LEGACY_SSE_IDLE_AFTER_MS);
    const legacy = await openLegacyStream(handler);
    expect(legacy.statusCode).toBe(200);
    expect(legacy.body).toMatch(/^event: endpoint\ndata: \/mcp\?sessionId=/);
  });

  it('keeps the slot of a legacy SSE session that has carried a request', async () => {
    const { handler, advance } = buildHandler();
    for (let n = 0; n < MCP_MAX_LEGACY_SSE_SESSIONS_PER_TOKEN; n++) {
      const stream = await openLegacyStream(handler);
      const endpoint = /data: ([^\n]+)/.exec(stream.body ?? '')?.[1];
      const post = new FakeRes();
      await handler(
        buildReq({
          url: endpoint,
          headers: { authorization: 'Bearer mcp-1' },
          body: JSON.stringify({ jsonrpc: '2.0', id: n, method: 'initialize' }),
        }),
        post as unknown as ServerResponse,
      );
      expect(post.statusCode).toBe(202);
    }

    advance(MCP_LEGACY_SSE_IDLE_AFTER_MS);
    expect((await openLegacyStream(handler)).statusCode).toBe(503);
  });

  it("closes a key's oldest idle legacy session to make room past the idle ceiling", async () => {
    const { handler, advance } = buildHandler();
    const idle: FakeRes[] = [];
    for (let n = 1; n <= MCP_MAX_IDLE_LEGACY_SSE_SESSIONS_PER_TOKEN; n++) {
      idle.push(await openLegacyStream(handler));
      // Only a full key's worth of fresh sessions at a time can be open.
      if (n % MCP_MAX_LEGACY_SSE_SESSIONS_PER_TOKEN === 0) advance(MCP_LEGACY_SSE_IDLE_AFTER_MS);
    }
    advance(MCP_LEGACY_SSE_IDLE_AFTER_MS);
    expect(idle.every((stream) => stream.statusCode === 200 && !stream.writableEnded)).toBe(true);

    expect((await openLegacyStream(handler)).statusCode).toBe(200);
    expect(idle[0]!.writableEnded).toBe(true);
    expect(idle.slice(1).some((stream) => stream.writableEnded)).toBe(false);
  });

  /** ⛔ D-411 — a 2025-era stream can resume (MCP's `Last-Event-ID`): the port is
   *  handed the id the client heard last, the stream's opening carries the port's
   *  cursor, and each frame its own id, so a notice sent while the client was away
   *  is told when it comes back instead of lost. */
  it('hands the port Last-Event-ID, puts its cursor on the endpoint event and an id on each frame', async () => {
    let handed: string | undefined;
    let later: ((frame: { jsonrpc: '2.0'; method: string; params?: Record<string, unknown> }, eventId?: string) => void) | undefined;
    const handler = createMcpPortHandler({
      verifier: (tok) => tok === 'mcp-1',
      limiter: createRateLimiter({ capacity: 60, refill_window_ms: 60_000 }),
      per_ip_limiter: createRateLimiter({ capacity: 100_000, refill_window_ms: 60_000 }),
      dispatch: async () => null,
      subscriptions: {
        open: async () => { throw new Error('not used'); },
        openLegacy: (input) => {
          handed = input.lastEventId;
          // Sent while the port opens: it must still follow the endpoint event.
          input.send({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
          later = input.send;
          return { close: () => undefined, cursor: 'r1.5' };
        },
      },
    });
    const res = new FakeRes();
    await handler(
      buildReq({
        method: 'GET',
        headers: { authorization: 'Bearer mcp-1', accept: 'text/event-stream', 'last-event-id': 'r1.1.2.mcpact_x' },
      }),
      res as unknown as ServerResponse,
    );
    later!({ jsonrpc: '2.0', method: 'notifications/recued/action-status', params: { action_ref: 'mcpact_x' } }, 'r1.9.3.mcpact_x');
    // An id that could break the stream is never written.
    later!({ jsonrpc: '2.0', method: 'notifications/recued/action-status', params: {} }, 'r1.9\nevent: forged');
    expect(handed).toBe('r1.1.2.mcpact_x');
    const events = (res.body ?? '').split('\n\n').filter(Boolean);
    expect(events[0]).toMatch(/^id: r1\.5\nevent: endpoint\ndata: \/mcp\?sessionId=/);
    expect(events[1]).toBe('event: message\ndata: {"jsonrpc":"2.0","method":"notifications/tools/list_changed"}');
    expect(events[2]).toBe('id: r1.9.3.mcpact_x\nevent: message\ndata: {"jsonrpc":"2.0","method":"notifications/recued/action-status","params":{"action_ref":"mcpact_x"}}');
    expect(events[3]).toBe('event: message\ndata: {"jsonrpc":"2.0","method":"notifications/recued/action-status","params":{}}');
    expect(res.body).not.toContain('forged');
  });

  it('returns 405 on unsupported methods', async () => {
    const { handler } = buildHandler();
    const res = new FakeRes();
    await handler(
      buildReq({ method: 'PATCH', headers: { authorization: 'Bearer mcp-1' } }),
      res as unknown as ServerResponse,
    );
    expect(res.statusCode).toBe(405);
  });

  it('returns 200 on /health without auth', async () => {
    const { handler } = buildHandler();
    const res = new FakeRes();
    await handler(
      buildReq({ url: '/health', method: 'GET' }),
      res as unknown as ServerResponse,
    );
    expect(res.statusCode).toBe(200);
  });

  it('returns 400 on invalid JSON', async () => {
    const { handler } = buildHandler();
    const res = new FakeRes();
    await handler(
      buildReq({
        body: 'not-json',
        headers: { authorization: 'Bearer mcp-1' },
      }),
      res as unknown as ServerResponse,
    );
    expect(res.statusCode).toBe(400);
    expect((json(res) as { error: { code: string } }).error.code).toBe('invalid_json');
  });

  // Codex P2 #1 fold — unknown subpaths under the role's prefix
  // (`/mcp/typo`, `/mcp/foo/bar`) reach the handler via the path
  // router's prefix match. They MUST 404 BEFORE auth so probes
  // can't fingerprint the role surface via 401/405 leakage.
  it.each([
    ['POST /mcp/typo', 'POST', '/mcp/typo'],
    ['GET /mcp/typo', 'GET', '/mcp/typo'],
    ['POST /mcp/foo/bar', 'POST', '/mcp/foo/bar'],
    ['POST /mcp/catalog (no GET, valid bearer)', 'POST', '/mcp/catalog'],
  ])('returns 404 on unknown subpath BEFORE auth: %s', async (_label, method, url) => {
    const { handler } = buildHandler();
    const res = new FakeRes();
    await handler(
      buildReq({
        method,
        url,
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
        headers: { authorization: 'Bearer mcp-1' },
      }),
      res as unknown as ServerResponse,
    );
    expect(res.statusCode).toBe(404);
    const body = JSON.parse(res.body ?? 'null') as { error: { code: string } };
    expect(body.error.code).toBe('not_found');
  });

  it('rejects unknown subpath without bearer (no fingerprint via 401)', async () => {
    const { handler } = buildHandler();
    const res = new FakeRes();
    await handler(
      buildReq({ method: 'POST', url: '/mcp/typo', body: '{}' }),
      res as unknown as ServerResponse,
    );
    expect(res.statusCode).toBe(404);
  });

  // SSRF/DoS hardening — the cli/client-token verifier runs a full Argon2id
  // hash on EVERY attempt (constant-time discipline), so a token-unknown
  // flood would force unbounded CPU/RAM work. The per-IP pre-auth throttle
  // sits BEFORE the verifier and caps that. Mutation-verify: once the per-IP
  // budget is spent, further requests 429 WITHOUT the verifier running.
  it('per-IP throttle 429s BEFORE the verifier runs (bounds the Argon2id flood)', async () => {
    let t = 0;
    let verifierCalls = 0;
    const perIp = createRateLimiter({ capacity: 2, refill_window_ms: 60_000, now: () => t });
    const handler = createMcpPortHandler({
      verifier: () => { verifierCalls += 1; return false; }, // every bearer "unknown"
      limiter: createRateLimiter({ capacity: 60, refill_window_ms: 60_000, now: () => t }),
      dispatch: async () => null,
      per_ip_limiter: perIp,
    });
    const fire = async (): Promise<number> => {
      const res = new FakeRes();
      await handler(
        buildReq({ body: '{}', headers: { authorization: 'Bearer unknown-flood' } }),
        res as unknown as ServerResponse,
      );
      return res.statusCode;
    };
    // capacity 2 → first two reach the verifier (401 invalid); third is
    // refused at the IP gate (429) and never touches the verifier.
    expect(await fire()).toBe(401);
    expect(await fire()).toBe(401);
    expect(await fire()).toBe(429);
    expect(verifierCalls).toBe(2);
  });

  it('bounds concurrent memory-hard bearer verifications across source IPs', async () => {
    const gates = [deferred<boolean>(), deferred<boolean>()];
    let verifierCalls = 0;
    const handler = createMcpPortHandler({
      verifier: () => gates[verifierCalls++]!.promise,
      limiter: createRateLimiter({ capacity: 100, refill_window_ms: 60_000 }),
      per_ip_limiter: createRateLimiter({ capacity: 100, refill_window_ms: 60_000 }),
      dispatch: async () => null,
      max_concurrent_verifications: 2,
    });
    const fire = (token: string) => {
      const res = new FakeRes();
      const pending = handler(
        buildReq({ body: '{}', headers: { authorization: `Bearer ${token}` } }),
        res as unknown as ServerResponse,
      );
      return { pending, res };
    };

    const first = fire('one');
    const second = fire('two');
    await flush();
    const refused = fire('three');
    await refused.pending;
    expect(refused.res.statusCode).toBe(503);
    expect((json(refused.res) as { error: { code: string } }).error.code)
      .toBe('mcp_overloaded');
    expect(verifierCalls).toBe(2);

    gates[0].resolve(false);
    gates[1].resolve(false);
    await Promise.all([first.pending, second.pending]);
  });

  it('bounds retained dispatches globally and per bearer, then releases slots', async () => {
    const dispatchGates = [deferred<unknown>(), deferred<unknown>(), deferred<unknown>()];
    let dispatchCalls = 0;
    const handler = createMcpPortHandler({
      verifier: () => true,
      limiter: createRateLimiter({ capacity: 100, refill_window_ms: 60_000 }),
      per_ip_limiter: createRateLimiter({ capacity: 100, refill_window_ms: 60_000 }),
      dispatch: () => dispatchGates[dispatchCalls++]!.promise,
      max_in_flight_global: 2,
      max_in_flight_per_token: 1,
    });
    const fire = (token: string, id: number) => {
      const res = new FakeRes();
      const pending = handler(
        buildReq({
          body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call' }),
          headers: { authorization: `Bearer ${token}` },
        }),
        res as unknown as ServerResponse,
      );
      return { pending, res };
    };

    const first = fire('token-a', 1);
    await flush();
    const sameToken = fire('token-a', 2);
    await sameToken.pending;
    expect(sameToken.res.statusCode).toBe(503);

    const second = fire('token-b', 3);
    await flush();
    const globalOverflow = fire('token-c', 4);
    await globalOverflow.pending;
    expect(globalOverflow.res.statusCode).toBe(503);
    expect(dispatchCalls).toBe(2);

    dispatchGates[0].resolve({ jsonrpc: '2.0', id: 1, result: {} });
    await first.pending;
    const admittedAfterRelease = fire('token-c', 5);
    await flush();
    expect(dispatchCalls).toBe(3);
    dispatchGates[1].resolve({ jsonrpc: '2.0', id: 3, result: {} });
    dispatchGates[2].resolve({ jsonrpc: '2.0', id: 5, result: {} });
    await Promise.all([second.pending, admittedAfterRelease.pending]);
    expect(admittedAfterRelease.res.statusCode).toBe(200);
  });

  it('enforces a verified bearer authored tier below the transport ceiling', async () => {
    const dispatchGates = [deferred<unknown>(), deferred<unknown>()];
    let dispatchCalls = 0;
    const resolvedTokens: string[] = [];
    const handler = createMcpPortHandler({
      verifier: () => true,
      limiter: createRateLimiter({ capacity: 100, refill_window_ms: 60_000 }),
      per_ip_limiter: createRateLimiter({ capacity: 100, refill_window_ms: 60_000 }),
      dispatch: () => dispatchGates[dispatchCalls++]!.promise,
      max_in_flight_per_token: 10,
      resolve_concurrency_limit: (token) => {
        resolvedTokens.push(token);
        return 1;
      },
    });
    const fire = (id: number) => {
      const res = new FakeRes();
      const pending = handler(
        buildReq({
          body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call' }),
          headers: { authorization: 'Bearer tiered-token' },
        }),
        res as unknown as ServerResponse,
      );
      return { pending, res };
    };

    const first = fire(1);
    await flush();
    const overflow = fire(2);
    await flush();
    // Settle both possible dispatch branches before asserting so reverting the
    // authored-tier guard produces a prompt red, not an orphaned hung promise.
    dispatchGates[0].resolve({ jsonrpc: '2.0', id: 1, result: {} });
    dispatchGates[1].resolve({ jsonrpc: '2.0', id: 2, result: {} });
    await Promise.all([first.pending, overflow.pending]);
    expect(overflow.res.statusCode).toBe(503);
    expect(dispatchCalls).toBe(1);

    const afterRelease = fire(3);
    await afterRelease.pending;
    expect(dispatchCalls).toBe(2);
    expect(afterRelease.res.statusCode).toBe(200);
    expect(resolvedTokens).toEqual([
      'tiered-token',
      'tiered-token',
      'tiered-token',
    ]);
  });

  it('publishes conservative default concurrency ceilings', () => {
    expect(MCP_MAX_CONCURRENT_VERIFICATIONS).toBe(8);
    expect(MCP_MAX_IN_FLIGHT_GLOBAL).toBe(64);
    expect(MCP_MAX_IN_FLIGHT_PER_TOKEN).toBe(16);
  });

  it('keys the per-token limiter on a hash, never the plaintext bearer', async () => {
    const seenKeys: string[] = [];
    const recordingLimiter: RateLimiter = {
      consume: (key) => { seenKeys.push(key); return { allowed: true, remaining: 59, reset_at: 0 }; },
      reset: () => {},
      clear: () => {},
    };
    const handler = createMcpPortHandler({
      verifier: (tok) => tok === 'mcp-secret-bearer',
      limiter: recordingLimiter,
      dispatch: async () => ({ jsonrpc: '2.0', id: 1, result: { ok: true } }),
    });
    const res = new FakeRes();
    await handler(
      buildReq({
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
        headers: { authorization: 'Bearer mcp-secret-bearer' },
      }),
      res as unknown as ServerResponse,
    );
    expect(res.statusCode).toBe(200);
    // The per-token limiter key must not retain the plaintext bearer.
    expect(seenKeys.some((k) => k.includes('mcp-secret-bearer'))).toBe(false);
    expect(seenKeys.some((k) => k.startsWith('mcp:'))).toBe(true);
  });

  it('emits 429 after 60 calls inside the window', async () => {
    const { handler } = buildHandler({ capacity: 60 });
    for (let i = 0; i < 60; i += 1) {
      const res = new FakeRes();
      await handler(
        buildReq({
          body: JSON.stringify({ jsonrpc: '2.0', id: i, method: 'tools/list' }),
          headers: { authorization: 'Bearer mcp-1' },
        }),
        res as unknown as ServerResponse,
      );
      expect(res.statusCode).toBe(200);
    }
    const res = new FakeRes();
    await handler(
      buildReq({
        body: JSON.stringify({ jsonrpc: '2.0', id: 61, method: 'tools/list' }),
        headers: { authorization: 'Bearer mcp-1' },
      }),
      res as unknown as ServerResponse,
    );
    expect(res.statusCode).toBe(429);
    expect(res.getHeader('retry-after')).toBeDefined();
  });
});

describe('how often a program may ask', () => {
  const HERE = { remoteAddress: '127.0.0.1', localAddress: '127.0.0.1' };
  const ELSEWHERE = { remoteAddress: '192.168.1.9', localAddress: '192.168.1.20' };
  /** Two keys anybody can look up, `door-1` and `door-2`, and one whose check is costly, `owner-1`. */
  const door = ({ told = true, remote }: { told?: boolean; remote?: number } = {}) => {
    let t = 0;
    const checked: string[] = [];
    const per = (capacity: number, refill_window_ms: number) => createRateLimiter({ capacity, refill_window_ms, now: () => t });
    const handler = createMcpPortHandler({
      verifier: (token) => { checked.push(token); return /-\d$/.test(token); },
      dispatch: async () => ({ jsonrpc: '2.0', id: 1, result: {} }),
      limiter: per(600, 60_000),
      ...(remote === undefined ? {} : { remote_limiter: per(remote, 60_000) }),
      per_ip_limiter: per(MCP_PER_IP_BURST, 10_000),
      ...(told ? { cheap_to_verify: (token: string) => token.startsWith('door-') } : {}),
    });
    const ask = async (key: string | null, socket: typeof HERE, headers: Record<string, string> = {}): Promise<FakeRes> => {
      const res = new FakeRes();
      await handler(buildReq({ body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}', socket,
        headers: { ...(key === null ? {} : { authorization: `Bearer ${key}` }), ...headers } }), res as unknown as ServerResponse);
      return res;
    };
    /** How many of `n` calls made at the same moment are answered, and how the first one refused is. */
    const answered = async (n: number, ...call: Parameters<typeof ask>): Promise<{ answered: number; refused?: number }> => {
      let count = 0, refused: number | undefined;
      for (let i = 0; i < n; i += 1) { const { statusCode } = await ask(...call); if (statusCode === 200) count += 1; else refused ??= statusCode; }
      return { answered: count, ...(refused === undefined ? {} : { refused }) };
    };
    return { ask, answered, checked, pass: (seconds: number) => { t += seconds * 1000; } };
  };
  /** On this computer, on another one, and behind a proxy on this one. */
  const ANYWHERE = [[HERE, {}], [ELSEWHERE, {}], [HERE, { 'x-forwarded-for': '203.0.113.9' }]] as const;

  it('is one limit for each key, wherever it runs, with nothing asked of its address', async () => {
    for (const [socket, headers] of ANYWHERE) {
      const { answered, ask, pass } = door();
      expect(await answered(650, 'door-1', socket, headers)).toEqual({ answered: 600, refused: 429 });
      expect((await ask('door-1', socket, headers)).headers['ratelimit-policy']).toBe('"key";q=600;w=60');
      // Another key has its own, and this one has ten more a second later.
      expect(await answered(100, 'door-2', socket, headers)).toEqual({ answered: 100 });
      pass(1);
      expect(await answered(12, 'door-1', socket, headers)).toEqual({ answered: 10, refused: 429 });
    }
  });

  it('may be another number for those from elsewhere, also through a proxy on this computer, and is counted apart', async () => {
    const { answered, ask } = door({ remote: 30 });
    for (const [key, socket, headers] of [['door-1', ELSEWHERE, {}], ['door-2', HERE, { 'x-forwarded-for': '203.0.113.9' }]] as const) {
      expect(await answered(40, key, socket, headers)).toEqual({ answered: 30, refused: 429 });
      expect((await ask(key, socket, headers)).headers['ratelimit-policy']).toBe('"key";q=30;w=60');
      expect(await answered(600, key, HERE), 'and nothing of it is taken from the program here').toEqual({ answered: 600 });
    }
    expect((await ask('door-1', HERE)).headers['ratelimit-policy']).toBe('"key";q=600;w=60');
  });

  it('⛔ a key whose check is costly, or none at all, is asked for by its address first, wherever it comes from', async () => {
    for (const [socket, headers] of ANYWHERE) {
      const { answered, ask, checked } = door();
      expect(await answered(25, 'owner-1', socket, headers)).toEqual({ answered: 20, refused: 429 });
      expect(checked, 'and none of the refused ones was checked').toHaveLength(20);
      expect((await ask('owner-1', socket, headers)).headers['ratelimit-policy']).toBe('"address";q=20;w=10, "key";q=600;w=60');
      expect((await ask(null, socket, headers)).statusCode).toBe(429);
      // Whoever has a key that is cheap to check goes on meanwhile, from the same address.
      expect((await ask('door-1', socket, headers)).statusCode).toBe(200);
      // Nobody said which keys are cheap: then none is.
      expect(await door({ told: false }).answered(25, 'door-1', socket, headers)).toEqual({ answered: 20, refused: 429 });
    }
  });

  it('a key nobody has is refused as before', async () => {
    const { ask } = door();
    for (const [socket, headers] of ANYWHERE) expect((await ask('door-x', socket, headers)).statusCode).toBe(401);
  });
});
