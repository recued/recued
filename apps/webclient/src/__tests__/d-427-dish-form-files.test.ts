/** D-427 §3.5 — the form that keeps a recipe's settings needs no file saved for a recipe the owner starts, by hand or from
 *  a file that arrives, and says so. What the form then does is ui-shared's `d-319-switch-on-form.test.ts`. */
import { expect, it, vi } from 'vitest';
import type { ServerRecipeListEntry } from '@recued/contracts';

const captured: Array<{ copy?: string; filesLater?: boolean }> = [];
vi.mock('@recued/ui-shared', async (importOriginal) => ({
  ...await importOriginal<typeof import('@recued/ui-shared')>(),
  wireConfigEditorOverlay: (opts: (typeof captured)[number]) => {
    captured.push(opts);
    return { element: {} as HTMLElement, hasInFlightWork: () => false, destroy: () => undefined };
  },
}));
const { openDishForm } = await import('../recipes/dish-form.js');

const formOf = (recipe: Record<string, unknown>) => {
  openDishForm({
    document: {} as Document, mode: 'save-settings', dishes: [], start: {}, onClose: () => undefined,
    callers: { create: async () => ({ dish: {} as never }) },
    entry: { recipe_id: 'r1', publisher_id: 'local', recipe: { recipe_id: 'r1', metadata: { name: 'Import a sheet' }, ...recipe } } as unknown as ServerRecipeListEntry,
  });
  return captured.pop()!;
};
const file = (label: string, more: Record<string, unknown> = {}) => ({ label, type: 'file_ref', ...more });
const ONE = 'You can leave “Sheet” empty: pick a file for each run, or let one that arrives start it. A schedule needs one saved here.';
const TWO = 'You can leave “Sheet” and “Notes” empty: pick the files for each run. '
  + 'One that arrives fills in only one of them, so save the rest here for it. A schedule needs them all.';

it.each([
  ['a file it needs', { variables: { a: file('Sheet') } }, true, ONE],
  ['two', { variables: { a: file('Sheet'), b: file('Notes') } }, true, TWO],
  ['one it does not need', { variables: { a: file('Sheet', { optional: true }) } }, true, null],
  ['a recipe on its own timer', { variables: { a: file('Sheet') }, auto_run: 3_600 }, false, null],
])('%s', (_case, recipe, filesLater, said) => {
  const form = formOf(recipe);
  expect(form.filesLater).toBe(filesLater);
  expect(form.copy).toBe(`Every run and schedule of this recipe uses these settings. You can still change them for one run.${said === null ? '' : ` ${said}`}`);
});
