import { NoteEditConflictError, noteEditRevision } from './note-edit-revision.js';
import { handleWorkEntityLinkedFrom } from './work-entity-linked-from.js';
/** D-174 #22 — rpc handlers for `work_entity.{list,get,upsert,delete}`.
 *
 *  The webclient Data route's warehouse-CRUD surface over the four
 *  own-it work-entity kinds (task / note / commitment / project). Thin
 *  handlers over the EXISTING substrate — no storage logic is
 *  duplicated:
 *    - `list` / `get` read through the `WorkEntityResolver` (the same
 *      polymorphic + validity-filtered read path recipe-side
 *      `data.<kind>.*` reads use) + the store for the filter-matched
 *      total.
 *    - `upsert` / `delete` route by `(kind, id-presence)` to the
 *      `createWorkEntityDispatchers` create/update/delete slots so every
 *      write fans `emitWorkEntityEvent` (+ enrichment cascade) — the
 *      SAME emitting path the recipe / MCP ingredient channel uses, so
 *      reactive recipes + D-115 triggers + D-136 cascade fire uniformly.
 *
 *  Channel: local-UI / paired-client only. Mirrors `contact.*` exactly
 *  — registered-client gated by the WS-rpc bearer handshake; MCP-channel
 *  agents are on a separate server and reach work-entity writes ONLY
 *  through the gateway-gated ingredient catalog, never this rpc. The
 *  `work_entity.*` namespace is intentionally NOT in
 *  `MCP_RESERVED_RPC_PREFIXES` (matching base `contact.*` +
 *  `work_entity.source.*`): the MCP catalog is a closed `recued_*`
 *  allowlist, so an rpc method name can never bridge onto it.
 *
 *  Spec: D-174 D11 + D-145 § A.1 / A.2. */

import {
  RpcError,
  AssetValidationError,
  RECUED_BUILTIN_SOURCE_ID,
  readTaskRepeatOptions,
  type TaskRepeatChangeRequest,
  WORK_ENTITY_KIND_SET,
  type Commitment,
  type ExecutionSource,
  type HandlerSlice,
  type Task,
  type ServerRpcRegistry,
  type WorkEntity,
  type WorkEntityEdge,
  type WorkEntityEdgeView,
  type WorkEntityKind,
  type WorkEntityListRpcRequest,
  type WorkEntityListRpcResponse,
  type WorkEntityGetRpcRequest,
  type WorkEntityGetRpcResponse,
  type WorkEntityUpsertRpcRequest,
  type WorkEntityUpsertRpcResponse,
  type WorkEntityTaskMarkDoneRpcRequest,
  type WorkEntityTaskMarkDoneRpcResponse,
  type WorkEntityDeleteRpcRequest,
  type WorkEntityDeleteRpcResponse,
} from '@recued/contracts';

import type { WsClient } from './ws-server.js';
import { handleWorkEntitySearch } from './work-entity-search.js';
import { handleWorkEntityProjectAttention } from './work-entity-project-attention.js';
import { handleWorkEntityProjectItems } from './work-entity-project-items.js';
import { createProjectCopy, readProjectCopySource } from './work-entity-project-copy.js';
import { commitmentCounterparties } from './work-entity-contact-labels.js';
import {
  SourceRegistrationError,
  WorkEntityValidationError,
  type WorkEntityListQuery,
  type WorkEntityStore,
} from './storage/work-entity-store.js';
import type { WorkEntityEdgeStore } from './storage/work-entity-edge-store.js';
import { readThroughSourceIds } from './work-entity-read-resolution.js';
import {
  WorkEntityResolverError,
  type WorkEntityResolver,
} from './work-entity-resolver.js';
import {
  CommitmentLifecycleError,
  RenewalDateRequiredError,
  WorkEntityContainerPickRequiredError,
  WorkEntityNotFoundError,
  WorkEntityWriteCapabilityError,
  type createWorkEntityDispatchers,
} from './work-entity-ingredients.js';

type WorkEntityDispatchers = ReturnType<typeof createWorkEntityDispatchers>;

export interface WorkEntityCrudRpcDeps {
  refundCredits?: import('./refund-credits-service.js').RefundCreditsService;
  /** Read path for `list` count + (via the resolver below) the rows. */
  store: WorkEntityStore;
  /** The owner's zone: a DATE-ONLY due's day is read in it by the Tasks
   *  filter (overdue once that day is over). Absent ⇒ UTC. */
  timeZone?: () => string;
  /** Read clock, injectable for deterministic attention windows. */
  now?: () => number;
  /** Validity-filtered polymorphic reads (the recipe-side read path). */
  resolver: WorkEntityResolver;
  /** Event-emitting write path — the SAME dispatcher instance the
   *  engine/ingredient channel uses (wired with the warehouse bus +
   *  enrichment cascade at boot), so pair-RPC writes fan the canonical
   *  warehouse events. */
  dispatchers: WorkEntityDispatchers;
  /** Stored reads only. Incoming links never fetch from a provider. */
  sourceRecords?: {
    get(platform: 'mail' | 'calendar', slug: string, id: string): import('@recued/contracts').CollectionRecord | null;
    getIncarnation(platform: 'mail' | 'calendar', slug: string): string | null;
    linkedCalendar?: (target: import('@recued/contracts').SavedWorkAddress, limit: number, offset: number) => import('@recued/contracts').LinkedCalendarPage;
  };
  /** D-192 P5 — work-graph edges: `get` responses carry the row's live
   *  relationship edges when wired. Optional (older composition / no
   *  edge substrate → the field stays absent). */
  edges?: Pick<WorkEntityEdgeStore, 'listByOwner'>;
  /** D-192 P5 — the D-138 `contact_id → survivor` forward-resolver for
   *  contact-edge display (the reader's two-hop resolve: a merge
   *  loser's edge surfaces the SURVIVOR's identity). */
  contactDisplay?: {
    getByContactIdResolved(
      contact_id: string,
    ): { contact_id?: string; name?: string; email: string } | null;
    /** Optional on display-only adapters; the native store supplies these for
     * merge-aware incoming links without provider reads or extra composition. */
    get?: import('./storage/contact-store.js').ContactStore['get'];
    resolveCanonicalEmail?: import('./storage/contact-store.js').ContactStore['resolveCanonicalEmail'];
    resolvedContactIds?: import('./storage/contact-store.js').ContactStore['resolvedContactIds'];
    addressSet?: import('./storage/contact-store.js').ContactStore['addressSet'];

  };
}

