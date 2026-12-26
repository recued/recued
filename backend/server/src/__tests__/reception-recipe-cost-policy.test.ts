import { describe, expect, it } from 'vitest';

import type { RecipeDefinition } from '@recued/contracts';

import {
  RECEPTION_RECIPE_MAX_STEPS,
  analyzeReceptionRecipeCost,
  receptionDoorExecutionPolicy,
  receptionDoorPolicyAdmits,
  recipeSwitchRefusal,
} from '../reception-recipe-cost-policy.js';

const recipe = (input: {
  prefetch_steps?: Record<string, unknown>[];
  steps?: Record<string, unknown>[];
  trigger_steps?: Record<string, unknown>[];
}): RecipeDefinition => ({
  prefetch_steps: input.prefetch_steps ?? [],
  steps: input.steps ?? [],
  trigger_steps: input.trigger_steps ?? [],
} as unknown as RecipeDefinition);

const kinds = {
  resolveIngredientKind: (slug: string) => slug.startsWith('ai-') ? 'ai' : 'http',
  resolveOpKinds: () => new Map([
    ['vendor.ai.generate', 'ai'],
  ]),
};

describe('anonymous reception recipe cost profile', () => {
  it('counts every phase and recognizes kernel, pack-op, and ingredient AI', () => {
    const result = analyzeReceptionRecipeCost(recipe({
      prefetch_steps: [{ id: 'prefetch', ingredient: 'ai-extract' }],
      steps: [{ id: 'kernel', op: 'core.ai.summarize' }],
      trigger_steps: [{ id: 'pack', op: 'vendor.ai.generate' }],
    }), kinds);

    expect(result).toEqual({
      ok: true,
      profile: {
        step_count: 3,
        uses_ai: true,
        ai_steps: ['prefetch', 'kernel', 'pack'],
      },
    });
  });

  it('refuses an authored recipe above the per-run step ceiling', () => {
    const steps = Array.from({ length: RECEPTION_RECIPE_MAX_STEPS + 1 }, (_, index) => ({
      id: `s${index}`,
      transform: 'default',
    }));
    expect(analyzeReceptionRecipeCost(recipe({ steps }), kinds)).toMatchObject({
      ok: false,
      refusal: {
        reason: 'cost_step_limit',
        steps: RECEPTION_RECIPE_MAX_STEPS + 1,
        max_steps: RECEPTION_RECIPE_MAX_STEPS,
      },
    });
  });

  it('refuses foreach because one authored dispatch could spend once per resolved item', () => {
    expect(analyzeReceptionRecipeCost(recipe({
      steps: [{ id: 'fanout', ingredient: 'mail-send', foreach: '{{context.items}}' }],
    }), kinds)).toEqual({
      ok: false,
      refusal: { reason: 'cost_dynamic_fanout', step_id: 'fanout' },
    });
  });

  it('fails closed when a dispatch kind cannot be classified for AI cost', () => {
    expect(analyzeReceptionRecipeCost(recipe({
      steps: [{ id: 'mystery', ingredient: 'missing-manifest' }],
    }))).toEqual({
      ok: false,
      refusal: {
        reason: 'cost_unknown_dispatch_kind',
        step_id: 'mystery',
        target: 'missing-manifest',
      },
    });
  });

  it('takes one live pack-op inventory snapshot per analysis', () => {
    let scans = 0;
    const result = analyzeReceptionRecipeCost(recipe({
      steps: [
        { id: 'read', op: 'vendor.crm.read' },
        { id: 'search', op: 'vendor.crm.search' },
      ],
    }), {
      resolveOpKinds: () => {
        scans += 1;
        return new Map([
          ['vendor.crm.read', 'http'],
          ['vendor.crm.search', 'http'],
        ]);
      },
    });

    expect(result).toMatchObject({ ok: true, profile: { step_count: 2 } });
    expect(scans).toBe(1);
  });

  it('persists AI consent separately from scope and enforces it at runtime', () => {
    const analyzed = analyzeReceptionRecipeCost(recipe({
      steps: [{ id: 'ai', op: 'core.ai.generate' }],
    }), kinds);
    if (!analyzed.ok) throw new Error('expected analyzable recipe');

    const policy = receptionDoorExecutionPolicy(analyzed.profile);
    expect(policy).toEqual({ max_steps: RECEPTION_RECIPE_MAX_STEPS, allow_ai: true });
    expect(receptionDoorPolicyAdmits(policy, analyzed.profile)).toBe(true);
    expect(receptionDoorPolicyAdmits({ ...policy, allow_ai: false }, analyzed.profile)).toBe(false);
    expect(receptionDoorPolicyAdmits(undefined, analyzed.profile)).toBe(false);
    expect(receptionDoorPolicyAdmits({ ...policy, max_steps: 0 }, analyzed.profile)).toBe(false);
    expect(receptionDoorPolicyAdmits({
      ...policy,
      max_steps: RECEPTION_RECIPE_MAX_STEPS + 1,
    }, analyzed.profile)).toBe(false);
  });
});

describe('why a recipe\'s switch in a contract stays off, for its owner', () => {
  const step = { transform: 'default' }, named = { recipe_id: 'r', metadata: { name: 'Tidy up' } } as unknown as RecipeDefinition;
  const why = (steps: Record<string, unknown>[]) => {
    const cost = analyzeReceptionRecipeCost(recipe({ steps }), kinds);
    return cost.ok ? null : recipeSwitchRefusal(named, cost.refusal);
  };
  it.each([
    ['too many steps', Array.from({ length: 71 }, (_, n) => ({ ...step, id: `s${n}` })), '"Tidy up" cannot be turned on in a contract: it has 71 steps, and a contract may run 64 at most.'],
    ['a repeated step', [{ ...step, id: 'each', foreach: '{{step.x}}' }], '"Tidy up" cannot be turned on in a contract: it repeats a step for each thing in a list, so using it once could do any amount of work.'],
    ['a pack that is not installed', [{ id: 'read', op: 'recued-core.hubspot.deal.read' }], '"Tidy up" cannot be turned on in a contract yet: it uses recued-core.hubspot.deal.read, from a pack that is not installed here. Install that pack first.'],
  ])('%s', (_what, steps, sentence) => { expect(why(steps)).toBe(sentence); });

  it('a step of a kind this server does not have, and a recipe for the owner\'s records', () => {
    const cost = analyzeReceptionRecipeCost(recipe({ steps: [{ id: 'read', ingredient: 'gone-reader' }] }));
    expect(cost.ok ? null : recipeSwitchRefusal(named, cost.refusal)).toBe('"Tidy up" cannot be turned on in a contract: this server does not know one of its steps (gone-reader).');
    expect(recipeSwitchRefusal({ recipe_id: 'tidy-up' } as RecipeDefinition, 'made_for_the_owner')).toBe('"tidy-up" cannot be turned on in a contract: it works with your records, and it was made for you alone.');
  });
});
