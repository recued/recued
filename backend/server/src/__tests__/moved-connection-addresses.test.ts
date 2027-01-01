import Database from 'better-sqlite3';
import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { findEndpointCandidates, type ConnectionAuth, type ConnectionRow } from '@recued/contracts';
import { decodeCiphertext, decrypt, encodeCiphertext, encrypt } from '@recued/crypto';
import { createConnectionApiHandler, refreshOAuth2WithMetadata } from '@recued/ingredients';
import { createConnectionStore } from '../storage/connection-store.js';
import { synchronizePreapprovalConnection } from '../storage/preapproval-connections.js';
import { connectionIdentity, connectionRevision } from '../connection-revision.js';
import { handleConnectionEnroll, handleConnectionList } from '../connection-handler.js';
import { decodeAuthFromStorage as decode, encodeAuthForStorage as encode } from '../connection-auth-storage.js';
import { persistNativeOAuthRenewal } from '../native-oauth-renewal.js';

const oldBase = 'https://rest.runpod.io', base = 'https://api.runpod.io';
const oldToken = 'https://api.hubapi.com/oauth/v1/token', token = 'https://api.hubapi.com/oauth/2026-09/token';
const api = 'https://api.hubapi.com';
const header = { type: 'header', headers: [{ header_name: 'Authorization', value: 'Bearer sesame-local' }] } as const;
const oauth = { type: 'oauth2_refresh', client_id: 'app', client_secret: 'sesame-app',
  token_endpoint: oldToken, refresh_token: 'sesame-previous' } as const;
const key = randomBytes(32);
const getEncryptionKey = () => key;
const text = (s: string) => new TextEncoder().encode(s);
const aad = (name: string) => text('recued/v1/connection/api/' + name);

// Write the previous on-disk format independently of today's encoder and inspect
// the ciphertext independently of today's decoder.
const saved = async (name: string, base_url: string, auth: ConnectionAuth) => ({
  kind: 'api' as const, name, display_name: name, config_json: JSON.stringify({ base_url, vendor: name }, null, 2),
  auth_ciphertext: encodeCiphertext(await encrypt(key, text(JSON.stringify(auth)), aad(name))),
  enrolled_at: 100, updated_at: 100,
});
const stored = async (row: ConnectionRow) =>
  JSON.parse(new TextDecoder().decode(await decrypt(key, decodeCiphertext(row.auth_ciphertext), aad(row.name))));
const pins = (db: Database.Database, row: ConnectionRow) =>
  db.transaction(() => synchronizePreapprovalConnection(db, row.kind, row.name, row)).immediate();
const revision = (row: ConnectionRow, source?: string) => connectionRevision(connectionIdentity(row, source));

let db: Database.Database;
afterEach(() => db?.close());

