/** D-418 — a local MCP server's program may still be downloading when it is asked for its tools. Closing it then throws the
 *  download away, so it is asked in both of the protocol's dialects on its first start. */

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { ConnectionRow } from '@recued/contracts';
import { createConnectionMcpHandler, probeMcpStreamTools } from '../connection-mcp.js';
import { MCP_MODERN_PROTOCOL_VERSION } from '../mcp-protocol.js';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

type Reply = { result: unknown } | { error: { code: number; message: string } } | 'ends';
const unknownMethod: Reply = { error: { code: -32601, message: 'Method not found' } };
const TOOLS: Record<string, Reply> = { 'tools/list': { result: { tools: [{ name: 'find_page' }] } }, 'tools/call': { result: { page: 'Welcome' } } };
const older = { ...TOOLS, initialize: { result: { protocolVersion: '2025-06-18', capabilities: {} } } } satisfies Record<string, Reply>;

/** A program that reads its input `readsAfter` ms after its first start, and at once after any later one. */
const program = (readsAfter: number, replies: Record<string, Reply>) => {
  const started: number[] = [];
  const asked: string[] = [];
  const open = async () => {
    started.push(Date.now());
    const waiting: string[] = [];
    let reading = false;
    let onMessage = (_data: string): void => {};
    let onClose = (_info: { reason?: string }): void => {};
    const read = (data: string): void => {
      const { id, method } = JSON.parse(data) as { id?: number; method: string };
      asked.push(method);
      const reply = replies[method] ?? unknownMethod;
      if (reply === 'ends') onClose({ reason: 'expected initialize' });
      else if (id !== undefined) onMessage(JSON.stringify({ jsonrpc: '2.0', id, ...reply }));
    };
    setTimeout(() => { reading = true; waiting.splice(0).forEach(read); }, started.length === 1 ? readsAfter : 0);
    return {
      send: (data: string) => { if (reading) read(data); else waiting.push(data); },
      onMessage: (listener: typeof onMessage) => { onMessage = listener; },
      onClose: (listener: typeof onClose) => { onClose = listener; },
      onError: () => {},
      close: () => {},
    };
  };
  return { open, started, asked };
};
const found = { ok: true, tools: ['find_page'], descriptors: [{ name: 'find_page' }] };
const settle = async <T>(work: Promise<T>): Promise<T> => {
  work.catch(() => {});
  await vi.runAllTimersAsync();
  return work;
};

it.each<[string, Record<string, Reply>, string[]]>([
  ['an older server', older, ['server/discover', 'initialize', 'notifications/initialized', 'tools/list']],
  ['a server of the current revision only', {
    ...TOOLS, 'server/discover': { result: { supportedVersions: [MCP_MODERN_PROTOCOL_VERSION] } }, initialize: unknownMethod,
  }, ['server/discover', 'initialize', 'server/discover', 'tools/list']],
])('starts %s once, however long its download takes within the time', async (_what, replies, asked) => {
  const slow = program(70_000, replies);
  expect(await settle(probeMcpStreamTools(slow.open, 90_000))).toEqual(found);
  expect(slow.started).toHaveLength(1);
  expect(slow.asked).toEqual(asked);
});

it('starts it again when the older server ends at a request it does not know', async () => {
  const slow = program(70_000, { ...older, 'server/discover': 'ends' });
  expect(await settle(probeMcpStreamTools(slow.open, 90_000))).toEqual(found);
  expect(slow.started).toHaveLength(2);
});

it.each([90_000, 10_000])('gives up on one that never answers after %i ms, and starts it once', async (time) => {
  const silent = program(1_000_000, {});
  const begun = Date.now();
  let gaveUpAfter = 0;
  const work = probeMcpStreamTools(silent.open, time).catch((error: Error) => { gaveUpAfter = Date.now() - begun; throw error; });
  await expect(settle(work)).rejects.toThrow(/timed out/);
  expect(gaveUpAfter).toBe(time);
  expect(silent.started).toHaveLength(1);
});

/** One step of a recipe, which gives the server 30 seconds. */
const step = ({ open }: ReturnType<typeof program>) => {
  const row: ConnectionRow = {
    pk: 'mcp:wiki', kind: 'mcp', name: 'wiki', subtype: 'stdio', display_name: 'Wiki',
    config_json: '{"transport":"stdio","command":"wiki-mcp","args":[]}', auth_ciphertext: '{"type":"none"}', enrolled_at: 1, updated_at: 1,
  };
  const handler = createConnectionMcpHandler({ decodeAuth: async () => ({ type: 'none' }), spawnStdioMcp: open });
  return handler(row, { tool: 'find_page' }, { slug: 'wiki', risk_tier: 'read', input: {}, output: {} });
};

it('uses a program in a recipe that was slow to start, on its first start', async () => {
  const slow = program(20_000, older);
  expect(await settle(step(slow))).toMatchObject({ status: 'ok' });
  expect(slow.started).toHaveLength(1);
  expect(slow.asked.at(-1)).toBe('tools/call');
});

it('ends the step of a program that never answers when its time is up, and starts it once', async () => {
  const silent = program(1_000_000, {});
  const begun = Date.now();
  let gaveUpAfter = 0;
  const work = step(silent).catch((error: Error) => { gaveUpAfter = Date.now() - begun; throw error; });
  await expect(settle(work)).rejects.toMatchObject({ code: 'STEP_TIMEOUT' });
  expect(gaveUpAfter).toBe(30_000);
  expect(silent.started).toHaveLength(1);
});
