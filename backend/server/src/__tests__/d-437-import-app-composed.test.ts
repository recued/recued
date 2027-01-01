/** D-437 §4.8 — an app starts an import, follows it and stops it, over the server's own MCP door, with a key made as the app
 *  makes one. The owner looks at what came and says yes on their page. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { opGrantEntry, type ImportAct, type ImportView } from '@recued/contracts';

import { handleInboundTokenIssue, handleInboundTokenRevoke } from '../chat-handler.js';
import { handleConnectionEnroll } from '../connection-handler.js';
import type { Imports } from '../imports/import-service.js';
import type { ImportSource } from '../imports/import-part.js';
import { composeImports } from '../serve/compose-imports.js';
import { bikeShop, CUSTOMERS, DESK, frontDesk, shopAnswers } from './helpers/bike-shop-vendor.js';
import { closeComposedServers, composedServer } from './helpers/composed-server.js';

const SAVES = 'recued-core.front-desk.customer.batch';
let server: Awaited<ReturnType<typeof composedServer>>;
let shop: ReturnType<typeof shopAnswers>;
let imports: Imports, tool: string, town = 0;

/** An app with a key of its own, and what its contract has switched on. `older`: a key of the older kind, with its own list of
 *  tools, which is the only one that can have a whole pack for recipes nobody named. */
const app = async (label: string, entries: readonly string[] = [`recipe.${tool}`], older?: readonly string[]) => {
  const { contract_id } = server.execution.contractDefinitionStore!.mint({ minted_by: 'owner', display_name: label, scope: {}, ...(older === undefined ? { key_authority: 'contract' as const } : {}) });
  const set = (entry: string, on: boolean) => { server.execution.grantEntryStore!.set(contract_id, entry, on, Date.now()); };
  for (const entry of entries) set(entry, true);
  const { record, bearer_plaintext } = older === undefined
    ? await handleInboundTokenIssue(server.app.chatDeps!, { label, contract_id, grants: {}, concurrency_tier: 5, chat_mode: null })
    : server.app.chatInboundTokenStoreRef!.issueToken({ now: Date.now(), value: { label, contract_id, grants: Object.fromEntries(older.map((name) => [name, true])), concurrency_tier: 5, chat_mode: null } as never });
  let calls = 0;
  /** What the app reads: the answer's JSON, or the sentence it was refused with. */
  const call = async (name: string, args: Record<string, unknown>): Promise<any> => {
    const { result } = await server.ingress.mcpHttpDeps!.dispatch({ jsonrpc: '2.0', id: ++calls, method: 'tools/call', params: { name, arguments: args } }, bearer_plaintext) as { result: { content: Array<{ text: string }> } };
    const { text } = result.content[0]!;
    return text.startsWith('{') ? JSON.parse(text) : text;
  };
  return { contract_id, token_id: record.token_id, set, call,
    start: (config: Record<string, unknown> = {}) => call(tool, { only: `Town ${town}`, ...config }),
    status: (action_ref: string) => call('recued_actionStatus', { action_ref }),
    stop: (what: { run_id: string } | { recipe_id: string }) => call('recued_stopRecipe', what) };
};
const OWNER: ImportSource = { execution_source: { channel: 'user', actor: 'user_self', user_id: 'local', client_token_id: 'page' }, tool_names: [] };
const look = (import_id: string): ImportView => imports.list({}, OWNER).find((one) => one.import_id === import_id)!;
const act = (request: ImportAct): ImportView => imports.act(request, OWNER);
const customers = (): number => server.storage.recordsStore!.getNamespace(DESK)!.quota.row_count;
const says = (server_row: string): string[] => (server.storage.db.prepare('SELECT data FROM audit_activities').all() as Array<{ data: string }>)
  .map(({ data }) => JSON.parse(data) as { action: string; detail: string }).filter(({ action }) => action === 'notification_fired')
  .map(({ detail }) => (JSON.parse(detail) as { title: string; text: string })).map(({ title, text }) => `${title} — ${text}`).filter((one) => one.includes(server_row));

