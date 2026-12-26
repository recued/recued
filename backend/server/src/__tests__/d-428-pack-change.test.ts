/** D-428 §5.3 — a pack's change, through Chat, the approval and the MCP wire. The model
 *  only knows the correct parent if it reads the app's answer in the next tool result. */
import Database from 'better-sqlite3';
import { createServer } from 'node:http';
import { expect, it, vi } from 'vitest';
import { D165_CONTRACT_SCHEMA, aiAutomationTurnSource, type AIOutput, type ChatPriorToolCall,
  type InternalToolRegistry, type RecuedServerSignature, type ToolEntry } from '@recued/contracts';
import { decomposeComposition } from '@recued/ingredient-authoring';
import { createConnectionApiHandler, createConnectionMcpHandler } from '@recued/ingredients';
import { piiEgress } from '@recued/gateway';
import { createAuditLogStore, createCheckpointStore, createInMemoryCollection } from '@recued/storage';
import { createHeldResultContinuations, heldResultCall, heldResultFallback, createWatchedRunSettlement } from '../chat-held-results.js';
import { unconfirmedActionNotice } from '../chat-failed-run-outcome.js';
import { createChatOrchestrator, type ChatOrchestratorDeps, type ExecuteChatAiCall } from '../chat-orchestrator.js';
import { wrapExecuteAiCallForPii } from '../chat-pii-egress.js';
import { createChatRunSettledSink } from '../chat-run-settled-sink.js';
import { createChatRawOpDispatch } from '../chat-tool-handlers.js';
import { resultForRow, toolCallSettlement } from '../chat-tool-call-context.js';
import { withQueuedChatTurns } from '../chat-turn-queue.js';
import type { ExecuteHandlerDeps } from '../execute-handler.js';
import { createGatedActionStore } from '../gated-action-store.js';
import { createHeldRunWaiters, createRoundAnswers, settledHeldCallResult } from '../held-run-waiters.js';
import { mailChatFollowUpText, mailChatRunOutcome } from '../mail-chat-door/follow-ups.js';
import { createMcpActionStore, projectMcpActionPublicState } from '../mcp-action-store.js';
import { heldCallFromAction } from '../ports/llm-gateway/held-calls.js';
import { createPreflightResumer, type PreflightRunSettled } from '../preflight-resumer.js';
import { holdTier1Call, resumeRawOp, type RawOpDispatchDeps } from '../raw-op-dispatch.js';
import { createSessionGrantResolver } from '../session-grant-resolver.js';
import { createContractDefinitionStore } from '../storage/contract-definition-store.js';
import { createContractStore } from '../storage/contract-store.js';
import { createHeldResultTurnStore } from '../storage/chat-held-result-store.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';
import { createChatTurnQueueStore } from '../storage/chat-turn-queue-store.js';

const app = "Invalid parent '/presentation' for --type slide: a slide can only be added at '/' (nothing was saved)";
const owner = `The app answered: “${app}” Recued cannot tell whether any of it was done, so look there before you try again.`;
const ai = `The app answered with an error: "${app}" Recued cannot tell whether any of it was done: look at the current state before you try again, and correct what the app names. Do not send the same call again unless the app's answer says to.`;
const signature: RecuedServerSignature = { server_kind: 'recued', version: '1', instance_id: 'slide' };
const connection = 'office';
const file = '/fixtures/talk.pptx';
const fields = (...names: string[]) => ({ type: 'object', additionalProperties: false, required: names,
  properties: Object.fromEntries(names.map(name => [name, { type: 'string', maxLength: 200 }])) });
/** A made-up office app: `document.view` reads and never asks, `document.add` writes and asks. */
const officeCatalog = decomposeComposition[1]({
  schema_version: 1, slug: 'officeroutines', catalog_kind: 'official',
  ingredients: [{ slug: 'officeroutines', kind: 'connection', connection: { connection: 'officeroutines' } }],
  operations: [
    { op: 'document.view', ingredient: 'officeroutines', risk: 'read', approval: 'never', description: 'Read a made-up talk.',
      bind: { kind: 'mcp', tool: 'officeroutines_view' }, request_schema: fields('file', 'mode'), cache_ttl_ms: 0 },
    { op: 'document.add', ingredient: 'officeroutines', risk: 'write', approval: 'ask', description: 'Add a slide to a made-up talk.',
      bind: { kind: 'mcp', tool: 'officeroutines_add' }, request_schema: fields('file', 'parent', 'type'), cache_ttl_ms: 0 },
  ],
}).catalog!;
const add = 'recued_op_recued-core.officeroutines.document.add';
const view = 'recued_op_recued-core.officeroutines.document.view';
const actions: ToolEntry[] = [add, view].map(name => ({
  name, tier: 2, description: name, arg_schema: { type: 'object' }, topic_tags: ['office'],
  classification: name === add ? 'write' : 'read', risk_tier: name === add ? 'write' : 'read', concurrency_safe: name === view,
}));
const registry: InternalToolRegistry = {
  list: () => [], listByTier: () => [], getByName: () => null,
  dispatch: async () => ({ ok: false, reason: 'not_implemented' }), subscribeRefresh: () => () => undefined,
};

