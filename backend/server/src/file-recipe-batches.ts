import type Database from 'better-sqlite3';
import {
  FILE_RECIPE_BATCH_MAX, RpcError, type FileAttachmentSelection, type FileRecipeBatch,
  type FileRecipeBatchChoice, type FileRecipeBatchFile, type FileRecipeBatchPreview, type FileRecipeBatchSetting,
  type FileRecipeBatchSettingValue, type FileRecipeBatchStart, type RecordsRecipeBatch, type ValueHint,
} from '@recued/contracts';
import { canonicalRecipeDefinition, missingUnattendedSettings } from '@recued/recipes';
import type { AuditLogStore } from '@recued/storage';
import type { DishStore } from './dish-store.js';
import { isInboundFileRecordId } from './collections/file/inbound-file-collection.js';
import type { ClientTokenStore } from './pairing/client-tokens.js';
import { createRecipeBatchWorker } from './recipe-batch-worker.js';
import type { RecipeStore } from './recipe-store.js';
import type { createFileAttachmentLifecycle } from './storage/file-attachment-lifecycle.js';
import {
  createRecipeBatchStore, type RecipeBatchRow,
} from './storage/recipe-batch-store.js';
import { recipeReleaseDigest } from './storage/recipe-release-authority.js';
import type { ExecuteResponse } from './types.js';

interface Actor { token_id: string; instance_id: string }
interface BatchExecution { actor: Actor; recipe_id: string; config: Record<string, unknown> }
interface ReviewFile extends FileRecipeBatchFile { selection: FileAttachmentSelection }
interface BatchDetails {
  files: (FileRecipeBatchFile & { retained_id: string })[];
  settings: Record<string, FileRecipeBatchSettingValue>;
}

const FILE_BATCH_SCOPE = 'saved-files';
const CHANGED = 'file_recipe_batch_changed';
const CHANGED_MESSAGE = 'The file or recipe settings changed. Review the batch again.';
const changed = () => new RpcError(CHANGED, CHANGED_MESSAGE, 409);
const badRequest = (message: string) => new RpcError('bad_request', message, 400);
const validId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 200;
const scalarTypes = new Set(['text', 'string', 'url', 'number', 'boolean', 'enum', 'date', 'datetime']);
const validFileIds = (ids: unknown): ids is string[] =>
  Array.isArray(ids) && ids.length > 0 && ids.length <= FILE_RECIPE_BATCH_MAX
  && ids.every(isInboundFileRecordId) && new Set(ids).size === ids.length;

const hintOf = (value: unknown): ValueHint | undefined =>
  value && typeof value === 'object' && 'type' in value && 'label' in value
    && typeof value.type === 'string' && typeof value.label === 'string' ? value as ValueHint : undefined;