beforeAll(async () => {
  shop = shopAnswers(250);
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const answer = shop.respond(input instanceof Request ? input.url : String(input), init);
    if (answer === undefined) throw new Error(`not scripted: ${String(input)}`);
    return answer;
  });
  server = await composedServer([bikeShop, frontDesk]);
  await handleConnectionEnroll({ store: server.app.connectionStoreRef!, now: Date.now, getEncryptionKey: server.app.keys!.keyProvider('connection') } as never,
    { name: 'shop', kind: 'api', display_name: 'Shop', config: { vendor: 'bike_shop', base_url: 'https://api.bike-shop.example' }, auth: { type: 'bearer', token: 'key-of-the-shop' } });
  await server.install('bike-shop', { chosen_connection: 'shop' });
  await server.install('front-desk');
  imports = composeImports({ storage: server.storage, execution: server.execution, canRun: () => true, changed: () => {},
    appLabel: (token_id) => server.app.chatInboundTokenStoreRef?.getTokenById(token_id)?.label })!;
  tool = server.app.internalRegistryRef!.listByTier(2, { hidden: () => true }).find(({ name }) => name.endsWith(`/${CUSTOMERS}`))!.name;
}, 60_000);
// Another town is another import.
beforeEach(() => { town += 1; shop.asked.length = 0; });
afterEach(() => { for (const { import_id, ended_at } of imports.list({}, OWNER)) if (ended_at === undefined) act({ import_id, do: 'cancel' }); });
afterAll(async () => { await imports?.stop(); await closeComposedServers(); vi.unstubAllGlobals(); });

