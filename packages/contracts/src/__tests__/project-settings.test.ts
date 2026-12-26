/** Which of a recipe's settings name one of the owner's projects, from how its
 *  steps use them (`recipeProjectSettings`). The shipped recipes are listed in
 *  `project-settings-corpus.test.ts`. */

import { describe, expect, it } from 'vitest';

import { KERNEL_OP_REGISTRY } from '../kernel-op-registry.js';
import { FEDERATED_PROJECTS_CATALOG, PROJECT_ARGUMENT_OPS, readProjectSettings, recipeProjectSettings } from '../project-settings.js';

type Step = Record<string, unknown>;

const text = { label: 'Project', type: 'string' };
const list = { label: 'Projects', type: 'array', default: [] };
const one = [{ key: 'project', many: false }];
const several = [{ key: 'projects', many: true }];
const FEDERATED = 'recued-core.federated-projects';

const get = (id: string, extra: Step = {}): Step => ({ id: 'read', op: 'core.work-entity.get', args: { kind: 'project', id }, ...extra });
/** What is found with a setting for one project and one for several, and these steps. */
const found = (...steps: Step[]) => recipeProjectSettings({ variables: { project: text, projects: list }, steps });

describe('a setting that names one project', () => {
  it('handed to the step that reads a project, straight or through a step that hands it on', () => {
    expect(found(get('{{config.project}}'))).toEqual(one);
    const through = (hop: Step) => found({ id: 'hop', ...hop }, get('{{step.hop}}'));
    expect(through({ transform: 'trim', input: '{{config.project}}' })).toEqual(one);
    expect(through({ transform: 'default', value: '{{config.project}}', fallback: '' })).toEqual(one);
    expect(through({ transform: 'default', value: '{{step.booking.project}}', fallback: '{{config.project}}' })).toEqual(one);
    expect(through({ transform: 'coalesce', values: ['{{step.booking.project}}', '{{config.project}}'] })).toEqual(one);
  });

  it('or to a step lowered onto its ingredient, as an installed recipe may hold it', () => {
    expect(found({ id: 'read', ingredient: 'work-entity-get', input: { kind: 'project', id: '{{config.project}}' } })).toEqual(one);
  });

  it('as the project whose tasks are listed, or that a new task, note or promise belongs to', () => {
    const use = (op: string, args: Step) => found({ id: 'use', op, args });
    expect(use('core.work-entity.list', { kind: 'task', parent_project_id: '{{config.project}}' })).toEqual(one);
    expect(use('core.work-entity.task.create', { title: 'Call', parent_project_id: '{{config.project}}' })).toEqual(one);
    expect(use('core.work-entity.note.create', { title: 'Call', related_project_ids: ['{{config.project}}'] })).toEqual(one);
    expect(use('core.work-entity.commitment.propose', { statement: 'Call', blocks_project_ids: ['{{config.project}}'] })).toEqual(one);
    expect(use('core.work-entity.project.archive', { id: '{{config.project}}' })).toEqual(one);
  });

  it('as the project of a Federated Projects record: read, written, or written with others at once', () => {
    const use = (action: string, args: Step, ...before: Step[]) => found(...before, { id: 'use', op: `${FEDERATED}.${action}`, args });
    expect(use('participant.search', { filters: { project_ref: '{{config.project}}', active: true } })).toEqual(one);
    expect(use('peer.create', { id: 'p', values: { project_ref: '{{config.project}}' } })).toEqual(one);
    // A federation's own id is its project's; any other record's is its own.
    expect(use('federation.get', { id: '{{config.project}}' })).toEqual(one);
    expect(use('peer.get', { id: '{{config.project}}' })).toEqual([]);
    const ops = [{ entity: 'participant', action: 'create', args: { id: 'x', values: { project_ref: '{{config.project}}' } } }];
    expect(use('federation.bootstrap', { ops })).toEqual(one);
    expect(use('federation.bootstrap', { ops: '{{step.ops}}' }, { id: 'ops', transform: 'default', value: ops, fallback: [] })).toEqual(one);
  });
});

