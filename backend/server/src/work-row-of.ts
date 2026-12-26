/** A work row (a project, a task, a note …) by the id a caller holds. */

import { parseQualifiedWorkEntityId, type Project, type WorkEntity, type WorkEntityKind } from '@recued/contracts';

import type { WorkEntityResolver } from './work-entity-resolver.js';

export type WorkRows = Pick<WorkEntityResolver, 'readEntity' | 'readEntityBySourceIdentity'>;

/** The row of `kind` an id names: its own id, as the app's forms hold it, or the long one `work.search` hands an AI
 *  (`we1:…`, which names the source too). `null` when there is no such row here, when the long one is of another kind or
 *  names another source than the row's, and when it is not well formed. */
export const workRowOf = (rows: WorkRows, kind: WorkEntityKind, id: string): WorkEntity | null => {
  try {
    const long = parseQualifiedWorkEntityId(id);
    if (long === null) return rows.readEntity(kind, id);
    if (long.kind !== kind) return null;
    const row = long.identity === 'source'
      ? rows.readEntityBySourceIdentity(kind, long.source_id, long.record_id)
      : rows.readEntity(kind, long.record_id);
    return row === null || row.source_id !== long.source_id ? null : row;
  } catch {
    return null;
  }
};

/** The owner's project an id names, in either form. */
export const createProjectOf = (rows: WorkRows) => (id: string): Project | undefined => {
  const row = workRowOf(rows, 'project', id);
  return row?._kind === 'project' ? row : undefined;
};
