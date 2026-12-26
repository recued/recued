/** ⛔ THE FAILURE FENCED AGAINST is not "chat is unbudgeted". It is chat being
 *  budgeted WRONGLY — a ceiling learned from one endpoint applied to a turn
 *  another endpoint serves, or a budget below a size already known to fit.
 *  Either trims context silently, in the direction that loses it. So the tests
 *  that matter are the ones about NOT producing a budget. */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  noteContextAccepted,
  noteContextRefused,
  noteTokenRatio,
  resetEndpointCapabilities,
  type LLMConfig,
} from '@recued/llm';
import {
  fitCatalogModeToBudget,
  resolveChatBriefTokenBudget,
  resolveChatInputTokenBudget,
} from '../chat-context-budget.js';

const byokSlot = (base_url: string) => ({
  provider: 'openai-compatible' as const,
  model: 'm',
  api_key: 'k',
  base_url,
});

const config = (): LLMConfig => ({
  slot_1: byokSlot('http://slot1.test'),
  slot_2: byokSlot('http://slot2.test'),
  free_pool: [{
    id: 'pool-a',
    type: 'api',
    provider: 'openai-compatible',
    model: 'free-m',
    api_key: 'fk',
    base_url: 'http://pool.test',
  }],
} as unknown as LLMConfig);

/** Learn a ceiling the way a real overflow does — through the same note the
 *  executor's seam calls, against a slot built the way routing builds it. */
const learnCeiling = (base_url: string, tokens: number) =>
  noteContextRefused(byokSlot(base_url), tokens);

