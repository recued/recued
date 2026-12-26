/** D-402 slice F4 (§7.9) — the owner's rpc over what callers may do without asking: list the
 *  pre-approvals the owner's chats and AI apps hold ("Happening without asking"), and "Stop allowing" one
 *  caller's permissions for one recipe (`stop-allowing.ts`). D-420 §10: and what a contract's recipes would ask before
 *  their first run, with the owner's "Always" for the ones they choose (`approval-ahead.ts`). Registered in the `collection.contract.`
 *  slice, which MCP never reaches: an AI app gives up its own through an op of its own, never this. */

import {
  readPreapprovalCaller,
  RpcError,
  type CallerPreapprovalRow,
  type CallerPreapprovalView,
  type RecipeDefinition,
  type StopAllowingResult,
  type ApprovalsAhead,
} from '@recued/contracts';

import type { ApprovalAhead } from './approval-ahead.js';
import { stopAllowing, type StopAllowingDeps } from './stop-allowing.js';
import type { TriggerPreapprovalStore } from './storage/trigger-preapproval-store.js';
import { triggerPreapprovalRecipeSha256 } from './trigger-preapproval-rpc.js';

export interface CallerPreapprovalRpcDeps {
  readonly store?: Pick<TriggerPreapprovalStore, 'listCallers'>;
  /** What "Stop allowing" reaches; read when it is asked, as the stores are wired late. */
  readonly stopDeps?: () => StopAllowingDeps;
  /** D-420 §10 — "Always" ahead of a run. */
  readonly ahead?: Pick<ApprovalAhead, 'list' | 'allow'>;
  readonly recipeOf?: (recipe_id: string) => RecipeDefinition | null | undefined;
  readonly aiAppNameOf?: (contract_id: string) => string | undefined;
  readonly now?: () => number;
}

/** Who holds a caller's pre-approval, in the owner's words: "your chats", or the AI app by the name its
 *  key has. The pages, and a run's page in Logs, say it the same way. */
export const preapprovalCallerName = (
  caller: import('@recued/contracts').PreapprovalCaller,
  aiAppNameOf: ((contract_id: string) => string | undefined) | undefined,
): string => (caller.kind === 'owner_chat' ? 'your chats' : aiAppNameOf?.(caller.contract_id) ?? 'an AI app');

/** A row as the owner's pages list it: its recipe by name, who holds it in the owner's words, and
 *  whether it still covers anything. */
export const callerPreapprovalView = (
  row: CallerPreapprovalRow,
  deps: Pick<CallerPreapprovalRpcDeps, 'recipeOf' | 'aiAppNameOf'>,
): CallerPreapprovalView => {
  const recipe = deps.recipeOf?.(row.recipe_id) ?? null;
  const state = row.revoked_at !== undefined ? 'revoked'
    : recipe === null || triggerPreapprovalRecipeSha256(recipe) !== row.recipe_sha256 ? 'outdated' : 'live';
  return {
    ...row,
    state,
    recipe_name: recipe?.metadata.name ?? row.recipe_id,
    caller_name: preapprovalCallerName(row.caller, deps.aiAppNameOf),
  };
};

const isId = (value: unknown): value is string => typeof value === 'string' && value !== '' && value.length <= 500;
/** The most recipes one answer allows: more than a contract would ever have turned on together. */
const ALLOW_AHEAD_MAX = 500;

export const createCallerPreapprovalRpcHandlers = (deps: CallerPreapprovalRpcDeps) => ({
  /** D-420 §10 — the recipes turned on for a contract that would ask before their first run, each with its question. */
  'collection.contract.approvalsAhead': async (args: unknown): Promise<ApprovalsAhead> => {
    const method = 'collection.contract.approvalsAhead';
    const contract_id = (args as { contract_id?: unknown } | null | undefined)?.contract_id;
    if (!isId(contract_id)) throw new RpcError('bad_request', `${method}: contract_id is required`, 400, method);
    if (deps.ahead === undefined) throw new RpcError('not_configured', `${method}: pre-approvals are not wired`, 501, method);
    return deps.ahead.list(contract_id);
  },
  /** D-420 §10 — "Always" for the ones the owner chose, as they read them: all of them, or none. */
  'collection.contract.allowAhead': async (args: unknown): Promise<{ allowed: string[] }> => {
    const method = 'collection.contract.allowAhead';
    const { contract_id, recipes } = (args ?? {}) as { contract_id?: unknown; recipes?: unknown };
    if (!isId(contract_id) || !Array.isArray(recipes) || recipes.length === 0 || recipes.length > ALLOW_AHEAD_MAX
      || !recipes.every((one: { recipe_id?: unknown; review_id?: unknown } | null) => isId(one?.recipe_id) && isId(one.review_id))) {
      throw new RpcError('bad_request', `${method}: contract_id and the recipes read (recipe_id and review_id each) are required`, 400, method);
    }
    if (deps.ahead === undefined) throw new RpcError('not_configured', `${method}: pre-approvals are not wired`, 501, method);
    return { allowed: deps.ahead.allow(contract_id, recipes as Array<{ recipe_id: string; review_id: string }>) };
  },
  /** Every standing pre-approval a caller holds, and a one-run one while its run lasts, newest first. */
  'collection.contract.listCallerPreapprovals': async (): Promise<{ preapprovals: CallerPreapprovalView[] }> => {
    const method = 'collection.contract.listCallerPreapprovals';
    if (deps.store === undefined) throw new RpcError('not_configured', `${method}: pre-approvals are not wired`, 501, method);
    return { preapprovals: deps.store.listCallers().filter((row) => row.run_id === undefined || row.revoked_at === undefined)
      .map((row) => callerPreapprovalView(row, deps)) };
  },
  /** End every standing permission one caller holds for one recipe, at once. Never asks: it only removes. */
  'collection.contract.stopAllowing': async (args: unknown): Promise<{ ended: StopAllowingResult }> => {
    const method = 'collection.contract.stopAllowing';
    const input = args !== null && typeof args === 'object' && !Array.isArray(args) ? args as Record<string, unknown> : undefined;
    const caller = readPreapprovalCaller(input?.caller);
    const recipe_id = typeof input?.recipe_id === 'string' && input.recipe_id.trim() !== '' ? input.recipe_id.trim() : undefined;
    if (caller === undefined || recipe_id === undefined) {
      throw new RpcError('bad_request', `${method}: caller (your chats, or an AI app by its contract) and recipe_id are required`, 400, method);
    }
    if (deps.stopDeps === undefined) throw new RpcError('not_configured', `${method}: pre-approvals are not wired`, 501, method);
    return { ended: stopAllowing(deps.stopDeps(), { caller, recipe_id, by: 'owner_app' }) };
  },
});