describe('an import an app starts', () => {
  it('comes back at once, is followed to its end, and saves only after the owner\'s yes', async () => {
    const counter = await app('Front counter');
    const begun = await counter.start();
    expect(begun).toEqual({ status: 'import', recipe_id: CUSTOMERS, import_id: expect.any(String), phase: 'reading', action_ref: begun.import_id, action_query_tool: 'recued_actionStatus',
      message: 'The import has begun: 100 records read so far. It goes on by itself. Nothing is saved until the owner has looked at it and said yes. They get a message when it is ready. '
        + 'Ask recued_actionStatus with this action_ref how far it is. That can take from minutes to days, so tell the user and end your turn instead of asking again and again.' });
    const ref = begun.action_ref as string;
    expect(await counter.status(ref)).toMatchObject({ action_ref: ref, run_id: ref, status: 'running', terminal: false, import: { phase: 'reading', read: 100 } });
    // Asked for again it is the same one, and the vendor is not asked twice.
    expect((await counter.start()).action_ref).toBe(ref);
    expect(shop.asked).toHaveLength(1);
    await imports.tick();

    const waits = await counter.status(ref);
    expect(waits).toEqual({ action_ref: ref, run_id: ref, recipe_id: CUSTOMERS, status: 'awaiting_approval', terminal: false,
      status_message: 'The import has read 250 records: 250 new. Nothing is saved until the owner says yes on the recipe\'s page.',
      import: { phase: 'review', read: 250, review: { review_id: expect.any(String), new: 250, changed: 0, same: 0, refused: 0, can_take: true },
        done: 0, to_save: 250, saved: 0, updated: 0, same: 0, left: 0, refused: 0, problems: [] },
      created_at: expect.any(Number), updated_at: expect.any(Number) });
    expect(customers()).toBe(0);
    // The owner sees whose it is, there and in the message.
    expect(look(ref)).toMatchObject({ app: 'Front counter', into: 'Front desk' });
    expect(says('Front counter')).toEqual(['Import from Shop: ready to save — 250 records read. Look at them and say yes: nothing is saved before. Started by Front counter.']);

    act({ import_id: ref, do: 'save', review_id: look(ref).review!.review_id, on_changed: 'keep' });
    await imports.tick();
    expect(await counter.status(ref)).toMatchObject({ status: 'completed', terminal: true, status_message: 'The import is over. 250 saved.', import: { phase: 'finished', saved: 250 } });
    expect(customers()).toBe(250);
    // They are the app's records in the pack, as if it had saved them one by one.
    expect(server.storage.db.prepare('SELECT DISTINCT created_by FROM core_records').pluck().all()).toEqual([counter.contract_id]);
  }, 60_000);

  it('begins with the tools for any recipe too, where what it saves with is the app\'s by itself', async () => {
    const any = await app('Any recipe', ['primitive.recipe.run', opGrantEntry('recued-core/bike-shop.customer.list')], ['recipe.run', 'recued_runRecipe', 'recued_ingredient_bike-shop']);
    const run = (name: string) => any.call(name, { recipe_id: name === 'recipe.run' ? tool : CUSTOMERS, config: { only: `Town ${town}` } });
    // One recipe given by name covers what it does. Any recipe covers nothing, so saving is still the contract's to allow.
    any.set(opGrantEntry(SAVES), false);
    expect([await run('recipe.run'), await run('recued_runRecipe')]).toEqual([expect.stringContaining(`'${SAVES}' is not available for this contract.`), expect.objectContaining({ code: 'import_cannot_save' })]);
    expect(shop.asked).toEqual([]);
    any.set(opGrantEntry(SAVES), true);
    const one = await run('recued_runRecipe');
    expect(one).toMatchObject({ status: 'import', action_query_tool: 'recued_actionStatus' });
    expect(await run('recipe.run')).toMatchObject({ status: 'import', action_ref: one.action_ref });
    await imports.tick();
    expect(await any.status(one.action_ref)).toMatchObject({ import: { read: 250 } });
  }, 60_000);

  it('is seen and stopped by that app alone, and by the owner', async () => {
    const counter = await app('Counter'), office = await app('Office');
    const { action_ref } = await counter.start();
    const none = 'Async action not found for this MCP token.';
    expect([await office.status(action_ref), await office.status('nothing')]).toEqual([none, none]);
    expect([await office.stop({ run_id: action_ref }), await office.stop({ recipe_id: CUSTOMERS })]).toEqual([{ status: 'not_found' }, { status: 'not_found' }]);
    expect(look(action_ref).phase).toBe('reading');
    expect(await counter.stop({ recipe_id: CUSTOMERS })).toMatchObject({ status: 'stopped', run_id: action_ref, message: 'The import is over. Nothing was saved.' });
    expect(await counter.status(action_ref)).toMatchObject({ status: 'cancelled', terminal: true });
    expect(await counter.stop({ run_id: action_ref })).toEqual({ status: 'already_terminal', run_id: action_ref });
    await imports.tick();
    expect(shop.asked).toHaveLength(1);
  }, 60_000);

  it('goes to its end when its two calls cross', async () => {
    const counter = await app('Counter');
    const [one, two] = await Promise.all([counter.start(), counter.start()]);
    expect([one.status, two.action_ref]).toEqual(['import', one.action_ref]);
    await imports.tick();
    expect(await counter.status(one.action_ref)).toMatchObject({ import: { read: 250 } });
  }, 60_000);
});

