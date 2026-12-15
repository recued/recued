import type Database from 'better-sqlite3';
import {
  RECORDS_RECIPE_BATCH_MAX, RecordsContractError, RpcError,
  type RecordsFriendlyRecord, type RecordsNamespaceView, type RecordsRecipeBatchScope,
  type RecordsRecipeBatchListRequest, type RecordsRecipeBatchPreviewRequest, type RecordsRecipeBatchPreview, type RecordsRecipeBatchStart,
} from '@recued/contracts';
import { canonicalRecipeDefinition, missingUnattendedSettings } from '@recued/recipes';
import type { AuditLogStore } from '@recued/storage';
import type { DishStore } from './dish-store.js';
import type { ClientTokenStore } from './pairing/client-tokens.js';
import { createRecipeBatchWorker } from './recipe-batch-worker.js';
import type { RecipeStore } from './recipe-store.js';
import type { RecordsStore } from './records/store.js';
import { createRecipeBatchStore, recordsRecipeBatchScopeKey, type RecipeBatchRow } from './storage/recipe-batch-store.js';
import { recipeReleaseDigest } from './storage/recipe-release-authority.js';
import type { ExecuteResponse } from './types.js';

interface Actor { token_id: string; instance_id: string }
interface BatchExecution { actor: Actor; recipe_id: string; config: Record<string, unknown> }
type RecordSnapshot = NonNullable<ReturnType<RecordsStore['reviewSnapshot']>>;

const BASIS_CHANGED = 'The record, recipe settings, or original pairing changed. Review this record again.';
const CHANGED = 'records_recipe_batch_changed';
const changed = () => new RpcError(CHANGED, BASIS_CHANGED, 409);
const recordDigest = ({ record, incarnation }: RecordSnapshot) => recipeReleaseDigest([incarnation, record._record]);

const fieldValue = (record: RecordsFriendlyRecord, key: string): unknown =>
  key.split('.').reduce<unknown>((value, part) =>
    value !== null && typeof value === 'object' && Object.hasOwn(value, part)
      ? (value as Record<string, unknown>)[part] : undefined, record);

const recordLabel = (scope: RecordsRecipeBatchScope, namespace: RecordsNamespaceView, record: RecordsFriendlyRecord): string => {
  const fields = namespace.schema.entities[scope.entity]?.fields ?? [];
  const field = fields.find(item => (item.kind === 'string' || item.kind === 'text') && item.privacy === undefined);
  const label = field ? fieldValue(record, field.key) : undefined;
  return typeof label === 'string' && label.trim() ? label.trim().slice(0, 120) : record.id;
};

