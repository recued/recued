/** D-418 — the source of a pack Recued made from an MCP server's tools (D-225), so it has a page and a name.
 *
 *  The marketplace never had such a pack, and an install keeps no source. But what is installed holds each tool's name,
 *  words and inputs, so the pack is made again from that: nothing more to store, and right for a pack made before this. */
import { GENERATED_PACK_PUBLISHER, type BulkPackManifest, type IngredientManifest } from '@recued/contracts';
import {
  looksLikeGeneratedMcpPackSlug, mcpConnectionForPackSlug, mcpGeneratedPackSlug, mcpPackManifest, mcpToolsFromCatalog,
} from '@recued/ingredient-authoring';

/** The MCP server each made pack comes from, by the pack's slug. */
export const madePackServers = async <C extends { readonly kind: string; readonly name: string }>(
  mcpConnections: readonly C[],
): Promise<ReadonlyMap<string, C>> => new Map(await Promise.all(mcpConnections.map(async (connection) =>
  [await mcpGeneratedPackSlug({ kind: connection.kind, name: connection.name }), connection] as const)));

/** Null for any other pack, and for one whose connection is gone. */
export const madePackSource = async (
  slug: string,
  deps: {
    installedCatalog: (slug: string) => IngredientManifest | null | undefined;
    mcpConnections: () => ReadonlyArray<{ kind: string; name: string; display_name: string }>;
  },
): Promise<BulkPackManifest | null> => {
  if (!looksLikeGeneratedMcpPackSlug(slug)) return null;
  const catalog = deps.installedCatalog(slug);
  if (catalog?.author !== GENERATED_PACK_PUBLISHER) return null;
  const rows = deps.mcpConnections();
  const connection = await mcpConnectionForPackSlug(slug, rows);
  if (connection === null) return null;
  const { display_name } = rows.find(({ name }) => name === connection.name)!;
  return await mcpPackManifest({ connection, display_name, descriptors: mcpToolsFromCatalog(catalog) }) as unknown as BulkPackManifest;
};
