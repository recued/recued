/** D-402 slice F4 (§7.9, ruling 12) — "Stop allowing": end, at once, every standing permission one caller
 *  holds for one recipe, so nothing lets it run that recipe's writes without asking any more.
 *
 *  A caller is the owner's chats or one AI app (its contract). What it ends, for that caller and that
 *  recipe:
 *  - its pre-approvals, every version, and a live one-run row (`trigger_preapprovals`, F2);
 *  - its site passes for the recipe (D-335 slice F), and its passes for sign-in codes, which are for whichever
 *    recipe types them (D-423 P3b);
 *  - its session grants pinned to the recipe, "Allow in this chat" among them (D-177);
 *  - its delegation rules and quality delegations pinned to the recipe (D-177 N.13, D-202);
 *  - its write rules that name the recipe (D-329: the recipe a schedule runs).
 *  All of these apply before a pre-approval, so ending less would leave the recipe running unasked.
 *  Each is checked at every write, so a run already going asks at its next one.
 *
 *  The chat's "Don't ask about browser actions" switch belongs to the conversation, not the recipe, so
 *  it is not ended here: a run it let through says so, and the switch turns it off.
 *
 *  Never an approval: a revoke only removes. Never a grant: nothing here adds a permission. Audited
 *  once (`stop_allowing`), with what it ended. */

import {
  chainRecipeKeyHash,
  isContractActive,
  samePreapprovalCaller,
  type ContractDefinition,
  type PreapprovalCaller,
  type StopAllowingResult,
  type TriggerPreapprovalTrigger,
  type WriteRulePrincipal,
} from '@recued/contracts';
import type { AuditLogStore } from '@recued/storage';

import type { BrowserPassStore } from './storage/browser-pass-store.js';
import type { ChainRuleStore } from './storage/chain-rule-store.js';
import type { ContractDefinitionStore } from './storage/contract-definition-store.js';
import type { TriggerPreapprovalStore } from './storage/trigger-preapproval-store.js';
import type { WriteRuleStore } from './storage/write-rule-store.js';

export interface StopAllowingDeps {
  readonly preapprovals?: Pick<TriggerPreapprovalStore, 'listCallers' | 'revokeCaller'>;
  readonly browserPasses?: Pick<BrowserPassStore, 'listPasses' | 'revoke'>;
  readonly definitions?: Pick<ContractDefinitionStore, 'list' | 'revokeSessionGrant' | 'revoke'>;
  readonly writeRules?: Pick<WriteRuleStore, 'listRules' | 'revoke'>;
  readonly auditLog?: Pick<AuditLogStore, 'logActivity'>;
  readonly now?: () => number;
}


/** Who asked for it: the owner (in the app, a chat, or a run's result; by "Ask me again" after an update; by turning the
 *  recipe off for that contract) or the AI app itself. */
export type StopAllowingBy = 'owner_app' | 'owner_chat' | 'run_result' | 'after_update' | 'recipe_off' | 'ai_app';

/** Whether a principal as a pass or a write rule names it is this caller. */
const isCaller = (principal: WriteRulePrincipal, caller: PreapprovalCaller): boolean =>
  principal.kind === caller.kind && (caller.kind === 'owner_chat' || (principal.kind === 'ai_app' && principal.contract_id === caller.contract_id));

/** Whether a grant is this caller's: an AI app's is bound to its contract; the owner's chats' is bound
 *  to none, and was made in a chat or a messenger (its conversation), or names them in its scope. */
const grantIsCallers = (def: ContractDefinition, caller: PreapprovalCaller): boolean => {
  const bound = def.bound_contract_id ?? undefined;
  if (caller.kind === 'ai_app') return bound === caller.contract_id;
  if (bound !== undefined) return false;
  if (def.channel_session_id !== undefined) return /^(chat|messenger):/u.test(def.channel_session_id);
  const channels = (def.scope as { channels?: readonly string[] } | undefined)?.channels ?? [];
  const actors = (def.scope as { actors?: readonly string[] } | undefined)?.actors;
  return channels.some((channel) => channel === 'chat' || channel === 'messenger') && (actors === undefined || actors.includes('user_self'));
};