describe('a setting of an installed recipe, whose calls on a pack’s records are lowered onto the pack’s catalog', () => {
  const use = (ingredient: string, operation: string, args: Step) => found({ id: 'use', ingredient, input: { operation, args } });
  it('names one project as it does in the recipe’s file', () => {
    const FILTERED = { filters: { project_ref: '{{config.project}}' } };
    expect(use(FEDERATED_PROJECTS_CATALOG, 'participant.search', FILTERED)).toEqual(one);
    expect(use(FEDERATED_PROJECTS_CATALOG, 'federation.get', { id: '{{config.project}}' })).toEqual(one);
    expect(use(FEDERATED_PROJECTS_CATALOG, 'peer.get', { id: '{{config.project}}' })).toEqual([]);
    // Another pack's records may call a project of their own the same.
    expect(use('records-0123456789abcdef0123456789abcdef', 'participant.search', FILTERED)).toEqual([]);
  });
});

describe('a setting that names several projects', () => {
  it('gone through one by one, also after it was defaulted, chosen, cut to length and freed of doubles', () => {
    const each = (foreach: string) => get('{{item}}', { foreach });
    expect(found(each('{{config.projects}}'))).toEqual(several);
    expect(found(
      { id: 'given', transform: 'default', value: '{{config.projects}}', fallback: [] },
      { id: 'inner', transform: 'ternary', if: '{{step.on_booking}}', then: '{{step.booked}}', else: '{{step.attending}}' },
      { id: 'chosen', transform: 'ternary', if: '{{step.any}}', then: '{{step.given}}', else: '{{step.inner}}' },
      { id: 'first', transform: 'slice', array: '{{step.chosen}}', start: 0, end: 12 },
      { id: 'distinct', transform: 'unique', array: '{{step.first}}' },
      each('{{step.distinct}}'),
    )).toEqual(several);
  });

  it('handed whole to what takes several', () => {
    expect(found({ id: 'note', op: 'core.work-entity.note.create', args: { title: 'Call', related_project_ids: '{{config.projects}}' } }))
      .toEqual(several);
  });

  it('or that a filter keeps the rows of', () => {
    const keep = (rows: Step, array: string, filter: Step = {}) => found(rows,
      { id: 'rows', transform: 'default', value: array, fallback: [] },
      { id: 'kept', transform: 'filter', array: '{{step.rows}}', field: 'project_ref', operator: 'in', value: '{{config.projects}}', ...filter });
    const federations = { id: 'page', op: `${FEDERATED}.federation.search`, args: { filters: { active: true } } };
    expect(keep(federations, '{{step.page.records}}')).toEqual(several);
    const velocity = { id: 'page', op: 'core.data.enrichment.list', args: { topic: 'project_velocity', scope: 'project' } };
    expect(keep(velocity, '{{step.page.entries}}', { field: 'target_id' })).toEqual(several);
    // The rows of something else, another field of them, or a comparison that is no list of projects.
    expect(keep({ ...velocity, args: { topic: 'reply_time', scope: 'contact' } }, '{{step.page.entries}}', { field: 'target_id' })).toEqual([]);
    expect(keep(federations, '{{step.page.records}}', { field: 'id' })).toEqual([]);
    expect(keep(federations, '{{step.page.records}}', { operator: 'not_equal' })).toEqual([]);
    expect(keep(federations, '{{step.page.total}}')).toEqual([]);
  });
});

