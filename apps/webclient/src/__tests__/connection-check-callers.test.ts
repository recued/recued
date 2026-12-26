import { expect, it, vi } from 'vitest';

import { MCP_PROGRAM_START_MS, type Conn, type ServerRpcRegistry } from '@recued/contracts';
import { createConnectionCheckCallers } from '../connections/connection-check-callers.js';

it('waits longer than the server does for the program of an MCP server, and no longer than usual for anything else', async () => {
  const waits: Array<number | undefined> = [];
  const call = vi.fn(async (_method: string, _args: unknown, options?: { timeout?: number }) => { waits.push(options?.timeout); return {}; });
  const callers = Object.values(createConnectionCheckCallers(call as unknown as Conn<ServerRpcRegistry>)) as Array<(args: unknown) => Promise<unknown>>;

  for (const caller of callers) await caller({ kind: 'mcp', name: 'wiki' });
  expect(waits).toHaveLength(5);
  for (const wait of waits) expect(wait).toBeGreaterThan(MCP_PROGRAM_START_MS);

  waits.length = 0;
  for (const caller of callers) await caller({ kind: 'api', name: 'shop' });
  expect(waits).toEqual([undefined, undefined, undefined, undefined, undefined]);
});
