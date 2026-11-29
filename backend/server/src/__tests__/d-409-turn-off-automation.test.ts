/** D-409 ruling 13 (the owner: "Turn off both") — an automation's "Turn off" ends its "Always allow" and whatever
 *  else lets its runs of the recipe go without asking ("Allow this session", 30 days for an automation; a learned
 *  rule), so its text can say it asks first. The automation keeps running. Each grant it ends is paired with one it
 *  must leave alone: another automation's, the owner's chats', another recipe's, one already over. */

import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import type { ContractDefinition, TriggerPreapprovalTrigger } from '@recued/contracts';

import { createTriggerPreapprovalStore } from '../storage/trigger-preapproval-store.js';
import { automationSessionCell, endAutomationGrants } from '../stop-allowing.js';
import { createTriggerPreapprovalRpcHandlers } from '../trigger-preapproval-rpc.js';

const NOW = Date.UTC(2026, 10, 28, 12);
const RECIPE = 'file-bill';
const SCHEDULE: TriggerPreapprovalTrigger = { kind: 'schedule', schedule_id: 'sch_1' };

const bound = (recipe_id = RECIPE) => ({ bound_recipe: { recipe_id, recipe_hash: 'h' } });
/** A grant as the contract store keeps one, live for a day (as `d-402-stop-allowing.test.ts` builds them). */
const grant = (contract_id: string, over: Partial<ContractDefinition>): ContractDefinition => ({
  contract_id, display_name: contract_id, scope: { channels: ['chat'], actors: ['user_self'], ingredient_ids: ['notes'] },
  minted_at: NOW - 1_000, minted_by: 'owner', expiry_at: NOW + 86_400_000,
  ...over,
} as unknown as ContractDefinition);

/** The store's three methods over a list; what it ends, in order. */
const definitionsWith = (defs: ContractDefinition[]) => {
  const ended: string[] = [];
  const end = (id: string): ContractDefinition | null => {
    const at = defs.findIndex((def) => def.contract_id === id);
    if (at === -1) return null;
    ended.push(id);
    defs[at] = { ...defs[at]!, revoked_at: NOW } as unknown as ContractDefinition;
    return defs[at]!;
  };
  return { definitions: { list: () => defs, revokeSessionGrant: vi.fn(end), revoke: vi.fn(end) }, ended };
};

describe('D-409 ruling 13 — where an automation\'s "Allow this session" lives', () => {
  it('a schedule\'s and an auto-run\'s are the recipe\'s; a scheduled prompt\'s its own; a form\'s per visitor; a webhook has none', () => {
    expect(automationSessionCell(SCHEDULE, RECIPE))
      .toEqual({ channel: 'schedule', actor: 'system', session: 'schedule:file-bill', perVisitor: false });
    expect(automationSessionCell({ kind: 'auto_run', dish_id: 'dish_1' }, RECIPE)?.session).toBe('reactive:file-bill');
    expect(automationSessionCell({ kind: 'event_trigger', trigger_id: 'trg_1' }, RECIPE)?.session).toBe('reactive:file-bill');
    expect(automationSessionCell({ kind: 'prompt_schedule', schedule_id: 'ps_1' }, RECIPE)?.session).toBe('schedule:ps_1');
    expect(automationSessionCell({ kind: 'reception', endpoint_id: '-ep_1' }, RECIPE))
      .toMatchObject({ channel: 'reception', actor: 'anonymous', session: 'reception:-ep_1', perVisitor: true });
    expect(automationSessionCell({ kind: 'webhook', ingress_id: 'whi_1' }, RECIPE)).toBeUndefined();
  });
});

