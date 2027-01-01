/** D-149 P3 § Contract Tightening — Rate-limit substrate ratchet.
 *
 *  Acceptance per spec § Contract Tightening + § Must Hold I-10:
 *
 *    - In-memory token bucket honors per_ip_global + per_endpoint_kind.
 *    - Bucket replenishes after window_ms.
 *    - SQLite snapshot persists state across simulated restart.
 *    - Per-endpoint daily cap enforces uncapped (reception_page) ⇒ ok.
 *    - Pre-verify (I-10) runs the global + per-kind buckets BEFORE
 *      HMAC compute; the post-verify daily-cap call runs after.
 */

import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { RECEPTION_RATE_LIMIT_DEFAULTS } from '@recued/contracts';
import { ensureReceptionSchema } from '../storage/reception-store.js';
import {
  buildBucketKey,
  createReceptionRateLimiter,
} from '../ports/reception/rate-limiter.js';

const NOW = 1_700_000_000_000;

describe('D-149 P3 § Contract Tightening — Rate-limit substrate', () => {
  it('per_ip_global accepts up to max_requests; rejects on overflow', () => {
    const db = new Database(':memory:');
    ensureReceptionSchema(db);
    const limiter = createReceptionRateLimiter({ db });
    const limit = RECEPTION_RATE_LIMIT_DEFAULTS.per_ip_global.max_requests;
    for (let i = 0; i < limit; i++) {
      const r = limiter.consumePreVerify({
        source_ip_hash: 'hash-1',
        endpoint_kind: 'reception_page',
        now: NOW,
      });
      expect(r.ok).toBe(true);
    }
    const overflow = limiter.consumePreVerify({
      source_ip_hash: 'hash-1',
      endpoint_kind: 'reception_page',
      now: NOW,
    });
    expect(overflow.ok).toBe(false);
    if (!overflow.ok) expect(overflow.bucket_kind).toBe('per_ip_global');
  });

  it.each(['drop_link', 'approval_link'] as const)('%s: 60 an hour from one visitor, for all links of the kind together', (endpoint_kind) => {
    const db = new Database(':memory:');
    ensureReceptionSchema(db);
    const limiter = createReceptionRateLimiter({ db });
    // Half a minute apart: the limit over everything, 60 a minute, is never the one that stops them.
    const visit = (minutes: number) => limiter.consumePreVerify({ source_ip_hash: 'hash-2', endpoint_kind, now: NOW + minutes * 60_000 });
    for (let i = 0; i < 60; i++) expect(visit(i / 2)).toEqual({ ok: true });
    expect(visit(30)).toEqual({ ok: false, bucket_kind: 'per_ip_per_endpoint', retry_after_at: NOW + 3_600_000 });
    expect(visit(60)).toEqual({ ok: true });
  });

  it('an address that stands for many has a hundred times as much of both, and a link no more a day', () => {
    const db = new Database(':memory:');
    ensureReceptionSchema(db);
    const limiter = createReceptionRateLimiter({ db });
    const visit = (endpoint_kind: 'scheduling_link' | 'reception_page') => limiter.consumePreVerify({ source_ip_hash: 'a proxy', many: true, endpoint_kind, now: NOW });
    const allowed = (endpoint_kind: 'scheduling_link' | 'reception_page') => { let n = 0; while (visit(endpoint_kind).ok) n += 1; return n; };
    expect(allowed('scheduling_link')).toBe(3_000);
    // The turned-away one counted towards the limit over everything, which is 6,000 a minute.
    expect(allowed('reception_page')).toBe(2_999);
    expect(RECEPTION_RATE_LIMIT_DEFAULTS.per_endpoint_daily_cap.drop_link).toBe(50);
  });

  it('per_endpoint_daily_cap enforces drop_link 50/day post-verify', () => {
    const db = new Database(':memory:');
    ensureReceptionSchema(db);
    const limiter = createReceptionRateLimiter({ db });
    const cap = RECEPTION_RATE_LIMIT_DEFAULTS.per_endpoint_daily_cap.drop_link;
    expect(cap).toBe(50);
    for (let i = 0; i < cap; i++) {
      const r = limiter.consumePostVerify({
        endpoint_id: 'endpoint-A',
        endpoint_kind: 'drop_link',
        now: NOW,
      });
      expect(r.ok).toBe(true);
    }
    const overflow = limiter.consumePostVerify({
      endpoint_id: 'endpoint-A',
      endpoint_kind: 'drop_link',
      now: NOW,
    });
    expect(overflow.ok).toBe(false);
  });

  it('reception_page daily cap is uncapped — POSITIVE_INFINITY', () => {
    const db = new Database(':memory:');
    ensureReceptionSchema(db);
    const limiter = createReceptionRateLimiter({ db });
    // Run an absurdly-high count and expect every one to succeed at
    // the post-verify daily-cap check.
    for (let i = 0; i < 10_000; i++) {
      const r = limiter.consumePostVerify({
        endpoint_id: 'endpoint-page',
        endpoint_kind: 'reception_page',
        now: NOW,
      });
      expect(r.ok).toBe(true);
    }
  });

  it('window replenishment — overflow at NOW resets after window_ms', () => {
    const db = new Database(':memory:');
    ensureReceptionSchema(db);
    const limiter = createReceptionRateLimiter({ db });
    const limit = RECEPTION_RATE_LIMIT_DEFAULTS.per_ip_global.max_requests;
    for (let i = 0; i < limit; i++) {
      limiter.consumePreVerify({ source_ip_hash: 'h', endpoint_kind: 'reception_page', now: NOW });
    }
    const overflow = limiter.consumePreVerify({
      source_ip_hash: 'h',
      endpoint_kind: 'reception_page',
      now: NOW,
    });
    expect(overflow.ok).toBe(false);
    const future = NOW + RECEPTION_RATE_LIMIT_DEFAULTS.per_ip_global.window_ms + 1;
    const fresh = limiter.consumePreVerify({
      source_ip_hash: 'h',
      endpoint_kind: 'reception_page',
      now: future,
    });
    expect(fresh.ok).toBe(true);
  });

  it('SQLite snapshot survives a simulated process restart', () => {
    const db = new Database(':memory:');
    ensureReceptionSchema(db);
    const limiter1 = createReceptionRateLimiter({ db });
    for (let i = 0; i < 25; i++) {
      limiter1.consumePostVerify({
        endpoint_id: 'endpoint-cap',
        endpoint_kind: 'drop_link',
        now: NOW,
      });
    }
    limiter1.snapshot(NOW);
    const limiter2 = createReceptionRateLimiter({ db });
    limiter2.reload(NOW);
    const key = buildBucketKey({
      bucket_kind: 'per_endpoint_daily_cap',
      source_ip_hash: null,
      endpoint_id: 'endpoint-cap',
    });
    expect(limiter2.peek(key)?.count).toBe(25);
  });

  it('expired SQLite rows are not re-loaded', () => {
    const db = new Database(':memory:');
    ensureReceptionSchema(db);
    const limiter1 = createReceptionRateLimiter({ db });
    limiter1.consumePostVerify({
      endpoint_id: 'endpoint-old',
      endpoint_kind: 'drop_link',
      now: NOW,
    });
    limiter1.snapshot(NOW);
    const limiter2 = createReceptionRateLimiter({ db });
    const future = NOW + 25 * 60 * 60 * 1000;
    limiter2.reload(future);
    const key = buildBucketKey({
      bucket_kind: 'per_endpoint_daily_cap',
      source_ip_hash: null,
      endpoint_id: 'endpoint-old',
    });
    expect(limiter2.peek(key)).toBeUndefined();
  });
});
