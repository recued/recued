/** D-410 ruling 23, step 23b — a pack's Records row is a record a workflow can be the life of: the watcher run its
 *  change starts joins the row's workflow as the run's id is made (`wire-records-outbox.ts`), the row's next change
 *  starting a new branch of the same workflow.
 *
 *  Only the recipe run is replaced (`handleExecute`, which makes the run's id); the Records store, the outbox runner,
 *  its admission checks and the watcher's wiring are the real ones. */
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canonicalHash, recordsCatalogSlug } from '@recued/ingredient-authoring';
import type { RecipeDefinition, RecordsExecutionBinding, RecordsSchemaSnapshot } from '@recued/contracts';
import { RECORDS_OUTBOX_EVENT_KIND, RECORDS_WATCHER_RECUED_EVENT_PATHS } from '@recued/contracts';

import { composeRecordsOutbox } from '../../composition/bin/wire-records-outbox.js';
import type { BackgroundServiceRegistry } from '../../composition/bin/wire-background-services.js';
import { createDishGroupStore } from '../../dish-group-store.js';
import { createDishStore } from '../../dish-store.js';
import { createWorkflowStore, type WorkflowStore } from '../../storage/workflow-store.js';
import { stampExecuteResponseAuditRun, type ExecuteResponse, type InternalExecuteOverrides } from '../../types.js';
import { deriveRecordsSubscriberBindings } from '../subscribers.js';
import { createRecordsStore, type RecordsStore } from '../store.js';

const run = vi.hoisted(() => ({ minted: [] as string[], requests: [] as unknown[] }));
vi.mock('../../execute-handler.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../execute-handler.js')>()),
  handleExecute: async (_deps: unknown, request: { recipe_id: string }, internal: InternalExecuteOverrides = {}) => {
    const run_id = `run-${run.minted.length + 1}`;
    run.minted.push(run_id);
    run.requests.push(request);
    internal.onRunMinted?.(run_id);
    const response: ExecuteResponse = { recipe_id: request.recipe_id, recipe_hash: 'fixture', success: true,
      output: { render: [], sidebar: [] }, steps: [], errors: [], duration_ms: 1 };
    return stampExecuteResponseAuditRun(response, run_id);
  },
}));

const OWNER = { publisher: 'publisher-a', pack_slug: 'watch-pack' } as const;
const STORAGE = 'a'.repeat(64);
const DECLARATION = 'b'.repeat(64);
const GRANT = { installed_pack_id: 'records-pack', ingredient_id: 'records-catalog', connection_name: 'records-catalog',
  group_ids: ['read'] };
const schema: RecordsSchemaSnapshot = {
  decimal_scale: 4,
  entities: {
    job: { kind: 'job', fields: [
      { key: 'id', slot: 'pk', kind: 'id', required: true },
      { key: 'title', slot: 's1', kind: 'string', required: true },
    ] },
  },
};
const binding = (action: 'create' | 'update'): RecordsExecutionBinding => ({
  kind: 'core.records', action, entity: 'job', owner: OWNER, pack_version: 1, storage_schema_hash: STORAGE,
  declaration_hash: DECLARATION, operation_digest: `${action}-digest`,
});
const watcher = {
  recipe_id: 'watch-job', version: 1, ttl: 0,
  metadata: { name: 'Watch', description: 'Watch', author: OWNER.publisher, supported_platforms: [] },
  variables: {}, prefetch_steps: [],
  event_triggers: [{ event: 'record.*', filter: { kind: 'job' } }],
  steps: [], output: { render: [] }, chat_exposed: false,
} as unknown as RecipeDefinition;

