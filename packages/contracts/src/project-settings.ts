/** Which of a recipe's settings name one of the owner's projects, read from how
 *  the recipe's steps use them. The forms offer the owner's projects by title
 *  for these settings, where they offered a text box for a long id that the app
 *  shows on no page.
 *
 *  🔑 NAMED BY THE RECIPE'S WIRING, NOT BY THE SETTING'S NAME, as a mailbox is
 *  (`mailbox-settings.ts`). Mixpanel, Personio and PostHog have a `project_id`
 *  too, and the `project_ref` a request to a peer carries is the peer's
 *  project. What decides is where the value goes:
 *  - to a work operation as a project: the `id` of `core.work-entity.get` with
 *    `kind: 'project'`, or an argument of {@link PROJECT_ARGUMENT_OPS};
 *  - to a record of the Federated Projects pack. Its schema says that the
 *    `project_ref` of each of its records is the owner's project, and that a
 *    federation's own id is its project's; its recipes hand their setting to
 *    those records, not to the project;
 *  - to a filter that keeps the rows of these projects.
 *  Straight, one by one (`foreach` with `{{item}}`), or through steps that hand
 *  the value on unchanged (`value-origins.ts`). Nothing else is followed: a
 *  setting this cannot be sure of keeps its text box.
 *
 *  Projected onto `recipe.list` rows by the server (`project_settings`), as
 *  mailbox settings are: the steps it reads are not on a list row. */

import { kernelOpForBackingSlug } from './kernel-op-registry.js';
import {
  holdsText, isRecord, stepOperation, valueOrigins, wiredSteps, type HandOns, type WiredStep,
} from './value-origins.js';
import { QUALIFIED_WORK_ENTITY_ID_PREFIX } from './work-entity-qualified-id.js';

/** A setting whose value is the id of one of the owner's projects, or a list of
 *  such ids. */
export interface ProjectSetting {
  /** The setting's key in the recipe's `variables`. */
  readonly key: string;
  /** It is declared as a list, so it holds several projects. */
  readonly many: boolean;
}

/** The arguments of a kernel operation that name one of the owner's projects,
 *  or several. `core.work-entity.get` is read apart: its `id` is a project's
 *  only when its `kind` says so. A test holds this list to the operations'
 *  declared inputs, so a new project argument is added here or fails there. */
export const PROJECT_ARGUMENT_OPS: Readonly<Record<string, readonly string[]>> = {
  'core.work-entity.list': ['parent_project_id'],
  'core.work-entity.project.create': ['parent_project_id'],
  'core.work-entity.project.update': ['id', 'parent_project_id'],
  'core.work-entity.project.archive': ['id'],
  'core.work-entity.task.create': ['parent_project_id'],
  'core.work-entity.task.update': ['parent_project_id'],
  'core.work-entity.note.create': ['related_project_ids'],
  'core.work-entity.note.update': ['related_project_ids'],
  'core.work-entity.commitment.create': ['blocks_project_ids'],
  'core.work-entity.commitment.propose': ['blocks_project_ids'],
  'core.work-entity.commitment.update': ['blocks_project_ids'],
};

/** `recued-core.federated-projects.<record type>.<action>`. */
const FEDERATED_RECORDS = /^recued-core\.federated-projects\.([a-z_]+)\./;
/** The pack's catalog. Install keeps a call on a pack's record lowered onto it:
 *  `{ ingredient: <catalog>, input: { operation: 'participant.search', args } }`.
 *  Every installed recipe is read so, by the forms' list, a run and an AI's
 *  catalog alike, and without this 14 of the 37 recipes with a project setting
 *  offered no list (2026-12-24). The name is a digest of the pack's publisher
 *  and slug alone (`recordsCatalogSlug`), so it is the same on every server; a
 *  test holds it to that. */
export const FEDERATED_PROJECTS_CATALOG = 'records-84016f4885cb4d94b248193d6b702c5e';
/** The field every record of that pack names its project in. */
const FEDERATED_PROJECT = 'project_ref';

/** How far a project's id is followed. The shipped recipes need up to five
 *  steps, where a list is defaulted, chosen between two, cut to length and
 *  freed of doubles. */
const FOLLOW: HandOns = { hops: 6, lists: true };

/** The values a call on one of that pack's records names a project by. */
const federatedProjects = (entity: unknown, args: Readonly<Record<string, unknown>>): unknown[] => [
  ...(entity === 'federation' ? [args.id] : []),
  ...[args.filters, args.values].flatMap((fields) => (isRecord(fields) ? [fields[FEDERATED_PROJECT]] : [])),
];

/** The settings of `recipe` that name one of the owner's projects, in the order
 *  the recipe declares them. */
