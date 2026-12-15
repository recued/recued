/** D-410 slice 4a, part 2's last step — every ask of one kind, approved at once (§15.5; ruling 14): the owner selects the
 *  asks of one kind on the Approvals page (the automation, the action's term, the case's rank), and this approves them
 *  as each card's Approve would, each marked with the group, so learning counts the group once per key, not once per
 *  ask (D-410 slice 7: marked before its approval, so its held write's teaching, whenever it runs, finds the group). The owner's alone: a paired webclient, never the Bridge, and never the MCP door (`ai_automation.`
 *  is one of its reserved prefixes). Refused while the server is paused (`pause-rpc-gate.ts`), as an approval waits
 *  for Resume there. */
import {
  AI_AUTOMATION_ASKS_APPROVE_MAX,
  RpcError,
  type AiAutomationAskKind,
  type AiAutomationAsksApproveResult,
  type HandlerSlice,
  type ServerRpcRegistry,
} from '@recued/contracts';
import { randomUUID } from 'node:crypto';
import type { NotificationBlock, PendingAsk } from '@recued/notification';
import { createAskKindReader, type AskAiAutomationDeps } from '../history-handler.js';
import type { WsClient } from '../ws-server.js';

type Methods = 'ai_automation.asks.approve';

/** What the approval needs: the asks waiting, each one's kind as its card shows it, its card's Approve, and the log. */
export interface AiAutomationAsksApproval {
  /** The asks still unresolved (the notification block's). */
  readonly waitingAsks: () => Promise<readonly PendingAsk[]>;
  /** An ask's kind and the held write it answers, read as its card's kind is (`createAskKindReader`); null for an ask
   *  that has none. */
  readonly kindOf: (ask: PendingAsk) => Promise<{ readonly kind: AiAutomationAskKind; readonly hold_run_id: string } | null>;
  /** Approve one ask, as its card's Approve does: `answered` when this approved it. */
  readonly approve: (ask_id: string) => Promise<'answered' | 'closed' | 'ignored'>;
  /** Mark held writes approved together (`AiAutomationStore.markApprovedTogether`). */
  readonly markApprovedTogether: (hold_run_ids: readonly string[], group_id: string) => number;
  /** D-410 slice 7 — take the mark back from an ask this approval did not answer (`unmarkApprovedTogether`). */
  readonly unmarkApprovedTogether: (hold_run_id: string, group_id: string) => boolean;
  /** A new group's id. */
  readonly groupId: () => string;
}

/** The approval as the server composes it (`compose-listeners.ts`): the block's open asks, each one's kind read as its
 *  card's is (the same deps as `createAskAiAutomationFinder`), its card's Approve (`approve`, from the owner's app),
 *  and the automation's log. */
export const composeAiAutomationAsksApproval = (deps: {
  readonly block: Pick<NotificationBlock, 'listOpenAsks' | 'submitAnswer'>;
  readonly askDeps: AskAiAutomationDeps;
  readonly log: {
    markApprovedTogether(hold_run_ids: readonly string[], group_id: string): number;
    unmarkApprovedTogether(hold_run_id: string, group_id: string): boolean;
  };
  readonly groupId?: () => string;
}): AiAutomationAsksApproval => ({
  waitingAsks: () => deps.block.listOpenAsks(),
  kindOf: createAskKindReader(deps.askDeps),
  approve: (ask_id) => deps.block.submitAnswer({ ask_id, option: 'approve', via: 'ui' }),
  markApprovedTogether: (hold_run_ids, group_id) => deps.log.markApprovedTogether(hold_run_ids, group_id),
  unmarkApprovedTogether: (hold_run_id, group_id) => deps.log.unmarkApprovedTogether(hold_run_id, group_id),
  groupId: deps.groupId ?? (() => randomUUID()),
});

/** The words for asks that are not all of one kind, or not an AI automation's at all. */
export const AI_AUTOMATION_ASKS_NOT_ONE_KIND = 'These asks are not all of one kind. Load the list again.';

/** An ask's id: text, no longer than this, with no control characters. */
const ID_MAX = 256;

