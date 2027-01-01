/** D-174 Runs/Audit — `execution.list` + `execution.get` handler tests. */

import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MCP_TOOL_CATALOG,
  SERVER_RPC_METHOD_SET,
  isMcpToolName,
  type Actor,
  type Checkpoint,
  type Commit,
  type ExecutionSource,
  type RecipeError,
  type RunAnchorStatus,
} from '@recued/contracts';
import {
  buildAuditEntry,
  createAuditLogStore,
  createCheckpointStore,
  createCommitStore,
  createInMemoryCollection,
  type AuditEntry,
  type AuditLogStore,
  type CheckpointStore,
  type CommitStore,
} from '@recued/storage';

import { ensureMemorySchema, getOrCreateRecipeInsight } from '../memory-schema.js';
import { ownerAnswerDecisions } from '../composition/bin/wire-notification-block.js';
import { createPreflightResumer } from '../preflight-resumer.js';
import { createRpcDispatcher } from '../rpc-dispatcher.js';
import { createSQLiteCollection } from '../sqlite-collection.js';
import { createRunDecisionStore } from '../storage/run-decision-store.js';
import type { WsClient } from '../ws-server.js';
import {
  handleExecutionGet,
  handleExecutionList,
  handleExecutionSearch,
  makeExecutionFeedHandlers,
  type ExecutionFeedRpcDeps,
} from '../execution-feed-handler.js';
import { projectRunOutcomeSummary } from '../../../../apps/webclient/src/logs/bootstrap-logs-route.js';

let db: Database.Database;
let auditLog: AuditLogStore;
let checkpointStore: CheckpointStore;
let commitStore: CommitStore;
let deps: ExecutionFeedRpcDeps;

const userSource: ExecutionSource = {
  channel: 'user',
  actor: 'user_self',
  user_id: 'user-1',
  client_token_id: 'client-secret-token-id',
};

const mcpSource: ExecutionSource = {
  channel: 'mcp',
  actor: 'contracted_user',
  agent_id: 'agent-a',
  tool_call_id: 'tool-call-1',
  mcp_token_id: 'mcp-secret-token-id',
  contract_id: 'contract-a',
};

const receptionSource: ExecutionSource = {
  channel: 'reception',
  actor: 'anonymous',
  reception_id: 'drop-1',
};

beforeEach(() => {
  db = new Database(':memory:');
  db.exec(`
    CREATE TABLE IF NOT EXISTS audit_entries (key TEXT PRIMARY KEY, data TEXT NOT NULL);
  `);
  ensureMemorySchema(db);
  auditLog = createAuditLogStore(
    createInMemoryCollection<AuditEntry>(),
    createInMemoryCollection(),
  );
  checkpointStore = createCheckpointStore(createInMemoryCollection<Checkpoint>());
  commitStore = createCommitStore(createInMemoryCollection<Commit>());
  deps = { db, auditLog, checkpointStore, commitStore, serverInstanceId: 'srv-test' };
});

const entry = (
  run_id: string,
  started_at: number,
  patch: Partial<AuditEntry> = {},
): AuditEntry =>
  buildAuditEntry({
    run_id,
    recipe_id: patch.recipe_id ?? 'recipe-a',
    recipe_hash: patch.recipe_hash ?? 'hash-a',
    now: started_at + (patch.duration_ms ?? 10),
    duration_ms: patch.duration_ms ?? 10,
    commit_status: patch.commit_status ?? 'succeeded',
    config_snapshot: patch.config_snapshot ?? {},
    errors: patch.errors ?? [],
    ...(patch.degraded !== undefined ? { degraded: patch.degraded } : {}),
    ...(patch.run_yield !== undefined ? { run_yield: patch.run_yield } : {}),
    trigger_url: patch.trigger_url ?? null,
    trigger_source: patch.trigger_source ?? 'manual',
    instance_id: patch.instance_id ?? 'srv-test',
    ...(patch.output_string !== undefined ? { output_string: patch.output_string } : {}),
    ...(patch.execution_source !== undefined ? { execution_source: patch.execution_source } : {}),
    ...(patch.contract_snapshot !== undefined ? { contract_snapshot: patch.contract_snapshot } : {}),
    ...(patch.checkpoint_id !== undefined ? { checkpoint_id: patch.checkpoint_id } : {}),
    ...(patch.ask_id !== undefined ? { ask_id: patch.ask_id } : {}),
    ...(patch.error_category !== undefined ? { error_category: patch.error_category } : {}),
  });

const append = async (
  run_id: string,
  started_at: number,
  patch: Partial<AuditEntry> = {},
): Promise<AuditEntry> => {
  const e = entry(run_id, started_at, patch);
  await auditLog.append(e);
  return e;
};

const addLink = (
  run_id: string,
  entity_id: string,
  ts: number,
  kind = 'execution.action',
): void => {
  const insightId = getOrCreateRecipeInsight(db, {
    hash: 'hash-a',
    slug: 'recipe-a',
    version: 1,
    flattened: '{}',
    created_at: 0,
  });
  db.prepare(
    `INSERT INTO links (memory_id, entity_id, recipe_insight_id, kind, ts)
       VALUES (?, ?, ?, ?, ?)`,
  ).run(run_id, entity_id, insightId, kind, ts);
};

const writeCommit = async (
  run_id: string,
  patch: {
    commit_id: string;
    ingredient?: string;
    tool?: string;
    args?: Record<string, unknown>;
    dispatched_at: number;
    completed_at?: number;
    status?: 'succeeded' | 'failed' | 'cancelled' | 'in_doubt';
    output?: unknown;
    cached?: true;
    sent_by?: Commit['sent_by'];
  },
): Promise<void> => {
  await commitStore.writePending({
    commit_id: patch.commit_id,
    kind: 'action',
    ingredient: patch.ingredient ?? 'mail',
    tool: patch.tool ?? 'send',
    args: patch.args ?? { to: 'ada@example.com' },
    source: userSource,
    channel_session_id: 'user:user-1',
    correlation_id: 'corr-1',
    request_id: run_id,
    dispatch_depth: 0,
    idempotency_key: `idem-${patch.commit_id}`,
    dispatched_at: patch.dispatched_at,
    ...(patch.sent_by !== undefined ? { sent_by: patch.sent_by } : {}),
  });
  if (patch.status !== undefined && patch.completed_at !== undefined) {
    await commitStore.recordOutcome(patch.commit_id, {
      status: patch.status,
      completed_at: patch.completed_at,
      ...(patch.output !== undefined ? { output: patch.output } : {}),
      ...(patch.cached === true ? { cached: true } : {}),
    });
  }
};