describe('resolveChatInputTokenBudget', () => {
  beforeEach(() => { resetEndpointCapabilities(); });

  it('⛔ NOTHING LEARNED ⇒ NO BUDGET ⇒ today’s behaviour, byte-identical', () => {
    expect(resolveChatInputTokenBudget(config(), { layer: 'byok' })).toBeUndefined();
    expect(resolveChatInputTokenBudget(undefined, { layer: 'byok' })).toBeUndefined();
  });

  it('⛔ A FLOOR ALONE IS NOT A CEILING — what fit says nothing about what does not', () => {
    noteContextAccepted(byokSlot('http://slot1.test'), 113_616);
    noteContextAccepted(byokSlot('http://slot2.test'), 113_616);
    expect(resolveChatInputTokenBudget(config(), { layer: 'byok' })).toBeUndefined();
  });

  it('a learned ceiling produces a budget under it, with output reserved', () => {
    learnCeiling('http://slot1.test', 128_000);
    learnCeiling('http://slot2.test', 128_000);
    const got = resolveChatInputTokenBudget(config(), { layer: 'byok', hint: 'quality' });
    expect(got).toBeDefined();
    expect(got!).toBeLessThan(128_000);
    // 8000 for quality + the shared safety margin.
    expect(got!).toBeLessThanOrEqual(128_000 - 8_000);
  });

  it('⛔⛔ takes the MINIMUM across candidates, because routing draws at random', () => {
    learnCeiling('http://slot1.test', 128_000);
    learnCeiling('http://slot2.test', 32_000);
    const got = resolveChatInputTokenBudget(config(), { layer: 'byok', hint: 'quality' });
    expect(got!).toBeLessThan(32_000);
  });

  // 2026-11-20 (the owner: "on the slot that knows the limit (from the api or hit the limit before) we use that").
  it('a window the owner typed is known: it budgets with nothing learned, and the smaller of typed and learned wins', () => {
    const typed = (window1: number | undefined, window2: number | undefined): LLMConfig => ({ ...config(),
      slot_1: { ...byokSlot('http://slot1.test'), ...(window1 !== undefined ? { context_window_tokens: window1 } : {}) },
      slot_2: { ...byokSlot('http://slot2.test'), ...(window2 !== undefined ? { context_window_tokens: window2 } : {}) } } as unknown as LLMConfig);
    const at128 = resolveChatInputTokenBudget(typed(128_000, 128_000), { layer: 'byok', hint: 'quality' });
    expect(at128).toBeDefined();
    expect(at128!).toBeLessThanOrEqual(128_000 - 8_000);
    expect(resolveChatInputTokenBudget(typed(128_000, 64_000), { layer: 'byok', hint: 'quality' })!).toBeLessThan(64_000);
    learnCeiling('http://slot1.test', 90_000);
    const learnedUnder = resolveChatInputTokenBudget(typed(128_000, undefined), { layer: 'byok', hint: 'quality' })!;
    expect(learnedUnder).toBeLessThan(90_000);
    expect(learnedUnder).toBeGreaterThan(64_000);
  });

  // 2026-11-20 (the owner: "go ahead", the estimate) — the window is in the provider's tokens and the trims measure in
  // the estimator's, which counted browser task P at about twice the provider.
  it('scales the budget into the estimator\'s units by the ratio every candidate has shown, and not before', () => {
    const typed = { ...config(), slot_1: { ...byokSlot('http://slot1.test'), context_window_tokens: 128_000 },
      slot_2: { ...byokSlot('http://slot2.test'), context_window_tokens: 128_000 } } as unknown as LLMConfig;
    const plain = resolveChatInputTokenBudget(typed, { layer: 'byok', hint: 'quality' })!;
    for (const _ of [1, 2, 3]) noteTokenRatio(byokSlot('http://slot1.test'), 184, 100);
    expect(resolveChatInputTokenBudget(typed, { layer: 'byok', hint: 'quality' })).toBe(plain);
    for (const _ of [1, 2, 3]) noteTokenRatio(byokSlot('http://slot2.test'), 190, 100);
    expect(resolveChatInputTokenBudget(typed, { layer: 'byok', hint: 'quality' })).toBe(Math.floor(plain * 1.84));
  });

  it('⚠ ONE unlearned candidate does not veto the bound, but IS the residual risk', () => {
    // slot_2 is unknown; the budget still comes from slot_1. Documented as a
    // bound rather than a guarantee — if slot_2 wins the draw and is smaller,
    // it overflows and teaches its own ceiling.
    learnCeiling('http://slot1.test', 128_000);
    expect(resolveChatInputTokenBudget(config(), { layer: 'byok' })).toBeDefined();
  });

  it('⛔ NEVER trims below an input a candidate has already ACCEPTED', () => {
    learnCeiling('http://slot1.test', 100_000);
    learnCeiling('http://slot2.test', 100_000);
    noteContextAccepted(byokSlot('http://slot1.test'), 99_000);
    // 100,000 - 8,000 output - safety < 99,000, so the proven floor wins.
    expect(resolveChatInputTokenBudget(config(), { layer: 'byok', hint: 'quality' }))
      .toBe(99_000);
  });

  // 2026-12-21 (the owner: "do step 1") — the window is stated in the provider's tokens, both candidates have shown a
  //   lowest ratio of 1.6, and the main packets they took ran at about 2.1.
  describe('a floor that left the reply its room, and a fold held to the window', () => {
    const route = { layer: 'byok' as const, hint: 'quality' as const };
    const typed = (): LLMConfig => ({ ...config(),
      slot_1: { ...byokSlot('http://slot1.test'), context_window_tokens: 64_000 },
      slot_2: { ...byokSlot('http://slot2.test'), context_window_tokens: 64_000 } } as unknown as LLMConfig);
    const learnRatio = (): void => {
      for (const base of ['http://slot1.test', 'http://slot2.test']) {
        for (const _ of [1, 2, 3]) noteTokenRatio(byokSlot(base), 160, 100);
      }
    };

    it('⛔ an input the provider took PAST the room is no floor; one within it is', () => {
      const room = resolveChatInputTokenBudget(typed(), route)!;   // nothing learned yet: the room, in its tokens
      learnRatio();
      const counted = Math.floor(room * 1.6);
      expect(resolveChatInputTokenBudget(typed(), route)).toBe(counted);
      // Before 2026-12-21 this one set the floor, and every later budget filled the reply's room with it.
      noteContextAccepted(byokSlot('http://slot1.test'), counted + 40_000, room + 10_000);
      expect(resolveChatInputTokenBudget(typed(), route)).toBe(counted);
      noteContextAccepted(byokSlot('http://slot1.test'), counted + 20_000, room - 1_000);
      // 2026-12-21 (the owner: "Ratio fix, then A/B") — and the 1,000 of the room it left, one estimated token a
      //   provider token.
      expect(resolveChatInputTokenBudget(typed(), route)).toBe(counted + 21_000);
    });

    it('⛔ a fold\'s budget is the window at the lowest ratio, WITHOUT the floor a main packet proved', () => {
      const room = resolveChatInputTokenBudget(typed(), route)!;
      learnRatio();
      const counted = Math.floor(room * 1.6);
      noteContextAccepted(byokSlot('http://slot1.test'), counted + 20_000, room - 1_000);
      expect(resolveChatInputTokenBudget(typed(), route)).toBe(counted + 21_000);
      expect(resolveChatBriefTokenBudget(typed(), route)).toBe(counted);
    });

    // 2026-12-21 (the owner: "Ratio fix, then A/B") — browser task P at 64,000, run S-r8 of the 12-21 study: the first
    //   main packet, 103,698 estimated tokens, counted at 47,162; the fold calls' ratio then held every later main call
    //   to it, and the page just read went out as a preview in calls 2 to 12.
    it('⛔ a main call may fill the room a counted input left; a fold\'s call may not', () => {
      const room = resolveChatInputTokenBudget(typed(), route)!;
      expect(room).toBeGreaterThan(47_162);
      learnRatio();
      noteContextAccepted(byokSlot('http://slot1.test'), 103_698, 47_162);
      expect(resolveChatInputTokenBudget(typed(), route)).toBe(103_698 + (room - 47_162));
      expect(resolveChatBriefTokenBudget(typed(), route)).toBe(Math.floor(room * 1.6));
    });

    it('⛔ a refusal inside the room it credited takes it back, so the turn\'s one more try has a smaller budget', () => {
      const room = resolveChatInputTokenBudget(typed(), route)!;
      learnRatio();
      noteContextAccepted(byokSlot('http://slot1.test'), 103_698, 47_162);
      const credited = resolveChatInputTokenBudget(typed(), route)!;
      expect(credited).toBe(103_698 + (room - 47_162));
      // A window that enforces 64,000 refuses a packet fitted to it: the limit it states is in its tokens and sits under
      //   the floor, so no window is learned, and the credited room goes.
      noteContextRefused(byokSlot('http://slot1.test'), credited - 500,
        new Error("This model's maximum context length is 64000 tokens. However, you requested 64300 tokens."));
      expect(resolveChatInputTokenBudget(typed(), route)).toBe(103_698);
      expect(resolveChatInputTokenBudget(typed(), route)!).toBeLessThan(credited);
    });

    it('a fold\'s budget is undefined exactly when the input budget is', () => {
      expect(resolveChatBriefTokenBudget(config(), route)).toBeUndefined();
      expect(resolveChatBriefTokenBudget(undefined, route)).toBeUndefined();
      expect(resolveChatBriefTokenBudget(typed(), route)).toBe(resolveChatInputTokenBudget(typed(), route));
    });
  });

  describe('the candidate set matches what routing can actually reach', () => {
    it('⛔ a byok turn is NOT bounded by a free-pool endpoint’s ceiling', () => {
      // The pool cannot serve a `byok` turn, so its window must not shrink this
      // prompt. Getting this wrong is invisible: the turn just silently carries
      // less.
      //
      // ⚠ 40,000 IS LOAD-BEARING AND WAS ORIGINALLY 4,096, WHICH MADE THIS
      // TEST VACUOUS. At 4,096 the budget arithmetic underflows the 8,000
      // output reserve and returns undefined ANYWAY, so the assertion passed
      // whether or not the layer was respected — mutating `forceLayer` to
      // 'any' left all 11 tests green. The fixture has to be a window that
      // WOULD produce a budget if it were wrongly admitted.
      noteContextRefused({
        provider: 'openai-compatible', model: 'free-m', api_key: 'fk',
        base_url: 'http://pool.test',
      }, 40_000);
      expect(resolveChatInputTokenBudget(config(), { layer: 'byok' })).toBeUndefined();
    });

    it('a free_pool turn IS bounded by the pool endpoint, and not by the slots', () => {
      noteContextRefused({
        provider: 'openai-compatible', model: 'free-m', api_key: 'fk',
        base_url: 'http://pool.test',
      }, 16_000);
      learnCeiling('http://slot1.test', 128_000);
      const got = resolveChatInputTokenBudget(config(), { layer: 'free_pool', hint: 'fast' });
      expect(got!).toBeLessThan(16_000);
    });

    it('⛔ a PINNED slot is bounded by that slot alone', () => {
      learnCeiling('http://slot1.test', 128_000);
      learnCeiling('http://slot2.test', 16_000);
      const pinned = resolveChatInputTokenBudget(
        config(), { layer: 'byok', hint: 'quality', source_id: 'slot_1' });
      // Without the pin the 16,000 ceiling would dominate; with it, slot_1's
      // 128,000 is the only candidate.
      expect(pinned!).toBeGreaterThan(100_000);
    });

    it('⚠ a pin under free_pool is DROPPED, exactly as the executor drops it', () => {
      noteContextRefused({
        provider: 'openai-compatible', model: 'free-m', api_key: 'fk',
        base_url: 'http://pool.test',
      }, 16_000);
      learnCeiling('http://slot1.test', 128_000);
      const got = resolveChatInputTokenBudget(
        config(), { layer: 'free_pool', hint: 'fast', source_id: 'slot_1' });
      expect(got!).toBeLessThan(16_000);
    });
  });

  it('a ceiling with no room left yields no budget rather than a nonsense one', () => {
    learnCeiling('http://slot1.test', 2_000);
    learnCeiling('http://slot2.test', 2_000);
    expect(resolveChatInputTokenBudget(config(), { layer: 'byok', hint: 'quality' }))
      .toBeUndefined();
  });
});

