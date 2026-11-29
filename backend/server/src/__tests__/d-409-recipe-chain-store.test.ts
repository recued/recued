/** D-409 slice 3 — a recipe's runs in the chain stores: each held run its own request, its calls kept per address,
 *  its rule spent only when every address is on it, its old requests let go, and an automation's "Turn off" ending
 *  its rule and starting its count again. */

import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import {
  CHAIN_RECIPIENT_PIN, chainCallSignatureHash, chainRecipeKeyHash, type ChainCallSignature, type ChainRecipeKey,
} from '@recued/contracts';

import { createTriggerPreapprovalStore } from '../storage/trigger-preapproval-store.js';
import { CHAIN_RECIPE_REQUEST_KEEP_MS, createChainEvidenceStore } from '../storage/chain-evidence-store.js';
import { createChainRuleStore } from '../storage/chain-rule-store.js';
import { endAutomationChainRule } from '../stop-allowing.js';
import { createTriggerPreapprovalRpcHandlers } from '../trigger-preapproval-rpc.js';

const DAY = 86_400_000;
const START = Date.UTC(2026, 10, 1, 9);
const SCHEDULED: ChainRecipeKey = { recipe_id: 'file-bill', started: 'schedule' };
const OP = 'step:file-bill@h1|mail-send||';
const atom = (address: string): ChainCallSignature => ({ op: OP, pins: { [CHAIN_RECIPIENT_PIN]: [address], sender_mail_instance: ['work'] } });
const whole = (addresses: readonly string[]): ChainCallSignature => ({ op: OP, pins: { to: [...addresses] } });

const stores = () => {
  const db = new Database(':memory:');
  const evidence = createChainEvidenceStore(db);
  const rules = createChainRuleStore(db, evidence);
  let run = 0;
  /** One held run of the recipe, its send to `addresses` answered and ended, then learned from. */
  const held = async (at: number, addresses: readonly string[], answer: 'approved' | 'refused' = 'approved', recipe = SCHEDULED) => {
    run += 1;
    const run_id = `run-${String(run)}`;
    await evidence.openRunRequest({ run_id, recipe, name: 'File the bill', at });
    await evidence.recordAnswer({ checkpoint_id: `cp-${String(run)}`, run_id, signature: whole(addresses),
      atoms: addresses.map(atom), answer, at });
    if (answer === 'approved') evidence.runSettled(run_id, 'ran', at);
    rules.learnForRun(run_id, at);
    return run_id;
  };
  return { db, evidence, rules, held };
};