/** Project one stored edge into the read-surface view. Contact edges
 *  forward-resolve at READ time — the stored `contact_id` may be a
 *  D-138 merge loser; the view carries the survivor's id + display
 *  identity so the graph converges without rewriting stored edges. */
const edgeToView = (
  edge: WorkEntityEdge,
  contactDisplay: WorkEntityCrudRpcDeps['contactDisplay'],
): WorkEntityEdgeView => {
  const view: WorkEntityEdgeView = {
    local_field: edge.local_field,
    target_kind: edge.target_kind,
    resolved: edge.target_local_id !== undefined,
    ...(edge.target_local_id !== undefined ? { target_local_id: edge.target_local_id } : {}),
    ...(edge.target_remote_entity !== undefined
      ? { target_remote_entity: edge.target_remote_entity }
      : {}),
    ...(edge.target_remote_id !== undefined ? { target_remote_id: edge.target_remote_id } : {}),
  };
  if (
    edge.target_kind === 'contact'
    && edge.target_local_id !== undefined
    && contactDisplay !== undefined
  ) {
    const survivor = contactDisplay.getByContactIdResolved(edge.target_local_id);
    if (survivor !== null) {
      if (survivor.contact_id !== undefined) view.target_local_id = survivor.contact_id;
      view.target_display =
        survivor.name !== undefined && survivor.name.length > 0
          ? survivor.name
          : survivor.email;
    }
  }
  return view;
};

/** Translate a typed substrate error into the rpc surface's
 *  `bad_request` / `not_found` shape. Unknown errors propagate so test
 *  failures surface cleanly. */
const mapCrudError = (method: string, err: unknown): never => {
  if (err instanceof NoteEditConflictError) throw new RpcError('conflict', err.message);
  if (err instanceof WorkEntityNotFoundError) {
    throw new RpcError('not_found', `${method}: ${err.message}`);
  }
  if (err instanceof WorkEntityResolverError) {
    if (err.code === 'unknown_source') {
      throw new RpcError('not_found', `${method}: ${err.message}`);
    }
    throw new RpcError('bad_request', `${method}: ${err.message}`);
  }
  // D-192 Slice 6a — an ambiguous container dependency: surface the choice set so
  // an agent can re-issue the create with the container selected (Slice 6b replaces
  // this with a D-158 notification.ask at the chat boundary).
  if (err instanceof WorkEntityContainerPickRequiredError) {
    throw new RpcError('bad_request', `${method}: ${err.message}`, 400, method, {
      reason: 'container_pick_required',
      dependency_ref: err.dependency_ref,
      options: err.options,
      can_create: err.can_create,
    });
  }
  // D-325 §15.7 (2026-10-24) — Today, Data and Yours show this message as it is: it says
  // what to do instead, so it carries no method prefix.
  if (err instanceof RenewalDateRequiredError) {
    throw new RpcError('bad_request', err.message, 400, method, {
      reason: 'renewal_date_required',
      commitment_id: err.commitment_id,
    });
  }
  if (
    err instanceof WorkEntityWriteCapabilityError
    || err instanceof CommitmentLifecycleError
    || err instanceof WorkEntityValidationError
    || err instanceof AssetValidationError
  ) {
    throw new RpcError('bad_request', `${method}: ${err.message}`);
  }
  if (err instanceof SourceRegistrationError) {
    if (/not registered/i.test(err.message)) {
      throw new RpcError('not_found', `${method}: ${err.message}`);
    }
    throw new RpcError('bad_request', `${method}: ${err.message}`);
  }
  throw err;
};

/** Serialize paired task edits through the read/dispatch/write cycle. The
 * canonical dispatcher may await a provider, so reading before that wait in
 * two RPCs could otherwise restore old fields or emit completion twice. */
const taskMutations = new WeakMap<WorkEntityStore, Map<string, Promise<void>>>();
const commitmentMutations = new WeakMap<WorkEntityStore, Map<string, Promise<void>>>();
const withEntityMutation = async <T>(mutations: WeakMap<WorkEntityStore, Map<string, Promise<void>>>, store: WorkEntityStore, id: string, mutate: () => Promise<T>): Promise<T> => {
  let pending = mutations.get(store);
  if (!pending) { pending = new Map(); mutations.set(store, pending); }
  const result = (pending.get(id) ?? Promise.resolve()).then(mutate);
  const settled = result.then(() => {}, () => {});
  pending.set(id, settled);
  try { return await result; }
  finally { if (pending.get(id) === settled) pending.delete(id); }
};

