/** A setting that names one of the owner's mailboxes, projects, files or records is chosen from a list in every run window.
 *  The one opened from a form's answer asked for an id in a text box (2026-12-25): each place that opens a window had to pass
 *  the lists on, and that one passed none. The app now sets them once (`setRunModalLists`). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ServerRecipeListEntry } from '@recued/contracts';
import type { RunModal } from '@recued/ui-shared';

const opened: RunModal.WireRunModalOptions[] = [];
vi.mock('@recued/ui-shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@recued/ui-shared')>();
  return { ...actual, RunModal: { ...actual.RunModal, wireRunModal: (opts: RunModal.WireRunModalOptions) => { opened.push(opts); return {} as RunModal.RunModalHandle; } } };
});
const { setRunModalLists, wireRunModal } = await import('../shell/run-modal.js');

const recipe = { recipe_id: 'answer-a-form', publisher_id: 'local', recipe: { recipe_id: 'answer-a-form' } } as unknown as ServerRecipeListEntry;
const lists = { mailboxes: { list: async () => [] }, projects: { list: async () => ({ projects: [], total: 0 }) }, fileRefSearch: async () => [], recordRefSearch: async () => [] };
const open = (opts: Partial<RunModal.WireRunModalOptions> = {}): RunModal.WireRunModalOptions => { opened.length = 0; wireRunModal({ recipe, ...opts }); return opened[0]!; };

describe('what a run window offers for a setting', () => {
  afterEach(() => setRunModalLists(null));

  it('⛔ offers the owner’s lists where the page that opens it passes none', () => {
    const asked: string[] = [];
    setRunModalLists(entry => { asked.push(entry.recipe_id); return lists as never; });
    expect(open()).toMatchObject(lists);
    expect(asked).toEqual(['answer-a-form']);
    // Said as "none", which is how a page without a list passes it on.
    expect(open({ mailboxes: undefined, projects: undefined } as never)).toMatchObject(lists);
  });

  it('keeps a page’s own list, and offers none before the app has set them', () => {
    const own = { list: async () => [] };
    setRunModalLists(() => lists as never);
    expect(open({ mailboxes: own as never }).mailboxes).toBe(own);
    setRunModalLists(null);
    expect(open()).not.toHaveProperty('mailboxes');
  });
});

it('the app sets them where it starts', async () => {
  const { readFileSync } = await import('node:fs');
  const boot = readFileSync(new URL('../webclient-bootstrap.ts', import.meta.url), 'utf8');
  const set = boot.slice(boot.indexOf('setRunModalLists(('));
  for (const list of ['mailboxes: mailboxVariableCallers', 'projects: projectVariableCallers', 'fileRefSearch: fileRefSearchCaller', 'recordRefSearch']) expect(set.slice(0, 600)).toContain(list);
});
