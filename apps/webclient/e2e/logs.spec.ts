import type {
  ActiveExecutionEntry, Commit, ExecutionGetResponse, ExecutionListQuery, RecipeError, RecordsOwnerGetRequest, RunAnchorStatus, RunFeedRow,
  RunGatewayCallTraceEntry, RunYield,
} from '@recued/contracts';
import Database from 'better-sqlite3';
import { buildAuditEntry, createAuditLogStore, createCheckpointStore, createCommitStore, createInMemoryCollection, type AuditEntry } from '@recued/storage';
import { expect, test, type Page } from '@playwright/test';
import { makeExecutionFeedHandlers } from '../../../backend/server/src/execution-feed-handler.js';
import { ensureCommitSchema, ensureMemorySchema } from '../../../backend/server/src/memory-schema.js';
import { createOwnerStorage } from '../../../backend/server/src/owner-storage.js';
import { makeOwnerStorageRpcHandlers } from '../../../backend/server/src/owner-storage-rpc.js';
import { createSQLiteCollection } from '../../../backend/server/src/sqlite-collection.js';
import { webclientCaller } from './helpers/handler-fixtures.js';
import {
  FIXED_NOW, HARNESS_URL, LIVE_CONTROL_RUN_CONTROL, LIVE_CONTROL_TOGGLE,
  SHARED_PROVENANCE, SHARED_PROVENANCE_DETAIL, SHARED_PROVENANCE_PRIMARY, SHELL_TOPBAR,
  installFullAppHooks,
} from './helpers/full-app.js';
import { openStorageKind, previewStorage, storageAction, storageForm } from './helpers/storage-fixture.js';

/** Logs and shared live-control journeys, including Chat and reconnect recovery. */
const LOGS_DETAIL_HEADING = 'data-recued-logs-detail-heading';
const LOGS_LOAD_MORE = 'data-recued-logs-load-more';
const LOGS_ROW = 'data-recued-logs-row';
const LOGS_ACTION = 'data-recued-logs-action';
const LOGS_ACTIVE_ROW = 'data-recued-logs-active-row';
const LOGS_PASS_ROW = 'data-recued-logs-pass-row';
const LOGS_ERROR = 'data-recued-logs-error';

installFullAppHooks();

const openHistoryFilters = async (page: Page): Promise<void> => {
  await page.locator('.logs-filter-more > summary').click();
  await expect(page.locator('.logs-filter-more')).toHaveAttribute('open', '');
};

test('a kept run and its recorded step survive Storage cleanup at the original link', async ({ page }) => {
  const db = new Database(':memory:');
  try {
    const now = FIXED_NOW;
    const old = now - 400 * 86_400_000;
    const auditLog = createAuditLogStore(createSQLiteCollection<AuditEntry>(db, 'audit_entries'), createSQLiteCollection(db, 'audit_activities'));
    ensureMemorySchema(db);
    const storedCommits = createSQLiteCollection<Commit>(db, 'commits');
    ensureCommitSchema(db);
    const commitStore = createCommitStore(storedCommits);
    for (const [run_id, recipe_id] of [['customer-run', 'Customer update'], ['routine-run', 'Routine sync']] as const) {
      await auditLog.append(buildAuditEntry({ run_id, recipe_id, recipe_hash: recipe_id, now: old + 30,
        duration_ms: 30, commit_status: 'succeeded', config_snapshot: {}, errors: [], trigger_url: null,
        trigger_source: 'manual', instance_id: 'kept-run-server' }));
      await commitStore.writePending({
        commit_id: run_id + '-step', request_id: run_id, kind: 'action', ingredient: 'mail', tool: 'send',
        args: {}, source: { actor: 'user_self', channel: 'user', user_id: 'fixture-owner', client_token_id: 'fixture-client' },
        channel_session_id: 'owner-session',
        correlation_id: run_id, dispatch_depth: 0, idempotency_key: run_id + '-idem', dispatched_at: old,
      });
      await commitStore.recordOutcome(run_id + '-step', { status: 'succeeded', completed_at: old + 30 });
    }
    const handlers = {
      ...makeExecutionFeedHandlers({ db, auditLog, checkpointStore: createCheckpointStore(createInMemoryCollection()),
        commitStore, serverInstanceId: 'kept-run-server' })!.handlers,
      ...makeOwnerStorageRpcHandlers({ storage: createOwnerStorage({ db, auditLog, now: () => now }) })!.handlers,
    };
    const owner = webclientCaller('keep-webclient');
    await page.exposeFunction('__keptRunRpc', async (method: string, args: never) => {
      const handler = handlers[method as keyof typeof handlers];
      if (!handler) return undefined;
      try { return { result: await handler(args, owner) }; }
      catch (error) {
        return { error: { code: String((error as { code?: string }).code ?? 'unavailable'),
          message: error instanceof Error ? error.message : String(error) } };
      }
    });
    await page.addInitScript(() => Object.assign(window, { __connectionsFixture: (method: string, args: unknown) =>
      (window as unknown as { __keptRunRpc(method: string, args: unknown): Promise<unknown> }).__keptRunRpc(method, args) }));
    await page.clock.setFixedTime(now);
    await page.setViewportSize({ width: 390, height: 844 });
    const link = '#logs/customer-run';
    await page.goto(`${HARNESS_URL}?data=today${link}`);
    const detail = page.getByRole('region', { name: 'Run detail', exact: true });
    const keep = detail.getByRole('region', { name: 'Run actions' }).getByRole('button', { name: 'Keep run', exact: true });
    await expect(keep).toBeVisible();
    await keep.press('Enter');
    const release = detail.getByRole('button', { name: 'Stop keeping', exact: true });
    await expect(release).toBeFocused();
    await page.reload();
    await expect(release).toBeVisible();
    await page.evaluate(() => window.__app.setHash('#logs'));
    await openHistoryFilters(page);
    await page.getByRole('combobox', { name: 'Retention', exact: true }).selectOption('kept');
    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(page.locator(`[${LOGS_ROW}]`)).toHaveCount(1);
    await expect(page.locator(`[${LOGS_ROW}="customer-run"]`)).toBeVisible();

    const openCleanup = async () => {
      await page.evaluate(() => window.__app.setHash('#settings/server/storage'));
      await openStorageKind(page);
      await previewStorage(page);
    };
    await openCleanup();
    await expect(storageForm(page).locator('.storage-space-preview')).toContainText('1 run will stay because you chose to keep it in Logs.');
    await storageAction(page, 'run').click();
    const receipt = storageForm(page).locator('.storage-space-receipt');
    await expect(receipt).toContainText('Deleted 1 run.');
    await expect(receipt).toContainText('1 run stayed because you chose to keep it in Logs.');
    expect(await auditLog.get('routine-run')).toBeNull();

    await page.evaluate(hash => window.__app.setHash(hash), link);
    await expect(release).toBeVisible();
    await detail.getByText('Technical evidence', { exact: true }).click();
    await expect(detail.getByText('mail / send', { exact: true })).toBeVisible();
    await release.click();
    await expect(detail.getByRole('button', { name: 'Keep run', exact: true })).toBeVisible();
    await openCleanup();
    await storageAction(page, 'run').click();
    await expect(receipt).toContainText('Deleted 1 run.');
    expect(await auditLog.get('customer-run')).toBeNull();
  } finally { db.close(); }
});

test('a failed run opens its committed Records rows and keeps the receipt when a row is replaced', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const owner = { publisher: 'publisher-b', pack_slug: 'same-board' };
    const targets = new Map([['job-014', '1'.repeat(32)], ['job-032', '2'.repeat(32)]]);
    const now = Date.now();
    const per_call_trace: RunGatewayCallTraceEntry[] = [...targets].map(([id, incarnation], index) => ({
      commit_id: 'update-' + index, kind: 'action', ingredient: 'job-board', tool: 'update',
      decision: 'allowed', verdict: 'succeeded', dispatched_at: now - 300,
      local_receipt: { kind: 'records', receipt_id: 'lmr_00000000-0000-0000-0000-00000000000' + index, committed_at: now - 200 },
      records_update: { owner, entity: 'job', id, incarnation, changed_fields: ['title'] },
    }));
    per_call_trace.push({
      commit_id: 'update-2', kind: 'action', ingredient: 'job-board', tool: 'update',
      decision: 'blocked', verdict: 'failed', dispatched_at: now - 100,
    });
    window.__connectionsFixture = async (method, raw) => {
      if (method === 'execution.get' && (raw as { run_id?: string }).run_id === 'records-partial') {
        const errors = [{
          error_id: 'stale-row', code: 'RECORDS_CONFLICT', message: 'The third record changed since review.',
          severity: 'error', source: { recipe_id: 'update-jobs', step_id: 'update-third' },
          timestamp: new Date(now).toISOString(), retryable: false, details: {},
        }];
        return { result: { run: {
          audit: {
            run_id: 'records-partial', recipe_id: 'update-jobs', recipe_hash: 'fixture-hash', status: 'failed',
            origin: { actor: 'user_self', channel: 'user', label: 'User' },
            started_at: now - 600, finished_at: now, duration_ms: 600, trigger_source: 'manual', instance_id: null,
          },
          approvals: { checkpoints: [] }, errors, links: [], gateway: { policy_result: 'blocked', per_call_trace },
        } } };
      }
      if (method !== 'records.get') return undefined;
      const { id, entity, owner: requestOwner, expected_incarnation } = raw as RecordsOwnerGetRequest;
      const original = targets.get(id);
      if (!original || entity !== 'job' || requestOwner.publisher !== owner.publisher || requestOwner.pack_slug !== owner.pack_slug) return undefined;
      const replaced = id === 'job-032' && sessionStorage.getItem('fixture-replaced-job') === 'yes';
      if (expected_incarnation !== (replaced ? '3'.repeat(32) : original)) return { result: { record: null, diagnostics: null } };
      return { result: {
        record: { id, title: 'Reviewed ' + id, _record: { entity, version: 3, revision: 2, created_at: now - 3_000, updated_at: now - 200 } },
        diagnostics: null, verified_incarnation: expected_incarnation,
      } };
    };
  });
  await page.goto(`${HARNESS_URL}?journey=verification&data=records-navigation&records_browse=1#logs/records-partial`);
  const changes = page.getByRole('region', { name: 'Confirmed record changes', exact: true });
  await expect(changes.getByRole('link')).toHaveCount(2);
  await expect(changes.getByText('publisher-b/same-board · job').first()).toBeVisible();
  await expect(page.getByText('The third record changed since review.', { exact: true })).toBeVisible();

  await changes.getByRole('link', { name: 'Open record job-014' }).click();
  await expect(page.getByRole('region', { name: 'job-014', exact: true }).getByText('Reviewed job-014', { exact: true })).toBeVisible();
  await page.goBack();
  await changes.getByRole('link', { name: 'Open record job-032' }).click();
  await expect(page.getByRole('region', { name: 'job-032', exact: true }).getByText('Reviewed job-032', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/#data\/records\/publisher-b\/same-board\/job\/job-032\/incarnation\/2{32}$/);

  await page.evaluate(() => sessionStorage.setItem('fixture-replaced-job', 'yes'));
  await page.reload();
  await expect(page.getByRole('alert').filter({ hasText: 'The record from this run was removed or replaced.' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'job-032', exact: true })).toHaveCount(0);
  await page.goBack();
  await expect(changes.getByRole('link')).toHaveCount(2);
});

