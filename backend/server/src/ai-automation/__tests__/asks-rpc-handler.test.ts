/** D-410 slice 4a, part 2's last step — every ask of one kind, approved at once over rpc (§15.5; ruling 14): who may,
 *  what it takes, that every ask is read before any is approved, and what it says of each. The asks, their kinds and the
 *  answers are doubles that record what reached them; the composed server's test drives the real ones end to end. */
import {
  AI_AUTOMATION_ASKS_APPROVE_MAX, MCP_RESERVED_RPC_PREFIXES, RpcError, SERVER_RPC_METHODS, type AiAutomationAskKind,
} from '@recued/contracts';
import type { PendingAsk } from '@recued/notification';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AI_AUTOMATION_ASKS_NOT_ONE_KIND, makeAiAutomationAsksRpcHandlers, type AiAutomationAsksApproval,
} from '../asks-rpc-handler.js';
import type { WsClient } from '../../ws-server.js';

const OWNER = { instance_id: 'webclient-1', client_kind: 'webclient' } as WsClient;
const REPLY: AiAutomationAskKind = { key: '["dsh_desk","reply","routine"]', words: 'Reply, in Routine cases, by Front desk' };
const OTHER: AiAutomationAskKind = { key: '["dsh_desk","reply","normal"]', words: 'Reply, in Normal cases, by Front desk' };

type Read = { kind: AiAutomationAskKind; hold_run_id: string } | null;
const askOf = (ask_id: string, status = 'open'): PendingAsk =>
  ({ ask_id, status, handler_kind: 'gateway.preflight', handler_payload: { checkpoint_id: `cp-${ask_id}` } }) as unknown as PendingAsk;

const approval = (opts: {
  waiting?: PendingAsk[];
  kinds?: Record<string, Read>;
  answers?: Record<string, 'answered' | 'closed' | 'ignored' | Error>;
  markFails?: boolean;
} = {}) => {
  const order: string[] = [];
  const deps = {
    waitingAsks: vi.fn(async () => opts.waiting ?? [askOf('a1'), askOf('a2'), askOf('a3')]),
    kindOf: vi.fn(async (ask: PendingAsk): Promise<Read> => {
      order.push(`kind ${ask.ask_id}`);
      const read = opts.kinds?.[ask.ask_id];
      return read !== undefined ? read : { kind: REPLY, hold_run_id: `run-${ask.ask_id}` };
    }),
    approve: vi.fn(async (ask_id: string) => {
      order.push(`approve ${ask_id}`);
      const answer = opts.answers?.[ask_id];
      if (answer instanceof Error) throw answer;
      return answer ?? 'answered';
    }),
    markApprovedTogether: vi.fn((hold_run_ids: readonly string[], group_id: string) => {
      order.push(`mark ${hold_run_ids.join(',')} ${group_id}`);
      if (opts.markFails === true) throw new Error('disk I/O error');
      return hold_run_ids.length;
    }),
    unmarkApprovedTogether: vi.fn((hold_run_id: string, group_id: string) => {
      order.push(`unmark ${hold_run_id} ${group_id}`);
      return true;
    }),
    groupId: vi.fn(() => 'grp-1'),
  } satisfies AiAutomationAsksApproval;
  return { deps, order, approve: makeAiAutomationAsksRpcHandlers(deps)!.handlers['ai_automation.asks.approve'] };
};

const refusal = async (promise: Promise<unknown>): Promise<{ code: string; message: string; status?: number }> => {
  const error = await promise.then(() => undefined, (thrown: unknown) => thrown);
  expect(error).toBeInstanceOf(RpcError);
  const { code, message, status } = error as RpcError;
  return { code, message, ...(status !== undefined ? { status } : {}) };
};

afterEach(() => { vi.restoreAllMocks(); });

