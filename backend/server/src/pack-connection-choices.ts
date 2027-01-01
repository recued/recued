/** D-428 § 5.3 (7) — the connections a pack's action can run on, as the owner's own chats are shown them (D-320, ruling 12;
 *  an AI app and a goal's own turn are shown none). One rule for two readers: the tool's `connection` argument, offered only
 *  where the owner has a choice (`raw-op-tool-catalog.ts`), and the call that names none, or one the pack does not have
 *  (`raw-op-dispatch.ts`).
 *
 *  It is a recipe run's rule: the pack's own list, those set up; with nothing on it, every connection that serves the pack's
 *  catalog. One alone is the default by itself. */

import { profileCatalogSlugs, profileServesCatalog, type ConnectionOperationProfile } from '@recued/contracts';
import type { Tier2ConnectionSlot } from '@recued/recipes';

import { effectiveSlotDefault } from './pack-connection-outcomes.js';
import type { RawOpDispatchDeps } from './raw-op-dispatch.js';
import { allCatalogBindings } from './storage/connection-catalog-binding-store.js';

/** As the recipe tools' `connections` argument has it: its name, the owner's alias for it, and whether it is the default. */
export type PackConnectionChoice = Tier2ConnectionSlot['connections'][number];

export type PackConnectionChoices = (manifest: {
  readonly surfaces?: { readonly api?: { readonly executes?: Readonly<Record<string, { readonly kind: string }>> } };
}, catalog_slug: string) => readonly PackConnectionChoice[];

/** Whether the gateway would let a connection carry a pack's actions at all: it is set up (`profile`), and is no other
 *  service's. */
export const carriesPack = (profile: ConnectionOperationProfile | null | undefined, catalog_slug: string): boolean =>
  !!profile && (profileCatalogSlugs(profile).length === 0 || profileServesCatalog(profile, catalog_slug));

/** The connections that can carry every one of these catalogs. ⛔ Never by name alone: a deleted API connection stayed on the
 *  list for as long as an MCP server's had the same name. */
export const carriersOf = (
  profiles: ReadonlyArray<readonly [string, ConnectionOperationProfile]>, ...catalog_slugs: readonly string[]
): ReadonlySet<string> => new Set(profiles
  .filter(([, profile]) => catalog_slugs.every((slug) => carriesPack(profile, slug))).map(([name]) => name));

/** Reads the stores once, for one listing or one call. */
export const packConnectionChoices = (
  { contractScan, connectionOperationProfiles, connectionStore }: Partial<Pick<RawOpDispatchDeps,
    'contractScan' | 'connectionOperationProfiles' | 'connectionStore'>>,
): PackConnectionChoices => {
  if (contractScan === undefined || connectionOperationProfiles === undefined) return () => [];
  const profiles = connectionOperationProfiles.list();
  const bindings = allCatalogBindings(contractScan);
  return (manifest, catalog) => {
    const setUp = carriersOf(profiles, catalog);
    const own = bindings.filter((binding) => binding.catalog_slug === catalog && setUp.has(binding.connection_name));
    const names = [...new Set(own.length > 0 ? own.map((binding) => binding.connection_name)
      : profiles.filter(([, profile]) => profileServesCatalog(profile, catalog)).map(([name]) => name))].sort();
    const theDefault = names.length === 1 ? names[0] : effectiveSlotDefault(contractScan, [catalog], own, setUp);
    // An API connection and an MCP server's can have the same name, each with an alias of its own.
    const kind = Object.values(manifest.surfaces?.api?.executes ?? {}).some((binding) => binding.kind === 'mcp') ? 'mcp' : 'api';
    return names.map((connection_name) => ({
      connection_name,
      display_name: connectionStore?.get(kind, connection_name)?.display_name || connection_name,
      is_default: connection_name === theDefault,
    }));
  };
};
