import type { WorkEntity, WorkEntityListRpcRequest, WorkEntityProjectItemsRpcRequest } from '@recued/contracts';
import type { Page } from '@playwright/test';

export const PROJECT_DIRECTORY_NOW = '2026-12-12T18:00:00Z';

export async function installProjectDirectoryFixture(page: Page): Promise<void> {
  await page.clock.setFixedTime(new Date(PROJECT_DIRECTORY_NOW));
  await page.addInitScript(time => {
    const now = Date.parse(time);
    const day = 86_400_000;
    const titles = [
      'Client portal rollout', 'Client onboarding refresh', 'Client reporting handoff', 'Client support transition',
      'Client renewal calendar', 'Client documentation update', 'Client billing migration', 'Client services review',
      'Office records cleanup', 'Client account review', 'Client access audit', 'Quarterly planning',
    ];
    const descriptions = [
      'Coordinate stakeholder sign-off and prepare the rollout. Work resumes after the client reviews the accessibility report.',
      'Refresh training materials and the handoff checklist.',
      'Consolidate the monthly deliverables before the next review.',
    ];
    const projects: Extract<WorkEntity, { _kind: 'project' }>[] = titles.map((title, index) => ({
      _kind: 'project', id: 'project-' + index, title, description: descriptions[index % descriptions.length],
      source_id: [6, 10, 11].includes(index) ? 'remote.project' : 'recued.project',
      sync_state: 'live', conflict_policy: 'recued_wins', created_at: now - 21 * day, updated_at: now - index * day,
      last_seen_at: now, last_activity_at: now - (index + 1) * day, related_contact_ids: [],
      state: index === 3 ? 'completed' : index === 4 ? 'paused' : index === 11 ? 'archived' : 'active',
      ...(index === 0 ? { work_hold_at: now - day } : {}),
      ...(index % 4 === 1 ? {} : { target_completion_at: now + (index + 1) * 3 * day }),
    }));
    const sources = [
      { id: 'recued.project', top_tier_kind: 'project', source_kind: 'builtin', source_label: 'Recued', write_capable: true, registered_at: now },
      { id: 'remote.project', top_tier_kind: 'project', source_kind: 'connection', source_label: 'Operations register', write_capable: false, registered_at: now },
    ];

    Object.assign(window, { __connectionsFixture: (method: string, raw: unknown) => {
      if (method === 'work_entity.source.list') return { result: { sources } };
      if (method === 'work_entity.list') {
        const args = raw as WorkEntityListRpcRequest;
        const query = args.search?.trim().toLowerCase() ?? '';
        const matches = args.kind === 'project' ? projects.filter(project =>
          (!args.source_id || project.source_id === args.source_id) && project.title.toLowerCase().includes(query)) : [];
        const offset = args.offset ?? 0;
        return { result: { entities: matches.slice(offset, offset + (args.limit ?? 100)), total: matches.length } };
      }
      if (method === 'work_entity.get') {
        const args = raw as { kind: string; id: string };
        return { result: { entity: args.kind === 'project' ? projects.find(project => project.id === args.id) ?? null : null } };
      }
      if (method === 'yours.spheres') {
        const { refs } = raw as { refs: { collection: string; id: string }[] };
        return { result: { placements: refs.map(ref => ({
          ref, sphere: ref.id === 'project-7' ? 'personal' : 'professional', pinned: false, reason: 'User choice',
        })) } };
      }
      if (method === 'work_entity.project.items') {
        const args = raw as WorkEntityProjectItemsRpcRequest;
        return { result: {
          project_id: args.project_id, kind: args.kind, total: 0, items: [], offset: args.offset ?? 0,
          ...(args.kind === 'task' ? { open_tasks: 0, total_tasks: 0, task_completion: args.task_completion ?? 'all' } : {}),
          ...(args.kind === 'commitment' ? { commitment_status: args.commitment_status ?? 'open' } : {}),
        } };
      }
    } });
  }, PROJECT_DIRECTORY_NOW);
}