test('Runs requests a fresh approval and links the two run records', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    let attempts = 0;
    const at = Date.now();
    window.__connectionsFixture = async (method, raw) => {
      const { run_id } = (raw ?? {}) as { run_id?: string };
      if (method === 'execution.approval.request_again' && run_id === 'expired-run') {
        attempts += 1;
        if (attempts === 1) return { error: { code: 'unavailable', message: 'Could not open the approval. Try again.' } };
        return { result: { run_id: 'continued-run', ask_id: 'fresh-approval' } };
      }
      if (method !== 'execution.get' || (run_id !== 'expired-run' && run_id !== 'continued-run')) return undefined;
      const original = run_id === 'expired-run';
      const status = original ? 'failed' : 'awaiting_approval';
      const policy_result = original ? 'not-recorded' : 'approval-requested';
      const errors = original ? [{
        error_id: 'expired', code: 'RECIPE_APPROVAL_TIMEOUT', message: 'Approval expired.',
        severity: 'error', source: { recipe_id: 'ticket-update', step_id: 'notify', ingredient_slug: null },
        timestamp: new Date(at).toISOString(), retryable: false, details: {},
      }] : [];
      return { result: { run: {
        audit: {
          run_id, recipe_id: 'ticket-update', recipe_hash: 'fixture-hash', status,
          origin: { actor: 'user_self', channel: 'user', label: 'User' },
          started_at: at - 600, finished_at: at, duration_ms: 600, errors,
          trigger_source: 'manual', instance_id: null,
        },
        approvals: { checkpoints: [], ...(!original ? { ask_id: 'fresh-approval' } : {}) },
        errors, links: [], gateway: { policy_result, per_call_trace: [] },
        ...(original ? {
          approval_recovery: attempts < 2
            ? { state: 'available', step_id: 'notify', expires_at: at + 86_400_000 }
            : { state: 'requested', run_id: 'continued-run', ask_id: 'fresh-approval' },
        } : { recovered_from_run_id: 'expired-run' }),
      } } };
    };
  });
  await page.goto(`${HARNESS_URL}?journey=verification#logs/expired-run`);
  await expect(page.getByRole('heading', { name: 'Approval expired' })).toBeVisible();
  const request = page.getByRole('button', { name: 'Request approval again' });
  await request.press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: 'Could not open the approval.' })).toBeVisible();
  await expect(request).toBeFocused();
  await request.press('Enter');
  await expect(page).toHaveURL(/#logs\/continued-run$/);
  await expect(page.getByRole('link', { name: 'Review approval' })).toHaveAttribute('href', '#approvals/fresh-approval');
  await page.getByRole('link', { name: 'Open original run' }).click();
  await expect(page.getByRole('heading', { name: 'Approval expired' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open continuation' })).toHaveAttribute('href', '#logs/continued-run');
});

test('Logs prepares editable previous inputs and waits for the owner to run', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await page.addInitScript(() => {
    const recipeId = 'find-renewals';
    const hash = 'renewal-version';
    const dishId = 'dsh_renewals';
    const config = { query: 'renewals in May', limit: 12, include_done: false };
    const now = Date.now();
    const errors: RecipeError[] = [{
      error_id: 'policy-fixture-find-renewals', code: 'RECIPE_POLICY_DENIED', message: 'The recipe was refused before it started.',
      severity: 'fatal', timestamp: new Date(now).toISOString(), retryable: false,
      source: { recipe_id: recipeId, step_id: 'search', ingredient_slug: null }, details: {},
    }];
    window.__connectionsFixture = async (method, raw) => {
      const args = (raw ?? {}) as { recipe_id?: string; run_id?: string };
      if (method === 'execution.get' && args.run_id === 'blocked-renewals') {
        return { result: { run: {
          audit: {
            run_id: args.run_id, recipe_id: recipeId, recipe_hash: hash, status: 'failed',
            origin: { actor: 'user_self', channel: 'user', label: 'user_self' },
            started_at: now, finished_at: now, duration_ms: 0, trigger_source: 'manual', instance_id: null, errors,
          },
          approvals: { checkpoints: [] }, errors, links: [],
          gateway: { policy_result: 'blocked', per_call_trace: [] }, prepare_retry_available: true,
        } } satisfies ExecutionGetResponse };
      }
      if (method === 'execution.retry.prepare' && args.run_id === 'blocked-renewals') {
        return { result: { recipe_id: recipeId, recipe_hash: hash, dish_id: dishId, config } };
      }
      if (method === 'dishes.list' && args.recipe_id === recipeId) {
        return { result: { dishes: [{
          dish_id: dishId, recipe_id: recipeId, publisher_id: 'local', name: 'Weekly renewals',
          enabled: true, is_default: true, created_at: now, config_overlay: { limit: 25 },
        }] } };
      }
      if (method === 'recipe.get' && args.recipe_id === recipeId) {
        return { result: { recipe: {
          recipe_id: recipeId, recipe_hash: hash, publisher_id: 'local', installed_at: now,
          version: 1, source: 'pair-sync',
          recipe: {
            recipe_id: recipeId, version: 1, ttl: 60,
            metadata: { name: 'Find renewals', description: '', author: 'Local', supported_platforms: [], tags: [] },
            variables: {
              query: { label: 'Search phrase', type: 'text' },
              limit: { label: 'Maximum matches', type: 'number' },
              include_done: { label: 'Include closed', type: 'boolean', default: true },
            },
            steps: [], prefetch_steps: [], output: { render: [] },
          },
        } } };
      }
      if (method === 'execute' && args.recipe_id === recipeId) {
        sessionStorage.setItem('logs-retry-execute', JSON.stringify(raw));
        return { result: {
          success: true, recipe_id: recipeId, recipe_hash: hash, run_id: 'fresh-renewals',
          output: { render: [], sidebar: [] }, steps: [], errors: [], duration_ms: 50,
        } };
      }
      return undefined;
    };
  });

  await page.goto(`${HARNESS_URL}?journey=verification#logs/blocked-renewals`);
  const prepare = page.getByRole('button', { name: 'Prepare retry', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Run a Recipe' });
  await expect(prepare).toBeVisible();
  const executions = await page.evaluate(() => window.__app.rpcCallCount('execute'));
  await prepare.press('Enter');
  await expect(dialog.getByText(/Prefilled from the previous run of “Weekly renewals”/u)).toBeVisible();
  await expect(dialog.getByLabel('Search phrase')).toHaveValue('renewals in May');
  await expect(dialog.getByLabel('Maximum matches')).toHaveValue('12');
  await expect(dialog.getByLabel('Include closed')).not.toBeChecked();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(prepare).toBeFocused();
  expect(await page.evaluate(() => window.__app.rpcCallCount('execute'))).toBe(executions);

  await prepare.press('Enter');
  await dialog.getByLabel('Search phrase').fill('renewals in June');
  await dialog.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(dialog.getByRole('status').filter({ hasText: 'Run completed' })).toBeVisible();
  const request = await page.evaluate(() => JSON.parse(sessionStorage.getItem('logs-retry-execute')!));
  expect(request).toEqual({
    recipe_id: 'find-renewals', expected_recipe_hash: 'renewal-version', dish_id: 'dsh_renewals', trigger_source: 'manual',
    config: { query: 'renewals in June', limit: 12, include_done: false },
  });
});

declare global {
  interface Window {
    __connectionsFixture?: (method: string, args: unknown) => Promise<{ result?: unknown; error?: { code: string; message: string } } | undefined>;
    __logsManagementQueries?: ExecutionListQuery[];
    __logsManagementFailList?: boolean;
  }
}

const installManagementFixture = async (page: Page, options: { queueId?: string | null; recordedError?: string } = {}): Promise<void> => {
  const now = 1_700_000_000_000;
  const tally = (failed: number, total = 12, stopped_at: string | null = null): RunYield =>
    ({ steps_run: 2, steps_skipped: 0, items_total: total, items_failed: failed, stopped_at });
  const cases: Array<{ id: string; name: string; status: RunAnchorStatus; yield?: RunYield }> = [
    { id: 'finished', name: 'Completed import', status: 'succeeded', yield: tally(0) },
    { id: 'partial', name: 'Partially completed import', status: 'succeeded', yield: tally(3) },
    { id: 'refused', name: 'Refused import items', status: 'succeeded', yield: tally(12) },
    { id: 'stopped', name: 'Recipe stop condition', status: 'succeeded', yield: tally(0, 0, 'nothing_new') },
    { id: 'approval', name: 'Owner approval hold', status: 'awaiting_approval' },
    { id: 'peer', name: 'Peer reply hold', status: 'awaiting_peer' },
    { id: 'unknown', name: 'Uncertain external change', status: 'in_doubt', yield: tally(3) },
    { id: 'failed', name: 'Failed import', status: 'failed' },
    { id: 'cancelled', name: 'Cancelled import', status: 'cancelled' },
    { id: 'killed', name: 'Stopped by owner', status: 'killed' },
    { id: 'legacy', name: 'Older recorded run', status: 'succeeded' },
    { id: 'zero', name: 'Run without counted items', status: 'succeeded', yield: tally(0, 0) },
  ];
  const rows: RunFeedRow[] = cases.map((entry, index) => ({
    run_id: `history-${entry.id}`, recipe_id: 'fixture/run-management', name: entry.name,
    started_at: now - 4_000 - index * 1_000, finished_at: now - 2_000 - index * 1_000, duration_ms: 2_000,
    origin: { actor: 'user_self', label: 'user_self', channel: 'user' }, status: entry.status,
    policy_result: entry.status === 'awaiting_approval' ? 'approval-requested' : entry.status === 'failed' ? 'denied' : 'allowed',
    links: [], ...(entry.yield === undefined ? {} : { run_yield: entry.yield }),
  }));
  const run: ActiveExecutionEntry = {
    entry_kind: 'run', run_id: 'management-running', recipe_id: 'fixture/run-management', step_id: 'import',
    lane: 'local-heavy', state: 'running', origin: 'attended', source: { channel: 'user', actor: 'user_self', user_id: 'fixture-owner', client_token_id: 'fixture-client' },
    started_at: now - 30_000, slot_acquired_at: now - 15_000, intent: 'Import reviewed contacts',
    progress: { contract: 'silent', stalled: false }, kill: { mechanism: 'abandon_await', run_id: 'management-running' },
  };
  const entries: ActiveExecutionEntry[] = [run,
    { ...run, entry_kind: 'queued-call', run_id: 'management-queued',
      ...(options.queueId === null ? {} : { queued_call_id: options.queueId ?? 'management-call' }),
      state: 'waiting_slot', intent: 'Wait for import capacity' },
    { ...run, entry_kind: 'detached-job', run_id: 'management-detached', state: 'detached', intent: 'Watch for a recorded result', progress: { contract: 'silent', stalled: true } },
  ];
  await page.addInitScript(({ history, active, recordedError }) => {
    let current = [...active];
    window.__logsManagementQueries = [];
    window.__connectionsFixture = async (method, raw) => {
      const args = (raw ?? {}) as ExecutionListQuery & { run_id?: string; queued_call_id?: string };
      if (method === 'execution.list') {
        window.__logsManagementQueries!.push(args);
        if (window.__logsManagementFailList) {
          window.__logsManagementFailList = false;
          return { error: { code: 'UNAVAILABLE', message: 'History could not be refreshed.' } };
        }
        const filtered = history.filter(row => (args.status === undefined || args.status.includes(row.status))
          && (args.origin === undefined || args.origin.includes(row.origin.actor))
          && (args.recipe_id === undefined || args.recipe_id === row.recipe_id)
          && (args.since === undefined || row.started_at >= args.since));
        const offset = args.cursor === undefined ? 0 : filtered.findIndex(row => row.run_id === args.cursor?.last_run_id) + 1;
        const runs = filtered.slice(offset, offset + 4);
        const last = runs.at(-1);
        return { result: { runs, ...(last === undefined || offset + runs.length >= filtered.length ? {} : {
          next_cursor: { last_run_id: last.run_id, last_started_at: last.started_at },
        }) } };
      }
      if (method === 'recipe.list') return { result: { recipes: [{ recipe_id: 'fixture/run-management', name: 'Run management fixture' }] } };
      if (method === 'execution.get') {
        const row = history.find(row => row.run_id === args.run_id);
        if (!row) return { result: { run: null } };
        const errors = row.run_id === 'history-failed' && recordedError ? [{
          error_id: 'failed-import', code: 'RECIPE_POLICY_DENIED', message: recordedError, severity: 'error',
          source: { recipe_id: row.recipe_id, step_id: 'import', ingredient_slug: null },
          details: {}, timestamp: new Date(row.finished_at).toISOString(), retryable: false,
        }] : [];
        return { result: { run: {
          audit: { ...row, recipe_hash: 'fixture-hash', trigger_source: 'manual', instance_id: 'fixture-server', errors },
          approvals: { checkpoints: [] }, errors, links: [], gateway: { policy_result: row.policy_result, per_call_trace: [] },
        } } };
      }
      if (method === 'execution.active') return { result: { entries: current,
        lanes: [{ lane: 'local-heavy', capacity: 1, in_use: current.some(row => row.state === 'running') ? 1 : 0,
          queued: current.filter(row => row.entry_kind === 'queued-call').length, oldest_wait_ms: 3_000 }],
      } };
      if (method === 'execution.kill') {
        current = current.filter(row => row.run_id !== args.run_id);
        return { result: { status: 'killed' } };
      }
      if (method === 'execution.cancel') {
        current = current.filter(row => row.queued_call_id !== args.queued_call_id);
        return { result: { status: 'cancelled_before_dispatch' } };
      }
      if (method === 'execution.promote') return { result: { status: 'promoted' } };
      return undefined;
    };
  }, { history: rows, active: entries, recordedError: options.recordedError });
};

const RUN_SUMMARY = '[data-recued-logs-run-summary]';
const RUN_SUMMARY_STATUS = '[data-recued-logs-run-summary-status]';
const refreshLogsHistory = async (page: Page, cursor = 400): Promise<void> => {
  const before = await page.evaluate(() => window.__app.rpcCallCount('execution.list'));
  await page.evaluate(nextCursor => window.__app.fireMessage({
    type: 'server_event', event: { kind: 'session_lifecycle', session_id: 'session-verification',
      state: 'closed', prev_state: 'active', cursor: nextCursor },
  }), cursor);
  await page.waitForFunction(previous => window.__app.rpcCallCount('execution.list') > previous, before);
  await expect(page.locator('[data-recued-logs-route]')).toHaveAttribute('data-recued-logs-history-loading', 'false');
};

declare global {
  interface Window {
    __logsSummaryCopy?: { texts: string[]; resolve?: () => void; reject?: () => void };
  }
}
const deferRunSummaryClipboard = async (page: Page): Promise<void> => {
  await page.addInitScript(() => {
    const state = window.__logsSummaryCopy = { texts: [] } as NonNullable<Window['__logsSummaryCopy']>;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: (text: string) => {
        state.texts.push(text);
        return new Promise<void>((resolve, reject) => {
          state.resolve = resolve;
          state.reject = () => reject(new Error('private clipboard denial'));
        });
      },
    } });
  });
};

test('Chat stays usable when the platform getter is restricted', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'platform', {
      configurable: true,
      get() { throw new Error('private browser policy detail'); },
    });
  });
  await page.goto(`${HARNESS_URL}?chat=session#chat/new`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const find = page.getByRole('button', { name: 'Find', exact: true });
  await expect(find).toBeVisible();
  await expect(find).toHaveAttribute('title', 'Search everything on this server (Ctrl /)');
  await expect(page.getByRole('button', { name: 'Search your data', exact: true }))
    .toHaveAttribute('title', 'Search your data (Ctrl /)');
  await find.click();
  await expect(page).toHaveURL(/#data\/search$/);
  await expect(page.locator('body')).not.toContainText('private browser policy detail');
});

for (const blocked of ['navigator', 'locks', 'request']) {
  test(`Chat starts when Web Locks access throws at ${blocked}`, async ({ page }) => {
    await page.addInitScript(property => {
      const denied = (): never => { throw new Error('private browser policy detail'); };
      if (property === 'navigator') {
        Object.defineProperty(window, 'navigator', { configurable: true, get: denied });
      } else {
        Object.defineProperty(navigator, 'locks', {
          configurable: true,
          ...(property === 'locks' ? { get: denied }
            : { value: Object.defineProperty({}, 'request', { get: denied }) }),
        });
      }
    }, blocked);
    await page.goto(`${HARNESS_URL}?chat=session#chat/new`);
    await page.waitForFunction(() => window.__app?.ready === true);
    await expect(page.getByRole('textbox', { name: 'Message to Recued' })).toBeVisible();
    await page.getByRole('button', { name: 'Find', exact: true }).click();
    await expect(page).toHaveURL(/#data\/search$/);
    await expect(page.locator('body')).not.toContainText('private browser policy detail');
  });
}

for (const blocked of ['getUserMedia', 'codec getter', 'codec probe']) {
  test(`Chat starts when voice capability discovery throws at ${blocked}`, async ({ page }) => {
    await page.addInitScript(property => {
      const denied = (): never => { throw new Error('private browser policy detail'); };
      if (property === 'getUserMedia') {
        Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { get: denied });
      } else {
        Object.defineProperty(MediaRecorder, 'isTypeSupported',
          property === 'codec getter' ? { get: denied } : { value: denied });
      }
    }, blocked);
    await page.goto(`${HARNESS_URL}?chat=session#chat/new`);
    await page.waitForFunction(() => window.__app?.ready === true);
    const message = page.getByRole('textbox', { name: 'Message to Recued' });
    await expect(message).toBeVisible();
    await message.fill('Keep this draft');
    await expect(message).toHaveValue('Keep this draft');
    await expect(page.getByRole('button', { name: 'Record a voice note', exact: true })).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText('private browser policy detail');
  });
}