export const recipeProjectSettings = (recipe: unknown): ProjectSetting[] => {
  if (!isRecord(recipe)) return [];
  const variables = isRecord(recipe.variables) ? recipe.variables : {};
  const { steps, byId } = wiredSteps(recipe);
  const origins = (value: unknown) => valueOrigins(value, byId, FOLLOW);
  const operationOf = (step: WiredStep) => {
    const { ingredient, input } = step;
    return ingredient === FEDERATED_PROJECTS_CATALOG && isRecord(input) && typeof input.operation === 'string'
      ? { op: `recued-core.federated-projects.${input.operation}`, args: isRecord(input.args) ? input.args : {} }
      : stepOperation(step, kernelOpForBackingSlug);
  };

  /** The rows a step answers with, one per project or per project's record:
   *  the field that holds the project's id. */
  const projectFieldOf = (step: WiredStep, field: string | undefined): string | undefined => {
    const operation = operationOf(step);
    if (operation === null) return undefined;
    if (field === 'records' && FEDERATED_RECORDS.test(operation.op)) return FEDERATED_PROJECT;
    return field === 'entries' && operation.op === 'core.data.enrichment.list' && operation.args.scope === 'project'
      ? 'target_id'
      : undefined;
  };

  /** Every value of a step that is the id of a project, or a list of them. */
  const projectsNamedBy = (step: WiredStep): unknown[] => {
    if (step.transform === 'filter' && step.operator === 'in') {
      return origins(step.array).some((rows) => rows.from === 'step'
        && step.field !== undefined && projectFieldOf(rows.step, rows.field) === step.field) ? [step.value] : [];
    }
    const operation = operationOf(step);
    if (operation === null) return [];
    const { op, args } = operation;
    if (op === 'core.work-entity.get') return args.kind === 'project' ? [args.id] : [];
    const entity = FEDERATED_RECORDS.exec(op)?.[1];
    if (entity === undefined) return (PROJECT_ARGUMENT_OPS[op] ?? []).map((name) => args[name]);
    // Several records written at once: `ops`, each naming its own record type.
    const batch = args.ops === undefined ? [] : origins(args.ops)
      .flatMap((origin) => (origin.from === 'recipe' && Array.isArray(origin.value) ? origin.value as unknown[] : []));
    return [
      ...federatedProjects(entity, args),
      ...batch.flatMap((one) => (isRecord(one) && isRecord(one.args) ? federatedProjects(one.entity, one.args) : [])),
    ];
  };

  const named = new Set<string>();
  for (const step of steps) {
    for (const value of projectsNamedBy(step).flatMap((one) => (Array.isArray(one) ? one as unknown[] : [one]))) {
      // `{{item}}` is one of the list the step goes through.
      for (const origin of origins(value === '{{item}}' ? step.foreach : value)) {
        if (origin.from === 'setting') named.add(origin.key);
      }
    }
  }
  return Object.entries(variables).flatMap(([key, declaration]) => {
    if (!named.has(key)) return [];
    // A list with choices of its author's own keeps its check boxes.
    const many = isRecord(declaration) && declaration.type === 'array' && declaration.options === undefined;
    return many || holdsText(declaration) ? [{ key, many }] : [];
  });
};

/** The id a project's own row carries, for the long one an AI has from
 *  `work.search` (`we1:project:…`, which names the project's source too).
 *  Nothing for a project it does not know. */
export type OwnProjectId = (id: string) => string | undefined;

const isLongId = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().startsWith(QUALIFIED_WORK_ENTITY_ID_PREFIX);
const holdsLongId = (value: unknown): boolean => isLongId(value) || (Array.isArray(value) && value.some(isLongId));
/** A project's id, or a list of them, each long one read as the project's own.
 *  One that nobody knows stays as it was given, for the step that reads the
 *  project to refuse. */
const ownIds = (value: unknown, ownIdOf: OwnProjectId): unknown => (Array.isArray(value)
  ? value.map((one) => ownIds(one, ownIdOf))
  : isLongId(value) ? ownIdOf(value.trim()) ?? value : value);

/** `config` with each setting that holds projects read as the projects' own ids.
 *
 *  The work operations know both forms of an id. A step that compares the
 *  setting with the id a record carries does not, and finds nothing: a project's
 *  board said "Participants: 0" for one with two (2026-12-24). So a run reads
 *  the long one as the one the forms save, before any step sees it. `config`
 *  itself comes back when it holds no long id. */
export const readProjectSettings = <C extends Readonly<Record<string, unknown>>>(
  recipe: unknown,
  config: C,
  ownIdOf: OwnProjectId,
): C => {
  if (!Object.values(config).some(holdsLongId)) return config;
  const long = recipeProjectSettings(recipe).filter(({ key }) => Object.hasOwn(config, key) && holdsLongId(config[key]));
  return long.length === 0 ? config : { ...config, ...Object.fromEntries(long.map(({ key }) => [key, ownIds(config[key], ownIdOf)])) };
};