describe('D-410 slice 4a, part 2\'s last step — every ask of one kind, approved at once over rpc (§15.5)', () => {
  it('serves the one method the registry names, the owner\'s alone, and none without an AI automation', () => {
    expect(makeAiAutomationAsksRpcHandlers(undefined)).toBeUndefined();
    const slice = makeAiAutomationAsksRpcHandlers(approval().deps)!;
    expect(slice.methods).toEqual(['ai_automation.asks.approve']);
    expect(SERVER_RPC_METHODS).toContain('ai_automation.asks.approve');
    // Never the MCP door's: a model that could approve the asks its own calls raise would grant itself.
    expect(MCP_RESERVED_RPC_PREFIXES.some((prefix) => 'ai_automation.asks.approve'.startsWith(prefix))).toBe(true);
  });

  it('serves only a paired webclient: the Bridge, the CLI and an unpaired client reach nothing', async () => {
    const { deps, approve } = approval();
    for (const client of [
      { instance_id: 'bridge-1', client_kind: 'bridge' }, { instance_id: 'cli-1', client_kind: 'cli' }, { client_kind: 'webclient' }, {},
    ] as unknown as WsClient[]) {
      expect(await refusal(approve({ ask_ids: ['a1'] }, client)))
        .toEqual({ code: 'unauthorized', message: 'Asks are approved from a paired webclient.', status: 401 });
    }
    expect(deps.waitingAsks).not.toHaveBeenCalled();
    expect(deps.approve).not.toHaveBeenCalled();
  });

  it('refuses what is not one to fifty asks, each named once by its id; nothing is read or approved', async () => {
    const { deps, approve } = approval();
    const many = Array.from({ length: AI_AUTOMATION_ASKS_APPROVE_MAX + 1 }, (_, index) => `ask-${String(index)}`);
    for (const [raw, message] of [
      [null, 'Provide the asks.'], [[], 'Provide the asks.'], ['a1', 'Provide the asks.'],
      [{}, 'Provide from 1 to 50 asks.'], [{ ask_ids: [] }, 'Provide from 1 to 50 asks.'], [{ ask_ids: 'a1' }, 'Provide from 1 to 50 asks.'],
      [{ ask_ids: many }, 'Provide from 1 to 50 asks.'],
      [{ ask_ids: [7] }, 'Provide each ask by its id.'], [{ ask_ids: [''] }, 'Provide each ask by its id.'],
      [{ ask_ids: ['a\n1'] }, 'Provide each ask by its id.'], [{ ask_ids: ['a\u007f1'] }, 'Provide each ask by its id.'],
      [{ ask_ids: ['x'.repeat(257)] }, 'Provide each ask by its id.'],
      [{ ask_ids: ['a1', 'a1'] }, 'Name each ask once.'],
      [{ ask_ids: ['a1'], note: 'yes' }, 'Unknown field: note.'],
    ] as Array<[unknown, string]>) {
      expect(await refusal(approve(raw as { ask_ids: string[] }, OWNER)), JSON.stringify(raw).slice(0, 80))
        .toEqual({ code: 'bad_request', message, status: 400 });
    }
    expect(deps.waitingAsks).not.toHaveBeenCalled();
    // Fifty, and an id as long as one may be, are taken.
    const fifty = many.slice(0, AI_AUTOMATION_ASKS_APPROVE_MAX);
    expect(await approve({ ask_ids: fifty }, OWNER)).toEqual({ approved: [], not_approved: fifty });
    expect(await approve({ ask_ids: ['x'.repeat(256)] }, OWNER)).toEqual({ approved: [], not_approved: ['x'.repeat(256)] });
  });

  it('reads every ask\'s kind before approving any, approves each as its card would, and marks each with one group', async () => {
    const { deps, order, approve } = approval();
    expect(await approve({ ask_ids: ['a1', 'a2', 'a3'] }, OWNER)).toEqual({ approved: ['a1', 'a2', 'a3'], not_approved: [] });
    // D-410 slice 7 — each marked before its approval, so its held write, run and teaching before the approval returns,
    // already counts with its group (ruling 14).
    expect(order).toEqual([
      'kind a1', 'kind a2', 'kind a3',
      'mark run-a1 grp-1', 'approve a1', 'mark run-a2 grp-1', 'approve a2', 'mark run-a3 grp-1', 'approve a3',
    ]);
    expect(deps.unmarkApprovedTogether).not.toHaveBeenCalled();
    expect(deps.groupId).toHaveBeenCalledTimes(1);
    // Only the asks named: one waiting that the owner did not select is left alone.
    const some = approval();
    expect(await some.approve({ ask_ids: ['a2'] }, OWNER)).toEqual({ approved: ['a2'], not_approved: [] });
    expect(some.deps.approve.mock.calls).toEqual([['a2']]);
  });

  it('one of another kind, or of none, refuses them all: nothing is approved and no group is made', async () => {
    for (const kinds of [{ a2: { kind: OTHER, hold_run_id: 'run-a2' } }, { a3: null }] as Array<Record<string, Read>>) {
      const { deps, approve } = approval({ kinds });
      expect(await refusal(approve({ ask_ids: ['a1', 'a2', 'a3'] }, OWNER)), JSON.stringify(kinds))
        .toEqual({ code: 'conflict', message: AI_AUTOMATION_ASKS_NOT_ONE_KIND, status: 409 });
      expect(deps.approve).not.toHaveBeenCalled();
      expect(deps.groupId).not.toHaveBeenCalled();
      expect(deps.markApprovedTogether).not.toHaveBeenCalled();
    }
  });

  it('an ask no longer waiting is not approved, nor read; one answered first elsewhere keeps that answer, and no group', async () => {
    const { deps, order, approve } = approval({
      waiting: [askOf('a1'), askOf('a3', 'answered'), askOf('a4')],
      // Gone from the list, a4's kind would refuse the rest: it is not read, so it does not.
      kinds: { a2: { kind: OTHER, hold_run_id: 'run-a2' } },
      answers: { a4: 'closed', a1: 'answered' },
    });
    expect(await approve({ ask_ids: ['a1', 'a2', 'a3', 'a4'] }, OWNER)).toEqual({ approved: ['a1'], not_approved: ['a2', 'a3', 'a4'] });
    expect(order).toEqual([
      'kind a1', 'kind a4', 'mark run-a1 grp-1', 'approve a1', 'mark run-a4 grp-1', 'approve a4', 'unmark run-a4 grp-1',
    ]);
    expect(deps.unmarkApprovedTogether.mock.calls).toEqual([['run-a4', 'grp-1']]);
    // An answer the block ignores is not approved either, and leaves the group.
    const ignored = approval({ answers: { a1: 'ignored' } });
    expect(await ignored.approve({ ask_ids: ['a1'] }, OWNER)).toEqual({ approved: [], not_approved: ['a1'] });
    expect(ignored.deps.unmarkApprovedTogether.mock.calls).toEqual([['run-a1', 'grp-1']]);
  });

  it('an approval that fails stops the rest, which still wait; those approved before it stand, and are marked', async () => {
    const paused = new RpcError('server_paused', 'The server is paused. Resume it to approve this; you can still deny it.', 409);
    const { deps, order, approve } = approval({ answers: { a2: paused } });
    expect(await refusal(approve({ ask_ids: ['a1', 'a2', 'a3'] }, OWNER))).toEqual({ code: 'server_paused', message: paused.message, status: 409 });
    expect(deps.approve.mock.calls).toEqual([['a1'], ['a2']]);
    // The one that failed leaves the group it was marked with before its approval.
    expect(order.slice(3)).toEqual(['mark run-a1 grp-1', 'approve a1', 'mark run-a2 grp-1', 'approve a2', 'unmark run-a2 grp-1']);
  });

  it('a group that cannot be marked leaves the approval standing: counted on its own, never undone', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { deps, approve } = approval({ markFails: true });
    expect(await approve({ ask_ids: ['a1', 'a2'] }, OWNER)).toEqual({ approved: ['a1', 'a2'], not_approved: [] });
    expect(deps.approve.mock.calls).toEqual([['a1'], ['a2']]);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(deps.unmarkApprovedTogether).not.toHaveBeenCalled();
  });
});