const withTaskMutation = <T>(store: WorkEntityStore, id: string, mutate: () => Promise<T>): Promise<T> =>
  withEntityMutation(taskMutations, store, id, mutate);

const taskEntity = (store: WorkEntityStore, task: Task): Extract<WorkEntity, { _kind: 'task' }> => {
  const repeat = task.source_id === RECUED_BUILTIN_SOURCE_ID('task') ? store.taskRepeats.read(task.id) : null;
  return { _kind: 'task', ...task, ...(repeat ? { repeat_series: repeat } : {}) };
};

/** ⛔⛔ THE COMPLETION GUARD FOR THE SURFACES THAT ARE NOT THE RPC — the chat
 *  Tier-1 `work.update` tool and the kernel `task-mark-done` ingredient (every
 *  recipe). Both used to hold `dispatchers.taskMarkDone` directly, which is a
 *  RAW write: no serialisation against a concurrent edit, and a repeat
 *  completion RE-STAMPS `completed_at` (measured — two calls, two different
 *  times). `handleWorkEntityTaskMarkDone` below has guarded the rpc since the
 *  mark-done rpc shipped; these two predate it and were never brought across.
 *
 *  🔑 IT LIVES HERE SO THE `taskMutations` MAP IS THE SAME ONE. The lock is a
 *  WeakMap keyed on the store, so a chat completion, a recipe completion and the
 *  webclient's Today toggle serialise against EACH OTHER — a second map would
 *  look identical and serialise nothing across surfaces.
 *
 *  ⛔ IT IS DELIBERATELY NOT `handleWorkEntityTaskMarkDone`, AND THAT IS NOT AN
 *  OVERSIGHT. That handler is the rpc DOOR: it rejects anything but `{id, done}`
 *  with a boolean `done`, and refuses a non-`live` row or a read-through Source.
 *  The shipped `task-mark-done` ingredient contract is wider on both counts —
 *  `done` is optional and defaults to true, `completed_at` is an accepted input
 *  (`kernel-manifests.ts`), and a qualified id addressing a read-through Source
 *  is the documented `work.search` → complete flow. Routing recipes through the
 *  door would refuse all three. So the DOOR's policy stays at the door; what is
 *  shared is the guard the two surfaces were actually missing.
 *
 *  ⚠ The write-capability refusal is NOT duplicated here on purpose: the
 *  dispatcher already throws `WorkEntityWriteCapabilityError` for a
 *  non-write-capable Source (measured), so repeating it would only add a second
 *  place to keep in step. */
export const guardTaskMarkDone = async (
  deps: Pick<WorkEntityCrudRpcDeps, 'store' | 'dispatchers'>,
  input: { id: string; done?: boolean; completed_at?: number },
): Promise<{ task: Task }> => {
  // No local row under this id ⇒ it is a qualified id naming a read-through
  // Source, and the dispatcher projects the write onto the vendor. There is
  // nothing local to lock or to compare against, and inventing a guard for a
  // row that does not exist here would refuse the flow outright.
  if (deps.store.readTask(input.id) === null) {
    return deps.dispatchers.taskMarkDone(input);
  }
  // The ingredient's documented default: `task-mark-done` with only an id means
  // done. Comparing against `input.done` directly would treat the common recipe
  // call as `undefined !== false` on one side and never match on the other.
  const done = input.done !== false;
  return withTaskMutation(deps.store, input.id, async () => {
    // Re-read INSIDE the lock: the caller's snapshot can be old, and a
    // concurrent completion may have landed while we queued.
    const current = deps.store.readTask(input.id);
    // A retry after a lost response must retain the original completion time.
    // Pending vendor writes still need their normal retry path.
    if (current !== null && current.done === done && !current.pending_write) {
      return { task: current };
    }
    return deps.dispatchers.taskMarkDone(input);
  });
};

/** The kernel dispatcher table is built by spreading the raw work-entity
 *  dispatcher set, so the `task-mark-done` ingredient — the path EVERY recipe
 *  takes — held the unguarded `taskMarkDone`. Swap in the guarded one at that
 *  seam. The raw set is left untouched for `handleWorkEntityTaskMarkDone`, which
 *  takes the same lock itself; guarding the shared set instead would make the
 *  rpc wait on a lock it is already holding. */
export const withGuardedTaskMarkDone = (
  dispatchers: WorkEntityDispatchers | undefined,
  store: WorkEntityStore | undefined,
): WorkEntityDispatchers | undefined => {
  if (dispatchers === undefined || store === undefined) return dispatchers;
  return {
    ...dispatchers,
    taskMarkDone: (input) => guardTaskMarkDone({ store, dispatchers }, input),
  };
};

const requireWritableStoredTask = (
  deps: WorkEntityCrudRpcDeps, id: string,
): Extract<WorkEntity, { _kind: 'task' }> => {
  const entity = deps.resolver.readEntity('task', id);
  if (!entity || entity._kind !== 'task') throw new WorkEntityNotFoundError('task', id);
  const source = deps.store.getSource(entity.source_id);
  if (entity.sync_state !== 'live' || source?.top_tier_kind !== 'task'
    || !source.write_capable || source.sync_posture === 'read_through') {
    throw new WorkEntityWriteCapabilityError(entity.source_id, 'task');
  }
  return entity;
};