for (const width of [375, 1280]) {
  test(`Logs copies recorded run metadata by keyboard at ${width}px`, async ({ page, context, browserName }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${HARNESS_URL}?journey=verification&logs_summary=1#logs/run-verify`);
    await page.waitForFunction(() => window.__app?.ready === true);
    // WebKit permits clipboard reads; a trusted key gesture authorizes writes.
    await context.grantPermissions(browserName === 'webkit' ? ['clipboard-read'] : ['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin });
    const summary = page.locator(RUN_SUMMARY);
    const copy = summary.getByRole('button', { name: 'Copy run summary', exact: true });
    await copy.focus(); await page.keyboard.press('Enter');
    await expect(summary.locator(RUN_SUMMARY_STATUS)).toHaveText('Run summary copied.');
    await expect(copy).toBeFocused();
    const text = await page.evaluate(() => navigator.clipboard.readText());
    await summary.getByText('View run summary', { exact: true }).click();
    const field = summary.getByRole('textbox', { name: 'Run summary text' });
    expect(text).toBe(await field.inputValue());
    expect(text).toContain('Recipe: calendar/schedule-review\nRecipe hash: hash-verification-run\nRun ID: run-verify');
    expect(text).toContain('Recorded status: in_doubt\nPolicy result: released-after-approval');
    expect(text).toContain('Duration: 2000 ms\nSteps run: 4\nSteps skipped: 1\nItems attempted: 12\nFailed items: 3');
    expect(text).toContain('Error codes: BAD_INPUT');
    expect(text).not.toMatch(/private|server-verification|event-1/);
    await expect(field).toHaveAttribute('readonly', '');
    expect((await copy.boundingBox())!.height).toBeGreaterThanOrEqual(width === 375 ? 44 : 36);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await summary.scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath('logs-run-summary.png') });
  });
}

for (const mode of ['missing', 'denied', 'throwing-getter', 'throwing-write-getter']) {
  test(`Logs offers selectable summary text when clipboard access is ${mode}`, async ({ page }) => {
    const configureClipboard = (clipboardMode: string): void => {
      Object.defineProperty(navigator, 'clipboard', clipboardMode === 'throwing-getter'
        ? { configurable: true, get() { throw new Error('private clipboard detail'); } }
        : { configurable: true, value: clipboardMode === 'missing' ? undefined
          : clipboardMode === 'throwing-write-getter'
            ? Object.defineProperty({}, 'writeText', { get() { throw new Error('private clipboard detail'); } })
            : { writeText: () => Promise.reject(new Error('private clipboard detail')) } });
    };
    await page.addInitScript(configureClipboard, mode);
    await page.goto(`${HARNESS_URL}?journey=verification&logs_summary=1#logs/run-verify`);
    await page.waitForFunction(() => window.__app?.ready === true);
    const summary = page.locator(RUN_SUMMARY);
    await summary.getByRole('button', { name: 'Copy run summary', exact: true }).focus();
    await page.keyboard.press('Enter');
    const field = summary.getByRole('textbox', { name: 'Run summary text' });
    await expect(field).toBeVisible(); await expect(field).toBeFocused();
    expect(await field.evaluate((node: HTMLTextAreaElement) => node.selectionStart === 0 && node.selectionEnd === node.value.length)).toBe(true);
    await expect(summary.locator(RUN_SUMMARY_STATUS)).toHaveText('Recued could not copy it. Copy the summary below.');
    await expect(summary).not.toContainText('private clipboard detail');
    if (mode === 'denied') {
      await field.evaluate((node: HTMLTextAreaElement) => node.setSelectionRange(2, 10, 'backward'));
      await refreshLogsHistory(page);
      await expect(field).toBeFocused();
      expect(await field.evaluate((node: HTMLTextAreaElement) => [node.selectionStart, node.selectionEnd, node.selectionDirection]))
        .toEqual([2, 10, 'backward']);
      await expect(summary.locator('details')).toHaveAttribute('open', '');
      await summary.getByText('View run summary', { exact: true }).click();
      await refreshLogsHistory(page, 401);
      await expect(summary.locator('details')).not.toHaveAttribute('open', '');
    }
  });
}

test('Logs keeps summary copy single-flight and keyboard-owned through a background repaint', async ({ page }) => {
  await deferRunSummaryClipboard(page);
  await page.goto(`${HARNESS_URL}?journey=verification#logs/run-verify`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const summary = page.locator(RUN_SUMMARY);
  const copy = summary.getByRole('button', { name: 'Copy run summary', exact: true });
  await copy.focus(); await page.keyboard.press('Enter');
  await expect(copy).toHaveAttribute('aria-busy', 'true');
  await refreshLogsHistory(page);
  await expect(copy).toHaveAttribute('aria-disabled', 'true');
  await expect(copy).not.toHaveAttribute('disabled');
  await expect(copy).toBeFocused();
  await page.keyboard.press('Enter');
  expect(await page.evaluate(() => window.__logsSummaryCopy?.texts.length)).toBe(1);
  await page.evaluate(() => window.__logsSummaryCopy?.resolve?.());
  await expect(summary.locator(RUN_SUMMARY_STATUS)).toHaveText('Run summary copied.');
  await expect(copy).toBeFocused();
  await expect(copy).not.toHaveAttribute('aria-busy');
  expect(await summary.locator('textarea').inputValue()).toContain('Yield: Not recorded');
});

test('Logs keeps run summary and clipboard fallback usable across the desktop breakpoint', async ({ page }) => {
  const desktop = { width: 1280, height: 620 };
  await page.setViewportSize(desktop);
  await deferRunSummaryClipboard(page);
  await page.goto(`${HARNESS_URL}?journey=verification&logs_summary=1#logs/run-verify`);
  await page.waitForFunction(() => window.__app?.ready === true);

  const summary = page.locator(RUN_SUMMARY);
  const copy = summary.getByRole('button', { name: 'Copy run summary', exact: true });
  const disclosure = summary.getByText('View run summary', { exact: true });
  await expect(copy).toBeInViewport({ ratio: 1 });
  await expect(disclosure).toBeInViewport({ ratio: 1 });
  const payload = await summary.locator('textarea').inputValue();
  await copy.focus();
  await page.keyboard.press('Enter');
  await expect(copy).toHaveAttribute('aria-busy', 'true');

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(copy).toBeFocused();
  await expect(copy).toHaveAttribute('aria-busy', 'true');
  await page.evaluate(() => window.__logsSummaryCopy?.reject?.());
  const field = summary.getByRole('textbox', { name: 'Run summary text' });
  const fallback = summary.locator(RUN_SUMMARY_STATUS);
  await expect(fallback).toHaveText('Recued could not copy it. Copy the summary below.');
  await expect(field).toBeFocused();
  expect(await field.evaluate((node: HTMLTextAreaElement) => [node.selectionStart, node.selectionEnd])).toEqual([0, payload.length]);
  await field.evaluate((node: HTMLTextAreaElement) => node.setSelectionRange(2, 10, 'backward'));
  const original = await field.elementHandle();

  await page.setViewportSize(desktop);
  await expect(field).toBeFocused();
  expect(await original!.evaluate(node => node.isConnected && document.activeElement === node)).toBe(true);
  await expect(page.getByRole('region', { name: 'Run outcome' })).toBeInViewport({ ratio: 1 });

  await refreshLogsHistory(page);
  await expect(summary.locator('details')).toHaveAttribute('open', '');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(payload);
  expect(await field.evaluate((node: HTMLTextAreaElement) => [node.selectionStart, node.selectionEnd, node.selectionDirection]))
    .toEqual([2, 10, 'backward']);
  await expect(fallback).toHaveText('Recued could not copy it. Copy the summary below.');
  expect(await page.evaluate(() => window.__logsSummaryCopy?.texts)).toEqual([payload]);
});

for (const width of [375, 1280]) {
  test(`Logs preserves summary reading position and size through a refresh at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${HARNESS_URL}?journey=verification&logs_summary=1#logs/run-verify`);
    await page.waitForFunction(() => window.__app?.ready === true);
    const summary = page.locator(RUN_SUMMARY);
    const disclosure = summary.getByText('View run summary', { exact: true });
    await disclosure.click();
    const field = summary.getByRole('textbox', { name: 'Run summary text' });
    const before = await field.evaluate((node: HTMLTextAreaElement) => {
      node.style.height = '240px';
      node.scrollTop = node.scrollHeight;
      return { height: node.getBoundingClientRect().height, scrollTop: node.scrollTop };
    });
    expect(before.scrollTop).toBeGreaterThan(0);
    await expect(disclosure).toBeFocused();
    await refreshLogsHistory(page);
    await expect(disclosure).toBeFocused();
    expect(await field.evaluate((node: HTMLTextAreaElement) => ({
      height: node.getBoundingClientRect().height, scrollTop: node.scrollTop,
    }))).toEqual(before);
  });
}

for (const success of [true, false]) {
  test(`Logs ignores late clipboard ${success ? 'success' : 'denial'} after selecting another run`, async ({ page }) => {
    await deferRunSummaryClipboard(page);
    await page.goto(`${HARNESS_URL}?journey=verification&logs=paged#logs/run-verify`);
    await page.waitForFunction(() => window.__app?.ready === true);
    const summary = page.locator(RUN_SUMMARY);
    const copy = summary.getByRole('button', { name: 'Copy run summary', exact: true });
    await copy.click(); await expect(copy).toHaveAttribute('aria-busy', 'true');
    await page.getByRole('link', { name: 'Back to history' }).click();
    await page.locator(`[${LOGS_ACTION}="load-more"]`).click();
    await page.locator(`[${LOGS_ROW}="run-verify-older"] [${LOGS_ACTION}="open-detail"]`).click();
    await expect(summary).toHaveAttribute('data-recued-logs-run-summary', 'run-verify-older');
    await expect(copy).not.toHaveAttribute('aria-busy');
    await copy.focus();
    await page.evaluate(ok => ok ? window.__logsSummaryCopy?.resolve?.() : window.__logsSummaryCopy?.reject?.(), success);
    await expect(summary.locator(RUN_SUMMARY_STATUS)).toBeEmpty();
    await expect(summary.locator('details')).not.toHaveAttribute('open', '');
    await expect(copy).toBeFocused();
    expect(await summary.locator('textarea').inputValue()).toContain('Run ID: run-verify-older');
  });
}

test('Logs does not move a newer focus when a delayed clipboard denial arrives', async ({ page }) => {
  await deferRunSummaryClipboard(page);
  await page.goto(`${HARNESS_URL}?journey=verification#logs/run-verify`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const summary = page.locator(RUN_SUMMARY);
  await summary.getByRole('button', { name: 'Copy run summary', exact: true }).click();
  const back = page.getByRole('link', { name: 'Back to history' });
  await back.focus();
  await page.evaluate(() => window.__logsSummaryCopy?.reject?.());
  await expect(summary.locator(RUN_SUMMARY_STATUS)).toContainText('Recued could not copy it.');
  await expect(summary.getByRole('textbox', { name: 'Run summary text' })).toBeVisible();
  await expect(back).toBeFocused();
});

test('Logs ignores a pending summary copy after leaving the route', async ({ page }) => {
  await deferRunSummaryClipboard(page);
  await page.goto(`${HARNESS_URL}?journey=verification#logs/run-verify`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.locator(RUN_SUMMARY).getByRole('button', { name: 'Copy run summary', exact: true }).click();
  await page.evaluate(() => window.__app.setHash('#recipes'));
  await page.waitForFunction(() => window.__app.activeRoute() === 'recipes');
  await page.evaluate(() => window.__logsSummaryCopy?.reject?.());
  await expect(page.locator(RUN_SUMMARY)).toHaveCount(0);
  await expect(page).toHaveURL(/#recipes$/);
});

test('Logs offers a summary only after the exact run detail arrives', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?journey=verification&hold_rpc=execution.get#logs/run-verify`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await expect(page.locator('[data-recued-logs-detail]')).toContainText('Loading run-verify');
  await expect(page.locator(RUN_SUMMARY)).toHaveCount(0);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('execution.get'))).toBe(1);
  await expect(page.locator(RUN_SUMMARY)).toBeVisible();
});

