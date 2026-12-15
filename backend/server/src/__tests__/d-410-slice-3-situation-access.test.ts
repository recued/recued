/** D-410 slice 3 (§15.1) — an AI automation's turn runs under a `reactive` `system` source, the very shape of the
 *  owner's own automation (D-209), which reads as the owner. It must not: the turn is never the owner's, so the
 *  situations, pursuits and contact lookups it could reach refuse it, and its run's own reads are fenced to nothing.
 *  Over the real access and contract store. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { aiAutomationTurnSource, type ExecutionSource } from '@recued/contracts';
import { createSituationAccess } from '../situations/access.js';
import { createContractStore } from '../storage/contract-store.js';

const dbs: Database.Database[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

const access = () => {
  const db = new Database(':memory:');
  dbs.push(db);
  return createSituationAccess({ contracts: createContractStore(db), now: () => 1_000, isVaultUnlocked: () => true,
    query: (async () => { throw new Error('No situation query expected.'); }) as never });
};

const ownerAutomation: ExecutionSource = { channel: 'reactive', actor: 'system', event_kind: 'data.mail.created', source_recipe: 'front-desk' };
const automationTurn = aiAutomationTurnSource({ dish_id: 'dsh_desk', recipe_id: 'front-desk', case_id: 'case_1', incident_rank: 'normal',
  settings: { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'free_pool' } });

describe('D-410 slice 3 — an AI automation\'s turn reads nothing of the owner\'s', () => {
  it('the owner\'s own automation reads as the owner; the same shape carrying an AI automation is refused', () => {
    const situations = access();
    expect(situations.context(ownerAutomation, null).owner).toBe(true);
    expect(() => situations.context(automationTurn, null)).toThrow('Situation reads require a live governing contract');
  });

  it('its run\'s own reads are fenced to nothing: no owner, no sphere, no grant', () => {
    const fence = access().fence(automationTurn);
    expect(fence.owner).toBe(false);
    expect(fence.spheres).toEqual([]);
    expect(fence.all_spheres).toBeUndefined();
    expect(fence.grants.isCollectionReadGranted('mail')).toBe(false);
    expect(fence.grants.isVerbOpGranted('core.situation.read')).toBe(false);
    expect(fence.grants.isTopicReadGranted('summary')).toBe(false);
  });

  // D-410 slice 11 — a run its automation decided at its case is D-200's own recipe, reading the files its dish's
  // settings name: it reads as the owner's own run of that dish. A decision that is not one leaves it a turn's.
  it('a run its automation decided at its case reads as the owner\'s own run; one whose decision is none reads nothing', () => {
    const decided = (value: unknown): ExecutionSource => ({
      ...automationTurn, ai_automation: { ...automationTurn.ai_automation, decided: value },
    } as ExecutionSource);
    const situations = access();
    const run = situations.fence(decided({ action: 'paid_document.generate', order_key: 'ord:brief:sub_1' }));
    expect(run.owner).toBe(true);
    expect(run.grants.isCollectionReadGranted('file')).toBe(true);
    for (const none of [{ action: 'paid_document.generate', order_key: 'not-an-order' }, { action: 'refund', order_key: 'ord:brief:sub_1' },
      'paid_document.generate']) {
      const fence = situations.fence(decided(none));
      expect(fence.owner, JSON.stringify(none)).toBe(false);
      expect(fence.spheres, JSON.stringify(none)).toEqual([]);
    }
  });
});
