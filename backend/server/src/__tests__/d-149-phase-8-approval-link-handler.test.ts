/** D-149 P8 § A.5.5 — approval_link GET + POST integration tests.
 *
 *  Covers:
 *    - Token-less GET returns 401.
 *    - Authorized GET renders the consent form HTML with security headers
 *      (CSP / no-store / X-Frame-Options DENY / Referrer-Policy
 *      no-referrer / X-Content-Type-Options nosniff).
 *    - User-only fields (counterparty_aliases / private_notes /
 *      target_id) ABSENT from rendered HTML
 *      (no-leak invariant).
 *    - POST consume with valid form persists the consumed row +
 *      flips `consumed_at`.
 *    - Second POST returns the already-consumed page (single-use
 *      enforcement per Must Hold I-11).
 *    - POST rejects stale / missing form_nonce.
 *    - POST rejects mismatched Origin.
 *    - POST rejects email-match constraint failure with 400.
 *    - POST returns 405 for non-(GET|POST) methods.
 *    - Per-action-kind workflows: pick_time / confirm_attendance /
 *      approve_wording / answer_question / upload_doc.
 */

import Database from 'better-sqlite3';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import type { ApprovalLinkConfig } from '@recued/contracts';
import { ensureReceptionSchema } from '../storage/reception-store.js';
import { createPublicEndpointRegistryStore } from '../storage/public-endpoint-registry-store.js';
import { createReceptionApprovalIntentStore } from '../storage/reception-approval-store.js';
import { createReceptionRateLimiter } from '../ports/reception/rate-limiter.js';
import { createReceptionRegistryCache } from '../ports/reception/registry-cache.js';
import { createReceptionPortHandler } from '../ports/reception/handler.js';
import { buildShareUrl } from '../ports/reception/token-primitives.js';
import {
  computeBearerHmac,
  deriveReceptionPepper,
} from '../ports/reception/server-secret-pepper.js';
import { createInMemoryApprovalLinkNonceStore } from '../ports/reception/handlers/approval-link.js';
import {
  deriveApprovalIntentPiiKeyFromSubDek,
  openApprovalIntentPiiField,
} from '../ports/reception/approval-pii.js';
import type { AuditLogStore } from '@recued/storage';

const NOW = 1_700_000_000_000;
const SUB_DEK = new Uint8Array(32).fill(0x6f);
const PEPPER = deriveReceptionPepper(Buffer.alloc(32, 0xa2));
const DAY = 24 * 60 * 60 * 1000;

const fakeAudit = (): AuditLogStore & { calls: Array<unknown> } => {
  const calls: Array<unknown> = [];
  return {
    logActivity: async (input: unknown) => {
      calls.push(input);
      return undefined;
    },
    listActivity: async () => [],
    listAgentAccess: async () => [],
    listProvenanceLinks: async () => [],
    timeline: async () => [],
    bumpInsightSnapshotIfDifferent: async () => null,
    queryRecipeInsight: async () => null,
    calls,
  } as unknown as AuditLogStore & { calls: Array<unknown> };
};

const buildEnv = () => {
  const db = new Database(':memory:');
  ensureReceptionSchema(db);
  const store = createPublicEndpointRegistryStore(db);
  const cache = createReceptionRegistryCache();
  const limiter = createReceptionRateLimiter({ db });
  const intentStore = createReceptionApprovalIntentStore(db);
  const nonce = createInMemoryApprovalLinkNonceStore();
  return { db, store, cache, limiter, intentStore, nonce };
};

const baseConfig: ApprovalLinkConfig = {
  display_name: 'Mary',
  action_kind: 'pick_time',
  prompt: 'Pick a time that works for you.',
  context_raw: {
    summary: 'Meeting about Q3 launch.',
    counterparty_aliases: ['Bob the Vendor — secret alias'],
    private_notes: ['INTERNAL: vendor flagged by legal'],
  },
  options: [
    { id: 'opt_a', label: '9am Mon' },
    { id: 'opt_b', label: '2pm Tue' },
  ],
  visitor_field_constraints: { name: 'required', email: 'required' },
  expiry_days: 7,
  on_action: {
    target_id: 'proposal_super_secret_internal_id',
    on_approve_action: 'mark_resolved',
  },
};

const insertEndpoint = (
  env: ReturnType<typeof buildEnv>,
  bearer: string,
  config: ApprovalLinkConfig = baseConfig,
) => {
  const endpoint_id = 'ep-approve-1';
  env.store.create({
    endpoint_id,
    kind: 'approval_link',
    packet_declaration: {
      packet_kind: 'approval_link_packet',
      source_query_ref: {
        kind: 'reception_approval_intent',
        intent_id: endpoint_id,
      },
    },
    bearer_secret_hmac: computeBearerHmac(bearer, PEPPER),
    created_at: NOW - DAY,
    created_by_client_id: 'inst-1',
    expires_at: null,
    long_lived_acknowledged_at: NOW - DAY,
    metadata: config as unknown as Record<string, unknown>,
  });
  env.store.enable(endpoint_id, NOW);
  env.intentStore.create({
    intent_id: endpoint_id,
    endpoint_id,
    action_kind: config.action_kind,
    target_id: config.on_action.target_id,
  });
  return endpoint_id;
};