test('Logs contains long run identifiers in mobile history and detail', async ({ page }) => {
  const longName = `Run${'N'.repeat(240)}`;
  const longRecipeId = `calendar/${'recipe'.repeat(40)}`;
  await page.setViewportSize({ width: 280, height: 480 });
  await page.goto(
    `${HARNESS_URL}?journey=verification&logs_text=long#logs`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const row = page.locator(`[${LOGS_ROW}="run-verify"]`);
  const title = row.getByRole('button');
  await expect(title).toHaveText(longName);
  const historyGeometry = await row.evaluate((node) => {
    const route = node.closest<HTMLElement>('[data-recued-logs-route]');
    const selectors = [
      '.logs-cell-title',
      'time',
    ];
    const elements = [
      node,
      ...selectors.map((selector) => node.querySelector<HTMLElement>(selector)),
    ].filter((element): element is HTMLElement => element !== null);
    return {
      elements: elements.map((element) => {
        const rect = element.getBoundingClientRect();
        return {
          left: rect.left,
          right: rect.right,
          scrollWidth: element.scrollWidth,
          clientWidth: element.clientWidth,
        };
      }),
      routeScrollWidth: route?.scrollWidth ?? 0,
      routeClientWidth: route?.clientWidth ?? 0,
    };
  });
  for (const bounds of historyGeometry.elements) {
    expect(bounds.left).toBeGreaterThanOrEqual(-0.5);
    expect(bounds.right).toBeLessThanOrEqual(280.5);
    expect(bounds.scrollWidth).toBeLessThanOrEqual(bounds.clientWidth);
  }
  expect(historyGeometry.routeScrollWidth)
    .toBeLessThanOrEqual(historyGeometry.routeClientWidth);

  await title.click();
  const heading = page.locator(`[${LOGS_DETAIL_HEADING}="run-verify"]`);
  await expect(heading).toHaveText(longName);
  const detail = page.locator('[data-recued-logs-detail="run-verify"]');
  await expect(detail).toContainText(longRecipeId);
  const detailGeometry = await detail.evaluate((node) => {
    const route = node.closest<HTMLElement>('[data-recued-logs-route]');
    const elements = [
      node,
      node.querySelector<HTMLElement>('[data-recued-logs-detail-heading]'),
      node.querySelector<HTMLElement>('.logs-detail-meta'),
      ...node.querySelectorAll<HTMLElement>('.logs-detail-meta > span'),
      ...node.querySelectorAll<HTMLElement>('.logs-detail-row'),
      ...node.querySelectorAll<HTMLElement>('.logs-row-links a'),
    ].filter((element): element is HTMLElement => element !== null);
    return {
      elements: elements.map((element) => {
        const rect = element.getBoundingClientRect();
        return {
          left: rect.left,
          right: rect.right,
          scrollWidth: element.scrollWidth,
          clientWidth: element.clientWidth,
        };
      }),
      routeScrollWidth: route?.scrollWidth ?? 0,
      routeClientWidth: route?.clientWidth ?? 0,
    };
  });
  for (const bounds of detailGeometry.elements) {
    expect(bounds.left).toBeGreaterThanOrEqual(-0.5);
    expect(bounds.right).toBeLessThanOrEqual(280.5);
    expect(bounds.scrollWidth).toBeLessThanOrEqual(bounds.clientWidth);
  }
  expect(detailGeometry.routeScrollWidth)
    .toBeLessThanOrEqual(detailGeometry.routeClientWidth);
});

test('Logs preserves outside-actor run provenance from history through detail', async ({ page }) => {
  await page.goto(
    `${HARNESS_URL}?journey=verification&reference_provenance=1#logs`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const row = page.locator(`[${LOGS_ROW}="run-verify"]`);
  const rowProvenance = row.locator(`[${SHARED_PROVENANCE}]`);
  await expect(rowProvenance.locator(`[${SHARED_PROVENANCE_PRIMARY}]`))
    .toHaveText('Connected agent');
  await expect(rowProvenance.locator(`[${SHARED_PROVENANCE_DETAIL}]`)).toHaveText(
    'agent browser-agent, under contract browser-contract, asserted this',
  );

  await row.locator(`[${LOGS_ACTION}="open-detail"]`).click();
  const detail = page.locator('[data-recued-logs-detail="run-verify"]');
  const detailProvenance = detail.locator(`[${SHARED_PROVENANCE}]`);
  await expect(detailProvenance.locator(`[${SHARED_PROVENANCE_PRIMARY}]`))
    .toHaveText('Connected agent');
  await expect(detailProvenance.locator(`[${SHARED_PROVENANCE_DETAIL}]`)).toHaveText(
    'agent browser-agent, under contract browser-contract, asserted this',
  );
});

test('Logs contains long live-run and pass labels on a narrow phone', async ({ page }) => {
  const recipeId = `recipe-${'R'.repeat(240)}`;
  const stepId = `step-${'S'.repeat(240)}`;
  const passName = `Pass${'P'.repeat(240)}`;
  await page.setViewportSize({ width: 280, height: 480 });
  await page.goto(
    `${HARNESS_URL}?live=running&logs_passes=active&logs_text=long#logs`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const manage = page.getByRole('link', { name: 'Manage active work', exact: true });
  await expect(manage).toBeInViewport({ ratio: 1 });
  expect(await page.locator('[data-recued-logs-route]').evaluate(
    (route) => route.scrollWidth <= route.clientWidth,
  )).toBe(true);
  await manage.click();
  const activeRow = page.locator(`[${LOGS_ACTIVE_ROW}]`).first();
  const passRow = page.locator(`[${LOGS_PASS_ROW}]`).first();
  await expect(activeRow.locator('.logs-active-title'))
    .toHaveText(`${recipeId} · ${stepId}`);
  await expect(passRow.locator('.logs-active-title')).toHaveText(passName);
  // A lane the client does not know reads as plain "Work", never its code.
  await expect(activeRow.locator('.logs-active-meta')).toContainText('Work');
  await expect(activeRow.locator('.logs-active-meta')).not.toContainText(`lane-${'L'.repeat(240)}`);
  await expect(passRow.locator('.logs-active-meta')).toContainText(
    `operation.${'O'.repeat(240)}`,
  );
  const visibleGeometry = () => page.locator(
    '[data-recued-logs-route]',
  ).evaluate((route) => {
    const elements = [
      ...route.querySelectorAll<HTMLElement>(
        '[data-recued-logs-active-row], '
        + '[data-recued-logs-pass-row], '
        + '.logs-active-title, '
        + '.logs-active-meta, '
        + '.logs-active-meta > span, '
        + '.logs-active-controls',
      ),
    ];
    return {
      routeScrollWidth: route.scrollWidth,
      routeClientWidth: route.clientWidth,
      elements: elements.filter(element => element.getClientRects().length > 0).map((element) => {
        const rect = element.getBoundingClientRect();
        return {
          left: rect.left,
          right: rect.right,
          scrollWidth: element.scrollWidth,
          clientWidth: element.clientWidth,
        };
      }),
    };
  });
  const expectContained = async () => {
    const geometry = await visibleGeometry();
    expect(geometry.routeScrollWidth).toBeLessThanOrEqual(geometry.routeClientWidth);
    for (const bounds of geometry.elements) {
      expect(bounds.left).toBeGreaterThanOrEqual(-0.5);
      expect(bounds.right).toBeLessThanOrEqual(280.5);
      expect(bounds.scrollWidth).toBeLessThanOrEqual(bounds.clientWidth);
    }
  };
  await expect(activeRow).toBeVisible();
  await expectContained();
  await page.getByRole('button', { name: 'Active passes', exact: true }).press('Enter');
  await expect(passRow).toBeVisible();
  await expectContained();
});

test('Logs moves focus into an opened run detail and preserves it through a feed repaint', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?journey=verification`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#logs'));

  const openRun = page.getByRole('button', {
    name: 'Open run detail for Schedule customer review (run-verify)',
    exact: true,
  });
  await expect(openRun).toBeVisible();
  await openRun.focus();
  await page.keyboard.press('Enter');

  const heading = page.locator(`[${LOGS_DETAIL_HEADING}="run-verify"]`);
  await expect(page).toHaveURL(/#logs\/run-verify$/);
  await expect(heading).toHaveText('Schedule customer review');
  await expect(heading).toHaveAttribute('tabindex', '-1');
  await expect(heading).toBeFocused();

  const listCalls = await page.evaluate(
    () => window.__app.rpcCallCount('execution.list'),
  );
  await page.evaluate(() => {
    window.__app.fireMessage({
      type: 'server_event',
      event: {
        kind: 'session_lifecycle',
        session_id: 'session-verification',
        state: 'closed',
        prev_state: 'active',
        cursor: 20,
      },
    });
  });
  await page.waitForFunction(
    (previous) => window.__app.rpcCallCount('execution.list') > previous,
    listCalls,
  );
  await expect(heading).toBeFocused();
});

test('Logs renders bare History after opening an in-page run detail', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?journey=verification`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#logs'));

  const openRun = page.getByRole('button', {
    name: 'Open run detail for Schedule customer review (run-verify)',
    exact: true,
  });
  await openRun.click();
  const heading = page.locator(`[${LOGS_DETAIL_HEADING}="run-verify"]`);
  await expect(heading).toHaveText('Schedule customer review');
  await expect(page).toHaveURL(/#logs\/run-verify$/);

  // The detail was selected through History (which emits no hashchange). A
  // later navigation to the prior hash must render the unselected History view.
  await page.evaluate(() => window.__app.setHash('#logs'));
  await expect(page).toHaveURL(/#logs$/);
  await expect(heading).toHaveCount(0);
  await expect(openRun).toBeVisible();
});

test('Logs keeps failed run-detail recovery keyboard-owned and single-flight', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?journey=verification&logs_detail_response=fail-once-slow-retry`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#logs'));

  const opener = page.locator(
    `[${LOGS_ROW}="run-verify"] [${LOGS_ACTION}="open-detail"]`,
  );
  await opener.focus();
  await page.keyboard.press('Enter');

  await expect(opener).toHaveCount(0);
  const loadingHeading = page.locator(`[${LOGS_DETAIL_HEADING}="run-verify"]`);
  await expect(loadingHeading).toBeFocused();
  await expect(page.locator('[data-recued-logs-detail]')).toHaveAttribute('aria-busy', 'true');
  expect(await page.evaluate(() => window.__app.rpcCallCount('execution.get'))).toBe(1);

  await expect(page.getByRole('alert')).toHaveText('Run detail unavailable.');
  const retry = page.locator(`[${LOGS_ACTION}="retry-detail"]`);
  await expect(retry).toHaveText('Retry');
  await expect(retry).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(retry).toHaveText('Retrying…');
  await expect(retry).toHaveAttribute('aria-disabled', 'true');
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await expect(retry).not.toHaveAttribute('disabled');
  await expect(retry).toBeFocused();
  await retry.dispatchEvent('click');
  await retry.dispatchEvent('click');
  await expect.poll(() => page.evaluate(
    () => window.__app.rpcCallCount('execution.get'),
  )).toBe(2);

  const heading = page.locator(`[${LOGS_DETAIL_HEADING}="run-verify"]`);
  await expect(heading).toHaveText('Schedule customer review');
  await expect(heading).toBeFocused();
  await expect(retry).toHaveCount(0);
});

for (const width of [375, 1280]) {
  test(`Logs clears all filters and the recipe URL scope by keyboard at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${HARNESS_URL}?journey=verification&logs_filters=1#logs/recipe/calendar%2Fschedule-review`);
    await page.waitForFunction(() => window.__app?.ready === true);
    const status = page.locator('[data-recued-logs-filter="status"]');
    const origin = page.locator('[data-recued-logs-filter="origin"]');
    const time = page.locator('[data-recued-logs-filter="time_range"]');
    const recipe = page.getByRole('combobox', { name: 'Show only one Recipe' });
    await expect(page.locator(`[${LOGS_ROW}="run-verify"]`)).toBeVisible();
    await status.selectOption('failed');
    await openHistoryFilters(page);
    await origin.selectOption('contracted_user');
    await time.selectOption('7d');
    await page.locator(`[${LOGS_ACTION}="apply-filters"]`).click();
    await expect(page.getByText('No runs match these filters.', { exact: true })).toBeVisible();
    const before = await page.evaluate(() => window.__app.rpcCallCount('execution.list'));
    await page.evaluate(() => window.__app.holdRpcResponses?.('execution.list'));
    const clear = page.locator(`[${LOGS_ACTION}="clear-filters"]`);
    await clear.focus();
    await page.keyboard.press('Enter');
    await expect(clear).toHaveText('Clearing…');
    await expect(clear).toHaveAttribute('aria-disabled', 'true');
    await expect(clear).toHaveAttribute('aria-busy', 'true');
    await expect(clear).not.toHaveAttribute('disabled');
    await expect(clear).toBeFocused();
    await page.keyboard.press('Enter');
    await clear.evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
    expect(await page.evaluate(() => window.__app.rpcCallCount('execution.list'))).toBe(before + 1);
    expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('execution.list'))).toBe(1);
    await expect(clear).toHaveText('Clear filters');
    await expect(clear).not.toHaveAttribute('aria-busy');
    await expect(clear).not.toHaveAttribute('aria-disabled');
    await expect(clear).toBeFocused();
    await expect(status).toHaveValue('all');
    await expect(origin).toHaveValue('all');
    await expect(time).toHaveValue('all');
    await expect(recipe).toHaveValue('');
    await expect(page).toHaveURL(/#logs$/);
    await expect(page.locator(`[${LOGS_ROW}="run-verify"]`)).toBeVisible();
    expect((await clear.boundingBox())!.height).toBeGreaterThanOrEqual(width === 375 ? 44 : 36);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await clear.scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath('logs-clear-filters.png') });
    await page.reload();
    await page.waitForFunction(() => window.__app?.ready === true);
    await expect(recipe).toHaveValue('');
    await expect(page.locator(`[${LOGS_ROW}="run-verify"]`)).toBeVisible();
    await expect(page).toHaveURL(/#logs$/);
  });
}

test('Logs keeps a newer filter draft and its focus when a clear request completes', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?journey=verification&logs_filters=1#logs`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const status = page.locator('[data-recued-logs-filter="status"]');
  const clear = page.locator(`[${LOGS_ACTION}="clear-filters"]`);
  await expect(clear).not.toHaveAttribute('aria-busy');
  await page.evaluate(() => window.__app.holdRpcResponses?.('execution.list'));
  await clear.click();
  await expect(clear).toHaveText('Clearing…');
  await status.focus();
  await status.selectOption('failed');
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('execution.list'))).toBe(1);
  await expect(clear).toHaveText('Clear filters');
  await expect(status).toBeFocused();
  await expect(status).toHaveValue('failed');
});

test('Logs keeps history controls out of a directly addressed run workspace', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?journey=verification&logs_filters=1#logs/run-verify`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await expect(page.locator('[data-recued-logs-detail="run-verify"]')).toBeVisible();
  await expect(page.locator(`[${LOGS_ROW}]`)).toHaveCount(0);
  await expect(page.locator('[data-recued-logs-filter]')).toHaveCount(0);
  await page.getByRole('link', { name: 'Back to history' }).click();
  await expect(page).toHaveURL(/#logs$/);
  await expect(page.locator(`[${LOGS_ROW}="run-verify"]`)).toBeVisible();
  await expect(page.locator('[data-recued-logs-detail]')).toHaveCount(0);
});

