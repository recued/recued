/** One yes for several calls names their passwords and keys and shows none, as a yes for one call does: in the approval's
 *  text, in the message that goes to Telegram, Slack or email, and on the card. The owner, 2026-12-26: "go ahead". Until then
 *  the text and the message of several showed every one. Through a whole composed server, for one call and in each of the three
 *  ways that several come to share one approval. Every secret here is made up.
 *
 *  Since the same day (the owner, asked of the names beside a value and of actions that make a secret: "go ahead") also a value
 *  whose field has an ordinary name. */
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { COVERED, HIDDEN_SECRET_VALUE, hidesAValue, opGrantEntry, primitiveGrantEntry, RUN_QUESTION_ASK_KIND } from '@recued/contracts';
import { createAskCardDetailResolver } from '../ask-card-held-op-details.js';
import { beginRoundGather, deferToRound, gatherCallKey, raiseRoundGather, takeRoundGather, type DeferredHold } from '../chat-gather.js';
import { handleInboundTokenIssue } from '../chat-handler.js';
import { buildResolverDeps } from '../composition/bin/wire-reception-inbox-deps.js';
import { handleConnectionEnroll } from '../connection-handler.js';
import { handleExecute } from '../execute-handler.js';
import { handleAskHiddenValues, handlePendingAsks } from '../history-handler.js';
import { resolveArgEditSchema } from '../preflight-arg-schema-resolver.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { closeComposedServers, composedServer, type OpenAsk, type PackByValue } from './helpers/composed-server.js';
import { CHAT, recipeOf } from './run-question-mail-fixture.js';

/** A made-up till. Its first two actions name the fields to review. For the last, the entire text chooses the target,
 *  so an app's two calls still need separate approvals. */
const slug = 'plum-till', base = 'https://plum-till.example.invalid', till = `recued-core.${slug}`;
const post = (path_template: string) => ({ kind: 'rest', method: 'POST', path_template });
const text = (key: string) => ({ key, type: 'string', required: true });
const write = { ingredient: slug, risk: 'write', approval: 'ask', idempotency: 'non_idempotent' };
const pack: PackByValue = {
  recipes: [],
  manifest: {
    manifest_version: 2, slug, publisher: 'recued-core', name: 'Plum Till', description: 'Set up the shop till.', version: 1,
    recipes: [], requires: ['install_bulk_pack'], pack_kind: 'app_pack', service_kind: 'entity_platform',
    contents: [{ type: 'composition', composition: {
      schema_version: 1, slug, ingredients: [{ slug, kind: 'http', http: { base, connection: slug } }],
      operations: [
        { ...write, op: 'setting.add', description: 'Add a till setting.', bind: post('/settings'),
          args: [text('body.key'), text('body.value')],
          editable_args: [{ key: 'body.key', label: 'Key', ui: 'text' }, { key: 'body.value', label: 'Value', ui: 'textarea' }] },
        { ...write, op: 'credential.add', description: 'Add a sign-in for the ledger.', bind: post('/sign-ins'),
          args: [text('body.name'), text('body.type'), { key: 'body.data', type: 'object', required: true }],
          editable_args: [{ key: 'body.name', label: 'Name', ui: 'text' }, { key: 'body.type', label: 'Type', ui: 'text' }, { key: 'body.data', label: 'Data', ui: 'json' }] },
        { ...write, op: 'secret.add', description: 'Store a till secret.', risk: 'admin', approval: 'always', bind: post('/secrets'),
          args: [{ ...text('body_raw'), affects_target: true }],
          request_schema: { type: 'object', properties: { body_raw: { type: 'string', maxLength: 65_536 } }, required: ['body_raw'], additionalProperties: false } },
      ],
    } }],
  },
};