const fakeReq = (
  method: string,
  url: string,
  body?: string,
  headers?: Record<string, string>,
): IncomingMessage => {
  const socket = new Socket();
  Object.defineProperty(socket, 'remoteAddress', { value: '203.0.113.8' });
  const req = new IncomingMessage(socket);
  req.method = method;
  req.url = url;
  Object.assign(req.headers, headers ?? {});
  if (body !== undefined) {
    setImmediate(() => {
      req.emit('data', Buffer.from(body, 'utf8'));
      req.emit('end');
    });
  }
  return req;
};

const fakeRes = () => {
  const bodyChunks: Array<string | Buffer> = [];
  const headers: Record<string, string> = {};
  const res = {
    statusCode: 200,
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
    getHeader(name: string) {
      return headers[name.toLowerCase()];
    },
    end(body?: string | Buffer) {
      if (body !== undefined) bodyChunks.push(body);
    },
    write(body: string | Buffer) {
      bodyChunks.push(body);
    },
    get body(): string {
      return bodyChunks
        .map((c) => (typeof c === 'string' ? c : c.toString('utf8')))
        .join('');
    },
    get status(): number {
      return res.statusCode;
    },
  } as unknown as ServerResponse & { status: number; body: string };
  return res;
};

const buildHandler = (env: ReturnType<typeof buildEnv>, audit?: AuditLogStore, trustForwardedProto?: boolean,
  runtime: { now?: () => number } = {}) =>
  createReceptionPortHandler({
    getStore: () => env.store,
    getCache: () => env.cache,
    getRateLimiter: () => env.limiter,
    getPepper: () => PEPPER,
    now: runtime.now ?? (() => NOW),
    ...(trustForwardedProto === undefined ? {} : { trustForwardedProto }),
    getApprovalIntentStore: () => env.intentStore,
    getApprovalLinkNonceStore: () => env.nonce,
    getApprovalIntentPiiKey: () => deriveApprovalIntentPiiKeyFromSubDek(SUB_DEK),
    auditLog: audit ?? fakeAudit(),
  });

const formUrlencode = (fields: Record<string, string>): string =>
  new URLSearchParams(fields).toString();