for (const entry of ['history', 'deep-link'] as const) {
  test(`Logs ignores a pending ${entry} detail after returning to history`, async ({ page }) => {
    const hash = entry === 'history' ? '#logs' : '#logs/run-verify';
    await page.goto(`${HARNESS_URL}?journey=verification&logs_filters=1&hold_rpc=execution.get${hash}`);
    await page.waitForFunction(() => window.__app?.ready === true);
    if (entry === 'history') {
      await page.locator(`[${LOGS_ROW}="run-verify"] [${LOGS_ACTION}="open-detail"]`).click();
    }
    await expect(page.locator('[data-recued-logs-detail]')).toContainText('Loading run-verify');
    await page.getByRole('link', { name: 'Back to history' }).click();
    const clear = page.locator(`[${LOGS_ACTION}="clear-filters"]`);
    await clear.focus();
    expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('execution.get'))).toBe(1);
    await expect(page.locator('[data-recued-logs-detail]')).toHaveCount(0);
    await expect(clear).toBeFocused();
    await expect(page).toHaveURL(/#logs$/);
  });
}

test('Logs preserves Apply focus through a filtered feed repaint', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?journey=verification&logs_feed_response=slow`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#logs'));

  const status = page.locator('[data-recued-logs-filter="status"]');
  await expect(status).toBeVisible();
  await status.selectOption('in_doubt');

  const apply = page.locator(`[${LOGS_ACTION}="apply-filters"]`);
  const listCalls = await page.evaluate(
    () => window.__app.rpcCallCount('execution.list'),
  );
  await apply.focus();
  await page.keyboard.press('Enter');

  await expect(apply).toHaveText('Applying…');
  await expect(apply).toHaveAttribute('aria-disabled', 'true');
  await expect(apply).toHaveAttribute('aria-busy', 'true');
  await expect(apply).not.toHaveAttribute('disabled');
  await expect(apply).toBeFocused();
  await apply.evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('execution.list')),
  ).toBe(listCalls + 1);

  await expect(apply).toHaveText('Apply');
  await expect(apply).not.toHaveAttribute('aria-disabled');
  await expect(apply).not.toHaveAttribute('aria-busy');
  await expect(status).toHaveValue('in_doubt');
  await expect(apply).toBeFocused();
});

test('Logs preserves filter focus and caret through feed repaints', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?journey=verification`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#logs'));

  const refreshFeed = async (cursor: number): Promise<void> => {
    const before = await page.evaluate(
      () => window.__app.rpcCallCount('execution.list'),
    );
    await page.evaluate((nextCursor) => {
      window.__app.fireMessage({
        type: 'server_event',
        event: {
          kind: 'session_lifecycle',
          session_id: 'session-verification',
          state: 'closed',
          prev_state: 'active',
          cursor: nextCursor,
        },
      });
    }, cursor);
    await page.waitForFunction(
      (previous) => window.__app.rpcCallCount('execution.list') > previous,
      before,
    );
  };

  const status = page.locator('[data-recued-logs-filter="status"]');
  await status.focus();
  await status.selectOption('in_doubt');
  await expect(status).toBeFocused();
  await refreshFeed(41);
  await expect(status).toHaveValue('in_doubt');
  await expect(status).toBeFocused();

  const picker = page.getByRole('combobox', { name: 'Show only one Recipe' });
  await picker.fill('calendar');
  await picker.evaluate((input) => {
    (input as HTMLInputElement).setSelectionRange(3, 3);
  });
  await refreshFeed(42);
  await expect(picker).toHaveValue('calendar');
  await expect(picker).toBeFocused();
  expect(await picker.evaluate((input) =>
    (input as HTMLInputElement).selectionStart)).toBe(3);
});

test('Logs History keeps the run preview, filter draft, and keyboard focus through refresh and resize', async ({ page }) => {
  await installManagementFixture(page);
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.goto(`${HARNESS_URL}?settle_reads=1&journey=verification&logs_passes=active#logs`);
  await page.waitForFunction(() => window.__app?.ready === true);

  const row = page.locator(`[${LOGS_ROW}="history-finished"]`);
  const openPreview = row.locator(`[${LOGS_ACTION}="preview-run"]`);
  const preview = page.getByRole('region', { name: 'Run preview' });
  const review = preview.getByRole('link', { name: 'Open full review', exact: true });
  const manage = page.getByRole('link', { name: 'Manage active work' });
  await openPreview.focus();
  await page.keyboard.press('Enter');
  await expect(preview.getByRole('heading', { name: 'Completed import', exact: true })).toBeVisible();
  await expect(preview.getByText('Policy decision', { exact: true })).toBeVisible();
  const reads = await page.evaluate(() => window.__app.rpcCallCount('execution.get'));

  const status = page.locator('[data-recued-logs-filter="status"]');
  await status.selectOption('failed');
  const picker = page.getByRole('combobox', { name: 'Show only one Recipe' });
  await picker.fill('reviewed contacts');
  await picker.evaluate(input => (input as HTMLInputElement).setSelectionRange(4, 4));
  await refreshLogsHistory(page);
  await expect(picker).toHaveValue('reviewed contacts');
  await expect(picker).toBeFocused();
  expect(await picker.evaluate(input => (input as HTMLInputElement).selectionStart)).toBe(4);
  await expect(preview.getByRole('heading', { name: 'Completed import', exact: true })).toBeVisible();

  await manage.focus();
  await refreshLogsHistory(page, 401);
  await expect(manage).toBeFocused();
  await review.focus();
  await refreshLogsHistory(page, 402);
  await expect(review).toBeFocused();
  await page.setViewportSize({ width: 1100, height: 620 });
  await expect(preview).toHaveCount(0);
  await expect(row.locator(`[${LOGS_ACTION}="open-detail"]`)).toBeFocused();
  await refreshLogsHistory(page, 403);
  await expect(row.locator(`[${LOGS_ACTION}="open-detail"]`)).toBeFocused();
  await manage.focus();
  await page.setViewportSize({ width: 1280, height: 620 });
  await expect(preview.getByRole('heading', { name: 'Completed import', exact: true })).toBeVisible();
  await expect(manage).toBeFocused();
  await expect(status).toHaveValue('failed');
  await expect(page.locator('[data-recued-logs-filter-draft]')).toBeVisible();
  expect(await page.evaluate(() => window.__app.rpcCallCount('execution.get'))).toBe(reads);

  // Click from the top of History so auto-scrolling can't hide an offscreen action.
  await page.locator('[data-recued-webclient-content]').evaluate(node => { node.scrollTop = 0; });
  await expect(review).toBeInViewport();
  const bounds = (await review.boundingBox())!;
  await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await expect(page.locator(`[${LOGS_DETAIL_HEADING}="history-finished"]`)).toBeVisible();
});

test('Desktop Logs History clears the covered run action and keeps live control usable across resize', async ({ page }) => {
  await installManagementFixture(page);
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.goto(`${HARNESS_URL}?settle_reads=1&journey=verification#logs`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await expect(page.getByText('3 active entries', { exact: true })).toBeVisible();

  const toggle = page.getByRole('button', { name: 'Live control', exact: true });
  const dockedToggle = page.locator(`[${SHELL_TOPBAR}]`).getByRole('button', { name: 'Live control', exact: true });
  const panel = page.getByRole('group', { name: 'Live control', exact: true });
  const close = panel.getByRole('button', { name: 'Close live control' });
  const kill = panel.locator(`[${LIVE_CONTROL_RUN_CONTROL}="kill"][data-id="management-running"]`);
  await dockedToggle.focus();
  await page.keyboard.press('Enter');
  await expect(close).toBeFocused();
  await kill.focus();
  const reads = await page.evaluate(() => window.__app.rpcCallCount('execution.active'));
  await page.setViewportSize({ width: 1279, height: 620 });
  await expect(dockedToggle).toHaveCount(0);
  await expect(kill).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 620 });
  await expect(dockedToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(kill).toBeFocused();
  expect(await page.evaluate(() => window.__app.rpcCallCount('execution.active'))).toBe(reads);
  await refreshLogsHistory(page);
  await expect(kill).toBeFocused();
  await close.focus();
  await page.keyboard.press('Enter');
  await expect(panel).toHaveCount(0);
  await expect(dockedToggle).toBeFocused();
  await expect(dockedToggle).toHaveAttribute('data-stalled', 'true');

  // Click the third run in place so an auto-scroll can't hide an overlap.
  const row = page.locator(`[${LOGS_ROW}="history-refused"]`);
  const openRun = row.locator(`[${LOGS_ACTION}="open-detail"]`);
  await expect(openRun).toBeInViewport();
  const bounds = (await openRun.boundingBox())!;
  await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await expect(page.locator(`[${LOGS_DETAIL_HEADING}="history-refused"]`)).toBeVisible();
  await expect(dockedToggle).toHaveCount(0);
  await expect(toggle).toHaveAttribute('data-stalled', 'true');
  await page.locator(`[${LOGS_ACTION}="back-to-history"]`).click();
  await expect(dockedToggle).toBeVisible();
});

test('Logs gives history, detail, and live controls full mobile targets', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const expectFullTargets = async (): Promise<void> => {
    const route = page.locator('[data-recued-logs-route]');
    const dimensions = await route.locator(
      'a:visible, button:visible, input:visible, select:visible, summary:visible, textarea:visible',
    ).evaluateAll((elements) => elements.map((element) => {
      const rect = element.getBoundingClientRect();
      return { width: rect.width, height: rect.height };
    }));
    expect(dimensions.length).toBeGreaterThan(0);
    expect(Math.min(...dimensions.map(({ width }) => width)))
      .toBeGreaterThanOrEqual(36);
    expect(Math.min(...dimensions.map(({ height }) => height)))
      .toBeGreaterThanOrEqual(36);
    expect(await route.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    )).toBe(true);
  };

  await page.goto(`${HARNESS_URL}?journey=verification&logs=paged`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#logs'));
  const row = page.locator(`[${LOGS_ROW}="run-verify"]`);
  await expect(row.getByRole('button')).toHaveText('Schedule customer review');
  await expect(row.locator('[data-recued-logs-history-outcome]')).toBeVisible();
  await expect(row.locator('[data-recued-logs-policy]')).toBeVisible();
  const detail = page.getByRole('region', {
    name: 'Run detail',
  });
  await expect(detail).toHaveCount(0);
  await expectFullTargets();

  await page.locator(
    `[${LOGS_ROW}="run-verify"] [${LOGS_ACTION}="open-detail"]`,
  ).click();
  await expect(page.locator(`[${LOGS_DETAIL_HEADING}="run-verify"]`))
    .toBeVisible();
  await expect(detail).toBeVisible();
  await expectFullTargets();

  await page.goto(`${HARNESS_URL}?live=running&logs_passes=active`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#logs/active'));
  await expect(page.locator(`[${LOGS_ACTIVE_ROW}]`)).toHaveCount(2);
  await expect(page.locator(`[${LOGS_PASS_ROW}]`)).toHaveCount(2);
  await expectFullTargets();
});

test('Logs guards pagination and focuses the first appended run', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?journey=verification&logs=paged`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#logs'));

  const loadMore = page.locator(`[${LOGS_LOAD_MORE}]`);
  await expect(loadMore).toBeVisible();
  await loadMore.focus();
  const before = await page.evaluate(
    () => window.__app.rpcCallCount('execution.list'),
  );
  await page.evaluate((attr) => {
    document.querySelector<HTMLElement>(`[${attr}]`)?.click();
    document.querySelector<HTMLElement>(`[${attr}]`)?.click();
  }, LOGS_LOAD_MORE);

  const appended = page.locator(`[${LOGS_ROW}="run-verify-older"]`);
  await expect(appended).toBeVisible();
  await expect(loadMore).toHaveCount(0);
  await expect.poll(
    () => page.evaluate(
      () => window.__app.rpcCallCount('execution.list'),
    ),
  ).toBe(before + 1);
  await expect(
    appended.getByRole('button', {
      name: 'Open run detail for Sync customer account (run-verify-older)',
      exact: true,
    }),
  ).toBeFocused();
  await expect(page.getByRole('button', {
    name: 'Open run detail for Schedule customer review (run-verify)',
    exact: true,
  })).toHaveCount(1);
});

test('Logs shows a complete run on a short phone and reveals the next page', async ({ page }) => {
  await installManagementFixture(page);
  await page.setViewportSize({ width: 360, height: 620 });
  await page.goto(`${HARNESS_URL}?settle_reads=1&journey=verification#logs`);

  const rows = page.locator(`[${LOGS_ROW}]`);
  await expect(rows).toHaveCount(4);
  const newest = page.locator(`[${LOGS_ROW}="history-finished"]`);
  await expect(newest).toBeInViewport({ ratio: 1 });
  await expect(newest.getByRole('button')).toHaveText('Completed import');
  await expect(newest.getByText('Finished', { exact: true })).toBeVisible();
  await expect(page.getByText('1 stalled', { exact: true })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Origin', exact: true })).toBeHidden();

  const more = page.getByRole('button', { name: 'Load more', exact: true });
  const refresh = page.getByRole('button', { name: 'Refresh history', exact: true });
  await expect(more).toBeInViewport({ ratio: 1 });
  await expect(refresh).toBeInViewport({ ratio: 1 });
  await more.press('Enter');
  await expect(rows).toHaveCount(8);
  const appended = page.locator(`[${LOGS_ROW}="history-approval"]`);
  await expect(appended.getByRole('button')).toBeFocused();
  await expect(appended).toBeInViewport({ ratio: 1 });
  // It clears the screen's edge, as a focused row clears the sticky header: revealed flush with the edge, Chrome's
  // whole-pixel scroll cut up to half a pixel off it where the fonts made its edge fractional, on one Mac and not another.
  const clearance = await appended.evaluate((row) => {
    const scroller = row.closest('[data-recued-webclient-content]');
    return scroller === null ? -1 : scroller.getBoundingClientRect().bottom - row.getBoundingClientRect().bottom;
  });
  expect(clearance).toBeGreaterThanOrEqual(7);

  const scroller = page.locator('[data-recued-webclient-content]');
  const end = await scroller.evaluate(node => {
    node.scrollTop = node.scrollHeight;
    return node.scrollTop;
  });
  expect(end).toBeGreaterThan(0);
  await expect(more).toBeInViewport({ ratio: 1 });
  await expect(refresh).toBeInViewport({ ratio: 1 });
});