/** ⛔⛔ RUNG 0. Every other rung runs BELOW the catalog — `composePrompt()`
 *  passes `available_tools` through unchanged on all six recompositions,
 *  because it is the D-164 cacheable prefix — so when the catalog alone
 *  exceeds the budget the ladder evicts the whole conversation, drops every
 *  tool result, and still cannot fit. Measured at 6 tail rows down to 1 with
 *  the prompt still over budget. This is the only lever that reaches it. */
describe('fitCatalogModeToBudget', () => {
  // A realistic shape: each step down is materially cheaper.
  const COST: Record<string, number> = {
    full: 9_688, index: 2_400, 'lean-core': 400,
  };
  const measure = (calls: string[] = []) => (mode: string) => {
    calls.push(mode);
    return COST[mode]!;
  };

  it('⛔ NO BUDGET ⇒ no measurement at all ⇒ today’s behaviour', () => {
    const calls: string[] = [];
    expect(fitCatalogModeToBudget({
      mode: 'full', inputTokenBudget: undefined, measureCatalogTokens: measure(calls),
    })).toBe('full');
    // The measurement builds a catalog. On the overwhelmingly common path —
    // an endpoint that has never refused anything — it must not run.
    expect(calls).toEqual([]);
  });

  it('keeps the requested mode when its catalog fits', () => {
    expect(fitCatalogModeToBudget({
      mode: 'full', inputTokenBudget: 24_512, measureCatalogTokens: measure(),
    })).toBe('full');
  });

  it('steps down only as far as it must', () => {
    // 9,688 does not fit under 5,000; 2,400 does. `lean-core` is not reached.
    const calls: string[] = [];
    expect(fitCatalogModeToBudget({
      mode: 'full', inputTokenBudget: 5_000, measureCatalogTokens: measure(calls),
    })).toBe('index');
    expect(calls).toEqual(['full', 'index']);
  });

  it('⛔ never steps UP past the owner’s choice', () => {
    // An owner on `index` with a huge budget stays on `index`. Widening a
    // deliberately-thinned catalog is not this function's business.
    expect(fitCatalogModeToBudget({
      mode: 'index', inputTokenBudget: 1_000_000, measureCatalogTokens: measure(),
    })).toBe('index');
  });

  it('lands on the leanest mode when nothing fits, rather than giving up', () => {
    // The turn is tight either way; handing the lower rungs the smallest
    // catalog gives them the most room. What to do if even this is over is
    // `chat-turn-executor.ts`'s decision, not this one's.
    expect(fitCatalogModeToBudget({
      mode: 'full', inputTokenBudget: 100, measureCatalogTokens: measure(),
    })).toBe('lean-core');
  });
});