describe('approval authority at the consume boundary', () => {
  const headers = { host: 'mary.recued.cloud', origin: 'http://mary.recued.cloud',
    'content-type': 'application/x-www-form-urlencoded' };
  const url = '/reception/approve/ep-approve-1?t=goodbearer';
  const body = (env: ReturnType<typeof buildEnv>) => formUrlencode({
    form_nonce: env.nonce.issue('ep-approve-1', NOW), visitor_name: 'Bob',
    visitor_email: 'bob@example.com', option_id: 'opt_a',
  });

  it.each(['revoke', 'disable', 'expire', 'rotate'] as const)('%s during body delivery refuses the response without consuming the intent', async change => {
    const env = buildEnv();
    try {
      insertEndpoint(env, 'goodbearer');
      env.store.extend({ endpoint_id: 'ep-approve-1', new_expires_at: NOW + 1_000, now: NOW });
      let now = NOW;
      const audit = fakeAudit(), handler = buildHandler(env, audit, undefined, { now: () => now });
      const req = fakeReq('POST', url, undefined, headers), res = fakeRes(), form = body(env);
      const pending = handler(req, res);
      await vi.waitFor(() => expect(req.listenerCount('data')).toBeGreaterThan(0));
      if (change === 'revoke') env.store.revoke({ endpoint_id: 'ep-approve-1', now, reason: 'Owner revoked' });
      if (change === 'disable') env.store.disable('ep-approve-1', now);
      if (change === 'expire') now = NOW + 1_000;
      if (change === 'rotate') env.store.rotateToken({ endpoint_id: 'ep-approve-1', now,
        new_bearer_secret_hmac: computeBearerHmac('newbearer', PEPPER) });
      env.cache.invalidate('ep-approve-1');
      req.emit('data', Buffer.from(form)); req.emit('end');
      await pending;
      expect(res.status).toBe(410);
      expect(env.intentStore.findByEndpoint('ep-approve-1')).toMatchObject({ consumed_at: null,
        consumed_by_visitor_email_encrypted: null, consumed_outcome_encrypted: null });
      expect(audit.calls).not.toContainEqual(expect.objectContaining({ action: 'approval_intent.consumed' }));
    } finally { env.db.close(); }
  });

  it.each(['revoke', 'expire'] as const)('%s while PII is sealing refuses the response without consuming the intent', async change => {
    const env = buildEnv();
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let sealing = false;
    const encrypt = globalThis.crypto.subtle.encrypt.bind(globalThis.crypto.subtle);
    const spy = vi.spyOn(globalThis.crypto.subtle, 'encrypt').mockImplementation(async (...args) => {
      sealing = true; await held; return encrypt(...args);
    });
    let pending: Promise<void> | undefined;
    try {
      insertEndpoint(env, 'goodbearer');
      env.store.extend({ endpoint_id: 'ep-approve-1', new_expires_at: NOW + 1_000, now: NOW });
      let now = NOW;
      const handler = buildHandler(env, undefined, undefined, { now: () => now }), res = fakeRes();
      pending = handler(fakeReq('POST', url, body(env), headers), res);
      await vi.waitFor(() => expect(sealing).toBe(true));
      if (change === 'revoke') env.store.revoke({ endpoint_id: 'ep-approve-1', now, reason: 'Owner revoked' });
      else now = NOW + 1_000;
      env.cache.invalidate('ep-approve-1');
      release(); await pending;
      expect(res.status).toBe(410);
      expect(env.intentStore.findByEndpoint('ep-approve-1')).toMatchObject({ consumed_at: null,
        consumed_by_visitor_email_encrypted: null, consumed_outcome_encrypted: null });
    } finally {
      release();
      try { await pending; } finally { spy.mockRestore(); env.db.close(); }
    }
  });

  it('uses an extended live expiry and records a valid delayed response exactly once', async () => {
    const env = buildEnv();
    try {
      insertEndpoint(env, 'goodbearer');
      env.store.extend({ endpoint_id: 'ep-approve-1', new_expires_at: NOW + 1_000, now: NOW });
      let now = NOW;
      const handler = buildHandler(env, undefined, undefined, { now: () => now });
      const req = fakeReq('POST', url, undefined, headers), res = fakeRes(), form = body(env);
      const pending = handler(req, res);
      await vi.waitFor(() => expect(req.listenerCount('data')).toBeGreaterThan(0));
      env.store.extend({ endpoint_id: 'ep-approve-1', new_expires_at: NOW + 2_000, now });
      env.cache.invalidate('ep-approve-1'); now = NOW + 1_000;
      req.emit('data', Buffer.from(form)); req.emit('end'); await pending;
      expect(res.status).toBe(200);
      const accepted = env.intentStore.findByEndpoint('ep-approve-1')!;
      expect(accepted.consumed_at).toBe(now);
      expect(await openApprovalIntentPiiField({ key: deriveApprovalIntentPiiKeyFromSubDek(SUB_DEK),
        endpoint_id: accepted.endpoint_id, intent_id: accepted.intent_id, field: 'outcome',
        ciphertext: accepted.consumed_outcome_encrypted })).toBe('pick:opt_a');
      const again = fakeRes();
      await handler(fakeReq('POST', url, form, headers), again);
      expect(again.status).toBe(200); expect(again.body).toContain('Already responded');
      expect(env.intentStore.findByEndpoint('ep-approve-1')).toEqual(accepted);
    } finally { env.db.close(); }
  });
});

// ────────────────────────────────────────────────────────────────
// GET tests
// ────────────────────────────────────────────────────────────────

