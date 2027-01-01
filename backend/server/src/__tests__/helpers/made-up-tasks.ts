/** A connection whose app and pack are made up: "To do". Everything of Recued's is real: the stores, the wiring at start, the
 *  housekeeping task that reads the tasks. Only the app's own answers are given here. */
import Database from 'better-sqlite3';
import { afterEach } from 'vitest';

import type { IngredientManifest, Task } from '@recued/contracts';

import { getHousekeepingTask } from '../../housekeeping/registry.js';
import type { SourceMirrorFetchDeps } from '../../source-mirror/fetch.js';
import { createConnectionStore } from '../../storage/connection-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../../storage/work-entity-store.js';
import {
  createWorkEntitySourceMirrorStore,
  createWorkEntitySourceSyncStateStore,
  ensureWorkEntitySourceSyncStateSchema,
} from '../../storage/work-entity-source-mirror.js';
import {
  resolveWorkEntitySourceBinding,
  wireWorkEntitySourceBoot,
  type KernelWorkEntitySourceDeclaration,
} from '../../work-entity-source-boot.js';
import { createWorkEntityDispatchers } from '../../work-entity-ingredients.js';
import { createWorkEntityResolver } from '../../work-entity-resolver.js';
import { wireWorkEntitySourceSync, workEntitySourceSyncTaskId } from '../../work-entity-source-sync.js';
import { createWorkEntitySourceWriteExecutor, type WorkEntityTargetedReadDeps } from '../../work-entity-write-executor.js';

export const NOW = Date.UTC(2026, 11, 29, 9), MINUTE = 60_000, HOUR = 60 * MINUTE;
export const CONNECTION = 'acme';
export const iso = (at: number): string => new Date(at).toISOString();

type Declaration = KernelWorkEntitySourceDeclaration;
export const source = (pack: string, over: Partial<Declaration> = {}): Declaration => ({
  kind: 'task',
  source_id_template: `${pack}.\${connection_id}.task`,
  source_label_template: `${pack} (\${connection_name})`,
  source_kind: 'connection',
  remote: { entity: 'task', id: 'id', version: { kind: 'updated_at', field: 'changed' }, hash_fields: ['title', 'state'] },
  ops: { list: 'task.list', read: 'task.read', update: 'task.update' },
  op_bindings: { read: { id_arg: 'id' }, update: { id_arg: 'id' } },
  sync: { mode: 'read_write', depth: 'meta', tombstones: 'none', list_scope: 'filtered', stale_after_ms: 6 * HOUR },
  read_resolution: {
    default: 'local_rich_meta',
    remote_when: ['write_preflight'],
    wild_query: { remote_fanout: 'bounded_targeted', max_sources: 1, max_remote_records: 10, on_exceeds_cap: 'ask_to_narrow' },
  },
  projection: { canonical: { title: 'title', state: 'state', due_at: 'due', completed_at: 'finished' } },
  writable_fields: ['title', 'state'],
  write_policy: { conditional_write: 'none', stale_write: 'manual_merge', field_conflicts: 'manual_merge' },
  ...over,
} as Declaration);

const OPS = { 'task.list': 'read', 'task.read': 'read', 'task.update': 'write' } as const;
export const pack = (slug: string, sources?: Declaration[], api: Record<string, unknown> = {}): IngredientManifest => ({
  slug, name: slug, version: 1, input: {}, output: {},
  operations: Object.fromEntries(Object.entries(OPS).map(([key, risk_tier]) => [key, { operation_id: key, risk_tier, result_path: 'found' }])),
  surfaces: { api },
  ...(sources !== undefined ? { work_entity_sources: sources } : {}),
}) as unknown as IngredientManifest;

export const TODO = pack('todo', [source('todo')]);

export type Row = Record<string, unknown> & { id: string };
export const task = (id: string, over: Partial<Row> = {}): Row => ({ id, title: `Task ${id}`, state: 'open', changed: iso(NOW - 48 * HOUR), ...over });
export const refused = (code: string, details: Record<string, unknown> = { refused: true }): Error =>
  Object.assign(new Error(`the app said ${code}`), { code, details });

let close = (): void => {};
afterEach(() => { close(); close = () => {}; });

