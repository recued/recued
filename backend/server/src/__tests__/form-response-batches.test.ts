import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { afterEach, expect, it, vi } from 'vitest';
import { FORM_RESPONSE_ON_SHORTHAND, RpcError, type FormResponseBatch, type RecipeDefinition } from '@recued/contracts';
import { buildAuditEntry, createAuditLogStore, createInMemoryCollection, type ActivityEntry, type AuditEntry } from '@recued/storage';
import { buildRpcUserExecutionSource, handleExecute } from '../execute-handler.js';
import { createFormResponseBatches } from '../form-response-batches.js';
import { makeFormResponseHandlers } from '../form-response-handler.js';
import { createManifestRegistry } from '../manifest-loader.js';
import type { ClientTokenRecord } from '../pairing/client-tokens.js';
import { createRecipeStore } from '../recipe-store.js';
import { createSQLiteCollection } from '../sqlite-collection.js';
import { createFormResponseBatchStore } from '../storage/form-response-batch-store.js';
import { createFormResponseStore } from '../storage/form-response-store.js';
import type { ExecuteResponse } from '../types.js';
import type { WsClient } from '../ws-server.js';

const sessions: Database.Database[] = [];
afterEach(() => { for (const db of sessions.splice(0)) db.close(); });
const NOW = 1_790_000_000_000;
const OWNER = { ws: null, realm: 'test', connected_at: NOW, display_name: 'Browser', instance_id: 'owner-browser',
  client_token_id: 'web-token', client_kind: 'webclient' } satisfies WsClient;
const RECIPE: RecipeDefinition = {
  recipe_id: 'review-service-intake', version: 1, ttl: 60,
  metadata: { name: 'Review service intake', description: 'Review accepted responses', author: 'test', supported_platforms: ['test'] },
  event_triggers: [{ on: FORM_RESPONSE_ON_SHORTHAND, where: { form_definition_id: 'service-form' } }],
  variables: {}, prefetch_steps: [],
  steps: [{ id: 'message', transform: 'template', template: 'Review {{context.event.payload.record.submission_id}}' }],
  output: { render: [{ type: 'text', source: 'step.message' }] },
};
const result: ExecuteResponse = {
  recipe_id: RECIPE.recipe_id, recipe_hash: 'test', success: true, steps: [], errors: [],
  output: { render: [], sidebar: [] }, duration_ms: 0,
};
type Execute = Parameters<typeof createFormResponseBatches>[0]['execute'];

const setup = () => {
  const db = new Database(':memory:');
  sessions.push(db);
  const responses = createFormResponseStore(db);
  for (const [index, id] of ['first', 'second', 'third', 'another-form'].entries()) {
    responses.accept({ submission_id: id, endpoint_id: 'service-endpoint', form_definition_id: index === 3 ? 'other' : 'service-form',
      definition_snapshot: { fields: [] }, values: { request: 'Private visitor answer' }, visitor: { email: 'visitor@example.test' },
      submitted_at: NOW + index, accepted_at: NOW + index + 100 });
  }
  const recipes = createRecipeStore('/nonexistent');
  recipes.register(structuredClone(RECIPE));
  recipes.register({ ...structuredClone(RECIPE), recipe_id: 'first-only',
    event_triggers: [{ on: FORM_RESPONSE_ON_SHORTHAND, where: { id: 'first' } }] });
  const token: ClientTokenRecord = { token_id: OWNER.client_token_id, issued_at: NOW, client_kind: 'webclient', client_label: null,
    revoked_at: null, revocation_reason: null, last_used_at: null, metadata: { instance_id: OWNER.instance_id } };
  const auditLog = createAuditLogStore(createSQLiteCollection<AuditEntry>(db, 'response_batch_test_logs'), createInMemoryCollection<ActivityEntry>());
  let canRun = true;
  const runtime = (execute: Execute = (input, beforeRunStart) => handleExecute({
    recipeStore: recipes, executorConfig: { manifests: createManifestRegistry('/nonexistent') }, baseVault: {}, auditLog,
  }, {
    recipe_id: input.recipe_id, context: input.context, trigger_source: 'manual', instance_id: input.actor.instance_id,
    execution_source: buildRpcUserExecutionSource({ instance_id: input.actor.instance_id, client_token_id: input.actor.token_id }),
  }, { beforeRunStart, retainRunAudit: true })) => {
    const service = createFormResponseBatches({ db, responses, recipes, auditLog, tokens: { get: id => id === token.token_id ? token : null },
      execute, now: () => NOW, canRun: () => canRun });
    const rpc = makeFormResponseHandlers({ store: responses, batches: service })!.handlers;
    const review = async (ids: string[]) => {
      const preview = await rpc['form_response.batch.preview']({ submission_ids: ids }, OWNER);
      const recipe = preview.recipes.find(choice => choice.recipe_id === RECIPE.recipe_id)!;
      return { request_id: randomUUID(), recipe_id: recipe.recipe_id, recipe_revision: recipe.revision,
        selection_revision: preview.selection_revision, submission_ids: ids };
    };
    return { service, rpc, review,
      view: async (id: string): Promise<FormResponseBatch> => (await rpc['form_response.batch.list'](undefined, OWNER)).batches.find(b => b.batch_id === id)! };
  };
  return { db, runtime, responses, token, auditLog, setCanRun: (value: boolean) => { canRun = value; } };
};

