import type Database from 'better-sqlite3';
import {
  FORM_RESPONSE_BATCH_MAX, RpcError, buildFormResponseManualRunContext, matchFormResponseAutomation,
  type FormResponse, type FormResponseBatchChoice, type FormResponseBatchPreview, type FormResponseBatchStart,
} from '@recued/contracts';
import { canonicalRecipeDefinition, missingUnattendedSettings } from '@recued/recipes';
import type { AuditLogStore } from '@recued/storage';
import type { DishStore } from './dish-store.js';
import type { ClientTokenStore } from './pairing/client-tokens.js';
import { createRecipeBatchWorker } from './recipe-batch-worker.js';
import type { RecipeStore } from './recipe-store.js';
import { createFormResponseBatchStore, type FormResponseBatchRecord, type FormResponseBatchRow } from './storage/form-response-batch-store.js';
import type { FormResponseStore } from './storage/form-response-store.js';
import { recipeReleaseDigest } from './storage/recipe-release-authority.js';
import type { ExecuteResponse } from './types.js';

export interface FormResponseBatchActor {
  token_id: string;
  instance_id: string;
}

const ACTIVE_OUTCOME_UNKNOWN = 'The run may have made changes. Review its log before running this response again.';
const BASIS_CHANGED = 'The response, recipe settings, or original pairing changed. Review a new batch for this response.';
const changed = () => new RpcError('form_response_batch_changed', BASIS_CHANGED, 409);

const responseRevision = (row: FormResponse) => recipeReleaseDigest({
  submission_id: row.submission_id, endpoint_id: row.endpoint_id, form_definition_id: row.form_definition_id,
  submitted_at: row.submitted_at, accepted_at: row.accepted_at, updated_at: row.updated_at,
  state_changed_at: row.state_changed_at, lifecycle_state: row.lifecycle_state, values: row.values, visitor: row.visitor,
});