test('Tool progress refreshes live control without polling the chat session list', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?live=interrupted&chat=session#chat/session/chat_1`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('chat.session.get'))).toBeGreaterThan(0);
  const lists = await page.evaluate(() => window.__app.rpcCallCount('chat.sessions.list'));
  const active = await page.evaluate(() => window.__app.rpcCallCount('execution.active'));
  await page.evaluate(() => window.__app.fireMessage({
    type: 'server_event', event: { kind: 'chat.session_changed', session_id: 'chat_1',
      field: 'tool_call', cursor: 100,
      value: { message_id: 'call-streaming', session_id: 'chat_1', turn_id: 'turn-streaming',
        tool_name: 'recipe.run', run_id: 'run-streaming', state: 'running',
        started_at: 1_000, updated_at: 2_000, last_signal_at: 2_000 },
    },
  }));
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('execution.active'))).toBeGreaterThan(active);
  expect(await page.evaluate(() => window.__app.rpcCallCount('chat.sessions.list'))).toBe(lists);
});

test('Live bubble restores interrupted calls on load and reconnect without restarting work', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto(`${HARNESS_URL}?live=interrupted&chat=session`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const toggle = page.locator(`[${LIVE_CONTROL_TOGGLE}]`);
  await expect(toggle).toHaveText('◉ 1');
  await toggle.click();
  const row = page.locator('[data-recued-live-control-tool-row="tool-recovered"]');
  await expect(row).toContainText('Stopped part-way. Recued does not know what happened');
  await expect(row).toContainText('last progress');
  await expect(row.locator(`[${LIVE_CONTROL_RUN_CONTROL}]`)).toHaveCount(0);
  await expect(row.getByRole('link', { name: 'Open chat' })).toHaveAttribute('href', '#chat/session/chat_1');
  const reviewBounds = await row.getByRole('button', { name: /Mark as looked at/ }).boundingBox();
  expect(reviewBounds).not.toBeNull();
  expect(reviewBounds!.x).toBeGreaterThanOrEqual(0);
  expect(reviewBounds!.x + reviewBounds!.width).toBeLessThanOrEqual(320);
  await row.getByRole('link', { name: 'Open chat' }).focus();
  const before = await page.evaluate(() => window.__app.rpcCallCount('execution.active'));
  await page.evaluate(() => { window.__app.fireState('reconnecting'); window.__app.fireState('connected'); });
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('execution.active'))).toBeGreaterThan(before);
  await expect(row).toContainText('Stopped part-way. Recued does not know what happened');
  await expect(row.getByRole('link', { name: 'Open chat' })).toBeFocused();
  await page.reload();
  await page.waitForFunction(() => window.__app?.ready === true);
  await expect(toggle).toHaveText('◉ 1');
  await toggle.click();
  await row.getByRole('button', { name: /Mark as looked at/ }).click();
  await expect(toggle).toHaveCount(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('execution.tool_call.dismiss'))).toBe(1);
  expect(await page.evaluate(() => window.__app.rpcCallCount('execution.kill'))).toBe(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('chat.send'))).toBe(0);
});

test('Logs gives repeated live controls exact accessible owners', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${HARNESS_URL}?live=running&logs_passes=active`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#logs/active'));

  const names = [
    'Refresh active runs',
    'Refresh active passes',
    'Stop run daily-brief · summarize (run-live-control-1)',
    'Stop run weekly-review · collect (run-live-control-2)',
    'Revoke Send reviewed mail (pass-live-control-1)',
    'Revoke Update reviewed contact (pass-live-control-2)',
  ];
  for (const name of names) {
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(1);
  }
});

test('Logs reaches runs, queued calls and passes from a short phone without manual scrolling', async ({ page }) => {
  await installManagementFixture(page);
  await page.setViewportSize({ width: 360, height: 620 });
  await page.goto(`${HARNESS_URL}?settle_reads=1&live=running&logs_passes=active#logs/active`);
  await page.waitForFunction(() => window.__app?.ready === true);

  const views = page.getByRole('group', { name: 'Active Logs views', exact: true });
  const work = views.getByRole('button', { name: 'Work', exact: true });
  const passes = views.getByRole('button', { name: 'Active passes', exact: true });
  const running = page.locator(`[${LOGS_ACTIVE_ROW}="management-running"]`);
  const stop = running.getByRole('button', { name: /Stop waiting/ });
  const revoke = page.locator(`[${LOGS_PASS_ROW}="pass-live-control-1"] [${LOGS_ACTION}="revoke-grant"]`);
  await expect(stop).toBeInViewport({ ratio: 1 });
  await expect(stop).toHaveAccessibleDescription('The provider may still finish the call.');
  await expect(revoke).toBeHidden();

  await passes.press('Enter');
  await expect(passes).toHaveAttribute('aria-pressed', 'true');
  await expect(revoke).toBeInViewport({ ratio: 1 });
  await expect(running).toBeHidden();
  const reads = await page.evaluate(() => window.__app.rpcCallCount('execution.active'));
  await page.evaluate(() => {
    window.__app.fireMessage({ type: 'server_event', event: { kind: 'execution', op: 'stalled', run_id: 'management-running', cursor: 23 } });
  });
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('execution.active'))).toBeGreaterThan(reads);
  await expect(passes).toBeFocused();
  await expect(revoke).toBeInViewport({ ratio: 1 });

  await work.press('Enter');
  await expect(work).toHaveAttribute('aria-pressed', 'true');
  await expect(stop).toBeInViewport({ ratio: 1 });
  await page.getByRole('button', { name: 'Show queued work (1)', exact: true }).press('Enter');
  const queued = page.getByRole('region', { name: 'Waiting for a slot', exact: true });
  const move = queued.getByRole('button', { name: /Move to front/ });
  await expect(queued.getByRole('heading')).toBeFocused();
  await expect(move).toBeInViewport({ ratio: 1 });
  await expect(queued.getByRole('button', { name: /Cancel/ })).toBeInViewport({ ratio: 1 });
  for (const method of ['execution.kill', 'execution.cancel', 'execution.promote', 'collection.contract.session_grant.revoke']) {
    expect(await page.evaluate(name => window.__app.rpcCallCount(name), method)).toBe(0);
  }
});

test('Logs keeps a kill action focused until its run retires', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?live=running&logs_control_response=slow`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#logs/active'));

  const firstRow = page.locator(
    `[${LOGS_ACTIVE_ROW}="run-live-control-1"]`,
  );
  const firstKill = firstRow.locator(`[${LOGS_ACTION}="kill-run"]`);
  const nextKill = page.locator(
    `[${LOGS_ACTIVE_ROW}="run-live-control-2"] `
    + `[${LOGS_ACTION}="kill-run"]`,
  );
  await expect(firstKill).toBeVisible();
  await page.evaluate(() => {
    document.documentElement.setAttribute('data-audit-confirm-count', '0');
    window.confirm = (message?: string): boolean => {
      const root = document.documentElement;
      const count = Number(root.getAttribute('data-audit-confirm-count') ?? '0');
      root.setAttribute('data-audit-confirm-count', String(count + 1));
      root.setAttribute('data-audit-confirm-message', message ?? '');
      return false;
    };
  });
  await page.evaluate(() => window.__app.holdRpcResponses?.('execution.kill'));
  await firstKill.focus();
  await page.keyboard.press('Enter');

  await expect(firstKill).toHaveText('Stopping…');
  await expect(firstKill).toHaveAccessibleName(
    'Stopping… daily-brief · summarize (run-live-control-1)',
  );
  await page.evaluate(() => window.__app.setHash('#data'));
  const html = page.locator('html');
  await expect(html).toHaveAttribute(
    'data-audit-confirm-message',
    'A run action is still in progress. Leave Logs anyway?',
  );
  await expect(page).toHaveURL(/#logs\/active$/);
  await expect(firstKill).toBeFocused();
  await expect(firstKill).not.toHaveAttribute('disabled');
  await expect(firstKill).toHaveAttribute('aria-disabled', 'true');
  await expect(firstKill).toHaveAttribute('aria-busy', 'true');
  await firstKill.evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await expect.poll(() => page.evaluate(
    () => window.__app.rpcCallCount('execution.kill'),
  )).toBe(1);

  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('execution.kill'))).toBe(1);
  await expect(firstRow).toHaveCount(0);
  await expect(nextKill).toBeFocused();
  await page.evaluate(() => window.__app.setHash('#data'));
  await expect(page).toHaveURL(/#data$/);
  await expect(html).toHaveAttribute('data-audit-confirm-count', '1');
});

test('Logs keeps an acknowledged kill retired when active reconciliation fails', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?live=running&logs_control_followup_response=fail`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#logs/active'));

  const firstRow = page.locator(
    `[${LOGS_ACTIVE_ROW}="run-live-control-1"]`,
  );
  const firstKill = firstRow.locator(`[${LOGS_ACTION}="kill-run"]`);
  const nextKill = page.locator(
    `[${LOGS_ACTIVE_ROW}="run-live-control-2"] `
    + `[${LOGS_ACTION}="kill-run"]`,
  );
  const activeReadsBefore = await page.evaluate(
    () => window.__app.rpcCallCount('execution.active'),
  );
  await firstKill.focus();
  await page.keyboard.press('Enter');

  await expect(firstRow).toHaveCount(0);
  await expect(nextKill).toBeFocused();
  await expect(page.locator(`[${LOGS_ERROR}]`)).toContainText(
    'Active runs could not be refreshed.',
  );
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('execution.active')),
  ).toBe(activeReadsBefore + 1);
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('execution.kill')),
  ).toBe(1);
});

test('Logs keeps a pass revocation focused through resize and advances focus when its row retires', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 650 });
  await page.goto(
    `${HARNESS_URL}?live=running&logs_passes=three`
    + '&logs_control_response=slow',
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#logs/active'));

  const previousRow = page.locator(`[${LOGS_PASS_ROW}="pass-live-control-0"]`);
  const row = page.locator(`[${LOGS_PASS_ROW}="pass-live-control-1"]`);
  const revoke = row.locator(`[${LOGS_ACTION}="revoke-grant"]`);
  const nextRevoke = page.locator(
    `[${LOGS_PASS_ROW}="pass-live-control-2"] `
    + `[${LOGS_ACTION}="revoke-grant"]`,
  );
  await expect(revoke).toBeInViewport({ ratio: 1 });
  await page.evaluate(() => window.__app.holdRpcResponses?.('collection.contract.session_grant.revoke'));
  await revoke.focus();
  await page.keyboard.press('Enter');

  await expect(revoke).toHaveText('Revoking…');
  await expect(revoke).toHaveAccessibleName(
    'Revoking… Send reviewed mail (pass-live-control-1)',
  );
  await expect(revoke).toBeFocused();
  await expect(revoke).not.toHaveAttribute('disabled');
  await expect(revoke).toHaveAttribute('aria-disabled', 'true');

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(revoke).toBeFocused();
  await expect(revoke).toHaveAttribute('aria-busy', 'true');
  await revoke.evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await expect.poll(() => page.evaluate(
    () => window.__app.rpcCallCount(
      'collection.contract.session_grant.revoke',
    ),
  )).toBe(1);

  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('collection.contract.session_grant.revoke'))).toBe(1);
  await expect(row).toHaveCount(0);
  await expect(previousRow).toBeVisible();
  await expect(nextRevoke).toBeFocused();
  expect(await page.evaluate(() => window.__app.rpcCallCount('collection.contract.session_grant.revoke'))).toBe(1);
});

test('Logs keeps manual refreshes focused, visible, and single-flight', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?live=running&logs_passes=active`
    + '&logs_refresh_response=slow',
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#logs/active'));
  await expect(page.locator(
    `[${LOGS_ACTIVE_ROW}="run-live-control-1"]`,
  )).toBeVisible();
  await expect(page.locator(
    `[${LOGS_PASS_ROW}="pass-live-control-1"]`,
  )).toBeHidden();

  const activeRefresh = page.locator(`[${LOGS_ACTION}="refresh-active"]`);
  await expect(activeRefresh).not.toHaveAttribute('aria-busy');
  await page.evaluate(() => window.__app.holdRpcResponses?.('execution.active'));
  const activeBefore = await page.evaluate(() =>
    window.__app.rpcCallCount('execution.active'));
  await activeRefresh.focus();
  await page.keyboard.press('Enter');
  await expect(activeRefresh).toHaveText('Refreshing…');
  await expect(activeRefresh).toHaveAccessibleName('Refreshing… active runs');
  await expect(activeRefresh).toHaveAttribute('aria-disabled', 'true');
  await expect(activeRefresh).toHaveAttribute('aria-busy', 'true');
  await expect(activeRefresh).not.toHaveAttribute('disabled');
  await expect(activeRefresh).toBeFocused();
  await activeRefresh.evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await expect.poll(() => page.evaluate(() =>
    window.__app.rpcCallCount('execution.active'))).toBe(activeBefore + 1);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('execution.active'))).toBe(1);
  await expect(activeRefresh).toHaveText('Refresh');
  await expect(activeRefresh).toBeFocused();

  await page.getByRole('button', { name: 'Active passes', exact: true }).press('Enter');
  await expect(page.locator(`[${LOGS_PASS_ROW}="pass-live-control-1"]`)).toBeVisible();
  const passesRefresh = page.locator(`[${LOGS_ACTION}="refresh-passes"]`);
  await expect(passesRefresh).not.toHaveAttribute('aria-busy');
  await page.evaluate(() => window.__app.holdRpcResponses?.('collection.contract.session_grant.list'));
  const passesBefore = await page.evaluate(() =>
    window.__app.rpcCallCount('collection.contract.session_grant.list'));
  await passesRefresh.focus();
  await page.keyboard.press('Enter');
  await expect(passesRefresh).toHaveText('Refreshing…');
  await expect(passesRefresh).toHaveAccessibleName(
    'Refreshing… active passes',
  );
  await expect(passesRefresh).toHaveAttribute('aria-disabled', 'true');
  await expect(passesRefresh).toHaveAttribute('aria-busy', 'true');
  await expect(passesRefresh).not.toHaveAttribute('disabled');
  await expect(passesRefresh).toBeFocused();
  await passesRefresh.evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await expect.poll(() => page.evaluate(() =>
    window.__app.rpcCallCount(
      'collection.contract.session_grant.list',
    ))).toBe(passesBefore + 1);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('collection.contract.session_grant.list'))).toBe(1);
  await expect(passesRefresh).toHaveText('Refresh');
  await expect(passesRefresh).toBeFocused();
});


for (const { navigation, width, height } of [
  { navigation: 'workspace Back', width: 390, height: 560 },
  { navigation: 'browser Back', width: 390, height: 560 },
  { navigation: 'workspace Back', width: 1280, height: 500 },
  { navigation: 'browser Back', width: 1280, height: 500 },
] as const) {
  test(`Run workspace restores filters, loaded pages, focus and scroll with ${navigation} at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(`${HARNESS_URL}?journey=verification&logs=paged&logs_filters=1#logs`);
    await page.waitForFunction(() => window.__app?.ready === true);
    const status = page.locator('[data-recued-logs-filter="status"]');
    const origin = page.locator('[data-recued-logs-filter="origin"]');
    await openHistoryFilters(page);
    await origin.selectOption('user_self');
    await page.locator(`[${LOGS_ACTION}="apply-filters"]`).click();
    await expect(page.locator(`[${LOGS_ACTION}="apply-filters"]`)).not.toHaveAttribute('aria-busy');
    await page.locator(`[${LOGS_ACTION}="load-more"]`).click();
    const opener = page.locator(`[${LOGS_ROW}="run-verify-older"] [${LOGS_ACTION}="open-detail"]`);
    await expect(opener).toBeFocused();
    // Keep a draft distinct from the submitted query and record a real scroll.
    await status.selectOption('failed');
    await opener.focus();
    const scroller = page.locator('[data-recued-webclient-content]');
    const scroll = await scroller.evaluate(node => {
      node.scrollTop = node.scrollHeight;
      return node.scrollTop;
    });
    expect(scroll).toBeGreaterThan(0);
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-recued-logs-detail="run-verify-older"]')).toBeVisible();
    await expect(status).toHaveCount(0);
    const back = page.getByRole('link', { name: 'Back to history' });
    if (navigation === 'browser Back') {
      await page.goBack();
    } else if (width === 1280) {
      await page.getByText('Technical evidence', { exact: true }).press('Enter');
      await scroller.evaluate(node => { node.scrollTop = node.scrollHeight; });
      await expect(back).toBeInViewport();
      const bounds = (await back.boundingBox())!;
      // Click from the evidence without letting the locator scroll to the header.
      await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    } else {
      await back.click();
    }
    await expect(page).toHaveURL(/#logs$/);
    await expect(origin).toBeVisible();
    await expect(origin).toHaveValue('user_self');
    await expect(status).toHaveValue('failed');
    await expect(page.locator(`[${LOGS_ROW}]`)).toHaveCount(2);
    await expect(opener).toBeFocused();
    await expect(page.locator(`[${LOGS_ACTION}="load-more"]`)).toHaveCount(0);
    await expect.poll(() => scroller.evaluate(node => node.scrollTop)).toBe(scroll);
    await refreshLogsHistory(page);
    await expect(status).toHaveValue('failed');
    await expect(page.locator(`[${LOGS_ROW}]`)).toHaveCount(2);
    await page.goForward();
    await expect(page.locator('[data-recued-logs-detail="run-verify-older"]')).toBeVisible();
    await page.getByRole('link', { name: 'Back to history' }).click();
    await expect(status).toHaveValue('failed');
    await expect(page.locator(`[${LOGS_ROW}]`)).toHaveCount(2);
    await expect(opener).toBeFocused();
  });
}