describe('D-409 ruling 13 — what "Turn off" ends besides "Always allow"', () => {
  it('its "Allow this session" and its learned rule for the recipe; nobody else\'s, no other recipe\'s, nothing already over', () => {
    const { definitions, ended } = definitionsWith([
      // The schedule's "Allow this session" for the recipe: ended.
      grant('g-schedule', { grant_kind: 'session', channel_session_id: 'schedule:file-bill', ...bound() }),
      // A learned rule for the recipe's scheduled runs: ended.
      grant('d-schedule', { grant_kind: 'delegation', scope: { channels: ['schedule'], actors: ['system'] }, ...bound() }),
      // Another recipe's schedule: kept.
      grant('g-other', { grant_kind: 'session', channel_session_id: 'schedule:other', ...bound('other') }),
      // The owner's chats', for the same recipe: kept (its own card ends them).
      grant('g-chat', { grant_kind: 'session', channel_session_id: 'chat:c1', ...bound() }),
      grant('d-chat', { grant_kind: 'delegation', ...bound() }),
      // The recipe's auto-run's: kept, another automation's.
      grant('g-reactive', { grant_kind: 'session', channel_session_id: 'reactive:file-bill', ...bound() }),
      // Already over: not ended again.
      grant('g-expired', { grant_kind: 'session', channel_session_id: 'schedule:file-bill', ...bound(), expiry_at: NOW - 1 }),
    ]);
    expect(endAutomationGrants({ definitions, now: () => NOW }, { trigger: SCHEDULE, recipe_id: RECIPE }))
      .toEqual({ session_grants: 1, delegations: 1 });
    expect([...ended].sort()).toEqual(['d-schedule', 'g-schedule']);
  });

  it('a form\'s for every visitor of that form; a webhook\'s nothing more; with no store, nothing', () => {
    const { definitions, ended } = definitionsWith([
      grant('g-v1', { grant_kind: 'session', channel_session_id: 'reception:-ep_1:v1', ...bound() }),
      grant('g-v2', { grant_kind: 'session', channel_session_id: 'reception:-ep_1:v2', ...bound() }),
      grant('g-ep2', { grant_kind: 'session', channel_session_id: 'reception:-ep_2:v1', ...bound() }),
    ]);
    expect(endAutomationGrants({ definitions, now: () => NOW }, { trigger: { kind: 'reception', endpoint_id: '-ep_1' }, recipe_id: RECIPE }))
      .toEqual({ session_grants: 2, delegations: 0 });
    expect([...ended].sort()).toEqual(['g-v1', 'g-v2']);
    expect(endAutomationGrants({ definitions, now: () => NOW }, { trigger: { kind: 'webhook', ingress_id: 'whi_1' }, recipe_id: RECIPE }))
      .toEqual({ session_grants: 0, delegations: 0 });
    expect(endAutomationGrants({ now: () => NOW }, { trigger: SCHEDULE, recipe_id: RECIPE }))
      .toEqual({ session_grants: 0, delegations: 0 });
  });
});

describe('D-409 ruling 13 — the owner\'s rpc turns off both', () => {
  it('turning off a schedule\'s "Always allow" ends its "Allow this session" too, and says so in the audit', async () => {
    const store = createTriggerPreapprovalStore(new Database(':memory:'));
    const row = store.grant({
      trigger: SCHEDULE, recipe_id: RECIPE, recipe_sha256: 'a'.repeat(64), writes: ['save-bill'], max_per_run: 1, now: NOW - 10,
    });
    const { definitions, ended } = definitionsWith([
      grant('g-schedule', { grant_kind: 'session', channel_session_id: 'schedule:file-bill', ...bound() }),
      grant('g-chat', { grant_kind: 'session', channel_session_id: 'chat:c1', ...bound() }),
    ]);
    const logActivity = vi.fn(async (_entry: { action: string; detail: string }) => undefined);
    const handlers = createTriggerPreapprovalRpcHandlers({
      store, definitions, manifestOf: () => undefined, auditLog: { logActivity } as never, now: () => NOW,
    });
    const { preapproval } = await handlers['collection.contract.revokeTriggerPreapproval']({ id: row.id });
    expect(preapproval).toMatchObject({ id: row.id, state: 'revoked' });
    expect(ended).toEqual(['g-schedule']);
    const revoked = logActivity.mock.calls.map(([entry]) => entry).find((entry) => entry.action === 'trigger_preapproval_revoked');
    expect(JSON.parse(revoked!.detail)).toMatchObject({ recipe_id: RECIPE, ended: { session_grants: 1, delegations: 0 } });
  });
});
