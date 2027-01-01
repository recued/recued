import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectionViewFromRow, D165_CONTRACT_SCHEMA, getSeededConnectionRequirements, type BulkPackManifest, type ConnectionView } from '@recued/contracts';
import { buildPackVendorPermissionReview } from '../pack-vendor-permissions.js';
import { makePackInstallHandlers, handlePacksInstall, installPackBySlug, type PackInstallRpcDeps } from '../pack-install-handler.js';
import { createRecipeStore } from '../recipe-store.js';
import { createContractStore } from '../storage/contract-store.js';
import { createConnectionCatalogBindingStore } from '../storage/connection-catalog-binding-store.js';
import { createPackConnectionDefaultStore, wirePackConnectionDefaultCleanup } from '../storage/pack-connection-default-store.js';
import { createConnectionStore } from '../storage/connection-store.js';
import { packConnectionsDepsFrom, withSharedSignInConnections } from '../pack-connections-handler.js';
import { createLocalManifestStore } from '../ingredient-authoring/local-manifest-store.js';
import { createManifestRegistry } from '../manifest-loader.js';

const cleanups: (() => void)[] = [];
afterEach(() => { cleanups.splice(0).forEach(fn => fn()); });
const pack = (scopes = ['Mail.Read'], version = 1): BulkPackManifest => ({
  manifest_version: 2, slug: 'mail-permissions', publisher: 'recued-core', name: 'Mail permissions', description: 'Fixture only.',
  version, recipes: [], requires: ['install_bulk_pack'], tags: [], pack_kind: 'app_pack',
  contents: [{ type: 'composition', composition: { schema_version: 1, slug: 'mail-tools', catalog_kind: 'private_byo',
    ingredients: [{ slug: 'mail-tools', kind: 'http', http: { base: 'https://graph.microsoft.com/v1.0', connection: 'graph' } }],
    operations: ['read', 'list'].map(op => ({ op: 'mail.' + op, ingredient: 'mail-tools', risk: 'read', approval: 'never',
      bind: { kind: 'rest', method: 'GET', path_template: '/me/messages' }, required_scopes: scopes })) } }],
});
const connection = (name = 'native', granted_scopes: string[] | undefined = ['Mail.Read']): ConnectionView => ({
  kind: 'api', name, vendor: 'onedrive', display_name: name, updated_at: 1, base_url: 'https://graph.microsoft.com/v1.0', auth_type: 'oauth2_refresh',
  ...(granted_scopes ? { granted_scopes } : {}),
});
const fixture = () => {
  const db = new Database(':memory:'); const dir = mkdtempSync(join(tmpdir(), 'recued-pack-vendor-permissions-'));
  cleanups.push(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  const contractStore = createContractStore(db); contractStore.seedSchema(D165_CONTRACT_SCHEMA);
  let views: ConnectionView[] = [connection()];
  const deps: PackInstallRpcDeps = { recipeStore: createRecipeStore(dir, db), contractStore, packDir: dir,
    localManifestStore: createLocalManifestStore(db), registry: createManifestRegistry(dir),
    getVendorPermissionConnections: vi.fn(async () => views) };
  const preview = (manifest: BulkPackManifest) => buildPackVendorPermissionReview(deps, [manifest], manifest);
  const install = async (manifest: BulkPackManifest, reviewed = true) => {
    const review = await preview(manifest);
    return handlePacksInstall(deps, { manifest, granted_permissions: ['install_bulk_pack'], chosen_connection: 'native',
      ...(reviewed ? { vendor_permission_consent: { fingerprint: review!.fingerprint, reconnect_later: true } } : {}) });
  };
  return { db, deps, preview, install, views: (next: ConnectionView[]) => { views = next; } };
};
describe('vendor permissions before pack installation and updates', () => {
  it('agrees with an older catalog after a service moves without changing the permission grant', async () => {
    const f = fixture();
    const manifest = pack(['pods.read']);
    const content = manifest.contents![0]!;
    if (content.type !== 'composition') throw new Error('Expected composition');
    content.composition.ingredients[0]!.http!.base = 'https://rest.runpod.io';
    f.views([{ ...connection('compute', ['pods.read']), base_url: 'https://api.runpod.io' }]);
    expect((await f.preview(manifest))!.changes).toMatchObject([{
      api_base: 'https://api.runpod.io', connections: [{ name: 'compute', coverage: 'covered', missing_scopes: [] }],
    }]);
  });

  it('lists exact new requirements and recorded grant coverage without exposing other fields', async () => {
    const f = fixture(); f.views([{ ...connection(), private_secret: 'never-project' },
      { ...connection('broker', []), auth_type: 'managed_oauth' }, { ...connection('unknown'), auth_type: undefined, granted_scopes: undefined }]);
    const review = (await f.preview(pack(['Mail.Read', 'Mail.Send'])))!;
    expect(review.changes[0]).toMatchObject({ previous_scopes: [], added_scopes: ['Mail.Read', 'Mail.Send'],
      required_scopes: ['Mail.Read', 'Mail.Send'], connections: [
        { name: 'native', coverage: 'missing', missing_scopes: ['Mail.Send'] },
        { name: 'broker', authentication: 'broker', coverage: 'missing' },
        { name: 'unknown', coverage: 'unknown', missing_scopes: [] },
      ] });
    expect(JSON.stringify(review)).not.toContain('never-project');
  });
  it('requires explicit review, while allowing installation before reconnecting', async () => {
    const f = fixture(); const manifest = pack(['Mail.Read', 'Mail.Send']);
    expect(await f.install(manifest, false)).toMatchObject({ result: { ok: false, failure: { code: 'review_stale' } } });
    expect(f.deps.contractStore!.scan('installed_pack', [])).toHaveLength(0);
    expect(await f.install(manifest)).toMatchObject({ result: { ok: true } });
    expect(f.deps.contractStore!.scan('installed_pack', [])).toHaveLength(1);
  });
  it('compares an update with installed catalogs and retains removed vendor consent', async () => {
    const f = fixture(); expect(await f.install(pack(['Mail.Read', 'Mail.Send']))).toMatchObject({ result: { ok: true } });
    f.views([connection('native', ['Mail.Read', 'Mail.Send', 'Calendars.Read'])]);
    const incoming = pack(['Mail.Read', 'Calendars.Read'], 2); const review = (await f.preview(incoming))!;
    expect(review.changes[0]).toMatchObject({ previous_scopes: ['Mail.Read', 'Mail.Send'], added_scopes: ['Calendars.Read'],
      removed_scopes: ['Mail.Send'], current_connections: ['native'] });
    expect(await f.install(incoming)).toMatchObject({ result: { ok: true } });
    expect((await f.deps.getVendorPermissionConnections!())[0]!.granted_scopes).toContain('Mail.Send');
  });
  it('rejects changed manifest, account grants, or revision before installing anything', async () => {
    const f = fixture(); const manifest = pack(); const review = (await f.preview(manifest))!;
    for (const change of ['scopes', 'revision', 'manifest']) {
      f.views([connection()]); const current = change === 'manifest' ? pack(['Mail.Read', 'Mail.Send']) : manifest;
      if (change === 'scopes') f.views([connection('native', ['Mail.Send'])]);
      if (change === 'revision') f.views([{ ...connection(), updated_at: 2 }]);
      expect(await handlePacksInstall(f.deps, { manifest: current, granted_permissions: ['install_bulk_pack'],
        vendor_permission_consent: { fingerprint: review.fingerprint, reconnect_later: true } })).toMatchObject({ result: { ok: false, failure: { code: 'review_stale' } } });
      expect(f.deps.contractStore!.scan('installed_pack', [])).toHaveLength(0);
    }
  });
  it('uses documented scope implications, preserves unknown metadata, and excludes different API services', async () => {
    const f = fixture(); f.views([connection('native', ['https://graph.microsoft.com/Mail.ReadWrite']),
      { ...connection('other-service'), base_url: 'https://graph.microsoft.com/beta' }]);
    const review = (await f.preview(pack(['Mail.Read', 'offline_access'])))!;
    expect(review.changes[0]!.connections).toEqual([expect.objectContaining({ name: 'native', coverage: 'covered', missing_scopes: [] })]);
    f.deps.getVendorPermissionConnections = async () => { throw new Error('fixture locked vault'); };
    expect(await f.preview(pack())).toMatchObject({ resolved: false, changes: [expect.objectContaining({ connections: [] })] });
  });
  it('includes dependency scope changes on the production preview method', async () => {
    const f = fixture(); const parent: BulkPackManifest = { ...pack(), slug: 'parent', contents: [], recipes: [{ slug: 'parent-recipe', version: 1 }],
      dependencies: [{ type: 'pack', slug: 'mail-permissions', min_version: 1 }] };
    f.deps.resolveDependencyManifest = slug => slug === 'mail-permissions' ? pack(['Mail.Read', 'Mail.Send']) : null;
    const handlers = makePackInstallHandlers(f.deps)!;
    const result = await handlers.handlers['packs.install_preview']({ manifest: parent }, undefined as never);
    expect(result.vendor_permissions?.changes).toEqual([expect.objectContaining({ pack_slug: 'mail-permissions', required_scopes: ['Mail.Read', 'Mail.Send'] })]);
  });
  it('reads referenced catalog scopes and refuses to invent a baseline for unavailable installed catalogs', async () => {
    const f = fixture(); await f.install(pack());
    const catalog = f.deps.localManifestStore!.getManifest('mail-tools')!;
    f.deps.getManifest = () => ({ ...catalog, operations: Object.fromEntries(Object.entries(catalog.operations!).map(([id, op]) => [id, { ...op, required_scopes: ['Mail.Read', 'Mail.Send'] }])) });
    f.deps.registry!.register(f.deps.getManifest('mail-tools')!);
    const referenced: BulkPackManifest = { ...pack(), version: 2, contents: [{ type: 'ingredient', slug: 'mail-tools', version: 1 }] };
    expect((await f.preview(referenced))!.changes[0]).toMatchObject({ slot: 'graph', added_scopes: ['Mail.Send'], current_connections: ['native'] });
    f.deps.localManifestStore = undefined;
    expect((await f.preview(pack(['Mail.Read', 'Mail.Send'], 2)))!.changes[0]!.previous_scopes).toBeUndefined();
  });
  it('rechecks after asynchronous shared-account resolution, before any install writes', async () => {
    const f = fixture(); const manifest = pack(); const review = (await f.preview(manifest))!;
    f.deps.sharedSignInConnections = async () => {
      await Promise.resolve(); f.views([{ ...connection(), updated_at: 2, granted_scopes: [] }]);
      return [{ connection_name: 'broker', display_name: 'Broker' }];
    };
    expect(await handlePacksInstall(f.deps, { manifest, chosen_connection: 'native', also_connections: ['broker'],
      granted_permissions: ['install_bulk_pack'], vendor_permission_consent: { fingerprint: review.fingerprint, reconnect_later: true } }))
      .toMatchObject({ result: { ok: false, installed: [], failure: { code: 'review_stale' } } });
    expect(f.deps.contractStore!.scan('installed_pack')).toHaveLength(0);
    expect(f.deps.localManifestStore!.getManifest('mail-tools')).toBeNull();
  });
  it('keeps a review valid when an unrelated API account changes', async () => {
    const f = fixture(); const other = { ...connection('unrelated'), base_url: 'https://api.example.org/v1' };
    f.views([connection(), other]); const manifest = pack(); const review = (await f.preview(manifest))!;
    f.views([connection(), { ...other, updated_at: 2, granted_scopes: [] }]);
    expect((await f.preview(manifest))!.fingerprint).toBe(review.fingerprint);
    expect(await handlePacksInstall(f.deps, { manifest, granted_permissions: ['install_bulk_pack'],
      vendor_permission_consent: { fingerprint: review.fingerprint, reconnect_later: true } })).toMatchObject({ result: { ok: true } });
  });
  it('uses the live referenced catalog and its API surface for a new account review', async () => {
    const f = fixture(); await f.install(pack());
    const catalog = f.deps.localManifestStore!.getManifest('mail-tools')!;
    f.deps.registry!.register({ ...catalog, operations: Object.fromEntries(Object.entries(catalog.operations!).map(([id, op]) =>
      [id, { ...op, required_scopes: ['Mail.Read', 'Mail.Send'] }])) });
    f.deps.getManifest = () => catalog;
    const referenced: BulkPackManifest = { ...pack(), slug: 'new-reference',
      connection_requirements: [...getSeededConnectionRequirements('onedrive')],
      contents: [{ type: 'ingredient', slug: 'mail-tools', version: 1 }] };
    expect((await f.preview(referenced))!.changes[0]).toMatchObject({ slot: 'onedrive', required_scopes: ['Mail.Read', 'Mail.Send'],
      api_base: 'https://graph.microsoft.com/v1.0', connections: [expect.objectContaining({ name: 'native', coverage: 'missing', missing_scopes: ['Mail.Send'] })] });
  });
  it('makes every account unknown if a later referenced catalog cannot resolve its operations', async () => {
    const f = fixture(); await f.install(pack());
    const catalog = f.deps.localManifestStore!.getManifest('mail-tools')!;
    const manifest: BulkPackManifest = { ...pack(), contents: [...pack().contents!,
      { type: 'ingredient', slug: 'unknown-catalog', version: 1 }] };
    f.deps.registry!.register({ ...catalog, slug: 'unknown-catalog', operations: undefined });
    expect(await f.preview(manifest)).toMatchObject({ resolved: false,
      changes: [expect.objectContaining({ connections: [expect.objectContaining({ coverage: 'unknown', missing_scopes: [] })] })] });
  });
  it('reports removed scopes on a prototype-like installed slot without reading inherited properties', async () => {
    const f = fixture(); const prototypeSlot = (scopes: string[], version: number): BulkPackManifest => {
      const manifest = pack(scopes, version);
      return { ...manifest, contents: manifest.contents!.map(content => content.type !== 'composition' ? content : {
        ...content, composition: { ...content.composition, ingredients: content.composition.ingredients.map(ingredient => ({
          ...ingredient, http: { ...ingredient.http!, connection: '__proto__' },
        })) },
      }) };
    };
    expect(await f.install(prototypeSlot(['Mail.Read'], 1))).toMatchObject({ result: { ok: true } });
    const incoming: BulkPackManifest = { ...prototypeSlot([], 2), manifest_version: 1, contents: undefined,
      recipes: [{ slug: 'local-task', version: 1 }] };
    const review = (await f.preview(incoming))!;
    expect(review.changes[0]).toMatchObject({ slot: '__proto__', required_scopes: [], removed_scopes: ['Mail.Read'] });
  });
  it.each(['same', 'separate'])('reviews and installs a dependency on the same origin with a %s sign-in', async signIn => {
    const f = fixture();
    const service = getSeededConnectionRequirements('onedrive')[0]!;
    const child: BulkPackManifest = { ...pack(), connection_requirements: [
      signIn === 'same' ? service : { ...service, vendor: 'graph_admin' },
    ] };
    const parent: BulkPackManifest = { ...pack(), slug: 'parent', connection_requirements: [service],
      dependencies: [{ type: 'pack', slug: child.slug, min_version: 1 }],
      contents: pack().contents!.map(content => content.type === 'composition'
        ? { ...content, composition: { ...content.composition, slug: 'parent-tools' } } : content) };
    f.deps.resolveDependencyManifest = slug => slug === child.slug ? child : null;
    const handlers = makePackInstallHandlers(f.deps)!;
    const preview = await handlers.handlers['packs.install_preview']({ manifest: parent }, undefined as never);
    expect(await handlePacksInstall(f.deps, { manifest: parent, chosen_connection: 'native', granted_permissions: ['install_bulk_pack'],
      vendor_permission_consent: { fingerprint: preview.vendor_permissions!.fingerprint, reconnect_later: true } })).toMatchObject({ result: { ok: true } });
    expect(f.deps.contractStore!.scan('installed_pack')).toHaveLength(2);
    const bindings = createConnectionCatalogBindingStore(f.deps.contractStore!).list();
    expect(bindings.find(b => b.installed_pack_id === parent.slug)?.connection_name).toBe('native');
    expect(bindings.find(b => b.installed_pack_id === child.slug)?.connection_name).toBe(signIn === 'same' ? 'native' : 'graph');
    expect(preview.vendor_permissions!.changes.find(change => change.pack_slug === child.slug)!.uses_selected_connection).toBe(signIn === 'same');
  });

  it('keeps a direct update on both accounts without a default until the owner picks a new one', async () => {
    const f = fixture();
    const store = f.deps.contractStore!;
    const bindings = createConnectionCatalogBindingStore(store);
    const defaults = createPackConnectionDefaultStore(store);
    const names = () => bindings.list().map(b => b.connection_name).sort();
    f.views(['archive', 'other', 'graph'].map(name => connection(name)));
    f.deps.sharedSignInConnections = async () => [{ connection_name: 'other', display_name: 'Other' }];
    const install = async (version: number, chosen?: string) => {
      const manifest = pack(['Mail.Read'], version);
      const { result } = await handlePacksInstall(f.deps, { manifest, granted_permissions: ['install_bulk_pack'],
        ...(chosen ? { chosen_connection: chosen } : {}), ...(version === 1 ? { also_connections: ['other'] } : {}),
        vendor_permission_consent: { fingerprint: (await f.preview(manifest))!.fingerprint, reconnect_later: true } });
      expect(result.ok, result.failure?.message).toBe(true);
    };
    await install(1, 'archive');
    defaults.clear(pack().slug, 'graph');
    expect(names()).toEqual(['archive', 'other']);
    await install(2);
    expect(names()).toEqual(['archive', 'other']);
    expect(defaults.get(pack().slug, 'graph')).toBeUndefined();
    // Neither account is set up now. The unrelated account called "graph"
    // still needs the owner's choice, even though its name matches the slot.
    f.views([connection('graph')]);
    f.deps.isConnectionSetUp = name => name === 'graph';
    await install(3);
    expect(names()).toEqual(['archive', 'other']);
    expect(defaults.get(pack().slug, 'graph')).toBeUndefined();
    await install(4, 'graph');
    expect(names()).toEqual(['graph']);
    expect(defaults.get(pack().slug, 'graph')).toBe('graph');
  });
  it.each([
    { scenario: 'one saved account', accounts: ['native'], defaultName: 'native', chosen: 'suite' },
    { scenario: 'a different default', accounts: ['native', 'suite'], defaultName: 'native', chosen: 'suite' },
    { scenario: 'two accounts without a default', accounts: ['native', 'other'], defaultName: undefined, chosen: 'suite' },
    { scenario: 'no choice on either pack', accounts: ['native', 'other'], defaultName: undefined, chosen: undefined },
    { scenario: 'the default was deleted', accounts: ['native', 'other'], defaultName: undefined, chosen: 'suite', deleted: true },
    { scenario: 'the only account was deleted', accounts: ['native'], defaultName: undefined, chosen: 'suite', deleted: true },
    { scenario: 'only an MCP namesake remains', accounts: ['native'], defaultName: undefined, chosen: 'suite', deleted: true, namesake: true },
    { scenario: 'another vendor at the same address reuses the name', accounts: ['native'], defaultName: undefined, chosen: 'suite', deleted: true, reused: 'vendor' },
    { scenario: 'the same vendor at another address reuses the name', accounts: ['native'], defaultName: undefined, chosen: 'suite', deleted: true, reused: 'address' },
  ])('reviews and updates a dependency on its own accounts with $scenario', async ({ accounts, defaultName, chosen, deleted, namesake, reused }) => {
    const f = fixture();
    const store = f.deps.contractStore!;
    const defaults = createPackConnectionDefaultStore(store);
    const bindings = createConnectionCatalogBindingStore(store);
    const service = getSeededConnectionRequirements('onedrive');
    const old = { ...pack(), connection_requirements: [...service] };
    const child = { ...pack(['Mail.Read', 'Mail.Send'], 2), connection_requirements: [...service] };
    const parent: BulkPackManifest = { ...pack(), slug: 'parent', connection_requirements: [...service],
      dependencies: [{ type: 'pack', slug: child.slug, min_version: 2 }],
      contents: pack(['Calendars.Read']).contents!.map(content => content.type === 'composition'
        ? { ...content, composition: { ...content.composition, slug: 'parent-tools' } } : content) };
    const saved = createConnectionStore(f.db);
    wirePackConnectionDefaultCleanup(saved, defaults);
    const save = (kind: 'api' | 'mcp', name: string, changed?: string) => saved.upsert({ kind, name, display_name: name,
      config_json: JSON.stringify({ vendor: changed === 'vendor' ? 'graph_admin' : service[0]!.vendor,
        base_url: changed === 'address' ? 'https://other.example' : service[0]!.api_base }),
      auth_ciphertext: 'sesame-unused', enrolled_at: 1, updated_at: 1 });
    for (const name of ['native', 'suite', 'other']) save('api', name);
    if (namesake) save('mcp', 'native');
    const refreshViews = () => f.views(saved.list({ kind: 'api' }).map(row => ({ ...connection(row.name), ...connectionViewFromRow(row) })));
    refreshViews();
    Object.assign(f.deps, withSharedSignInConnections(f.deps, packConnectionsDepsFrom(f.deps, { store: saved })));
    f.deps.resolveDependencyManifest = slug => slug === child.slug ? child : null;
    f.deps.sharedSignInConnections = async () => accounts.slice(1).map(name => ({ connection_name: name, display_name: name }));
    const consent = (fingerprint: string) => ({ fingerprint, reconnect_later: true as const });
    const granted_permissions = ['install_bulk_pack'];
    const installed = await handlePacksInstall(f.deps, { manifest: old, chosen_connection: 'native',
      also_connections: accounts.slice(1), granted_permissions, vendor_permission_consent: consent((await f.preview(old))!.fingerprint) });
    expect(installed.result.ok).toBe(true);
    if (deleted) {
      saved.delete('api', 'native');
      if (reused) save('api', 'native', reused);
      refreshViews();
    } else if (!defaultName) defaults.clear(child.slug, 'graph');
    const list = (slug: string) => bindings.list().filter(row => row.installed_pack_id === slug).map(row => row.connection_name).sort();
    expect(list(child.slug)).toEqual(accounts);
    expect(defaults.get(child.slug, 'graph')).toBe(defaultName);
    const live = accounts.filter(name => !deleted || name !== 'native');
    const handlers = makePackInstallHandlers(f.deps)!.handlers;
    const preview = await handlers['packs.install_preview']({ manifest: parent }, undefined as never);
    const review = preview.vendor_permissions!;
    if (reused) expect(review.changes.find(change => change.pack_slug === child.slug)!.connections.map(c => c.name)).not.toContain('native');
    const updated = await handlePacksInstall(f.deps, { manifest: parent, chosen_connection: chosen,
      granted_permissions, vendor_permission_consent: consent(review.fingerprint) });
    expect(updated.result.ok, updated.result.failure?.message).toBe(true);
    expect(list(parent.slug)).toEqual([chosen ?? 'graph']);
    expect(list(child.slug)).toEqual(live.length ? accounts : ['suite']);
    expect(defaults.get(child.slug, 'graph')).toBe(live.length ? defaultName : 'suite');
    expect(review.changes.find(change => change.pack_slug === child.slug)).toMatchObject({
      uses_selected_connection: !live.length, current_connections: live, added_scopes: ['Mail.Send'],
    });
  });

  it('hands on a choice deleted just before the first write, never the account that has the pack\'s authored name', async () => {
    const f = fixture();
    const service = getSeededConnectionRequirements('onedrive');
    const child: BulkPackManifest = { ...pack([]), connection_requirements: [...service] };
    const root: BulkPackManifest = { ...pack([]), slug: 'root', connection_requirements: [...service],
      dependencies: [{ type: 'pack', slug: child.slug }],
      contents: pack([]).contents!.map(content => content.type === 'composition'
        ? { ...content, composition: { ...content.composition, slug: 'root-tools' } } : content) };
    f.deps.resolveDependencyManifest = slug => slug === child.slug ? child : null;
    // "graph" is the name in the pack. Here it is another service's account.
    let saved = ['chosen'];
    f.deps.isConnectionSetUp = name => saved.includes(name);
    f.deps.aroundUpdate = async update => { saved = []; return update(); };
    const { result } = await handlePacksInstall(f.deps, { manifest: root, chosen_connection: 'chosen', granted_permissions: ['install_bulk_pack'] });
    expect(result.ok, result.failure?.message).toBe(true);
    expect(createConnectionCatalogBindingStore(f.deps.contractStore!).list().map(b => [b.installed_pack_id, b.connection_name]).sort())
      .toEqual([[child.slug, 'chosen'], ['root', 'chosen']]);
  });

  it.each([
    { members: 'in use', first: [['suite'], 'native'] },
    { members: 'without an account', first: [['core', 'member', 'suite'], 'picked'] },
  ])('the first install of a suite over members $members gives them its pick only when they have none, an update always', async ({ members, first }) => {
    const f = fixture();
    const service = getSeededConnectionRequirements('onedrive')[0]!;
    const defaults = createPackConnectionDefaultStore(f.deps.contractStore!);
    const part = (slug: string, version: number, parts: string[] = []): BulkPackManifest => ({
      ...pack(['Mail.Read'], version), slug, connection_requirements: [slug === 'core' ? service : { ...service, from_pack: 'core' }],
      dependencies: parts.map(name => ({ type: 'pack' as const, slug: name, min_version: version })),
      contents: pack().contents!.map(content => content.type === 'composition'
        ? { ...content, composition: { ...content.composition, slug: slug + '-tools' } } : content),
    });
    f.views([connection('native'), connection('picked')]);
    const install = async (version: number, chosen = 'picked', manifest = part('suite', version, ['core', 'member'])) => {
      f.deps.resolveDependencyManifest = slug => [part('core', version), part('member', version, ['core'])].find(p => p.slug === slug) ?? null;
      const review = (await makePackInstallHandlers(f.deps)!.handlers['packs.install_preview']({ manifest }, undefined as never)).vendor_permissions!;
      const { result } = await handlePacksInstall(f.deps, { manifest, chosen_connection: chosen, granted_permissions: ['install_bulk_pack'],
        vendor_permission_consent: { fingerprint: review.fingerprint, reconnect_later: true } });
      expect(result.ok, result.failure?.message).toBe(true);
      return [review.changes.filter(c => c.uses_selected_connection).map(c => c.pack_slug).sort(), defaults.get('core', 'graph')];
    };
    await install(1, 'native', part('member', 1, ['core']));
    if (members !== 'in use') f.deps.isConnectionSetUp = name => name !== 'native';
    expect(await install(2)).toEqual(first);
    expect(await install(3)).toEqual([['core', 'member', 'suite'], 'picked']);
  });

  it('passes the suite choice through a pack keeping its own account to a new pack below it', async () => {
    const f = fixture();
    const service = getSeededConnectionRequirements('onedrive');
    const part = (slug: string, version: number, child?: BulkPackManifest): BulkPackManifest => ({
      ...pack(['Mail.Read'], version), slug, connection_requirements: [...service],
      dependencies: child ? [{ type: 'pack', slug: child.slug, min_version: child.version }] : [],
      contents: pack().contents!.map(content => content.type === 'composition'
        ? { ...content, composition: { ...content.composition, slug: slug + '-tools' } } : content),
    });
    f.views([connection('native'), connection('suite')]);
    expect((await f.install(part('middle', 1))).result.ok).toBe(true);
    const leaf = part('leaf', 1);
    const middle = part('middle', 2, leaf);
    const root = part('root', 1, middle);
    f.deps.resolveDependencyManifest = slug => [middle, leaf].find(pack => pack.slug === slug) ?? null;
    const preview = await makePackInstallHandlers(f.deps)!.handlers['packs.install_preview']({ manifest: root }, undefined as never);
    const review = preview.vendor_permissions!;
    expect(review.changes.filter(c => c.uses_selected_connection).map(c => c.pack_slug).sort()).toEqual(['leaf', 'root']);
    const { result } = await handlePacksInstall(f.deps, { manifest: root, chosen_connection: 'suite',
      granted_permissions: ['install_bulk_pack'], vendor_permission_consent: { fingerprint: review.fingerprint, reconnect_later: true } });
    expect(result.ok, result.failure?.message).toBe(true);
    const bound = createConnectionCatalogBindingStore(f.deps.contractStore!).list();
    expect(bound.filter(b => b.connection_name === 'suite').map(b => b.installed_pack_id).sort()).toEqual(['leaf', 'root']);
    expect(bound.find(b => b.installed_pack_id === 'middle')?.connection_name).toBe('native');
  });

  it('rejects malformed consent on both install entry points before fetching or writing', async () => {
    const f = fixture();
    const malformed = { fingerprint: 'a'.repeat(64), reconnect_later: 'true' } as never;
    await expect(handlePacksInstall(f.deps, { manifest: pack(), granted_permissions: [], vendor_permission_consent: malformed }))
      .rejects.toMatchObject({ code: 'bad_request' });
    await expect(installPackBySlug(f.deps, { slug: 'mail-permissions', granted_permissions: [], vendor_permission_consent: malformed }))
      .rejects.toMatchObject({ code: 'bad_request' });
    expect(f.deps.contractStore!.scan('installed_pack')).toHaveLength(0);
  });
});