export const createFormResponseBatches = (deps: {
  db: Database.Database;
  responses: Pick<FormResponseStore, 'findById'>;
  recipes: Pick<RecipeStore, 'ids' | 'get' | 'getStored'>;
  dishes?: Pick<DishStore, 'listByRecipe'>;
  tokens: Pick<ClientTokenStore, 'get'>;
  auditLog: Pick<AuditLogStore, 'get'>;
  canRun(): boolean;
  isRunActive?(runId: string): boolean;
  execute(input: { actor: FormResponseBatchActor; recipe_id: string; context: Record<string, unknown> },
    beforeRunStart: (runId: string) => void): Promise<ExecuteResponse>;
  now?: () => number;
}) => {
  const store = createFormResponseBatchStore(deps.db);
  const now = deps.now ?? Date.now;

  const authorized = (actor: FormResponseBatchActor): boolean => {
    const token = deps.tokens.get(actor.token_id);
    return token?.client_kind === 'webclient' && token.revoked_at === null
      && token.metadata?.instance_id === actor.instance_id;
  };
  const requireActor = (actor: FormResponseBatchActor): void => {
    if (!authorized(actor)) throw new RpcError('unauthorized', 'Open response batches in your paired webclient.', 403);
  };

  const readSelection = (ids: readonly string[]) => {
    if (ids.length === 0 || ids.length > FORM_RESPONSE_BATCH_MAX || new Set(ids).size !== ids.length)
      throw new RpcError('bad_request', `Select up to ${FORM_RESPONSE_BATCH_MAX} distinct accepted responses.`, 400);
    const rows: FormResponse[] = [];
    for (const id of ids) {
      const row = deps.responses.findById(id);
      if (!row || row.submission_id !== id) throw new RpcError('not_found', 'A selected response could not be found.', 404);
      if (rows.length > 0 && row.form_definition_id !== rows[0]!.form_definition_id)
        throw new RpcError('bad_request', 'Choose responses from one form.', 400);
      rows.push(row);
    }
    const refs = rows.map(row => ({ id: row.submission_id, revision: responseRevision(row) }));
    return { rows, refs, revision: recipeReleaseDigest(refs) };
  };

  const choice = (id: string, rows: readonly FormResponse[]): FormResponseBatchChoice | null => {
    const recipe = deps.recipes.get(id);
    if (!recipe || recipe.recipe_id !== id || !rows.every(row => matchFormResponseAutomation(recipe.event_triggers, row))) return null;
    const stored = deps.recipes.getStored(id);
    const dish = deps.dishes?.listByRecipe(id).find(row => row.is_default);
    const settings = { config: dish?.config_overlay ?? {}, connections: dish?.connections ?? {}, dish_id: dish?.dish_id ?? null };
    const revision = recipeReleaseDigest({
      recipe: canonicalRecipeDefinition(recipe), publisher: stored?.publisher_id ?? null,
      pack: stored?.pack_slug ?? null, installed_at: stored?.installed_at ?? null, settings,
    });
    return {
      recipe_id: id, name: recipe.metadata?.name?.trim() || id, revision,
      missing_settings: missingUnattendedSettings(recipe, settings.config).map(setting => setting.label),
    };
  };

  const confirmRow = (batch: FormResponseBatchRecord, row: FormResponseBatchRow, actor: FormResponseBatchActor): FormResponse => {
    const response = deps.responses.findById(row.submission_id);
    if (!authorized(actor) || !response || responseRevision(response) !== row.response_revision
      || choice(batch.recipe_id, [response])?.revision !== batch.recipe_revision) throw changed();
    return response;
  };

  const worker = createRecipeBatchWorker({
    store, auditLog: deps.auditLog, canRun: deps.canRun, isRunActive: deps.isRunActive,
    prepare(row: FormResponseBatchRow) {
      const batch = store.batch(row.batch_id);
      const actor = { token_id: batch.owner_token_id, instance_id: batch.owner_instance_id };
      const response = confirmRow(batch, row, actor);
      return { actor, recipe_id: batch.recipe_id, context: buildFormResponseManualRunContext(response) };
    },
    execute: deps.execute,
    basisChanged: { code: 'form_response_batch_changed', message: BASIS_CHANGED },
    retryMessage: 'The recipe could not start. Check its setup, then retry this response.',
    uncertainMessage: ACTIVE_OUTCOME_UNKNOWN,
  });

  return {
    requireActor,
    list: store.list,
    preview(ids: string[]): FormResponseBatchPreview {
      const selection = readSelection(ids);
      const recipes = deps.recipes.ids().flatMap(id => {
        const candidate = choice(id, selection.rows);
        return candidate ? [candidate] : [];
      }).sort((a, b) => a.name.localeCompare(b.name) || a.recipe_id.localeCompare(b.recipe_id));
      return { selection_revision: selection.revision, recipes };
    },
    start(input: FormResponseBatchStart, actor: FormResponseBatchActor) {
      const requestDigest = recipeReleaseDigest(input);
      const existing = store.get(input.request_id);
      if (existing) {
        if (existing.request_digest !== requestDigest)
          throw new RpcError('conflict', 'This request already started a different batch.', 409);
        return store.view(existing);
      }
      const selection = readSelection(input.submission_ids);
      const recipe = choice(input.recipe_id, selection.rows);
      if (selection.revision !== input.selection_revision || recipe?.revision !== input.recipe_revision) throw changed();
      if (recipe.missing_settings.length > 0)
        throw new RpcError('bad_request', 'Fill the recipe’s required settings before running this batch.', 400);
      return store.create({
        batch_id: input.request_id, request_digest: requestDigest,
        form_definition_id: selection.rows[0]!.form_definition_id, recipe_id: recipe.recipe_id, recipe_name: recipe.name,
        recipe_revision: recipe.revision, owner_token_id: actor.token_id, owner_instance_id: actor.instance_id, created_at: now(),
      }, selection.refs);
    },
    retry: store.retry,
    stopBatch: store.stop,
    ...worker,
  };
};

export type FormResponseBatches = ReturnType<typeof createFormResponseBatches>;