/** End every standing permission `caller` holds for `recipe_id`, now. Each kind it cannot reach (no store
 *  wired) is left as it is and counts 0. Idempotent: what is already ended is not counted again. */
export const stopAllowing = (
  deps: StopAllowingDeps,
  input: { readonly caller: PreapprovalCaller; readonly recipe_id: string; readonly by: StopAllowingBy },
): StopAllowingResult => {
  const now = deps.now?.() ?? Date.now();
  const { caller, recipe_id } = input;
  let preapprovals = 0;
  for (const row of deps.preapprovals?.listCallers() ?? []) {
    if (row.revoked_at !== undefined || row.recipe_id !== recipe_id || !samePreapprovalCaller(row.caller, caller)) continue;
    deps.preapprovals!.revokeCaller(row.id, now);
    preapprovals += 1;
  }
  let site_passes = 0;
  for (const pass of deps.browserPasses?.listPasses(now) ?? []) {
    if ((pass.key.recipe !== recipe_id && pass.key.code_from === undefined) || !isCaller(pass.key.principal, caller)) continue;
    deps.browserPasses!.revoke(pass.pass_id, now);
    site_passes += 1;
  }
  let session_grants = 0;
  let delegations = 0;
  for (const def of deps.definitions?.list() ?? []) {
    if (def.bound_recipe?.recipe_id !== recipe_id || !isContractActive(def, now) || !grantIsCallers(def, caller)) continue;
    if (def.grant_kind === 'session') {
      if (deps.definitions!.revokeSessionGrant(def.contract_id) !== null) session_grants += 1;
    } else if (def.grant_kind === 'delegation' || def.grant_kind === 'quality_delegation') {
      if (deps.definitions!.revoke(def.contract_id, 'stop-allowing') !== null) delegations += 1;
    }
  }
  let write_rules = 0;
  for (const rule of deps.writeRules?.listRules(now) ?? []) {
    if (rule.key.scope !== recipe_id || !isCaller(rule.key.principal, caller)) continue;
    deps.writeRules!.revoke(rule.rule_id, now);
    write_rules += 1;
  }
  const result = { preapprovals, site_passes, session_grants, delegations, write_rules };
  void deps.auditLog?.logActivity({
    activity_id: `stop_allowing_${String(now)}_${Math.random().toString(36).slice(2, 8)}`,
    timestamp: now,
    action: 'stop_allowing',
    target: recipe_id,
    detail: JSON.stringify({ caller, by: input.by, ended: result }),
  }).catch(() => undefined);
  return result;
};

/** D-409 ruling 13 (the owner: "Turn off both") — the channel session an automation's runs of a recipe carry
 *  (`deriveChannelSessionId`), where its "Allow this session" lives: a schedule's runs of a recipe are one session
 *  (`schedule:<recipe>`), an auto-run's and an event trigger's another (`reactive:<recipe>`), a scheduled
 *  prompt's its own (`schedule:<its id>`), and a form's one per visitor (`reception:<form>:<visitor>`). A
 *  webhook's holds offer no session grant, so it has none. */
export interface AutomationSessionCell {
  readonly channel: 'schedule' | 'reactive' | 'reception';
  readonly actor: 'system' | 'anonymous';
  readonly session: string;
  /** A form's: each visitor's session under it. */
  readonly perVisitor: boolean;
}

export const automationSessionCell = (trigger: TriggerPreapprovalTrigger, recipe_id: string): AutomationSessionCell | undefined => {
  switch (trigger.kind) {
    case 'schedule': return { channel: 'schedule', actor: 'system', session: `schedule:${recipe_id}`, perVisitor: false };
    case 'prompt_schedule':
      return { channel: 'schedule', actor: 'system', session: `schedule:${trigger.schedule_id}`, perVisitor: false };
    case 'auto_run':
    case 'event_trigger': return { channel: 'reactive', actor: 'system', session: `reactive:${recipe_id}`, perVisitor: false };
    case 'reception':
      return { channel: 'reception', actor: 'anonymous', session: `reception:${trigger.endpoint_id}`, perVisitor: true };
    case 'webhook': return undefined;
  }
  return undefined;
};