describe('D-409 slice 3 — a recipe\'s runs in the chain stores', () => {
  it('three runs to Ann and Ben make a suggestion of each; its rule lets Ben alone through, not Ben with Carol', async () => {
    const s = stores();
    for (const day of [0, 1, 2]) await s.held(START + day * DAY, ['ann@example.com', 'ben@example.com']);
    const now = START + 3 * DAY;
    const [suggestion] = await s.rules.listSuggestions(now);
    expect(suggestion).toMatchObject({ recipe: SCHEDULED, words: 'File the bill', key_hash: chainRecipeKeyHash(SCHEDULED) });
    expect(suggestion!.members.map((view) => view.signature_hash).sort())
      .toEqual([atom('ann@example.com'), atom('ben@example.com')].map(chainCallSignatureHash).sort());
    const { rule } = await s.rules.accept(suggestion!.key_hash, {}, now);
    expect(rule.recipe).toEqual(SCHEDULED);
    expect((await s.rules.listRules(now))[0]?.recipe).toEqual(SCHEDULED);

    const key = chainRecipeKeyHash(SCHEDULED);
    const hashes = (addresses: readonly string[]) => addresses.map((address) => chainCallSignatureHash(atom(address)));
    expect(s.rules.useAll(key, hashes(['ben@example.com', 'carol@example.com']), now)).toBeUndefined();
    expect(s.rules.useAll(key, [], now)).toBeUndefined();
    expect(s.rules.useAll(key, hashes(['ben@example.com']), now)).toMatchObject({ rule_id: rule.rule_id, uses_remaining: 99 });
    expect(s.rules.useAll(key, hashes(['ann@example.com', 'ben@example.com']), now)).toMatchObject({ uses_remaining: 98 });
    // Not the whole send's signature: a call learned per address is on the rule by its atoms.
    expect(s.rules.use(key, chainCallSignatureHash(whole(['ann@example.com'])), now)).toBeUndefined();
  });

  it('a run that holds again keeps its request: one run is one occasion', async () => {
    const s = stores();
    await s.evidence.openRunRequest({ run_id: 'r1', recipe: SCHEDULED, name: 'File the bill', at: START });
    await s.evidence.openRunRequest({ run_id: 'r1', recipe: SCHEDULED, name: 'File the bill', at: START + 60_000 });
    for (const cp of ['cp-a', 'cp-b']) {
      await s.evidence.recordAnswer({ checkpoint_id: cp, run_id: 'r1', signature: whole(['ann@example.com']),
        atoms: [atom('ann@example.com')], answer: 'approved', at: START });
    }
    s.evidence.runSettled('r1', 'ran', START);
    s.rules.learnForRun('r1', START);
    const count = s.db.prepare('SELECT COUNT(*) AS n FROM chain_requests').get() as { n: number };
    expect(count.n).toBe(1);
    expect(s.evidence.recipeKeyOfRun('r1')).toEqual(SCHEDULED);
    expect(s.evidence.recipeKeyOfRun('never-held')).toBeUndefined();
  });

  it('a recipe\'s requests older than 60 days go as a new one opens; younger ones stay', async () => {
    const s = stores();
    await s.held(START, ['ann@example.com']);
    await s.held(START + 10 * DAY, ['ann@example.com']);
    const other = await s.held(START, ['ann@example.com'], 'approved', { recipe_id: 'other', started: 'schedule' });
    await s.held(START + CHAIN_RECIPE_REQUEST_KEEP_MS + DAY, ['ann@example.com']);
    const left = (s.db.prepare('SELECT request_id FROM chain_requests ORDER BY at').all() as Array<{ request_id: string }>)
      .map((row) => row.request_id);
    expect(left).toEqual([`run:${other}`, 'run:run-2', 'run:run-4']);
    const atoms = s.db.prepare('SELECT COUNT(*) AS n FROM chain_call_atoms').get() as { n: number };
    expect(atoms.n).toBe(3);
  });
});

describe('D-409 slice 3 — an automation\'s "Turn off Always allow" ends its learned rule too', () => {
  const ruled = async () => {
    const s = stores();
    for (const day of [0, 1, 2]) await s.held(START + day * DAY, ['ann@example.com']);
    const [suggestion] = await s.rules.listSuggestions(START + 3 * DAY);
    const { rule } = await s.rules.accept(suggestion!.key_hash, {}, START + 3 * DAY);
    return { s, rule };
  };

  it('the schedule\'s rule ends, and three runs after are needed before it is offered again', async () => {
    const { s } = await ruled();
    const off = START + 4 * DAY;
    expect(endAutomationChainRule({ chainRules: s.rules, now: () => off }, { trigger: { kind: 'schedule', schedule_id: 's1' }, recipe_id: 'file-bill' }))
      .toBe(1);
    expect(await s.rules.listRules(off)).toEqual([]);
    // Two more runs: not yet. (Without the reset, the three before would already offer it again.)
    for (const day of [5, 6]) await s.held(START + day * DAY, ['ann@example.com']);
    expect(await s.rules.listSuggestions(START + 6 * DAY)).toEqual([]);
    await s.held(START + 7 * DAY, ['ann@example.com']);
    expect(await s.rules.listSuggestions(START + 7 * DAY)).toHaveLength(1);
  });

  it('only that automation\'s: an auto-run\'s turn-off leaves the schedule\'s rule, and a form, a webhook or a prompt has none', async () => {
    const { s, rule } = await ruled();
    const now = () => START + 4 * DAY;
    for (const trigger of [
      { kind: 'auto_run', dish_id: 'd1' }, { kind: 'event_trigger', trigger_id: 't1' }, { kind: 'reception', endpoint_id: '-ep_1' },
      { kind: 'webhook', ingress_id: 'whi_1' }, { kind: 'prompt_schedule', schedule_id: 'ps_1' },
    ] as const) {
      expect(endAutomationChainRule({ chainRules: s.rules, now }, { trigger, recipe_id: 'file-bill' })).toBe(0);
    }
    expect(endAutomationChainRule({ chainRules: s.rules, now }, { trigger: { kind: 'schedule', schedule_id: 's1' }, recipe_id: 'another' }))
      .toBe(0);
    expect(endAutomationChainRule({ now }, { trigger: { kind: 'schedule', schedule_id: 's1' }, recipe_id: 'file-bill' })).toBe(0);
    expect((await s.rules.listRules(now())).map((row) => row.rule_id)).toEqual([rule.rule_id]);
  });

  it('the owner\'s rpc does it, and the audit says so', async () => {
    const { s } = await ruled();
    const at = START + 4 * DAY;
    const store = createTriggerPreapprovalStore(new Database(':memory:'));
    const row = store.grant({
      trigger: { kind: 'schedule', schedule_id: 's1' }, recipe_id: 'file-bill', recipe_sha256: 'a'.repeat(64),
      writes: ['send-bill'], max_per_run: 1, now: at - 10,
    });
    const details: string[] = [];
    const handlers = createTriggerPreapprovalRpcHandlers({
      store, chainRules: s.rules, manifestOf: () => undefined, now: () => at,
      auditLog: { logActivity: async (entry: { action: string; detail: string }) => { if (entry.action === 'trigger_preapproval_revoked') details.push(entry.detail); } } as never,
    });
    await handlers['collection.contract.revokeTriggerPreapproval']({ id: row.id });
    expect(await s.rules.listRules(at)).toEqual([]);
    expect(JSON.parse(details[0]!)).toMatchObject({ ended: { session_grants: 0, delegations: 0, chain_rules: 1 } });
  });
});

