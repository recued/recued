/** `recued --mcp` — the stdio door the AI apps start (D-411).
 *
 *  Every message goes to this realm's running server, through its local MCP
 *  door: the same door as `/mcp`, with the same catalog and contract check
 *  (`mcp-local-pipe.ts`). When it cannot (Recued is not running, the start has
 *  no key, or its key is not a contract key), it says why and exits non-zero.
 *  Since slice 5 there is no copy of the server to fall back to.
 *
 *  ⚠ The pipe is loaded on demand and imports nothing of the server: an AI app
 *  waits on this start. */

import type { BootTrace } from '../cli/boot-trace.js';

export interface McpProfileOptions {
  args: string[];
  bootTrace?: BootTrace;
  env?: NodeJS.ProcessEnv;
}

export async function runMcpProfile(options: McpProfileOptions): Promise<void> {
  options.bootTrace?.markImport('../mcp-local-pipe.js');
  const { runMcpStart } = await import('../mcp-local-pipe.js');
  options.bootTrace?.mark('dispatch-mcp-pipe');
  const code = await runMcpStart({ args: options.args, env: options.env ?? process.env });
  if (code !== 0) process.exitCode = code;
}
