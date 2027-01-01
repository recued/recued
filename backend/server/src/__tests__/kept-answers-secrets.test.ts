/** D-443 (2026-12-31, the owner: "yes to all") — 217 actions of 64 packs give back a password or a key, and it stayed readable in
 *  what Recued keeps. Each place that keeps an answer, and how long an AI and the owner still read it there. Every value is made up. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HIDDEN_NOTE_REFUSAL, HIDDEN_SECRET_VALUE, NEW_SECRET_SHOWN_MS, type ChatToolCall, type Commit, type RecipeDefinition,
} from '@recued/contracts';
import { createInMemoryCollection } from '@recued/storage';
import { createRecallSearchBackend } from '../chat-recall-search.js';
import { renderToolRow, toolCallArgsFromRow, toolResultFromRow, toolRowAsRead } from '../chat-tool-row.js';
import { handleExecute, type ExecuteHandlerDeps } from '../execute-handler.js';
import { createGatedActionStore, type GatedActionRecord } from '../gated-action-store.js';
import { createManifestRegistry } from '../manifest-loader.js';
import {
  createMcpActionStore, MCP_ACTION_SECRETS_HIDDEN_MESSAGE, projectMcpActionPublicState, type McpActionRecord,
} from '../mcp-action-store.js';
import { createRecipeStore } from '../recipe-store.js';
import { createSQLiteCollection } from '../sqlite-collection.js';
import { CHAT_MESSAGE_RECALL_ELIGIBILITY, createChatStore, ensureChatSchema } from '../storage/chat-store.js';
import { COMMIT_SECRETS_BATCH_BYTES, COMMIT_SECRETS_ID, createCommitSecretsPass } from '../storage/commit-secrets-pass.js';
import { createDataRepairLedger } from '../storage/data-repair-ledger.js';
import { decisionInput, ownerResponder, preparedPlan, repositoryFixture } from './d-261-fixtures.js';

const NEW_KEY = { result: { id: 'key_7', name: 'Shop', token: 'made-up-key' } };
const KEPT = { result: { id: 'key_7', name: 'Shop', token: HIDDEN_SECRET_VALUE } };
const databases: Database.Database[] = [];
const memory = (): Database.Database => { const db = new Database(':memory:'); databases.push(db); return db; };
afterEach(() => { vi.useRealTimers(); for (const db of databases.splice(0)) if (db.open) db.close(); });

describe('an approved action', () => {
  it('its receipt never has the key: no page shows it, and the steps after it have their own copy', async () => {
    const store = createGatedActionStore(createInMemoryCollection<GatedActionRecord>());
    const held = await store.createHeld({ run_id: 'run-1', gated_step_id: 'make', checkpoint_id: 'cp-1', operation_id: 'recued-core.shop.secret.create' });
    const outcome = { status: 'succeeded' as const, status_message: 'Completed.', observed: { items: 1, succeeded: 1, failed: 0 } };
    await store.finish(held.action_ref, { ...outcome, result: { ...NEW_KEY, value: 'made-up' } });
    // "value" is one by what the action makes.
    expect((await store.get(held.action_ref))!.result).toEqual({ ...KEPT, value: HIDDEN_SECRET_VALUE });
  });

  it('nor has the sealed copy of one that was agreed to ahead', async () => {
    const db = memory(), { repository, state } = repositoryFixture(db), plan = preparedPlan();
    const proposal = await repository.prepare(plan, false);
    await repository.decide(await decisionInput(repository, proposal.proposal_id), ownerResponder);
    state.now = 10_000;
    const run = await repository.claimRun({ future_execution_ref: proposal.future_execution_ref, run_id: 'root', worker_id: 'w',
      occurrence_key: 'due:10000', occurrence_sequence: 1 });
    const sealed: unknown[] = [], codec = (repository as unknown as { codec: { seal(value: unknown): Promise<string> } }).codec, seal = codec.seal.bind(codec);
    codec.seal = (value) => { sealed.push(value); return seal(value); };
    await repository.settleMember(await repository.claimMember(run, plan.members[0]!), { status: 'succeeded', message: 'Made', result: NEW_KEY });
    expect(sealed).toEqual([{ status: 'succeeded', message: 'Made', result: KEPT }]);
    expect((await repository.inspect(proposal.proposal_id)).members[0]).toMatchObject({ status: 'succeeded', status_message: 'Made' });
  });
});

describe('an AI app that comes back for its result', () => {
  const finished = async (result: unknown) => {
    const rows = createInMemoryCollection<McpActionRecord>();
    let now = 1_000;
    const store = createMcpActionStore(rows, { now: () => now, newActionRef: () => 'ref' });
    await store.createHeld({ run_id: 'run-1', principal_id: 'app', tool_name: 'recued-core.shop.key.create', kind: 'raw_op', checkpoint_id: 'cp-1' });
    await store.finish('run-1', { status: 'completed', status_message: 'It went through.', result });
    return { store, rows, wait: (ms: number) => { now += ms; } };
  };

  it('has the key for a day; after that it is hidden, in the row too, and the app is told what to do', async () => {
    const { store, rows, wait } = await finished(NEW_KEY);
    wait(NEW_SECRET_SHOWN_MS - 1);
    expect(projectMcpActionPublicState((await store.getOwned('ref', 'app'))!)).toMatchObject({ result: NEW_KEY });
    expect(projectMcpActionPublicState((await store.getOwned('ref', 'app'))!)).not.toHaveProperty('message');
    wait(1);
    expect(projectMcpActionPublicState((await store.getOwned('ref', 'app'))!)).toMatchObject({ result: KEPT, message: MCP_ACTION_SECRETS_HIDDEN_MESSAGE });
    expect(await rows.get('ref')).toMatchObject({ result: KEPT, secrets: 'hidden' });
  });

  it('whichever row is read brings the others along, and one with nothing to hide stays as it is', async () => {
    const { store, rows, wait } = await finished(NEW_KEY);
    wait(NEW_SECRET_SHOWN_MS);
    expect(await store.getByRun('another run')).toBeNull();
    expect(await rows.get('ref')).toMatchObject({ result: KEPT });
    const plain = await finished({ result: { id: 'deal_1' } });
    plain.wait(NEW_SECRET_SHOWN_MS);
    const [row] = await plain.store.listOwned('app');
    expect(row).toMatchObject({ result: { result: { id: 'deal_1' } }, secrets: 'none', status_message: 'It went through.' });
    expect(projectMcpActionPublicState(row!)).not.toHaveProperty('message');
  });
});

describe('a conversation', () => {
  const NOW = 2_000_000_000_000, DAY_OLD = NOW - NEW_SECRET_SHOWN_MS;
  const tool = 'recued-core.shop.key.create', outcome = { ok: true, ...NEW_KEY };

  it('reads a call\'s row as it is for a day, then without the key, in every form a row has', () => {
    const args = { 'body.name': 'Shop "A"): b', 'body.password': 'made-up-word' };
    const [call, result, both] = [renderToolRow(tool, args, undefined), renderToolRow(tool, undefined, outcome), renderToolRow(tool, args, outcome)];
    for (const row of [call, result, both]) expect(toolRowAsRead(row, DAY_OLD + 1, NOW)).toBe(row);
    const hiddenArgs = { ...args, 'body.password': HIDDEN_SECRET_VALUE }, hidden = { ok: true, ...KEPT };
    expect(toolCallArgsFromRow(toolRowAsRead(call, DAY_OLD, NOW), tool)).toEqual(hiddenArgs);
    expect(toolResultFromRow(toolRowAsRead(result, DAY_OLD, NOW))).toEqual(hidden);
    expect(toolRowAsRead(both, DAY_OLD, NOW)).toBe(renderToolRow(tool, hiddenArgs, hidden));
  });

  it('⛔ and leaves any other row as it stands, however old', () => {
    for (const row of ['', tool, 'What is the token? It is: made-up', `${tool}: Nothing (yet): wait`, `${tool}(not json): done`, renderToolRow(tool, { id: 7 }, { ok: true, result: { id: 7 } })]) {
      expect(toolRowAsRead(row, 0, NOW)).toBe(row);
    }
    // A text that came back has no names in it, but an address can hold a password.
    expect(toolRowAsRead(`${tool}: postgres://mia:made-up@db.example.org/shop`, 0, NOW)).toBe(`${tool}: postgres://mia:•••@db.example.org/shop`);
  });

  it('is read so by the page, the model and its search, and what the owner and the AI wrote stays', async () => {
    const db = memory(); ensureChatSchema(db);
    const store = createChatStore(db), base = { session_id: 's', target_server: 'self' as const, model_used: { provider: 'p', model_id: 'm' },
      picker_at_send: { display_name: 'Self', signature: { server_kind: 'recued' as const, version: '1', instance_id: 'i' } } };
    store.createSession({ id: 's', now: DAY_OLD });
    const words = 'Your token: {"token":"made-up-key"}', row = renderToolRow(tool, undefined, outcome);
    await store.appendMessage({ ...base, id: 'a', role: 'user', content: words, ts: DAY_OLD });
    await store.appendMessage({ ...base, id: 'b', role: 'tool', content: row, ts: DAY_OLD, turn_id: 't',
      execution_source: { channel: 'chat', actor: 'user_self', chat_session_id: 's', user_id: 'local' } });
    const listed = (word: string): ChatToolCall[] => [{ tool_name: tool, tier: 2, args: { 'body.name': 'Shop', 'body.password': word }, status: 'ok', started_at: 1, completed_at: 2 },
      { tool_name: 'mail.search', tier: 1, args: { query: 'token' }, status: 'ok', started_at: 1, completed_at: 2 }];
    await store.appendMessage({ ...base, id: 'c', role: 'assistant', content: words, ts: DAY_OLD, tool_calls: listed('made-up-word') });
    const calls = async (): Promise<unknown> => (await store.listMessages('s')).at(-1)!.tool_calls;
    vi.useFakeTimers({ now: NOW - 1, toFake: ['Date'] });
    const read = async (): Promise<unknown[]> => [(await store.listMessages('s')).map((one) => one.content), (await store.listMessagePage('s', 9)).messages.map((one) => one.content)];
    const found = async (): Promise<string[]> => (await createRecallSearchBackend(store).search({ query: { text: 'shop key', terms: ['shop', 'key'] }, tool_session_id: 's',
      scope: { governing_contract_id: 'user_self', row_eligibility: CHAT_MESSAGE_RECALL_ELIGIBILITY.OWNER_AUTHENTICATED_CHAT, recall_contract_id: null } })).matches.map((one) => one.content);
    expect(await read()).toEqual(Array(2).fill([words, row, words]));
    expect(await found()).toEqual([expect.stringContaining('made-up-key')]);
    expect(await calls()).toEqual(listed('made-up-word'));
    vi.setSystemTime(NOW);
    const hidden = renderToolRow(tool, undefined, { ok: true, ...KEPT });
    expect(await read()).toEqual(Array(2).fill([words, hidden, words]));
    expect(await found()).toEqual([expect.stringContaining(HIDDEN_SECRET_VALUE)]);
    expect((await found()).join()).not.toContain('made-up-key');
    // An answer lists its calls with what each one took.
    expect(await calls()).toEqual(listed(HIDDEN_SECRET_VALUE));
  });
});

describe('Recued\'s own note for a hidden value', () => {
  const recipe = { recipe_id: 'note', version: 1, ttl: 60, metadata: { name: 'Note', description: 'x', author: 'x', supported_platforms: [] },
    variables: { value: { type: 'string', label: 'Value' } }, prefetch_steps: [], output: { sidebar: [] },
    steps: [{ id: 'echo', transform: 'coalesce', values: ['{{config.value}}'] }] } as unknown as RecipeDefinition;
  const deps = (): ExecuteHandlerDeps => ({ recipeStore: createRecipeStore('/nonexistent'), executorConfig: { manifests: createManifestRegistry('/nonexistent') },
    baseVault: {}, instanceId: 'note' });

  it('⛔ starts no run: it would be saved as the password, and the approval would look right', async () => {
    await expect(handleExecute(deps(), { recipe, config: { value: HIDDEN_SECRET_VALUE }, trigger_source: 'mcp' }))
      .rejects.toMatchObject({ code: 'BAD_INPUT', status: 400, message: HIDDEN_NOTE_REFUSAL });
    expect((await handleExecute(deps(), { recipe, config: { value: 'made-up' }, trigger_source: 'mcp' })).success).toBe(true);
    // One that the owner has just approved goes on: it was asked about with these settings.
    expect((await handleExecute(deps(), { recipe, config: { value: HIDDEN_SECRET_VALUE }, trigger_source: 'mcp' },
      { run_id: 'held', resume_from: { gated_step_id: 'echo', step_state: {} } })).success).toBe(true);
  });
});

describe('the run log\'s entries of before', () => {
  const entry = (id: string, over: Partial<Commit> = {}): Commit => ({
    commit_id: id, kind: 'action', ingredient: 'recued-core/shop', tool: 'recued-core/shop', args: { method: 'POST', 'body.password': 'made-up-word' },
    sent_by: { step_id: 'make', operation: 'secret.create' }, source: { channel: 'user', actor: 'user_self', user_id: 'local', client_token_id: 'page' },
    channel_session_id: 'x', correlation_id: 'x', dispatch_depth: 0, idempotency_key: id, dispatched_at: 1, request_id: 'run-1',
    status: 'succeeded', output: { result: { id, value: 'made-up-key' } }, completed_at: 2, ...over } as Commit);
  const log = async (entries: Commit[]) => {
    const db = memory(), rows = createSQLiteCollection<Commit>(db, 'commits');
    for (const one of entries) await rows.set(one.commit_id, one);
    return { db, rows };
  };
  const to = (db: Database.Database, limit: number): number[] => {
    const pass = createCommitSecretsPass(db), hidden: number[] = [];
    for (let batch = pass.hideBatch(5, limit); ; batch = pass.hideBatch(5, limit)) { hidden.push(batch.hidden); if (!batch.more) return hidden; }
  };

  it('lose theirs once, all of them, a batch at a time, and nothing else of them changes', async () => {
    const plain = entry('c3', { args: { method: 'GET' }, output: { result: { id: 'deal_1' } }, sent_by: { step_id: 'read', operation: 'deal.read' } });
    const { db, rows } = await log([entry('c1'), entry('c2'), plain, entry('c4'), entry('c5')]);
    const text = (): string => (db.prepare("SELECT data FROM commits WHERE key = 'c3'").get() as { data: string }).data, before = text();
    expect(to(db, 2)).toEqual([2, 1, 1]);
    for (const id of ['c1', 'c2', 'c4', 'c5']) {
      expect(await rows.get(id)).toEqual({ ...entry(id), args: { method: 'POST', 'body.password': HIDDEN_SECRET_VALUE }, output: { result: { id, value: HIDDEN_SECRET_VALUE } } });
    }
    expect(text()).toBe(before);
    expect(createDataRepairLedger(db).get(COMMIT_SECRETS_ID)).toMatchObject({ applied_at: 5, summary: { entries: 5, hidden: 4 } });
    // Done: whatever stands there later is the gateway's.
    await rows.set('c6', entry('c6'));
    expect(to(db, 2)).toEqual([0]);
    expect(await rows.get('c6')).toEqual(entry('c6'));
  });

  it('ends a batch at a megabyte, takes one that is larger by itself, and passes over what it cannot read', async () => {
    const large = entry('c1', { output: { note: 'x'.repeat(COMMIT_SECRETS_BATCH_BYTES), token: 'made-up-key' } });
    const { db } = await log([large, entry('c2'), entry('c3')]);
    db.prepare("INSERT INTO commits(key, data) VALUES('c0', 'no json')").run();
    expect(to(db, 50)).toEqual([1, 2]);
  });

  it('⛔ keep what was sent where an undo asks whether they are unchanged', async () => {
    const { db, rows } = await log([entry('c1'), entry('c2')]);
    db.exec("CREATE TABLE ordinary_local_mutation_attempts (attempt_id TEXT, owner TEXT, owner_ref TEXT); INSERT INTO ordinary_local_mutation_attempts VALUES('a', 'ordinary_commit', 'c1'), ('b', 'chat_call', 'c2')");
    expect(to(db, 9)).toEqual([2]);
    expect((await rows.get('c1'))!.args).toEqual(entry('c1').args);
    expect((await rows.get('c1'))!.output).toEqual({ result: { id: 'c1', value: HIDDEN_SECRET_VALUE } });
    expect((await rows.get('c2'))!.args).toEqual({ method: 'POST', 'body.password': HIDDEN_SECRET_VALUE });
  });

  it('a server without a run log has nothing to do, and looks again later', () => {
    const db = memory(), pass = createCommitSecretsPass(db);
    expect(pass.hideBatch(5, 9)).toEqual({ hidden: 0, more: false });
    expect(createDataRepairLedger(db).get(COMMIT_SECRETS_ID)).toBeNull();
  });
});
