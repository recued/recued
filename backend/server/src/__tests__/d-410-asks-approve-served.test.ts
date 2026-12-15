/** D-410 slice 4a, part 2's last step — every ask of one kind, approved at once (§15.5), served by the server's own handler
 *  set: the one `composeListeners` hands the approval to (`createServerHandlerSet`), reached over a paired webclient's
 *  socket. The method's rules are in `ai-automation/__tests__/asks-rpc-handler.test.ts`, over doubles that call the
 *  handler directly; no double there can show that the composition passes the approval on and the socket reaches it.
 *  A family dropped on that path once already (D-167 P5, `d-167-p5-slice-2b-rpc-deps-forward.test.ts`). */
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer as createHttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import type { PendingAsk } from '@recued/notification';

import type { AiAutomationAsksApproval } from '../ai-automation/asks-rpc-handler.js';
import { createServerHandlerSet } from '../index.js';
import { createClientTokenStore } from '../pairing/client-tokens.js';

const REPLY = { key: '["dsh_desk","reply","routine"]', words: 'Reply, in Routine cases, by Front desk' };

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** The approval's parts, recording what reached them. */
const approval = () => ({
  waitingAsks: vi.fn(async () => [{ ask_id: 'ask-1', status: 'open' }] as unknown as PendingAsk[]),
  kindOf: vi.fn(async () => ({ kind: REPLY, hold_run_id: 'run-1' })),
  approve: vi.fn(async () => 'answered' as const),
  markApprovedTogether: vi.fn(() => 1),
  unmarkApprovedTogether: vi.fn(() => true),
  groupId: vi.fn(() => 'grp-1'),
}) satisfies AiAutomationAsksApproval;

/** The server's handler set, listening on loopback, and a paired webclient's socket to it. */
const serve = async (aiAutomationAsks: AiAutomationAsksApproval | undefined) => {
  const tokenDb = new Database(':memory:');
  cleanups.push(() => tokenDb.close());
  const clientTokens = createClientTokenStore(tokenDb, { argon2_params: { t: 1, m: 8, p: 1 } });
  const set = createServerHandlerSet({ clientTokens, ...(aiAutomationAsks !== undefined ? { aiAutomationAsks } : {}) });
  const http = createHttpServer();
  http.on('upgrade', set.upgradeHandlers.ws!);
  set.wsHandle.maxInstances = 0;
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  cleanups.push(async () => {
    await set.close();
    http.closeAllConnections();
    await new Promise((done) => http.close(done));
  });
  const issued = await clientTokens.issue({
    client_kind: 'webclient', client_label: 'Approvals', metadata: { instance_id: 'webclient-1' },
  });
  const { port } = http.address() as AddressInfo;
  const ws = new WebSocket(`ws://127.0.0.1:${String(port)}/ws?token=${encodeURIComponent(`${issued.token_id}.${issued.bearer}`)}`);
  cleanups.push(() => ws.close());
  await once(ws, 'open');
  const call = (method: string, args: unknown): Promise<{ result?: unknown; error?: { code: string; message: string } }> => {
    const request_id = `req-${randomUUID()}`;
    return new Promise((done) => {
      const onMessage = (data: WebSocket.RawData): void => {
        const message = JSON.parse(data.toString()) as { type?: string; request_id?: string; result?: unknown; error?: { code: string; message: string } };
        if (message.type !== 'rpc_result' || message.request_id !== request_id) return;
        ws.off('message', onMessage);
        done({ ...('result' in message ? { result: message.result } : {}), ...(message.error !== undefined ? { error: message.error } : {}) });
      };
      ws.on('message', onMessage);
      ws.send(JSON.stringify({ type: 'rpc', request_id, method, args }));
    });
  };
  return { call };
};

describe('D-410 slice 4a, part 2\'s last step — every ask of one kind, approved at once, served by the server itself', () => {
  it('the server\'s handler set serves the approval it is given to the owner\'s app, which gets its answer', async () => {
    const parts = approval();
    const { call } = await serve(parts);
    expect(await call('ai_automation.asks.approve', { ask_ids: ['ask-1'] }))
      .toEqual({ result: { approved: ['ask-1'], not_approved: [] } });
    expect(parts.approve.mock.calls).toEqual([['ask-1']]);
    expect(parts.markApprovedTogether.mock.calls).toEqual([[['run-1'], 'grp-1']]);
    expect(parts.unmarkApprovedTogether).not.toHaveBeenCalled();
  });

  it('a server with no AI automation composed serves no such method', async () => {
    const { call } = await serve(undefined);
    // The refusal for a method this server does not serve, not one of the approval's own.
    expect(await call('ai_automation.asks.approve', { ask_ids: ['ask-1'] })).toEqual({ error: {
      code: 'not_configured', message: 'rpc method "ai_automation.asks.approve" is not wired up on this server',
    } });
  });
});