describe('D-410 ruling 23, step 23b — a Records row\'s watcher runs are knots of the row\'s workflow', () => {
  let db: Database.Database;
  let store: RecordsStore;
  let workflows: WorkflowStore;
  let stops: Array<() => Promise<void> | void>;
  let joined: string[];

  beforeEach(async () => {
    run.minted = [];
    run.requests = [];
    stops = [];
    joined = [];
    db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    store = createRecordsStore(db, { now: (() => { let time = 1_000; return () => time++; })() });
    workflows = createWorkflowStore(db);
    const subscribers = deriveRecordsSubscriberBindings(OWNER, [{ recipe: watcher, publisher_id: OWNER.publisher,
      recipe_digest: await canonicalHash(watcher) }], GRANT);
    store.installNamespace({
      owner: OWNER, version: 1, storage_schema_hash: STORAGE, declaration_hash: DECLARATION, artifact_digest: 'artifact',
      schema, bindings: { create: binding('create'), update: binding('update') },
      subscriber_digest: subscribers.digest, subscribers: subscribers.bindings,
      expected_state_generation: store.getNamespace(OWNER)?.state_generation,
    });
  });
  afterEach(async () => {
    await Promise.all(stops.map((stop) => stop()));
    db.close();
  });

  const compose = async () => {
    const packSlug = await recordsCatalogSlug(OWNER);
    const dishStore = createDishStore(db);
    // The watcher's recipe has a main dish of its own: its runs, which name no dish, live there.
    dishStore.set({ dish_id: 'dsh_watch', recipe_id: watcher.recipe_id, publisher_id: OWNER.publisher, name: '',
      is_default: true, config_overlay: {}, enabled: true, created_at: 1 });
    composeRecordsOutbox({
      recordsStore: store,
      recipeStore: {
        getStored: (recipe_id: string) => (recipe_id === watcher.recipe_id
          ? { recipe_id, publisher_id: OWNER.publisher, recipe_json: JSON.stringify(watcher), pack_slug: packSlug } : null),
        get: (recipe_id: string) => (recipe_id === watcher.recipe_id ? watcher : null),
      } as never,
      contractStore: { scan: () => [{ segments: [GRANT.installed_pack_id, GRANT.ingredient_id, GRANT.connection_name, 'read'],
        value: { allowed: true } }] } as never,
      // Step 23d — and each join announced, for a newer version's replacement.
      executeDeps: { workflows, dishStore, dishGroupStore: createDishGroupStore(db),
        workflowStates: { knotJoined: async (knot: { chain_id: string }) => { joined.push(knot.chain_id); return []; } } } as never,
      backgroundServices: { register: (entry: { stop: () => Promise<void> | void }) => { stops.push(entry.stop); } } as unknown as BackgroundServiceRegistry,
      intervalMs: 60_000,
    });
  };

  it('the row\'s creation starts its workflow; its change is a new branch of the same one; another row has its own', async () => {
    store.execute({ binding: binding('create'), args: { id: 'job-a', values: { title: 'Paint' } }, principal: 'owner' });
    await compose();
    await vi.waitFor(() => expect(run.minted).toHaveLength(1));
    const first = workflows.knotOf('run-1')!;
    expect(workflows.get(first.workflow_id)).toMatchObject({ entry: 'record', container: 'dish:dsh_watch',
      record: { kind: 'records', publisher: OWNER.publisher, pack_slug: OWNER.pack_slug, entity: 'job', id: 'job-a' } });
    expect(first).toMatchObject({ branch_id: 'run-1', recipe_id: 'watch-job' });
    // A run that names no dish keeps none on its knot.
    expect(first.dish_id).toBeUndefined();

    await Promise.all(stops.splice(0).map((stop) => stop()));
    store.execute({ binding: binding('update'), args: { id: 'job-a', expected_version: 1, expected_revision: 0,
      set: { title: 'Paint the door' }, unset: [] }, principal: 'owner' });
    store.execute({ binding: binding('create'), args: { id: 'job-b', values: { title: 'Sand' } }, principal: 'owner' });
    await compose();
    await vi.waitFor(() => expect(run.minted).toHaveLength(3));
    const byRow = new Map(['run-2', 'run-3'].map((run_id) => {
      const knot = workflows.knotOf(run_id)!;
      const record = workflows.get(knot.workflow_id)?.record as { id: string } | undefined;
      return [record?.id, knot] as const;
    }));
    expect(byRow.get('job-a')).toMatchObject({ workflow_id: first.workflow_id });
    expect(byRow.get('job-a')?.branch_id).not.toBe('run-1');
    expect(byRow.get('job-b')?.workflow_id).not.toBe(first.workflow_id);
    expect(joined).toEqual(['run-1', 'run-2', 'run-3']);
    // Step 23d — what the first run was given, kept for a replay: the watcher's event as the run had it.
    expect(first.given?.event).toMatchObject({ type: 'record.created', pack_ref: `${OWNER.publisher}/${OWNER.pack_slug}`,
      kind: 'job', id: 'job-a' });
    // D-416 §3 — the run is read as a records watcher's by its kind, and every field of its event is one D-416 reads as
    // Recued's: a field added to the event is named there, or it carries.
    const started = run.requests[0] as { execution_source?: { event_kind?: string }; context?: { event?: object } };
    expect(started.execution_source?.event_kind).toBe(RECORDS_OUTBOX_EVENT_KIND);
    expect(Object.keys(started.context?.event ?? {})).toContain('id');
    expect(Object.keys(started.context?.event ?? {}).filter((field) => !RECORDS_WATCHER_RECUED_EVENT_PATHS.includes(field)))
      .toEqual([]);
  });
});
