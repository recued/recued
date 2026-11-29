/** Whether another process holds the update lease (`mcpLeaseHolder`), which
 *  `recued mcp-key` refuses to open the database under and `recued --mcp` reads
 *  to decide how long to wait for a door that does not answer.
 *
 *  ⚠ D-411 slice 5 deleted the standalone `recued --mcp` copy, which opened the
 *  realm itself and stepped aside when the lease was claimed (2026-10-26), and
 *  with it `watchUpdateLease` and the two messages it printed. */
import { describe, expect, it, vi } from 'vitest';

import { mcpLeaseHolder } from '../update/mcp-step-aside.js';
import { BOOT_RECONCILE_LEASE_OPERATION } from '../update/early-boot-update-lease.js';
import type { UpdateLeaseHolder } from '../update/update-lease.js';

const holder = (pid: number, operation = 'apply'): UpdateLeaseHolder =>
  ({ pid, operation, at: 1, token: 't' });

describe('mcpLeaseHolder', () => {
  it('reports another live process holding the lease', () => {
    expect(mcpLeaseHolder('/x/lease', 100, () => holder(200))).toEqual(holder(200));
  });

  it('never steps aside for its own pid, an empty lease, or no install', () => {
    expect(mcpLeaseHolder('/x/lease', 100, () => holder(100))).toBeNull();
    expect(mcpLeaseHolder('/x/lease', 100, () => null)).toBeNull();
    const inspect = vi.fn(() => holder(200));
    expect(mcpLeaseHolder(null, 100, inspect)).toBeNull();
    expect(inspect).not.toHaveBeenCalled();
  });

  it('⛔ never steps aside for a server\'s boot: every packaged start holds the lease for its first seconds', () => {
    expect(BOOT_RECONCILE_LEASE_OPERATION).toBe('boot-reconcile');
    expect(mcpLeaseHolder('/x/lease', 100, () => holder(200, BOOT_RECONCILE_LEASE_OPERATION))).toBeNull();
    // A rollback or a supervisor's revert is not a boot.
    expect(mcpLeaseHolder('/x/lease', 100, () => holder(200, 'rollback'))).toEqual(holder(200, 'rollback'));
  });
});
