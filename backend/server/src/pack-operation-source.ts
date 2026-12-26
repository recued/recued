/** The pack operations a recipe's steps are read against, to tell whether it only reads and whether a run of it costs: those of
 *  the packs that ship with this server, and over them those of the packs installed here, by what each install saved.
 *
 *  ⛔ Both. A released server ships none of the marketplace's packs, only the few built into it. Read against those alone, no
 *  recipe of a pack its owner installed was proven to only read: every tab and look-up of its page was a button, and a goal was
 *  offered no number (2026-12-24). A source checkout has every pack on disk and shows neither fault, so a test of a server's
 *  answers installs its packs and reads them with an empty pack folder. */
import {
  buildPackOperationIndex, FIRST_PARTY_PUBLISHER, isRiskTier,
  type IngredientManifest, type PackOperationIndex, type PackOperationRow, type RecordsUsagePack,
} from '@recued/contracts';
import { loadBundledPackManifests } from './bundled-pack-source.js';
import type { ExecuteHandlerDeps } from './execute-handler.js';
import { packCatalogRefs } from './pack-catalog-refs.js';
import { buildPackOpResolution, installedPaidOperations, type InstalledPackScan } from './pack-inventory.js';
import { PAID_PACK_OPERATIONS } from './paid-pack-operations.js';

/** The packs installed on this server: their rows, and each one's catalog as its install saved it. */
export interface InstalledPackSource {
  readonly scan: InstalledPackScan;
  readonly manifestOf: (slug: string) => IngredientManifest | null;
}

export interface PackOperationSource {
  readonly shipped: () => readonly RecordsUsagePack[];
  /** Said, never left out: undefined only where no list of installed packs is kept. */
  readonly installed: InstalledPackSource | undefined;
}

/** What a server has, read as it is asked: a pack installed since it started counts. */
export const serverPackOperations = (
  executeDeps: Pick<ExecuteHandlerDeps, 'contractScan' | 'executorConfig'> | undefined, packDir?: string,
): PackOperationSource => ({
  shipped: () => loadBundledPackManifests(packDir).map((manifest) => ({
    slug: manifest.slug, publisher: manifest.publisher, name: manifest.name, manifest,
  })),
  installed: executeDeps?.contractScan === undefined ? undefined : {
    scan: () => executeDeps.contractScan!('installed_pack', []),
    manifestOf: (slug) => executeDeps.executorConfig.manifests.get(slug) ?? null,
  },
});

/** Read the packs once. The index is built when it is called for, and serves however many recipes: it holds every
 *  operation of every pack. */
export const readPackOperations = async ({ shipped, installed }: PackOperationSource): Promise<() => PackOperationIndex> => {
  const packs = shipped();
  const catalogs = await packCatalogRefs(packs);
  return () => {
    const index = buildPackOperationIndex(packs, catalogs);
    return installed === undefined ? index : withInstalledPacks(index, installed);
  };
};

/** Whether each call of a pack's operation costs, as far as this server can tell. An install from before it was saved is
 *  read off what the packs Recued publishes mark; of anyone else's pack nothing is known then, so each operation may. */
const mayCost = (row: unknown, publisher: string, slug: string, op: string): boolean =>
  (installedPaidOperations(row) ?? (publisher === FIRST_PARTY_PUBLISHER ? PAID_PACK_OPERATIONS.get(slug) ?? [] : [op])).includes(op);

const withInstalledPacks = (index: PackOperationIndex, { scan, manifestOf }: InstalledPackSource): PackOperationIndex => {
  const byOpId = new Map(index.byOpId), byCatalog = new Map(index.byCatalog), claimed = new Set<string>();
  for (const installed of scan()) {
    // A pack of the owner's own records has two names: the one its install made, and its author's, which comes last.
    const refs = [...buildPackOpResolution(() => [installed], manifestOf)];
    if (refs.length === 0) continue;
    const [ref, { catalog_slug, operations }] = refs.at(-1)!;
    // As `packCatalogRefs` has it: a catalog two packs claim is neither's.
    if (claimed.has(catalog_slug)) byCatalog.delete(catalog_slug);
    else byCatalog.set(catalog_slug, ref);
    claimed.add(catalog_slug);
    const manifest = manifestOf(catalog_slug), records = manifest?.surfaces?.records;
    for (const [name] of refs) {
      const publisher = name.slice(0, name.indexOf('.')), slug = name.slice(publisher.length + 1);
      for (const op of operations) {
        const risk = manifest?.operations?.[op]?.risk_tier, bind = records?.executes[op];
        // The proof passes over an operation with no risk to read, as though it had none, and a check vouches by a record it
        // cannot tell for one. Neither is put before it: a step that calls it is then a step nothing is known of.
        if (!isRiskTier(risk) || (records !== undefined && bind === undefined)) { byOpId.delete(`${name}.${op}`); continue; }
        const row = { op, risk, bind, spends_per_call: records === undefined && mayCost(installed.value, publisher, slug, op) };
        byOpId.set(`${name}.${op}`, { pack: { publisher, slug, name: slug }, row: row as unknown as PackOperationRow });
      }
    }
  }
  return { byOpId, byCatalog };
};