describe('D-149 P8 § A.5.5 — GET /reception/approve/<id>', () => {
  it('returns 401 when no token is supplied', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    const res = fakeRes();
    await handler(fakeReq('GET', '/reception/approve/ep-approve-1'), res);
    expect(res.status).toBe(401);
  });

  it('renders the consent form HTML with security headers when token is valid', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    const res = fakeRes();
    await handler(fakeReq('GET', '/reception/approve/ep-approve-1?t=goodbearer'), res);
    expect(res.status).toBe(200);
    expect(res.body).toContain('<form');
    expect(res.body).toContain('Pick a time');
    expect(res.body).toContain('9am Mon');
    expect(res.body).toContain('2pm Tue');
    expect(res.body).toContain('form_nonce');
    const get = (k: string) =>
      typeof res.getHeader(k) === 'string' ? (res.getHeader(k) as string) : '';
    expect(get('content-type')).toContain('text/html');
    expect(get('cache-control')).toContain('no-store');
    expect(get('x-frame-options').toUpperCase()).toBe('DENY');
    expect(get('referrer-policy')).toBe('no-referrer');
    expect(get('x-content-type-options')).toBe('nosniff');
  });

  it('omits counterparty_aliases + private_notes + target_id from HTML (no-leak)', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    const res = fakeRes();
    await handler(fakeReq('GET', '/reception/approve/ep-approve-1?t=goodbearer'), res);
    expect(res.status).toBe(200);
    expect(res.body).not.toContain('Bob the Vendor');
    expect(res.body).not.toContain('secret alias');
    expect(res.body).not.toContain('INTERNAL');
    expect(res.body).not.toContain('vendor flagged');
    expect(res.body).not.toContain('proposal_super_secret_internal_id');
    expect(res.body).not.toContain('recipe_internal_q3_secret');
    // The redacted summary IS visible (only this slice of context_raw).
    expect(res.body).toContain('Q3 launch');
  });

  it('renders confirm_attendance yes/no body', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer', {
      ...baseConfig,
      action_kind: 'confirm_attendance',
      options: [
        { id: 'yes', label: 'Yes' },
        { id: 'no', label: 'No' },
      ],
    });
    const handler = buildHandler(env);
    const res = fakeRes();
    await handler(fakeReq('GET', '/reception/approve/ep-approve-1?t=goodbearer'), res);
    expect(res.status).toBe(200);
    expect(res.body).toContain('Will you attend');
  });

  it('renders approve_wording approve/reject body with comment textarea', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer', {
      ...baseConfig,
      action_kind: 'approve_wording',
      options: undefined,
    });
    const handler = buildHandler(env);
    const res = fakeRes();
    await handler(fakeReq('GET', '/reception/approve/ep-approve-1?t=goodbearer'), res);
    expect(res.status).toBe(200);
    expect(res.body).toContain('decision');
    expect(res.body).toContain('comment');
    expect(res.body).toContain('Suggest changes');
  });

  it('renders answer_question textarea body', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer', {
      ...baseConfig,
      action_kind: 'answer_question',
      options: undefined,
    });
    const handler = buildHandler(env);
    const res = fakeRes();
    await handler(fakeReq('GET', '/reception/approve/ep-approve-1?t=goodbearer'), res);
    expect(res.status).toBe(200);
    expect(res.body).toContain('Your answer');
  });

  it('Codex P8 P1 fold — share URL from buildShareUrl reaches the GET render end-to-end', async () => {
    // Pre-fold: buildShareUrl returned `/reception/approve/<id>` with
    // no `?t=...`, but the dispatcher's universal token check 401'd
    // every tokenless request — the form NEVER rendered. The fold
    // makes approval_link follow the same `?t=<bearer>` pattern as the
    // other link-style kinds; the share URL now reaches the GET path.
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    const shareUrl = buildShareUrl({
      base_url: 'https://mary.recued.cloud',
      kind: 'approval_link',
      endpoint_id: 'ep-approve-1',
      bearer_secret: 'goodbearer',
    });
    // Strip the absolute prefix down to the path + query the handler sees.
    const u = new URL(shareUrl);
    const pathAndQuery = u.pathname + u.search;
    const res = fakeRes();
    await handler(fakeReq('GET', pathAndQuery), res);
    expect(res.status).toBe(200);
    expect(res.body).toContain('<form');
    expect(res.body).toContain('Pick a time');
  });

  it('shows already-consumed page on revisit after consume', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    env.intentStore.tryConsume({
      intent_id: 'ep-approve-1',
      endpoint_id: 'ep-approve-1',
      now: NOW - 1000,
      source_ip_hash: 'old',
      visitor_email_encrypted: 'x',
      visitor_name_encrypted: null,
      outcome_encrypted: 'y',
    });
    const handler = buildHandler(env);
    const res = fakeRes();
    await handler(fakeReq('GET', '/reception/approve/ep-approve-1?t=goodbearer'), res);
    expect(res.status).toBe(200);
    expect(res.body).toContain('Already responded');
  });
});

// ────────────────────────────────────────────────────────────────
// POST tests
// ────────────────────────────────────────────────────────────────

