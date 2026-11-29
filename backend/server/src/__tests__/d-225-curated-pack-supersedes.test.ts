/** D-225 amendment (2026-11-27) — A CURATED PACK ON AN MCP CONNECTION SUPERSEDES
 *  ITS GENERATED PACK.
 *
 *  The owner, after the OfficeRoutines marketplace pack shipped beside an
 *  auto-minted pack over the same server: "remove the duplicate pack, we use this
 *  newly built marketplace pack". In chat a model chose the generated op over the
 *  curated one; and a generated pack re-exposes every tool a curated pack leaves
 *  out on purpose (alpaca's market-data pack binds no trading tool).
 *
 *  The enroll, Save and status claims run through the REAL handlers over a REAL
 *  connection store, as `d-225-auto-mint-at-enroll` does, because the claim is
 *  about what the rpc does, not about a helper nobody wired.
 */
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  handleConnectionEnroll,
  handleMcpPackCommit,
  handleMcpPackStatus,
  type ConnectionRpcDeps,
} from '../connection-handler.js';
import {
  connectionIngredientNames,
  curatedCatalogsFor,
  retireSupersededGeneratedPacks,
} from '../mcp-curated-pack.js';
import { mcpGeneratedPackSlug } from '@recued/ingredient-authoring';
import type { BulkPackManifest, IngredientManifest } from '@recued/contracts';
import type { HttpFetcher } from '../connection-vendor-oauth.js';
import { createConnectionStore, type ConnectionStoreSqlite } from '../storage/connection-store.js';

const key = new Uint8Array(32).fill(7);
let db: Database.Database;
let store: ConnectionStoreSqlite;

beforeEach(() => {
  db = new Database(':memory:');
  store = createConnectionStore(db);
});
afterEach(() => db.close());

