import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { afterEach, expect, it } from 'vitest';
import type { RecordsExecutionBinding, RecordsSchemaSnapshot, RecipeDefinition } from '@recued/contracts';
import { createAuditLogStore, createInMemoryCollection, type ActivityEntry, type AuditEntry } from '@recued/storage';
import { buildRpcUserExecutionSource, handleExecute } from '../execute-handler.js';
import { createManifestRegistry } from '../manifest-loader.js';
import type { ClientTokenRecord } from '../pairing/client-tokens.js';
import { createRecipeStore } from '../recipe-store.js';
import { createRecordsRecipeBatches } from '../records-recipe-batches.js';
import { makeRecordsRpcHandlers } from '../records-rpc-handler.js';
import { createRecordsStore } from '../records/store.js';
import { createSQLiteCollection } from '../sqlite-collection.js';
import type { WsClient } from '../ws-server.js';

const NOW = 1_790_000_000_000;
const owner = { publisher: 'local-publisher', pack_slug: 'jobs' };
const scope = { owner, entity: 'job' };
const paired = { ws: null, realm: 'test', connected_at: NOW, display_name: 'Browser', instance_id: 'owner-browser',
  client_token_id: 'owner-token', client_kind: 'webclient' } satisfies WsClient;
const token: ClientTokenRecord = {
  token_id: paired.client_token_id, issued_at: NOW, client_kind: 'webclient', client_label: null,
  revoked_at: null, revocation_reason: null, last_used_at: null, metadata: { instance_id: paired.instance_id },
};
const recipe: RecipeDefinition = {
  recipe_id: 'review-job', version: 1, ttl: 0,
  metadata: { name: 'Review job', description: 'Review the selected job.', author: 'Local publisher',
    supported_platforms: ['test'], recipe_bundle: 'local-publisher/jobs' },
  variables: {
    job_id: { label: 'Job', type: 'record_ref', entity: 'job', entity_filter: { status: 'open' } },
  },
  prefetch_steps: [],
  steps: [{ id: 'result', transform: 'template', template: 'Reviewed {{config.job_id}}' }],
  output: { render: [{ type: 'text', source: 'step.result' }] },
};
const schema: RecordsSchemaSnapshot = {
  decimal_scale: 4,
  entities: { job: { kind: 'job', fields: [
    { key: 'id', kind: 'id', slot: 'pk', required: true },
    { key: 'title', kind: 'string', slot: 's1', required: true },
    { key: 'status', kind: 'string', slot: 's2', required: true },
  ] } },
};
const SH = 'a'.repeat(64), DH = 'b'.repeat(64);
const binding = (action: 'create' | 'update', namespace = owner): RecordsExecutionBinding => ({
  kind: 'core.records', action, entity: 'job', owner: namespace, pack_version: 1,
  storage_schema_hash: SH, declaration_hash: DH, operation_digest: `test:${action}`,
});
const ids = Array.from({ length: 6 }, (_, i) => `job-${i + 1}`);
const sessions: Database.Database[] = [];
afterEach(() => { for (const db of sessions.splice(0)) db.close(); });