/** One connection with one pack. `app` is what the app holds. */
export const worldOf = (own: IngredientManifest) => {
  const db = new Database(':memory:');
  ensureWorkEntitySchema(db);
  ensureWorkEntitySourceSyncStateSchema(db);
  const store = createWorkEntityStore(db), connectionStore = createConnectionStore(db);
  const mirror = createWorkEntitySourceMirrorStore(db, store), syncState = createWorkEntitySourceSyncStateStore(db);
  connectionStore.upsert({
    kind: 'api', name: CONNECTION, display_name: 'Acme', config_json: JSON.stringify({ vendor: 'made_up' }),
    auth_ciphertext: 'made up', enrolled_at: NOW, updated_at: NOW,
  });
  let at = NOW;
  const app = {
    /** What the list shows, and what a task's ID opens. */
    list: [] as Row[],
    byId: new Map<string, Row>(),
    complete: true,
    fail: (_op: string, _id?: string): Error | undefined => undefined,
  };
  const asked: Array<{ op: string; id?: string }> = [];
  const fetchDeps = {
    executorConfig: { manifests: { get: (slug: string) => (slug === own.slug ? own : null) } },
    profiles: {
      get: () => ({ catalog_slug: own.slug, allowed_operations: Object.keys(OPS) }),
    },
    buildExecutor: () => async () => { throw new Error('not asked here'); },
    invokeCatalogOperation: async (ctx: { onGatewayCall: (event: unknown) => void }, _manifest: unknown, _slug: string, input: { operation: string; args: { id?: string } }) => {
      const { operation: op, args: { id } } = input;
      asked.push({ op, ...(id !== undefined ? { id } : {}) });
      const failure = app.fail(op, id);
      if (failure !== undefined) throw failure;
      if (op === 'task.list') {
        ctx.onGatewayCall({ outcome: 'ok', pages_fetched: 1, truncated: !app.complete });
        return { result: { found: app.list } };
      }
      const found = app.byId.get(id!);
      if (found === undefined) throw refused('API_NOT_FOUND');
      if (op === 'task.update') {
        const fields = Object.entries(input.args).flatMap(([key, value]) => (key.startsWith('body.') ? [[key.slice('body.'.length), value]] : []));
        Object.assign(found, Object.fromEntries(fields), { changed: iso(at) });
      }
      return { result: { found } };
    },
  } as unknown as SourceMirrorFetchDeps;
  const resolveCatalogManifest = () => own;
  wireWorkEntitySourceBoot({ connectionStore, store, syncState, resolveCatalogManifest, now: () => at });
  wireWorkEntitySourceSync({ connectionStore, fetchDeps, mirror, syncState, resolveCatalogManifest });
  close = () => { connectionStore.delete('api', CONNECTION); db.close(); };
  const targeted = {
    fetchDeps,
    resolveDeclaration: (id) => {
      const binding = resolveWorkEntitySourceBinding(connectionStore, id, resolveCatalogManifest);
      return binding && { declaration: binding.desired.declaration, connection_name: binding.row.name };
    },
  } satisfies WorkEntityTargetedReadDeps;
  return {
    db, store, app, asked,
    later: (ms: number) => { at += ms; },
    /** A change made in Recued, by its owner. `done` alone ticks it off. */
    change: async (id: string, input: { title?: string; state?: string; done?: true }) => {
      const executor = createWorkEntitySourceWriteExecutor({ ...targeted, mirror, store, now: () => at });
      const dispatchers = createWorkEntityDispatchers({ store, resolver: createWorkEntityResolver(store), getWriteExecutor: () => executor, now: () => at });
      const here = mirror.getBySourceIdentity('task', `todo.${CONNECTION}.task`, id)!.id;
      return (await (input.done ? dispatchers.taskMarkDone({ id: here }) : dispatchers.taskUpdate({ id: here, ...input }))).task;
    },
    /** One turn of housekeeping for one source of tasks. */
    read: async (slug = 'todo') => {
      const step = getHousekeepingTask(workEntitySourceSyncTaskId(`${slug}.${CONNECTION}.task`))!.step;
      asked.length = 0;
      return step({ db, now: () => at } as never, { kind: 'complete' }, MINUTE);
    },
    get: (id: string, slug = 'todo') => mirror.getBySourceIdentity('task', `${slug}.${CONNECTION}.task`, id) as Task | null,
    state: (slug = 'todo') => syncState.get(`${slug}.${CONNECTION}.task`)!,
  };
};
export const idsAsked = (w: ReturnType<typeof worldOf>) => w.asked.flatMap(({ id }) => id ?? []);
