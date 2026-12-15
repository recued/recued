/** D-410 slice 4a, part 2 — a pack update that lets a recipe the owner already has be an AI automation says, in its
 *  review, what switching over would change (`settings/pack-update-ai-automation.ts`; §1.2, ruling 15). The panel is
 *  `d-346-update-retry-stage.test.ts`'s, on the kitchen fake DOM. */
import { describe, expect, it, vi } from 'vitest';
import type { PackUpdateView, RecipeDefinition } from '@recued/contracts';

import { createPackUpdatePanel } from '../settings/pack-update-panel.js';
import type { PackUpdateCaller } from '../settings/pack-update-caller.js';
import {
  PACK_UPDATE_AI_AUTOMATION_ATTR, packUpdateAiAutomationWords, recipesGainingAiAutomation,
} from '../settings/pack-update-ai-automation.js';
import { FakeEl, allOf, settle } from '../kitchen/__tests__/kitchen-fake-dom.js';

class PanelEl extends FakeEl {
  tabIndex = 0;
  querySelector(): null { return null; }
  focus(): void {}
}
const doc = { createElement: (tag: string) => new PanelEl(tag) } as unknown as Document;

const HASH = 'a'.repeat(64);
const recipe = (recipe_id: string, name: string, declares?: { version: number }): RecipeDefinition => ({
  recipe_id, version: 1, metadata: { name, ...(declares !== undefined ? { ai_automation: declares } : {}) }, variables: {}, steps: [],
}) as unknown as RecipeDefinition;
type Change = NonNullable<PackUpdateView['candidate']>['recipes'][number];
const change = (recipe_id: string, name: string, before: { version: number } | undefined | null, after: { version: number } | undefined): Change => ({
  recipe_id,
  before: before === null ? null : recipe(recipe_id, name, before),
  after: recipe(recipe_id, name, after),
});
const staged = (recipes: Change[]): PackUpdateView => ({
  pack_slug: 'customer-support-reply-desk', managed: false, revision: 1, installed_version: 5, qualification: null, applied: false,
  candidate: { version: 6, name: 'Reply Desk', manifest_hash: HASH, digest: 'd', source: 'bundled', recipes },
});
const notice = (root: FakeEl): FakeEl | undefined => allOf(root).find((el) => el.attrs.has(PACK_UPDATE_AI_AUTOMATION_ATTR));
const mount = async (view: PackUpdateView) => {
  const caller = { get: vi.fn(async () => view) } as unknown as PackUpdateCaller;
  const panel = createPackUpdatePanel({
    document: doc, packSlug: 'customer-support-reply-desk', manifestHash: HASH, source: 'bundled', managed: false, caller,
    changed: () => {},
  });
  await settle();
  return panel.element as unknown as FakeEl;
};

describe('D-410 slice 4a — a pack update that lets a recipe be an AI automation (§1.2; ruling 15)', () => {
  it('names only a recipe the owner has that did not declare support and now does, by its name', () => {
    expect(recipesGainingAiAutomation({ recipes: [
      change('support-desk', 'Support desk', undefined, { version: 1 }),
      change('already', 'Already one', { version: 1 }, { version: 1 }),
      change('brand-new', 'Brand new', null, { version: 1 }),
      change('later', 'A later protocol', undefined, { version: 2 }),
      change('plain', 'Plain', undefined, undefined),
      change('dropped', 'Dropped it', { version: 1 }, undefined),
      { ...change('unnamed', '', undefined, { version: 1 }) },
    ] })).toEqual(['Support desk', 'unnamed']);
  });

  it('says applying it switches no dish over, and what switching over would change', () => {
    const one = packUpdateAiAutomationWords(['Support desk']);
    expect(one.lead).toBe('Support desk can now be an AI automation. Applying this switches none of its dishes over: '
      + 'each keeps today\'s rules, its pre-approvals and grants included, until you switch it over on the Automation '
      + 'page. A dish you add once it is applied starts switched over, and asks you where its AI runs. Switched over:');
    expect(one.changes).toEqual([
      'the emails it works go to the AI model you choose for it;',
      'its AI reads and rates each email that comes in, and works it as a case, in rehearsal first, where every action asks you;',
      'its triggers\' pre-approvals are no longer asked inside it: its grid decides each action.',
    ]);
    expect(packUpdateAiAutomationWords(['Support desk', 'Sales inbox', 'Refunds']).lead)
      .toMatch(/^Support desk, Sales inbox and Refunds can now each be an AI automation\. Applying this switches none of their dishes over:/);
  });

  it('shows the notice in the staged update\'s review, once, before the recipe changes', async () => {
    const root = await mount(staged([
      change('support-desk', 'Support desk', undefined, { version: 1 }),
      change('send-reply', 'Send reply', undefined, undefined),
    ]));
    const found = allOf(root).filter((el) => el.attrs.has(PACK_UPDATE_AI_AUTOMATION_ATTR));
    expect(found).toHaveLength(1);
    expect(found[0]!.textContent).toContain('Support desk can now be an AI automation.');
    expect(found[0]!.textContent).toContain('its grid decides each action.');
    const order = allOf(root).filter((el) => el === found[0] || (el.tag === 'summary' && el.textContent.startsWith('Recipe changes:')));
    expect(order[0]).toBe(found[0]);
  });

  it('shows none for an update that lets no recipe the owner has be one', async () => {
    expect(notice(await mount(staged([change('support-desk', 'Support desk', { version: 1 }, { version: 1 })])))).toBeUndefined();
    expect(notice(await mount(staged([change('support-desk', 'Support desk', null, { version: 1 })])))).toBeUndefined();
  });
});