const ctx = (instance_id: string | null = 'webclient-1'): WsClient =>
  ({
    ws: null,
    realm: 'recued',
    instance_id,
    display_name: 'client',
    connected_at: 0,
    user_id: 'user-1',
  }) as unknown as WsClient;

describe('D-174 execution.list', () => {
  it('names a run by its recipe, as the search does, and by the code only when the recipe is gone', async () => {
    deps.recipeNameOf = id => id === 'open-document-request' ? 'Open a document request' : undefined;
    await append('gone', 10, { recipe_id: 'deleted-recipe' });
    await append('known', 20, { recipe_id: 'open-document-request' });
    const listed = (await handleExecutionList(deps, {})).runs;
    expect(listed.map(run => [run.name, run.recipe_id])).toEqual([['Open a document request', 'open-document-request'], ['deleted-recipe', 'deleted-recipe']]);
    expect(listed.map(run => run.name)).toEqual((await handleExecutionSearch(deps, { query: '' })).runs.map(run => run.name));
  });

  it('keeps only runs stamped with the selected start rule across pages of a shared recipe', async () => {
    const source = { actor: 'system', source_recipe: 'recipe-a' } as const;
    const schedule = { ...source, channel: 'schedule', cron: '0 8 * * *', schedule_id: 'one' } as const;
    const tick = { ...source, channel: 'reactive', event_kind: 'auto_run_tick', dish_id: 'one' } as const;
    await append('old', 10, { execution_source: schedule });
    await append('unattributed', 20, { trigger_source: 'schedule' });
    await append('event', 30, { execution_source: { ...tick, trigger_id: 'one' } });
    await append('other', 40, { execution_source: { ...schedule, schedule_id: 'two' } });
    await append('timer', 50, { execution_source: tick });
    await append('new', 60, { execution_source: schedule });
    const query = { recipe_id: 'recipe-a', automation_rule: { kind: 'schedule', id: 'one' }, limit: 1 } as const;
    const first = await handleExecutionList(deps, query);
    expect(first.automation_rule).toEqual(query.automation_rule);
    expect(first.runs.map(run => run.run_id)).toEqual(['new']);
    const second = await handleExecutionList(deps, { ...query, cursor: first.next_cursor! });
    expect(second.runs.map(run => run.run_id)).toEqual(['old']);
    expect(second.next_cursor).toBeUndefined();
    for (const [kind, runId] of [['event_trigger', 'event'], ['auto_run', 'timer']] as const) {
      const page = await handleExecutionList(deps, { ...query, automation_rule: { kind, id: 'one' } });
      expect(page.runs.map(run => run.run_id)).toEqual([runId]);
      expect(page.next_cursor).toBeUndefined();
    }
    await expect(handleExecutionList(deps, { automation_rule: query.automation_rule })).rejects.toThrow(/requires a recipe/);
  });

  it('keeps only what one contract started, across pages, and says that it did', async () => {
    const app = (contract_id: string) => ({ channel: 'mcp', actor: 'contracted_user', contract_id, agent_id: 'agent', tool_call_id: 'call', mcp_token_id: 'token' }) as const;
    await append('app-old', 10, { execution_source: app('door_alpha') });
    await append('owner', 20, { execution_source: userSource });
    await append('other-app', 30, { execution_source: app('door_alpha_2') });
    await append('no-source', 40);
    await append('app-new', 50, { execution_source: app('door_alpha') });
    const query = { contract_id: 'door_alpha', limit: 1 };
    const first = await handleExecutionList(deps, query);
    expect([first.contract_id, first.runs.map((run) => run.run_id)]).toEqual(['door_alpha', ['app-new']]);
    const second = await handleExecutionList(deps, { ...query, cursor: first.next_cursor! });
    expect([second.runs.map((run) => run.run_id), second.next_cursor]).toEqual([['app-old'], undefined]);
    expect(await handleExecutionList(deps, {})).not.toHaveProperty('contract_id');
  });

  it('filters by status, origin, recipe_id, trigger_source, and time range', async () => {
    await append('skip-status', 100, {
      commit_status: 'failed',
      recipe_id: 'recipe-a',
      execution_source: userSource,
      trigger_source: 'manual',
    });
    await append('match-user', 200, {
      commit_status: 'succeeded',
      recipe_id: 'recipe-a',
      execution_source: userSource,
      trigger_source: 'manual',
    });
    await append('skip-origin', 300, {
      commit_status: 'succeeded',
      recipe_id: 'recipe-a',
      execution_source: mcpSource,
      trigger_source: 'manual',
    });
    await append('skip-recipe', 400, {
      commit_status: 'succeeded',
      recipe_id: 'recipe-b',
      execution_source: userSource,
      trigger_source: 'manual',
    });
    await append('skip-trigger', 500, {
      commit_status: 'succeeded',
      recipe_id: 'recipe-a',
      execution_source: userSource,
      trigger_source: 'scheduled',
    });

    const out = await handleExecutionList(deps, {
      status: ['succeeded'],
      origin: ['user_self'],
      recipe_id: 'recipe-a',
      trigger_source: 'manual',
      since: 150,
      until: 450,
      limit: 10,
    });

    expect(out.runs.map((r) => r.run_id)).toEqual(['match-user']);
    expect(out.runs[0]!.origin).toMatchObject({
      actor: 'user_self',
      label: 'user_self',
      channel: 'user',
    });
  });

  it('paginates with the audit-export started_at + run_id tiebreak cursor', async () => {
    await append('run-c', 1_000, { execution_source: userSource });
    await append('run-b', 1_000, { execution_source: userSource });
    await append('run-a', 1_000, { execution_source: userSource });

    const page1 = await handleExecutionList(deps, { limit: 2 });
    expect(page1.runs.map((r) => r.run_id)).toEqual(['run-c', 'run-b']);
    expect(page1.next_cursor).toEqual({
      last_started_at: 1_000,
      last_run_id: 'run-b',
    });

    const page2 = await handleExecutionList(deps, {
      limit: 2,
      cursor: page1.next_cursor,
    });
    expect(page2.runs.map((r) => r.run_id)).toEqual(['run-a']);
    expect(page2.next_cursor).toBeUndefined();
  });

  it('derives policy_result for the Tier-1 four emitted cases and never emits blocked', async () => {
    await append('allowed', 100, { commit_status: 'succeeded' });
    await append('requested', 200, { commit_status: 'awaiting_approval' });
    await append('released', 300, {
      commit_status: 'succeeded',
      output_string: 'approval:allow released',
    });
    await append('denied', 400, {
      commit_status: 'failed',
      output_string: 'approval:deny rejected',
    });

    const out = await handleExecutionList(deps, { limit: 10 });
    const byRun = new Map(out.runs.map((r) => [r.run_id, r.policy_result]));
    expect(byRun.get('allowed')).toBe('allowed');
    expect(byRun.get('requested')).toBe('approval-requested');
    expect(byRun.get('released')).toBe('released-after-approval');
    expect(byRun.get('denied')).toBe('denied');
    expect([...byRun.values()]).not.toContain('blocked');
  });

  it('says denied for a run refused before its first step', async () => {
    // It took no step, so it has no commit to say so: Logs read "Not allowed", then "Policy decision: allowed".
    const refused = (code: 'RECIPE_POLICY_DENIED' | 'STEP_TIMEOUT') => ({
      commit_status: 'failed' as const,
      errors: [{
        error_id: `e-${code}`, code, message: '"Send a composed email" is not available for this contract.', severity: 'fatal' as const,
        source: { recipe_id: 'recipe-a', step_id: 'send', ingredient_slug: 'mail-send' }, details: {},
        timestamp: '2026-12-22T12:00:00.000Z', retryable: false,
      }] as AuditEntry['errors'],
    });
    await append('refused', 100, refused('RECIPE_POLICY_DENIED'));
    await append('broke', 200, refused('STEP_TIMEOUT'));

    const byRun = new Map((await handleExecutionList(deps, { limit: 10 })).runs.map((r) => [r.run_id, r.policy_result]));
    expect(byRun.get('refused')).toBe('denied');
    expect(byRun.get('broke')).toBe('allowed');
    expect((await handleExecutionGet(deps, { run_id: 'refused' })).run?.gateway.policy_result).toBe('denied');
  });

  it('uses stored commit verdicts for policy_result and falls back only when a run has no commits', async () => {
    await append('commit-backed', 100, { commit_status: 'succeeded' });
    await writeCommit('commit-backed', {
      commit_id: 'commit-backed-failed',
      dispatched_at: 110,
      completed_at: 145,
      status: 'failed',
    });
    await append('legacy-no-commit', 200, {
      commit_status: 'failed',
      output_string: 'approval:deny rejected',
    });

    const out = await handleExecutionList(deps, { limit: 10 });
    const byRun = new Map(out.runs.map((r) => [r.run_id, r.policy_result]));

    expect(byRun.get('commit-backed')).toBe('blocked');
    expect(byRun.get('legacy-no-commit')).toBe('denied');
  });

  it('joins provenance links for feed rows', async () => {
    await append('linked-run', 100, { execution_source: receptionSource });
    addLink('linked-run', 'contact:c1', 101);

    const out = await handleExecutionList(deps, { limit: 1 });
    expect(out.runs[0]!.links).toEqual([
      { entity_id: 'contact:c1', kind: 'execution.action', ts: 101 },
    ]);
    expect(out.runs[0]!.origin.attribution).toMatchObject({
      kind: 'visitor',
      origin_actor: 'anonymous',
    });
  });

  it('projects the D-181 §12 error_category onto a killed feed row', async () => {
    await append('killed-run', 100, {
      commit_status: 'killed',
      execution_source: userSource,
      error_category: 'killed',
    });
    await append('plain-fail', 200, {
      commit_status: 'failed',
      execution_source: userSource,
    });
    const out = await handleExecutionList(deps, { limit: 10 });
    const byRun = new Map(out.runs.map((r) => [r.run_id, r.error_category]));
    expect(byRun.get('killed-run')).toBe('killed');
    // An ordinary failure carries no long-op category.
    expect(byRun.get('plain-fail')).toBeUndefined();
  });

  it('projects the D-182 cli_failure_reason onto a cli-failed feed row', async () => {
    const cliErr: RecipeError = {
      error_id: 'cli-e1',
      code: 'CLI_TOOL_NOT_FOUND',
      message: "cli tool 'whisper' was not found",
      severity: 'error',
      source: {
        recipe_id: 'recipe-a',
        step_id: 'transcribe',
        ingredient_slug: 'recued-core.whisper.audio.transcribe',
      },
      details: {
        cli_failure: {
          reason: 'not_found',
          tool: 'whisper',
          slug: 'recued-core.whisper.audio.transcribe',
        },
      },
      timestamp: '2026-06-27T00:00:00.000Z',
      retryable: false,
    };
    const plainErr: RecipeError = {
      error_id: 'plain-e1',
      code: 'RECIPE_VALIDATION_FAILED',
      message: 'nope',
      severity: 'error',
      source: { recipe_id: 'recipe-a', step_id: 's1', ingredient_slug: null },
      details: {},
      timestamp: '2026-06-27T00:00:00.000Z',
      retryable: false,
    };
    await append('cli-fail', 300, {
      commit_status: 'failed', execution_source: userSource, errors: [cliErr],
    });
    await append('plain-fail-2', 400, {
      commit_status: 'failed', execution_source: userSource, errors: [plainErr],
    });
    const out = await handleExecutionList(deps, { limit: 10 });
    const byRun = new Map(out.runs.map((r) => [r.run_id, r.cli_failure_reason]));
    expect(byRun.get('cli-fail')).toBe('not_found');
    // A non-cli failure carries no cli_failure_reason.
    expect(byRun.get('plain-fail-2')).toBeUndefined();
  });

  it('lets the long-op error_category win the chip — no cli_failure_reason beside a kill', async () => {
    const cliErr: RecipeError = {
      error_id: 'cli-killed',
      code: 'CLI_TOOL_FAILED',
      message: 'cli tool exited with code -1',
      severity: 'error',
      source: { recipe_id: 'recipe-a', step_id: 's1', ingredient_slug: 'p.docling.x' },
      details: { cli_failure: { reason: 'nonzero_exit', tool: 'docling', exit_code: -1 } },
      timestamp: '2026-06-27T00:00:00.000Z',
      retryable: false,
    };
    // An owner kill mid-cli-run: the SIGKILLed subprocess rejects with a cli_failure
    // AND the registry marks the run killed. The kill wins the single feed chip.
    await append('killed-with-cli', 600, {
      commit_status: 'killed', execution_source: userSource,
      error_category: 'killed', errors: [cliErr],
    });
    const out = await handleExecutionList(deps, { limit: 10 });
    const row = out.runs.find((r) => r.run_id === 'killed-with-cli');
    expect(row?.error_category).toBe('killed');
    expect(row?.cli_failure_reason).toBeUndefined();
  });
});