/** Require a registered paired client. A connection that hasn't
 *  completed the pairing register handshake has `instance_id === null`;
 *  reject it so an unregistered / pre-register (or legacy raw-bearer) WS
 *  caller can neither read nor mutate work entities through this local-UI
 *  surface. Mirrors `account-binding-handler.ts`'s registered-client gate
 *  (the dispatch's "registered-client gated" requirement) — applied to
 *  reads too, so the warehouse stays a registered-local-UI surface. */
const requireRegisteredClient = (client: WsClient): void => {
  if (!client.instance_id) {
    throw new RpcError(
      'unauthorized',
      'work_entity rpc requires a registered paired client',
      401,
    );
  }
};

/** D-192 baseline-admission (S2b follow-on) — the OWNER's `(user, user_self)` HID
 *  ExecutionSource for a paired-client `work_entity.upsert`. A registered paired client
 *  is the owner (pairing is owner-only via the recovery key), acting through their own
 *  local UI — the D-153 `(user, user_self)` cell: contract-free, so the S2 admission
 *  admits their direct vendor create under full permission (an owner-AI revoke, which
 *  keys on the `chat`/`messenger` channel, does NOT reach this direct HID). Mirrors
 *  `execute-handler.ts`'s `buildRpcUserExecutionSource` (the same webclient-rpc source the
 *  `execute` method builds); duplicated locally to keep this focused rpc handler off the
 *  engine module. Built ONLY after `requireRegisteredClient` gates the caller. NB: if
 *  non-owner delegated pairing ever ships, a delegated client must resolve to
 *  `contracted_user`, not `user_self` — revisit here. */
const buildOwnerHidSource = (client: WsClient): ExecutionSource => ({
  channel: 'user',
  actor: 'user_self',
  user_id: client.user_id ?? 'local',
  client_token_id: client.client_token_id ?? client.instance_id ?? 'unregistered',
});

/** Guard + narrow the `kind` discriminator to a known own-it kind. */
const requireKind = (method: string, kind: unknown): WorkEntityKind => {
  if (
    typeof kind !== 'string'
    || !WORK_ENTITY_KIND_SET.has(kind as WorkEntityKind)
  ) {
    throw new RpcError(
      'bad_request',
      `${method}: unknown work entity kind '${String(kind)}'`,
    );
  }
  return kind as WorkEntityKind;
};

/** Require a non-empty string id. */
const requireId = (method: string, id: unknown): string => {
  if (typeof id !== 'string' || id.length === 0) {
    throw new RpcError('bad_request', `${method}: id is required`);
  }
  return id;
};

/** Decide create vs update from the wire payload's `id`, validating it
 *  when present. `id` absent / undefined / null → create; a non-empty
 *  string → update; a present-but-malformed `id` (empty string, number,
 *  object, …) → `bad_request` rather than silently falling through to a
 *  create (which would duplicate a row + emit `created` instead of
 *  `updated`, fooling reactive consumers). */
const upsertMode = (
  method: string,
  args: WorkEntityUpsertRpcRequest,
): 'create' | 'update' => {
  const id = (args as { id?: unknown }).id;
  if (id === undefined || id === null) return 'create';
  if (typeof id !== 'string' || id.length === 0) {
    throw new RpcError(
      'bad_request',
      `${method}: id must be a non-empty string when provided`,
    );
  }
  return 'update';
};

export const handleWorkEntityList = async (
  deps: WorkEntityCrudRpcDeps,
  args: WorkEntityListRpcRequest,
): Promise<WorkEntityListRpcResponse> => {
  const kind = requireKind('work_entity.list', args.kind);
  if (
    (kind !== 'booking' && args.booking_lifecycle_states !== undefined)
    || (kind !== 'booking' && kind !== 'task' && kind !== 'asset' && kind !== 'commitment' && args.search !== undefined)
    || (kind !== 'task' && args.task_filter !== undefined)
    || (kind !== 'commitment' && args.commitment_filter !== undefined)
  ) {
    throw new RpcError(
      'bad_request',
      'work_entity.list: search requires tasks, bookings, assets or commitments; task_filter requires tasks; commitment_filter requires commitments; booking_lifecycle_states requires bookings',
    );
  }
  // Build the store-layer query from the wire request. The resolver
  // applies the default `live` + `stale_unreachable`
  // filters; `count` reuses the same filters but drops limit/offset.
  const filters: WorkEntityListQuery = {};
  if (args.source_id !== undefined) filters.source_id = args.source_id;
  if (args.sync_states !== undefined) filters.sync_states = args.sync_states;
  if (args.include_deleted !== undefined) filters.include_deleted = args.include_deleted;
  if (args.search !== undefined) filters.search = args.search;
  if (args.commitment_filter !== undefined) filters.commitment_filter = args.commitment_filter;
  if (args.task_filter !== undefined) {
    filters.task_filter = args.task_filter;
    const zone = deps.timeZone?.();
    if (zone !== undefined) filters.time_zone = zone;
  }
  if (kind === 'booking' && args.booking_lifecycle_states !== undefined) {
    filters.booking_lifecycle_states = args.booking_lifecycle_states;
  }
  try {
    // A read_through Source materializes no canonical rows. Scoping the list
    // to one cannot be answered here, and an empty list would read as "no
    // records" — the freshness block below still reports the Source as
    // present, so the two halves would contradict each other.
    const readThrough = readThroughSourceIds(deps.store.listSources());
    if (args.source_id !== undefined && readThrough.has(args.source_id)) {
      throw new RpcError(
        'bad_request',
        `work_entity.list: source '${args.source_id}' is read_through and keeps no local rows — `
          + 'it is read on demand through its provider operations, not the canonical tables',
      );
    }
    // Defensive residue filter, matching `work.search` and the recipe-callable
    // list: an interrupted posture migration must never serve rows the
    // declaration says do not exist. `total` stays on the same basis.
    // Excluding after LIMIT would leave short pages and count hidden residue
    // on later pages. Both SQL reads must use exactly the same visibility scope.
    if (readThrough.size > 0) filters.excluded_source_ids = [...readThrough];
    const listQuery: WorkEntityListQuery = { ...filters };
    if (args.limit !== undefined) listQuery.limit = args.limit;
    if (args.offset !== undefined) listQuery.offset = args.offset;
    const entities = deps.resolver.listByKind(kind, listQuery);
    const total = deps.store.countByKind(kind, filters);
    // D-192 read resolution — per-Source freshness for the query's
    // scope (same filter composition as the rows), so the client
    // renders staleness honestly (a poll mirror may trail the vendor).
    // Null = no sync substrate wired → field omitted; an EMPTY verdict
    // set on a wired server is carried as `[]` so the two stay
    // distinguishable on the wire (codex fold).
    const source_freshness = deps.resolver.sourceFreshness(kind, {
      ...(args.source_id !== undefined ? { source_id: args.source_id } : {}),
    });
    return {
      entities,
      total,
      ...(kind === 'commitment' ? { counterparty_labels: commitmentCounterparties(entities, deps.contactDisplay) } : {}),
      ...(source_freshness !== null ? { source_freshness } : {}),
    };
  } catch (err) {
    return mapCrudError('work_entity.list', err);
  }
};

