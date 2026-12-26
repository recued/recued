/** A setting that holds one of the owner's projects, or several: each place that
 *  opens one of the two forms hands it the owner's projects, and the projects come
 *  from the server's list (`recipes/project-choices.ts`). What the forms do with
 *  them is `ui-shared`'s `project-variable.test.ts`; the Automation page, the
 *  recipe page, the run palette and the Kitchen hold theirs in their own tests. */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProjectSetting, ServerRecipeListEntry, WorkEntityListRpcResponse } from '@recued/contracts';
import type { ProjectVariableCallers } from '@recued/ui-shared';

type OverlayOptions = { projects?: { settings: ReadonlyArray<ProjectSetting>; callers: ProjectVariableCallers } };

const captured: OverlayOptions[] = [];
vi.mock('@recued/ui-shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@recued/ui-shared')>();
  return {
    ...actual,
    wireConfigEditorOverlay: (opts: OverlayOptions) => {
      captured.push(opts);
      return { element: {} as HTMLElement, hasInFlightWork: () => false, destroy: () => undefined };
    },
  };
});

const { openDishForm } = await import('../recipes/dish-form.js');
const { createProjectVariableCallers } = await import('../recipes/project-choices.js');

const settings: ProjectSetting[] = [{ key: 'project_ref', many: false }];
const callers: ProjectVariableCallers = { list: async () => ({ projects: [], total: 0 }) };
const entry = (project_settings?: ProjectSetting[]): ServerRecipeListEntry => ({
  recipe_id: 'mail-meeting-briefing',
  publisher_id: 'recued-core',
  recipe: {
    recipe_id: 'mail-meeting-briefing',
    metadata: { name: 'Mail the briefing before the meeting' },
    variables: { project_ref: { label: 'Project', type: 'string' } },
  },
  ...(project_settings !== undefined ? { project_settings } : {}),
} as unknown as ServerRecipeListEntry);

const open = (row: ServerRecipeListEntry, projects?: ProjectVariableCallers): OverlayOptions => {
  openDishForm({
    document: {} as Document,
    mode: 'save-settings',
    entry: row,
    dishes: [],
    start: {},
    callers: { create: async () => ({ dish: {} as never }) },
    ...(projects !== undefined ? { projects } : {}),
    onClose: () => undefined,
  });
  return captured[0]!;
};

describe('the settings saved once', () => {
  beforeEach(() => { captured.length = 0; });

  it('offer the owner\'s projects for the recipe\'s project settings', () => {
    expect(open(entry(settings), callers).projects).toEqual({ settings, callers });
  });

  it.each([
    ['a recipe with none', entry([]), callers],
    ['a server that says none', entry(), callers],
    ['no list', entry(settings), undefined],
  ])('offer none for %s', (_case, row, projects) => {
    expect(open(row, projects).projects).toBeUndefined();
  });
});

describe('the owner\'s projects', () => {
  const site = { _kind: 'project', id: 'p-site', source_id: 'recued.project', title: 'Website relaunch', state: 'active', created_at: 1 };
  const theirs = { ...site, id: 'p-refit', source_id: 'recued-peer.acme.project', title: 'Kitchen refit' };
  const sources = vi.fn(async () => ({ sources: [{ id: 'recued.project', source_label: 'Recued built-in' }, { id: 'recued-peer.acme.project', source_label: 'Projects from acme' }] }));

  it('are as many as the server lists at once, with how many there are', async () => {
    const list = vi.fn(async () => ({ entities: [site], total: 1240 }) as unknown as WorkEntityListRpcResponse);
    expect(await createProjectVariableCallers(list, sources).list()).toEqual({ projects: [site], total: 1240 });
    expect(list).toHaveBeenCalledWith({ kind: 'project', limit: 1000 });
    expect(sources).not.toHaveBeenCalled();
  });

  it('⛔ one of a connected service says where it is from, also where the names of the services cannot be read', async () => {
    const list = async () => ({ entities: [site, theirs], total: 2 }) as unknown as WorkEntityListRpcResponse;
    const from = async (named: typeof sources): Promise<unknown> => (await createProjectVariableCallers(list, named).list()).projects.map((project) => [project.title, project.from]);
    expect(await from(sources)).toEqual([['Website relaunch', undefined], ['Kitchen refit', 'Projects from acme']]);
    expect(await from(vi.fn(async () => { throw new Error('offline'); }))).toEqual([['Website relaunch', undefined], ['Kitchen refit', 'from a connected service']]);
  });

  it('a list that cannot be read fails the read, so the form keeps a text box', async () => {
    await expect(createProjectVariableCallers(async () => { throw new Error('offline'); }, sources).list()).rejects.toThrow('offline');
  });
});

describe('the app\'s start', () => {
  it('hands the projects to every place it hands the mailboxes to', () => {
    // Read from the source: a place left out draws the text box, which no test of that place can see.
    const source = readFileSync(resolve(import.meta.dirname, '../webclient-bootstrap.ts'), 'utf-8');
    const places = (key: string): number => source.match(new RegExp(`\\b${key}\\b,?`, 'g'))?.length ?? 0;
    expect(places('(?:mailboxes|mailboxCallers): mailboxVariableCallers')).toBeGreaterThan(5);
    expect(places('(?:projects|projectCallers): projectVariableCallers'))
      .toBe(places('(?:mailboxes|mailboxCallers): mailboxVariableCallers'));
  });
});
