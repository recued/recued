import type { RecordsSchemaSnapshot } from '@recued/contracts';

import type { RecordsMigrationSelectedStep } from './store.js';

/** Which older recipes may still change a pack's records.
 *
 *  A recipe names the version of the pack it was written for (`expected_version`, D-221 §6.4). The owner's copy of a pack's
 *  recipe, one an AI wrote and another pack's are not replaced when the pack updates, so each of them stopped at its next
 *  change after every update, though most updates leave the records as they were (found 2026-12-22).
 *
 *  🔑 WHAT AN UPDATE DOES NOT REWRITE, ITS NEW VERSION HAS TO LIVE WITH: the rows the older version wrote are still there.
 *  One more written the same way is nothing new to it. What an update renames, retypes, removes or rewrites is, and there
 *  the older recipe stops. */
export interface RecordsKindSince {
  /** Rows of this kind have been as they are now since this version of the pack. */
  since: number;
  /** Fields that came after it, each with the version that brought it. A recipe written before does not know it. */
  added: Record<string, number>;
}
export type RecordsKindsSince = Record<string, RecordsKindSince>;

/** What is known after an update. `path`: the pack's records at each version it passes, the installed one first.
 *  `before` lacks a kind when what happened up to the installed version is not on file. */
export const kindsSinceAfter = (
  before: RecordsKindsSince,
  path: ReadonlyArray<{ version: number; schema: RecordsSchemaSnapshot }>,
  steps: ReadonlyArray<RecordsMigrationSelectedStep> = [],
): RecordsKindsSince => path.slice(1).reduce<RecordsKindsSince>((known, { version, schema }, i) => {
  const from = path[i]!;
  const rewritten = new Set(steps.flatMap(({ step }) => {
    if (step.op !== 'core.records.migrate' || step.args.new_v !== version) return [];
    const { kind, field_mapping } = step.args;
    // A new field filled on the rows that were there is still a new field.
    const rewrites = field_mapping.filter((mapping) => mapping.op !== 'default'
      || from.schema.entities[kind]?.fields.some(({ key }) => key === mapping.to));
    return rewrites.length === 0 ? [] : [kind, ...rewrites.flatMap((mapping) => (mapping.op === 'change_kind' ? [mapping.to] : []))];
  }));
  return Object.fromEntries(Object.entries(schema.entities).map(([kind, { fields }]): [string, RecordsKindSince] => {
    const old = from.schema.entities[kind]?.fields;
    const kept = old !== undefined && !rewritten.has(kind) && old.every((was) => fields.some((is) =>
      is.key === was.key && is.kind === was.kind && is.references === was.references));
    if (!kept) return [kind, { since: version, added: {} }];
    const { since, added } = known[kind] ?? { since: from.version, added: {} };
    const came = fields.filter(({ key }) => !old.some((was) => was.key === key)).map(({ key }) => [key, version] as const);
    // Going back to an older version, nothing has been as it is since a later one.
    return [kind, { since: Math.min(since, version), added: { ...added, ...Object.fromEntries(came) } }];
  }));
}, before);

/** The same from an update's own row: the way it went, back to an older version included. */
export const kindsSinceMigration = (
  before: RecordsKindsSince,
  { from_version, target_version, route_schemas_json, ordered_steps_json }:
    { from_version: number; target_version: number; route_schemas_json: string; ordered_steps_json: string },
): RecordsKindsSince => {
  const path = Object.entries(JSON.parse(route_schemas_json) as Record<string, RecordsSchemaSnapshot>)
    .map(([version, schema]) => ({ version: Number(version), schema })).sort((a, b) => a.version - b.version);
  return kindsSinceAfter(before, target_version < from_version ? path.reverse() : path,
    JSON.parse(ordered_steps_json) as RecordsMigrationSelectedStep[]);
};