export const handleWorkEntityGet = async (
  deps: WorkEntityCrudRpcDeps,
  args: WorkEntityGetRpcRequest,
): Promise<WorkEntityGetRpcResponse> => {
  const kind = requireKind('work_entity.get', args.kind);
  const id = requireId('work_entity.get', args.id);
  try {
    let entity = deps.resolver.readEntity(kind, id);
    if (entity === null && kind === 'task' && args.include_task_repeat_history === true) {
      const task = deps.store.readTask(id);
      if (task?.source_id === RECUED_BUILTIN_SOURCE_ID('task') && task.sync_state === 'tombstoned') {
        const historical = taskEntity(deps.store, task);
        if (historical.repeat_series) entity = historical;
      }
    }
    if (entity === null) return { entity };
    // D-192 read resolution — the row own Source verdict.
    const [source_freshness] = deps.resolver.sourceFreshness(kind, {
      source_id: entity.source_id,
    }) ?? [];
    // D-192 P5 — the row's live work-graph edges. Present (possibly
    // empty) whenever the substrate is wired and the kind carries
    // edges (`commitment` never syncs through this substrate); absent
    // otherwise — the source_freshness wire-distinguishability rule.
    const relationship_edges =
      deps.edges !== undefined
        ? deps.edges
            .listByOwner(kind, entity.id)
            .map((edge) => edgeToView(edge, deps.contactDisplay))
        : undefined;
    const booking_history =
      kind === 'booking'
      && entity._kind === 'booking'
      && entity.counterparty_contact_id !== undefined
        ? deps.store.getBookingHistory({
            counterparty_contact_id: entity.counterparty_contact_id,
            exclude_booking_id: entity.id,
            limit: 10,
          })
        : undefined;
    return {
      entity: entity._kind === 'task' && !entity.repeat_series ? taskEntity(deps.store, entity) : entity,
      ...(entity._kind === 'note' && deps.store.readNote(entity.id) ? { note_edit_revision: noteEditRevision(entity) } : {}),
      ...(kind === 'commitment' ? { counterparty_labels: commitmentCounterparties([entity], deps.contactDisplay) } : {}),
      ...(source_freshness !== undefined ? { source_freshness } : {}),
      ...(relationship_edges !== undefined ? { relationship_edges } : {}),
      ...(booking_history !== undefined ? { booking_history } : {}),
    };
  } catch (err) {
    return mapCrudError('work_entity.get', err);
  }
};

