/** D-125 P4.2 (B3b) — `mcp-stdio-spawner` real-subprocess tests.
 *
 *  The handler suite (`d-125-phase-4-2-connection-mcp`) drives the stdio
 *  transport through a MOCK spawner; it cannot prove what the REAL spawner
 *  exists to guarantee:
 *    - newline-delimited JSON-RPC framing over a real child's stdin/stdout,
 *    - `config.env` reaches the child + a curated MINIMAL env (PATH curated
 *      in, the server's other env NOT inherited),
 *    - spawn failure (ENOENT) rejects, child-exit fires onClose, a
 *      pre-aborted signal rejects AbortError.
 *  Each test spawns a tiny inline node "echo MCP server" on a real pipe. */

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { buildStdioMcpEnvironment, createStdioSpawn } from '../mcp-stdio-spawner.js';
import { killProcessGroup } from '../supervision/process-group-kill.js';
import type { StdioClientHandle } from '@recued/ingredients';

vi.mock('node:child_process', { spy: true });
vi.mock('../supervision/process-group-kill.js', () => ({ killProcessGroup: vi.fn() }));

// A minimal MCP-over-stdio server: reads newline-delimited JSON-RPC from
// stdin, answers `initialize` + `tools/call` (echoing params + a few env
// markers), and `exit`s on demand. `\\n` in this template becomes the
// two-char `\n` escape in the node source (a real newline at runtime).
const ECHO_SERVER = `
let buf = '';
const send = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
process.stdin.on('data', (c) => {
  buf += c;
  let nl;
  while ((nl = buf.indexOf('\\n')) !== -1) {
    const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
    if (!line.trim()) continue;
    let m; try { m = JSON.parse(line); } catch { continue; }
    if (m.method === 'initialize') {
      send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2024-11-05', capabilities: {}, serverInfo: { name: 'echo', version: '1' } } });
    } else if (m.method === 'tools/call') {
      send({ jsonrpc: '2.0', id: m.id, result: { echo: m.params, env_marker: process.env.MCP_TEST_MARKER || null, has_path: !!process.env.PATH, leaked: process.env.MCP_LEAK_SENTINEL || null } });
    } else if (m.method === 'exit') {
      process.exit(0);
    } else if (m.id !== undefined) {
      send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'unknown' } });
    }
  }
});
`;

const open: StdioClientHandle[] = [];
afterEach(() => {
  while (open.length) open.pop()!.close();
});

/** Send JSON-RPC requests + await responses correlated by id. */
const driver = (handle: StdioClientHandle): ((req: { id: number; method: string; params?: unknown }) => Promise<any>) => {
  const waiters = new Map<number, (msg: any) => void>();
  handle.onMessage((data) => {
    let msg: any;
    try { msg = JSON.parse(data); } catch { return; }
    if (typeof msg.id === 'number') {
      const w = waiters.get(msg.id);
      if (w) { waiters.delete(msg.id); w(msg); }
    }
  });
  return (req) =>
    new Promise<any>((resolve) => {
      waiters.set(req.id, resolve);
      handle.send(JSON.stringify({ jsonrpc: '2.0', ...req }));
    });
};