describe('connections saved before an address change', () => {
  it('restores RunPod from a backup, keeps the pins and uses the saved account at the new service', async () => {
    const old = await saved('runpod', oldBase, header);
    db = new Database(':memory:');
    const original = createConnectionStore(db);
    original.upsert(old);
    const raw = { ...original.get('api', old.name)!, config_json: old.config_json };
    const before = pins(db, raw);
    const source = original.getAuthSourceId!('api', old.name);
    const backup = db.serialize();
    db.close();
    db = new Database(backup);
    const store = createConnectionStore(db);
    const row = store.get('api', old.name)!;
    for (const r of [row, store.list()[0]!, store.listSince(0)[0]!]) {
      expect(JSON.parse(r.config_json)).toEqual({ vendor: 'runpod', base_url: base });
      expect(revision(r, store.getAuthSourceId!('api', old.name))).toBe(revision(raw, source));
      expect(pins(db, r)).toEqual(before);
    }
    const { connections } = await handleConnectionList({ store, getEncryptionKey }, {});
    expect(connections).toMatchObject([{ name: 'runpod', auth_type: 'header', base_url: base }]);
    for (const api_base of [oldBase, base]) {
      const auth = { type: 'header' as const, header_names: ['Authorization'] };
      for (const per_org of [true, false]) {
        expect(findEndpointCandidates({ api_base, vendor: 'runpod', per_org, auth }, connections)
          .map(c => c.name)).toEqual(['runpod']);
      }
    }
    const calls: string[] = [];
    const request = createConnectionApiHandler({
      decodeAuth: r => decode(r.auth_ciphertext, r, getEncryptionKey),
      persistAuth: async () => { throw new Error('Unexpected renewal'); },
      fetchImpl: async (url, init) => {
        calls.push(String(url));
        expect(new Headers(init?.headers).get('Authorization') === header.headers[0].value).toBe(true);
        return Response.json([]);
      },
    });
    await request(row, { method: 'GET', path: '/v2/pods' }, { slug: 'connection', risk_tier: 'read', input: {}, output: {} });
    expect(calls).toEqual([base + '/v2/pods']);
    store.upsert({ ...row, updated_at: 101, health_json: '{}' });
    expect(pins(db, store.get('api', old.name)!)).toEqual(before);
    store.upsert({ ...row, updated_at: 102, config_json: JSON.stringify({ base_url: 'https://other.example' }) });
    expect(pins(db, store.get('api', old.name)!)).not.toEqual(before);
  });

  it('renews the original HubSpot app and its copies, retaining permission evidence and credential lineage', async () => {
    db = new Database(':memory:');
    const store = createConnectionStore(db);
    const shared = { ...oauth, native_credential_id: 'sesame-family' };
    store.upsert({ ...await saved('hubspot', api, shared), granted_scopes_json: '["oauth"]' });
    store.upsert(await saved('copy', api, { ...shared, token_endpoint: token }));
    const row = store.get('api', 'hubspot')!;
    const before = pins(db, row);
    const source = store.getAuthSourceId!('api', row.name);
    const original = await decode(row.auth_ciphertext, row, getEncryptionKey);
    expect((await stored(row)).token_endpoint).toBe(oldToken);
    if (original.type !== 'oauth2_refresh') throw new Error('Expected OAuth');
    expect(original.token_endpoint).toBe(token);
    const urls: string[] = [];
    const now = () => Date.parse('2027-02-17');
    const result = await refreshOAuth2WithMetadata(original, async (url, init) => {
      urls.push(String(url));
      expect(init?.method).toBe('POST');
      const body = new URLSearchParams(String(init?.body));
      expect(body.get('grant_type')).toBe('refresh_token');
      for (const field of ['client_id', 'client_secret', 'refresh_token'] as const) {
        expect(body.get(field) === oauth[field]).toBe(true);
      }
      return Response.json({ access_token: 'sesame-new', refresh_token: 'sesame-rotated', expires_in: 1800 });
    }, now);
    expect(urls).toEqual([token]);
    await persistNativeOAuthRenewal({ store, encode, decode, key: getEncryptionKey, now }, row, result.auth);
    for (const member of store.list()) {
      const actual = await stored(member);
      expect(actual.token_endpoint).toBe(token);
      expect(actual.refresh_token === 'sesame-rotated').toBe(true);
    }
    const updated = store.get('api', 'hubspot')!;
    expect(pins(db, updated)).toEqual(before);
    expect(revision(updated, store.getAuthSourceId!('api', row.name))).toBe(revision(row, source));
    const { connections } = await handleConnectionList({ store, getEncryptionKey }, {});
    expect(connections.find(c => c.name === row.name)).toMatchObject({ base_url: api, granted_scopes: ['oauth'] });
    expect(JSON.stringify(connections).includes('sesame-')).toBe(false);
  });

  it('saves current addresses when an older form provides the previous ones', async () => {
    db = new Database(':memory:');
    const store = createConnectionStore(db);
    for (const [name, base_url, auth] of [['runpod', oldBase, header], ['hubspot', api, oauth]] as const) {
      await handleConnectionEnroll({ store, getEncryptionKey }, {
        kind: 'api', name, display_name: name, config: { base_url, vendor: name }, auth,
      });
    }
    const config = db.prepare('SELECT config_json FROM connections WHERE name = ?').pluck().get('runpod') as string;
    expect(JSON.parse(config).base_url).toBe(base);
    expect((await stored(store.get('api', 'hubspot')!)).token_endpoint).toBe(token);
  });
});
