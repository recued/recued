/** Install seam 5c — `packs.installBySlug` + `recipe.installBySlug` handlers.
 *
 *  The keystone both apex entry points need: install a marketplace pack /
 *  recipe BY SLUG. These tests exercise the marketplace-fetch path with an
 *  injected mock `marketplaceFetch` (no network) against a real in-memory
 *  `RecipeStore`:
 *
 *    - `installPackBySlug` fetches the manifest, resolves each constituent
 *      recipe from the marketplace (NOT bundled on disk), and reuses the
 *      EXISTING `handlePacksInstall` transaction verbatim.
 *    - The resolved recipe preserves the marketplace recipe row's authoritative
 *      `publisher_id`; a containing pack cannot relabel a cross-publisher recipe.
 *    - The by-VALUE `packs.install` stays bundled-only (no resolver) — a
 *      non-bundled recipe resolves as `not_found` (behaviour UNCHANGED).
 *    - Marketplace 404 / fetch-error / validation surface as `ok: false`
 *      result-body failures; only arg-shape problems throw `bad_request`.
 *    - `recipe.installBySlug` fetches one recipe, validates it, and persists
 *      it with the MARKETPLACE-authoritative publisher_id + `'pair-sync'`
 *      source.
 *
 *  ⛔ Reads no file of the shipped catalogue, so it runs in public CI. The
 *  Browser Toolkit case, which reads that pack, is
 *  `install-by-slug-browser-toolkit.test.ts`. */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BULK_INSTALL_PACK_VERSION,
  BULK_PACK_INSTALL_PERMISSION,
  OWNER_CONTRACT_ID,
  recipeGrantEntry,
  RpcError,
  type BulkPackManifest,
  type RecipeDefinition,
} from '@recued/contracts';
import type { MarketplaceRecipeResult } from '@recued/marketplace';

import {
  handlePacksInstall,
  installPackBySlug,
  installRecipeBySlug,
  makePackInstallHandlers,
  packInstallWrites,
  previewRecipeInstallBySlug,
  resolvePackBySlug,
} from '../pack-install-handler.js';
import { recordPackInventory, removePackInventory } from '../pack-inventory.js';
import { installRecipeGrantSeed } from '../recipe-grant-seed.js';
import { createRecipeStore, type RecipeStore } from '../recipe-store.js';
import { createContractGrantEntryStore } from '../storage/contract-grant-entry-store.js';
import { createContractStore } from '../storage/contract-store.js';

// ────────────────────────────────────────────────────────────────
// Scaffolding
// ────────────────────────────────────────────────────────────────

let dir: string;
let db: Database.Database;
let recipeStore: RecipeStore;

/** A valid, transform-only recipe (parses with no error-severity issues —
 *  modelled on the recipe-save-handler `validRecipe`). */
const recipeDef = (recipe_id: string): RecipeDefinition =>
  ({
    recipe_id,
    version: 1,
    ttl: 300,
    metadata: {
      name: `Name of ${recipe_id}`,
      description: 'install-seam-5c fixture',
      author: 'recued-core',
      supported_platforms: ['test'],
      tags: ['test', 'fixture', 'transform'],
    },
    variables: {
      greeting: { type: 'string', default: '', label: 'Greeting' },
    },
    steps: [
      {
        id: 'has_greeting',
        transform: 'compare',
        left: '{{config.greeting}}',
        operator: 'is_not_empty',
      },
    ],
    output: { sidebar: [{ type: 'summary', source: 'step.has_greeting' }] },
  }) as unknown as RecipeDefinition;

/** An invalid recipe — a step missing the required `id` (parseRecipe surfaces
 *  an error-severity issue, so it never persists). */
const invalidRecipeDef = (recipe_id: string): RecipeDefinition =>
  ({
    ...(recipeDef(recipe_id) as unknown as Record<string, unknown>),
    steps: [{ transform: 'compare', left: '{{config.greeting}}', operator: 'is_not_empty' }],
  }) as unknown as RecipeDefinition;

/** Build the `{ recipe_id, publisher_id, version, recipe_hash, recipe }` row
 *  the marketplace returns. `publisher_id` is set distinct from the recipe's
 *  `metadata.author` so the publisher-stamping assertions can tell them apart
 *  (the fixture-value-coincidence lesson). */
const marketplaceRow = (
  recipe_id: string,
  publisher_id: string,
  recipe: RecipeDefinition = recipeDef(recipe_id),
): MarketplaceRecipeResult => ({
  recipe_id,
  publisher_id,
  version: recipe.version ?? 1,
  recipe_hash: 'sha256:fixture',
  recipe,
});

const baseManifest = (overrides: Partial<BulkPackManifest> = {}): BulkPackManifest => ({
  manifest_version: BULK_INSTALL_PACK_VERSION,
  slug: 'remote-pack',
  publisher: 'recued-core',
  name: 'install-seam-5c remote pack',
  description: 'fixture',
  version: 1,
  recipes: [{ slug: 'remote-recipe', version: 1 }],
  requires: [BULK_PACK_INSTALL_PERMISSION],
  tags: [],
  ...overrides,
});

/** A JSON-ish Response stand-in (avoids depending on a global `Response`).
 *  Covers the fields `fetchBulkPackBySlug` / `fetchRecipeBySlug` read. */
const jsonResponse = (status: number, body: unknown): Response =>
  ({
    status,
    ok: status >= 200 && status < 300,
    statusText: status === 404 ? 'Not Found' : 'OK',
    json: async () => body,
  }) as unknown as Response;

interface MockRoutes {
  /** slug → manifest (omit / null ⇒ 404). */
  packs?: Record<string, BulkPackManifest | null>;
  /** slug → marketplace recipe row (omit / null ⇒ 404). */
  recipes?: Record<string, MarketplaceRecipeResult | null>;
  /** Throw a network error for any URL this matches. */
  errorOn?: (url: string) => boolean;
}

/** A `fetch` that routes the apex install artifacts `/packs/<slug>.json` +
 *  `/recipes/<slug>.json` to fixtures. Wraps each body in the legacy
 *  `{ data, meta }` envelope, which the fetchers still accept by shape-detection
 *  (the bare-manifest path is covered in the marketplace-package unit tests). */
const makeMockFetch = (routes: MockRoutes): typeof globalThis.fetch =>
  (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (routes.errorOn?.(url)) throw new Error('marketplace network down');
    const packMatch = url.match(/\/packs\/([^/?]+)\.json(?:$|\?)/);
    if (packMatch) {
      const slug = decodeURIComponent(packMatch[1]);
      const manifest = routes.packs?.[slug];
      if (manifest == null) return jsonResponse(404, null);
      return jsonResponse(200, { data: manifest, meta: {} });
    }
    const recipeMatch = url.match(/\/recipes\/([^/?]+)\.json(?:$|\?)/);
    if (recipeMatch) {
      const slug = decodeURIComponent(recipeMatch[1]);
      const row = routes.recipes?.[slug];
      if (row == null) return jsonResponse(404, null);
      return jsonResponse(200, { data: row, meta: {} });
    }
    return jsonResponse(404, null);
  }) as typeof globalThis.fetch;

