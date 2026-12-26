/** D-425 — the names that open another program on this computer, as the public
 *  listener asks for them. Read at every request: a name that is switched off,
 *  removed or given back to Recued stops opening the program at once. */

import { canBindHostname } from '@recued/contracts';
import type { NamedPrograms } from '@recued/server-tls';
import type { HostnameRegistryStore } from '../storage/hostname-registry.js';

export const createNamedPrograms = (
  names: Pick<HostnameRegistryStore, 'get' | 'list'>,
): NamedPrograms => ({
  portFor: (hostname) => {
    const row = names.get(hostname);
    return row !== null && canBindHostname(row) ? row.program_port ?? null : null;
  },
  any: () => names.list().some((row) => row.program_port !== undefined && canBindHostname(row)),
});
