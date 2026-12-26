/** A connection is known by its kind and name, and saving under a taken name replaces
 *  the one that has it. The connect form has that refused until the owner has chosen it,
 *  because its own list can be out of date. */
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MICROSOFT_GRAPH_API_BASE, MICROSOFT_TOKEN_URL, type ConnectionAuth } from '@recued/contracts';

import { handleConnectionEnroll, type ConnectionRpcDeps } from '../connection-handler.js';
import type { ManagedOAuthService } from '../managed-oauth-service.js';
import { createConnectionStore, type ConnectionStoreSqlite } from '../storage/connection-store.js';

let db: Database.Database;
let store: ConnectionStoreSqlite;
beforeEach(() => {
  db = new Database(':memory:');
  store = createConnectionStore(db);
});
afterEach(() => { db.close(); });

const broker: ConnectionAuth = {
  type: 'managed_oauth', broker_profile_id: 'nango', integration_id: 'crm', connection_id: 'account',
  target_origin: 'https://api.example.test', requested_scopes: [],
};

const save = (
  label: string,
  over: Partial<Parameters<typeof handleConnectionEnroll>[1]> = {},
  deps: Partial<ConnectionRpcDeps> = {},
) => handleConnectionEnroll({ store, ...deps }, {
  name: 'work',
  kind: 'api',
  ...(over.kind === 'mcp' ? { subtype: 'sse' } : {}),
  display_name: label,
  config: over.kind === 'mcp' ? { endpoint: 'https://mcp.example.test' } : { base_url: 'https://api.example.test' },
  auth: { type: 'bearer', token: `${label} key` },
  ...over,
});

const taken = {
  code: 'conflict', status: 409, details: { name_taken: true },
  message: 'You already have a connection named “work”. Choose another name.',
};

describe('a new connection under a taken name', () => {
  it('is refused when the form asks for that, and the saved one keeps its settings and sign-in', async () => {
    await save('First');
    const before = store.get('api', 'work');

    await expect(save('Second', { if_name_taken: 'refuse' })).rejects.toMatchObject(taken);

    expect(store.get('api', 'work')).toEqual(before);
  });

  it('is refused before the service is called, which can use up the sign-in the form holds', async () => {
    await save('First');
    const resolveFetch = vi.fn<typeof fetch>();

    await expect(save('Files', {
      config: { vendor: 'sharepoint', base_url: MICROSOFT_GRAPH_API_BASE, site_url: 'https://example.sharepoint.com/sites/Team' },
      auth: { type: 'oauth2_refresh', refresh_token: 'once', client_id: 'app', client_secret: 'secret', token_endpoint: MICROSOFT_TOKEN_URL },
      if_name_taken: 'refuse',
    }, { resolveFetch })).rejects.toMatchObject(taken);

    expect(resolveFetch).not.toHaveBeenCalled();
  });

  it('keeps nothing of the one the owner chose to replace', async () => {
    await save('First', { subresource_path: '/photos', granted_scopes: ['photos.read'] });

    const { connection } = await save('Second', { if_name_taken: 'replace' });

    expect(connection).toMatchObject({ display_name: 'Second', subresource_path: '/' });
    expect(connection.granted_scopes).toBeUndefined();
  });

  it('is saved when only a connection of another kind has the name', async () => {
    await save('First');
    await expect(save('A server', { kind: 'mcp', if_name_taken: 'refuse' })).resolves
      .toMatchObject({ connection: { kind: 'mcp', display_name: 'A server' } });
  });

  it('is refused when another save took the name while this one waited', async () => {
    const results = await Promise.allSettled([
      save('First', { if_name_taken: 'refuse' }),
      save('Second', { if_name_taken: 'refuse' }),
    ]);

    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'rejected']);
    expect(results[1]).toMatchObject({ reason: taken });
    expect(store.get('api', 'work')?.display_name).toBe('First');
  });

  it('is refused before a broker’s one-use authorization is used up', async () => {
    const authorizeForSave = vi.fn(() => ({}));
    const managedOAuth = { authorizeForSave } as unknown as ManagedOAuthService;
    const [first, second] = await Promise.allSettled([
      save('First', { if_name_taken: 'refuse' }),
      save('Second', { auth: broker, if_name_taken: 'refuse' }, { managedOAuth }),
    ]);

    expect([first.status, second.status]).toEqual(['fulfilled', 'rejected']);
    expect(authorizeForSave).not.toHaveBeenCalled();
  });
});
