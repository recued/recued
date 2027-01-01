/** D-419 — `goals.*`: the owner's goals (`goals/goal-service.ts`), the paired owner's only. A goal's words, its number and
 *  what waits in its automations are the owner's to read, and only the owner starts, changes, pauses or ends one (§5.1,
 *  §5.3). MCP-reserved (`MCP_RESERVED_RPC_PREFIXES`): no AI app reads or changes them in this slice (§5.10). */

import { RpcError, isAssetDate, type HandlerSlice, type ServerRpcRegistry } from '@recued/contracts';

import type { GoalService } from './goals/goal-service.js';
import type { ClientTokenStore } from './pairing/client-tokens.js';
import type { WsClient } from './ws-server.js';

export interface GoalsRpcDeps {
  readonly goals: GoalService;
  readonly opportunities?: import('./goals/goal-opportunities.js').ReadGoalOpportunities;
  readonly clientTokens: Pick<ClientTokenStore, 'get'>;
}

type Methods = Extract<keyof ServerRpcRegistry, `goals.${string}`>;

const invalid = (message: string): never => { throw new RpcError('bad_request', message, 400); };
const fields = (raw: unknown, keys: readonly string[]): Record<string, unknown> => {
  const value = raw ?? {};
  if (typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some((key) => !keys.includes(key))) return invalid('Invalid goal fields.');
  return value as Record<string, unknown>;
};
const goalId = (raw: unknown): string =>
  typeof raw === 'string' && /^[A-Za-z0-9_-]{8,64}$/u.test(raw) ? raw : invalid('Invalid goal id.');
const revisionOf = (raw: unknown): number => (Number.isSafeInteger(raw) && (raw as number) > 0 ? raw as number : invalid('Invalid goal revision.'));
const yesOrNo = (raw: unknown): boolean => (typeof raw === 'boolean' ? raw : invalid('Invalid goal fields.'));
const numberOf = (raw: unknown): number => (typeof raw === 'number' && Number.isFinite(raw) ? raw : invalid('Write a number.'));