describe('D-174 execution.get', () => {
  it('projects only the content-free local confirmation on each gateway row', async () => {
    await append('local-proof-run', 500);
    await writeCommit('local-proof-run', { commit_id: 'local-proof', dispatched_at: 501, completed_at: 510, status: 'succeeded' });
    const commit = await commitStore.get('local-proof');
    if (!commit) throw new Error('Missing fixture Commit');
    const receipt = { receipt_id: 'lmr_77777777-7777-4777-8777-777777777777', kind: 'records' as const,
      committed_at: 505, private_preimage: 'never project this field' };
    deps.commitStore = { ...commitStore, listByRun: async () => [{ ...commit, local_receipt: receipt }] };
    const out = await handleExecutionGet(deps, { run_id: 'local-proof-run' });
    expect(out.run.gateway.per_call_trace[0]!.local_receipt).toEqual({ receipt_id: receipt.receipt_id, kind: receipt.kind, committed_at: 505 });
    expect(JSON.stringify(out)).not.toContain('never project this field');
  });
  it('D-341 slice B1 — names the trigger pre-approval a write ran under, and only on that write', async () => {
    await append('preapproved-run', 500);
    await writeCommit('preapproved-run', { commit_id: 'asked', dispatched_at: 501, completed_at: 510, status: 'succeeded' });
    await writeCommit('preapproved-run', { commit_id: 'preapproved', dispatched_at: 511, completed_at: 520, status: 'succeeded' });
    const asked = await commitStore.get('asked');
    const preapproved = await commitStore.get('preapproved');
    if (!asked || !preapproved) throw new Error('Missing fixture Commit');
    deps.commitStore = { ...commitStore, listByRun: async () => [asked, { ...preapproved, trigger_preapproval: { id: 'tpa_1' } }] };
    const out = await handleExecutionGet(deps, { run_id: 'preapproved-run' });
    expect(out.run.gateway.per_call_trace.map((row) => [row.commit_id, row.trigger_preapproval]))
      .toEqual([['asked', undefined], ['preapproved', { id: 'tpa_1' }]]);
  });
  it('D-341 slice B1 — lists what the run made without asking, from the pre-approvals\' own record', async () => {
    await append('preapproved-records-run', 500);
    await append('asked-run', 600);
    const runWrites = vi.fn((run_id: string) => run_id === 'preapproved-records-run'
      ? [{ preapproval_id: 'tpa_1', op: 'recued-core.body-signals.daily_metric.batch', uses: 2 }] : []);
    deps.triggerPreapprovals = {
      runWrites,
      get: (id: string) => (id === 'tpa_1' ? { trigger: { kind: 'webhook', ingress_id: 'whi_1' } } : undefined) as never,
    };
    const out = await handleExecutionGet(deps, { run_id: 'preapproved-records-run' });
    // A Records write runs through no commit: this list is its only record on the run.
    expect(out.run.gateway.per_call_trace).toEqual([]);
    expect(out.run.preapproved).toEqual([
      { preapproval_id: 'tpa_1', trigger_kind: 'webhook', op: 'recued-core.body-signals.daily_metric.batch', writes: 2, ended: false }]);
    expect((await handleExecutionGet(deps, { run_id: 'asked-run' })).run).not.toHaveProperty('preapproved');
    // D-410 slice 4b — one the owner has turned off since says so; one whose row is gone says nothing either way.
    deps.triggerPreapprovals = {
      runWrites: () => [{ preapproval_id: 'tpa_off', op: 'a.b', uses: 1 }, { preapproval_id: 'tpa_lost', op: 'a.b', uses: 1 }],
      get: (id: string) => (id === 'tpa_off' ? { trigger: { kind: 'webhook', ingress_id: 'whi_1' }, revoked_at: 900 } : undefined) as never,
    };
    expect((await handleExecutionGet(deps, { run_id: 'preapproved-records-run' })).run.preapproved).toEqual([
      { preapproval_id: 'tpa_off', trigger_kind: 'webhook', op: 'a.b', writes: 1, ended: true },
      { preapproval_id: 'tpa_lost', trigger_kind: 'unknown', op: 'a.b', writes: 1 }]);
    delete deps.triggerPreapprovals;
    expect((await handleExecutionGet(deps, { run_id: 'preapproved-records-run' })).run).not.toHaveProperty('preapproved');
  });
  it('D-402 slice F5 — a caller\'s pre-approval is named as one: whose, by name, its recipe, and whether it was this run\'s own', async () => {
    await append('caller-run', 700);
    deps.triggerPreapprovals = {
      runWrites: () => [
        { preapproval_id: 'cpa_once', op: 'notes.create', uses: 1 },
        { preapproval_id: 'cpa_always', op: 'notes.create', uses: 2 },
        { preapproval_id: 'tpa_1', op: 'notes.create', uses: 1 },
      ],
      get: (id: string) => (id === 'tpa_1' ? { trigger: { kind: 'schedule', schedule_id: 'sch_1' } } : undefined) as never,
      getCaller: (id: string) => ({
        cpa_once: { id, caller: { kind: 'owner_chat' }, recipe_id: 'add-note', run_id: 'caller-run' },
        cpa_always: { id, caller: { kind: 'ai_app', contract_id: 'k-claude' }, recipe_id: 'add-note' },
      } as Record<string, unknown>)[id] as never,
    };
    deps.aiAppNameOf = (contract_id: string) => (contract_id === 'k-claude' ? 'Claude Desktop' : undefined);
    const out = await handleExecutionGet(deps, { run_id: 'caller-run' });
    expect(out.run.preapproved).toEqual([
      { preapproval_id: 'cpa_once', trigger_kind: 'caller', op: 'notes.create', writes: 1,
        caller: { kind: 'owner_chat' }, caller_name: 'your chats', recipe_id: 'add-note', this_run: true },
      { preapproval_id: 'cpa_always', trigger_kind: 'caller', op: 'notes.create', writes: 2,
        caller: { kind: 'ai_app', contract_id: 'k-claude' }, caller_name: 'Claude Desktop', recipe_id: 'add-note' },
      // D-410 slice 4b — a trigger's says whether it is off since; a caller's ends by caller and recipe, never by id.
      { preapproval_id: 'tpa_1', trigger_kind: 'schedule', op: 'notes.create', writes: 1, ended: false },
    ]);
    delete deps.triggerPreapprovals;
    delete deps.aiAppNameOf;
  });

  it('joins audit summary, redacted checkpoint approvals, errors, links, real gateway trace, stored verdict, and degraded markers', async () => {
    const errors: RecipeError[] = [
      {
        error_id: 'err-1',
        code: 'RECIPE_VALIDATION_FAILED',
        message: 'safe diagnostic',
        severity: 'error',
        source: {
          recipe_id: 'recipe-a',
          step_id: 'step-1',
          ingredient_slug: null,
        },
        details: {},
        timestamp: '2026-06-05T00:00:00.000Z',
        retryable: false,
      },
    ];
    await append('detail-run', 500, {
      commit_status: 'failed',
      config_snapshot: { api_key: 'sk-secret-value' },
      execution_source: mcpSource,
      contract_snapshot: {
        contract_id: 'contract-a',
        contract_version: 'v1',
        allowed_tools: [],
        approval_required: [],
        scope_restrictions: [],
        resolved_at: 1,
      },
      errors,
      checkpoint_id: 'cp-1',
      ask_id: 'ask-1',
      degraded: ['provenance_incomplete'],
    });
    await writeCommit('detail-run', {
      commit_id: 'commit-detail-real',
      ingredient: 'mail-send',
      tool: 'send',
      args: { token: 'commit-secret-arg' },
      dispatched_at: 503,
      completed_at: 531,
      status: 'succeeded',
      output: { token: 'commit-secret-output' },
      cached: true,
    });
    await checkpointStore.write({
      checkpoint_id: 'cp-1',
      run_id: 'detail-run',
      recipe_id: 'recipe-a',
      gated_step_id: 'send',
      approved_target: {
        ingredient_slug: 'mail-send',
        operation_id: 'send',
        connection_name: 'work',
      },
      step_state: { secret: 'do-not-return' },
      arg_overrides: { body: 'do-not-return' },
      created_at: 501,
    });
    addLink('detail-run', 'approval:ask-1', 502, 'execution.action');

    const out = await handleExecutionGet(deps, { run_id: 'detail-run' });

    expect(out.run.audit).toMatchObject({
      run_id: 'detail-run',
      recipe_id: 'recipe-a',
      status: 'failed',
      ask_id: 'ask-1',
      checkpoint_id: 'cp-1',
      degraded: ['provenance_incomplete'],
    });
    expect(out.run.approvals).toMatchObject({
      ask_id: 'ask-1',
      checkpoint_id: 'cp-1',
      checkpoints: [
        {
          checkpoint_id: 'cp-1',
          run_id: 'detail-run',
          recipe_id: 'recipe-a',
          gated_step_id: 'send',
          created_at: 501,
        },
      ],
    });
    expect(out.run.errors).toEqual(errors);
    expect(out.run.links).toEqual([
      { entity_id: 'approval:ask-1', kind: 'execution.action', ts: 502 },
    ]);
    expect(out.run.gateway).toEqual({
      policy_result: 'allowed',
      per_call_trace: [
        {
          commit_id: 'commit-detail-real',
          kind: 'action',
          ingredient: 'mail-send',
          tool: 'send',
          decision: 'allowed',
          verdict: 'succeeded',
          dispatched_at: 503,
          completed_at: 531,
          duration_ms: 28,
          cached: true,
        },
      ],
    });
    expect(out.run.gateway.per_call_trace).not.toBe('pending-commit-log-read');
    const serialized = JSON.stringify(out);
    expect(serialized).not.toContain('config_snapshot');
    expect(serialized).not.toContain('sk-secret-value');
    expect(serialized).not.toContain('step_state');
    expect(serialized).not.toContain('arg_overrides');
    expect(serialized).not.toContain('do-not-return');
    expect(serialized).not.toContain('mcp-secret-token-id');
    expect(serialized).not.toContain('commit-secret-arg');
    expect(serialized).not.toContain('commit-secret-output');
  });

  // 2026-12-27 — the answer was read from a text nothing writes, and the tests wrote it there themselves. Here each answer
  // is written by what writes it on a server: a No by the resumer, and both by the decision kept of the owner's answer.
  describe('the owner\'s answer to a step an app\'s run held', () => {
    const outcome = async (run_id: string) => (await handleExecutionGet(deps, { run_id })).run;
    const answer = (run_id: string, option: 'approve' | 'deny') => {
      for (const decision of ownerAnswerDecisions({ ask_id: `ask-${run_id}`, handler_kind: 'gateway.preflight', option,
        answered_at: 600, answered_via: 'ui', handler_payload: { run_id, gated_step_id: 'send' } })) deps.runDecisions = record(decision);
    };
    const record = (decision: Parameters<ReturnType<typeof createRunDecisionStore>['record']>[0]) => {
      const store = createRunDecisionStore(db, { now: () => 700 });
      store.record(decision);
      return store;
    };
    const refuse = () => createPreflightResumer({ auditLog, getExecuteDeps: () => undefined }).denyRun(
      { checkpoint_id: 'cp-1', run_id: 'held', recipe_id: 'recipe-a', gated_step_id: 'send', step_state: {}, created_at: 501 },
      { recipe_id: 'recipe-a', gated_step_id: 'send', tool_slug: 'mail-send', risk_tier: 'write', reason: 'asks first' });

    it('a No is the owner\'s on the page, not their contract\'s, with or without the kept answer', async () => {
      await append('held', 500, { commit_status: 'awaiting_approval', execution_source: mcpSource, checkpoint_id: 'cp-1' });
      expect((await outcome('held')).approvals.outcome).toBeUndefined();
      await refuse();
      for (const kept of [false, true]) {
        if (kept) answer('held', 'deny');
        const run = await outcome('held');
        expect(run.approvals.outcome).toBe('deny');
        const page = projectRunOutcomeSummary(run);
        expect(page).toMatchObject({ title: 'Permission was denied' });
        expect(`${page.detail} ${page.nextStep}`).not.toMatch(/contract/iu);
      }
    });

    it('a Yes is one too, and a run that asked nothing has no answer', async () => {
      await append('sent', 500, { execution_source: mcpSource });
      await append('unasked', 500, { execution_source: mcpSource });
      answer('sent', 'approve');
      expect((await outcome('sent')).approvals.outcome).toBe('allow');
      expect((await outcome('unasked')).approvals.outcome).toBeUndefined();
      // Held again further on: the earlier Yes is no answer to what it asks now.
      await append('sent', 500, { commit_status: 'awaiting_approval', execution_source: mcpSource, checkpoint_id: 'cp-2' });
      expect((await outcome('sent')).approvals.outcome).toBeUndefined();
    });
  });

  it('carries the D-181 §12 error_category onto the run-detail audit summary', async () => {
    await append('stalled-run', 600, {
      commit_status: 'failed',
      execution_source: userSource,
      error_category: 'stalled',
    });
    const out = await handleExecutionGet(deps, { run_id: 'stalled-run' });
    expect(out.run.audit.error_category).toBe('stalled');
  });

  it('links a paired owner to the recorded workflow of the selected run only', async () => {
    await append('linked-run', 500);
    await append('other-run', 600);
    const reader = { ...deps, workflowViews: {
      workflowIdOf: (id: string) => id === 'linked-run' ? 'wf_1' : undefined,
      get: async () => null, list: async () => [], chainWorkflows: () => new Map(),
    } };
    const owner = { ...ctx(), client_kind: 'webclient' as const };
    expect((await handleExecutionGet(reader, { run_id: 'linked-run' }, owner)).run.workflow_id).toBe('wf_1');
    expect((await handleExecutionGet(reader, { run_id: 'other-run' }, owner)).run.workflow_id).toBeUndefined();
    expect((await handleExecutionGet(reader, { run_id: 'linked-run' })).run.workflow_id).toBeUndefined();
  });

  it('omits error_category from an ordinary failed run detail', async () => {
    await append('plain-detail', 700, {
      commit_status: 'failed',
      execution_source: userSource,
    });
    const out = await handleExecutionGet(deps, { run_id: 'plain-detail' });
    expect(out.run.audit.error_category).toBeUndefined();
  });

  it('says of each call what it does and which action of its app it was, where that is known', async () => {
    await append('named-calls', 800, {});
    await writeCommit('named-calls', { commit_id: 'new', ingredient: 'books', tool: 'books', dispatched_at: 810,
      sent_by: { step_id: 'end', operation: 'invoice.void' } });
    await writeCommit('named-calls', { commit_id: 'older', ingredient: 'books', tool: 'books', dispatched_at: 820 });
    const calls = async (from: typeof deps) => (await handleExecutionGet(from, { run_id: 'named-calls' })).run.gateway.per_call_trace
      .map(({ commit_id, operation, does }) => ({ commit_id, operation, does }))
      .sort((a, b) => a.commit_id.localeCompare(b.commit_id));
    expect(await calls({ ...deps, callOf: (commit: Commit) => commit.sent_by?.operation && `Does ${commit.sent_by.operation}` })).toEqual([
      { commit_id: 'new', operation: 'invoice.void', does: 'Does invoice.void' }, { commit_id: 'older', operation: undefined, does: undefined },
    ]);
    expect((await calls(deps))[0]).toEqual({ commit_id: 'new', operation: 'invoice.void', does: undefined });
  });

  it('D-181 § 7c — names the last change of a run that was stopped or ran out of time, and of no other', async () => {
    const reader = { ...deps, changeOf: (commit: Commit) => (commit.tool === 'read' ? null : `${commit.tool} an email`) };
    const killed = { commit_status: 'killed' } as const;
    type Call = [tool: string, status: Parameters<typeof writeCommit>[1]['status'] | 'pending', at: number, ended?: number];
    const usual: Call[] = [['draft', 'succeeded', 810], ['send', 'cancelled', 820], ['read', 'succeeded', 830]];
    let runs = 0;
    const lastOf = async (patch: Partial<AuditEntry>, calls: readonly Call[] = usual, from: typeof deps = reader) => {
      const run_id = `last-${runs += 1}`;
      await append(run_id, 800, patch);
      for (const [tool, status, at, ended = at + 5] of calls) {
        await writeCommit(run_id, { commit_id: `${run_id}-${tool}`, tool, dispatched_at: at,
          ...(status === 'pending' || status === undefined ? {} : { status, completed_at: ended }) });
      }
      return (await handleExecutionGet(from, { run_id })).run.gateway.last_change;
    };
    const late = [{ code: 'RECIPE_BUDGET_EXCEEDED', message: 'Too long.' }] as unknown as AuditEntry['errors'];
    expect(await lastOf(killed)).toEqual({ does: 'send an email', status: 'cancelled' });
    expect(await lastOf({ commit_status: 'failed', errors: late })).toEqual({ does: 'send an email', status: 'cancelled' });
    expect(await lastOf({ commit_status: 'failed' })).toBeUndefined();
    expect(await lastOf({ commit_status: 'succeeded' })).toBeUndefined();
    expect(await lastOf(killed, usual, deps)).toBeUndefined();
    expect(await lastOf(killed, [])).toBeUndefined();
    // One still open goes before a later one. Else it is the last to end; within one millisecond the last to start, then the last saved.
    for (const open of ['in_doubt', 'pending'] as const) {
      expect(await lastOf(killed, [['draft', open, 810], ['send', 'succeeded', 820]])).toEqual({ does: 'draft an email', status: open });
    }
    for (const [first, second] of [['succeeded', 'cancelled'], ['cancelled', 'succeeded']] as const) {
      for (const [one, other] of [[[815, 819], [810, 820]], [[810, 820], [820, 820]], [[810, 820], [810, 820]]] as const) {
        expect((await lastOf(killed, [['draft', first, ...one], ['send', second, ...other]]))!.status).toBe(second);
      }
    }
  });

  it('returns not_found for an unknown run_id', async () => {
    await expect(handleExecutionGet(deps, { run_id: 'missing' }))
      .rejects.toMatchObject({ code: 'not_found', status: 404 });
  });
});

