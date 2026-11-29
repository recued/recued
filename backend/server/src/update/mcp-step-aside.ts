/** Whether another process holds the update lease, for a command that opens the
 *  realm's database beside the server (`recued mcp-key`), and for `recued --mcp`
 *  deciding how long to wait for a door that does not answer.
 *
 *  The update lease is the one signal an apply, a rollback, a supervisor revert
 *  and the server's boot share: each claims it before it touches the binary or
 *  the database (`update/update-lease.ts`).
 *
 *  ⛔ EXCEPT THE BOOT'S CLAIM (`BOOT_RECONCILE_LEASE_OPERATION`). Every start of a
 *  packaged server holds the lease for its first seconds, through opening the
 *  database; refusing for it would refuse on every restart, and the one boot step
 *  that replaces the database runs milliseconds after the claim.
 *
 *  ⚠ D-411 slice 5 deleted what this file was named for: the standalone
 *  `recued --mcp` copy, which opened the database itself and so stepped aside
 *  when the lease was claimed (`watchUpdateLease`). `recued --mcp` now opens no
 *  database. The name stays so its callers' imports do not move. */

import { BOOT_RECONCILE_LEASE_OPERATION } from './early-boot-update-lease.js';
import { inspectUpdateLease, type UpdateLeaseHolder } from './update-lease.js';
import { processStartIdentity } from '../lifecycle/process-identity.js';

/** Another live process's claim on the lease, or null. This process's own pid
 *  is never a reason to step aside, nor is a server's boot (above), and no
 *  lease path (a source run) means no install to coordinate with. */
export const mcpLeaseHolder = (
  leasePath: string | null,
  pid: number = process.pid,
  inspect: (leasePath: string) => UpdateLeaseHolder | null = (path) => inspectUpdateLease(path, processStartIdentity),
): UpdateLeaseHolder | null => {
  if (leasePath === null) return null;
  const holder = inspect(leasePath);
  return holder !== null && holder.pid !== pid && holder.operation !== BOOT_RECONCILE_LEASE_OPERATION
    ? holder : null;
};