beforeEach(() => {
  // Empty bundled dir — the by-slug path must resolve recipes from the
  // marketplace, NOT from disk.
  dir = mkdtempSync(join(tmpdir(), 'recued-install-5c-'));
  db = new Database(':memory:');
  recipeStore = createRecipeStore(dir, db);
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

// ────────────────────────────────────────────────────────────────
// installPackBySlug — happy path + publisher stamping
// ────────────────────────────────────────────────────────────────

describe('installPackBySlug — marketplace-fetch path', () => {
  it('fetches the manifest + resolves a NON-bundled recipe from the marketplace', async () => {
    const marketplaceFetch = makeMockFetch({
      packs: { 'remote-pack': baseManifest() },
      recipes: { 'remote-recipe': marketplaceRow('remote-recipe', 'recued-core') },
    });

    const { result } = await installPackBySlug(
      { recipeStore, marketplaceFetch, packDir: dir },
      { slug: 'remote-pack', granted_permissions: [BULK_PACK_INSTALL_PERMISSION] },
    );

    expect(result.ok).toBe(true);
    expect(result.installed.map((e) => e.slug)).toEqual(['remote-recipe']);
    // The recipe was NOT bundled on disk — it only landed via the resolver.
    expect(recipeStore.listStored().map((r) => r.recipe_id)).toEqual(['remote-recipe']);
  });

  it('preserves a cross-publisher constituent recipe row publisher_id', async () => {
    // Manifest publisher ≠ constituent publisher. The pack reference does not
    // transfer authority over the recipe's identity or vault scope.
    const marketplaceFetch = makeMockFetch({
      packs: { 'remote-pack': baseManifest({ publisher: 'recued-core' }) },
      recipes: { 'remote-recipe': marketplaceRow('remote-recipe', 'other-publisher') },
    });

    const { result } = await installPackBySlug(
      { recipeStore, marketplaceFetch, packDir: dir },
      { slug: 'remote-pack', granted_permissions: [BULK_PACK_INSTALL_PERMISSION] },
    );

    expect(result.ok).toBe(true);
    const stored = recipeStore.getStored('remote-recipe');
    expect(stored?.publisher_id).toBe('other-publisher');
    expect(stored?.publisher_id).not.toBe('recued-core');
  });

  it('requires the exact resolved manifest review hash for a marketplace update', async () => {
    const incoming = baseManifest({ version: 2 });
    const routes: MockRoutes = {
      packs: { 'remote-pack': incoming },
      recipes: { 'remote-recipe': marketplaceRow('remote-recipe', 'recued-core') },
    };
    const marketplaceFetch = makeMockFetch(routes);
    const contractStore = createContractStore(db);
    recordPackInventory(contractStore, {
      pack_slug: 'remote-pack',
      pack_version: 1,
      contents: [],
      installed_at: 1,
    });

    const missing = await installPackBySlug(
      { recipeStore, marketplaceFetch, packDir: dir, contractStore },
      { slug: 'remote-pack', granted_permissions: [BULK_PACK_INSTALL_PERMISSION] },
    );
    expect(missing.result.failure?.code).toBe('review_stale');
    expect(recipeStore.listStored()).toEqual([]);

    const preview = await resolvePackBySlug(
      { recipeStore, marketplaceFetch, packDir: dir, contractStore },
      { slug: 'remote-pack' },
    );
    expect(preview.manifest_review_hash).toMatch(/^[0-9a-f]{64}$/);
    const accepted = await installPackBySlug(
      { recipeStore, marketplaceFetch, packDir: dir, contractStore },
      {
        slug: 'remote-pack',
        granted_permissions: [BULK_PACK_INSTALL_PERMISSION],
        expected_manifest_hash: preview.manifest_review_hash,
      },
    );
    expect(accepted.result.ok).toBe(true);
  });

  it('rejects an update when latest changed after the manifest review', async () => {
    const routes: MockRoutes = {
      packs: { 'remote-pack': baseManifest({ version: 2 }) },
      recipes: { 'remote-recipe': marketplaceRow('remote-recipe', 'recued-core') },
    };
    const marketplaceFetch = makeMockFetch(routes);
    const contractStore = createContractStore(db);
    recordPackInventory(contractStore, {
      pack_slug: 'remote-pack',
      pack_version: 1,
      contents: [],
      installed_at: 1,
    });
    const preview = await resolvePackBySlug(
      { recipeStore, marketplaceFetch, packDir: dir, contractStore },
      { slug: 'remote-pack' },
    );
    routes.packs!['remote-pack'] = baseManifest({
      version: 2,
      description: 'Changed after the consent surface rendered.',
    });

    const { result } = await installPackBySlug(
      { recipeStore, marketplaceFetch, packDir: dir, contractStore },
      {
        slug: 'remote-pack',
        granted_permissions: [BULK_PACK_INSTALL_PERMISSION],
        expected_manifest_hash: preview.manifest_review_hash,
      },
    );
    expect(result.failure?.code).toBe('review_stale');
    expect(recipeStore.listStored()).toEqual([]);
  });

  it('does not let a same-slug local bundled recipe shadow marketplace authority', async () => {
    const bundled = recipeDef('remote-recipe');
    bundled.metadata.name = 'Local bundled collision';
    writeFileSync(join(dir, 'remote-recipe.json'), JSON.stringify(bundled));
    recipeStore = createRecipeStore(dir, db);

    const marketplaceRecipe = recipeDef('remote-recipe');
    marketplaceRecipe.metadata.name = 'Marketplace authoritative body';
    const marketplaceFetch = makeMockFetch({
      packs: { 'remote-pack': baseManifest({ publisher: 'pack-publisher' }) },
      recipes: {
        'remote-recipe': marketplaceRow(
          'remote-recipe',
          'recipe-publisher',
          marketplaceRecipe,
        ),
      },
    });

    const { result } = await installPackBySlug(
      { recipeStore, marketplaceFetch, packDir: dir },
      { slug: 'remote-pack', granted_permissions: [BULK_PACK_INSTALL_PERMISSION] },
    );

    expect(result.ok).toBe(true);
    const stored = recipeStore.getStored('remote-recipe');
    expect(stored?.publisher_id).toBe('recipe-publisher');
    expect((JSON.parse(stored!.recipe_json) as RecipeDefinition).metadata.name)
      .toBe('Marketplace authoritative body');
  });

  it('does not fall back to a same-slug bundled recipe when the marketplace row is missing', async () => {
    writeFileSync(
      join(dir, 'remote-recipe.json'),
      JSON.stringify(recipeDef('remote-recipe')),
    );
    recipeStore = createRecipeStore(dir, db);
    const marketplaceFetch = makeMockFetch({
      packs: { 'remote-pack': baseManifest({ publisher: 'pack-publisher' }) },
      recipes: {},
    });

    const { result } = await installPackBySlug(
      { recipeStore, marketplaceFetch, packDir: dir },
      { slug: 'remote-pack', granted_permissions: [BULK_PACK_INSTALL_PERMISSION] },
    );

    expect(result.ok).toBe(false);
    expect(result.failure?.code).toBe('unresolved');
    expect(recipeStore.listStored()).toHaveLength(0);
  });

  it('rejects a marketplace constituent whose version drifted from the pack pin', async () => {
    const drifted = recipeDef('remote-recipe');
    drifted.version = 2;
    const marketplaceFetch = makeMockFetch({
      packs: { 'remote-pack': baseManifest() },
      recipes: { 'remote-recipe': marketplaceRow('remote-recipe', 'recued-core', drifted) },
    });

    const { result } = await installPackBySlug(
      { recipeStore, marketplaceFetch, packDir: dir },
      { slug: 'remote-pack', granted_permissions: [BULK_PACK_INSTALL_PERMISSION] },
    );

    expect(result.ok).toBe(false);
    expect(result.failure?.code).toBe('unresolved');
    expect(recipeStore.listStored()).toHaveLength(0);
  });

  it('accepts a constituent bundle matching the recipe row publisher when the pack publisher differs', async () => {
    const recipe = recipeDef('remote-recipe');
    recipe.metadata.recipe_bundle = 'other-publisher/outbound-follow-up-response';
    const marketplaceFetch = makeMockFetch({
      packs: { 'remote-pack': baseManifest({ publisher: 'recued-core' }) },
      recipes: { 'remote-recipe': marketplaceRow('remote-recipe', 'other-publisher', recipe) },
    });

    const { result } = await installPackBySlug(
      { recipeStore, marketplaceFetch, packDir: dir },
      { slug: 'remote-pack', granted_permissions: [BULK_PACK_INSTALL_PERMISSION] },
    );

    expect(result.ok).toBe(true);
    expect(recipeStore.getStored('remote-recipe')?.publisher_id).toBe('other-publisher');
  });

  it('rejects a constituent bundle matching the pack publisher but not the recipe row publisher', async () => {
    const recipe = recipeDef('remote-recipe');
    recipe.metadata.recipe_bundle = 'recued-core/outbound-follow-up-response';
    const marketplaceFetch = makeMockFetch({
      packs: { 'remote-pack': baseManifest({ publisher: 'recued-core' }) },
      recipes: { 'remote-recipe': marketplaceRow('remote-recipe', 'other-publisher', recipe) },
    });

    const { result } = await installPackBySlug(
      { recipeStore, marketplaceFetch, packDir: dir },
      { slug: 'remote-pack', granted_permissions: [BULK_PACK_INSTALL_PERMISSION] },
    );

    expect(result.ok).toBe(false);
    expect(result.failure?.code).toBe('validator_rejected');
    expect(result.failure?.message).toContain("must match publisher_id 'other-publisher'");
    expect(recipeStore.listStored()).toHaveLength(0);
  });

  it('returns ok:false / unresolved when the pack is not on the marketplace (404)', async () => {
    const marketplaceFetch = makeMockFetch({ packs: {} });
    const { result } = await installPackBySlug(
      { recipeStore, marketplaceFetch, packDir: dir },
      { slug: 'no-such-pack', granted_permissions: [] },
    );
    expect(result.ok).toBe(false);
    expect(result.failure?.code).toBe('unresolved');
    expect(recipeStore.listStored()).toHaveLength(0);
  });

  it('maps a manifest fetch error to ok:false / unexpected (no rpc throw)', async () => {
    const marketplaceFetch = makeMockFetch({ errorOn: (u) => u.includes('/packs/') });
    const { result } = await installPackBySlug(
      { recipeStore, marketplaceFetch, packDir: dir },
      { slug: 'remote-pack', granted_permissions: [] },
    );
    expect(result.ok).toBe(false);
    expect(result.failure?.code).toBe('unexpected');
  });

  it('a constituent-recipe fetch error becomes ok:false / unexpected (not a raw throw)', async () => {
    const marketplaceFetch = makeMockFetch({
      packs: { 'remote-pack': baseManifest() },
      errorOn: (u) => u.includes('/recipes/'),
    });
    const { result } = await installPackBySlug(
      { recipeStore, marketplaceFetch, packDir: dir },
      { slug: 'remote-pack', granted_permissions: [BULK_PACK_INSTALL_PERMISSION] },
    );
    expect(result.ok).toBe(false);
    expect(result.failure?.code).toBe('unexpected');
    expect(recipeStore.listStored()).toHaveLength(0);
  });

  it('a missing constituent recipe (404) fails the install as unresolved', async () => {
    const marketplaceFetch = makeMockFetch({
      packs: { 'remote-pack': baseManifest() },
      recipes: {}, // remote-recipe → 404 → resolver returns null → not_found
    });
    const { result } = await installPackBySlug(
      { recipeStore, marketplaceFetch, packDir: dir },
      { slug: 'remote-pack', granted_permissions: [BULK_PACK_INSTALL_PERMISSION] },
    );
    expect(result.ok).toBe(false);
    expect(result.failure?.code).toBe('unresolved');
  });

  it('a constituent recipe whose id mismatches the pinned slug fails as unresolved (slug-confusion guard)', async () => {
    // fetchRecipeBySlug('remote-recipe') returns a row whose recipe_id is
    // 'wrong-id' — the resolver must reject it (return null → not_found).
    const marketplaceFetch = makeMockFetch({
      packs: { 'remote-pack': baseManifest() },
      recipes: { 'remote-recipe': marketplaceRow('wrong-id', 'recued-core') },
    });
    const { result } = await installPackBySlug(
      { recipeStore, marketplaceFetch, packDir: dir },
      { slug: 'remote-pack', granted_permissions: [BULK_PACK_INSTALL_PERMISSION] },
    );
    expect(result.ok).toBe(false);
    expect(result.failure?.code).toBe('unresolved');
    expect(recipeStore.listStored()).toHaveLength(0);
  });

  it('throws bad_request on a missing slug (arg-shape error stays on the error channel)', async () => {
    await expect(
      installPackBySlug(
        { recipeStore, marketplaceFetch: makeMockFetch({}), packDir: dir },
        { granted_permissions: [] } as unknown as { slug: string; granted_permissions: string[] },
      ),
    ).rejects.toBeInstanceOf(RpcError);
  });
});

// ────────────────────────────────────────────────────────────────
// By-value packs.install stays bundled-only (the safe default)
// ────────────────────────────────────────────────────────────────

describe('by-value packs.install — bundled-only is UNCHANGED', () => {
  it('a non-bundled recipe resolves as not_found (no resolver injected)', async () => {
    // No `resolveMarketplaceRecipe` / `marketplaceFetch` → the by-value path
    // never reaches the marketplace; a non-bundled slug stays not_found.
    const { result } = await handlePacksInstall(
      { recipeStore, packDir: dir },
      { manifest: baseManifest(), granted_permissions: [BULK_PACK_INSTALL_PERMISSION] },
    );
    expect(result.ok).toBe(false);
    expect(result.failure?.code).toBe('unresolved');
    expect(recipeStore.listStored()).toHaveLength(0);
  });
});

// ────────────────────────────────────────────────────────────────
// installRecipeBySlug — single-recipe install
// ────────────────────────────────────────────────────────────────

describe('installRecipeBySlug — marketplace-fetch path', () => {
  it('fetches + persists a recipe with the marketplace-authoritative publisher_id', async () => {
    const marketplaceFetch = makeMockFetch({
      recipes: { 'solo-recipe': marketplaceRow('solo-recipe', 'trusted-publisher') },
    });

    const { result } = await installRecipeBySlug(
      { recipeStore, marketplaceFetch },
      { slug: 'solo-recipe' },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('unreachable');
    expect(result.recipe_id).toBe('solo-recipe');
    expect(result.version).toBe(1);
    expect(result.name).toBe('Name of solo-recipe');
    expect(result.publisher_id).toBe('trusted-publisher');

    const stored = recipeStore.getStored('solo-recipe');
    expect(stored).not.toBeNull();
    // publisher_id is the marketplace row's, NOT the recipe's metadata.author.
    expect(stored?.publisher_id).toBe('trusted-publisher');
    expect(stored?.publisher_id).not.toBe('recued-core');
    expect(stored?.source).toBe('pair-sync');
  });

  it('rejects direct installation of a bundled recipe and returns its pack slug', async () => {
    const recipe = recipeDef('solo-recipe');
    recipe.metadata.recipe_bundle = 'trusted-publisher/sales-assist';
    const marketplaceFetch = makeMockFetch({
      recipes: { 'solo-recipe': marketplaceRow('solo-recipe', 'trusted-publisher', recipe) },
    });

    const { result } = await installRecipeBySlug(
      { recipeStore, marketplaceFetch },
      { slug: 'solo-recipe' },
    );

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('unreachable');
    expect(result.failure).toEqual({
      code: 'bundle_pack_required',
      message: 'recipe.installBySlug: recipe "solo-recipe" must be installed through pack "sales-assist"',
      pack_slug: 'sales-assist',
    });
    expect(recipeStore.listStored()).toHaveLength(0);
  });

  it('returns ok:false / not_found when the recipe is not on the marketplace (404)', async () => {
    const { result } = await installRecipeBySlug(
      { recipeStore, marketplaceFetch: makeMockFetch({ recipes: {} }) },
      { slug: 'no-such-recipe' },
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('unreachable');
    expect(result.failure.code).toBe('not_found');
    expect(recipeStore.listStored()).toHaveLength(0);
  });

  it('returns ok:false / fetch_error on a network failure (no rpc throw)', async () => {
    const { result } = await installRecipeBySlug(
      { recipeStore, marketplaceFetch: makeMockFetch({ errorOn: () => true }) },
      { slug: 'solo-recipe' },
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('unreachable');
    expect(result.failure.code).toBe('fetch_error');
  });

  it('returns ok:false / validator_rejected for an invalid recipe (never persists)', async () => {
    const marketplaceFetch = makeMockFetch({
      recipes: {
        'bad-recipe': marketplaceRow('bad-recipe', 'recued-core', invalidRecipeDef('bad-recipe')),
      },
    });
    const { result } = await installRecipeBySlug({ recipeStore, marketplaceFetch }, { slug: 'bad-recipe' });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('unreachable');
    expect(result.failure.code).toBe('validator_rejected');
    expect(recipeStore.listStored()).toHaveLength(0);
  });

  it('D-201 rejects direct installation of a standalone webhook recipe without an owner ingress selection', async () => {
    const recipe = recipeDef('webhook-recipe');
    recipe.webhook_requirements = [{
      binding: 'generic_delivery',
      profile_ids: ['generic.static-header-token.v1'],
      required_event_types: ['delivery'],
      registration_modes: ['manual'],
      environment_policy: 'any',
      decoded_payload_access: 'metadata_only',
      source_truth_policy: 'delivery_payload_allowed',
    }];
    recipe.webhook_triggers = [{ binding: 'generic_delivery', event_types: ['delivery'] }];
    const marketplaceFetch = makeMockFetch({
      recipes: { 'webhook-recipe': marketplaceRow('webhook-recipe', 'trusted-publisher', recipe) },
    });

    const { result } = await installRecipeBySlug(
      { recipeStore, marketplaceFetch },
      { slug: 'webhook-recipe' },
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('unreachable');
    expect(result.failure.code).toBe('validator_rejected');
    expect(result.failure.message).toContain('owner-selected ingress binding');
    expect(recipeStore.listStored()).toHaveLength(0);
  });

  it('D-201 does not let direct install shadow an existing Kitchen webhook recipe', async () => {
    const existing = recipeDef('webhook-shadow-guard');
    existing.webhook_requirements = [{
      binding: 'generic_delivery',
      profile_ids: ['generic.static-header-token.v1'],
      required_event_types: ['delivery'],
      decoded_payload_access: 'metadata_only',
      source_truth_policy: 'delivery_payload_allowed',
    }];
    existing.webhook_triggers = [{ binding: 'generic_delivery', event_types: ['delivery'] }];
    recipeStore.save(existing, 'kitchen', 'inline');
    const marketplaceFetch = makeMockFetch({
      recipes: {
        'webhook-shadow-guard': marketplaceRow(
          'webhook-shadow-guard',
          'trusted-publisher',
          recipeDef('webhook-shadow-guard'),
        ),
      },
    });

    const { result } = await installRecipeBySlug(
      { recipeStore, marketplaceFetch },
      { slug: 'webhook-shadow-guard' },
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('unreachable');
    expect(result.failure.code).toBe('validator_rejected');
    expect(recipeStore.get('webhook-shadow-guard')?.webhook_triggers).toHaveLength(1);
  });

  it('returns ok:false / validator_rejected when recipe_bundle publisher does not match the row publisher_id', async () => {
    const recipe = recipeDef('solo-recipe');
    recipe.metadata.recipe_bundle = 'other-publisher/sales-assist';
    const marketplaceFetch = makeMockFetch({
      recipes: { 'solo-recipe': marketplaceRow('solo-recipe', 'trusted-publisher', recipe) },
    });

    const { result } = await installRecipeBySlug(
      { recipeStore, marketplaceFetch },
      { slug: 'solo-recipe' },
    );

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('unreachable');
    expect(result.failure.code).toBe('validator_rejected');
    expect(result.failure.message).toContain("must match publisher_id 'trusted-publisher'");
    expect(recipeStore.listStored()).toHaveLength(0);
  });

  it('returns ok:false / validator_rejected when the row id mismatches the requested slug (slug-confusion guard)', async () => {
    const marketplaceFetch = makeMockFetch({
      recipes: { 'requested-slug': marketplaceRow('other-id', 'recued-core') },
    });
    const { result } = await installRecipeBySlug(
      { recipeStore, marketplaceFetch },
      { slug: 'requested-slug' },
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('unreachable');
    expect(result.failure.code).toBe('validator_rejected');
    expect(recipeStore.listStored()).toHaveLength(0);
  });

  // D-410 ruling 17 — the guard's two halves, each alone: the warning before the install reads the same row.
  it('returns ok:false / validator_rejected when the row, or its recipe alone, names another recipe than the slug', async () => {
    for (const row of [
      marketplaceRow('other-id', 'recued-core', recipeDef('requested-slug')),
      marketplaceRow('requested-slug', 'recued-core', recipeDef('other-id')),
    ]) {
      const { result } = await installRecipeBySlug(
        { recipeStore, marketplaceFetch: makeMockFetch({ recipes: { 'requested-slug': row } }) },
        { slug: 'requested-slug' },
      );
      expect(result.ok ? undefined : result.failure.code).toBe('validator_rejected');
      expect(recipeStore.listStored()).toHaveLength(0);
    }
  });

  it('throws bad_request on a missing slug', async () => {
    await expect(
      installRecipeBySlug(
        { recipeStore, marketplaceFetch: makeMockFetch({}) },
        {} as unknown as { slug: string },
      ),
    ).rejects.toBeInstanceOf(RpcError);
  });
});

// Discover installs the packs a recipe needs first, and such a pack usually has the recipe itself. The recipe is then
// that pack's (D-247 D6), so its own install, sent next, has nothing left to write.
describe('installRecipeBySlug — a recipe an installed pack has', () => {
  const at = (version: number, publisher_id = 'recued-core'): MarketplaceRecipeResult =>
    marketplaceRow('remote-recipe', publisher_id, { ...recipeDef('remote-recipe'), version });
  /** What a page sends once the pack is in: the marketplace now serves `row`. */
  const installAfterThePack = async (row: MarketplaceRecipeResult, over: { packGone?: true } = {}) => {
    const contractStore = createContractStore(db);
    const pack = await installPackBySlug(
      { recipeStore, contractStore, packDir: dir,
        marketplaceFetch: makeMockFetch({ packs: { 'remote-pack': baseManifest() }, recipes: { 'remote-recipe': at(1) } }) },
      { slug: 'remote-pack', granted_permissions: [BULK_PACK_INSTALL_PERMISSION] },
    );
    expect(pack.result.ok).toBe(true);
    const before = recipeStore.getStored('remote-recipe');
    expect(before?.pack_slug).toBe('remote-pack');
    if (over.packGone) removePackInventory(contractStore, 'remote-pack');
    const saved: string[] = [];
    const { result } = await installRecipeBySlug(
      { recipeStore, contractStore, marketplaceFetch: makeMockFetch({ recipes: { 'remote-recipe': row } }),
        aroundUpdate: async (update, updated) => { saved.push(updated()); return update(); } },
      { slug: 'remote-recipe' },
    );
    return { result, before, after: recipeStore.getStored('remote-recipe'), saved };
  };

  it('is installed already at the version the pack brought: the install succeeds and writes nothing', async () => {
    const { result, before, after, saved } = await installAfterThePack(at(1));
    expect(result).toMatchObject({ ok: true, recipe_id: 'remote-recipe', version: 1, publisher_id: 'recued-core' });
    expect(after).toEqual(before);
    expect(saved).toEqual([]);
  });

  it('gets a newer version with its pack, never on its own: the answer names the pack to open', async () => {
    const { result, before, after, saved } = await installAfterThePack(at(2));
    expect(result).toMatchObject({ ok: false, failure: { code: 'bundle_pack_required', pack_slug: 'remote-pack' } });
    expect(after).toEqual(before);
    expect(saved).toEqual([]);
  });

  it("names a Records pack by its own name, not by its inventory's", async () => {
    const contractStore = createContractStore(db);
    recipeStore.save(recipeDef('remote-recipe'), 'recued-core', 'pair-sync', 1, 'records-4f2a');
    recordPackInventory(contractStore, {
      pack_slug: 'records-4f2a', authored_pack_slug: 'rental-book', publisher: 'recued-core', pack_version: 1, contents: [], installed_at: 1,
    });
    const { result } = await installRecipeBySlug(
      { recipeStore, contractStore, marketplaceFetch: makeMockFetch({ recipes: { 'remote-recipe': at(2) } }) }, { slug: 'remote-recipe' });
    expect(result).toMatchObject({ ok: false, failure: { code: 'bundle_pack_required', pack_slug: 'rental-book' } });
  });

  it("is not another publisher's recipe of the same id", async () => {
    const { result, before, after } = await installAfterThePack(at(1, 'other-publisher'));
    expect(result).toMatchObject({ ok: false, failure: { code: 'bundle_pack_required', pack_slug: 'remote-pack' } });
    expect(after).toEqual(before);
  });

  it('installs as the owner\'s own when the pack it is filed under is no longer installed', async () => {
    const { result, after, saved } = await installAfterThePack(at(2), { packGone: true });
    expect(result).toMatchObject({ ok: true, version: 2 });
    expect(after).toMatchObject({ version: 2, pack_slug: null });
    expect(saved).toEqual(['Name of remote-recipe']);
  });
});

/** A recipe of the owner's under the id of the one the marketplace serves. */
const theirs = (over: Partial<RecipeDefinition> = {}): RecipeDefinition => {
  const recipe = recipeDef('remote-recipe');
  return { ...recipe, metadata: { ...recipe.metadata, name: 'My own check' }, ...over } as RecipeDefinition;
};

// D-182, amended 2026-12-23 — a pack's recipe takes the place of the owner's under the same id: only once they say so.
describe('installPackBySlug — a recipe the owner wrote or changed', () => {
  const deps = (packs: Record<string, BulkPackManifest> = { 'remote-pack': baseManifest() }) => ({
    recipeStore, contractStore: createContractStore(db), packDir: dir,
    marketplaceFetch: makeMockFetch({ packs, recipes: {
      'remote-recipe': marketplaceRow('remote-recipe', 'recued-core'), 'front-recipe': marketplaceRow('front-recipe', 'recued-core'),
    } }),
  });
  const install = async (over: Record<string, unknown> = {}, on = deps()) =>
    (await installPackBySlug(on, { slug: 'remote-pack', granted_permissions: [BULK_PACK_INSTALL_PERMISSION], ...over })).result;
  const asks = {
    ok: false, installed: [],
    failure: {
      code: 'permission_denied',
      own_recipes: [{ recipe_id: 'remote-recipe', name: 'My own check', pack_name: 'install-seam-5c remote pack' }],
    },
  };

  it('is named, and nothing is installed; once the owner agrees it goes ahead and keeps theirs', async () => {
    recipeStore.save(theirs(), 'kitchen', 'inline', 1);
    const before = recipeStore.getStored('remote-recipe');
    const refused = await install();
    expect(refused).toMatchObject(asks);
    expect(refused.failure?.message).toContain('“My own check”');
    expect(recipeStore.getStored('remote-recipe')).toEqual(before);

    expect(await install({ replace_own_recipes: ['remote-recipe'] })).toMatchObject({ ok: true });
    expect(recipeStore.getStored('remote-recipe')).toMatchObject({ pack_slug: 'remote-pack', publisher_id: 'recued-core' });
    expect(recipeStore.ownCopy!('remote-recipe')).toMatchObject({ recipe_json: before!.recipe_json, publisher_id: 'kitchen' });
    // An update of that pack asks nothing: the recipe is the pack's now.
    expect(await install()).toMatchObject({ ok: true });
  });

  it('is asked about when the answer names another recipe only', async () => {
    recipeStore.save(theirs(), 'kitchen', 'inline', 1);
    expect(await install({ replace_own_recipes: ['front-recipe'] })).toMatchObject(asks);
  });

  it('is asked about under the publisher it was downloaded from too, once they changed it', async () => {
    recipeStore.save(theirs(), 'recued-core', 'inline', 1);
    expect(await install()).toMatchObject(asks);
  });

  it("is asked about when it is another publisher's", async () => {
    recipeStore.save(theirs(), 'someone-else', 'pair-sync', 1);
    expect(await install()).toMatchObject(asks);
  });

  it('is not asked about when it is an earlier download of the same recipe, or says the same', async () => {
    recipeStore.save(theirs({ version: 0 }), 'recued-core', 'pair-sync', 1);
    expect(await install()).toMatchObject({ ok: true });
    recipeStore.delete('remote-recipe');
    recipeStore.save(recipeDef('remote-recipe'), 'kitchen', 'inline', 1);
    expect(await install()).toMatchObject({ ok: true });
  });

  it("is not asked about when it is another pack's, not theirs", async () => {
    recipeStore.save(theirs(), 'someone-else', 'pair-sync', 1, 'other-pack');
    expect(await install()).toMatchObject({ ok: true });
  });

  // Its door is the owner's: the install refuses to take it over, whatever they answer.
  it('is not asked about when it has a webhook: the install is refused at once', async () => {
    recipeStore.save(theirs({ webhook_triggers: [{ binding: 'generic_delivery', event_types: ['delivery'] }] }), 'kitchen', 'inline', 1);
    const refused = await install();
    expect(refused).toMatchObject({ ok: false, failure: { code: 'validator_rejected', message: expect.stringContaining('cannot shadow webhook recipe') } });
    expect(refused.failure).not.toHaveProperty('own_recipes');
  });

  it('is asked about before the first pack goes in, when a pack the install brings in has it', async () => {
    recipeStore.save(theirs(), 'kitchen', 'inline', 1);
    const on = deps({
      'remote-pack': baseManifest(),
      'front-pack': baseManifest({
        slug: 'front-pack', name: 'Front', recipes: [{ slug: 'front-recipe', version: 1 }], dependencies: [{ type: 'pack', slug: 'remote-pack' }],
      }),
    });
    expect(await install({ slug: 'front-pack' }, on)).toMatchObject(asks);
    expect(recipeStore.getStored('front-recipe')).toBeNull();
    expect(await install({ slug: 'front-pack', replace_own_recipes: ['remote-recipe'] }, on)).toMatchObject({ ok: true });
    expect(recipeStore.getStored('remote-recipe')?.pack_slug).toBe('remote-pack');
  });

  // The warning about AI automations reads the same walk as a plan, and is asked first.
  it('does not stop a plan of the install', async () => {
    recipeStore.save(theirs(), 'kitchen', 'inline', 1);
    const writes = await packInstallWrites(deps(), 'packs.installBySlug', { slug: 'remote-pack', granted_permissions: [BULK_PACK_INSTALL_PERMISSION] });
    expect(writes?.map(({ recipe }) => recipe.recipe_id)).toEqual(['remote-recipe']);
  });

  it('refuses an answer that is not a list of recipe ids', async () => {
    for (const replace_own_recipes of ['remote-recipe', [1], ['']]) {
      await expect(install({ replace_own_recipes })).rejects.toMatchObject({ code: 'bad_request' });
    }
  });
});

// D-182, amended 2026-12-23 — so does the marketplace's own version of it, when they update it in Discover. Nothing can be
// removed later to bring theirs back, so they choose whether it is kept.
describe('installRecipeBySlug — a recipe the owner wrote or changed', () => {
  const update = async (over: Record<string, unknown> = {}, on: Partial<Parameters<typeof installRecipeBySlug>[0]> = {}) =>
    (await installRecipeBySlug({
      recipeStore,
      marketplaceFetch: makeMockFetch({ recipes: {
        'remote-recipe': marketplaceRow('remote-recipe', 'recued-core', { ...recipeDef('remote-recipe'), version: 4 }),
      } }),
      ...on,
    }, { slug: 'remote-recipe', ...over })).result;
  const asks = {
    ok: false,
    failure: { code: 'own_recipe', own_recipe: { name: 'My own check', copy_name: 'My version of My own check' } },
  };
  const ids = () => recipeStore.listStored().map(({ recipe_id }) => recipe_id).sort();

  it('is named, with the name a copy of it would get, and nothing changes', async () => {
    recipeStore.save(theirs(), 'kitchen', 'inline', 1);
    const before = recipeStore.listStored();
    const refused = await update();
    expect(refused).toMatchObject(asks);
    expect(refused).toMatchObject({ failure: { message: expect.stringContaining('“My own check”') } });
    expect(recipeStore.listStored()).toEqual(before);
  });

  it("'replace' puts the marketplace's in its place, and keeps no copy", async () => {
    recipeStore.save(theirs(), 'kitchen', 'inline', 1);
    expect(await update({ own_recipe: 'replace' })).toMatchObject({ ok: true, version: 4 });
    expect(recipeStore.getStored('remote-recipe')).toMatchObject({ version: 4, publisher_id: 'recued-core', source: 'pair-sync' });
    expect(ids()).toEqual(['remote-recipe']);
    // The next update asks nothing: the recipe is a download now.
    expect(await update()).toMatchObject({ ok: true });
  });

  it("'copy' first saves theirs as a recipe of its own, the same but for its id and name", async () => {
    recipeStore.save(theirs({ ttl: 77 }), 'kitchen', 'inline', 1);
    expect(await update({ own_recipe: 'copy' })).toMatchObject({ ok: true, version: 4 });
    expect(recipeStore.getStored('remote-recipe')).toMatchObject({ version: 4, publisher_id: 'recued-core' });
    const copy = recipeStore.getStored('remote-recipe-copy');
    expect(copy).toMatchObject({ publisher_id: 'kitchen', source: 'inline', pack_slug: null });
    expect(JSON.parse(copy!.recipe_json)).toEqual({
      ...theirs({ ttl: 77 }),
      recipe_id: 'remote-recipe-copy',
      metadata: { ...theirs().metadata, name: 'My version of My own check' },
    });
  });

  it('gives each further copy an id and a name of its own', async () => {
    for (const ttl of [77, 78]) {
      recipeStore.save(theirs({ ttl }), 'kitchen', 'inline', 1);
      await update({ own_recipe: 'copy' });
    }
    expect(ids()).toEqual(['remote-recipe', 'remote-recipe-copy', 'remote-recipe-copy-2']);
    expect(['remote-recipe-copy', 'remote-recipe-copy-2'].map((id) => [recipeStore.get(id)?.ttl, recipeStore.get(id)?.metadata.name]))
      .toEqual([[77, 'My version of My own check'], [78, 'My version 2 of My own check']]);
    // The question names the one it would get.
    recipeStore.save(theirs(), 'kitchen', 'inline', 1);
    expect(await update()).toMatchObject({ failure: { own_recipe: { copy_name: 'My version 3 of My own check' } } });
  });

  it("is asked about under the publisher it was downloaded from too, once they changed it, and when it is another publisher's", async () => {
    recipeStore.save(theirs(), 'recued-core', 'inline', 1);
    expect(await update()).toMatchObject(asks);
    recipeStore.save(theirs(), 'someone-else', 'pair-sync', 1);
    expect(await update()).toMatchObject(asks);
  });

  it('is not asked about when it is an earlier download, or says the same, whatever the answer', async () => {
    recipeStore.save(theirs(), 'recued-core', 'pair-sync', 1);
    expect(await update()).toMatchObject({ ok: true });
    recipeStore.save(recipeStore.get('remote-recipe')!, 'kitchen', 'inline', 1); // saved in the Kitchen as it was
    expect(await update()).toMatchObject({ ok: true });
    recipeStore.save(recipeStore.get('remote-recipe')!, 'kitchen', 'inline', 1);
    expect(await update({ own_recipe: 'copy' })).toMatchObject({ ok: true });
    expect(ids()).toEqual(['remote-recipe']);
  });

  it('leaves no copy behind when the update cannot be saved', async () => {
    recipeStore.save(theirs(), 'kitchen', 'inline', 1);
    const before = recipeStore.listStored();
    const held: RecipeStore = {
      ...recipeStore,
      save: (recipe, publisher_id, ...rest) => {
        if (publisher_id === 'recued-core') throw new Error('held by a release');
        recipeStore.save(recipe, publisher_id, ...rest);
      },
    };
    await expect(update({ own_recipe: 'copy' }, { recipeStore: held })).rejects.toThrow('held by a release');
    expect(recipeStore.listStored()).toEqual(before);
  });

  it("neither the copy nor the marketplace's is on for the owner's AI where theirs was off", async () => {
    const grants = createContractGrantEntryStore(createContractStore(db));
    installRecipeGrantSeed({ store: recipeStore, grants, now: () => 1 });
    const on = (publisher_id: string, recipe_id: string) => grants.get(OWNER_CONTRACT_ID, recipeGrantEntry(publisher_id, recipe_id));
    const marketplaceFetch = makeMockFetch({ recipes: {
      'remote-recipe': marketplaceRow('remote-recipe', 'recued-core', { ...recipeDef('remote-recipe'), version: 4, chat_exposed: true }),
    } });
    recipeStore.save(theirs(), 'kitchen', 'inline', 1);
    expect(on('kitchen', 'remote-recipe')).toBe(true);
    grants.set(OWNER_CONTRACT_ID, recipeGrantEntry('kitchen', 'remote-recipe'), false, 2, undefined, 'hand');

    await update({ own_recipe: 'copy' }, { grantEntryStore: grants, marketplaceFetch });
    expect(recipeStore.getStored('remote-recipe-copy')).not.toBeNull();
    expect([on('kitchen', 'remote-recipe-copy'), on('recued-core', 'remote-recipe')]).toEqual([false, false]);
  });

  it('refuses an answer it does not know', async () => {
    recipeStore.save(theirs(), 'kitchen', 'inline', 1);
    for (const own_recipe of ['keep', '', true, null]) {
      await expect(update({ own_recipe })).rejects.toMatchObject({ code: 'bad_request' });
    }
  });
});

// D-182, amended 2026-12-23 — Discover brings in the packs a recipe needs before the recipe. It asks first what the recipe's
// install would refuse, so that neither the owner's Cancel nor a recipe that cannot go in leaves those packs behind.
describe('previewRecipeInstallBySlug — what the install would refuse, before anything goes in', () => {
  const served = (metadata: Record<string, unknown> = {}) => {
    const recipe = recipeDef('remote-recipe');
    return marketplaceRow('remote-recipe', 'recued-core', { ...recipe, version: 4, metadata: { ...recipe.metadata, ...metadata } } as RecipeDefinition);
  };
  const deps = (row: MarketplaceRecipeResult = served()) => ({ recipeStore, marketplaceFetch: makeMockFetch({ recipes: { 'remote-recipe': row } }) });
  /** As the page asks it. */
  const ask = async (on: Parameters<typeof makePackInstallHandlers>[0] = deps(), slug = 'remote-recipe') =>
    makePackInstallHandlers(on)!.handlers['recipe.install_preview']({ slug }, {} as never);

  it("names the owner's own recipe in the install's own words, and writes nothing", async () => {
    recipeStore.save(theirs(), 'kitchen', 'inline', 1);
    const before = recipeStore.listStored();
    const preview = await ask();
    expect(preview.failure).toMatchObject({ code: 'own_recipe', own_recipe: { name: 'My own check', copy_name: 'My version of My own check' } });
    expect((await installRecipeBySlug(deps(), { slug: 'remote-recipe' })).result).toEqual({ ok: false, failure: preview.failure });
    expect(recipeStore.listStored()).toEqual(before);
  });

  it('has nothing to say of one that would go in, and saves none', async () => {
    expect(await ask()).toEqual({});
    expect(recipeStore.listStored()).toEqual([]);
    recipeStore.save(theirs({ version: 0 }), 'recued-core', 'pair-sync', 1);
    expect(await ask()).toEqual({});
    expect(recipeStore.getStored('remote-recipe')?.version).toBe(0);
  });

  it('says why when it cannot go in: one that needs a newer Recued, one the marketplace does not have', async () => {
    const newer = deps(served({ min_recued_version: '99.1.1' }));
    const { failure } = await ask(newer);
    expect(failure?.code).toBe('version_mismatch');
    expect((await installRecipeBySlug(newer, { slug: 'remote-recipe' })).result).toEqual({ ok: false, failure });
    expect((await ask(deps(), 'nowhere')).failure?.code).toBe('not_found');
  });

  // A pack the owner added from a file keeps its recipes as theirs.
  it('has nothing to say of one an installed pack has, from a file too: the install saves nothing', async () => {
    const contractStore = createContractStore(db);
    recordPackInventory(contractStore, { pack_slug: 'remote-pack', publisher: 'recued-core', pack_version: 1, contents: [], installed_at: 1 });
    for (const source of ['pair-sync', 'inline'] as const) {
      recipeStore.save(theirs({ version: 4 }), 'recued-core', source, 1, 'remote-pack');
      expect(await ask({ ...deps(), contractStore })).toEqual({});
      expect((await installRecipeBySlug({ ...deps(), contractStore }, { slug: 'remote-recipe' })).result.ok).toBe(true);
    }
  });

  it('throws bad_request on a missing slug', async () => {
    for (const args of [undefined, {}, { slug: '' }, { slug: 4 }]) {
      await expect(previewRecipeInstallBySlug(deps(), args as never)).rejects.toMatchObject({ code: 'bad_request' });
    }
  });
});

// ────────────────────────────────────────────────────────────────
// Add-a-pack (2026-07-01) — resolvePackBySlug (manifest-only consent preview)
// ────────────────────────────────────────────────────────────────

describe('resolvePackBySlug — manifest-only preview', () => {
  it('returns the fetched manifest WITHOUT installing anything', async () => {
    const marketplaceFetch = makeMockFetch({ packs: { 'remote-pack': baseManifest() } });
    const res = await resolvePackBySlug(
      { recipeStore, marketplaceFetch, packDir: dir },
      { slug: 'remote-pack' },
    );
    expect(res.manifest?.slug).toBe('remote-pack');
    expect(res.manifest_review_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(res.failure).toBeUndefined();
    // No install side effects — nothing persisted.
    expect(recipeStore.listStored()).toEqual([]);
  });

  it('maps a clean 404 to { manifest: null, failure: unresolved }', async () => {
    const marketplaceFetch = makeMockFetch({ packs: {} });
    const res = await resolvePackBySlug(
      { recipeStore, marketplaceFetch, packDir: dir },
      { slug: 'ghost-pack' },
    );
    expect(res.manifest).toBeNull();
    expect(res.failure?.code).toBe('unresolved');
  });

  it('maps a marketplace network error to failure: fetch_error (does not throw)', async () => {
    const marketplaceFetch = makeMockFetch({ errorOn: () => true });
    const res = await resolvePackBySlug(
      { recipeStore, marketplaceFetch, packDir: dir },
      { slug: 'remote-pack' },
    );
    expect(res.manifest).toBeNull();
    expect(res.failure?.code).toBe('fetch_error');
  });

  it('throws bad_request on a missing / non-string slug', async () => {
    await expect(
      resolvePackBySlug({ recipeStore, packDir: dir }, {} as { slug: string }),
    ).rejects.toBeInstanceOf(RpcError);
  });
});

// ────────────────────────────────────────────────────────────────
// Install-vs-browse marker — the POLICY, asserted at the real call sites.
//
// The mechanism (does the fetcher set a header) is covered in the marketplace
// package. What matters here is WHICH call sites opt in: the browse/preview
// path shares the same route and the same fetcher, so a marker leaking onto it
// silently turns the install count back into a view count.
// ────────────────────────────────────────────────────────────────

const capturingFetch = (routes: MockRoutes) => {
  const inner = makeMockFetch(routes);
  const calls: Array<{ url: string; marked: boolean }> = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url, marked: headers['x-recued-install'] === '1' });
    return inner(input, init);
  }) as typeof globalThis.fetch;
  return { calls, fetchFn };
};

describe('install-manifest marker — which call sites opt in', () => {
  it('installPackBySlug marks the pack fetch AND every constituent recipe fetch', async () => {
    const { calls, fetchFn } = capturingFetch({
      packs: { 'remote-pack': baseManifest() },
      recipes: { 'remote-recipe': marketplaceRow('remote-recipe', 'recued-core') },
    });

    const { result } = await installPackBySlug(
      { recipeStore, marketplaceFetch: fetchFn, packDir: dir },
      { slug: 'remote-pack', granted_permissions: [BULK_PACK_INSTALL_PERMISSION] },
    );

    expect(result.ok).toBe(true);
    // A pack install DOES install its recipes, so each ref is a real recipe
    // install — 1 for the pack + 1 per recipe is intended, not double counting.
    expect(calls.length).toBeGreaterThanOrEqual(2);
    expect(calls.every((c) => c.marked)).toBe(true);
    expect(calls.some((c) => c.url.includes('/packs/remote-pack.json'))).toBe(true);
    expect(calls.some((c) => c.url.includes('/recipes/remote-recipe.json'))).toBe(true);
  });

  it('resolvePackBySlug (preview) NEVER marks — it fires on every detail render', async () => {
    const { calls, fetchFn } = capturingFetch({ packs: { 'remote-pack': baseManifest() } });

    const preview = await resolvePackBySlug(
      { recipeStore, marketplaceFetch: fetchFn, packDir: dir },
      { slug: 'remote-pack' },
    );

    expect(preview.manifest).not.toBeNull();
    expect(calls).toHaveLength(1);
    expect(calls[0].marked).toBe(false);
  });

  it('installRecipeBySlug marks the standalone recipe install', async () => {
    const { calls, fetchFn } = capturingFetch({
      recipes: { 'solo-recipe': marketplaceRow('solo-recipe', 'recued-core') },
    });

    await installRecipeBySlug(
      { recipeStore, marketplaceFetch: fetchFn, packDir: dir },
      { slug: 'solo-recipe' },
    );

    expect(calls).toHaveLength(1);
    expect(calls[0].marked).toBe(true);
  });

  it('previewRecipeInstallBySlug NEVER marks — the install after it does', async () => {
    const { calls, fetchFn } = capturingFetch({ recipes: { 'solo-recipe': marketplaceRow('solo-recipe', 'recued-core') } });
    expect(await previewRecipeInstallBySlug({ recipeStore, marketplaceFetch: fetchFn }, { slug: 'solo-recipe' })).toEqual({});
    expect(calls.map(({ marked }) => marked)).toEqual([false]);
  });
});
