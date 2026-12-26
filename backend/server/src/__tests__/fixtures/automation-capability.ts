import Database from 'better-sqlite3';
import { expect, vi } from 'vitest';
import { RECUED_BUILTIN_SOURCE_ID, type IngredientManifest } from '@recued/contracts';
import { checkCapability, type AutomationDiscovery } from '../../ai-automation/check-capability.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../../storage/work-entity-store.js';
import { projectWorkEntitySourceRow } from '../../work-entity-source-projector.js';
import { upsertWorkEntitySourceRuntimeRow } from '../../work-entity-source-runtime-adapters.js';
import { workEntitySourceContractHash } from '../../work-entity-source-boot.js';
import type { WorkEntityTargetedReadDeps } from '../../work-entity-write-executor.js';

/** Shared by `automation-capability.test.ts` (ships in the public tree) and `automation-capability-shipped.test.ts`
 *  (reads Marketplace packs, so the public export leaves it out). */
export const now = Date.parse('2026-12-15T18:00Z');
export const local = RECUED_BUILTIN_SOURCE_ID('task');
export const selected = (ids: string[]) => ({ action: 'check_tasks', scope: { kind: 'selected', ids }, destination: 'today' } as const);
export const zone = () => 'America/Los_Angeles';

/** One task through completion, reopening, staleness, deletion and loss of access. `manifest` is the
 *  connected list's pack catalog, or null for Recued's own list. */
export const checksIndependently = (provider: 'recued' | 'google-tasks' | 'todoist', manifest: IngredientManifest | null) => {
  const db = new Database(':memory:');
  try {
    ensureWorkEntitySchema(db);
    const work = createWorkEntityStore(db);
    const remote = provider !== 'recued';
    const source_id = remote ? provider + '.acme.task' : local;
    const declaration = manifest?.work_entity_sources?.find(s => s.kind === 'task');
    work.registerSource({ id: source_id, top_tier_kind: 'task', source_kind: remote ? 'connection' : 'builtin',
      source_label: provider, write_capable: false, registered_at: now });
    const deps: AutomationDiscovery = { work, zone, mayRead: () => true };
    const runOperation = vi.fn();
    const allowed_operations = [declaration?.ops.list, declaration?.ops.read];
    if (declaration && manifest) {
      const read: WorkEntityTargetedReadDeps = {
        runOperation,
        fetchDeps: {
          executorConfig: { manifests: { get: () => manifest } },
          profiles: { get: () => ({ catalog_slug: manifest.slug, allowed_operations }) },
        } as unknown as WorkEntityTargetedReadDeps['fetchDeps'],
        resolveDeclaration: () => ({ declaration, connection_name: 'acme' }),
        dependencyStore: { getSelected: () => ({
          source_id, dependency_ref: 'tasklist', entity_pk: 'a', selected: true,
          label: 'Work', pack_slug: null, fetched_at: now,
        }) },
      };
      deps.connected = {
        reads: () => read, account: () => 'account-revision',
        sync: { get: () => ({
          source_id, contract_hash: workEntitySourceContractHash(declaration), sync_depth: 'meta',
          sync_mode: declaration.sync.mode, last_success_at: now, stale_after_ms: 3_600_000,
          last_sync_started_at: now, last_sync_completed_at: now, cursor_blob: null, field_health_blob: null,
          last_error_code: null, last_error_message: null, degraded: false, list_complete: false,
        }) },
      };
    }
    const write = (done: boolean, id?: string) => {
      const title = 'Send the quote';
      const due = '2026-12-11T00:00:00Z';
      if (!declaration) return work.writeTask({ source_id, title, done, due_at: Date.parse(due),
        ...(id ? { id } : {}) }, now);
      const updated = new Date(now).toISOString();
      const row = projectWorkEntitySourceRow({ source_id, connection_name: 'acme', declaration, source_record_id: 'T1',
        raw: provider === 'google-tasks'
          ? { id: 'T1', updated, title, due, status: done ? 'completed' : 'needsAction', ...(done && { completed: updated }) }
          : { id: 'T1', updated_at: updated, content: title, checked: done, due: { date: due.slice(0, 10) } },
      });
      if (!row.ok) throw new Error(row.reason);
      return upsertWorkEntitySourceRuntimeRow(work, row.upsert, id ?? null, now);
    };
    const { id } = write(false);
    const check = (at = now) => checkCapability(deps, selected([id]), at);
    const overdue = () => work.listTasks({ source_id, time_zone: zone(), task_filter: {
      completion: 'open', sort: 'default', due: { kind: 'overdue', before: now },
    } }).map(t => t.id);
    expect(check()).toMatchObject({ verdict: 'ready_for_review', completion: provider, tasks: [{ status: 'open' }] });
    expect(overdue()).toEqual([id]);
    write(true, id);
    expect(check()).toMatchObject({ tasks: [{ status: 'done' }] });
    expect(overdue()).toEqual([]);
    write(false, id);
    expect(check()).toMatchObject({ tasks: [{ status: 'open' }] });
    expect(overdue()).toEqual([id]);
    if (remote) {
      expect(checkCapability(deps, { action: 'check_tasks', scope: { kind: 'open', source_id }, destination: 'today' }, now))
        .toMatchObject({ verdict: 'unavailable', reason: 'coverage' });
      expect(check(now + 3_600_000)).toMatchObject({ reason: 'stale' });
      const grant = allowed_operations.pop();
      expect(check()).toMatchObject({ reason: 'permission' });
      allowed_operations.push(grant);
    }
    const old = work.readTask(id)!;
    work.writeTask({ ...old, sync_state: 'stale_unreachable' }, now);
    expect(check()).toMatchObject({ reason: 'stale' });
    if (provider === 'google-tasks') {
      work.writeTask({ ...old, state: 'completed', done: false, completed_at: now }, now);
      expect(check()).toMatchObject({ reason: 'completion' });
    }
    work.deleteTask(id, { tombstone: true, now });
    expect(check().verdict).toBe('unavailable');
    expect(checkCapability(deps, selected(['missing']), now).verdict).toBe('unavailable');
    expect(runOperation).not.toHaveBeenCalled();
  } finally { db.close(); }
};