/** Longer than the preview of a call that the gateway keeps (4 KiB): such a call is listed by how each field begins. */
const LETTER = 'Leave it with the porter. '.repeat(200);
/** What each of the calls writes: `said` must be read before the yes, and a text that begins "sesame-" must not. */
interface Kind { readonly op: string; readonly args: (run: number) => object; readonly call: (n: number) => { config: Record<string, unknown>; said: string[] } }
/** In Recued's own store. */
const stored = (value: (n: number) => unknown, more: (n: number) => string[] = () => []): Kind => ({
  op: 'core.storage.shared.write', args: (run) => ({ key: `data.shared.t${run}.{{config.name}}`, value: '{{config.value}}' }),
  call: (n) => ({ config: { name: `n${n}`, value: value(n) }, said: [`Mia ${n}`, `Rome ${n}`, ...more(n)] }),
});
/** With a name in the text that says nothing: only the action does. */
const makes = (letter: string): Kind => ({
  op: `${till}.secret.add`, args: () => ({ body_raw: '{{config.value}}' }),
  call: (n) => ({ config: { value: `{"name":"ledger-${n}","value":"sesame-1-${n}","description":"For till ${n}. ${letter}"}` }, said: [`ledger-${n}`, `For till ${n}`] }),
});
const KINDS: Record<string, Kind> = {
  'a group': stored((n) => ({ customer: `Mia ${n}`, password: `sesame-1-${n}`, keys: [{ city: `Rome ${n}`, api_key: `sesame-2-${n}` }] })),
  'a long group': stored((n) => ({ customer: `Mia ${n}`, private_key: `sesame-1-${n}`, letter: `Rome ${n}. ${LETTER}` })),
  'a text of JSON': stored((n) => `{"who":"Mia ${n}","otp":"sesame-1-${n}","city":"Rome ${n}"}`),
  'a name beside it': stored((n) => ({ customer: `Mia ${n}`, fields: [{ name: 'Door password', value: `sesame-1-${n}` }, { name: 'City', value: `Rome ${n}` }] })),
  // The next two in fields that their pack marks for review itself, without knowing what a call puts there.
  'a variable beside its name': {
    op: `${till}.setting.add`, args: () => ({ 'body.key': '{{config.name}}', 'body.value': '{{config.value}}' }),
    call: (n) => ({ config: { name: `SHOP_${n}_API_KEY`, value: `sesame-1-${n}` }, said: [`SHOP_${n}_API_KEY`] }),
  },
  'a sign-in elsewhere': {
    op: `${till}.credential.add`, args: () => ({ 'body.name': '{{config.name}}', 'body.type': 'ledger', 'body.data': '{{config.value}}' }),
    call: (n) => ({ config: { name: `Ledger ${n}`, value: { host: `db-${n}.example.invalid`, password: `sesame-1-${n}` } }, said: [`Ledger ${n}`, `db-${n}.example.invalid`] }),
  },
  // Of an address only the password is covered, and a setting is read that only sounds like a secret (both the same day, "go ahead").
  'a password in an address': {
    op: `${till}.setting.add`, args: () => ({ 'body.key': 'DATABASE_URL', 'body.value': '{{config.value}}' }),
    call: (n) => ({ config: { name: 'x', value: `postgres://rome-${n}:sesame-1-${n}@db.example.invalid/shop` }, said: ['DATABASE_URL', `postgres://rome-${n}:${COVERED}@db.example.invalid/shop`] }),
  },
  'a password in an address in a long letter': stored((n) => ({ customer: `Mia ${n}`, letter: `Rome ${n}: Server=db;User ID=mia;Password=sesame-1-${n};Database=shop. ${LETTER}` }), (n) => [`Rome ${n}: Server=db;User ID=mia;Password=${COVERED};Database=shop`]),
  'a setting that sounds like a secret': stored((n) => ({ customer: `Mia ${n}`, city: `Rome ${n}`, password: `sesame-1-${n}`, secret_scanning: 'not_set', token_prefix: `maple-${n}` }), (n) => ['not_set', `maple-${n}`]),
  'an action that makes a secret': makes(''),
  'an action that makes a secret, at length': makes(LETTER),
};

let server: Awaited<ReturnType<typeof composedServer>>;
let runs = 0;
/** What the till got. */
const sent: string[] = [];
beforeAll(async () => {
  server = await composedServer([pack]);
  await server.storage.bootSigningIdentity();
  const auth = { type: 'bearer', token: 'sesame-till' } as const;
  await handleConnectionEnroll({ store: server.app.connectionStoreRef! }, {
    name: slug, display_name: 'Plum Till', kind: 'api', config: { vendor: slug, base_url: base }, auth,
  });
  await server.install(slug);
  server.execution.reconcileConnectionProfile?.(slug);
  Object.assign(server.execution.executorConfig, { connectionApi: { decodeAuth: async () => auth, persistAuth: async () => {},
    fetchImpl: async (_url: unknown, init: RequestInit) => { sent.push(String(init.body)); return new Response('{"id":"7"}', { headers: { 'content-type': 'application/json' } }); } } });
}, 90_000);
afterAll(closeComposedServers);