describe('D-149 P8 § A.5.5 — POST /reception/approve/<id>', () => {
  const issueNonce = (env: ReturnType<typeof buildEnv>) =>
    env.nonce.issue('ep-approve-1', NOW);

  it('returns 405 for non-(GET|POST) methods', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    const res = fakeRes();
    await handler(fakeReq('DELETE', '/reception/approve/ep-approve-1?t=goodbearer'), res);
    expect(res.status).toBe(405);
  });

  it('rejects POST with mismatched Origin (403)', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    const body = formUrlencode({
      form_nonce: issueNonce(env),
      visitor_name: 'Bob',
      visitor_email: 'bob@example.com',
      option_id: 'opt_a',
    });
    const res = fakeRes();
    await handler(
      fakeReq('POST', '/reception/approve/ep-approve-1?t=goodbearer', body, {
        host: 'mary.recued.cloud',
        origin: 'https://evil.example',
        'content-type': 'application/x-www-form-urlencoded',
      }),
      res,
    );
    expect(res.status).toBe(403);
  });

  it.each(['origin', 'referer'] as const)('enforces a trusted HTTPS proxy for %s without consuming the nonce on refusal', async (header) => {
    const env = buildEnv();
    try {
      const audit = fakeAudit();
      insertEndpoint(env, 'goodbearer');
      const handler = buildHandler(env, audit, true);
      const body = formUrlencode({ form_nonce: issueNonce(env), visitor_name: 'Bob',
        visitor_email: 'bob@example.com', option_id: 'opt_a' });
      const headers = { host: 'mary.recued.cloud', [header]: 'http://mary.recued.cloud',
        'x-forwarded-proto': 'https', 'content-type': 'application/x-www-form-urlencoded' };
      const refused = fakeRes();
      await handler(fakeReq('POST', '/reception/approve/ep-approve-1?t=goodbearer', body, headers), refused);
      expect(refused.status).toBe(403);
      expect(env.intentStore.findById('ep-approve-1')?.consumed_at).toBeNull();
      expect(audit.calls).toEqual([]);

      const accepted = fakeRes();
      await handler(fakeReq('POST', '/reception/approve/ep-approve-1?t=goodbearer', body,
        { ...headers, [header]: 'https://mary.recued.cloud' }), accepted);
      expect(accepted.status).toBe(200);
      expect(env.intentStore.findById('ep-approve-1')?.consumed_at).toBe(NOW);
      expect(audit.calls).toHaveLength(1);
    } finally { env.db.close(); }
  });

  it.each([undefined, false])('ignores forged proxy scheme on a direct listener (trust=%s)', async (trustForwardedProto) => {
    const env = buildEnv();
    try {
      insertEndpoint(env, 'goodbearer');
      const handler = buildHandler(env, undefined, trustForwardedProto);
      const body = formUrlencode({ form_nonce: issueNonce(env), visitor_name: 'Bob',
        visitor_email: 'bob@example.com', option_id: 'opt_a' });
      const res = fakeRes();
      await handler(fakeReq('POST', '/reception/approve/ep-approve-1?t=goodbearer', body,
        { host: 'mary.recued.cloud', origin: 'http://mary.recued.cloud',
          'x-forwarded-proto': 'https', 'content-type': 'application/x-www-form-urlencoded' }), res);
      expect(res.status).toBe(200);
      expect(env.intentStore.findById('ep-approve-1')?.consumed_at).toBe(NOW);
    } finally { env.db.close(); }
  });

  it('rejects POST with stale / missing form_nonce', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    const body = formUrlencode({
      form_nonce: 'never-issued',
      visitor_name: 'Bob',
      visitor_email: 'bob@example.com',
      option_id: 'opt_a',
    });
    const res = fakeRes();
    await handler(
      fakeReq('POST', '/reception/approve/ep-approve-1?t=goodbearer', body, {
        host: 'mary.recued.cloud',
        origin: 'https://mary.recued.cloud',
        'content-type': 'application/x-www-form-urlencoded',
      }),
      res,
    );
    expect(res.status).toBe(400);
    expect(res.body.toLowerCase()).toContain('stale');
  });

  it('rejects unknown field with 400', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    const body = formUrlencode({
      form_nonce: issueNonce(env),
      visitor_name: 'Bob',
      visitor_email: 'bob@example.com',
      option_id: 'opt_a',
      banana: 'pajama',
    });
    const res = fakeRes();
    await handler(
      fakeReq('POST', '/reception/approve/ep-approve-1?t=goodbearer', body, {
        host: 'mary.recued.cloud',
        origin: 'https://mary.recued.cloud',
        'content-type': 'application/x-www-form-urlencoded',
      }),
      res,
    );
    expect(res.status).toBe(400);
  });

  it('accepts a valid pick_time consume + persists encrypted columns + flips consumed_at', async () => {
    const env = buildEnv();
    const audit = fakeAudit();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env, audit);
    const body = formUrlencode({
      form_nonce: issueNonce(env),
      visitor_name: 'Bob',
      visitor_email: 'bob@example.com',
      option_id: 'opt_a',
    });
    const res = fakeRes();
    await handler(
      fakeReq('POST', '/reception/approve/ep-approve-1?t=goodbearer', body, {
        host: 'mary.recued.cloud',
        origin: 'https://mary.recued.cloud',
        'content-type': 'application/x-www-form-urlencoded',
      }),
      res,
    );
    expect(res.status).toBe(200);
    expect(res.body.toLowerCase()).toContain('received');
    const updated = env.intentStore.findById('ep-approve-1');
    expect(updated?.consumed_at).toBe(NOW);
    const key = deriveApprovalIntentPiiKeyFromSubDek(SUB_DEK);
    expect(
      await openApprovalIntentPiiField({
        key,
        endpoint_id: 'ep-approve-1',
        intent_id: 'ep-approve-1',
        field: 'visitor_email',
        ciphertext: updated!.consumed_by_visitor_email_encrypted,
      }),
    ).toBe('bob@example.com');
    expect(
      await openApprovalIntentPiiField({
        key,
        endpoint_id: 'ep-approve-1',
        intent_id: 'ep-approve-1',
        field: 'outcome',
        ciphertext: updated!.consumed_outcome_encrypted,
      }),
    ).toBe('pick:opt_a');
    expect((audit.calls[0] as { action: string }).action).toBe('approval_intent.consumed');
  });

  it('second POST after consumed returns already-consumed page (single-use enforcement)', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    const body1 = formUrlencode({
      form_nonce: issueNonce(env),
      visitor_name: 'Bob',
      visitor_email: 'bob@example.com',
      option_id: 'opt_a',
    });
    const res1 = fakeRes();
    await handler(
      fakeReq('POST', '/reception/approve/ep-approve-1?t=goodbearer', body1, {
        host: 'mary.recued.cloud',
        origin: 'https://mary.recued.cloud',
        'content-type': 'application/x-www-form-urlencoded',
      }),
      res1,
    );
    expect(res1.status).toBe(200);
    const body2 = formUrlencode({
      form_nonce: issueNonce(env),
      visitor_name: 'Alice',
      visitor_email: 'alice@example.com',
      option_id: 'opt_b',
    });
    const res2 = fakeRes();
    await handler(
      fakeReq('POST', '/reception/approve/ep-approve-1?t=goodbearer', body2, {
        host: 'mary.recued.cloud',
        origin: 'https://mary.recued.cloud',
        'content-type': 'application/x-www-form-urlencoded',
      }),
      res2,
    );
    expect(res2.status).toBe(200);
    expect(res2.body).toContain('Already responded');
    const final = env.intentStore.findById('ep-approve-1');
    const key = deriveApprovalIntentPiiKeyFromSubDek(SUB_DEK);
    expect(
      await openApprovalIntentPiiField({
        key,
        endpoint_id: 'ep-approve-1',
        intent_id: 'ep-approve-1',
        field: 'visitor_email',
        ciphertext: final!.consumed_by_visitor_email_encrypted,
      }),
    ).toBe('bob@example.com');
  });

  it('rejects email-match constraint failure with 400', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer', {
      ...baseConfig,
      visitor_field_constraints: {
        name: 'required',
        email: 'required',
        require_email_match: 'mom@example.com',
      },
    });
    const handler = buildHandler(env);
    const body = formUrlencode({
      form_nonce: issueNonce(env),
      visitor_name: 'Imposter',
      visitor_email: 'someone-else@example.com',
      option_id: 'opt_a',
    });
    const res = fakeRes();
    await handler(
      fakeReq('POST', '/reception/approve/ep-approve-1?t=goodbearer', body, {
        host: 'mary.recued.cloud',
        origin: 'https://mary.recued.cloud',
        'content-type': 'application/x-www-form-urlencoded',
      }),
      res,
    );
    expect(res.status).toBe(400);
    // The intent row stays unconsumed.
    expect(env.intentStore.findById('ep-approve-1')?.consumed_at).toBeNull();
  });

  it('accepts confirm_attendance workflow', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer', {
      ...baseConfig,
      action_kind: 'confirm_attendance',
      options: [
        { id: 'yes', label: 'Yes' },
        { id: 'no', label: 'No' },
      ],
    });
    const handler = buildHandler(env);
    const body = formUrlencode({
      form_nonce: issueNonce(env),
      visitor_name: 'Mom',
      visitor_email: 'mom@example.com',
      answer: 'yes',
    });
    const res = fakeRes();
    await handler(
      fakeReq('POST', '/reception/approve/ep-approve-1?t=goodbearer', body, {
        host: 'mary.recued.cloud',
        origin: 'https://mary.recued.cloud',
        'content-type': 'application/x-www-form-urlencoded',
      }),
      res,
    );
    expect(res.status).toBe(200);
    const updated = env.intentStore.findById('ep-approve-1');
    expect(updated?.consumed_at).toBe(NOW);
    const key = deriveApprovalIntentPiiKeyFromSubDek(SUB_DEK);
    expect(
      await openApprovalIntentPiiField({
        key,
        endpoint_id: 'ep-approve-1',
        intent_id: 'ep-approve-1',
        field: 'outcome',
        ciphertext: updated!.consumed_outcome_encrypted,
      }),
    ).toBe('confirm:yes');
  });

  it('accepts approve_wording approve outcome', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer', {
      ...baseConfig,
      action_kind: 'approve_wording',
      options: undefined,
    });
    const handler = buildHandler(env);
    const body = formUrlencode({
      form_nonce: issueNonce(env),
      visitor_name: 'V',
      visitor_email: 'v@example.com',
      decision: 'approve',
    });
    const res = fakeRes();
    await handler(
      fakeReq('POST', '/reception/approve/ep-approve-1?t=goodbearer', body, {
        host: 'mary.recued.cloud',
        origin: 'https://mary.recued.cloud',
        'content-type': 'application/x-www-form-urlencoded',
      }),
      res,
    );
    expect(res.status).toBe(200);
    const updated = env.intentStore.findById('ep-approve-1');
    const key = deriveApprovalIntentPiiKeyFromSubDek(SUB_DEK);
    expect(
      await openApprovalIntentPiiField({
        key,
        endpoint_id: 'ep-approve-1',
        intent_id: 'ep-approve-1',
        field: 'outcome',
        ciphertext: updated!.consumed_outcome_encrypted,
      }),
    ).toBe('approve');
  });

  it('accepts approve_wording reject outcome with comment', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer', {
      ...baseConfig,
      action_kind: 'approve_wording',
      options: undefined,
    });
    const handler = buildHandler(env);
    const body = formUrlencode({
      form_nonce: issueNonce(env),
      visitor_name: 'V',
      visitor_email: 'v@example.com',
      decision: 'reject',
      comment: 'Please revise paragraph 3.',
    });
    const res = fakeRes();
    await handler(
      fakeReq('POST', '/reception/approve/ep-approve-1?t=goodbearer', body, {
        host: 'mary.recued.cloud',
        origin: 'https://mary.recued.cloud',
        'content-type': 'application/x-www-form-urlencoded',
      }),
      res,
    );
    expect(res.status).toBe(200);
    const updated = env.intentStore.findById('ep-approve-1');
    const key = deriveApprovalIntentPiiKeyFromSubDek(SUB_DEK);
    expect(
      await openApprovalIntentPiiField({
        key,
        endpoint_id: 'ep-approve-1',
        intent_id: 'ep-approve-1',
        field: 'outcome',
        ciphertext: updated!.consumed_outcome_encrypted,
      }),
    ).toBe('reject:Please revise paragraph 3.');
  });

  it('accepts answer_question workflow', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer', {
      ...baseConfig,
      action_kind: 'answer_question',
      options: undefined,
    });
    const handler = buildHandler(env);
    const body = formUrlencode({
      form_nonce: issueNonce(env),
      visitor_name: 'V',
      visitor_email: 'v@example.com',
      answer: 'My answer is 42.',
    });
    const res = fakeRes();
    await handler(
      fakeReq('POST', '/reception/approve/ep-approve-1?t=goodbearer', body, {
        host: 'mary.recued.cloud',
        origin: 'https://mary.recued.cloud',
        'content-type': 'application/x-www-form-urlencoded',
      }),
      res,
    );
    expect(res.status).toBe(200);
    const updated = env.intentStore.findById('ep-approve-1');
    const key = deriveApprovalIntentPiiKeyFromSubDek(SUB_DEK);
    expect(
      await openApprovalIntentPiiField({
        key,
        endpoint_id: 'ep-approve-1',
        intent_id: 'ep-approve-1',
        field: 'outcome',
        ciphertext: updated!.consumed_outcome_encrypted,
      }),
    ).toBe('answer:My answer is 42.');
  });

  it('rejects empty answer with 400', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer', {
      ...baseConfig,
      action_kind: 'answer_question',
      options: undefined,
    });
    const handler = buildHandler(env);
    const body = formUrlencode({
      form_nonce: issueNonce(env),
      visitor_name: 'V',
      visitor_email: 'v@example.com',
      answer: '',
    });
    const res = fakeRes();
    await handler(
      fakeReq('POST', '/reception/approve/ep-approve-1?t=goodbearer', body, {
        host: 'mary.recued.cloud',
        origin: 'https://mary.recued.cloud',
        'content-type': 'application/x-www-form-urlencoded',
      }),
      res,
    );
    expect(res.status).toBe(400);
    expect(env.intentStore.findById('ep-approve-1')?.consumed_at).toBeNull();
  });

  it('rejects unknown option_id with 400', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    const body = formUrlencode({
      form_nonce: issueNonce(env),
      visitor_name: 'Bob',
      visitor_email: 'bob@example.com',
      option_id: 'nonexistent',
    });
    const res = fakeRes();
    await handler(
      fakeReq('POST', '/reception/approve/ep-approve-1?t=goodbearer', body, {
        host: 'mary.recued.cloud',
        origin: 'https://mary.recued.cloud',
        'content-type': 'application/x-www-form-urlencoded',
      }),
      res,
    );
    expect(res.status).toBe(400);
    expect(env.intentStore.findById('ep-approve-1')?.consumed_at).toBeNull();
  });
});

