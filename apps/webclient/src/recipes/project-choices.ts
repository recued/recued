/** The owner's projects as a setting that holds one, or several, offers them
 *  (`project-variable.ts`). */

import { RECUED_BUILTIN_SOURCE_ID, type SourceRegistration, type WorkEntityListRpcRequest, type WorkEntityListRpcResponse } from '@recued/contracts';
import type { ProjectVariableCallers } from '@recued/ui-shared';

/** As many as `work_entity.list` gives at once. The form says when there are more. */
const PROJECTS_LISTED = 1000;

export const createProjectVariableCallers = (
  /** `work_entity.list`. */
  list: (args: WorkEntityListRpcRequest) => Promise<WorkEntityListRpcResponse>,
  /** `work_entity.source.list`: read only where a project is not one of the owner's own, to say where it is from. */
  sources: () => Promise<{ readonly sources: ReadonlyArray<Pick<SourceRegistration, 'id' | 'source_label'>> }>,
): ProjectVariableCallers => ({
  list: async () => {
    const { entities, total } = await list({ kind: 'project', limit: PROJECTS_LISTED });
    const projects = entities.flatMap((entity) => (entity._kind === 'project' ? [entity] : []));
    const own = RECUED_BUILTIN_SOURCE_ID('project');
    if (projects.every(({ source_id }) => source_id === own)) return { projects, total };
    const labels = new Map((await sources().catch(() => ({ sources: [] }))).sources.map(({ id, source_label }) => [id, source_label]));
    return { projects: projects.map((project) => (project.source_id === own ? project
      : { ...project, from: labels.get(project.source_id) ?? 'from a connected service' })), total };
  },
});