/** All that an open approval shows of what it covers; and what its card shows once the owner asks for the hidden values, and after that. */
const shown = async (ask: OpenAsk) => {
  const { execution, storage } = server, installed = buildResolverDeps(storage.localManifestStore), manifestOf = (slug: string) => execution.executorConfig.manifests.get(slug);
  const resolveAskDetails = createAskCardDetailResolver({ getCheckpoint: (id: string) => execution.executeDeps.checkpointStore!.get(id),
    getAnchor: async (id: string) => await storage.auditLog!.get(id) ?? undefined, getBatch: execution.getBatch, timeZone: 'UTC',
    resolveArgEditSchema: (id: string, args: Record<string, unknown>) => resolveArgEditSchema(id, args, installed), lookupRequestSchema: (id: string) => installed.lookupOperation(id)?.request_schema,
    rawOpOperationId: (slug: string, op: string) => manifestOf(slug)?.operations?.[op]?.operation_id ?? op } as never);
  const deps = { listOpenAsks: async () => server.asks(), resolveAskDetails } as never;
  const card = async () => (await handlePendingAsks(deps)).asks.find((one) => one.ask_id === ask.ask_id)!.details!;
  const covered = await card(), { details: asked } = await handleAskHiddenValues(deps, ask);
  // Every row in its place, by its name: what was covered, and nothing else, reads differently.
  expect(asked!.map(({ value: _value, ...row }) => row)).toEqual(covered.map(({ value: _value, ...row }) => row));
  expect(asked!.filter((row, index) => row.value !== covered[index]!.value)).toHaveLength(covered.filter((row) => hidesAValue(row.value)).length);
  expect(asked!.filter((row) => hidesAValue(row.value))).toEqual([]);
  expect(await card()).toEqual(covered);
  return { 'the text': ask.message.text, 'the message': ask.message.plain!.text, 'the card': JSON.stringify(covered), asked: JSON.stringify(asked) };
};

const WAYS = {
  'one call': (recipe: any, [config]: object[]) => run(recipe, config!),
  'a loop': async (recipe: any, configs: object[]) => {
    const steps = [{ id: 'list', transform: 'default', value: configs }, { ...recipe.steps[0], foreach: '{{step.list}}' }];
    await run({ ...recipe, variables: {}, steps: JSON.parse(JSON.stringify(steps).replaceAll('{{config.', '{{item.')) }, {});
  },
  'an AI app\'s calls': async (recipe: any, configs: object[]) => {
    const { contract_id } = server.execution.contractDefinitionStore!.mint({ minted_by: 'owner', display_name: 'An app', scope: {}, key_authority: 'contract' });
    // A pack's action is an app's through a recipe that it was given, and Recued's own through any.
    const [{ op }] = recipe.steps, given = !op.startsWith('core.');
    if (given) server.storage.recipeStore.register(recipe);
    const tool = given ? server.app.internalRegistryRef!.listByTier(2, { hidden: () => true } as never).find(({ name }) => name.endsWith(`/${recipe.recipe_id}`))!.name : 'recipe.run';
    for (const entry of given ? [`recipe.${tool}`] : [primitiveGrantEntry(tool), opGrantEntry(op)]) server.execution.grantEntryStore!.set(contract_id, entry, true, Date.now());
    const key = await handleInboundTokenIssue(server.app.chatDeps!, { label: 'An app', contract_id, grants: {}, concurrency_tier: 5, chat_mode: null });
    for (const config of configs) await server.ingress.mcpHttpDeps!.dispatch({ jsonrpc: '2.0', id: runs += 1, method: 'tools/call',
      params: { name: tool, arguments: structuredClone(given ? config : { recipe, config }) } }, key.bearer_plaintext);
  },
  'a round of Chat': async (recipe: any, configs: object[]) => {
    const state = new Map() as never, calls = configs.map((config) => ({ tool: 'recipe.run', args: { recipe, config } }));
    beginRoundGather(state, 0, calls as never);
    for (const { tool, args } of calls) await run(recipe, args.config, { defer_ask: (hold: DeferredHold) =>
      deferToRound(state, { ...hold, tool_name: tool, call_key: gatherCallKey(tool, args as never) } as never) });
    await raiseRoundGather(takeRoundGather(state) as never);
  },
};
const run = (recipe: any, config: object, internal: object = {}) => handleExecute(server.execution.executeDeps, {
  recipe: structuredClone(recipe), config, execution_source: { ...CHAT, chat_session_id: `chat-${runs}`, turn_id: `turn-${runs}` }, trigger_source: 'chat' } as never, internal as never);

