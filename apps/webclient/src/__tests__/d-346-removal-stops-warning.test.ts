/** D-346 B — the reviewed removal of a pack other packs use warns what stops,
 *  by pack and by action, and until when (ruling 2). The server names them
 *  (`PackRemovalPlan.stops`); this is the sentence the review shows before the
 *  confirm. */
import { describe, expect, it } from 'vitest';
import type { PackRemovalPlan } from '@recued/contracts';

import { keptRecipesNote, recipesThatStay, removalStopsWarning } from '../settings/pack-removal-review.js';

const pack = { inventory_key: 'github-repos', pack_slug: 'github-repos', publisher: 'recued-core' };

describe('removalStopsWarning', () => {
  it('says what stops, by pack and by action, in names where the server has them', () => {
    const plan: Pick<PackRemovalPlan, 'pack' | 'stops'> = {
      pack,
      stops: [
        { pack_slug: 'codex-issue-pipeline', name: 'Codex Issue Pipeline', actions: [
          { recipe_id: 'work-github-issues', name: 'Work GitHub issues' },
          { recipe_id: 'close-done-issues' },
        ] },
        { pack_slug: 'lists-only', actions: [] },
        { pack_slug: null, actions: [{ recipe_id: 'my-check', name: 'My own check' }] },
      ],
    };
    expect(removalStopsWarning(plan)).toEqual({
      lead: 'Removing github-repos stops these actions until you install it again. Their packs’ other actions keep working.',
      items: [
        'Codex Issue Pipeline: Work GitHub issues, close-done-issues',
        'lists-only: lists it as a pack it needs, with no action that calls it',
        'Your own recipes: My own check',
      ],
    });
  });

  it('does not promise a way back for a pack that left the marketplace', () => {
    expect(removalStopsWarning({ pack, stops: [{ pack_slug: 'lists-only', actions: [] }] }, true)!.lead)
      .toBe('Removing github-repos stops these actions. The pack is no longer on the marketplace, so you can’t install it again. Their packs’ other actions keep working.');
  });

  it('says nothing when nothing stops, or from a server before D-346, which blocks instead', () => {
    expect(removalStopsWarning({ pack, stops: [] })).toBeNull();
    expect(removalStopsWarning({ pack })).toBeNull();
  });
});

/** D-182, amended 2026-12-23 — a recipe something else has too stays. */
describe('recipesThatStay', () => {
  it('names each one and why it stays, by id where the server knows no name', () => {
    expect(recipesThatStay({ recipes_that_stay: [
      { recipe_id: 'watch-replies', name: 'Watch for replies', pack_slug: 'follow-up', pack_name: 'Outbound Follow-Up Loop' },
      { recipe_id: 'send-reply', pack_slug: 'reply-desk' },
      { recipe_id: 'log-call', name: 'Log a call' },
    ] })).toEqual(['Watch for replies · also in Outbound Follow-Up Loop', 'send-reply · also in reply-desk', 'Log a call · you also have it on its own']);
    expect(recipesThatStay({})).toEqual([]);
  });
});

/** D-247 D14 — a recipe that comes with Recued stays when its pack is removed, and so does the owner's own switch for it. */
describe('keptRecipesNote', () => {
  it.each([
    [['a', 'b', 'c'], ['b'], 'These come with Recued, so they stay on your server: 1 on and 2 off for your own AI.'],
    [['a', 'b', 'c'], ['a', 'b', 'c'], 'These come with Recued, so they stay on your server: all on for your own AI.'],
    [['a', 'b', 'c'], [], 'These come with Recued, so they stay on your server: all off for your own AI.'],
    [['a'], ['a'], 'This comes with Recued, so it stays on your server: on for your own AI.'],
    [['a'], [], 'This comes with Recued, so it stays on your server: off for your own AI.'],
  ])('says how many of the ones that stay the owner\'s own AI has: %j, on %j', (bundled_recipes_kept, bundled_recipes_on, says) => {
    expect(keptRecipesNote({ bundled_recipes_kept, bundled_recipes_on }))
      .toBe(`${says} You can change that on the Contracts page, under Self (you) → Recipes.`);
  });

  it('says nothing where none stay, or from a server that does not say, where a removal turns them all on', () => {
    expect(keptRecipesNote({ bundled_recipes_kept: [], bundled_recipes_on: [] })).toBeNull();
    expect(keptRecipesNote({ bundled_recipes_kept: ['a'] })).toBeNull();
  });
});
