import { expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { MCP_RESERVED_RPC_PREFIXES, type RecipeModelComparisonReview, type RecipeRegressionRead, type RecipeRegressionRun } from '@recued/contracts';
import { createQuotaTracker, type LLMConfig, type LLMMessage } from '@recued/llm';
import { buildKnownValueIndex } from '@recued/transforms';
import type { ExecuteHandlerDeps } from '../execute-handler.js';
import { startServer } from '../server.js';
import { regressionFixture,regressionRequest,regressionRecipe } from './recipe-regression-fixture.js';
interface Reply { request_id: string; result?: unknown; error?: { code: string; message: string } }
const rpc = (ws: WebSocket,method: string,args: unknown): Promise<Reply> => new Promise((resolve,reject) => {
  const request_id = crypto.randomUUID(), timer = setTimeout(() => { ws.off('message',receive); reject(new Error('Recipe suite RPC timed out: ' + method)); },8000);
  const receive = (data: WebSocket.RawData): void => { const reply = JSON.parse(data.toString()) as Reply;
    if (reply.request_id === request_id) { clearTimeout(timer); ws.off('message',receive); resolve(reply); } };
  ws.on('message',receive); ws.send(JSON.stringify({ type: 'rpc',request_id,method,args }));
});
it('runs saved suites through actual paired RPC with no provider or recipe-execution dependencies',async () => {
  const f = regressionFixture(), server = await startServer(0,{ clientTokens: f.clients,recipeRegressionDeps: { store: f.store,clientTokens: f.clients } });
  const sockets: WebSocket[] = [];
  const connect = async (kind: 'webclient' | 'cli',instance?: string) => {
    const token = await f.clients.issue({ client_kind: kind,...(instance ? { metadata: { instance_id: instance } } : {}) });
    const ws = await new Promise<WebSocket>((resolve,reject) => { const socket = new WebSocket(`ws://127.0.0.1:${server.port}/ws?token=${encodeURIComponent(token.token_id + '.' + token.bearer)}`);
      sockets.push(socket); socket.once('open',() => resolve(socket)); socket.once('error',reject); });
    return { ws,token };
  };
  try {
    const owner = await connect('webclient','owner'), other = await connect('webclient','other'), cli = await connect('cli'), unpaired = await connect('webclient');
    const request = regressionRequest();
    for (const client of [cli,unpaired]) for (const method of ['get','save','delete','run','cancel']) {
      expect(await rpc(client.ws,'recipe.regression.' + method,{})).toMatchObject({ error: { code: 'unauthorized' } });
    }
    expect(await rpc(owner.ws,'recipe.regression.save',{ ...request,source: { owner: true } })).toMatchObject({ error: { code: 'bad_request' } });
    const first = await rpc(owner.ws,'recipe.regression.save',request); expect(first.error).toBeUndefined();
    const saved = first.result as RecipeRegressionRead;
    expect(saved).toMatchObject({ head_revision: 1,version: { revision: 1 } });
    expect((await rpc(owner.ws,'recipe.regression.save',request)).result).toEqual(saved);
    const changed = regressionRecipe(); changed.steps[0] = { id: 'count',transform: 'count',input: [1] };
    const run: RecipeRegressionRun = { recipe_id: request.recipe_id,revision: 1,run_id: crypto.randomUUID(),candidate: changed };
    expect(await rpc(owner.ws,'recipe.regression.run',run)).toMatchObject({ result: { passed: 0,failed: 1,changed: 1,revision: 1,suite_digest: saved.version!.digest,
      candidate_hash: expect.stringMatching(/^sha256:/),baseline_hash: expect.stringMatching(/^sha256:/) } });
    expect(await rpc(owner.ws,'recipe.regression.run',{ ...run,candidate: { ...changed,recipe_id: 'another' } })).toMatchObject({ error: { code: 'bad_request' } });
    const long = regressionRecipe(); long.steps = Array.from({ length: 300 },(_,index) => ({ id: 'step' + index,transform: 'count',input: [] }));
    const pending = rpc(owner.ws,'recipe.regression.run',{ ...run,candidate: long });
    expect(await rpc(owner.ws,'recipe.regression.run',run)).toMatchObject({ error: { code: 'conflict' } });
    expect(await rpc(other.ws,'recipe.regression.cancel',{ run_id: run.run_id })).toMatchObject({ result: { cancelled: false } });
    expect(await rpc(owner.ws,'recipe.regression.cancel',{ run_id: 'wrong' })).toMatchObject({ result: { cancelled: false } });
    expect(await rpc(owner.ws,'recipe.regression.cancel',{ run_id: run.run_id })).toMatchObject({ result: { cancelled: true } });
    expect(await pending).toMatchObject({ error: { code: 'cancelled' } });
    expect(await rpc(owner.ws,'recipe.regression.run',run)).toMatchObject({ result: { failed: 1 } });
    const open = f.codec.open.bind(f.codec);
    vi.spyOn(f.codec,'open').mockImplementationOnce(async value => { const material = await open(value); f.clients.revoke(owner.token.token_id,'Revoked during test loading'); return material; });
    expect(await rpc(owner.ws,'recipe.regression.get',{ recipe_id: request.recipe_id })).toMatchObject({ error: { code: 'unauthorized' } });
    expect(await rpc(other.ws,'recipe.regression.get',{ recipe_id: request.recipe_id })).toMatchObject({ result: { head_revision: 1 } });
    expect(await rpc(other.ws,'recipe.regression.delete',{ recipe_id: request.recipe_id,expected_revision: 1,request_id: crypto.randomUUID() }))
      .toMatchObject({ result: { version: null,versions: [] } });
    expect(MCP_RESERVED_RPC_PREFIXES).toContain('recipe.');
    expect(f.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('core_records','commits','preapproval_executions','recipes')").all()).toEqual([]);
  } finally { for (const socket of sockets) socket.terminate(); await server.close(); f.close(); }
},20000);

it('compares only the reviewed extraction on two pinned sources and meters each response', async () => {
  const f = regressionFixture();
  const slot = { provider: 'openai' as const, api_key: 'fixture-slot-key', model: 'usual-model', supports_json: true };
  let config: LLMConfig = {
    slot_1: slot,
    slot_2: { ...slot, model: 'unselected-model' },
    free_pool: [{ type: 'api', id: 'candidate', provider: 'openai', api_key: 'fixture-pool-key', model: 'candidate-model',
      speed: 'quality', supports_json: true, enabled: true }],
  };
  let paused = false, pauseOnCall = false, overBudget = false;
  const sent: Array<{ model: string; messages: LLMMessage[]; }> = [];
  const credits: number[] = [];
  const quota = createQuotaTracker();
  const server = await startServer(0, {
    executeDeps: { ownerTimeZone: () => 'Europe/Berlin' } as unknown as ExecuteHandlerDeps,
    clientTokens: f.clients, recipeRegressionDeps: {
      store: f.store, clientTokens: f.clients,
      modelComparison: {
        config: () => config, recipeTitle: () => 'Extract order details', quota,
        tabProbe: async () => new Set(), isPaused: () => paused, isOverBudget: () => overBudget,
        reportUsage: usage => { credits.push(usage.total_tokens); },
        piiKnownValues: () => ({ nameOrgIndex: { index: buildKnownValueIndex([{ value: 'Tilda Brandt', kind: 'name' }]) }, resolveIdentifiers: () => [], isDegraded: () => false }),
        adapters: () => ({
          provider: 'openai',
          async complete(source, messages) {
            sent.push({ model: source.model, messages: structuredClone(messages) });
            if (pauseOnCall) paused = true;
            const [name, receiver] = [/From (\S+):/, /orders for (\S+) today/].map(place => messages.map(({ content }) => place.exec(String(content))?.[1]).find(Boolean));
            if (name) return { text: JSON.stringify({ customer: name, receiver }), usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } };
            return { text: source.model === 'usual-model'
              ? '{"order_number":"PO-12","requested_date":"Tuesday"}'
              : '{"order_number":"PO-12","delivery":"Wednesday"}',
            usage: { input_tokens: 25, output_tokens: 9, total_tokens: 34, answered_model: source.model } };
          },
        }),
      },
    },
  });
  const sockets: WebSocket[] = [];
  const connect = async (id: string) => {
    const token = await f.clients.issue({ client_kind: 'webclient', metadata: { instance_id: id } });
    return new Promise<WebSocket>((resolve, reject) => {
      const client = new WebSocket(`ws://127.0.0.1:${server.port}/ws?token=${encodeURIComponent(token.token_id + '.' + token.bearer)}`);
      sockets.push(client); client.once('open', () => resolve(client)); client.once('error', reject);
    });
  };
  try {
    const owner = await connect('owner'), other = await connect('other');
    const request = regressionRequest();
    request.suite.baseline.steps = [
      { id: 'mail', ingredient: 'mail-search', input: { query: 'fixture' } },
      { id: 'extract', op: 'core.ai.extract', args: {
        'llm.data': '{{step.mail.body}}', 'llm.fields': ['order_number', 'requested_date'], 'llm.context': 'Use the requested delivery date.',
      } },
      { id: 'save', ingredient: 'mail-send', input: { subject: 'Do not execute' } },
    ];
    request.suite.cases = [{ id: 'example', name: 'Order request', sample: {
      mocks: { mail: { result: { body: 'Please deliver PO-12 on Tuesday.' } } },
    }, assertions: [
      { kind: 'run_status', expected: 'passed' },
      { kind: 'value', phase: 'sequential', step_id: 'extract', field: 'output', path: ['order_number'], expected: 'PO-12' },
      { kind: 'value', phase: 'sequential', step_id: 'extract', field: 'output', path: ['requested_date'], expected: 'Tuesday' },
    ] }];
    const saved = await rpc(owner, 'recipe.regression.save', request);
    expect(saved.error).toBeUndefined();
    const catalog = await rpc(owner, 'recipe.modelComparison.catalog', undefined);
    expect(catalog).toMatchObject({ result: { recipes: [{ recipe_id: request.recipe_id, title: 'Extract order details' }],
      models: [{ id: 'slot_1' }, { id: 'slot_2' }, { id: 'pool:candidate' }] } });
    expect(JSON.stringify(catalog)).not.toContain('fixture-slot-key');

    const wanted = { recipe_id: request.recipe_id, revision: 1, case_id: 'example', step_id: 'extract', models: ['slot_1', 'pool:candidate'] };
    const preview = async () => {
      const reply = await rpc(owner, 'recipe.modelComparison.preview', wanted);
      expect(reply.error).toBeUndefined();
      return reply.result as RecipeModelComparisonReview;
    };
    const stale = await preview();
    expect(sent).toHaveLength(0);
    expect(stale.sample).toContain('Please deliver PO-12 on Tuesday.');
    expect(await rpc(other, 'recipe.modelComparison.run', { review_id: stale.review_id }))
      .toMatchObject({ error: { code: 'resource_changed' } });
    config = { ...config, slot_1: { ...slot, model: 'changed-after-review' } };
    expect(await rpc(owner, 'recipe.modelComparison.run', { review_id: stale.review_id }))
      .toMatchObject({ error: { code: 'resource_changed' } });
    expect(sent).toHaveLength(0);
    config = { ...config, slot_1: slot };
    const review = await preview();
    const result = await rpc(owner, 'recipe.modelComparison.run', { review_id: review.review_id });
    expect(result).toMatchObject({ result: { sides: [
      { source: { model: 'usual-model' }, checks: [true, true], validation_errors: [], usage: { total_tokens: 34 } },
      { source: { model: 'candidate-model' }, checks: [true, false],
        validation_errors: ['Missing field requested_date', 'Unexpected field delivery'], usage: { total_tokens: 34 } },
    ] } });
    const messages = [{ role: 'system', content: review.instructions }, { role: 'user', content: review.sample }];
    expect(sent).toEqual([{ model: 'usual-model', messages }, { model: 'candidate-model', messages }]);
    expect(credits).toEqual([34, 34]);
    expect(quota.tokensToday('slot_1')).toBe(34);
    expect(quota.tokensToday('candidate')).toBe(34);
    expect(await rpc(owner, 'recipe.modelComparison.run', { review_id: review.review_id }))
      .toMatchObject({ error: { code: 'resource_changed' } });

    // A name read from a mail reaches both models as a stand-in, in the step's own words too, as does a contact's, and the
    // answer is checked with the names put back.
    const named = regressionRequest(1);
    named.suite.baseline.steps = [{ id: 'mail', op: 'core.mail.get', args: { id: 'm1' } }, { id: 'extract', op: 'core.ai.extract', args: {
      'llm.data': 'From {{step.mail.record.hot_fields.sender_name}}: {{step.mail.record.hot_fields.subject}}\nReceived at: {{step.mail.record.hot_fields.received_at}}', 'llm.fields': ['customer', 'receiver'],
      'llm.context': 'Greta Lindqvist orders for Tilda Brandt today.' } }];
    named.suite.cases = [{ id: 'example', name: 'Order request', sample: { mocks: { mail: { result: { record: { hot_fields: {
      sender_name: 'Greta Lindqvist', subject: 'Greta Lindqvist would like 12 chairs', received_at: 1798725900000 } } } } } }, assertions: [
      { kind: 'run_status', expected: 'passed' },
      { kind: 'value', phase: 'sequential', step_id: 'extract', field: 'output', path: ['customer'], expected: 'Greta Lindqvist' },
      { kind: 'value', phase: 'sequential', step_id: 'extract', field: 'output', path: ['receiver'], expected: 'Tilda Brandt' }] }];
    expect((await rpc(owner, 'recipe.regression.save', named)).error).toBeUndefined();
    const hidden = (await rpc(owner, 'recipe.modelComparison.preview', { ...wanted, revision: 2 })).result as RecipeModelComparisonReview;
    expect(hidden.sample).toMatch(/From \S+: \S+ would like 12 chairs/);
    // Its times by the owner's clock, as in a run; the sample may be of another day, so nobody says what day it is.
    expect(hidden.sample).toContain('Received at: 2026-12-31T15:05:00+01:00');
    expect(hidden.instructions + hidden.sample).not.toContain('Today is');
    const [, standIn] = /From (\S+):/.exec(hidden.sample)!;
    expect(hidden.instructions + hidden.sample).toContain(`${standIn} orders for pii.`);
    expect(hidden.instructions + hidden.sample).not.toMatch(/Greta|Lindqvist|Tilda|Brandt/);
    expect(await rpc(owner, 'recipe.modelComparison.run', { review_id: hidden.review_id }))
      .toMatchObject({ result: { sides: [{ checks: [true, true], validation_errors: [] }, { checks: [true, true], validation_errors: [] }] } });
    expect(JSON.stringify(sent.splice(2))).not.toMatch(/Greta|Lindqvist|Tilda|Brandt/);
    expect((await rpc(owner, 'recipe.regression.save', { ...request, request_id: crypto.randomUUID(), expected_revision: 2 })).error).toBeUndefined();
    wanted.revision = 3;

    const budget = await preview();
    overBudget = true;
    expect(await rpc(owner, 'recipe.modelComparison.run', { review_id: budget.review_id })).toMatchObject({
      result: { sides: [{ error: expect.stringContaining('daily AI budget') }, { error: expect.stringContaining('daily AI budget') }] },
    });
    expect(sent).toHaveLength(2);
    overBudget = false;

    const stop = await preview();
    pauseOnCall = true;
    expect(await rpc(owner, 'recipe.modelComparison.run', { review_id: stop.review_id }))
      .toMatchObject({ error: { code: 'server_paused' } });
    expect(sent.map(request => request.model)).toEqual(['usual-model', 'candidate-model', 'usual-model']);
  } finally {
    for (const socket of sockets) socket.terminate();
    await server.close();
    f.close();
  }
}, 20000);