describe('D-409 ruling 16 — the ask takes one call of a suggestion', () => {
  const learned = async () => {
    const s = stores();
    for (const day of [0, 1, 2]) await s.held(START + day * DAY, ['ann@example.com', 'ben@example.com']);
    return s;
  };
  const key = chainRecipeKeyHash(SCHEDULED);
  const hashOf = (address: string) => chainCallSignatureHash(atom(address));

  it('covers a call every atom of which is on the open suggestion, and no rule holds yet', async () => {
    const s = await learned();
    const now = START + 3 * DAY;
    expect(s.rules.askOfferCovers(key, [hashOf('ann@example.com')], now)).toBe(true);
    expect(s.rules.askOfferCovers(key, [hashOf('ann@example.com'), hashOf('carol@example.com')], now)).toBe(false);
    expect(s.rules.askOfferCovers(key, [], now)).toBe(false);
    await s.rules.accept(key, { only: [hashOf('ann@example.com')], ttl_ms: 30 * DAY, max_uses: 100 }, now);
    // Ann's is ruled now; Ben's is still offered.
    expect(s.rules.askOfferCovers(key, [hashOf('ann@example.com')], now)).toBe(false);
    expect(s.rules.askOfferCovers(key, [hashOf('ben@example.com')], now)).toBe(true);
    // ⛔ Before three, never.
    const early = stores();
    for (const day of [0, 1]) await early.held(START + day * DAY, ['ann@example.com']);
    expect(early.rules.askOfferCovers(key, [hashOf('ann@example.com')], START + 2 * DAY)).toBe(false);
  });

  it('⛔ takes only that call beside the live rule\'s; refuses a call the suggestion does not hold', async () => {
    const s = await learned();
    const now = START + 3 * DAY;
    await expect(s.rules.accept(key, { only: [hashOf('carol@example.com')] }, now)).rejects.toThrow(/does not hold that call/u);
    const { rule } = await s.rules.accept(key, { only: [hashOf('ann@example.com')], ttl_ms: 30 * DAY, max_uses: 100 }, now);
    expect(rule.members.map((view) => view.signature_hash)).toEqual([hashOf('ann@example.com')]);
    const { rule: wider } = await s.rules.accept(key, { only: [hashOf('ben@example.com')], ttl_ms: 30 * DAY, max_uses: 100 }, now);
    expect(wider.members.map((view) => view.signature_hash).sort()).toEqual([hashOf('ann@example.com'), hashOf('ben@example.com')].sort());
    expect(await s.rules.listSuggestions(now)).toEqual([]);
  });
});