export const handleWorkEntityUpsert = async (
  deps: WorkEntityCrudRpcDeps,
  args: WorkEntityUpsertRpcRequest,
  /** D-192 baseline-admission (S2b follow-on) — the SERVER-DERIVED execution source of
   *  the acting client, built by the slice arrow from the authenticated paired client
   *  (never caller-supplied). A registered paired client is the OWNER (pairing is
   *  owner-only), so this is the owner's `(user, user_self)` HID source: contract-free →
   *  the S2 admission admits the direct-UI vendor create (owner = full permission). Absent
   *  (dbless / unit callers) ⇒ the create degrades on `'ask'` as before. */
  callerSource?: ExecutionSource,
): Promise<WorkEntityUpsertRpcResponse> => {
  const kind = requireKind('work_entity.upsert', (args as { kind?: unknown }).kind);
  const update = upsertMode('work_entity.upsert', args) === 'update';
  // D-192 6c.2c + baseline-admission (S2) — the vendor-write admission inputs are
  // ADAPTER/ENGINE-SET ONLY: `work_entity_write_preadmitted` (the create-plan re-run
  // flag) and `origin_execution_source` (the dispatch identity that drives the actor-aware
  // contract-grant admission). On the engine path they ride the kernel adapter's
  // `withCreateOrigin`, which strips any caller-supplied value. This direct wire rpc
  // bypasses that adapter, so a client could otherwise smuggle either — self-admitting a
  // vendor write past its `'ask'` gate (a forged flag) or spoofing a privileged actor (a
  // forged source). Strip BOTH forged inputs, then RE-ATTACH the trusted server-derived
  // `callerSource` (the owner's HID) for a CREATE, so the owner's direct-UI vendor create
  // admits under their full permission. The admission flag stays stripped (no wire source).
  const {
    work_entity_write_preadmitted: _forgedAdmission,
    origin_execution_source: _forgedSource,
    ...stripped
  } = args as WorkEntityUpsertRpcRequest & {
    work_entity_write_preadmitted?: unknown;
    origin_execution_source?: unknown;
  };
  // Create-only: the S2 admission is create-only, and the create dispatchers alone read
  // `origin_execution_source` (update/delete ignore it). Attaching on !update keeps the
  // update path byte-identical.
  const safeArgs =
    !update && callerSource !== undefined
      ? { ...stripped, origin_execution_source: callerSource }
      : stripped;
  try {
    switch (kind) {
      case 'asset': {
        const input = { ...safeArgs,
          ...(callerSource ? { source: { kind: 'owner' as const, ref: 'paired-owner' }, origin_execution_source: callerSource } : {}) };
        const { asset } = update
          ? await deps.dispatchers.assetUpdate(input as Parameters<WorkEntityDispatchers['assetUpdate']>[0])
          : await deps.dispatchers.assetCreate(input as Parameters<WorkEntityDispatchers['assetCreate']>[0]);
        return { entity: { _kind: 'asset', ...asset } };
      }
      case 'task': {
        const repeat = 'repeat' in safeArgs ? readTaskRepeatOptions(safeArgs.repeat) : undefined;
        if ('repeat' in safeArgs && !repeat)
          throw new RpcError('bad_request', 'Choose a weekly or monthly repeat and a time zone.', 400);
        const confirm = (task: Task) => {
          const entity = taskEntity(deps.store, task);
          if (repeat && (!entity.repeat_series || entity.repeat_series.frequency !== repeat.frequency
            || entity.repeat_series.mode !== repeat.mode || entity.repeat_series.time_zone !== repeat.time_zone))
            throw new RpcError('resource_changed', 'This save request already belongs to a different task or repeat schedule.', 409);
          return { entity };
        };
        if (update) {
          const input = safeArgs as Parameters<WorkEntityDispatchers['taskUpdate']>[0];
          return await withTaskMutation(deps.store, input.id, async () => {
            requireWritableStoredTask(deps, input.id);
            const { task } = await deps.dispatchers.taskUpdate(input);
            return confirm(task);
          });
        }
        const { task } = await deps.dispatchers.taskCreate(
          safeArgs as unknown as Parameters<WorkEntityDispatchers['taskCreate']>[0],
        );
        return confirm(task);
      }
      case 'note': {
        const { note } = update
          ? await deps.dispatchers.noteUpdate(
              safeArgs as unknown as Parameters<WorkEntityDispatchers['noteUpdate']>[0],
            )
          : await deps.dispatchers.noteCreate(
              safeArgs as unknown as Parameters<WorkEntityDispatchers['noteCreate']>[0],
            );
        return { entity: { _kind: 'note', ...note } satisfies WorkEntity };
      }
      case 'commitment': {
        const { commitment } = update
          ? await deps.dispatchers.commitmentUpdate(
              safeArgs as unknown as Parameters<WorkEntityDispatchers['commitmentUpdate']>[0],
            )
          : await deps.dispatchers.commitmentCreate(
              safeArgs as unknown as Parameters<WorkEntityDispatchers['commitmentCreate']>[0],
            );
        return { entity: { _kind: 'commitment', ...commitment } satisfies WorkEntity };
      }
      case 'project': {
        const { project } = update
          ? await deps.dispatchers.projectUpdate(
              safeArgs as unknown as Parameters<WorkEntityDispatchers['projectUpdate']>[0],
            )
          : await deps.dispatchers.projectCreate(
              safeArgs as unknown as Parameters<WorkEntityDispatchers['projectCreate']>[0],
            );
        return { entity: { _kind: 'project', ...project } satisfies WorkEntity };
      }
      case 'booking': {
        const { booking } = update
          ? await deps.dispatchers.bookingUpdate(
              safeArgs as unknown as Parameters<WorkEntityDispatchers['bookingUpdate']>[0],
            )
          : await deps.dispatchers.bookingCreate(
              safeArgs as unknown as Parameters<WorkEntityDispatchers['bookingCreate']>[0],
            );
        return { entity: { _kind: 'booking', ...booking } satisfies WorkEntity };
      }
    }
  } catch (err) {
    return mapCrudError('work_entity.upsert', err);
  }
};

export const handleWorkEntityDelete = async (
  deps: WorkEntityCrudRpcDeps,
  args: WorkEntityDeleteRpcRequest,
): Promise<WorkEntityDeleteRpcResponse> => {
  const kind = requireKind('work_entity.delete', args.kind);
  const id = requireId('work_entity.delete', args.id);
  const input: { id: string; tombstone?: boolean } = { id };
  if (args.tombstone !== undefined) input.tombstone = args.tombstone;
  try {
    switch (kind) {
      case 'asset': return await deps.dispatchers.assetDelete(input);
      case 'task':
        return await withTaskMutation(deps.store, id, () => deps.dispatchers.taskDelete(input));
      case 'note':
        return await deps.dispatchers.noteDelete(input);
      case 'commitment':
        return await deps.dispatchers.commitmentDelete(input);
      case 'project':
        return await deps.dispatchers.projectDelete(input);
      case 'booking':
        return await deps.dispatchers.bookingDelete(input);
    }
  } catch (err) {
    return mapCrudError('work_entity.delete', err);
  }
};