it.each(Object.keys(WAYS).flatMap((how) => Object.keys(KINDS).map((what) => [how, what] as const)))('%s, each with %s', async (how, what) => {
  const earlier = new Set(server.asks().map(({ ask_id }) => ask_id)), asks = () => server.asks().filter(({ ask_id }) => !earlier.has(ask_id));
  const id = runs += 1, { op, args, call } = KINDS[what]!, calls = (how === 'one call' ? [1] : [1, 2]).map(call), configs = calls.map(({ config }) => config);
  await WAYS[how as keyof typeof WAYS]({ ...recipeOf([{ id: 'write', op, args: args(id) }], { value: { type: 'json', label: 'Value' }, name: { type: 'text', label: 'Name', optional: true } }),
    recipe_id: `keeps-values-${id}`, output: { render: [] }, chat_exposed: true, metadata: { name: 'Set up', description: 'Sets it up.', author: 'test', supported_platforms: [] } }, configs);
  const secrets = [...new Set(JSON.stringify(configs).match(/sesame-\d-\d/gu))];
  // The question before a run, one for each run of an app's: the same holds for the calls that it lists.
  const questions = asks().filter(({ handler_kind }) => handler_kind === RUN_QUESTION_ASK_KIND), listed = await Promise.all(questions.map(shown));
  if (listed.length > 0) for (const secret of secrets) expect(listed.map(({ asked }) => asked).join('\n')).toContain(secret);
  expect(JSON.stringify(listed.map(({ asked: _asked, ...where }) => where))).not.toContain('sesame-');
  for (const question of questions) await server.answer(question, 'run_each_step');

  // An app's two bodies that say what they change ask one by one. All others share one approval.
  const open = asks(), all = await Promise.all(open.map(shown));
  expect(open).toHaveLength(how === 'an AI app\'s calls' && what.startsWith('an action that makes a secret') ? 2 : 1);
  for (const where of ['the text', 'the message', 'the card'] as const) {
    const text = all.map((one) => one[where]).join('\n');
    expect(text, where).not.toContain('sesame-');
    expect(text, where).toContain(what.includes('address') ? COVERED : HIDDEN_SECRET_VALUE);
    for (const said of calls.flatMap((one) => one.said)) expect(text, where).toContain(said);
  }
  for (const secret of secrets) expect(all.map(({ asked }) => asked).join('\n')).toContain(secret);
  // The yes writes what was asked for, the secrets in it.
  sent.length = 0;
  for (const ask of open) await server.answer(ask, 'approve');
  expect(asks()).toEqual([]);
  if (op === 'core.storage.shared.write') for (const { name, value } of configs) expect((await server.app.sharedStoreRef!.read(`t${id}.${name}`))?.value).toEqual(value);
  else expect(sent.map((body) => /sesame-1-\d/u.exec(body)?.[0])).toEqual(calls.map((_one, index) => `sesame-1-${index + 1}`));
});

it('what an AI does in Recued itself: the hold writes its rows down with their covers on, and the owner still sees what they hide', async () => {
  const { app, collection, execution, ingress, storage } = server, earlier = new Set(server.asks().map(({ ask_id }) => ask_id));
  app.workEntityCrudDepsRef.current = { store: storage.workEntityStoreRef!, dispatchers: collection.workEntityDispatchers!, resolver: createWorkEntityResolver(storage.workEntityStoreRef!, {}) };
  const { contract_id } = execution.contractDefinitionStore!.mint({ minted_by: 'owner', display_name: 'An app', scope: {}, key_authority: 'contract' });
  for (const entry of [primitiveGrantEntry('work.create'), opGrantEntry('core.work-entity.note.create')]) execution.grantEntryStore!.set(contract_id, entry, true, Date.now());
  const key = await handleInboundTokenIssue(app.chatDeps!, { label: 'An app', contract_id, grants: {}, concurrency_tier: 5, chat_mode: null });
  await ingress.mcpHttpDeps!.dispatch({ jsonrpc: '2.0', id: runs += 1, method: 'tools/call',
    params: { name: 'work.create', arguments: { kind: 'note', title: 'Shop', body: 'At postgres://rome:sesame-1@db.example.invalid/shop' } } }, key.bearer_plaintext);
  const { asked, ...covered } = await shown(await vi.waitFor(() => {
    const asks = server.asks().filter(({ ask_id }) => !earlier.has(ask_id));
    expect(asks).toHaveLength(1);
    return asks[0]!;
  }, 5_000));
  for (const said of Object.values(covered)) { expect(said).not.toContain('sesame-'); expect(said).toContain(`postgres://rome:${COVERED}@db.example.invalid/shop`); }
  expect(asked).toContain('postgres://rome:sesame-1@db.example.invalid/shop');
});