/** The asks named: an object holding only `ask_ids`, one to `AI_AUTOMATION_ASKS_APPROVE_MAX` ids, none twice. */
const askIdsOf = (raw: unknown): string[] => {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new RpcError('bad_request', 'Provide the asks.', 400);
  const value = raw as Record<string, unknown>;
  const extra = Object.keys(value).find((key) => key !== 'ask_ids');
  if (extra !== undefined) throw new RpcError('bad_request', `Unknown field: ${extra}.`, 400);
  const ids = value.ask_ids;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > AI_AUTOMATION_ASKS_APPROVE_MAX) {
    throw new RpcError('bad_request', `Provide from 1 to ${String(AI_AUTOMATION_ASKS_APPROVE_MAX)} asks.`, 400);
  }
  for (const id of ids) {
    // eslint-disable-next-line no-control-regex
    if (typeof id !== 'string' || id.length === 0 || id.length > ID_MAX || /[\u0000-\u001f\u007f]/u.test(id)) {
      throw new RpcError('bad_request', 'Provide each ask by its id.', 400);
    }
  }
  if (new Set(ids).size !== ids.length) throw new RpcError('bad_request', 'Name each ask once.', 400);
  return ids as string[];
};

export const makeAiAutomationAsksRpcHandlers = (
  approval: AiAutomationAsksApproval | undefined,
): HandlerSlice<ServerRpcRegistry, Methods, WsClient> | undefined => {
  if (approval === undefined) return undefined;
  const owner = (client: WsClient): void => {
    if (!client.instance_id || client.client_kind !== 'webclient') {
      throw new RpcError('unauthorized', 'Asks are approved from a paired webclient.', 401);
    }
  };
  return {
    methods: ['ai_automation.asks.approve'],
    handlers: {
      'ai_automation.asks.approve': async (raw, client): Promise<AiAutomationAsksApproveResult> => {
        owner(client);
        const ids = askIdsOf(raw);
        const waiting = new Map((await approval.waitingAsks()).map((ask) => [ask.ask_id, ask]));
        // Every ask still waiting is read before any is answered: one of another kind, or of none, refuses them all,
        // so nothing is approved that the owner did not select as one kind.
        const chosen: Array<{ readonly ask_id: string; readonly key: string; readonly hold_run_id: string }> = [];
        const not_approved: string[] = [];
        for (const ask_id of ids) {
          const ask = waiting.get(ask_id);
          if (ask === undefined || ask.status !== 'open') { not_approved.push(ask_id); continue; }
          const read = await approval.kindOf(ask);
          if (read === null) throw new RpcError('conflict', AI_AUTOMATION_ASKS_NOT_ONE_KIND, 409);
          chosen.push({ ask_id, key: read.kind.key, hold_run_id: read.hold_run_id });
        }
        if (new Set(chosen.map((each) => each.key)).size > 1) throw new RpcError('conflict', AI_AUTOMATION_ASKS_NOT_ONE_KIND, 409);
        const group_id = approval.groupId();
        const approved: string[] = [];
        for (const each of chosen) {
          // D-410 slice 7 — marked before it is approved: its held write may run, and teach, before the approval
          // returns, and counted on its own then, the group would count more than once (ruling 14). A mark that fails
          // leaves it counted on its own, never the approval stopped.
          let marked = false;
          try {
            marked = approval.markApprovedTogether([each.hold_run_id], group_id) > 0;
          } catch (error) {
            console.warn('[ai-automation] an ask approved with its kind was not marked with its group', error);
          }
          // Each as its card's Approve: one answered first (another channel, another tab) keeps its answer, and its
          // mark is taken back. One that throws (the server paused meanwhile) stops the rest, which still wait; those
          // approved before it stand.
          let answer: 'answered' | 'closed' | 'ignored' | undefined;
          try {
            answer = await approval.approve(each.ask_id);
          } finally {
            if (answer !== 'answered' && marked) {
              try {
                approval.unmarkApprovedTogether(each.hold_run_id, group_id);
              } catch (error) {
                console.warn('[ai-automation] an ask not approved kept its group\'s mark', error);
              }
            }
          }
          if (answer !== 'answered') { not_approved.push(each.ask_id); continue; }
          approved.push(each.ask_id);
        }
        return { approved, not_approved };
      },
    },
  };
};