const validSetting = (hint: ValueHint, value: unknown): value is FileRecipeBatchSettingValue => {
  if (hint.type === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (hint.type === 'boolean') return typeof value === 'boolean';
  if (typeof value !== 'string' || value.length > 4000) return false;
  return hint.type !== 'enum' || (Array.isArray(hint.options) && hint.options.includes(value));
};

const acceptsMime = (hint: ValueHint, mime: string): boolean =>
  !hint.accept_mime_types?.length || hint.accept_mime_types.some(pattern => {
    const accepted = pattern.toLowerCase();
    const actual = mime.toLowerCase();
    return accepted === '*/*' || accepted === actual
      || (accepted.endsWith('/*') && actual.startsWith(accepted.slice(0, -1)));
  });

export const createFileRecipeBatches = (deps: {
  db: Database.Database;
  files: Pick<ReturnType<typeof createFileAttachmentLifecycle>, 'getLibraryFile' | 'selection' | 'prepare' | 'bind' | 'getVersion' | 'listRecipeOutputs'>;
  recipes: Pick<RecipeStore, 'listStored' | 'get' | 'getStored'>;
  dishes?: Pick<DishStore, 'listByRecipe'>;
  tokens: Pick<ClientTokenStore, 'get'>;
  auditLog: Pick<AuditLogStore, 'get'>;
  canRun(): boolean;
  isRunActive?(runId: string): boolean;
  execute(input: BatchExecution, beforeRunStart: (runId: string) => void): Promise<ExecuteResponse>;
  now?: () => number;
}) => {
  const { db, files } = deps;
  const store = createRecipeBatchStore(db, 'files');
  // The run input ID names an immutable attachment. Release its batch binding
  // in the same transaction that settles or stops the item, including after reboot.
  db.exec(`
    CREATE TABLE IF NOT EXISTS file_recipe_batch_details (
      batch_id TEXT PRIMARY KEY REFERENCES file_recipe_batches(batch_id) ON DELETE CASCADE,
      details_json TEXT NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS file_recipe_batch_release AFTER UPDATE OF state ON file_recipe_batch_items
      WHEN NEW.state IN ('succeeded', 'failed', 'retryable', 'needs_review', 'blocked', 'cancelled')
        AND EXISTS (SELECT 1 FROM file_recipe_batch_details WHERE batch_id=NEW.batch_id)
    BEGIN
      DELETE FROM file_attachment_bindings
        WHERE kind='file_recipe_batch' AND owner_id=NEW.batch_id || ':' || NEW.record_id;
      UPDATE file_recipe_batch_details SET details_json=json_set(details_json, '$.settings', json_object())
        WHERE batch_id=NEW.batch_id AND NOT EXISTS (
          SELECT 1 FROM file_recipe_batch_items WHERE batch_id=NEW.batch_id
            AND state IN ('queued', 'running', 'awaiting_approval', 'awaiting_peer')
        );
    END;
  `);
  const writeDetails = db.prepare('INSERT INTO file_recipe_batch_details VALUES (?,?)');
  const readDetails = db.prepare<[string], { details_json: string }>('SELECT details_json FROM file_recipe_batch_details WHERE batch_id=?');
  const details = (batchId: string): BatchDetails => {
    const row = readDetails.get(batchId);
    if (!row) throw new Error('Missing file recipe batch details.');
    return JSON.parse(row.details_json) as BatchDetails;
  };
  const view = (batch: RecordsRecipeBatch): FileRecipeBatch => {
    const { files: inputs } = details(batch.batch_id);
    return {
      batch_id: batch.batch_id, recipe_id: batch.recipe_id, recipe_name: batch.recipe_name, created_at: batch.created_at,
      items: inputs.map(({ retained_id, ...file }, index) => {
        const { state, run_id, detail } = batch.items[index]!;
        const outputs = state === 'succeeded' && run_id ? files.listRecipeOutputs(run_id) : [];
        return { ...file, state, ...(run_id ? { run_id } : {}), ...(detail ? { detail } : {}),
          ...(outputs.length ? { outputs } : {}) };
      }),
    };
  };

  const authorized = (actor: Actor): boolean => {
    const token = deps.tokens.get(actor.token_id);
    return token?.client_kind === 'webclient' && token.revoked_at === null
      && token.metadata?.instance_id === actor.instance_id;
  };
  const requireActor = (actor: Actor): void => {
    if (!authorized(actor)) throw new RpcError('unauthorized', 'Open file recipe batches in your paired webclient.', 403);
  };

  const selection = (ids: unknown) => {
    if (!validFileIds(ids)) {
      throw badRequest(`Select up to ${FILE_RECIPE_BATCH_MAX} distinct saved files.`);
    }
    const reviewed = ids.map((id): ReviewFile => {
      const file = files.getLibraryFile(id);
      if (!file || file.storage_ref.kind !== 'cas' || file.hot_fields.archived === 1
        || file.hot_fields.scan_status === 'flagged') {
        throw new RpcError(CHANGED, 'A selected file is unavailable or cannot be used. Refresh the selection.', 409);
      }
      const selected = files.selection(id);
      return {
        file_id: id, filename: selected.filename, version_key: selected.library_version_key!,
        saved_at: selected.version_saved_at!, selection: selected,
      };
    });
    return { files: reviewed, revision: recipeReleaseDigest(reviewed.map(file => file.selection)) };
  };

  const choice = (id: string, selected: readonly FileAttachmentSelection[]) => {
    const stored = deps.recipes.getStored(id);
    const recipe = deps.recipes.get(id);
    if (!stored || !recipe || recipe.recipe_id !== id) return null;
    const variables = Object.entries(recipe.variables ?? {});
    const fileInputs = variables.filter(([, value]) => {
      const type = hintOf(value)?.type;
      return type === 'file_ref' || type === 'file_ref[]';
    });
    if (fileInputs.length !== 1) return null;
    const [input, declaration] = fileInputs[0]!;
    const hint = hintOf(declaration);
    if (hint?.type !== 'file_ref' || !selected.every(file => acceptsMime(hint, file.mime_type))) return null;
    const dish = deps.dishes?.listByRecipe(id).find(row => row.is_default);
    const saved = dish?.config_overlay ?? {};
    const settings: FileRecipeBatchSetting[] = variables.flatMap(([key, value]) => {
      const setting = hintOf(value);
      if (!setting || !scalarTypes.has(setting.type) || key === '__proto__' || key === 'constructor' || key === 'prototype') return [];
      const initial = Object.hasOwn(saved, key) ? saved[key] : setting.default;
      const hint: ValueHint = {
        label: setting.label, type: setting.type,
        ...(setting.help ? { help: setting.help } : {}), ...(setting.options ? { options: setting.options } : {}),
        ...(setting.optional === true ? { optional: true } : {}),
      };
      return [{ key, hint, ...(validSetting(hint, initial) ? { value: initial } : {}) }];
    });
    const missing = (overrides: Record<string, unknown>) =>
      missingUnattendedSettings(recipe, { ...saved, ...overrides, [input]: selected[0]?.file_id });
    const revision = recipeReleaseDigest({
      recipe: canonicalRecipeDefinition(recipe), publisher: stored.publisher_id,
      pack: stored.pack_slug ?? null, installed_at: stored.installed_at,
      dish: dish ? { id: dish.dish_id, config: saved, connections: dish.connections ?? {} } : null,
    });
    const data: FileRecipeBatchChoice = {
      recipe_id: id, name: recipe.metadata.name, revision, settings,
      missing_saved_settings: missing({}).filter(entry => !settings.some(setting => setting.key === entry.key)).map(entry => entry.label),
    };
    return { data, input, missing };
  };

  const start = db.transaction((request: FileRecipeBatchStart, actor: Actor): FileRecipeBatch => {
    if (!request || !validId(request.request_id) || !validId(request.recipe_id)
      || !validId(request.recipe_revision) || !validId(request.selection_revision)
      || !request.settings || typeof request.settings !== 'object' || Array.isArray(request.settings)) {
      throw badRequest('Review the selected files and choose a recipe.');
    }
    const { file_ids, recipe_id, recipe_revision, selection_revision, request_id, settings } = request;
    if (!validFileIds(file_ids)) throw badRequest(`Select up to ${FILE_RECIPE_BATCH_MAX} distinct saved files.`);
    const entries = Object.entries(settings);
    if (entries.length > 64 || entries.some(([key, value]) => !validId(key) || (
      typeof value !== 'boolean' && !Number.isFinite(value) && !(typeof value === 'string' && value.length <= 4000)
    ))) throw badRequest('Check the shared recipe settings.');
    const digest = recipeReleaseDigest({ file_ids, recipe_id, recipe_revision, selection_revision, settings });
    const existing = store.get(request_id);
    if (existing) {
      if (existing.request_digest !== digest) throw new RpcError('conflict', 'This request already started a different batch.', 409);
      return view(store.view(existing));
    }
    const review = selection(file_ids);
    const recipe = choice(recipe_id, review.files.map(file => file.selection));
    if (review.revision !== selection_revision || recipe?.data.revision !== recipe_revision) throw changed();
    for (const [key, value] of entries) {
      const setting = recipe.data.settings.find(entry => entry.key === key);
      if (!setting || !validSetting(setting.hint, value)) throw badRequest('Check the shared recipe settings.');
    }
    const missing = recipe.missing(settings);
    if (missing.length) throw badRequest(`Fill the recipe settings for ${missing.map(entry => entry.label).join(', ')}.`);
    const batch = store.create({
      batch_id: request_id, request_digest: digest, scope_key: FILE_BATCH_SCOPE,
      recipe_id, recipe_name: recipe.data.name, recipe_revision, created_at: (deps.now ?? Date.now)(),
      owner_token_id: actor.token_id, owner_instance_id: actor.instance_id,
    }, review.files.map(file => ({ id: file.file_id, revision: file.version_key })));
    const inputs = review.files.map(({ selection: file, ...summary }) => {
      const prepared = files.prepare([file], false);
      files.bind('file_recipe_batch', `${batch.batch_id}:${file.file_id}`, '', prepared);
      const retained_id = prepared.files[0]?.attachment.file_id;
      if (!retained_id) throw changed();
      return { ...summary, retained_id };
    });
    const metadata: BatchDetails = { files: inputs, settings };
    writeDetails.run(batch.batch_id, JSON.stringify(metadata));
    return view(batch);
  }).immediate;

  const prepare = (row: RecipeBatchRow): BatchExecution => {
    const batch = store.batch(row.batch_id);
    const actor = { token_id: batch.owner_token_id, instance_id: batch.owner_instance_id };
    if (!authorized(actor)) throw changed();
    const { files: inputs, settings } = details(row.batch_id);
    const input = inputs.find(file => file.file_id === row.record_id);
    if (!input) throw changed();
    const retained = files.getVersion(input.retained_id);
    if (!retained || retained.hot_fields.scan_status === 'flagged') throw changed();
    const recipe = choice(batch.recipe_id, [files.selection(input.retained_id)]);
    if (!recipe || recipe.data.revision !== batch.recipe_revision) throw changed();
    return { actor, recipe_id: batch.recipe_id, config: { ...settings, [recipe.input]: input.retained_id } };
  };

  const worker = createRecipeBatchWorker({
    store, auditLog: deps.auditLog, canRun: deps.canRun, isRunActive: deps.isRunActive, prepare, execute: deps.execute,
    basisChanged: { code: CHANGED, message: CHANGED_MESSAGE },
    retryMessage: 'The recipe could not start. Check its setup before starting another run for this file.',
    uncertainMessage: 'The run may have made changes. Review its log before running this file again.',
  });

  return {
    requireActor,
    list: (batchId?: string) => store.list(FILE_BATCH_SCOPE, batchId).map(view),
    preview(ids: unknown): FileRecipeBatchPreview {
      const review = selection(ids);
      const selected = review.files.map(file => file.selection);
      const recipes = deps.recipes.listStored().flatMap(row => {
        const candidate = choice(row.recipe_id, selected);
        return candidate ? [candidate.data] : [];
      }).sort((a, b) => a.name.localeCompare(b.name) || a.recipe_id.localeCompare(b.recipe_id));
      return { selection_revision: review.revision, files: review.files.map(({ selection, ...file }) => file), recipes };
    },
    start,
    stopBatch: (id: unknown) => {
      if (!validId(id)) throw badRequest('Choose a file recipe batch.');
      return view(store.stop(id));
    },
    ...worker,
  };
};

export type FileRecipeBatches = ReturnType<typeof createFileRecipeBatches>;