/** Whether a grant or a rule is one an automation's runs carry: a session grant made in its session (a form's, in
 *  any visitor's), or a rule, which has no session, scoped to its channel and actor. */
const grantIsAutomations = (def: ContractDefinition, cell: AutomationSessionCell): boolean => {
  if (def.channel_session_id !== undefined) {
    return def.channel_session_id === cell.session
      || (cell.perVisitor && def.channel_session_id.startsWith(`${cell.session}:`));
  }
  const channels = (def.scope as { channels?: readonly string[] } | undefined)?.channels ?? [];
  const actors = (def.scope as { actors?: readonly string[] } | undefined)?.actors;
  return channels.includes(cell.channel) && (actors === undefined || actors.includes(cell.actor));
};

/** D-409 ruling 13 — end, now, what lets an automation's runs of `recipe_id` go without asking besides its "Always
 *  allow": its session grants ("Allow this session", 30 days for an automation) and its learned rules. With its
 *  "Always allow" this is everything, so its "Turn off" can say it asks first. The automation keeps running.
 *  Idempotent; with no store wired it ends nothing. */
export const endAutomationGrants = (
  deps: Pick<StopAllowingDeps, 'definitions' | 'now'>,
  input: { readonly trigger: TriggerPreapprovalTrigger; readonly recipe_id: string },
): { readonly session_grants: number; readonly delegations: number } => {
  const cell = automationSessionCell(input.trigger, input.recipe_id);
  if (cell === undefined || deps.definitions === undefined) return { session_grants: 0, delegations: 0 };
  const now = deps.now?.() ?? Date.now();
  let session_grants = 0;
  let delegations = 0;
  for (const def of deps.definitions.list()) {
    if (def.bound_recipe?.recipe_id !== input.recipe_id || !isContractActive(def, now) || !grantIsAutomations(def, cell)) continue;
    if (def.grant_kind === 'session') {
      if (deps.definitions.revokeSessionGrant(def.contract_id) !== null) session_grants += 1;
    } else if (def.grant_kind === 'delegation' || def.grant_kind === 'quality_delegation') {
      if (deps.definitions.revoke(def.contract_id, 'turn-off') !== null) delegations += 1;
    }
  }
  return { session_grants, delegations };
};

/** D-409 slice 3 — the rule the learner made for an automation's runs of `recipe_id`: ended by its "Turn off", its
 *  count started again, so it is not offered again until three runs after. A schedule's runs learn apart from an
 *  auto-run's or an event trigger's (as their "Allow this session" is kept); a scheduled prompt, a form and a webhook
 *  learn no such rule. Returns how many it ended (0 or 1); with no store wired, none. */
export const endAutomationChainRule = (
  deps: { readonly chainRules?: Pick<ChainRuleStore, 'endForTurnOff'>; readonly now?: () => number },
  input: { readonly trigger: TriggerPreapprovalTrigger; readonly recipe_id: string },
): number => {
  const started = input.trigger.kind === 'schedule' ? 'schedule' as const
    : input.trigger.kind === 'auto_run' || input.trigger.kind === 'event_trigger' ? 'reactive' as const : undefined;
  if (started === undefined || deps.chainRules === undefined) return 0;
  const key_hash = chainRecipeKeyHash({ recipe_id: input.recipe_id, started });
  return deps.chainRules.endForTurnOff(key_hash, deps.now?.() ?? Date.now()) !== undefined ? 1 : 0;
};

/** How many permissions it ended in all. */
export const stoppedCount = (result: StopAllowingResult): number =>
  result.preapprovals + result.site_passes + result.session_grants + result.delegations + result.write_rules;
