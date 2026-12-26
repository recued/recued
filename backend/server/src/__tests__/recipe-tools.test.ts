/** A key's own recipes, looked up by name, are the ones the MCP door lists for it. A run there, and the check of its contract
 *  again before it writes, go by the ones looked up: a recipe only the list had would be offered and then refused. And each is
 *  found again by the name the door lists it under (D-418, R8). */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Database from 'better-sqlite3';
import { createInternalToolRegistry } from '@recued/middleware/internal-tool-registry/index.js';
import type { RecipeDefinition } from '@recued/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createChatTier2Source, type ChatToolHandlerDeps } from '../chat-tool-handlers.js';
import { createManifestRegistry } from '../manifest-loader.js';
import { _testing } from '../mcp-server.js';
import { createRecipeStore } from '../recipe-store.js';
import { appToolName } from '../raw-op-tool-catalog.js';
import { grantedRecipeTools, recipeToolOfApp } from '../recipe-tools.js';

const drains: Array<() => void> = [];
afterEach(() => { for (const drain of drains.splice(0).reverse()) drain(); });

const recipe = (recipe_id: string, author: string, chat_exposed?: boolean) => ({
  recipe_id, version: 1, ttl: 0, ...(chat_exposed === undefined ? {} : { chat_exposed }),
  metadata: { name: recipe_id, description: recipe_id, author, supported_platforms: [] },
  variables: {}, prefetch_steps: [], steps: [{ id: 'say', transform: 'template', template: 'hi' }],
  output: { render: [], sidebar: [] },
}) as unknown as RecipeDefinition;

