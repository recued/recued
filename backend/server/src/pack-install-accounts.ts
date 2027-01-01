/** D-320. A suite choice belongs to its sign-in, regardless of which
 *  dependency first brought a pack into the install. */
import { matchesPackService, type BulkPackManifest, type ConnectionRequirement } from '@recued/contracts';
import type { PackInstallRpcDeps } from './pack-install-handler.js';
import { getInstalledPack } from './pack-inventory.js';
import { keylessRequirement } from './pack-keyless-connection.js';
import { packUpdateConnections, setUpPackConnections } from './pack-update-carry-over.js';
import { createPackConnectionHolderStore } from './storage/pack-connection-holder-store.js';

export interface AccountLookup {
  (name: string): boolean;
  (name: string, service?: ConnectionRequirement | 'api'): boolean;
}
type Resolve = (slug: string) => BulkPackManifest | null | undefined;

const sameService = (a: BulkPackManifest, b: BulkPackManifest): boolean => {
  const left = a.connection_requirements?.[0], right = b.connection_requirements?.[0];
  return !!left && !!right && matchesPackService(right,
    { kind: 'api', base_url: left.api_base, vendor: left.vendor, auth_type: left.auth.type });
};

/** A suite speaks for the family when it brings the holder and its
 *  members together. One borrower alone does not set their default. */
export const sharedHolder = (root: BulkPackManifest, resolve: Resolve): BulkPackManifest | undefined => {
  const requirement = root.connection_requirements?.[0];
  if (!requirement || (!requirement.from_pack && root.contents?.some(c => c.type === 'composition'))) return undefined;
  const parts = (root.dependencies ?? []).flatMap(d => {
    const part = d.type === 'pack' && resolve(d.slug);
    return part && sameService(root, part) ? [part] : [];
  });
  const holder = parts.find(p => p.connection_requirements?.[0]?.from_pack)?.connection_requirements?.[0]?.from_pack;
  if (!holder || (requirement.from_pack && requirement.from_pack !== holder)) return undefined;
  if (parts.some(p => p.slug !== holder && p.connection_requirements?.[0]?.from_pack !== holder)) return undefined;
  return parts.find(p => p.slug === holder);
};

/** Where an update's Connect choice starts. A main pack that only brings in
 *  others has no connection of its own: its window names the one they use, or
 *  all of them when they differ. Ask what is installed, since a server has the
 *  manifests of few packs. */
export const updateAccounts = (
  store: NonNullable<PackInstallRpcDeps['contractStore']>, pack: BulkPackManifest, lookup: AccountLookup | undefined,
) => {
  const required = pack.connection_requirements?.[0];
  const holders = createPackConnectionHolderStore(store);
  const signIns = required?.from_pack ? [required.from_pack]
    : !required || pack.contents?.some(c => c.type === 'composition') ? [pack.slug]
      : (pack.dependencies ?? []).flatMap(d => d.type === 'pack' ? [holders.get(d.slug)?.holder_pack_id ?? d.slug] : []);
  const used = [...new Set(signIns)].flatMap(slug => {
    const now = packUpdateConnections(store, slug, name => lookup?.(name, required) ?? true);
    return now.current_connection ?? now.current_connections ?? [];
  });
  const names = [...new Set(used)].sort();
  if (names.length === 1) return { current_connection: names[0]! };
  // Explicitly no default. An absent field is how an older server responds.
  return names.length > 0 || (required && !keylessRequirement(pack)) ? { current_connections: names } : {};
};

/** A pick for the suite becomes its family's default. Not on the suite's
 *  first install beside members in use: that window names none of them,
 *  so their runs stay where they are. Ask before the first write. */
export const setsSharedDefault = (
  deps: PackInstallRpcDeps, root: BulkPackManifest, holder: BulkPackManifest | undefined,
): boolean => holder !== undefined && (!deps.contractStore
  || getInstalledPack(deps.contractStore, root.slug) !== null
  || setUpPackConnections(deps.contractStore, holder.slug, name =>
    deps.isConnectionSetUp?.(name, holder.connection_requirements?.[0]) ?? true).size === 0);

export const usesSelection = (
  deps: PackInstallRpcDeps, root: BulkPackManifest, pack: BulkPackManifest, holder: BulkPackManifest | undefined,
  setsDefault: boolean,
): boolean => {
  if (pack.slug === root.slug) return true;
  if (!sameService(root, pack) || keylessRequirement(pack)) return false;
  const signIn = pack.connection_requirements?.[0]?.from_pack ?? pack.slug;
  if (signIn === holder?.slug) return setsDefault;
  if (!deps.contractStore || !getInstalledPack(deps.contractStore, signIn)) return true;
  return setUpPackConnections(deps.contractStore, signIn, name =>
    deps.isConnectionSetUp?.(name, pack.connection_requirements?.[0]) ?? true).size === 0;
};