describe('D-174 execution.* slice posture', () => {
  it('registers the owner execution methods and keeps them out of MCP_TOOL_CATALOG', () => {
    expect(SERVER_RPC_METHOD_SET.has('execution.list')).toBe(true);
    expect(SERVER_RPC_METHOD_SET.has('execution.get')).toBe(true);
    expect(SERVER_RPC_METHOD_SET.has('execution.action.get')).toBe(true);
    expect(SERVER_RPC_METHOD_SET.has('execution.action.list')).toBe(true);
    expect(MCP_TOOL_CATALOG).not.toContain('execution.list');
    expect(MCP_TOOL_CATALOG).not.toContain('execution.get');
    expect(MCP_TOOL_CATALOG).not.toContain('execution.action.get');
    expect(MCP_TOOL_CATALOG).not.toContain('execution.action.list');
    expect(isMcpToolName('execution.list')).toBe(false);
    expect(isMcpToolName('execution.get')).toBe(false);
    expect(isMcpToolName('execution.action.get')).toBe(false);
    expect(isMcpToolName('execution.action.list')).toBe(false);
  });

  it('rejects an unregistered caller before reading the stores', async () => {
    const slice = makeExecutionFeedHandlers(deps)!;
    const dispatch = createRpcDispatcher(slice.handlers as never, {});
    const r = await dispatch('execution.list', {}, ctx(null));
    expect(r.ok).toBe(false);
    expect((r as { error: { code: string } }).error.code).toBe('unauthorized');
  });

  it('allows a registered caller and claims the run and action methods', async () => {
    await append('registered-run', 100);
    const slice = makeExecutionFeedHandlers(deps)!;
    expect(slice.methods).toEqual([
      'execution.list',
      'execution.search',
      'execution.get',
      // D-410 ruling 22, step 3a — who let a chain's held actions through.
      'execution.decisions.get',
      // D-410 ruling 22, step 3c — Automation's Done.
      'execution.done.list',
      // D-410 ruling 23, step 23c — Needs you's stalled workflows, and Close.
      'execution.workflows.stalled',
      'execution.workflows.close',
      'execution.workflows.replay',
      'execution.workflows.get',
      'execution.workflows.list',
      'execution.keep',
      'execution.approval.request_again',
      'execution.retry.prepare',
      'execution.action.get',
      'execution.action.list',
    ]);
    const dispatch = createRpcDispatcher(slice.handlers as never, {});
    const r = await dispatch('execution.list', {}, ctx('webclient-1'));
    expect(r.ok).toBe(true);
    expect((r as { body: { runs: Array<{ run_id: string }> } }).body.runs[0]!.run_id)
      .toBe('registered-run');
  });

  it('drops the slice when deps are absent', () => {
    expect(makeExecutionFeedHandlers(undefined)).toBeUndefined();
  });

  it('keeps exact finished runs from the paired webclient and pages them independently of the recent history window', async () => {
    const storedAudit = createAuditLogStore(createSQLiteCollection<AuditEntry>(db, 'audit_entries'));
    await storedAudit.append(entry('retained-a', 100));
    await storedAudit.append(entry('retained-b', 100));
    await storedAudit.append(entry('waiting', 200, { commit_status: 'awaiting_peer' }));
    const insert = db.prepare('INSERT INTO audit_entries (key, data) VALUES (?, ?)');
    db.transaction(() => {
      for (let i = 0; i < 501; i++) insert.run(`routine-${i}`, JSON.stringify(entry(`routine-${i}`, 1000 + i)));
    })();
    const owner = { ...ctx('webclient-1'), client_kind: 'webclient' as const };
    const fixtureDeps = { ...deps, auditLog: storedAudit };
    const handlers = makeExecutionFeedHandlers(fixtureDeps)!.handlers;
    await expect(handlers['execution.keep']({ run_id: 'retained-a', keep: true }, { ...owner, client_kind: 'bridge' }))
      .rejects.toMatchObject({ code: 'unauthorized' });
    await expect(handlers['execution.keep']({ run_id: 'waiting', keep: true }, owner)).rejects.toMatchObject({ code: 'conflict' });
    await expect(handlers['execution.keep']({ run_id: 'missing', keep: true }, owner)).rejects.toMatchObject({ code: 'not_found' });
    await handlers['execution.keep']({ run_id: 'retained-a', keep: true }, owner);
    const kept = await handlers['execution.keep']({ run_id: 'retained-b', keep: true }, owner);
    expect(await handlers['execution.keep']({ run_id: 'retained-b', keep: true }, owner)).toEqual(kept);

    const reopened = makeExecutionFeedHandlers(fixtureDeps)!.handlers;
    expect((await reopened['execution.get']({ run_id: 'retained-b' }, owner)).run.kept_at).toBe(kept.kept_at);
    const first = await reopened['execution.list']({ kept_only: true, status: ['succeeded'], limit: 1 }, owner);
    expect(first).toMatchObject({ can_keep_runs: true, runs: [{ run_id: 'retained-b' }], next_cursor: { last_run_id: 'retained-b' } });
    await reopened['execution.keep']({ run_id: 'retained-b', keep: false }, owner);
    const next = await reopened['execution.list']({ kept_only: true, limit: 1, cursor: first.next_cursor }, owner);
    expect(next.runs.map(run => run.run_id)).toEqual(['retained-a']);
    expect(next.next_cursor).toBeUndefined();
    expect((await reopened['execution.get']({ run_id: 'retained-b' }, owner)).run.kept_at).toBeNull();
  });
});


