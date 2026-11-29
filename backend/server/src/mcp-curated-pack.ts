/** D-225 amendment (2026-11-27) — a curated marketplace pack bound to an MCP
 *  connection SUPERSEDES that connection's generated pack.
 *
 *  The owner, after the OfficeRoutines pack shipped beside an auto-minted pack over
 *  the same server: "remove the duplicate pack, we use this newly built marketplace
 *  pack".
 *
 *  Enrolling an MCP connection mints a generated pack over every tool the server
 *  lists, each op `write` + `ask`. Beside a curated pack on the same connection that
 *  is a second, weaker way to the same tools:
 *    - a model in chat chose the generated op over the curated one (OfficeRoutines
 *      live drive, 2026-11-27) and was refused for want of a connection;
 *    - it re-exposes every tool the curated pack deliberately leaves out —
 *      `alpaca-mcp-market-data` binds no trading tool, and its generated twin would
 *      bind them all.
 *
 *  ⇒ A connection a curated catalog is bound to gets NO generated pack: not at
 *  enroll, not from the `mcp-pack-first-mint` sweep, not from an owner Save. And
 *  installing a curated pack on a connection RETIRES the generated pack that
 *  connection already has, KEEPING the connection — its credential now serves the
 *  curated pack. A generated pack's own uninstall still removes its connection
 *  (D-225 Slice 2), except while a curated catalog is bound to it.
 *
 *  ⚠ "Curated" here means "any catalog bound to the connection other than its own
 *  generated pack's". The binding store already holds exactly that relation
 *  (`connection_catalog_binding`, written by every composition install), so no new
 *  state is kept. */

import type { BulkPackManifest } from '@recued/contracts';
import { mcpGeneratedPackSlug } from '@recued/ingredient-authoring';

import type { ConnectionCatalogBindingStore } from './storage/connection-catalog-binding-store.js';

/** The catalogs bound to `connectionName` other than its own generated pack's. */
export const curatedCatalogsFor = (
  bindings: Pick<ConnectionCatalogBindingStore, 'catalogsForConnection'>,
  connectionName: string,
  generatedSlug: string,
): string[] => bindings.catalogsForConnection(connectionName).filter((slug) => slug !== generatedSlug);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The connections a pack's compositions bind through a `connection` ingredient.
 *  The owner's chosen connection replaces the authored name, as the install does
 *  (`reSourceGrantConnection`). */
export const connectionIngredientNames = (
  manifest: BulkPackManifest,
  chosenConnection: string | undefined,
): string[] => {
  const names = new Set<string>();
  for (const content of (manifest.contents ?? []) as unknown[]) {
    if (!isRecord(content) || content.type !== 'composition' || !isRecord(content.composition)) continue;
    const ingredients = content.composition.ingredients;
    const primary = Array.isArray(ingredients) ? ingredients[0] : undefined;
    if (!isRecord(primary) || primary.kind !== 'connection' || !isRecord(primary.connection)) continue;
    const authored = primary.connection.connection;
    if (typeof authored !== 'string' || authored === '') continue;
    names.add(typeof chosenConnection === 'string' && chosenConnection !== '' ? chosenConnection : authored);
  }
  return [...names];
};

export interface RetireSupersededDeps {
  /** Whether `name` is an enrolled MCP connection. */
  isMcpConnection: (name: string) => boolean;
  /** Whether a pack with this slug is installed. */
  hasInstalledPack: (slug: string) => boolean;
  /** Uninstall a generated pack WITHOUT removing its connection. */
  teardown: (slug: string) => Promise<void>;
}

/** After a curated pack installs: retire the generated pack of each MCP connection
 *  it is bound to. Returns the retired slugs. Never retires the pack that was just
 *  installed, so a generated pack's own install cannot remove itself. */
export const retireSupersededGeneratedPacks = async (
  manifest: BulkPackManifest,
  chosenConnection: string | undefined,
  deps: RetireSupersededDeps,
): Promise<string[]> => {
  const retired: string[] = [];
  for (const name of connectionIngredientNames(manifest, chosenConnection)) {
    if (!deps.isMcpConnection(name)) continue;
    const slug = await mcpGeneratedPackSlug({ kind: 'mcp', name });
    if (slug === manifest.slug || !deps.hasInstalledPack(slug)) continue;
    await deps.teardown(slug);
    retired.push(slug);
  }
  return retired;
};