describe('⛔ an app that may no longer', () => {
  const stopped = async (counter: Awaited<ReturnType<typeof app>>, change: () => unknown) => {
    const { action_ref } = await counter.start();
    await change();
    await imports.tick();
    expect(shop.asked).toHaveLength(1);
    return { action_ref, halted: look(action_ref).halted };
  };

  it('reads no further once its key is taken back', async () => {
    const counter = await app('Counter');
    expect((await stopped(counter, () => handleInboundTokenRevoke(server.app.chatDeps!, { token_id: counter.token_id }))).halted)
      .toEqual({ by: 'problem', reason: 'The access of the app that began it has ended.' });
  }, 60_000);

  it('nor once its contract is over', async () => {
    const counter = await app('Counter');
    expect((await stopped(counter, () => server.execution.contractDefinitionStore!.revoke(counter.contract_id, 'over'))).halted)
      .toEqual({ by: 'problem', reason: 'The access of the app that began it has ended.' });
  }, 60_000);

  it('nor once the recipe is switched off for it, and goes on from there when it is on again and runs it again', async () => {
    const counter = await app('Counter');
    const { action_ref, halted } = await stopped(counter, () => counter.set(`recipe.${tool}`, false));
    expect(halted).toEqual({ by: 'problem', reason: 'The app that began it may no longer run this recipe.' });
    expect(await counter.status(action_ref)).toMatchObject({ status: 'paused', terminal: false, status_message: 'The import stopped after reading 100 records: The app that began it may no longer run this recipe. '
      + 'Once that is put right, running the recipe again with the same settings goes on from there. The owner can also resume it on its page.' });
    counter.set(`recipe.${tool}`, true);
    expect((await counter.start()).action_ref).toBe(action_ref);
    await imports.tick();
    expect(shop.asked.map(({ from }) => from)).toEqual([0, 100, 200]);
  }, 60_000);

  it('saves nothing after the owner\'s yes either', async () => {
    const before = customers(), counter = await app('Counter');
    shop = shopAnswers(300);
    const { action_ref } = await counter.start();
    await imports.tick();
    expect(look(action_ref)).toMatchObject({ phase: 'review', review: { new: 50, same: 250 } });
    counter.set(`recipe.${tool}`, false);
    act({ import_id: action_ref, do: 'save', review_id: look(action_ref).review!.review_id, on_changed: 'keep' });
    await imports.tick();
    expect(look(action_ref)).toMatchObject({ phase: 'saving', halted: { by: 'problem', reason: 'The app that began it may no longer run this recipe.' } });
    expect(customers()).toBe(before);
  }, 60_000);
});

describe('⛔ where nobody is there who asked for it', () => {
  const dispatch = async (execution_source: object) => (await server.app.internalRegistryRef!.dispatch('recipe.run', { recipe_id: CUSTOMERS, config: { only: `Town ${town}` } }, { channel: 'internal_function_call',
    session_id: 's', message_id: 'm', execution_source } as never)) as { ok: boolean; result?: unknown; detail?: string };

  it.each([
    ['a scheduled prompt', { channel: 'schedule', actor: 'system', schedule_id: 'daily' }],
    ['a goal\'s own turn', { channel: 'reactive', actor: 'system', event_id: 'goal:one' }],
  ])('%s begins none, and says why', async (_name, source) => {
    const answer = await dispatch(source);
    expect(JSON.stringify(answer)).toMatch(/cannot run on its own: it imports a list/u);
    expect([shop.asked, imports.list({}, OWNER).filter(({ ended_at }) => ended_at === undefined)]).toEqual([[], []]);
  }, 60_000);
});

it('the owner\'s chat stops an import, not only the run that reads a part of it', async () => {
  const counter = await app('Counter'), { action_ref } = await counter.start();
  const ask = async (args: object) => (await server.app.internalRegistryRef!.dispatch('recipe.stop', args, { channel: 'internal_function_call', session_id: 'a-chat', message_id: 'm',
    execution_source: { channel: 'chat', actor: 'user_self', chat_session_id: 'a-chat' } } as never)) as { ok: boolean; result: unknown };
  expect(await ask({ recipe_id: CUSTOMERS })).toMatchObject({ ok: true, result: { status: 'stopped', run_id: action_ref, message: 'The import is over. Nothing was saved.' } });
  expect(await ask({ recipe_id: CUSTOMERS })).toEqual({ ok: true, result: { status: 'not_found' } });
  await imports.tick();
  expect([look(action_ref).phase, shop.asked.length]).toEqual(['cancelled', 1]);
}, 60_000);