for (const width of [390, 768, 1280]) {
  for (const theme of ['light', 'dark']) {
    test(`Run workspace is readable at ${width}px in ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${HARNESS_URL}?settle_reads=1&journey=verification&logs_summary=1#logs/run-verify`);
      await page.waitForFunction(() => window.__app?.ready === true);
      await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
      const detail = page.locator('[data-recued-logs-detail="run-verify"]');
      await expect(detail).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Approvals and decisions' })).toBeVisible();
      await expect(detail.locator('.logs-run-context')).not.toContainText('Trigger source');
      await expect(detail.locator('.logs-technical')).toContainText('Trigger source');
      await expect(page.locator(`[${LOGS_ROW}]`)).toHaveCount(0);
      const technical = detail.locator('[data-recued-logs-technical]');
      await expect(technical).not.toHaveAttribute('open');
      await expect(page.getByRole('link', { name: 'Run link', exact: true })).not.toBeVisible();
      await expect(detail.locator('[data-recued-logs-yield]')).not.toContainText('finished without an error');
      const actionFont = await detail.locator('.logs-affected-action').evaluate(node => ({
        action: getComputedStyle(node).fontFamily,
        context: getComputedStyle(node.closest('[data-recued-logs-detail]')!).fontFamily,
      }));
      expect(actionFont.action).toBe(actionFont.context);
      const disclosure = technical.locator('summary');
      await disclosure.focus();
      await page.keyboard.press('Enter');
      await expect(technical).toHaveAttribute('open', '');
      await refreshLogsHistory(page);
      await expect(technical).toHaveAttribute('open', '');
      await expect(disclosure).toBeFocused();
      const geometry = await detail.evaluate(node => ({
        width: node.getBoundingClientRect().width,
        routeWidth: node.parentElement!.getBoundingClientRect().width,
        textWidth: node.querySelector('.logs-affected-title')?.getBoundingClientRect().width ?? 0,
        overflow: document.documentElement.scrollWidth > innerWidth,
      }));
      expect(geometry.width).toBeGreaterThan(geometry.routeWidth * 0.85);
      expect(geometry.textWidth).toBeGreaterThan(width === 390 ? 200 : 260);
      expect(geometry.overflow).toBe(false);
      await disclosure.click();
      await page.locator('[data-recued-webclient-content]').evaluate(node => { node.scrollTop = 0; });
      await page.screenshot({ path: test.info().outputPath(`run-workspace-${width}-${theme}.png`) });
    });
  }
}

test('Run workspace explains a missing run and retains a way back', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?journey=verification#logs/no-such-run`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await expect(page.getByRole('alert')).toContainText('Run not found.');
  await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeFocused();
  await expect(page.locator(RUN_SUMMARY)).toHaveCount(0);
  await page.getByRole('link', { name: 'Back to history' }).click();
  await expect(page.locator(`[${LOGS_ROW}="run-verify"]`)).toBeVisible();
});


test('Run workspace returns to the originating recipe-scoped history', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?journey=verification&logs_filters=1#logs/recipe/calendar%2Fschedule-review`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const opener = page.locator(`[${LOGS_ROW}="run-verify"] [${LOGS_ACTION}="open-detail"]`);
  await opener.click();
  const back = page.getByRole('link', { name: 'Back to history' });
  await expect(back).toHaveAttribute('href', '#logs/recipe/calendar%2Fschedule-review');
  await back.click();
  await expect(page).toHaveURL(/#logs\/recipe\/calendar%2Fschedule-review$/);
  await expect(opener).toBeFocused();
  await expect(page.getByRole('combobox', { name: 'Show only one Recipe' })).not.toHaveValue('');
});


for (const width of [390, 1280]) {
  test(`Run workspace follows the native keyboard order at ${width}px`, async ({ page, browserName }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${HARNESS_URL}?settle_reads=1&journey=verification#logs/run-verify`);
    await page.waitForFunction(() => window.__app?.ready === true);
    await expect(page.locator('[data-recued-logs-outcome]')).toBeFocused();
    const back = page.getByRole('link', { name: 'Back to history' });
    await back.focus();
    const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
    const desktopSummary = width === 1280;
    const actions = page.getByRole('region', { name: 'Run actions' });
    const compare = actions.getByRole('button', { name: 'Compare runs', exact: true });
    const summaryDisclosure = actions.getByText('View run summary', { exact: true });
    await page.keyboard.press(tab);
    if (desktopSummary) {
      await expect(compare).toBeFocused();
      await page.keyboard.press(tab);
      await expect(actions.getByRole('button', { name: 'Copy run summary', exact: true })).toBeFocused();
      await page.keyboard.press(tab);
      await expect(summaryDisclosure).toBeFocused();
      await page.keyboard.press(tab);
    }
    const verify = page.getByRole('region', { name: 'Run outcome' }).getByRole('link', { name: 'Check before running it again' });
    await expect(verify).toBeFocused();
    let reachedTechnical = false;
    let reachedCopy = desktopSummary;
    let reachedCompare = desktopSummary;
    for (let count = 0; count < 16; count += 1) {
      await page.keyboard.press(tab);
      const focused = await page.evaluate(() => ({
        technical: document.activeElement?.hasAttribute('data-recued-logs-technical-toggle') === true,
        copy: document.activeElement?.getAttribute('data-recued-logs-action') === 'copy-run-summary',
        compare: document.activeElement?.getAttribute('data-recued-logs-action') === 'compare-runs',
      }));
      reachedCopy ||= focused.copy;
      reachedCompare ||= focused.compare;
      if (focused.technical) { reachedTechnical = true; break; }
    }
    expect(reachedCopy).toBe(true);
    expect(reachedCompare).toBe(true);
    expect(reachedTechnical).toBe(true);
    const technical = page.locator('[data-recued-logs-technical]');
    await page.keyboard.press('Enter');
    await expect(technical).toHaveAttribute('open', '');
    await page.keyboard.press(browserName === 'webkit' ? 'Alt+Shift+Tab' : 'Shift+Tab');
    const previous = desktopSummary
      ? page.getByRole('complementary', { name: 'Run evidence' }).getByRole('link', { name: 'Approval', exact: true })
      : summaryDisclosure;
    await expect(previous).toBeFocused();
  });
}