describe('what is left alone', () => {
  it('a task’s id, a kind the run chooses, and another service’s project', () => {
    expect(found({ id: 'read', op: 'core.work-entity.get', args: { kind: 'task', id: '{{config.project}}' } })).toEqual([]);
    expect(found({ id: 'read', op: 'core.work-entity.get', args: { kind: '{{config.kind}}', id: '{{config.project}}' } })).toEqual([]);
    expect(recipeProjectSettings({
      variables: { project_id: text },
      steps: [{ id: 'flags', op: 'recued-core.posthog.feature_flag.list', args: { project_id: '{{config.project_id}}' } }],
    })).toEqual([]);
  });

  it('a value made from the setting, a field of something, and what only decides or measures', () => {
    expect(found(get('project-{{config.project}}'))).toEqual([]);
    expect(found(get('{{step.booking.project}}'))).toEqual([]);
    expect(found({ id: 'hop', transform: 'template', template: '{{config.project}}' }, get('{{step.hop}}'))).toEqual([]);
    expect(found({ id: 'hop', transform: 'trim', input: '{{config.project}}' }, get('{{step.hop.value}}'))).toEqual([]);
    expect(found({ id: 'hop', transform: 'ternary', if: '{{config.project}}', then: 'a', else: 'b' }, get('{{step.hop}}'))).toEqual([]);
    expect(found({ id: 'hop', transform: 'slice', array: [], start: 0, end: '{{config.project}}' }, get('{{item}}', { foreach: '{{step.hop}}' })))
      .toEqual([]);
  });

  it('a setting with a control of its own', () => {
    const declared = (project: unknown) => recipeProjectSettings({ variables: { project }, steps: [get('{{config.project}}')] });
    expect(declared({ label: 'Project', type: 'enum', options: ['a', 'b'] })).toEqual([]);
    expect(declared({ label: 'Project', type: 'number' })).toEqual([]);
    expect(declared({ label: 'Projects', type: 'array', options: ['a', 'b'] })).toEqual([]);
    expect(declared(null)).toEqual(one);
  });

  it('a setting the recipe does not declare, and anything that is not a recipe', () => {
    expect(recipeProjectSettings({ variables: {}, steps: [get('{{config.project}}')] })).toEqual([]);
    expect(recipeProjectSettings(null)).toEqual([]);
    expect(recipeProjectSettings({ steps: 'none' })).toEqual([]);
  });
});

describe('a project given by the long id of `work.search`', () => {
  const recipe = { variables: { project: text, projects: list, note: text }, steps: [get('{{config.project}}'), get('{{item}}', { id: 'each', foreach: '{{config.projects}}' })] };
  const LONG = 'we1:project:recued.project:local:p-1';
  const own = (id: string): string | undefined => (id === LONG ? 'p-1' : undefined);
  const read = <C extends Record<string, unknown>>(config: C): C => readProjectSettings(recipe, config, own);

  it('is read as the project’s own id, alone and in a list', () => {
    expect(read({ project: LONG, other: 1 })).toEqual({ project: 'p-1', other: 1 });
    expect(read({ project: ` ${LONG} ` })).toEqual({ project: 'p-1' });
    expect(read({ projects: ['p-2', LONG] })).toEqual({ projects: ['p-2', 'p-1'] });
  });

  it('stays as it is where nobody knows it, and in a setting that holds no project', () => {
    const gone = LONG.replace('p-1', 'gone');
    expect(read({ project: gone, projects: [gone, LONG] })).toEqual({ project: gone, projects: [gone, 'p-1'] });
    expect(read({ note: LONG })).toEqual({ note: LONG });
  });

  it('and settings without one come back untouched, the very same object', () => {
    for (const config of [{}, { project: 'p-1' }, { projects: ['p-1'], note: 7 }, { note: LONG }]) expect(read(config)).toBe(config);
  });
});

it('each operation it knows is a kernel operation with a backing ingredient, so a rename fails here', () => {
  const known = new Map(KERNEL_OP_REGISTRY.map((entry) => [entry.op, entry]));
  for (const op of ['core.work-entity.get', ...Object.keys(PROJECT_ARGUMENT_OPS)]) {
    expect(known.get(op)?.backing_slug, op).toEqual(expect.any(String));
  }
});