export const makeGoalsHandlers = (deps: GoalsRpcDeps | undefined): HandlerSlice<ServerRpcRegistry, Methods, WsClient> => {
  const owned = (client: WsClient): GoalService => {
    if (!deps) throw new RpcError('not_configured', 'Goals are unavailable on this server.', 503);
    const token = client.client_token_id ? deps.clientTokens.get(client.client_token_id) : null;
    const instance = client.token_instance_id ?? client.instance_id;
    if (!token || token.client_kind !== 'webclient' || client.client_kind !== 'webclient' || token.revoked_at !== null
      || !instance || token.metadata?.instance_id !== instance) {
      throw new RpcError('unauthorized', 'Open your goals in your paired webclient.', 403);
    }
    return deps.goals;
  };
  return {
    methods: ['goals.list', 'goals.opportunities', 'goals.get', 'goals.trail', 'goals.choices', 'goals.try_number', 'goals.save', 'goals.start', 'goals.end',
      'goals.delete', 'goals.answer', 'goals.pause', 'goals.go_on', 'goals.tell', 'goals.remove_result', 'goals.keep_automation'],
    handlers: {
      'goals.opportunities': async (raw, client) => {
        owned(client);
        const { view } = fields(raw, ['view']);
        if (view !== 'automation' && view !== 'today') return invalid('Choose Automation or Today.');
        return deps?.opportunities?.(view) ?? { ideas: [], actions: [] };
      },
      'goals.list': async (raw, client) => {
        const goals = owned(client); fields(raw, []);
        return { goals: await goals.list() };
      },
      'goals.get': async (raw, client) => {
        const goals = owned(client);
        return { page: await goals.page(goalId(fields(raw, ['goal_id']).goal_id)) };
      },
      'goals.trail': async (raw, client) => {
        const goals = owned(client); const value = fields(raw, ['goal_id', 'before']);
        if (typeof value.before !== 'string' || value.before.length > 100) return invalid('Invalid goal fields.');
        return { trail: goals.trail(goalId(value.goal_id), value.before) };
      },
      'goals.choices': async (raw, client) => {
        const goals = owned(client); fields(raw, []);
        return goals.choices();
      },
      'goals.try_number': async (raw, client) => {
        const goals = owned(client); const value = fields(raw, ['number', 'target_on']);
        if (!isAssetDate(value.target_on)) return invalid('Set the day to reach it by.');
        return { reading: await goals.tryNumber({ number: value.number, target_on: value.target_on }) };
      },
      'goals.save': async (raw, client) => {
        const goals = owned(client); const value = fields(raw, ['goal_id', 'revision', 'draft', 'value']);
        return { goal: await goals.save({
          goal_id: goalId(value.goal_id), revision: value.revision === null ? null : revisionOf(value.revision), draft: value.draft,
          ...(value.value !== undefined ? { value: numberOf(value.value) } : {}),
        }) };
      },
      'goals.start': async (raw, client) => {
        const goals = owned(client); const value = fields(raw, ['goal_id', 'revision', 'value', 'count_from']);
        if (value.count_from !== undefined && !isAssetDate(value.count_from)) return invalid('Invalid goal fields.');
        return { goal: await goals.start(goalId(value.goal_id), revisionOf(value.revision), {
          ...(value.value !== undefined ? { value: numberOf(value.value) } : {}), ...(value.count_from !== undefined ? { count_from: value.count_from } : {}),
        }) };
      },
      'goals.end': async (raw, client) => {
        const goals = owned(client); const value = fields(raw, ['goal_id', 'revision']);
        return { goal: await goals.end(goalId(value.goal_id), revisionOf(value.revision)) };
      },
      'goals.delete': async (raw, client) => {
        const goals = owned(client);
        return { deleted: await goals.remove(goalId(fields(raw, ['goal_id']).goal_id)) };
      },
      'goals.answer': async (raw, client) => {
        const goals = owned(client); const value = fields(raw, ['goal_id', 'value']);
        const goal_id = goalId(value.goal_id);
        await goals.answer(goal_id, numberOf(value.value));
        return { page: await goals.page(goal_id) };
      },
      'goals.pause': async (raw, client) => {
        const goals = owned(client); const value = fields(raw, ['goal_id', 'revision', 'paused']);
        return { goal: await goals.pause(goalId(value.goal_id), revisionOf(value.revision), yesOrNo(value.paused)) };
      },
      'goals.go_on': async (raw, client) => {
        const goals = owned(client); const value = fields(raw, ['goal_id', 'yes']);
        const goal_id = goalId(value.goal_id);
        await goals.goOn(goal_id, yesOrNo(value.yes));
        return { page: await goals.page(goal_id) };
      },
      'goals.tell': async (raw, client) => {
        const goals = owned(client); const value = fields(raw, ['goal_id', 'text']);
        const goal_id = goalId(value.goal_id);
        if (typeof value.text !== 'string') return invalid('Invalid goal fields.');
        await goals.tell(goal_id, value.text);
        return { page: await goals.page(goal_id) };
      },
      'goals.remove_result': async (raw, client) => {
        const goals = owned(client); const value = fields(raw, ['goal_id', 'result_id']);
        if (typeof value.result_id !== 'string' || value.result_id === '' || value.result_id.length > 100) return invalid('Invalid goal fields.');
        return { removed: goals.removeResult(goalId(value.goal_id), value.result_id) };
      },
      'goals.keep_automation': async (raw, client) => {
        const goals = owned(client); const value = fields(raw, ['goal_id', 'automation', 'keep']);
        const goal_id = goalId(value.goal_id);
        if (typeof value.automation !== 'string' || value.automation === '' || value.automation.length > 200) return invalid('Invalid goal fields.');
        await goals.keepAutomation(goal_id, value.automation, yesOrNo(value.keep));
        return { page: await goals.page(goal_id) };
      },
    },
  };
};