/** Do not route completion through upsert: it intentionally drops `done`.
 * Re-read the task and Source at dispatch, since the Today snapshot can be old. */
export const handleWorkEntityTaskMarkDone = async (
  deps: WorkEntityCrudRpcDeps,
  args: WorkEntityTaskMarkDoneRpcRequest,
): Promise<WorkEntityTaskMarkDoneRpcResponse> => {
  const method = 'work_entity.task.mark_done';
  const id = requireId(method, args?.id);
  if (typeof args.done !== 'boolean' || Object.keys(args).some(key => key !== 'id' && key !== 'done')) {
    throw new RpcError('bad_request', `${method}: provide only id and a boolean done value`, 400);
  }
  try {
    return await withTaskMutation(deps.store, id, async () => {
      const entity = requireWritableStoredTask(deps, id);
      // A retry after a lost response must retain the original completion
      // time. Pending vendor writes still need their normal retry path.
      if (entity.done === args.done && !entity.pending_write) return { entity: taskEntity(deps.store, entity) };
      const { task } = await deps.dispatchers.taskMarkDone({ id, done: args.done });
      return { entity: taskEntity(deps.store, task) };
    });
  } catch (error) {
    return mapCrudError(method, error);
  }
};

export const handleTaskRepeatChange = async (
  deps: WorkEntityCrudRpcDeps, args: TaskRepeatChangeRequest,
): Promise<{ entity: Extract<WorkEntity, { _kind: 'task' }> }> => {
  const id = requireId('work_entity.task.repeat.change', args?.id);
  if (!Number.isSafeInteger(args.expected_revision) || args.expected_revision < 1
    || (args.action !== 'pause' && args.action !== 'resume' && args.action !== 'skip')
    || Object.keys(args).some(key => key !== 'id' && key !== 'action' && key !== 'expected_revision'))
    throw new RpcError('bad_request', 'Choose a repeat action and the current revision.', 400);
  return withTaskMutation(deps.store, id, async () => {
    if (!deps.store.readTask(id)) throw new RpcError('not_found', 'This task occurrence is unavailable.', 404);
    const repeat_series = deps.dispatchers.taskRepeatChange({ ...args, id });
    const task = deps.store.readTask(id);
    if (!task) throw new RpcError('not_found', 'This task occurrence is unavailable.', 404);
    return { entity: { _kind: 'task', ...task, repeat_series } };
  });
};

/** Whether a commitment's Source can confirm a close of it: a local one, or one that writes
 *  back. A read-through Source's row is closed where it lives. */
export const commitmentSourceConfirmsClose = (store: WorkEntityStore, commitment: Commitment): boolean => {
  const source = store.getSource(commitment.source_id);
  return source !== null && source !== undefined && source.top_tier_kind === 'commitment' && source.write_capable
    && source.sync_posture !== 'read_through';
};
/** D-343 slice 1 — the lock a commitment's close takes, so the chat's close of a row queues
 *  behind Today's and the other way round. */
export const withCommitmentMutation = <T>(store: WorkEntityStore, id: string, mutate: () => Promise<T>): Promise<T> =>
  withEntityMutation(commitmentMutations, store, id, mutate);

/** A semantic close, shared by Today, Data and Yours. The server sets its time.
 * Same-state retries retain that first time and emit no second outcome. */
export const handleWorkEntityCommitmentClose = async (
  deps: WorkEntityCrudRpcDeps,
  args: { id: string },
  to: 'fulfilled' | 'cancelled',
  ownerAction = false,
): Promise<{ entity: Extract<WorkEntity, { _kind: 'commitment' }> }> => {
  const method = `work_entity.commitment.${to === 'fulfilled' ? 'fulfill' : 'cancel'}`;
  const id = requireId(method, args?.id);
  if (Object.keys(args).some(key => key !== 'id')) {
    throw new RpcError('bad_request', `${method}: provide only id`, 400);
  }
  try {
    return await withEntityMutation(commitmentMutations, deps.store, id, async () => {
      const current = deps.store.readCommitment(id);
      if (!current || current.deleted_at != null || current.sync_state !== 'live') {
        throw new WorkEntityNotFoundError('commitment', id);
      }
      if (current.lifecycle_state === to) return { entity: { _kind: 'commitment', ...current } };
      if (current.pending_write) {
        throw new RpcError('bad_request', 'A change is waiting for source confirmation. Reopen this commitment before trying again.');
      }
      if (!commitmentSourceConfirmsClose(deps.store, current)) {
        throw new RpcError('bad_request', `${method}: this source cannot confirm a commitment change`);
      }
      const { commitment } = to === 'fulfilled'
        ? await (ownerAction ? deps.dispatchers.ownerCommitmentFulfill : deps.dispatchers.commitmentFulfill)({ id })
        : await deps.dispatchers.commitmentCancel({ id });
      return { entity: { _kind: 'commitment' as const, ...commitment } };
    });
  } catch (error) {
    return mapCrudError(method, error);
  }
};