describe('customer response recovery', () => {
  const post = async (env: ReturnType<typeof buildEnv>, fields: Record<string,string>, handler = buildHandler(env)) => {
    const res = fakeRes(); await handler(fakeReq('POST','/reception/approve/ep-approve-1?t=goodbearer',formUrlencode(fields),{
      host:'mary.recued.cloud',origin:'https://mary.recued.cloud','content-type':'application/x-www-form-urlencoded',
    }),res); return res;
  };
  it('keeps escaped contact fields and selection, issues a fresh nonce, and accepts a corrected submission exactly once', async () => {
    const env = buildEnv(); insertEndpoint(env,'goodbearer'); const audit = fakeAudit(); const handler = buildHandler(env,audit);
    const nonce = env.nonce.issue('ep-approve-1',NOW);
    const fields = {form_nonce:nonce,visitor_name:'Morgan <script>alert(1)</script>',visitor_email:'bad email',option_id:'opt_b'};
    const failed = await post(env,fields,handler);
    expect(failed.status).toBe(400); expect(failed.body).toContain('Enter a valid email address'); expect(failed.body).toContain('role="alert"');
    expect(failed.body).toContain('value="bad email"'); expect(failed.body).toContain('Morgan &lt;script&gt;'); expect(failed.body).not.toContain('<script>');
    expect(failed.body).toContain('value="opt_b" checked'); expect(failed.body).not.toContain('secret alias'); expect(failed.body).not.toContain('INTERNAL:');
    const next = failed.body.match(/name="form_nonce" value="([^"]+)"/)?.[1]; expect(next).toBeTruthy(); expect(next).not.toBe(nonce);
    expect(env.intentStore.findByEndpoint('ep-approve-1')?.consumed_at).toBeNull(); expect(audit.calls).toHaveLength(0);
    expect(failed.getHeader('cache-control')).toBe('no-store'); expect(failed.getHeader('referrer-policy')).toBe('no-referrer');
    const success = await post(env,{...fields,form_nonce:next!,visitor_email:'morgan@example.test'},handler); expect(success.status).toBe(200);
    expect(env.intentStore.findByEndpoint('ep-approve-1')?.consumed_at).toBe(NOW); expect(audit.calls).toHaveLength(1);
    const replay = await post(env,{...fields,form_nonce:next!,visitor_email:'morgan@example.test'},handler);
    expect(replay.status).toBe(200); expect(replay.body).toContain('Already responded'); expect(replay.body).not.toContain('<form');
    const recorded = env.intentStore.findByEndpoint('ep-approve-1');
    const refused = fakeRes();
    await handler(fakeReq('POST','/reception/approve/ep-approve-1?t=goodbearer',formUrlencode({...fields,form_nonce:next!,option_id:'opt_a'}),{
      host:'mary.recued.cloud',origin:'https://another.example','content-type':'application/x-www-form-urlencoded',
    }),refused);
    expect(refused.status).toBe(403); expect(env.intentStore.findByEndpoint('ep-approve-1')).toEqual(recorded);
    const review = fakeRes(); await handler(fakeReq('GET','/reception/approve/ep-approve-1?t=goodbearer',undefined,{host:'mary.recued.cloud'}),review);
    expect(review.body).toContain('Already responded'); expect(audit.calls).toHaveLength(1);
  });
  it('recovers completion acceptance with an invalid optional email and preserves corrections safely', async () => {
    const env = buildEnv(); const config: ApprovalLinkConfig = {...baseConfig,action_kind:'approve_wording',options:undefined,
      visitor_field_constraints:{name:'optional',email:'optional'},on_action:{target_id:'saved-completion',on_approve_action:'quote_completion'}};
    insertEndpoint(env,'goodbearer',config);
    const handler = createReceptionPortHandler({getStore:()=>env.store,getCache:()=>env.cache,getRateLimiter:()=>env.limiter,getPepper:()=>PEPPER,now:()=>NOW,
      getApprovalIntentStore:()=>env.intentStore,getApprovalLinkNonceStore:()=>env.nonce,getApprovalIntentPiiKey:()=>deriveApprovalIntentPiiKeyFromSubDek(SUB_DEK),
      auditLog:fakeAudit(),checkQuoteCompletionLink:()=>null});
    const failed = await post(env,{form_nonce:env.nonce.issue('ep-approve-1',NOW),visitor_email:'invalid',comment:'Retain <these> notes.',decision:'approve'},handler);
    expect(failed.status).toBe(400); expect(failed.body).toContain('Enter a valid email address'); expect(failed.body).toContain('Retain &lt;these&gt; notes.');
    const nonce = failed.body.match(/name="form_nonce" value="([^"]+)"/)![1]!;
    const accepted = await post(env,{form_nonce:nonce,visitor_email:'',comment:'Retain <these> notes.',decision:'approve'},handler);
    expect(accepted.status).toBe(200); expect(env.intentStore.findByEndpoint('ep-approve-1')?.consumed_at).toBe(NOW);
  });
  it('does not offer another response form when the saved request changed during validation', async () => {
    const env = buildEnv(); const config: ApprovalLinkConfig = {...baseConfig,action_kind:'approve_wording',options:undefined,
      on_action:{target_id:'saved-signoff',on_approve_action:'quote_signoff'}};
    insertEndpoint(env,'goodbearer',config);
    const handler = createReceptionPortHandler({getStore:()=>env.store,getCache:()=>env.cache,getRateLimiter:()=>env.limiter,getPepper:()=>PEPPER,now:()=>NOW,
      getApprovalIntentStore:()=>env.intentStore,getApprovalLinkNonceStore:()=>env.nonce,getApprovalIntentPiiKey:()=>deriveApprovalIntentPiiKeyFromSubDek(SUB_DEK),auditLog:fakeAudit(),
      checkQuoteSignoffLink:()=> 'This quote has changed. Ask for a new link.'});
    const res = await post(env,{form_nonce:env.nonce.issue('ep-approve-1',NOW),visitor_email:'invalid',decision:'approve'},handler);
    expect(res.status).toBe(409); expect(res.body).toContain('quote has changed'); expect(res.body).not.toContain('<form');
    expect(env.intentStore.findByEndpoint('ep-approve-1')?.consumed_at).toBeNull();
  });
});