const key = 'fixture-token/some+more';
const decodeAuth = async () => ({ type: 'bearer' as const, token: key });
const officeServer = async (failure?: unknown) => {
  const sent: string[] = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += String(chunk);
    const { id, method, params } = JSON.parse(body);
    res.writeHead(200, { 'content-type': 'application/json' });
    if (method === 'server/discover') {
      res.end(JSON.stringify({ jsonrpc: '2.0', id, result: { supportedVersions: ['2026-07-28'], capabilities: { tools: {} } } }));
      return;
    }
    const reading = params.name === 'officeroutines_view';
    const parent = params.arguments.parent;
    sent.push(reading ? 'read' : parent);
    const refused = !reading && parent !== '/';
    if (failure && (reading || refused)) {
      res.end(JSON.stringify({ jsonrpc: '2.0', id, ...failure }));
      return;
    }
    const text = reading ? 'No slides.' : refused ? app : 'Slide added.';
    res.end(JSON.stringify({ jsonrpc: '2.0', id, result: { isError: refused, content: [{ type: 'text', text }] } }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('No local port');
  const config = { transport: 'sse', endpoint: `http://127.0.0.1:${address.port}/rpc` };
  const mcp = createConnectionMcpHandler({
    decodeAuth, persistAuth: async () => undefined,
  });
  const buildExecutor: NonNullable<RawOpDispatchDeps['buildExecutor']> = () => async (slug, input) =>
    mcp({ pk: 'mcp:office', kind: 'mcp', name: connection, display_name: 'Office', config_json: JSON.stringify(config),
      auth_ciphertext: 'sealed', enrolled_at: 1, updated_at: 1 }, input as Record<string, unknown>,
    { slug, risk_tier: 'write', input: {}, output: {} });
  return { sent, buildExecutor, close: () => new Promise<void>(resolve => server.close(() => resolve())) };
};

const pack = (buildExecutor: NonNullable<RawOpDispatchDeps['buildExecutor']>, catalog = officeCatalog) => {
  const checkpointStore = createCheckpointStore(createInMemoryCollection());
  const gatedActionStore = createGatedActionStore(createInMemoryCollection());
  const ask = vi.fn(async () => ({ ask_id: crypto.randomUUID() }));
  const deps: RawOpDispatchDeps = {
    executorConfig: { manifests: { get: () => catalog, slugs: () => [catalog.slug] } } as never,
    contractScan: ((scope: string) => scope === 'installed_pack'
      ? [{ segments: [catalog.slug], value: { publisher: 'recued-core', ingredient_ids: [catalog.slug] } }] : []) as never,
    connectionOperationProfiles: { get: () => ({
      catalog_slug: catalog.slug, allowed_operations: ['document.add', 'document.view'],
    }) } as never,
    preflightNotifier: { ask, registerAskHandler: () => undefined } as never,
    approvalResumeAuthority: { resolve: ({ execution_source }) => ({ admitted: true, execution_source }) },
    checkpointStore, gatedActionStore, buildExecutor,
  };
  const dispatch = createChatRawOpDispatch({ getRawOpDispatchDeps: () => deps } as never);
  return { deps, checkpointStore, gatedActionStore, ask, dispatch };
};

interface Packet { user_message: string; prior_tool_calls?: ChatPriorToolCall[] }
const scripted = (packets: Packet[]): ExecuteChatAiCall => async (_manifest, input) => {
  let packet: Packet | undefined;
  try { packet = JSON.parse(String(input['llm.prompt'])) as Packet; } catch { /* not a turn */ }
  const calls: Array<NonNullable<AIOutput['tool_calls']>[number]> = [];
  let response = 'I am waiting for approval.';
  if (typeof packet?.user_message === 'string') {
    packets.push(packet);
    const previous = packet.prior_tool_calls?.at(-1);
    if (packets.length === 1 || previous?.tool_name === view) {
      calls.push({ tool: add, args: { connection, file, type: 'slide', parent: packets.length === 1 ? '/presentation' : '/' } });
    } else if (previous?.status === 'error' && previous.detail?.includes(app)) {
      calls.push({ tool: view, args: { connection, file, mode: 'text' } });
    } else if (JSON.stringify(previous)?.includes('Slide added.')) response = 'The corrected slide was added.';
  }
  return { body: { response: calls.length ? '' : response, events: [], tool_calls: calls } };
};

const conversation = (db: Database.Database, office: ReturnType<typeof pack>,
  { model, approveWhileWaiting }: { model?: ExecuteChatAiCall; approveWhileWaiting?: boolean } = {}) => {
  ensureChatSchema(db);
  const chatStore = createChatStore(db);
  chatStore.createSession({ id: 'slides', now: Date.now() - 1000 });
  const auditLog = createAuditLogStore(createInMemoryCollection(), createInMemoryCollection());
  const packets: Packet[] = [];
  const emit = vi.fn();
  const waiters = createHeldRunWaiters();
  const round = createRoundAnswers(waiters);
  const settleHeldCall: ChatOrchestratorDeps['settleHeldCall'] = async ({ run_id, held, until, signal }) => {
    if (!approveWhileWaiting) return undefined;
    const waiting = waiters.wait(run_id, until, signal);
    await resume();
    const answer = await waiting;
    return answer && settledHeldCallResult(answer, held);
  };
  const raw = createChatOrchestrator({
    chatStore, registry, selfSignature: signature, executeAiCall: model ?? scripted(packets), auditLog,
    rawOpSource: () => actions, rawOpDispatch: office.dispatch, settleHeldCall, broadcast: { emit },
  } as never);
  const chat = withQueuedChatTurns(raw, { db, store: chatStore, pollMs: 2 });
  const queue = chat.turnQueue!;
  const continuations = createHeldResultContinuations({
    queue, runTurn: input => raw.runTurn(input), turns: createHeldResultTurnStore(db),
    gather: { quiet_ms: 0, max_ms: 0 }, note: async () => undefined, later: () => undefined,
  });
  const settle = createChatRunSettledSink(chatStore, signature, { emit: () => undefined },
    { continueWith: round.continueUnless(continuations.continueWith), toolTitle: () => 'Add a slide' });
  const settlements: PreflightRunSettled[] = [];
  const mcpActionStore = createMcpActionStore(createInMemoryCollection());
  const resumer = createPreflightResumer({ auditLog, gatedActionStore: office.gatedActionStore,
    mcpActionStore,
    getExecuteDeps: () => office.deps as unknown as ExecuteHandlerDeps,
    onRunSettled: result => { settlements.push(result); } });
  const quiet = () => vi.waitFor(async () => {
    expect((await queue.snapshot('slides')).turns.filter(t => ['queued', 'running', 'cancelling'].includes(t.status))).toEqual([]);
  }, { timeout: 5000, interval: 5 });
  const resume = async () => {
    const pending = await office.checkpointStore.list();
    expect(pending).toHaveLength(1);
    await mcpActionStore.createHeld({ run_id: pending[0]!.run_id, kind: 'raw_op', principal_id: 'local', tool_name: add });
    await resumer.resumeRun(pending[0]!, {});
    const answer = settlements.at(-1)!;
    await round.settle(answer, () => settle(answer));
  };
  const approve = async () => { await resume(); await quiet(); };
  return { chat, queue, chatStore, quiet, approve, packets, settlements, mcpActionStore, emit, continuations };
};

it('after a yes, Chat reads the reason, checks the state and asks once for the corrected slide', async () => {
  const server = await officeServer();
  const db = new Database(':memory:');
  const office = pack(server.buildExecutor);
  const c = conversation(db, office);
  try {
    await c.chat.runTurn({ session_id: 'slides', picker_state: { current: 'self' }, message: 'Add a slide to talk.pptx.' });
    await c.quiet();
    expect(office.ask).toHaveBeenCalledTimes(1);
    expect(server.sent).toEqual([]);
    const first = c.packets.length;
    await c.approve();
    const reply = c.packets[first];
    const messages = await c.chatStore.listMessages('slides');
    expect(reply?.prior_tool_calls).toContainEqual(expect.objectContaining({ status: 'error', reason: 'execution_error', detail: ai }));
    expect(reply?.prior_tool_calls?.[0]).not.toHaveProperty('app_error');
    expect(reply?.user_message).toContain('Approved, but the app answered with an error: Add a slide.');
    expect(reply?.user_message).not.toContain(app);
    expect(messages.filter(m => m.role === 'tool').map(m => m.content).join(' ')).not.toContain('"app_error"');
    expect(messages.filter(m => m.role === 'assistant').at(-1)?.content).toContain(owner);
    expect(await office.gatedActionStore.list()).toContainEqual(expect.objectContaining({ status: 'in_doubt', status_message: owner }));
    const settled = c.settlements[0]!;
    expect(settled).toMatchObject({ state: 'interrupted', result: { success: false, kind: 'in_doubt', code: 'app_error_in_doubt' } });
    const receipt = (await c.mcpActionStore.getByRun(settled.run_id))!;
    expect(projectMcpActionPublicState(receipt)).toMatchObject({
      status: 'in_doubt', terminal: true, status_message: ai, result: { status: 'in_doubt', code: 'app_error_in_doubt', message: ai },
    });
    expect(heldCallFromAction(receipt)).toMatchObject({ status: 'error', detail: ai });
    expect(settledHeldCallResult(settled, { ok: true, result: {}, run_id: settled.run_id })).toEqual({
      ok: false, reason: 'execution_error', detail: ai, app_error: owner, run_id: settled.run_id,
    });
    expect(server.sent).toEqual(['/presentation', 'read']);
    expect(office.ask).toHaveBeenCalledTimes(2);
    await c.approve();
    expect(server.sent).toEqual(['/presentation', 'read', '/']);
    expect(office.ask).toHaveBeenCalledTimes(2);
    expect((await c.chatStore.listMessages('slides')).at(-1)?.content).toContain('The corrected slide was added.');
  } finally {
    c.queue.close();
    db.close();
    await server.close();
  }
});

const ctx = {
  channel: 'internal_function_call',
  execution_source: { channel: 'chat', actor: 'user_self', chat_session_id: 'slides', user_id: 'owner' },
} as const;
const args = { connection, file, type: 'slide', parent: '/presentation' };

const askAndApprove = async (office: ReturnType<typeof pack>) => {
  await office.dispatch(add, args, ctx);
  const pending = await office.checkpointStore.list();
  expect(pending).toHaveLength(1);
  return resumeRawOp(office.deps, pending[0]!, {});
};

const noReason = {
  kind: 'in_doubt', code: 'app_error_in_doubt',
  message: 'The app answered with an error and gave no reason. Recued cannot tell whether any of it was done: look at the current state before you try again.',
  app_error: 'The app answered with an error and gave no reason. Recued cannot tell whether any of it was done, so look there before you try again.',
};

const correctInOneTurn = async () => {
  const server = await officeServer();
  const db = new Database(':memory:');
  const office = pack(server.buildExecutor);
  const c = conversation(db, office, { approveWhileWaiting: true });
  try {
    await c.chat.runTurn({ session_id: 'slides', picker_state: { current: 'self' }, message: 'Add a slide to talk.pptx.' });
    await c.quiet();
    expect(office.ask).toHaveBeenCalledTimes(2);
    expect(server.sent).toEqual(['/presentation', 'read', '/']);
    const messages = await c.chatStore.listMessages('slides');
    const answers = messages.filter(m => m.role === 'assistant');
    expect(answers).toHaveLength(1);
    expect(answers[0]!.content).toContain('The corrected slide was added.');
    const tools = messages.filter(m => m.role === 'tool' && m.turn_id === answers[0]!.turn_id).map(m => m.content);
    return { answer: answers[0]!.content, tools, receipts: await office.gatedActionStore.list() };
  } finally {
    c.queue.close();
    db.close();
    await server.close();
  }
};

const checkBoth = 'Another went through, so check that nothing is missing or there twice.';
it('two quick approvals: the answer accounts for both tries, the first receipt for just one', async () => {
  const { answer, receipts } = await correctInOneTurn();
  expect(receipts).toContainEqual(expect.objectContaining({ status: 'in_doubt', status_message: owner }));
  expect(answer).toBe(`One try of an action ended with an error. The app answered: “${app}” ${checkBoth}\n\nThe corrected slide was added.`);
});

it('two quick approvals: the tool row keeps the AI detail without the owner copy', async () => {
  const { tools } = await correctInOneTurn();
  const failed = tools.find(row => row.startsWith(add + '(') && row.includes('"ok":false'));
  expect(failed).toContain(JSON.stringify(ai));
  expect(tools.join('\n')).not.toContain('"app_error"');
});

it('a named action that also ran keeps the app’s words or says it gave no reason', () => {
  const action = { title: 'Add a slide', ran_too: true };
  expect(unconfirmedActionNotice([{ ...action, app_error: owner }])).toBe(
    `One try of “Add a slide” ended with an error. The app answered: “${app}” ${checkBoth}`);
  expect(unconfirmedActionNotice([{ ...action, app_error: noReason.app_error }])).toBe(
    `One try of “Add a slide” ended with an error, and the app gave no reason. ${checkBoth}`);
});

it('Allow in this chat: a further write gets the same error without another ask, a read keeps its diagnostic', async () => {
  const server = await officeServer({ error: { code: -32001, message: app } });
  const db = new Database(':memory:');
  const office = pack(server.buildExecutor);
  try {
    const store = createContractStore(db);
    store.seedSchema(D165_CONTRACT_SCHEMA);
    office.deps.sessionGrantResolver = createSessionGrantResolver({ definitionStore: createContractDefinitionStore(store) });
    await office.dispatch(add, { ...args, parent: '/' }, ctx);
    const [pending] = await office.checkpointStore.list();
    const resumer = createPreflightResumer({
      auditLog: createAuditLogStore(createInMemoryCollection(), createInMemoryCollection()),
      gatedActionStore: office.gatedActionStore, getExecuteDeps: () => office.deps as unknown as ExecuteHandlerDeps,
    });
    await resumer.resumeRun(pending!, { kind_grant_answer: true, kind_grant_decision_version: 1 });
    const directError = await office.dispatch(add, args, ctx);
    expect(toolCallSettlement('row', directError).state).toBe('interrupted');
    expect(resultForRow(directError)).toEqual({ ok: false, reason: 'execution_error', detail: ai });
    expect(directError).toMatchObject({
      ok: false, reason: 'execution_error', detail: ai, app_error: owner,
    });
    const read = await office.dispatch(view, { connection, file, mode: 'text' }, ctx);
    expect(read).toMatchObject({ ok: false, detail: expect.stringContaining('D-165 gateway: mcp operation') });
    expect(read).toMatchObject({ detail: expect.stringContaining('code -32001') });
    expect(read).not.toHaveProperty('app_error');
    expect(server.sent).toEqual(['/', '/presentation', 'read']);
    expect(office.ask).toHaveBeenCalledTimes(1);
    const packets: Packet[] = [];
    const direct = conversation(db, office, { model: async (_manifest, input) => {
      const packet = JSON.parse(String(input['llm.prompt'])) as Packet;
      if (packet.user_message) packets.push(packet);
      return { body: { response: 'I stopped here.', events: [],
        tool_calls: packets.length === 1 ? [{ tool: add, args }] : [] } };
    } });
    try {
      await direct.chat.runTurn({ session_id: 'slides', picker_state: { current: 'self' }, message: 'Try a slide.' });
      await direct.quiet();
      expect(packets[1]?.prior_tool_calls).toMatchObject([{ status: 'error', detail: ai }]);
      expect(JSON.stringify(packets[1])).not.toContain('app_error');
      expect(direct.emit).toHaveBeenCalledWith(expect.objectContaining({
        kind: 'chat.tool_call_completed', tool_name: add, status: 'error', detail: owner,
      }));
      const answer = (await direct.chatStore.listMessages('slides')).at(-1);
      expect(answer?.tool_calls).toMatchObject([{ tool_name: add, status: 'error', detail: owner }]);
      expect(answer?.content).toBe(owner + '\n\nI stopped here.');
      expect(office.ask).toHaveBeenCalledTimes(1);
    } finally { direct.queue.close(); }
  } finally {
    db.close();
    await server.close();
  }
});

it.each([
  { error: { code: -32002 } },
  { result: { isError: true, content: [{ type: 'text', text: ' \n\t\u200b ' }] } },
])('a code alone or empty content is no reason ($error.code)', async failure => {
  const server = await officeServer(failure);
  try {
    expect(await askAndApprove(pack(server.buildExecutor))).toEqual(noReason);
  } finally { await server.close(); }
});

it('keeps both the text blocks and the final message of a tool error', async () => {
  const server = await officeServer({ result: { isError: true, content: [
    { type: 'text', text: 'Bad parent.' }, { type: 'text', text: 'Choose /.' },
  ], message: 'Nothing was saved.' } });
  try {
    const words = 'Bad parent. Choose /. Nothing was saved.';
    expect(await askAndApprove(pack(server.buildExecutor))).toMatchObject({
      message: ai.replace(app, words), app_error: owner.replace(app, words),
    });
  } finally { await server.close(); }
});

it('keeps exactly 600 characters for the AI even when they take more UTF-16 units', async () => {
  const text = '🥝'.repeat(600);
  const server = await officeServer({ error: { code: -32001, message: text } });
  try {
    expect(await askAndApprove(pack(server.buildExecutor))).toMatchObject({ message: ai.replace(app, text) });
  } finally { await server.close(); }
});

it('removes keys before cutting a long quoted MCP answer, keeping one line and whole characters', async () => {
  const prefix = 'Use "root" \\ here.';
  const text = ' Use\u0000"root"\r\n\\ here. ' + key + ' ' + '🥝'.repeat(5200);
  const server = await officeServer({ result: { isError: true, content: [
    { type: 'image', data: 'not the message' }, { type: 'text', text },
  ] } });
  try {
    const answer = await askAndApprove(pack(server.buildExecutor));
    const cut = (length: number) => [...(prefix + ' *** ' + '🥝'.repeat(600))].slice(0, length - 1).join('') + '…';
    expect(answer).toMatchObject({
      message: ai.replace(JSON.stringify(app), JSON.stringify(cut(600))), app_error: owner.replace(app, cut(200)),
    });
    expect(JSON.stringify(answer)).not.toContain(key);
  } finally { await server.close(); }
});

const graphql = (body: unknown, status = 200, query = 'mutation Add { addSlide { id } }') => {
  const base_url = 'http://127.0.0.1:1';
  const api = createConnectionApiHandler({
    decodeAuth, persistAuth: async () => undefined,
    fetchImpl: async () => Response.json(body, { status }),
  });
  return pack(() => async (slug, input) => api({
    pk: 'api:office', kind: 'api', name: connection, display_name: 'Office',
    config_json: JSON.stringify({ base_url }), auth_ciphertext: 'sealed', enrolled_at: 1, updated_at: 1,
  }, input as Record<string, unknown>, { slug, risk_tier: 'write', input: {}, output: {} }), {
    ...officeCatalog, surfaces: { api: { transport: 'graphql', default_base_url: base_url, auth: { kind: 'none' },
      executes: {
        'document.add': { kind: 'graphql', operation_type: 'mutation', endpoint_path: '/graphql', query },
        'document.view': { kind: 'graphql', operation_type: 'query', endpoint_path: '/graphql', query: 'query View { slides { id } }' },
      } } },
  });
};

it('a GraphQL mutation with no data passes only the messages, with credentials removed even across the cut', async () => {
  const detail = 'Choose a parent.\n' + 'p'.repeat(173) + ' ' + encodeURIComponent(key);
  const result = await askAndApprove(graphql({ data: null, errors: [
    { message: detail }, { extensions: { code: 'IGNORED' } }, { message: 'Check the deck.' },
  ] }));
  const clean = 'Choose a parent. ' + 'p'.repeat(173) + ' ***; Check the deck.';
  expect(result).toEqual({
    kind: 'in_doubt', code: 'app_error_in_doubt', message: ai.replace(app, clean), app_error: owner.replace(app, clean.slice(0, 199) + '…'),
  });
  expect(await askAndApprove(graphql({ errors: [{ message: ' ' }, { code: 404 }] }))).toEqual(noReason);
  const read = await graphql({ errors: [{ message: 'Check the deck.' }, { code: 404 }] })
    .dispatch(view, { connection, file, mode: 'text' }, ctx);
  expect(read).toMatchObject({ ok: false, detail: expect.stringContaining('Check the deck.; (no message)') });
  expect(await askAndApprove(graphql({ data: { id: 'slide' }, errors: [{ message: 'A field is missing.' }] })))
    .toMatchObject({ kind: 'completed' });
});

it('GraphQL errors with no field value leave a change in doubt, while a read keeps its data', async () => {
  const errors = [{ path: ['addSlide'], message: app }];
  for (const data of [{ addSlide: null }, { addSlide: null, rename: null }, {}]) {
    const office = graphql({ data, errors });
    expect(await askAndApprove(office)).toEqual({ kind: 'in_doubt', code: 'app_error_in_doubt', message: ai, app_error: owner });
    expect(await office.dispatch(view, { connection, file, mode: 'text' }, ctx)).toMatchObject({ ok: true });
  }
  for (const saved of [false, 0, '', []]) {
    expect(await askAndApprove(graphql({ data: { addSlide: null, saved }, errors }))).toMatchObject({ kind: 'completed' });
  }
  expect(await askAndApprove(graphql({ data: { addSlide: null }, errors: [] }))).toMatchObject({ kind: 'completed' });
});

it.each<[string, unknown, string, string?]>([
  ['Shopify', { addSlide: { slide: { id: '1' }, userErrors: [{ field: ['parent', key], message: `is not ${key}` }] } }, 'parent.***: is not ***'],
  ['Wave', { addSlide: { didSucceed: false, inputErrors: [{ path: ['input', key], message: 'This field is required.' }] } }, '***: This field is required.'],
  ['Linear', { addSlide: { success: false } }, ''],
  ['Buffer', { addSlide: { message: 'Text is required' } }, 'Text is required', 'mutation Add { addSlide { ... on Slide { id } ... on MutationError { message } } }'],
])('a no inside a normal answer, as %s gives it, is not a change that was made', async (_app, data, words, query) => {
  const office = graphql({ data }, 200, query);
  expect(await askAndApprove(office)).toEqual(words === '' ? noReason
    : { kind: 'in_doubt', code: 'app_error_in_doubt', message: ai.replace(app, words), app_error: owner.replace(app, words) });
  expect(await office.dispatch(view, { connection, file, mode: 'text' }, ctx)).toMatchObject({ ok: true });
});

it('only usable GraphQL messages count toward the three for a change', async () => {
  const errors = [{ message: ' \t' }, { message: '\u200b' }, {}, { message: 'Bad parent' }, { message: 'Choose /' },
    { message: 'Nothing saved' }, { message: 'Fourth' }];
  const words = 'Bad parent; Choose /; Nothing saved';
  expect(await askAndApprove(graphql({ data: null, errors }))).toMatchObject({
    message: ai.replace(app, words), app_error: owner.replace(app, words),
  });
});

it('an HTTP refusal, a server failure and a lost answer stay distinct from a tool error', async () => {
  expect(await askAndApprove(graphql({ message: app }, 409))).toMatchObject({
    kind: 'failed', code: 'refused_by_app', message: expect.stringContaining(app),
  });
  const lost = { kind: 'in_doubt', code: 'raw_op_dispatch_in_doubt' };
  expect(await askAndApprove(graphql({ errors: [{ message: app }] }, 500))).toMatchObject(lost);
  expect(await askAndApprove(pack(() => async () => { throw Error('D-165 gateway: ' + app); }))).toMatchObject(lost);
});

const answered = { success: false, kind: 'in_doubt', code: 'app_error_in_doubt', message: ai, app_error: owner };

it.each(['Chat', 'messenger'])('an AI outage in %s tells the owner about the approved change once', async channel => {
  const db = new Database(':memory:');
  const office = pack(() => async () => { throw Error('no dispatch'); });
  const c = conversation(db, office, { model: async () => { throw Error('No model is reachable.'); } });
  try {
    const telegram = { channel: 'messenger', actor: 'user_self', vendor: 'telegram', from: '42' } as const;
    expect(await c.continuations.continueWith({
      session_id: 'slides', run_id: 'slide', tool_name: add, tier: 2, title: 'Add a slide',
      outcome: 'failed', result: answered, called_at: 1, settled_at: 2, ...(channel === 'messenger' ? { source: telegram } : {}),
    })).toBe(true);
    await c.quiet();
    const reply = (await c.chatStore.listMessages('slides')).filter(m => m.role === 'assistant').map(m => m.content).join('\n');
    expect(reply).toContain('The AI provider failed before answering.');
    expect(reply).toContain('Approved, but the app answered with an error: Add a slide.');
    expect(reply.split(owner)).toHaveLength(2);
  } finally {
    c.queue.close();
    db.close();
  }
});

it('an approved tool that failed before calling the app keeps its own failure', async () => {
  const office = pack(() => async () => { throw Error('no dispatch'); });
  const detail = 'Choose a room first.';
  office.deps.tier1Registry = () => ({ ...registry, dispatch: async () => ({ ok: false, reason: 'execution_error', detail }) });
  await holdTier1Call(office.deps, { tool: 'case.book', args: {}, executionSource: ctx.execution_source });
  const [checkpoint] = await office.checkpointStore.list();
  expect(await resumeRawOp(office.deps, checkpoint!, {})).toEqual({ kind: 'failed', code: 'execution_error', message: detail });
});

it('a pack result inside an automation tool stays in doubt when the time comes and nobody stops it', async () => {
  const source = aiAutomationTurnSource({ dish_id: 'dsh_desk', recipe_id: 'front-desk', case_id: 'case_1',
    incident_rank: 'normal', settings: { switched_over: true, grid: { preset: 'hands_off' }, model_source_id: 'slot_2' } });
  const office = pack(() => async () => { throw Error('no second dispatch'); });
  const dispatch = vi.fn(async () => ({ ok: false, reason: 'execution_error', detail: ai, app_error: owner } as const));
  office.deps.tier1Registry = () => ({ ...registry, dispatch });
  const settled: PreflightRunSettled[] = [];
  const resumer = createPreflightResumer({
    auditLog: createAuditLogStore(createInMemoryCollection(), createInMemoryCollection()),
    gatedActionStore: office.gatedActionStore, getExecuteDeps: () => office.deps as unknown as ExecuteHandlerDeps,
    onRunSettled: result => { settled.push(result); },
  });
  await holdTier1Call(office.deps, { tool: 'case.book', args: {}, executionSource: source,
    waitsForItsTime: true, deferAsk: () => true });
  const [checkpoint] = await office.checkpointStore.list();
  expect(await resumer.goUnstopped(checkpoint!)).toBe('in_doubt');
  expect(await office.gatedActionStore.list()).toMatchObject([{ status: 'in_doubt', status_message: owner }]);
  expect(settled).toMatchObject([{ state: 'interrupted', result: { ...answered, unstopped: true } }]);
  expect(await resumer.goUnstopped(checkpoint!)).toBe('skipped');
  expect(dispatch).toHaveBeenCalledTimes(1);
});

it('the messenger, email, colleague and automation keep the answer and whose approval it was', async () => {
  const watch = { run_id: 'r', session_id: 's', turn_id: 't', tool_name: add, called_at: 1 };
  const result = { ...answered, colleague: { name: 'Design', answer: 'yes' } };
  const settled = { execution_source: { channel: 'messenger', actor: 'user_self', vendor: 'telegram', from: '42' },
    run_id: 'r', tool_name: add, state: 'interrupted' as const, result, ts: 2 };
  const record = 'The colleague asked approved it ("Design"), but the app answered with an error: Add a slide.';
  const reply = vi.fn(async () => undefined);
  const carry = vi.fn(async () => false).mockRejectedValueOnce(Error('queue closed'));
  const tell = createWatchedRunSettlement({
    watches: { get: () => watch, done: () => undefined }, continueWith: carry, toolTitle: () => 'Add a slide', reply,
  });
  expect(await tell(settled)).toBe(true);
  expect(reply).toHaveBeenCalledWith(watch, record + '\n' + owner, settled.execution_source);
  expect(carry).toHaveBeenCalledWith(expect.objectContaining({ result, outcome: 'failed', colleague: result.colleague }));
  expect(carry).not.toHaveBeenCalledWith(expect.objectContaining({ unstopped: true }));
  const mail = mailChatRunOutcome(settled);
  expect(mail.outcome).toBe('interrupted');
  expect(mailChatFollowUpText(mail.outcome, undefined, mail.detail)).toBe(owner);
  expect(mailChatFollowUpText(mail.outcome, 'Add a slide', mail.detail)).toBe('“Add a slide” — ' + owner);
  expect(heldResultFallback({ ...watch, tier: 2, title: 'Add a slide', outcome: 'refused', result: null, settled_at: 2 }))
    .toBe('The action that waited for your approval, "Add a slide", was declined, so it was not done.');
  const source = aiAutomationTurnSource({ dish_id: 'dsh_desk', recipe_id: 'front-desk', case_id: 'case_1',
    incident_rank: 'normal', settings: { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_2' } });
  const auto = { ...watch, source, tier: 2, title: 'Add a slide', outcome: 'failed', settled_at: 2, result: answered, unstopped: true } as const;
  expect(heldResultCall(auto)).toMatchObject({ status: 'error', detail: ai });
  expect(heldResultFallback(auto)).toBe('Nobody stopped it, but the app answered with an error when its time came: Add a slide.\n' + owner);
  expect(heldResultFallback({ ...auto, result: { success: false, kind: 'in_doubt', code: 'raw_op_dispatch_in_doubt' } }))
    .toBe('Nobody stopped it, but it did not go through when its time came: Add a slide.');
  expect(await tell({ ...settled, result: { ...answered, unstopped: true } })).toBe(true);
  expect(carry).toHaveBeenLastCalledWith(expect.objectContaining({ unstopped: true }));
});

it('the answer keeps a separate warning for a different action that got no response', () => {
  const warning = unconfirmedActionNotice([{ title: 'Add a slide', app_error: owner }, { title: 'Send a note' }]);
  expect(warning).toBe('“Add a slide” — ' + owner
    + '\n“Send a note” ended with an error, so it may not have gone through. Check before you ask for it again.');
});

it('two changes before restart: one error, one success, both on the next turn and only the first has a notice', async () => {
  const initial = new Database(':memory:');
  let saved: Buffer;
  try {
    ensureChatSchema(initial);
    const store = createChatStore(initial);
    store.createSession({ id: 'slides', now: Date.now() - 1000 });
    // Stop after admission, before the worker takes either command.
    const queue = createChatTurnQueueStore(initial);
    const waiting = createHeldResultContinuations({
      queue: { submit: queue.admit, register: () => undefined, routing: () => undefined },
      turns: createHeldResultTurnStore(initial), runTurn: async () => { throw Error('worker not started'); },
    });
    const settle = createChatRunSettledSink(store, signature, { emit: () => undefined },
      { ...waiting, toolTitle: name => name === add ? 'Add a slide' : 'Change title' });
    await settle({ execution_source: ctx.execution_source, run_id: 'a', tool_name: add, ts: Date.now(), state: 'interrupted',
      result: { ...answered, unstopped: true } });
    await settle({ execution_source: ctx.execution_source, run_id: 'b', tool_name: 'change', ts: Date.now(),
      result: { success: true, kind: 'completed', result: { title: 'Talk' } } });
    saved = initial.serialize();
  } finally { initial.close(); }

  const db = new Database(saved);
  const chatStore = createChatStore(db);
  const packets: Packet[] = [];
  const executeAiCall: ExecuteChatAiCall = async (_m, input) => {
    const packet = JSON.parse(String(input['llm.prompt'])) as Packet;
    if (packet.user_message) packets.push(packet);
    return { body: { response: 'I checked the changes.', events: [], tool_calls: [] } };
  };
  const raw = createChatOrchestrator({ chatStore, registry, selfSignature: signature, executeAiCall } as never);
  const queue = withQueuedChatTurns(raw, { db, store: chatStore, pollMs: 5 }).turnQueue!;
  try {
    createHeldResultContinuations({ queue, turns: createHeldResultTurnStore(db),
      gather: { quiet_ms: 0, max_ms: 0 }, runTurn: input => raw.runTurn(input) });
    await vi.waitFor(async () => {
      expect((await queue.snapshot('slides')).turns.map(t => t.status)).toEqual(['completed', 'completed']);
    }, { timeout: 5000, interval: 10 });
    expect(packets).toHaveLength(1);
    expect(packets[0]!.prior_tool_calls).toMatchObject([
      { tool_name: add, status: 'error', detail: ai }, { tool_name: 'change', status: 'ok', result: { title: 'Talk' } },
    ]);
    expect(packets[0]!.user_message).toContain('Nobody stopped it, but the app answered with an error when its time came: Add a slide.\nApproved: Change title.');
    expect(packets[0]!.user_message).not.toContain(app);
    const assistant = (await chatStore.listMessages('slides')).filter(m => m.role === 'assistant').at(-1);
    expect(assistant?.content).toBe(owner + '\n\nI checked the changes.');
  } finally {
    queue.close();
    db.close();
  }
});

it('the usual name-hiding pass sees the app words only in the call detail', async () => {
  const name = 'Mira Park';
  const ledger = piiEgress.createSessionLedgerStore().getOrCreate('slides');
  const seeded = piiEgress.aliasPacketForEgress({ ledger, packet: { name }, resolver: () => [{ path: 'name', kind: 'name' }] });
  const alias = (seeded.aliased as { name: string }).name;
  const call = heldResultCall({
    session_id: 'slides', run_id: 'r', tool_name: add, tier: 2, called_at: 1, settled_at: 2, outcome: 'failed',
    result: { ...answered, message: ai.replace(app, 'Check with ' + name), app_error: owner.replace(app, 'Check with ' + name) },
  });
  let wire = '';
  const send = wrapExecuteAiCallForPii(async (_manifest, input) => {
    wire = String(input['llm.prompt']);
    return { body: { response: 'ok', events: [], tool_calls: [] } };
  }, {
    active: true, ledger, resolver: piiEgress.noopFieldPrivacyResolver,
    summary: { value: { mode: 'alias', scope_kind: 'session', counts: {} } }, restoreAuthority: {}, restoredAssistantText: {},
  });
  await send(officeCatalog, { 'llm.prompt': JSON.stringify({ user_message: 'Carry on.', prior_tool_calls: [call] }) });
  expect(wire).not.toContain(name);
  expect(JSON.parse(wire).prior_tool_calls[0].detail).toBe(ai.replace(app, 'Check with ' + alias));
});