type WorkEntityCrudMethods =
  | 'work_entity.project.attention'
  | 'work_entity.project.items'
  | 'work_entity.project.copy.source'
  | 'work_entity.project.copy.create'
  | 'work_entity.linked_from'
  | 'work_entity.search'
  | 'work_entity.list'
  | 'work_entity.get'
  | 'work_entity.upsert'
  | 'work_entity.task.mark_done'
  | 'work_entity.task.repeat.change'
  | 'work_entity.commitment.fulfill'
  | 'work_entity.commitment.cancel'
  | 'work_entity.refund_credits.read'
  | 'work_entity.refund_credits.change'
  | 'work_entity.delete';

export const makeWorkEntityCrudHandlers = (
  deps: WorkEntityCrudRpcDeps | undefined,
):
  | HandlerSlice<ServerRpcRegistry, WorkEntityCrudMethods, WsClient>
  | undefined => {
  if (!deps) return undefined;
  return {
    methods: [
      'work_entity.project.attention',
      'work_entity.project.items',
      'work_entity.project.copy.source',
      'work_entity.project.copy.create',
      'work_entity.linked_from',
      'work_entity.search',
      'work_entity.list',
      'work_entity.get',
      'work_entity.upsert',
      'work_entity.task.mark_done',
      'work_entity.task.repeat.change',
      'work_entity.commitment.fulfill',
      'work_entity.commitment.cancel',
      'work_entity.refund_credits.read',
      'work_entity.refund_credits.change',
      'work_entity.delete',
    ],
    handlers: {
      'work_entity.linked_from': async (args, client) => {
        requireRegisteredClient(client);
        return handleWorkEntityLinkedFrom(deps, args);
      },
      'work_entity.project.attention': async (args, client) => {
        requireRegisteredClient(client);
        return handleWorkEntityProjectAttention(deps, args);
      },
      'work_entity.project.items': async (args, client) => {
        requireRegisteredClient(client);
        return handleWorkEntityProjectItems(deps, args);
      },
      'work_entity.project.copy.source': async (args, client) => {
        requireRegisteredClient(client);
        if (client.client_kind !== 'webclient') throw new RpcError('unauthorized', 'A paired webclient is required.', 401);
        return readProjectCopySource(deps.store, args);
      },
      'work_entity.project.copy.create': async (args, client) => {
        requireRegisteredClient(client);
        if (client.client_kind !== 'webclient') throw new RpcError('unauthorized', 'A paired webclient is required.', 401);
        try { return createProjectCopy(deps, args); }
        catch (error) { return mapCrudError('work_entity.project.copy.create', error); }
      },
      'work_entity.search': async (args, client) => {
        requireRegisteredClient(client);
        return handleWorkEntitySearch(deps, args);
      },
      // Registered-client gate (the WS-rpc local-UI boundary) is enforced
      // at the slice arrow — the exported handlers stay client-agnostic +
      // unit-testable. An unregistered / pre-register WS caller is rejected
      // before any read or write.
      'work_entity.list': async (args, client) => {
        requireRegisteredClient(client);
        return handleWorkEntityList(deps, args as WorkEntityListRpcRequest);
      },
      'work_entity.get': async (args, client) => {
        requireRegisteredClient(client);
        return handleWorkEntityGet(deps, args as WorkEntityGetRpcRequest);
      },
      'work_entity.upsert': async (args, client) => {
        requireRegisteredClient(client);
        // The owner's HID source (server-derived from the authenticated paired client)
        // so a direct-UI vendor create admits past the vendor op's `'ask'` gate under the
        // owner's full permission (D-192 baseline-admission S2b follow-on).
        return handleWorkEntityUpsert(
          deps,
          args as WorkEntityUpsertRpcRequest,
          buildOwnerHidSource(client),
        );
      },
      'work_entity.task.mark_done': async (args, client) => {
        requireRegisteredClient(client);
        return handleWorkEntityTaskMarkDone(deps, args);
      },
      'work_entity.task.repeat.change': async (args, client) => {
        requireRegisteredClient(client);
        if (client.client_kind !== 'webclient') throw new RpcError('unauthorized', 'A paired webclient is required.', 401);
        return handleTaskRepeatChange(deps, args);
      },
      'work_entity.commitment.fulfill': async (args, client) => {
        requireRegisteredClient(client);
        if (client.client_kind !== 'webclient') throw new RpcError('unauthorized', 'A paired webclient is required.', 401);
      return handleWorkEntityCommitmentClose(deps, args, 'fulfilled', true);
      },
      'work_entity.commitment.cancel': async (args, client) => {
        requireRegisteredClient(client);
        if (client.client_kind !== 'webclient') throw new RpcError('unauthorized', 'A paired webclient is required.', 401);
        return handleWorkEntityCommitmentClose(deps, args, 'cancelled');
      },
      'work_entity.refund_credits.read': async (args, client) => {
        requireRegisteredClient(client);
        if (client.client_kind !== 'webclient') throw new RpcError('unauthorized', 'A paired webclient is required.', 401);
        if (!deps.refundCredits) throw new RpcError('unavailable', 'Refund credit review is unavailable.', 503);
        return deps.refundCredits.read(args);
      },
      'work_entity.refund_credits.change': async (args, client) => {
        requireRegisteredClient(client);
        if (client.client_kind !== 'webclient') throw new RpcError('unauthorized', 'A paired webclient is required.', 401);
        if (!deps.refundCredits) throw new RpcError('unavailable', 'Refund credit review is unavailable.', 503);
        return deps.refundCredits.change(args);
      },
      'work_entity.delete': async (args, client) => {
        requireRegisteredClient(client);
        return handleWorkEntityDelete(deps, args as WorkEntityDeleteRpcRequest);
      },
    },
  };
};