export const createRecordsRecipeBatches = (deps: {
  db: Database.Database;
  records: Pick<RecordsStore, 'getNamespace' | 'reviewSnapshot'>;
  recipes: Pick<RecipeStore, 'listForPack' | 'get' | 'getStored'>;
  dishes?: Pick<DishStore, 'listByRecipe'>;
  tokens: Pick<ClientTokenStore, 'get'>;
  auditLog: Pick<AuditLogStore, 'get'>;
  canRun(): boolean;
  isRunActive?(runId: string): boolean;
  execute(input: BatchExecution, beforeRunStart: (runId: string) => void): Promise<ExecuteResponse>;
  now?: () => number;
}) => {
  const store = createRecipeBatchStore(deps.db, 'records');
  const now = deps.now ?? Date.now;

  const authorized = (actor: Actor): boolean => {
    const token = deps.tokens.get(actor.token_id);
    return token?.client_kind === 'webclient' && token.revoked_at === null
      && token.metadata?.instance_id === actor.instance_id;
  };
  const requireActor = (actor: Actor): void => {
    if (!authorized(actor)) throw new RpcError('unauthorized', 'Open Records batches in your paired webclient.', 403);
  };
  const activeNamespace = (scope: RecordsRecipeBatchScope) => {
    const namespace = deps.records.getNamespace(scope.owner);
    return namespace?.state.state === 'ready' && Object.hasOwn(namespace.schema.entities, scope.entity)
      ? namespace : null;
  };

  const choice = (id: string, scope: RecordsRecipeBatchScope, namespace: RecordsNamespaceView, records: readonly RecordsFriendlyRecord[]) => {
    const stored = deps.recipes.getStored(id);
    if (stored?.publisher_id !== scope.owner.publisher || stored.pack_slug !== scope.owner.pack_slug) return null;
    const recipe = deps.recipes.get(id);
    if (!recipe || recipe.recipe_id !== id
      || recipe.metadata.recipe_bundle !== `${scope.owner.publisher}/${scope.owner.pack_slug}`) return null;
    const inputs = Object.entries(recipe.variables ?? {}).flatMap(([key, hint]) =>
      hint && typeof hint === 'object' && !Array.isArray(hint) && hint.type === 'record_ref' && hint.entity === scope.entity
        ? [{ key, filter: hint.entity_filter ?? {} }] : []);
    const [input] = inputs;
    if (inputs.length !== 1 || !input || !records.every(record =>
      Object.entries(input.filter).every(([field, value]) => fieldValue(record, field) === value))) return null;
    const dish = deps.dishes?.listByRecipe(id).find(row => row.is_default);
    const settings = { config: dish?.config_overlay ?? {}, connections: dish?.connections ?? {}, dish_id: dish?.dish_id ?? null };
    const revision = recipeReleaseDigest({
      recipe: canonicalRecipeDefinition(recipe), publisher: stored.publisher_id,
      pack: stored.pack_slug, installed_at: stored.installed_at, settings, input: input.key,
      namespace: namespace.activation_generation,
    });
    return {
      input: input.key,
      choice: {
        recipe_id: id, name: recipe.metadata.name, revision,
        missing_settings: missingUnattendedSettings(recipe, { ...settings.config, [input.key]: records[0]!.id }).map(item => item.label),
      },
    };
  };

  const selection = (scope: RecordsRecipeBatchPreviewRequest) => {
    const recovery = scope.source_batch_id === undefined ? undefined : store.reviewRemaining(scope, scope.source_batch_id, scope.record_ids);
    const ids = recovery ? recovery.rows.map(row => row.record_id) : scope.record_ids ?? [];

    if (ids.length === 0 || ids.length > RECORDS_RECIPE_BATCH_MAX || new Set(ids).size !== ids.length)
      throw new RpcError('bad_request', `Select up to ${RECORDS_RECIPE_BATCH_MAX} distinct records.`, 400);
    const namespace = activeNamespace(scope);
    if (!namespace) throw changed();
    const snapshots = ids.map(id => {
      const snapshot = deps.records.reviewSnapshot(scope.owner, scope.entity, id);
      if (!snapshot) throw new RpcError('not_found', 'A selected record could not be found. Refresh the list and review it again.', 404);
      return snapshot;
    });
    const refs = snapshots.map(snapshot => ({ id: snapshot.record.id, revision: recordDigest(snapshot) }));
    const basis: unknown[] = [recordsRecipeBatchScopeKey(scope), refs];
    if (recovery) basis.push(recovery.batch.batch_id, recovery.rows.map(row => [row.record_id, row.state, row.attempt]));
    return { namespace, snapshots, refs, revision: recipeReleaseDigest(basis), source: recovery?.batch };
  };

  const prepare = (row: RecipeBatchRow): BatchExecution => {
    const batch = store.batch(row.batch_id);
    const actor = { token_id: batch.owner_token_id, instance_id: batch.owner_instance_id };
    if (!authorized(actor)) throw changed();
    const [publisher, pack_slug, entity] = JSON.parse(batch.scope_key) as [string, string, string];
    const scope = { owner: { publisher, pack_slug }, entity };
    try {
      const namespace = activeNamespace(scope);
      if (!namespace) throw changed();
      const snapshot = deps.records.reviewSnapshot(scope.owner, scope.entity, row.record_id);
      if (!snapshot || recordDigest(snapshot) !== row.record_revision) throw changed();
      const recipe = choice(batch.recipe_id, scope, namespace, [snapshot.record]);
      if (!recipe || recipe.choice.revision !== batch.recipe_revision) throw changed();
      return { actor, recipe_id: batch.recipe_id, config: { [recipe.input]: snapshot.record.id } };
    } catch (error) {
      if (error instanceof RecordsContractError) throw changed();
      throw error;
    }
  };
  const worker = createRecipeBatchWorker({
    store, auditLog: deps.auditLog, canRun: deps.canRun, isRunActive: deps.isRunActive, prepare, execute: deps.execute,
    basisChanged: { code: CHANGED, message: BASIS_CHANGED },
    retryMessage: 'The recipe could not start. Check its setup, then retry this record.',
    uncertainMessage: 'The run may have made changes. Review its log before running this record again.',
  });

  // Validate the current source rows and claim them for the successor in the
  // same transaction, so a concurrent recovery or retry cannot take them.
  const start = deps.db.transaction((input: RecordsRecipeBatchStart, actor: Actor) => {
    const requestDigest = recipeReleaseDigest(input);
    const existing = store.get(input.request_id);
    if (existing) {
      if (existing.request_digest !== requestDigest)
        throw new RpcError('conflict', 'This request already started a different batch.', 409);
      return store.view(existing);
    }
    const { namespace, snapshots, refs, revision, source } = selection(input);
    if (source && input.recipe_id !== source.recipe_id) throw changed();
    const recipe = choice(input.recipe_id, input, namespace, snapshots.map(({ record }) => record))?.choice;
    if (revision !== input.selection_revision || recipe?.revision !== input.recipe_revision) throw changed();
    if (recipe.missing_settings.length > 0)
      throw new RpcError('bad_request', 'Fill the recipe’s required settings before running this batch.', 400);
    return store.create({
      batch_id: input.request_id, request_digest: requestDigest, scope_key: recordsRecipeBatchScopeKey(input),
      recipe_id: recipe.recipe_id, recipe_name: recipe.name, recipe_revision: recipe.revision,
      owner_token_id: actor.token_id, owner_instance_id: actor.instance_id, created_at: now(),
    }, refs, source?.batch_id);
  }).immediate;

  return {
    requireActor,
    list: (scope: RecordsRecipeBatchListRequest) => store.list(recordsRecipeBatchScopeKey(scope), scope.include_batch_id),
    preview(input: RecordsRecipeBatchPreviewRequest): RecordsRecipeBatchPreview {
      const { namespace, snapshots, revision, source } = selection(input);
      const records = snapshots.map(({ record }) => record);
      const candidates = source ? [source.recipe_id] : deps.recipes.listForPack(input.owner.pack_slug);
      const recipes = candidates.flatMap(id => {
        const match = choice(id, input, namespace, records);
        return match ? [match.choice] : [];
      }).sort((a, b) => a.name.localeCompare(b.name) || a.recipe_id.localeCompare(b.recipe_id));
      return { selection_revision: revision, recipes, ...(source ? { source_batch_id: source.batch_id } : {}),
        records: records.map(record => ({ id: record.id, label: recordLabel(input, namespace, record), revision: record._record.revision })) };
    },
    start,
    retry: store.retry,
    stopBatch: store.stop,
    ...worker,
  };
};

export type RecordsRecipeBatches = ReturnType<typeof createRecordsRecipeBatches>;