describe('mcp-stdio-spawner — real subprocess', () => {
  it('frames JSON-RPC over stdio, round-trips, passes config.env, curates a minimal env', async () => {
    process.env.MCP_LEAK_SENTINEL = 'should-not-leak';
    try {
      const handle = await createStdioSpawn()(
        { command: process.execPath, args: ['-e', ECHO_SERVER], env: { MCP_TEST_MARKER: 'hi' } },
        {},
      );
      open.push(handle);
      const rpc = driver(handle);
      const init = await rpc({ id: 1, method: 'initialize', params: {} });
      expect(init.result.serverInfo.name).toBe('echo');
      const tool = await rpc({ id: 2, method: 'tools/call', params: { name: 'x', arguments: {} } });
      expect(tool.result.echo).toEqual({ name: 'x', arguments: {} });
      expect(tool.result.env_marker).toBe('hi'); // config.env reached the child
      expect(tool.result.has_path).toBe(true);    // PATH curated in
      expect(tool.result.leaked).toBeNull();      // the server's full env was NOT inherited
    } finally {
      delete process.env.MCP_LEAK_SENTINEL;
    }
  });

  it('rejects when the command does not exist (ENOENT)', async () => {
    await expect(
      createStdioSpawn()({ command: '/nonexistent/definitely-not-here-xyz', args: [] }, {}),
    ).rejects.toBeDefined();
  });

  it('fires onClose when the child exits', async () => {
    const handle = await createStdioSpawn()(
      { command: process.execPath, args: ['-e', ECHO_SERVER] },
      {},
    );
    open.push(handle);
    const closed = new Promise<{ code?: number }>((resolve) => handle.onClose(resolve));
    handle.send(JSON.stringify({ jsonrpc: '2.0', method: 'exit' }));
    const info = await closed;
    expect(info.code).toBe(0);
  });

  // D-418. The reason goes into run errors, the audit trail and the connection's
  // saved health, and a program that can't sign in tends to quote what it was given.
  it('hides the values it was given in what the program prints before it stops', async () => {
    const handle = await createStdioSpawn()({
      command: process.execPath,
      args: ['-e', 'console.error("cannot sign in with " + process.env.WIKI_TOKEN + " on port 1"); process.exit(3)'],
      env: { WIKI_TOKEN: 'made-up-wiki-token', LOG: '1' },
      secrets: ['made-up-wiki-token', '1'],
    }, {});
    open.push(handle);
    const closed = await new Promise<{ code?: number; reason?: string }>((resolve) => handle.onClose(resolve));
    expect(closed).toEqual({ code: 3, reason: 'cannot sign in with *** on port 1' });
  });

  it('rejects with AbortError when the spawn signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      createStdioSpawn()(
        { command: process.execPath, args: ['-e', 'process.stdin.resume()'] },
        { signal: controller.signal },
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });
});

// D-418. How Windows starts a program has a file of its own: `windows-program-start.test.ts`.
describe('mcp-stdio-spawner — on Windows', () => {
  const onWindows = <T>(act: () => T): T => {
    const here = process.platform;
    Object.defineProperty(process, 'platform', { value: 'win32' });
    try { return act(); } finally { Object.defineProperty(process, 'platform', { value: here }); }
  };

  it('starts a script through cmd.exe, which gets its line as it is', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcp-script-'));
    const script = join(dir, 'npx.cmd');
    writeFileSync(script, '', { mode: 0o755 });
    vi.stubEnv('COMSPEC', '/bin/echo');
    try {
      const handle = await onWindows(() => createStdioSpawn()({ command: script, args: ['-y', 'a&b'] }, {}));
      open.push(handle);
      expect(await new Promise((resolve) => handle.onMessage(resolve))).toBe(`/d /e:on /v:off /s /c ""${script}" -y "a&b""`);
      expect(spawn).toHaveBeenLastCalledWith('/bin/echo', expect.anything(), expect.objectContaining({ shell: false, windowsVerbatimArguments: true }));
    } finally {
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('tells a program where npm and uv keep their files, and takes `Path` for `PATH`', () => {
    vi.stubEnv('PATH', 'C:\\bin');
    vi.stubEnv('HOME', undefined);
    vi.stubEnv('APPDATA', 'C:\\Users\\ann\\AppData\\Roaming');
    vi.stubEnv('LOCALAPPDATA', 'C:\\Users\\ann\\AppData\\Local');
    try {
      expect(buildStdioMcpEnvironment({ Path: 'D:\\own', Notes_Key: 'made-up' }, 'win32')).toEqual({
        PATH: 'D:\\own', APPDATA: 'C:\\Users\\ann\\AppData\\Roaming', LOCALAPPDATA: 'C:\\Users\\ann\\AppData\\Local', Notes_Key: 'made-up',
      });
      expect(buildStdioMcpEnvironment({ Path: '/own' }, 'linux')).toEqual({ PATH: 'C:\\bin', Path: '/own' });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('ends everything the program started, and only while it runs', async () => {
    const handle = await createStdioSpawn()({
      command: process.execPath, args: ['-e', 'console.log(process.pid); process.stdin.on("data", () => process.exit(0))'],
    }, {});
    open.push(handle);
    const pid = Number(await new Promise<string>((resolve) => handle.onMessage(resolve)));
    onWindows(() => handle.close());
    expect(killProcessGroup).toHaveBeenCalledExactlyOnceWith(pid);
    const ended = new Promise((resolve) => handle.onClose(resolve));
    handle.send('stop');
    await ended;
    // Its number may be another program's by now.
    onWindows(() => handle.close());
    expect(killProcessGroup).toHaveBeenCalledTimes(1);
  });
});