const fixture = () => {
  const dir = mkdtempSync(join(tmpdir(), 'recipe-tools-')), db = new Database(':memory:');
  drains.push(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  for (const bundled of [recipe('bundled-shown', 'recued-core', true), recipe('bundled-unsaid', 'recued-core'),
    recipe('kernel', 'recued', true)]) writeFileSync(join(dir, `${bundled.recipe_id}.json`), JSON.stringify(bundled));
  const store = createRecipeStore(dir, db);
  store.save(recipe('mine-unsaid', 'owner'), 'owner', 'inline');
  store.save(recipe('mine-hidden', 'owner', false), 'owner', 'inline');
  store.save(recipe('pack-shown', 'shop', true), 'shop', 'pair-sync');
  store.save(recipe('pack-unsaid', 'shop'), 'shop', 'pair-sync');
  store.save(recipe('forked', 'shop', true), 'kitchen', 'inline');
  store.save(recipe('desk/open', 'shop', true), 'shop', 'pair-sync');
  store.register(recipe('in-memory', 'shop', true));
  const registry = createInternalToolRegistry({ tier2Source: createChatTier2Source({ getRecipeStore: () => store } as ChatToolHandlerDeps) });
  /** What the door lists for a key with these switches: an app's, or a seller's customer's. */
  const listed = async (switches: Readonly<Record<string, boolean>>, { customer }: { customer: boolean }): Promise<string[]> => {
    const { tools } = await _testing.handleToolsList({ recipeStore: store, internalRegistry: registry, baseVault: {}, executorConfig: { manifests: createManifestRegistry('/nonexistent') },
      inboundTokenAuthorize: (name: string) => switches[name] === true, ...(customer ? { customerContractGrants: true } : {}),
    } as unknown as Parameters<typeof _testing.handleToolsList>[0]) as { tools: Array<{ name: string }> };
    return tools.map(({ name }) => name).filter((name) => !/^recued_|^recipe_run$/.test(name)).sort();
  };
  /** The recipes a call of that key is checked against, looked up as the transport has them, or taken from the registry's list. */
  const reached = (switches: Readonly<Record<string, boolean>>, who: { customer: boolean }, lookedUp: boolean): string[] => {
    const deps = { recipeStore: store, internalRegistry: registry, executorConfig: { manifests: createManifestRegistry('/nonexistent') },
      inboundTokenAuthorize: (name: string) => switches[name] === true, ...(who.customer ? { customerContractGrants: true } : {}),
      ...(lookedUp ? { grantedRecipes: () => grantedRecipeTools(store, switches, who) } : {}),
    } as unknown as Parameters<typeof _testing.buildMcpContractSnapshot>[1];
    return [..._testing.buildMcpContractSnapshot(_testing.buildMcpExecutionSource(deps), deps).allowed_tools].sort();
  };
  return { store, listed, reached, registry };
};
const SHOWN = ['kitchen/forked', 'owner/mine-unsaid', 'recued-core/bundled-shown', 'shop/desk/open', 'shop/in-memory', 'shop/pack-shown'];

/** Those their authors keep from AIs. */
const KEPT = ['owner/mine-hidden', 'recued-core/bundled-unsaid', 'shop/pack-unsaid'];
const NONE = ['recued/kernel', 'shop/forked', 'shop/never-installed', 'recipe.run', 'recued_ingredient_mail-get', '/pack-shown', 'shop/'];
const ALL = Object.fromEntries([...SHOWN, ...KEPT, ...NONE].map((name) => [name, true]));
const asListed = (names: readonly string[]): string[] => names.map((name) => appToolName(name)).sort();

describe('the recipes a key was granted, looked up by name', () => {
  it('are the ones the door lists for an app, those kept from AIs with the rest: none of the kernel\'s own, none under another publisher, none that is gone', async () => {
    const f = fixture(), app = { customer: false };
    expect(await f.listed(ALL, app)).toEqual(asListed([...SHOWN, ...KEPT]));
    expect(asListed(grantedRecipeTools(f.store, ALL, app))).toEqual(await f.listed(ALL, app));
    // Uninstalled since: gone from both.
    f.store.delete('pack-shown'); f.store.delete('pack-unsaid');
    expect(await f.listed(ALL, app)).toEqual(asListed([...SHOWN, ...KEPT].filter((name) => !/pack-(shown|unsaid)$/u.test(name))));
    expect(grantedRecipeTools(f.store, { 'shop/pack-shown': true, 'shop/pack-unsaid': true }, app)).toEqual([]);
  });

  it('⛔ are for a seller\'s customer only the ones authors offer to AIs: a pack shared with every customer switched them all on', async () => {
    const f = fixture(), customer = { customer: true };
    expect(await f.listed(ALL, customer)).toEqual(asListed(SHOWN));
    expect(grantedRecipeTools(f.store, ALL, customer).sort()).toEqual(SHOWN);
  });

  it('are what a call is checked against, and no call lists the registry for it: that builds a tool of every recipe there is', () => {
    const f = fixture(), lists = vi.spyOn(f.registry, 'listByTier');
    for (const [who, has] of [[{ customer: false }, [...SHOWN, ...KEPT].sort()], [{ customer: true }, SHOWN]] as const) {
      expect(f.reached(ALL, who, true)).toEqual(has);
      expect(lists).not.toHaveBeenCalled();
      expect(f.reached(ALL, who, false), 'the same as from the list').toEqual(has);
      expect(lists).toHaveBeenCalled(); lists.mockClear();
    }
  });

  it('⛔ only those switched on', async () => {
    const f = fixture(), some = { 'shop/pack-shown': false, 'shop/in-memory': true, 'shop/pack-unsaid': false };
    for (const who of [{ customer: false }, { customer: true }]) {
      expect(await f.listed(some, who)).toEqual(['shop_in-memory']);
      expect(grantedRecipeTools(f.store, some, who)).toEqual(['shop/in-memory']);
    }
  });
});

describe('the recipe an app means by the name it was given (D-418, R8)', () => {
  const LONG = 'review-pull-request-comment-closure-lifecycle-azure-devops';
  it('is the one listed under it, also where the name was too long or its signs alone would make it another\'s', async () => {
    const f = fixture();
    for (const id of [LONG, `${LONG}-2`, 'desk_open']) f.store.save(recipe(id, 'shop', true), 'shop', 'pair-sync');
    f.store.save(recipe('read', 'mail', true), 'mail', 'pair-sync');
    const all = [...SHOWN, ...KEPT, `shop/${LONG}`, `shop/${LONG}-2`, 'shop/desk_open', 'mail/read'].sort();
    const listed = await f.listed(Object.fromEntries(all.map((name) => [name, true])), { customer: false });
    expect(listed.filter((name) => !/^[A-Za-z0-9_-]{1,50}$/.test(name))).toEqual([]);
    expect(listed.map((name) => name.replace(/_[0-9a-f]{8}$/, '_…')).filter((name) => /desk|mail|azure/.test(name)))
      .toEqual(['mail_read_…', 'shop_desk_open', 'shop_desk_open_…', 'shop_review_pull_request_azure_devops_2_…', 'shop_review_pull_request_azure_devops_…']);
    expect(listed.map((name) => { const found = recipeToolOfApp(f.store, name)!; return `${found.publisher_id}/${found.recipe_id}`; }).sort()).toEqual(all);
  });

  it('⛔ is never one that only ends alike, nor one with a slash for the name without', () => {
    const f = fixture();
    for (const name of ['shop_forked', 'pack-shown', 'other_pack-shown', 'shop_pack-shown_00000000', 'recued_kernel', 'shop_desk_open', 'mail_read']) {
      expect(recipeToolOfApp(f.store, name), name).toBeNull();
    }
  });
});
