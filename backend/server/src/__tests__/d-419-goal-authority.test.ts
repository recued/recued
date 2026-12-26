/** D-419 slice 3 (§5.8, G4) — under whose permission a goal's own turn runs: what the owner turned off for their AI is off
 *  for it, it is never the owner themselves, and a yes that comes long after its turn is judged by what is allowed then. Over
 *  the real grants and gate. What it asks for is `packages/engine/src/__tests__/d-419-goal-asks.test.ts`. */
import Database from 'better-sqlite3';
import { deriveChannelSessionId } from '@recued/gateway';
import { goalTurnSource, OWNER_CONTRACT_ID, ownerApprovesCallsOf, ownerAutomation, recipeGrantEntry, type ExecutionSource } from '@recued/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createApprovalResumeAuthorityResolver } from '../approval-resume-authority.js';
import { resolveGrantGoverningContractId } from '../grant-governing-contract.js';
import { createOpAdmissionGate } from '../op-admission-gate.js';
import { createSituationAccess } from '../situations/access.js';
import { createContractDefinitionStore } from '../storage/contract-definition-store.js';
import { createContractGrantEntryStore } from '../storage/contract-grant-entry-store.js';
import { createContractStore } from '../storage/contract-store.js';

const GOAL = goalTurnSource({ goal_id: 'goal_00001', wake_id: 'w', uses: { kinds: ['mail'], packs: ['recued-core.airtable'] } }, { chat_session_id: 'goal_goal_00001', turn_id: 't' });
const CHAT: ExecutionSource = { channel: 'chat', actor: 'user_self', chat_session_id: 's', user_id: 'owner', turn_id: 't' };
/** The shape a goal's source shares: the owner's own automation, started by the server. */
const AUTOMATION: ExecutionSource = { channel: 'reactive', actor: 'system', event_kind: 'data.mail.created', source_recipe: 'front-desk' };
const OP = 'recued-core.airtable.record.create'; const RECIPE = recipeGrantEntry('recued-core', 'issue-invoice');

const dbs: Database.Database[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });
const server = (paused = false, goalWorks: ((goal_id: string) => boolean | undefined) | null = () => true) => {
  const db = new Database(':memory:'); dbs.push(db); const contracts = createContractStore(db);
  const grants = createContractGrantEntryStore(contracts); const definitions = createContractDefinitionStore(contracts);
  const gate = createOpAdmissionGate({ grantEntryStore: grants, definitionStore: definitions, isPaused: () => paused });
  const resume = createApprovalResumeAuthorityResolver({ manifests: { slugs: () => [], get: () => null } as never, inboundTokenStore: { getTokenById: () => null } as never, opAdmissionGate: gate,
    ...(goalWorks !== null ? { goalWorks } : {}) });
  const situations = createSituationAccess({ contracts, now: () => 1_000, isVaultUnlocked: () => true, query: vi.fn(async () => { throw new Error('No situation query expected.'); }) as never });
  return { grants, gate, definitions, resume, situations };
};

describe('D-419 — under whose permission a goal works', () => {
  it('the owner\'s for their AI, which is a ceiling: what they turn off there is off for their goals', () => {
    const { grants, gate, definitions } = server();
    expect(resolveGrantGoverningContractId(GOAL, definitions, Date.now)).toBe(OWNER_CONTRACT_ID);
    expect(resolveGrantGoverningContractId(AUTOMATION, definitions, Date.now)).toBeUndefined();
    expect([gate.isOpGranted(GOAL, OP), gate.isOpGranted(CHAT, OP)]).toEqual([true, true]);
    grants.set(OWNER_CONTRACT_ID, OP, false, 1);
    expect([gate.isOpGranted(GOAL, OP), gate.isOpGranted(CHAT, OP), gate.isOpGranted(AUTOMATION, OP)]).toEqual([false, false, true]);
  });

  it('⛔ a recipe the owner lets their own AI run without a look at its steps is not let through for a goal', () => {
    const { grants, gate } = server(); grants.set(OWNER_CONTRACT_ID, RECIPE!, true, 1);
    expect([gate.isOwnerRecipeGranted(CHAT, RECIPE), gate.isOwnerRecipeGranted(GOAL, RECIPE)]).toEqual([true, false]);
  });

  it('⛔ it is never the owner: their situations, pursuits and people are not read, where their own automation\'s run may', () => {
    const { situations } = server();
    expect(situations.context(AUTOMATION, null).owner).toBe(true);
    expect(() => situations.context(GOAL, null)).toThrow('Situation reads require a live governing contract');
    expect(situations.fence(GOAL).owner).toBe(false);
  });

  it('⛔ its writes are the AI\'s, not the owner\'s own, and its owner is who approves them', () => {
    expect([ownerAutomation(AUTOMATION), ownerAutomation(GOAL)]).toEqual([true, false]);
    expect([ownerApprovesCallsOf(GOAL), ownerApprovesCallsOf(CHAT), ownerApprovesCallsOf(AUTOMATION)]).toEqual([true, true, false]);
  });

  it('all it does is one session, its goal\'s', () => {
    expect(deriveChannelSessionId(GOAL)).toBe('goal:goal_00001'); expect(deriveChannelSessionId(AUTOMATION)).toBe('reactive:front-desk');
  });
});

describe('D-419 — a yes that comes after its turn', () => {
  it('runs under what is allowed then: an action turned off meanwhile does not', () => {
    const { grants, resume } = server(); const input = { execution_source: GOAL, required_raw_op_id: OP } as never;
    expect(resume.resolve(input)).toMatchObject({ admitted: true, execution_source: GOAL });
    grants.set(OWNER_CONTRACT_ID, OP, false, 1);
    expect(resume.resolve(input)).toMatchObject({ admitted: false, reason: 'contract_grant_revoked' });
  });

  it('⛔ and only while Recued works on that goal: one its owner ended, deleted or only watches does nothing more', () => {
    const input = { execution_source: GOAL, required_raw_op_id: OP } as never;
    const asked = vi.fn((goal_id: string) => goal_id !== 'goal_00001');
    expect(server(false, asked).resume.resolve(input)).toMatchObject({ admitted: false, reason: 'contract_unavailable', detail: 'Recued does not work on the goal it was asked for any more.' });
    expect(asked).toHaveBeenCalledWith('goal_00001');
    // Nobody can say: before the server has its goals, or while they cannot be read.
    const unread = { admitted: false, reason: 'authority_resolution_failed' };
    expect(server(false, () => undefined).resume.resolve(input)).toMatchObject(unread);
    expect(server(false, () => { throw new Error('locked'); }).resume.resolve(input)).toMatchObject(unread);
    expect(server(false, null).resume.resolve(input)).toMatchObject(unread);
  });
});