const fixture = () => {
  const db = new Database(':memory:');
  sessions.push(db);
  const records = createRecordsStore(db, { now: () => NOW });
  const addNamespace = (namespace: typeof owner) => records.installNamespace({
    owner: namespace, version: 1, storage_schema_hash: SH, declaration_hash: DH,
    artifact_digest: 'test-jobs', schema, bindings: { create: binding('create', namespace), update: binding('update', namespace) },
  });
  const addRecord = (id: string, status = 'open', namespace = owner) =>
    records.execute({ binding: binding('create', namespace), principal: 'owner', args: { id, values: { title: `Title for ${id}`, status } } });
  addNamespace(owner);
  ids.forEach(id => addRecord(id));
  const recipes = createRecipeStore('/nonexistent-record-batches', db);
  recipes.save(recipe, owner.publisher, 'inline', NOW, owner.pack_slug);
  recipes.save({
    ...recipe, recipe_id: 'two-targets', variables: { ...recipe.variables, other: { label: 'Other job', type: 'record_ref', entity: 'job' } },
  }, owner.publisher, 'inline', NOW, owner.pack_slug);
  const auditLog = createAuditLogStore(createSQLiteCollection<AuditEntry>(db, 'records_batch_test_logs'), createInMemoryCollection<ActivityEntry>());
  const runInputs: unknown[] = [];
  type Execute = Parameters<typeof createRecordsRecipeBatches>[0]['execute'];
  const executeNormally: Execute = (input, beforeRunStart) => handleExecute({
    recipeStore: recipes, executorConfig: { manifests: createManifestRegistry('/nonexistent-record-batches') },
    baseVault: {}, auditLog, instanceId: 'record-batch-fixture',
  }, {
    recipe_id: input.recipe_id, config: input.config, trigger_source: 'manual', instance_id: input.actor.instance_id,
    execution_source: buildRpcUserExecutionSource({ client_token_id: input.actor.token_id, instance_id: input.actor.instance_id }),
  }, { beforeRunStart: runId => { beforeRunStart(runId); runInputs.push(input.config.job_id); }, retainRunAudit: true });
  const runtime = (execute: Execute = executeNormally) => {
    const service = createRecordsRecipeBatches({ db, records, recipes, tokens: { get: id => id === token.token_id ? token : null },
      auditLog, execute, now: () => NOW, canRun: () => true });
    const rpc = makeRecordsRpcHandlers({ store: records, recipeBatches: service })!.handlers;
    const review = async (record_ids: string[]) => {
      const preview = await rpc['records.recipe_batch.preview']({ ...scope, record_ids }, paired);
      const choice = preview.recipes.find(row => row.recipe_id === recipe.recipe_id)!;
      return { ...scope, record_ids, request_id: randomUUID(), recipe_id: choice.recipe_id,
        recipe_revision: choice.revision, selection_revision: preview.selection_revision };
    };
    const read = async (id: string) => (await rpc['records.recipe_batch.list'](scope, paired)).batches.find(batch => batch.batch_id === id)!;
    return { service, rpc, review, read };
  };
  return { records, recipes, addNamespace, addRecord, auditLog, runInputs, runtime, executeNormally };
};

it('runs the five unchanged records once, holds the changed row, and keeps the outcomes across a restart', async () => {
  const f = fixture();
  const first = f.runtime();
  const request = await first.review(ids);
  const batch = await first.rpc['records.recipe_batch.start'](request, paired);
  expect(await first.rpc['records.recipe_batch.start'](request, paired)).toEqual(batch);
  await first.service.tick();
  f.records.execute({ binding: binding('update'), principal: 'owner', args: {
    id: ids[2], expected_version: 1, expected_revision: 0, set: { title: 'Changed while queued' }, unset: [],
  } });
  await first.service.stop();

  const second = f.runtime();
  for (const _id of ids) await second.service.tick();
  expect(f.runInputs).toEqual([ids[0], ids[1], ids[3], ids[4], ids[5]]);
  const outcomes = (await second.read(batch.batch_id)).items;
  expect(outcomes.map(row => row.state)).toEqual([
    'succeeded', 'succeeded', 'blocked', 'succeeded', 'succeeded', 'succeeded',
  ]);
  expect(outcomes[2]?.run_id).toBeUndefined();
  const completed = outcomes.filter(row => row.state === 'succeeded');
  expect(new Set(completed.map(row => row.run_id)).size).toBe(5);
  for (const row of completed) {
    expect(await f.auditLog.get(row.run_id!)).toMatchObject({ recipe_id: recipe.recipe_id, trigger_source: 'manual', commit_status: 'succeeded' });
  }
  expect((await f.runtime().read(batch.batch_id)).items).toEqual(outcomes);

  const fresh = await second.review([ids[2]!]);
  await second.rpc['records.recipe_batch.start'](fresh, paired);
  await second.service.tick();
  expect(f.runInputs).toEqual([ids[0], ids[1], ids[3], ids[4], ids[5], ids[2]]);
});

