/** D-443 — saving, checking and replacing the sign-in of an account that hands out its own keys (Zendesk, Shopify). */
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { ConnectionAuth } from '@recued/contracts';

import {
  decodeAuthFromStorage, handleConnectionEnroll, handleConnectionProbe, handleConnectionRotateCredentials, handleConnectionUpdate,
} from '../connection-handler.js';
import type { HttpFetcher } from '../connection-vendor-oauth.js';
import { createConnectionStore, type ConnectionStoreSqlite } from '../storage/connection-store.js';

const key = new Uint8Array(32).fill(7), getEncryptionKey = (): Uint8Array => key;
let db: Database.Database, store: ConnectionStoreSqlite, clock: number, handedOut: number;
/** What went out: each request for a key, and each look at the service's own pages. */
let log: string[];

beforeEach(() => { db = new Database(':memory:'); store = createConnectionStore(db); clock = 1_700_000_000_000; handedOut = 0; log = []; });
afterEach(() => { db.close(); });

const resolveFetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const said = Object.fromEntries(new URLSearchParams(String(init.body)));
  log.push(`asks ${String(input)}`);
  return said.client_secret === 'right'
    ? Response.json({ access_token: `key-${handedOut += 1}`, expires_in: 1800 })
    : Response.json({ error: 'invalid_client' }, { status: 401 });
}) as typeof fetch;
const fetcher: HttpFetcher = async (url, init) => {
  log.push(`${init?.method ?? 'GET'} ${url}`);
  return { status: 200, ok: true, json: async () => ({}), text: async () => '' };
};
const deps = () => ({ store, now: () => clock += 1000, getEncryptionKey, resolveFetch, fetcher });

const client = (client_secret: string, more: Record<string, unknown> = {}): ConnectionAuth =>
  ({ type: 'oauth2_client_credentials', client_id: 'desk', client_secret, scope: 'read write', ...more }) as unknown as ConnectionAuth;
const save = (auth: ConnectionAuth, base_url = 'https://coral.zendesk.com') => handleConnectionEnroll(deps(),
  { name: 'zendesk', kind: 'api', display_name: 'Zendesk', config: { vendor: 'zendesk', base_url }, auth });
const saved = async () => decodeAuthFromStorage(store.get('api', 'zendesk')!.auth_ciphertext, { kind: 'api', name: 'zendesk' }, getEncryptionKey);
const check = async () => (await handleConnectionProbe(deps(), { kind: 'api', name: 'zendesk' })).health;

it('needs no token address: it follows from the account’s own, and another one named counts for nothing', async () => {
  await save(client('right'));
  expect(await saved()).toMatchObject({ token_endpoint: 'https://coral.zendesk.com/oauth/tokens' });
  await save(client('right', { token_endpoint: 'https://pearl.zendesk.com/oauth/tokens' }));
  expect(await saved()).toMatchObject({ token_endpoint: 'https://coral.zendesk.com/oauth/tokens' });
  await expect(save(client('right', { token_header: 'X-Other' }))).rejects.toMatchObject({ code: 'bad_request' });
});

it('⛔ an address that is not the service’s is refused before anything is saved or sent', async () => {
  const words = { code: 'bad_request', message: expect.stringContaining('such as https://your-company.zendesk.com') };
  await expect(save(client('right'), 'https://coral.zendesk.co')).rejects.toMatchObject(words);
  expect(store.get('api', 'zendesk')).toBeNull();

  await save(client('right'));
  await expect(handleConnectionUpdate(deps(), { name: 'zendesk', kind: 'api', patch: { config: { vendor: 'zendesk', base_url: 'https://coral.zendesk.co' } } }))
    .rejects.toMatchObject(words);
  expect(JSON.parse(store.get('api', 'zendesk')!.config_json)).toMatchObject({ base_url: 'https://coral.zendesk.com' });
  expect(log).toEqual([]);
});

it('a check asks for a new key every time, and never takes the open front page for an answer', async () => {
  await save(client('right'));
  expect((await check()).status).toBe('ok');
  expect((await check()).status).toBe('ok');
  expect(log).toEqual(Array(2).fill('asks https://coral.zendesk.com/oauth/tokens'));
  expect(await saved()).toMatchObject({ current_access_token: 'key-2' });

  await save(client('wrong'));
  expect((await check()).status).toBe('auth_failed');
});

it('Shopify’s pasted key is replaced in place too, and the header Recued adds survives a second replacement', async () => {
  const at = { name: 'shopify', kind: 'api' as const };
  await handleConnectionEnroll(deps(), { ...at, display_name: 'Shopify', config: { vendor: 'shopify', base_url: 'https://coral.myshopify.com' },
    auth: { type: 'header', headers: [{ header_name: 'X-Shopify-Access-Token', value: 'pasted' }] } });
  for (const [n, attempt_id] of ['33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444'].entries()) {
    await handleConnectionRotateCredentials(deps(), { ...at, attempt_id, patch: { auth: client('right') } });
    expect(await decodeAuthFromStorage(store.get('api', 'shopify')!.auth_ciphertext, at, getEncryptionKey)).toMatchObject({
      type: 'oauth2_client_credentials', token_endpoint: 'https://coral.myshopify.com/admin/oauth/access_token',
      token_header: 'X-Shopify-Access-Token', current_access_token: `key-${n + 1}`,
    });
  }
});

it('a pasted key is replaced by a client ID and secret in place, and a wrong secret leaves the key as it was', async () => {
  await save({ type: 'bearer', token: 'pasted' });
  const replace = (auth: ConnectionAuth, attempt_id: string) => handleConnectionRotateCredentials(deps(), { attempt_id, name: 'zendesk', kind: 'api', patch: { auth } });
  await expect(replace(client('wrong'), '11111111-1111-4111-8111-111111111111')).rejects.toMatchObject({ code: 'credential_verification_failed' });
  expect(await saved()).toEqual({ type: 'bearer', token: 'pasted' });

  await replace(client('right'), '22222222-2222-4222-8222-222222222222');
  expect(await saved()).toMatchObject({ type: 'oauth2_client_credentials', token_endpoint: 'https://coral.zendesk.com/oauth/tokens', current_access_token: 'key-1' });
});