it('offers only recipes matching the full same-form selection and runs it through normal owner execution', async () => {
  const h = setup();
  const { rpc, review, service, view } = h.runtime();
  await expect(rpc['form_response.batch.list'](undefined, { ...OWNER, client_kind: 'bridge' }))
    .rejects.toMatchObject({ code: 'unauthorized' });
  await expect(rpc['form_response.batch.preview']({ submission_ids: ['first', 'another-form'] }, OWNER))
    .rejects.toMatchObject({ code: 'bad_request' });
  const selection = ['first', 'second'];
  const preview = await rpc['form_response.batch.preview']({ submission_ids: selection }, OWNER);
  expect(preview.recipes.map(recipe => recipe.recipe_id)).toEqual([RECIPE.recipe_id]);
  const request = await review(selection);
  const batch = await rpc['form_response.batch.start'](request, OWNER);
  expect(await rpc['form_response.batch.start'](request, OWNER)).toEqual(batch);
  await expect(rpc['form_response.batch.start']({ ...request, request_id: randomUUID() }, OWNER))
    .rejects.toMatchObject({ code: 'conflict' });
  await service.tick();
  await service.tick();
  const finished = await view(batch.batch_id);
  expect(finished.items.map(row => [row.submission_id, row.state])).toEqual([['first', 'succeeded'], ['second', 'succeeded']]);
  const [first, second] = finished.items;
  expect(first!.run_id).not.toBe(second!.run_id);
  expect(await h.auditLog.get(first!.run_id!)).toMatchObject({ recipe_id: RECIPE.recipe_id, trigger_source: 'manual',
    commit_status: 'succeeded', instance_id: OWNER.instance_id });
});

it('leaves later rows queued at an ordinary approval and continues from the existing run after a worker restart', async () => {
  const h = setup();
  const calls: unknown[] = [];
  const heldRun = 'existing-approval-anchor';
  const append = (status: 'awaiting_approval' | 'succeeded') => h.auditLog.append(buildAuditEntry({
    run_id: heldRun, recipe_id: RECIPE.recipe_id, recipe_hash: 'test', now: NOW, duration_ms: 0, errors: [],
    commit_status: status, config_snapshot: {}, trigger_source: 'manual', instance_id: OWNER.instance_id,
  }));
  const execute: Execute = async ({ context }, start) => {
    const payload = (context.event as { payload: unknown }).payload;
    calls.push(payload);
    if (calls.length === 1) {
      start(heldRun);
      await append('awaiting_approval');
      return { ...result, success: false, awaiting_approval: true };
    }
    start('next-response-run');
    return result;
  };
  const first = h.runtime(execute);
  const batch = await first.rpc['form_response.batch.start'](await first.review(['first', 'second']), OWNER);
  h.setCanRun(false);
  await first.service.tick();
  expect(calls).toHaveLength(0);
  h.setCanRun(true);
  await first.service.tick();
  await first.service.stop();
  const restarted = h.runtime(execute);
  await restarted.service.tick();
  expect((await restarted.view(batch.batch_id)).items.map(row => row.state)).toEqual(['awaiting_approval', 'queued']);
  expect(calls).toHaveLength(1);
  expect(JSON.stringify(calls[0])).not.toContain('Private visitor answer');
  expect(JSON.stringify(calls[0])).not.toContain('visitor@example.test');
  await append('succeeded');
  await restarted.service.tick();
  expect(calls).toHaveLength(2);
  expect((await restarted.view(batch.batch_id)).items.map(row => [row.state, row.run_id]))
    .toEqual([['succeeded', heldRun], ['succeeded', 'next-response-run']]);
});

it('retries only the selected pre-start refusal and holds an interrupted started attempt for review', async () => {
  const h = setup();
  let calls = 0;
  const service = h.runtime(async (_input, start) => {
    const call = ++calls;
    if (call === 2) throw new RpcError('connection_required', 'Set up the connection first.', 409);
    start(`run-${call}`);
    return result;
  });
  const job = await service.rpc['form_response.batch.start'](await service.review(['first', 'second', 'third']), OWNER);
  await service.service.tick();
  await service.service.tick();
  const beforeRetry = await service.view(job.batch_id);
  expect(beforeRetry.items.map(row => row.state)).toEqual(['succeeded', 'retryable', 'queued']);
  const raw = createFormResponseBatchStore(h.db);
  const dispatched = raw.claim()!;
  expect(dispatched.submission_id).toBe('third');
  expect(raw.bindRun(dispatched, 'interrupted-run')).toBe(true);
  await service.service.stop();
  const interruptedExecute = vi.fn<Execute>(async (_input, start) => { start('retry-second'); return result; });
  const restarted = h.runtime(interruptedExecute);
  const retry = { batch_id: job.batch_id, submission_id: 'second', expected_attempt: 1 };
  await restarted.rpc['form_response.batch.retry'](retry, OWNER);
  await restarted.service.tick();
  await restarted.rpc['form_response.batch.retry'](retry, OWNER);
  await restarted.service.tick();
  expect(interruptedExecute).toHaveBeenCalledTimes(1);
  expect((await restarted.view(job.batch_id)).items.map(row => [row.state, row.attempt, row.run_id]))
    .toEqual([['succeeded', 1, 'run-1'], ['succeeded', 2, 'retry-second'], ['needs_review', 1, 'interrupted-run']]);
});

it('checks the selected response again at the dispatch boundary and stops queued rows', async () => {
  const h = setup();
  const dispatch = vi.fn();
  const { rpc, review, service, view } = h.runtime(async (_input, start) => {
    h.responses.setLifecycleState('first', 'in_review', NOW + 200);
    start('never-started');
    dispatch();
    return result;
  });
  const batch = await rpc['form_response.batch.start'](await review(['first', 'second']), OWNER);
  await service.tick();
  expect(dispatch).not.toHaveBeenCalled();
  await rpc['form_response.batch.stop']({ batch_id: batch.batch_id }, OWNER);
  await service.tick();
  expect((await view(batch.batch_id)).items.map(row => row.state)).toEqual(['blocked', 'cancelled']);
});