it('reviews only unstarted records and claims them once for a linked follow-up batch', async () => {
  const f = fixture();
  const initial = f.runtime((input, bindRun) => {
    if (input.config.job_id === ids[1]) {
      bindRun('uncertain-original-run');
      throw new Error('The provider did not confirm the outcome.');
    }
    if (input.config.job_id === ids[2]) throw new Error('Setup unavailable before dispatch.');
    return f.executeNormally(input, bindRun);
  });
  const initialRequest = await initial.review(ids);
  const original = await initial.rpc['records.recipe_batch.start'](initialRequest, paired);
  for (let i = 0; i < 3; i++) await initial.service.tick();

  f.recipes.save({
    ...recipe, metadata: { ...recipe.metadata, name: 'Review job updated' },
  }, owner.publisher, 'inline', NOW + 1, owner.pack_slug);
  await initial.service.tick();
  const source = { ...scope, source_batch_id: original.batch_id };
  const beforeStop = await initial.rpc['records.recipe_batch.preview'](source, paired);
  expect(beforeStop.records.map(row => row.id)).toEqual(ids.slice(2, 4));
  for (const record_id of [ids[0]!, ids[1]!, ids[4]!]) {
    await expect(initial.rpc['records.recipe_batch.preview']({ ...source, record_ids: [record_id] }, paired))
      .rejects.toMatchObject({ code: 'records_recipe_batch_changed' });
  }
  await expect(initial.rpc['records.recipe_batch.preview']({ ...source, entity: 'other_kind' }, paired))
    .rejects.toMatchObject({ code: 'not_found' });
  const stopped = await initial.rpc['records.recipe_batch.stop']({ batch_id: original.batch_id }, paired);
  expect(stopped.remaining_count).toBe(4);
  expect(stopped.items.map(row => row.state)).toEqual(['succeeded', 'needs_review', 'retryable', 'blocked', 'cancelled', 'cancelled']);

  const makeRequest = async () => {
    const review = await initial.rpc['records.recipe_batch.preview'](source, paired);
    const [recipe] = review.recipes;
    expect(recipe).toMatchObject({ recipe_id: 'review-job', name: 'Review job updated' });
    expect(recipe!.revision).not.toBe(initialRequest.recipe_revision);
    expect(review.source_batch_id).toBe(original.batch_id);
    return { ...source, record_ids: review.records.map(row => row.id), request_id: randomUUID(),
      recipe_id: recipe!.recipe_id, recipe_revision: recipe!.revision, selection_revision: review.selection_revision };
  };
  const stale = await makeRequest();
  f.records.execute({ binding: binding('update'), principal: 'owner', args: {
    id: ids[4], expected_version: 1, expected_revision: 0, set: { title: 'Changed since review' }, unset: [],
  } });
  await expect(initial.rpc['records.recipe_batch.start'](stale, paired)).rejects.toMatchObject({ code: 'records_recipe_batch_changed' });

  const request = await makeRequest();
  const followUp = await initial.rpc['records.recipe_batch.start'](request, paired);
  expect(followUp.source_batch_id).toBe(original.batch_id);
  expect(followUp.items.map(row => row.record_id)).toEqual(ids.slice(2));
  await initial.service.stop();
  const restarted = f.runtime();
  expect(await restarted.rpc['records.recipe_batch.start'](request, paired)).toEqual(followUp);
  await expect(restarted.rpc['records.recipe_batch.start']({ ...request, request_id: randomUUID() }, paired))
    .rejects.toMatchObject({ code: 'records_recipe_batch_changed' });

  for (const _id of followUp.items) await restarted.service.tick();
  expect((await restarted.read(followUp.batch_id)).items.every(row => row.state === 'succeeded')).toBe(true);
  // Even after the successor finishes, the source row has spent its retry.
  await restarted.rpc['records.recipe_batch.retry']({ batch_id: original.batch_id, record_id: ids[2]!, expected_attempt: 1 }, paired);
  await restarted.service.tick();
  expect(f.runInputs).toEqual([ids[0], ...ids.slice(2)]);
  const history = await restarted.read(original.batch_id);
  expect(history.items.slice(0, 2)).toEqual(stopped.items.slice(0, 2));
  expect(history.items.slice(2)).toEqual(stopped.items.slice(2).map(row => ({ ...row, successor_batch_id: followUp.batch_id })));
  expect(history.remaining_count).toBe(0);
});

it('limits choices to the paired owner, exact namespace, and unambiguous matching record input', async () => {
  const f = fixture();
  const { rpc } = f.runtime();
  const input = { ...scope, record_ids: [ids[0]!] };
  await expect(rpc['records.recipe_batch.preview'](input, { ...paired, client_kind: 'bridge' })).rejects.toMatchObject({ code: 'unauthorized' });
  expect((await rpc['records.recipe_batch.preview'](input, paired)).recipes.map(choice => choice.recipe_id)).toEqual(['review-job']);
  f.addRecord('closed-job', 'closed');
  expect((await rpc['records.recipe_batch.preview']({ ...scope, record_ids: [ids[0]!, 'closed-job'] }, paired)).recipes).toEqual([]);
  const sameSlug = { ...owner, publisher: 'another-publisher' };
  f.addNamespace(sameSlug);
  f.addRecord(ids[0]!, 'open', sameSlug);
  expect((await rpc['records.recipe_batch.preview']({ ...input, owner: sameSlug }, paired)).recipes).toEqual([]);
});