const jsonResponse = (status: number, body: unknown = {}): Awaited<ReturnType<HttpFetcher>> => ({
  status,
  ok: status >= 200 && status < 300,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

const server: HttpFetcher = vi.fn<HttpFetcher>(async (_url, init) => {
  const body = JSON.parse(init?.body ?? '{}') as { method?: string };
  if (body.method === 'initialize') {
    return jsonResponse(200, { jsonrpc: '2.0', id: 1, result: { protocolVersion: '2024-11-05' } });
  }
  return jsonResponse(200, { jsonrpc: '2.0', id: 2, result: { tools: [{ name: 'recipe.list' }, { name: 'recipe.apply' }] } });
});

/** The bindings a server holds: a connection name → its bound catalogs. */
const bindings = (bound: Record<string, string[]>) => ({
  catalogsForConnection: (name: string) => bound[name] ?? [],
});

const host = (bound: Record<string, string[]>) => {
  const installed = new Map<string, unknown>();
  const deps: ConnectionRpcDeps = {
    store,
    now: () => 1_700_000_000_000,
    getEncryptionKey: () => key,
    fetcher: server,
    installGeneratedPack: async (manifest: unknown) => {
      installed.set(String((manifest as { slug: unknown }).slug), manifest);
    },
    getInstalledCatalog: (slug: string) => (installed.has(slug) ? ({ slug } as IngredientManifest) : null),
    curatedCatalogsFor: (name, generated) => curatedCatalogsFor(bindings(bound), name, generated),
  };
  return { deps, installed };
};

const enroll = (deps: ConnectionRpcDeps, name = 'officeroutines') =>
  handleConnectionEnroll(deps, {
    name,
    kind: 'mcp',
    subtype: 'sse',
    display_name: name,
    config: { endpoint: 'https://mcp.example.test/rpc', transport: 'sse' },
    auth: { type: 'bearer', token: 'secret' },
  });

describe('a connection a curated pack serves gets no generated pack', () => {
  it('enrolling it mints nothing, and says why', async () => {
    const { deps, installed } = host({ officeroutines: ['officeroutines'] });
    const result = await enroll(deps);
    expect(result.connection.name).toBe('officeroutines');
    expect(result.generated_pack).toMatchObject({ status: 'skipped', reason: 'curated_pack_installed' });
    expect(installed.size).toBe(0);
  });

  it('a binding to its OWN generated catalog is not a curated one, so it still mints', async () => {
    const generated = await mcpGeneratedPackSlug({ kind: 'mcp', name: 'officeroutines' });
    const { deps, installed } = host({ officeroutines: [generated] });
    const result = await enroll(deps);
    expect(result.generated_pack).toMatchObject({ status: 'minted', pack_slug: generated });
    expect(installed.has(generated)).toBe(true);
  });

  it('the owner cannot Save a generated pack beside it', async () => {
    const { deps, installed } = host({ officeroutines: ['officeroutines'] });
    await enroll(deps);
    await expect(handleMcpPackCommit(deps, { name: 'officeroutines', kind: 'mcp', reviewed_ops: [] }))
      .rejects.toMatchObject({ code: 'conflict' });
    expect(installed.size).toBe(0);
  });

  it('its status names the pack that serves it instead of offering one', async () => {
    const { deps } = host({ officeroutines: ['officeroutines'] });
    await enroll(deps);
    const status = await handleMcpPackStatus(deps, { name: 'officeroutines', kind: 'mcp' });
    expect(status).toMatchObject({ status: 'no_pack', covered_by: ['officeroutines'] });
  });

  it('another connection on the same server is unaffected', async () => {
    const { deps, installed } = host({ officeroutines: ['officeroutines'] });
    const result = await enroll(deps, 'scratch');
    expect(result.generated_pack).toMatchObject({ status: 'minted' });
    expect(installed.size).toBe(1);
  });
});

describe('installing a curated pack retires the generated pack its connection already has', () => {
  const pack = (connection: string, extra: Partial<BulkPackManifest> = {}): BulkPackManifest => ({
    manifest_version: 2, slug: 'officeroutines', publisher: 'recued-core', name: 'OfficeRoutines', version: 1,
    recipes: [], requires: ['install_bulk_pack'], pack_kind: 'app_pack',
    contents: [{ type: 'composition', composition: { schema_version: 1, slug: 'officeroutines',
      ingredients: [{ slug: 'officeroutines', kind: 'connection', connection: { connection } }], operations: [] } }],
    ...extra,
  } as unknown as BulkPackManifest);

  it('names the chosen connection over the authored one', () => {
    expect(connectionIngredientNames(pack('officeroutines'), undefined)).toEqual(['officeroutines']);
    expect(connectionIngredientNames(pack('officeroutines'), 'office-laptop')).toEqual(['office-laptop']);
    expect(connectionIngredientNames(pack('officeroutines', { contents: [] }), 'x')).toEqual([]);
  });

  it('tears down only an installed generated pack of an MCP connection, keeping the pack it installed', async () => {
    const generated = await mcpGeneratedPackSlug({ kind: 'mcp', name: 'officeroutines' });
    const teardown = vi.fn(async () => {});
    const retire = (installed: string[], mcp: string[], manifest = pack('officeroutines')) =>
      retireSupersededGeneratedPacks(manifest, undefined, {
        isMcpConnection: (name) => mcp.includes(name),
        hasInstalledPack: (slug) => installed.includes(slug),
        teardown,
      });
    expect(await retire([generated], ['officeroutines'])).toEqual([generated]);
    expect(teardown).toHaveBeenCalledWith(generated);
    teardown.mockClear();
    expect(await retire([], ['officeroutines'])).toEqual([]);
    expect(await retire([generated], [])).toEqual([]);
    // A generated pack's own install binds the same connection; it never retires itself.
    expect(await retire([generated], ['officeroutines'], pack('officeroutines', { slug: generated }))).toEqual([]);
    expect(teardown).not.toHaveBeenCalled();
  });
});