describe('History item-result projection', () => {
  it('projects recorded results without exposing extra stored properties', async () => {
    const tally = { steps_run: 2, steps_skipped: 1, items_total: 12, items_failed: 3, stopped_at: null,
      skipped_step_ids: ['private-step'], raw_payload: 'private-token' };
    await append('partial', 100, { run_yield: tally });
    const out = await handleExecutionList(deps, {});
    expect(out.runs[0]?.run_yield).toEqual({ steps_run: 2, steps_skipped: 1, items_total: 12, items_failed: 3, stopped_at: null });
    expect(JSON.stringify(out)).not.toMatch(/private-step|private-token|raw_payload|skipped_step_ids/);
  });

  it('distinguishes old records from a recorded zero and retains stop conditions', async () => {
    await append('old', 100);
    await append('zero', 200, { run_yield: { steps_run: 1, steps_skipped: 0, items_total: 0, items_failed: 0 } });
    await append('stopped', 300, { run_yield: { steps_run: 1, steps_skipped: 0, items_total: 0, items_failed: 0, stopped_at: 'nothing_new' } });
    const out = await handleExecutionList(deps, {});
    expect(out.runs.find(row => row.run_id === 'old')).not.toHaveProperty('run_yield');
    expect(out.runs.find(row => row.run_id === 'zero')?.run_yield?.items_total).toBe(0);
    expect(out.runs.find(row => row.run_id === 'stopped')?.run_yield?.stopped_at).toBe('nothing_new');
  });

  it('omits malformed counts rather than inventing an item outcome', async () => {
    await append('invalid', 100, { run_yield: { steps_run: 1, steps_skipped: 0, items_total: 2, items_failed: 3 } });
    const out = await handleExecutionList(deps, {});
    expect(out.runs[0]).not.toHaveProperty('run_yield');
  });
});

