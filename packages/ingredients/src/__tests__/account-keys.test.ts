/** D-443 — a key the account hands out itself: fetched at the account's own address, sent the way the service reads it,
 *  and fetched once more when the service no longer takes it. */
import { describe, expect, it } from 'vitest';
import type { ConnectionAuth, ConnectionRow } from '@recued/contracts';

import { createConnectionApiHandler } from '../connection-api.js';
import type { ResolvedCall } from '../types.js';

const NOW = 1_700_000_000_000;
type Auth = Extract<ConnectionAuth, { type: 'oauth2_client_credentials' }>;

const world = (vendor: string, base_url: string, first: Partial<Auth> = {}) => {
  let auth: ConnectionAuth = { type: 'oauth2_client_credentials', client_id: 'desk', client_secret: 'hush',
    token_endpoint: `${base_url}/somewhere/else`, ...first };
  let clock = NOW, handedOut = 0;
  const withdrawn = new Set<string>(), log: string[] = [], asked: Record<string, string>[] = [];
  const row: ConnectionRow = { pk: `api:${vendor}`, kind: 'api', name: vendor, display_name: vendor,
    config_json: JSON.stringify({ vendor, base_url }), auth_ciphertext: 'opaque', enrolled_at: NOW, updated_at: NOW };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const handler = createConnectionApiHandler({
    decodeAuth: async () => auth,
    persistAuth: async (_row, next) => { auth = next; },
    now: () => clock,
    fetchImpl: (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(input.toString()), headers = new Headers(init.headers);
      if (init.method === 'POST' && /token/u.test(url.pathname)) {
        asked.push(Object.fromEntries(new URLSearchParams(String(init.body))));
        log.push(`asks ${url.href}`);
        return json({ access_token: `key-${handedOut += 1}`, expires_in: 1800 });
      }
      const [bearer, shop] = [headers.get('authorization'), headers.get('x-shopify-access-token')];
      const key = shop ?? bearer?.replace('Bearer ', '') ?? 'none';
      log.push(`${init.method} ${url.host} ${shop ? `X-Shopify-Access-Token: ${shop}` : bearer}`);
      return withdrawn.has(key) ? json({ error: 'invalid_token' }, 401) : json({ ok: true });
    }) as typeof fetch,
  });
  const call = (risk_tier: ResolvedCall['risk_tier'] = 'read'): ResolvedCall => ({ slug: 'connection', risk_tier, input: {}, output: {} });
  return { log, asked, withdrawn, auth: () => auth as Auth,
    later: (ms: number) => { clock += ms; },
    move: (to: string) => { row.config_json = JSON.stringify({ vendor, base_url: to }); },
    read: () => handler(row, { method: 'GET', path: '/things' }, call()),
    write: () => handler(row, { method: 'POST', path: '/things', 'body.a': 1 }, call('write')),
  };
};

describe('Zendesk', () => {
  it('asks the account for a half-hour key, uses it until it ends, then asks again', async () => {
    const w = world('zendesk', 'https://coral.zendesk.com', { scope: 'read write' });
    await w.read(); w.later(10 * 60_000); await w.read(); w.later(25 * 60_000); await w.read();
    expect(w.log).toEqual([
      'asks https://coral.zendesk.com/oauth/tokens', 'GET coral.zendesk.com Bearer key-1', 'GET coral.zendesk.com Bearer key-1',
      'asks https://coral.zendesk.com/oauth/tokens', 'GET coral.zendesk.com Bearer key-2',
    ]);
    // ⛔ Without a time, a client made before 30 April 2026 gets a key that never ends, and a new one for every call.
    expect(w.asked[0]).toEqual({ grant_type: 'client_credentials', client_id: 'desk', client_secret: 'hush', scope: 'read write', expires_in: '1800' });
  });
});

describe('Shopify', () => {
  it('sends the store’s key in Shopify’s own header, and never as a Bearer token', async () => {
    const w = world('shopify', 'https://coral.myshopify.com');
    await w.read(); await w.write();
    expect(w.log).toEqual([
      'asks https://coral.myshopify.com/admin/oauth/access_token',
      'GET coral.myshopify.com X-Shopify-Access-Token: key-1', 'POST coral.myshopify.com X-Shopify-Access-Token: key-1',
    ]);
    expect(w.asked[0]).toEqual({ grant_type: 'client_credentials', client_id: 'desk', client_secret: 'hush' });
    expect(w.auth()).toMatchObject({ current_access_token: 'key-1', token_header: 'X-Shopify-Access-Token' });
  });

  it('⛔ a connection moved to another store never carries the first store’s key there', async () => {
    const w = world('shopify', 'https://coral.myshopify.com');
    await w.read(); w.move('https://pearl.myshopify.com'); await w.read();
    expect(w.log.slice(2)).toEqual(['asks https://pearl.myshopify.com/admin/oauth/access_token', 'GET pearl.myshopify.com X-Shopify-Access-Token: key-2']);
  });

  it('a key withdrawn before its day is over is replaced once, also for a change', async () => {
    const w = world('shopify', 'https://coral.myshopify.com');
    await w.read(); w.withdrawn.add('key-1');
    await expect(w.write()).resolves.toMatchObject({ status: 200, result: { ok: true } });
    expect(w.log.slice(2)).toEqual([
      'POST coral.myshopify.com X-Shopify-Access-Token: key-1', 'asks https://coral.myshopify.com/admin/oauth/access_token',
      'POST coral.myshopify.com X-Shopify-Access-Token: key-2',
    ]);
    w.withdrawn.add('key-2'); w.withdrawn.add('key-3');
    await expect(w.read()).rejects.toMatchObject({ code: 'OAUTH_EXPIRED' });
    expect(w.log.slice(5)).toHaveLength(3);
  });
});

describe('the limits', () => {
  it('⛔ sends nothing at all when the address is not the service’s', async () => {
    const w = world('zendesk', 'https://coral.zendesk.co');
    await expect(w.read()).rejects.toMatchObject({ code: 'TOKEN_REFRESH_FAILED', message: expect.stringContaining('such as https://your-company.zendesk.com') });
    expect(w.log).toEqual([]);
  });

  it('any other service keeps the token address it was given, a Bearer key, and no second try', async () => {
    const w = world('airbyte', 'https://api.airbyte.example', { token_endpoint: 'https://login.airbyte.example/token' });
    await w.read(); w.withdrawn.add('key-1');
    await expect(w.read()).rejects.toMatchObject({ code: 'OAUTH_EXPIRED' });
    expect(w.log).toEqual(['asks https://login.airbyte.example/token', 'GET api.airbyte.example Bearer key-1', 'GET api.airbyte.example Bearer key-1']);
    expect(w.asked[0]).not.toHaveProperty('expires_in');
  });
});