for (const width of [390, 768, 1280]) {
  for (const theme of ['light', 'dark']) {
    test(`Run management presents distinct outcomes and active groups at ${width}px in ${theme}`, async ({ page }) => {
      await installManagementFixture(page);
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${HARNESS_URL}?settle_reads=1&journey=verification&logs_passes=active#logs`);
      await page.waitForFunction(() => window.__app?.ready === true);
      await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
      const navigation = page.getByRole('navigation', { name: 'Log views' });
      await expect(navigation.getByRole('link', { name: 'History', exact: true })).toHaveAttribute('aria-current', 'page');
      const more = page.locator(`[${LOGS_ACTION}="load-more"]`);
      if (width === 390) {
        expect((await page.getByRole('button', { name: 'Refresh history', exact: true }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
        expect((await more.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      await more.click(); await expect(page.locator(`[${LOGS_ROW}]`)).toHaveCount(8);
      await more.click(); await expect(page.locator(`[${LOGS_ROW}]`)).toHaveCount(12);
      const expected = { partial: 'Partial result', refused: 'All items failed', stopped: 'Stopped early', approval: 'Awaiting approval', peer: 'Waiting on a peer', unknown: 'Needs checking', failed: 'Failed', cancelled: 'Cancelled', killed: 'Stopped by owner' };
      for (const [id, label] of Object.entries(expected)) {
        await expect(page.locator(`[${LOGS_ROW}="history-${id}"] [data-recued-logs-history-outcome]`)).toContainText(label);
      }
      await expect(page.locator(`[${LOGS_ROW}="history-legacy"]`)).toContainText('Item results were not recorded.');
      await expect(page.locator(`[${LOGS_ROW}="history-zero"]`)).not.toContainText('Item results were not recorded.');
      await expect(page.locator('.logs-history-count')).toHaveText(/^12 loaded runs\b/);
      expect(await page.evaluate(() => window.__app.rpcCallCount('execution.get'))).toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      if (width === 1280) {
        const columns = await page.locator('.logs-table').evaluate(table => {
          const headings = Array.from(table.querySelectorAll('thead th'));
          const cells = Array.from(table.querySelectorAll('tbody tr:first-child td'));
          return cells.map((cell, index) => ({ display: getComputedStyle(cell).display,
            left: cell.getBoundingClientRect().left, headingLeft: headings[index]!.getBoundingClientRect().left }));
        });
        expect(columns).toHaveLength(7);
        for (const column of columns) {
          expect(column.display).toBe('table-cell');
          expect(Math.abs(column.left - column.headingLeft)).toBeLessThan(1);
        }
      }
      await page.locator('[data-recued-webclient-content]').evaluate(node => { node.scrollTop = 0; });
      await page.screenshot({ path: test.info().outputPath(`history-${width}-${theme}.png`) });
      await navigation.getByRole('link', { name: 'Active', exact: true }).click();
      await expect(navigation.getByRole('link', { name: 'Active', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(page.locator('[data-recued-logs-work-group="in-progress"] [data-recued-logs-active-row]')).toHaveCount(2);
      const queued = page.locator('[data-recued-logs-work-group="queued"]');
      await expect(queued.locator('[data-recued-logs-active-row]')).toHaveCount(1);
      await expect(queued.getByRole('button', { name: /Move to front/ })).toBeVisible();
      await expect(queued.getByRole('button', { name: /Cancel/ })).toBeVisible();
      await expect(queued.locator(`[${LOGS_ACTION}="kill-run"]`)).toHaveCount(0);
      const refreshStyle = await page.locator('[data-recued-logs-action="refresh-active"]').evaluate(node => ({
        background: getComputedStyle(node).backgroundColor,
        surface: getComputedStyle(node.closest('[data-recued-logs-active]')!).backgroundColor,
      }));
      expect(refreshStyle.background).toBe(refreshStyle.surface);
      if (width === 390) {
        const readable = await queued.locator('[data-recued-logs-active-row]').evaluate(row => ({
          copy: row.firstElementChild!.getBoundingClientRect().width,
          row: row.getBoundingClientRect().width,
        }));
        expect(readable.copy).toBeGreaterThan(readable.row * 0.8);
      }
      await expect(page.locator('[data-recued-logs-active-row="management-detached"]')).toContainText('No recent progress');
      await expect(page.locator('[data-recued-logs-passes]')).toContainText('Revoking a pass changes future authorization.');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: test.info().outputPath(`active-${width}-${theme}.png`) });
    });
  }
}

for (const scope of ['#logs', '#logs/recipe/fixture%2Frun-management']) {
  test(`Run management returns to the same draft and loaded history from Active via ${scope}`, async ({ page }) => {
    await installManagementFixture(page);
    await page.goto(`${HARNESS_URL}?journey=verification${scope}`);
    await page.waitForFunction(() => window.__app?.ready === true);
    const origin = page.locator('[data-recued-logs-filter="origin"]');
    const status = page.locator('[data-recued-logs-filter="status"]');
    await openHistoryFilters(page);
    await origin.selectOption('user_self');
    await page.locator(`[${LOGS_ACTION}="apply-filters"]`).click();
    await expect(page.locator(`[${LOGS_ACTION}="apply-filters"]`)).not.toHaveAttribute('aria-busy');
    await page.locator(`[${LOGS_ACTION}="load-more"]`).click();
    await expect(page.locator(`[${LOGS_ROW}]`)).toHaveCount(8);
    await status.selectOption('failed');
    await expect(page.locator('[data-recued-logs-filter-draft]')).toBeVisible();
    const nav = page.getByRole('navigation', { name: 'Log views' });
    await nav.getByRole('link', { name: 'Active', exact: true }).click();
    await expect(nav.getByRole('link', { name: 'History', exact: true })).toHaveAttribute('href', scope);
    await nav.getByRole('link', { name: 'History', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(scope.replaceAll('/', '\\/') + '$'));
    await expect(origin).toBeVisible();
    await expect(origin).toHaveValue('user_self'); await expect(status).toHaveValue('failed');
    await expect(page.locator(`[${LOGS_ROW}]`)).toHaveCount(8);
    await expect(page.locator('[data-recued-logs-filter-draft]')).toBeVisible();
    const queries = await page.evaluate(() => window.__logsManagementQueries!);
    expect(queries.at(-1)?.origin).toEqual(['user_self']);
    expect(queries.at(-1)?.status).toBeUndefined();
  });
}

test('desktop Logs previews runs in place and returns to the originating Preview action from full review', async ({ page }) => {
  const recordedError = 'Import was blocked by the write policy for <primary contacts>.';
  await installManagementFixture(page, { recordedError });
  await page.setViewportSize({ width: 1440, height: 740 });
  await page.goto(`${HARNESS_URL}?logs_filters=1&hold_rpc=execution.get#logs`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const rows = page.locator(`[${LOGS_ROW}]`);
  await expect(rows).toHaveCount(4);
  const origin = page.locator('[data-recued-logs-filter="origin"]');
  const status = page.locator('[data-recued-logs-filter="status"]');
  await openHistoryFilters(page);
  await origin.selectOption('user_self');
  await page.locator(`[${LOGS_ACTION}="apply-filters"]`).click();
  await expect(page.locator(`[${LOGS_ACTION}="apply-filters"]`)).not.toHaveAttribute('aria-busy');
  await page.locator(`[${LOGS_LOAD_MORE}]`).click();
  await expect(rows).toHaveCount(8);
  await status.selectOption('failed');
  const first = page.getByRole('button', { name: /^Preview Uncertain external change/ });
  const second = page.getByRole('button', { name: /^Preview Failed import/ });
  const pane = page.getByRole('region', { name: 'Run preview', exact: true });
  const scroller = page.locator('[data-recued-webclient-content]');
  const scroll = () => scroller.evaluate(node => node.scrollTop);
  const calls = () => page.evaluate(() => window.__app.rpcCallCount('execution.get'));
  const before = await calls();

  await second.scrollIntoViewIfNeeded();
  await first.click();
  await expect(pane.getByText('Loading run preview…')).toBeVisible();
  await expect(first).toHaveAttribute('aria-current', 'true');
  await expect.poll(calls).toBe(before + 1);
  await second.scrollIntoViewIfNeeded();
  const listTop = await scroll();
  expect(listTop).toBeGreaterThan(0);
  await second.press('Enter');
  const heading = pane.getByRole('heading', { name: 'Failed import', exact: true });
  await expect(heading).toBeFocused();
  await expect.poll(calls).toBe(before + 2);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses!('execution.get', 1))).toBe(1);
  await expect(pane.getByText(recordedError, { exact: true })).toBeVisible();
  await expect(pane.getByRole('heading', { name: 'Not allowed', exact: true })).toBeVisible();
  await expect(pane.locator('[data-recued-logs-policy]')).toHaveText('denied');
  expect(await page.evaluate(() => window.__app.releaseRpcResponses!('execution.get', 0))).toBe(1);
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await expect(pane.getByText(recordedError, { exact: true })).toBeVisible();
  await expect(second).toHaveAttribute('aria-current', 'true');
  await expect(first).not.toHaveAttribute('aria-current');
  await expect(page).toHaveURL(/#logs$/);
  await expect(origin).toHaveValue('user_self');
  await expect(status).toHaveValue('failed');
  await expect(rows).toHaveCount(8);
  expect(await scroll()).toBe(listTop);

  await heading.press('ArrowLeft'); await expect(second).toBeFocused();
  await second.press('ArrowRight'); await expect(heading).toBeFocused();
  const beforeFullReview = await calls();
  await pane.getByRole('link', { name: 'Open full review', exact: true }).press('Enter');
  await expect(page).toHaveURL(/#logs\/history-failed$/);
  await expect.poll(calls).toBe(beforeFullReview + 1);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses!('execution.get'))).toBe(1);
  await expect(page.getByRole('region', { name: 'Run detail' })).toContainText(recordedError);
  await expect(pane).toHaveCount(0);
  await page.getByRole('link', { name: 'Back to history' }).click();
  await expect(rows).toHaveCount(8);
  await expect(origin).toHaveValue('user_self');
  await expect(status).toHaveValue('failed');
  await expect(second).toBeFocused();

  const beforeClosing = await calls();
  await second.press('Enter');
  await expect(heading).toBeFocused();
  await heading.press('Escape');
  await expect(pane).toHaveCount(0);
  await expect(second).toBeFocused();
  await second.press('Enter');
  await expect(heading).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(pane).toHaveCount(0);
  await expect(second).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Open run detail for Failed import/ })).toBeFocused();
  await expect.poll(calls).toBe(beforeClosing + 2);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses!('execution.get'))).toBe(2);
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await expect(pane).toHaveCount(0);
});

test('desktop Logs rejects a mismatched preview and retries the selected run', async ({ page }) => {
  await installManagementFixture(page);
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.goto(`${HARNESS_URL}?journey=verification#logs`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => {
    const fixture = window.__connectionsFixture!;
    let wrongRun = true;
    window.__connectionsFixture = (method, args) => {
      if (method === 'execution.get' && wrongRun) {
        wrongRun = false;
        return fixture(method, { run_id: 'history-finished' });
      }
      return fixture(method, args);
    };
  });
  await page.getByRole('button', { name: /^Preview Partially completed import/ }).click();
  const pane = page.getByRole('region', { name: 'Run preview', exact: true });
  await expect(pane.getByRole('alert')).toContainText('This run could not be confirmed');
  await expect(pane.getByRole('link', { name: 'Open full review', exact: true })).toBeInViewport();
  await expect(page.locator(`[${LOGS_ROW}]`)).toHaveCount(4);
  await pane.getByRole('button', { name: 'Retry preview' }).press('Enter');
  await expect(pane.getByRole('heading', { name: 'Partially completed import', exact: true })).toBeFocused();
  await expect(pane).toContainText('The run finished with some item failures.');
  await expect(pane.getByRole('alert')).toHaveCount(0);
  await page.locator('[data-recued-logs-filter="status"]').selectOption('failed');
  const apply = page.locator(`[${LOGS_ACTION}="apply-filters"]`);
  await apply.press('Enter');
  await expect(page.locator(`[${LOGS_ROW}]`)).toHaveCount(1);
  await expect(pane).toHaveCount(0);
  await expect(apply).toBeFocused();
});

test('Run management refresh preserves the applied query, pages and newer draft', async ({ page }) => {
  await installManagementFixture(page);
  await page.goto(`${HARNESS_URL}?journey=verification#logs`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.locator(`[${LOGS_ACTION}="load-more"]`).click();
  await expect(page.locator(`[${LOGS_ROW}]`)).toHaveCount(8);
  const status = page.locator('[data-recued-logs-filter="status"]');
  await status.selectOption('failed');
  const refresh = page.locator(`[${LOGS_ACTION}="refresh-history"]`).first();
  const before = await page.evaluate(() => window.__app.rpcCallCount('execution.list'));
  await page.evaluate(() => window.__app.holdRpcResponses?.('execution.list'));
  await refresh.focus(); await page.keyboard.press('Enter');
  await expect(refresh).toHaveAttribute('aria-busy', 'true');
  await page.keyboard.press('Enter');
  expect(await page.evaluate(() => window.__app.rpcCallCount('execution.list'))).toBe(before + 1);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('execution.list'))).toBe(1);
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('execution.list'))).toBe(before + 2);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('execution.list'))).toBe(1);
  await expect(page.getByRole('button', { name: 'Refresh history', exact: true })).toBeFocused();
  await expect(page.locator(`[${LOGS_ROW}]`)).toHaveCount(8);
  await expect(status).toHaveValue('failed');
  expect(await page.evaluate(() => window.__logsManagementQueries!.slice(-2).every(query => query.status === undefined))).toBe(true);
});

test('Run management coalesces an event behind an explicit filter submission', async ({ page }) => {
  await installManagementFixture(page);
  await page.goto(`${HARNESS_URL}?journey=verification#logs`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.locator('[data-recued-logs-filter="status"]').selectOption('failed');
  const before = await page.evaluate(() => window.__app.rpcCallCount('execution.list'));
  await page.evaluate(() => window.__app.holdRpcResponses?.('execution.list'));
  await page.locator(`[${LOGS_ACTION}="apply-filters"]`).click();
  await page.evaluate(() => window.__app.fireMessage({ type: 'server_event', event: {
    kind: 'session_lifecycle', session_id: 'fixture-session', state: 'closed', prev_state: 'active', cursor: 999,
  } }));
  expect(await page.evaluate(() => window.__app.rpcCallCount('execution.list'))).toBe(before + 1);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('execution.list'))).toBe(1);
  await expect(page.locator(`[${LOGS_ROW}]`)).toHaveCount(1);
  await expect(page.locator(`[${LOGS_ROW}="history-failed"]`)).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('execution.list'))).toBe(before + 2);
  expect(await page.evaluate(() => window.__logsManagementQueries!.slice(-2).map(query => query.status))).toEqual([['failed'], ['failed']]);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('execution.list'))).toBe(1);
  await expect(page.locator('[data-recued-logs-route]')).toHaveAttribute('data-recued-logs-history-loading', 'false');
  await expect(page.locator('[data-recued-logs-filter-draft]')).not.toBeVisible();
});

test('Desktop History recovers a failed refresh in place with the preview open', async ({ page }) => {
  await installManagementFixture(page);
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.goto(`${HARNESS_URL}?settle_reads=1&journey=verification#logs`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const rows = page.locator(`[${LOGS_ROW}]`);
  const more = page.getByRole('button', { name: 'Load more', exact: true });
  await more.click();
  await expect(rows).toHaveCount(8);
  await more.click();
  await expect(rows).toHaveCount(12);
  const selected = page.locator(`[${LOGS_ROW}="history-finished"] [${LOGS_ACTION}="preview-run"]`);
  await selected.press('Enter');
  const preview = page.getByRole('region', { name: 'Run preview', exact: true });
  await expect(preview.getByText('Policy decision', { exact: true })).toBeVisible();
  const status = page.locator('[data-recued-logs-filter="status"]');
  await status.selectOption('failed');
  const scroller = page.locator('[data-recued-webclient-content]');
  const scroll = await scroller.evaluate(node => {
    node.scrollTop = node.scrollHeight;
    return node.scrollTop;
  });
  expect(scroll).toBeGreaterThan(0);

  const refresh = page.getByRole('button', { name: 'Refresh history', exact: true });
  await expect(refresh).toBeInViewport();
  await expect(page.getByRole('columnheader', { name: 'Outcome', exact: true })).toBeInViewport();
  await page.evaluate(() => { window.__logsManagementFailList = true; });
  await refresh.evaluate(button => button.focus({ preventScroll: true }));
  await page.keyboard.press('Enter');
  const error = page.locator('[data-recued-logs-route]').getByRole('alert');
  await expect(error).toHaveText('History could not be refreshed.');
  await expect(error).toBeInViewport();
  await expect(rows).toHaveCount(12);
  await expect(page.getByText('Showing the last loaded runs.', { exact: true })).toBeVisible();
  const retry = page.getByRole('button', { name: 'Retry history', exact: true });
  await expect(retry).toBeInViewport();
  await expect(retry).toBeFocused();
  expect(await scroller.evaluate(node => node.scrollTop)).toBe(scroll);

  await page.keyboard.press('Enter');
  await expect(error).toHaveCount(0);
  await expect(refresh).toBeFocused();
  await expect(rows).toHaveCount(12);
  await expect(status).toHaveValue('failed');
  await expect(preview.getByRole('heading', { name: 'Completed import', exact: true })).toBeVisible();
  expect(await scroller.evaluate(node => node.scrollTop)).toBe(scroll);
});


test('Run management retains item outcomes when opening the full review', async ({ page }) => {
  await installManagementFixture(page);
  await page.goto(`${HARNESS_URL}?journey=verification#logs`);
  await page.waitForFunction(() => window.__app?.ready === true);
  for (const [id, label] of [['partial', 'Partial result'], ['refused', 'All items failed'], ['stopped', 'Stopped early']]) {
    await page.locator(`[${LOGS_ROW}="history-${id}"] [${LOGS_ACTION}="open-detail"]`).click();
    const outcome = page.getByRole('region', { name: 'Run outcome' });
    await expect(outcome.getByRole('heading', { name: label, exact: true })).toBeVisible();
    await expect(outcome).not.toContainText('and it worked');
    await page.getByRole('link', { name: 'Back to history' }).click();
    await expect(page.locator(`[${LOGS_ROW}="history-${id}"] .logs-cell-status`)).toContainText(label);
  }
});

for (const queueId of [null, '']) {
  test(`Run management keeps a queued call read-only without its queue identity (${queueId === null ? 'missing' : 'empty'})`, async ({ page }) => {
    await installManagementFixture(page, { queueId });
    await page.goto(`${HARNESS_URL}?journey=verification#logs/active`);
    await page.waitForFunction(() => window.__app?.ready === true);
    const queued = page.locator('[data-recued-logs-work-group="queued"]');
    await expect(queued.locator(`[${LOGS_ACTIVE_ROW}]`)).toHaveCount(1);
    await expect(queued.getByRole('button')).toHaveCount(0);
    await expect(page.locator(`[${LOGS_ACTIVE_ROW}="management-running"]`).getByRole('button', { name: /Stop waiting/ })).toBeVisible();
    for (const method of ['execution.kill', 'execution.cancel', 'execution.promote']) {
      expect(await page.evaluate(name => window.__app.rpcCallCount(name), method)).toBe(0);
    }
  });
}
