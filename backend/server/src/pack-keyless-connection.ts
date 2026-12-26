/** The connection an install sets up by itself, for a service that asks for no key (weather, Wikipedia, exchange rates).
 *
 *  A run needs a connection: it says which address the pack's actions may reach. So such a pack needs one as well, and its
 *  owner had only Connect and Save to press: nothing in the form was theirs to type, and until they found it no recipe of
 *  the pack ran.
 *
 *  ⛔ ONLY AT THE ADDRESS THE PACK COMES WITH FROM RECUED. A file that says it is Recued's could name any other: that is
 *  the owner's to look at in the form first (the install asks who published it, `keylessChoiceFor`). So is a service each
 *  owner runs at an address of their own (`per_org`), which no pack can know.
 *  ⛔ ONLY AT A FIRST INSTALL. At an update, a connection that isn't there is one the owner removed (D-294). */

import {
  findEndpointCandidates,
  signInLabel,
  type BulkPackManifest,
  type ConnectionRequirement,
} from '@recued/contracts';

import { handleConnectionEnroll, type ConnectionRpcDeps } from './connection-handler.js';
import { apiViews, type PackConnectionsDeps } from './pack-connections-handler.js';
import type { PackInstallRpcDeps } from './pack-install-handler.js';

/** Which connection a pack goes in on when nobody chose one for it. */
export interface KeylessChoice {
  readonly connection_name: string;
  /** Present when the owner has none for the service: what the install sets up, once the pack is in. */
  readonly setUp?: {
    readonly address: string;
    readonly save: () => Promise<void>;
  };
}

/** What a pack asks for, when it is a service its install can connect with nothing from the owner. */
export const keylessRequirement = (manifest: BulkPackManifest): ConnectionRequirement | undefined => {
  const requirement = manifest.connection_requirements?.[0];
  return requirement?.auth.type === 'none' && requirement.per_org !== true ? requirement : undefined;
};

const freeName = (wanted: string, taken: ReadonlySet<string>): string => {
  let name = wanted;
  for (let n = 2; taken.has(name); n += 1) name = `${wanted}-${String(n)}`;
  return name;
};

const keylessChoice = async (
  packs: Pick<PackConnectionsDeps, 'connectionStore' | 'authTypeOf'>,
  connections: ConnectionRpcDeps,
  manifest: BulkPackManifest,
  /** Brought in by another pack's install, so its connection was never asked about: it goes in on one the owner has for
   *  the service. For the pack they are installing, theirs were offered, and they chose none. */
  broughtIn: boolean,
): Promise<KeylessChoice | undefined> => {
  const requirement = keylessRequirement(manifest);
  if (requirement === undefined) return undefined;
  const rows = packs.connectionStore.list();
  const theirs = findEndpointCandidates(requirement, await apiViews(packs, rows))[0];
  if (theirs !== undefined) return broughtIn ? { connection_name: theirs.name } : undefined;
  const { vendor, api_base: address } = requirement;
  const wanted = vendor.replaceAll('_', '-');
  const name = freeName(wanted, new Set(rows.map((row) => row.name)));
  return {
    connection_name: name,
    setUp: {
      address,
      save: async () => {
        // The form's own save, which asks the service nothing: the first run does.
        await handleConnectionEnroll(connections, {
          name,
          kind: 'api',
          display_name: `${signInLabel(vendor, wanted, [manifest.name])}${name.slice(wanted.length).replace('-', ' ')}`,
          config: { base_url: address, vendor },
          auth: { type: 'none' },
        });
      },
    },
  };
};

/** The pack install's deps with that choice, where the server holds connections; otherwise as given, and the owner sets
 *  each one up. */
export const withKeylessConnections = (
  install: PackInstallRpcDeps | undefined,
  packs: PackConnectionsDeps | undefined,
  connections: ConnectionRpcDeps | undefined,
): PackInstallRpcDeps | undefined =>
  install === undefined || packs === undefined || connections === undefined
    ? install
    : { ...install, keylessChoice: (manifest, broughtIn) => keylessChoice(packs, connections, manifest, broughtIn) };
