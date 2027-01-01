/** D-437 §4.9 — a recipe that imports, on the Recipes page: Import instead of Run, no way to schedule it, and a run that
 *  begins an import shows no result of its own. The section with the import: `d-437-recipe-imports.test.ts`; that the page
 *  holds it: `e2e/recipe-import.spec.ts`. */
import { describe, expect, it, vi } from 'vitest';
import type { ImportView } from '@recued/contracts';

import type { RecipeExecuteCaller } from '../recipes/bootstrap-recipes-route.js';
import { executeResponse, mountRoute, recipeDefinition, recipeEntry, type FakeEl } from './helpers/recipes-route-rig.js';

const output = { render: [], import: { rows: '{{step.customers}}', next: '{{step.page.next_position}}' } };
const variables = { town: 'Bath' };
const COPY = recipeEntry('copy-customers', { recipe: recipeDefinition('copy-customers', { output, variables, metadata: { ...recipeDefinition().metadata, name: 'Copy customers' } }) });
const BRIEF = recipeEntry('daily-brief', { recipe: recipeDefinition('daily-brief', { variables }) });
const schedules = { schedulesListCaller: vi.fn(async () => ({ schedules: [] })), schedulesCreateCaller: vi.fn() } as never as object;
const page = async (execute?: RecipeExecuteCaller) => {
  const rig = mountRoute({ recipesListCaller: async () => ({ recipes: [COPY, BRIEF] }), ...schedules, ...(execute ? { recipeExecuteCaller: execute } : {}) });
  await rig.route.whenLoaded();
  const html = (): string => rig.root.children[0]!.innerHTML;
  const press = (action: string, recipe_id: string): void => {
    const button = { getAttribute: (name: string) => ({ 'data-recued-recipes-action': action, 'data-recipe-id': recipe_id })[name] ?? null, setAttribute: () => undefined, contains: () => false, textContent: '' };
    const target = { closest: (selector: string) => (selector.includes('data-recued-recipes-action') ? button : null) };
    for (const fn of (rig.root.children[0] as FakeEl).listeners.get('click') ?? []) fn({ target, preventDefault: () => undefined } as unknown as Event);
  };
  return { ...rig, html, press, words: (): string[] => [...html().matchAll(/<button[^>]*>([\s\S]*?)<\/button>/gu)].map(([, inner]) => inner!.replace(/<svg[\s\S]*?<\/svg>|<[^>]+>/gu, '').trim()) };
};

describe('a recipe that imports', () => {
  it('shows why the list could not be read, like any other run', async () => {
    const at = await page(async () => executeResponse({ recipe_id: 'copy-customers', success: false, errors: [{ code: 'OAUTH_EXPIRED', message: 'Sign in again.' }] as never }));
    at.route.openRecipe('copy-customers');
    at.press('run-defaults', 'copy-customers');
    await vi.waitFor(() => { expect(at.route.resultPanel()).not.toBeNull(); });
    expect(at.html()).toContain('recipes-result-panel');
    at.route.dispose();
  });

  it('says Import, in the list and on its page, and offers no schedule', async () => {
    const at = await page();
    expect(at.html()).toContain('aria-label="Import Copy customers"');
    at.route.openRecipe('copy-customers');
    expect(at.words()).toEqual(expect.arrayContaining(['Import', 'Import with other settings']));
    expect(at.words().filter((word) => /schedule|^run/iu.test(word))).toEqual([]);
    expect(at.html()).toContain('an import begins when you press Import');
    expect(at.html()).not.toContain('No current-session result yet');
    // Any other recipe as before.
    at.route.closeDetail();
    at.route.openRecipe('daily-brief');
    expect(at.words()).toEqual(expect.arrayContaining(['Run', 'Run with overrides', 'Schedule']));
    at.route.dispose();
  });

  it('shows no result of a run that begins an import, and opens its page when it was started from the list', async () => {
    const begun = { import_id: 'i1', recipe_id: 'copy-customers' } as ImportView;
    const execute = vi.fn<RecipeExecuteCaller>(async () => executeResponse({ recipe_id: 'copy-customers', import: begun, output: { render: [{ type: 'text', data: 'The import has begun' }], sidebar: [] } }));
    const at = await page(execute);
    at.route.openRunModal('copy-customers');
    await at.route.confirmRun();
    expect(execute).toHaveBeenCalledTimes(1);
    expect(at.route.selectedRecipe()).toBe('copy-customers');
    expect(at.route.resultPanel()).toBeNull();
    at.press('run-defaults', 'copy-customers');
    await vi.waitFor(() => { expect(execute).toHaveBeenCalledTimes(2); });
    await vi.waitFor(() => { expect(at.words()).toContain('Import'); });
    expect(at.route.resultPanel()).toBeNull();
    expect(at.html()).not.toContain('The import has begun');
    at.route.dispose();
  });
});
