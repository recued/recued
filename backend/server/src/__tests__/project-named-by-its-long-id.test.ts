/** A project that an AI names by the long id it searched for is the project the forms name by its own id.
 *
 *  `work.search` hands an AI `we1:project:recued.project:local:<id>`. The work operations take that. The records of a pack
 *  do not: they carry the project's own id, a step looks for the ones that match its setting, and finds none. Asked in Chat
 *  for a project's board, Recued answered "Participants: 0" for one with two (12 of 12 chats passed the long id,
 *  2026-12-24). A run now reads such a setting as the project's own id, before any step sees it.
 *
 *  Real: `handleExecute`, the engine, the work store. */

import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { qualifyWorkEntityId, type ExecutionSource, type RecipeDefinition } from '@recued/contracts';

import { handleExecute, type ExecuteHandlerDeps } from '../execute-handler.js';
import { createManifestRegistry } from '../manifest-loader.js';
import { createRecipeStore } from '../recipe-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema, type WorkEntityStore } from '../storage/work-entity-store.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { autoRegisterRecuedBuiltinSources } from '../work-entity-source-boot.js';
import { createProjectOf, workRowOf } from '../work-row-of.js';

const OWN = 'recued.project';
const LINEAR = 'linear.project';
const CHAT = { channel: 'chat', actor: 'user_self', session_id: 'chat-1' } as unknown as ExecutionSource;

const RECIPE = {
  recipe_id: 'whose-board', version: 1, ttl: 0, prefetch_steps: [],
  metadata: { name: 'Whose board', author: 'recued-core', description: 'Reads the projects it is given.', supported_platforms: [] },
  variables: {
    project: { label: 'Project', type: 'string', default: '' },
    projects: { label: 'Projects', type: 'array', default: [] },
    note: { label: 'Note', type: 'string', default: '' },
  },
  steps: [
    { id: 'one', op: 'core.work-entity.get', args: { kind: 'project', id: '{{config.project}}' }, skip_when: '{{config.project}} is_empty' },
    { id: 'each', foreach: '{{config.projects}}', op: 'core.work-entity.get', args: { kind: 'project', id: '{{item}}' } },
    { id: 'said', op: 'core.work-entity.get', args: { kind: 'note', id: '{{config.note}}' }, skip_when: '{{config.note}} is_empty' },
  ],
  output: { render: [] },
} as unknown as RecipeDefinition;

const open: Database.Database[] = [];
afterEach(() => { for (const db of open.splice(0)) db.close(); });

/** The owner's own project "Summer fair", and "Website", which Recued mirrors from Linear. */
const home = (): { work: WorkEntityStore; fair: string; website: string; long: (id: string) => string } => {
  const db = new Database(':memory:'); open.push(db); ensureWorkEntitySchema(db);
  const work = createWorkEntityStore(db); autoRegisterRecuedBuiltinSources(work);
  work.registerSource({ ...work.getSource(OWN)!, id: LINEAR, source_kind: 'connection', source_label: 'Linear' });
  work.writeProject({ id: 'fair', source_id: OWN, title: 'Summer fair' });
  work.writeProject({ id: 'web', source_id: LINEAR, source_record_id: 'LIN-7', title: 'Website' });
  const long = (id: string): string => qualifyWorkEntityId(id === 'web'
    ? { kind: 'project', source_id: LINEAR, source_record_id: 'LIN-7', local_id: 'web' }
    : { kind: 'project', source_id: OWN, local_id: id });
  return { work, fair: 'fair', website: 'web', long };
};

/** The ids its steps read, with these settings. */
const read = async (config: Record<string, unknown>, projectOf: ExecuteHandlerDeps['projectOf']): Promise<unknown[]> => {
  const ids: unknown[] = [];
  const recipeStore = createRecipeStore('/nonexistent');
  recipeStore.register(RECIPE);
  const deps = {
    recipeStore, baseVault: {}, instanceId: 'long-ids', ...(projectOf !== undefined ? { projectOf } : {}),
    executorConfig: { manifests: createManifestRegistry(), kernelDispatchers: { workEntityGet: async (args: { id: unknown }) => { ids.push(args.id); return { found: false, entity: null }; } } },
  } as unknown as ExecuteHandlerDeps;
  const result = await handleExecute(deps, { recipe_id: RECIPE.recipe_id, config, trigger_source: 'manual', execution_source: CHAT } as never);
  expect(result.errors ?? []).toEqual([]);
  return ids;
};

describe('a project named by the long id of `work.search`', () => {
  it('is read as its own id, alone and in a list', async () => {
    const { work, fair, website, long } = home(); const projectOf = createProjectOf(createWorkEntityResolver(work));
    expect(long(fair)).toBe('we1:project:recued.project:local:fair');
    expect(long(website)).toBe('we1:project:linear.project:source:LIN-7');
    expect(await read({ project: long(fair) }, projectOf)).toEqual(['fair']);
    expect(await read({ project: long(website) }, projectOf)).toEqual(['web']);
    expect(await read({ projects: [long(fair), 'web'] }, projectOf)).toEqual(['fair', 'web']);
    // A list as text, as an AI or the settings form may give it.
    expect(await read({ projects: `${long(fair)}, ${long(website)}` }, projectOf)).toEqual(['fair', 'web']);
  });

  it('stays as it was given where it names no project here, and in a setting that holds none', async () => {
    const { work, fair, long } = home(); const projectOf = createProjectOf(createWorkEntityResolver(work));
    expect(await read({ project: long('gone') }, projectOf)).toEqual([long('gone')]);
    expect(await read({ project: 'gone' }, projectOf)).toEqual(['gone']);
    expect(await read({ note: long(fair) }, projectOf)).toEqual([long(fair)]);
    expect(await read({ project: long(fair) }, undefined)).toEqual([long(fair)]);
  });
});

it('a work row is found by either id, and never one of another kind or of another source', () => {
  const { work, long } = home(); const rows = createWorkEntityResolver(work);
  expect(['fair', long('fair')].map((id) => workRowOf(rows, 'project', id)?.id)).toEqual(['fair', 'fair']);
  expect(workRowOf(rows, 'project', long('web'))?.id).toBe('web');
  expect(workRowOf(rows, 'task', long('fair'))).toBeNull();
  expect(workRowOf(rows, 'project', 'we1:project:linear.project:local:fair')).toBeNull();
  expect(workRowOf(rows, 'project', 'we1:project')).toBeNull();
  expect(createProjectOf(rows)(long('fair'))).toMatchObject({ id: 'fair', title: 'Summer fair' });
  expect(createProjectOf(rows)('gone')).toBeUndefined();
});