describe('run history search', () => {
  it('filters the recorded outcome rather than treating succeeded item errors, stops or unconfirmed work as run failures', async () => {
    const tally = { steps_run: 1, steps_skipped: 0, items_total: 5, items_failed: 2, stopped_at: null };
    await append('partial', 100, { run_yield: tally });
    await append('refused', 100, { run_yield: { ...tally, items_failed: 5 } });
    await append('failed', 100, { commit_status: 'failed', run_yield: tally, error_category: 'timeout' });
    await append('unknown', 100, { commit_status: 'in_doubt', run_yield: tally });
    await append('approval', 100, { commit_status: 'awaiting_approval', run_yield: tally });
    await append('peer', 100, { commit_status: 'awaiting_peer', run_yield: tally });
    await append('stopped', 100, { commit_status: 'failed', error_category: 'killed' });
    await append('cancelled', 100, { commit_status: 'failed', error_category: 'cancelled_before_dispatch' });
    await append('early-stop', 100, { run_yield: { ...tally, items_failed: 0, stopped_at: 'stop-condition' } });
    await append('finished-legacy', 100);
    await append('malformed-tally', 100, { run_yield: { ...tally, items_failed: 8 } });
    for (const [outcome, expected] of [['failed', 'failed'], ['partial', 'partial'], ['refused', 'refused'], ['unknown', 'unknown'], ['waiting-owner', 'approval']] as const) {
      const filters = { outcome };
      const page = await handleExecutionSearch(deps, { query: 'recipe-a', filters });
      expect(page.runs.map(row => row.run_id)).toEqual([expected]); expect(page.applied_filters).toEqual(filters);
    }
  });

  it('applies start-time bounds across sparse history pages even when an old run has recent activity', async () => {
    await auditLog.append({ ...entry('old-but-active', 5, { commit_status: 'failed' }), event_at: 10000 });
    await append('lower-bound', 20, { commit_status: 'failed' });
    await append('upper-bound', 40, { commit_status: 'failed' });
    for (let index = 0; index < 510; index++) await append('noise-' + index, 100 + index);
    const filters = { outcome: 'failed' as const, started_from: 20, started_before: 40 };
    const first = await handleExecutionSearch(deps, { query: '', filters });
    expect(first.runs).toEqual([]); expect(first.next_cursor).toBeDefined(); expect(first.applied_filters).toEqual(filters);
    const second = await handleExecutionSearch(deps, { query: '', filters, cursor: first.next_cursor });
    expect(second.runs.map(row => row.run_id)).toEqual(['lower-bound']); expect(second.next_cursor).toBeUndefined();
    for (const invalid of [{ outcome: 'all' }, { started_from: NaN }, { started_before: Infinity }, { started_from: 40, started_before: 20 }, { time_range: '7d' }])
      await expect(handleExecutionSearch(deps, { query: '', filters: invalid as never })).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('matches readable recipe names and IDs literally, excluding payloads and private source identities', async () => {
    deps.recipeNameOf = id => id === 'named' ? 'Café ﬁle <review>' : undefined;
    await append('named-run', 100, { recipe_id: 'named', config_snapshot: { query: 'private-config' },
      output_string: 'private-output', execution_source: userSource });
    await append('other-run', 200, { recipe_id: 'other' });
    expect((await handleExecutionSearch(deps, { query: 'CAFÉ FILE <review>' })).runs.map(row => row.run_id)).toEqual(['named-run']);
    expect((await handleExecutionSearch(deps, { query: 'named-run' })).runs.map(row => row.run_id)).toEqual(['named-run']);
    for (const query of ['private-config', 'private-output', 'client-secret-token-id', '.*', '%'])
      expect((await handleExecutionSearch(deps, { query })).runs).toEqual([]);
    const result = JSON.stringify(await handleExecutionSearch(deps, { query: 'named' }));
    expect(result).not.toContain('private-'); expect(result).not.toContain('client-secret');
    expect(JSON.parse(result).runs[0]).toMatchObject({ name: 'Café ﬁle <review>', recipe_id: 'named', status: 'succeeded' });
  });

  it('continues beyond a sparse recent window and honors timestamp ties without duplicates', async () => {
    await append('old-match', 0, { recipe_id: 'needle' });
    for (let i = 0; i < 650; i++) await append('noise-' + String(i).padStart(4, '0'), 100 + i);
    const first = await handleExecutionSearch(deps, { query: 'needle' });
    expect(first.runs).toEqual([]); expect(first.next_cursor).toBeDefined();
    const second = await handleExecutionSearch(deps, { query: 'needle', cursor: first.next_cursor });
    expect(second.runs.map(row => row.run_id)).toEqual(['old-match']); expect(second.next_cursor).toBeUndefined();
    await append('tie-z', 2000, { recipe_id: 'ties' }); await append('tie-a', 2000, { recipe_id: 'ties' });
    const tie = await handleExecutionSearch(deps, { query: 'ties', limit: 1 });
    expect(tie.runs.map(row => row.run_id)).toEqual(['tie-z']);
    expect((await handleExecutionSearch(deps, { query: 'ties', limit: 1, cursor: tie.next_cursor })).runs.map(row => row.run_id)).toEqual(['tie-a']);
  });

  it('validates search reads and registers the paired-client-only method', async () => {
    for (const args of [{ query: 7 }, { query: 'x'.repeat(2001) }, { query: '', limit: 0 }, { query: '', cursor: { last_event_at: NaN, last_run_id: 'a' } }])
      await expect(handleExecutionSearch(deps, args as never)).rejects.toMatchObject({ code: 'bad_request' });
    expect(SERVER_RPC_METHOD_SET.has('execution.search')).toBe(true); expect(isMcpToolName('execution.search')).toBe(false);
    const slice = makeExecutionFeedHandlers(deps)!;
    await expect(slice.handlers['execution.search']({ query: '' }, { instance_id: null } as unknown as WsClient)).rejects.toMatchObject({ code: 'unauthorized' });
  });
});
