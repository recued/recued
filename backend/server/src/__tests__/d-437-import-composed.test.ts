/** D-437 §4 — a whole import on a server composed as `recued serve` composes it: a pack's recipe reads a made-up vendor's
 *  customers part by part, their owner looks at what came and says yes, and the pack holds them. */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ImportAct, ImportStart, ImportView, RecipeDefinition } from '@recued/contracts';
import { recordsCatalogSlug } from '@recued/ingredient-authoring';

import { handleConnectionEnroll } from '../connection-handler.js';
import { upsertOwnerOperationOverride } from '../contract-handler.js';
import { handleExecute, makeExecuteHandlers } from '../execute-handler.js';
import { makeImportsHandlers } from '../imports-handler.js';
import type { Imports } from '../imports/import-service.js';
import { composeImports } from '../serve/compose-imports.js';
import { vendorWaits } from '../vendor-waits.js';
import type { WsClient } from '../ws-server.js';
import { bikeShop, CUSTOMERS, DESK, frontDesk, importCustomers, shopAnswers, type Asked } from './helpers/bike-shop-vendor.js';
import { closeComposedServers, composedServer } from './helpers/composed-server.js';

type Server = Awaited<ReturnType<typeof composedServer>>;
let server: Server;
let shop: ReturnType<typeof shopAnswers>;
let refuse: ((asked: Asked) => Response | undefined) | undefined;
let imports: Imports;
let ready = true;
const changed: Array<{ import_id: string; recipe_id: string }> = [];

const enroll = (name: string, token: string) => handleConnectionEnroll({ store: server.app.connectionStoreRef!, now: Date.now, getEncryptionKey: server.app.keys!.keyProvider('connection') } as never,
  { name, kind: 'api', display_name: `${name[0]!.toUpperCase()}${name.slice(1)}`, config: { vendor: 'bike_shop', base_url: 'https://api.bike-shop.example' }, auth: { type: 'bearer', token } });

/** One paired webclient of the owner's, at the server's own methods. */
const webclient = async (instance_id: string) => {
  const { token_id } = await server.app.clientTokensRef!.issue({ client_kind: 'webclient', metadata: { instance_id } });
  const client = { client_kind: 'webclient', instance_id, client_token_id: token_id } as unknown as WsClient;
  const { handlers } = makeImportsHandlers({ imports, clientTokens: server.app.clientTokensRef! });
  const { execute } = makeExecuteHandlers(server.execution.executeDeps)!.handlers;
  const run = (request: Record<string, unknown>) => execute({ trigger_source: 'manual', ...request } as never, client as never);
  const list = async (): Promise<ImportView[]> => (await handlers['imports.list']({ recipe_id: CUSTOMERS }, client as never)).imports;
  return {
    token_id, client, run, list,
    /** Runs the recipe, as its page does. */
    start: async (request: Partial<ImportStart> = {}): Promise<ImportView> => {
      const answer = await run({ recipe_id: CUSTOMERS, ...request });
      if (answer.import === undefined) throw new Error(JSON.stringify(answer.errors));
      return answer.import;
    },
    act: async (request: ImportAct): Promise<ImportView> => (await handlers['imports.act'](request, client as never)).import,
    look: async (import_id: string): Promise<ImportView> => (await list()).find((one) => one.import_id === import_id)!,
  };
};
const customers = (): number => server.storage.recordsStore!.getNamespace(DESK)!.quota.row_count;
const history = (recipe_id: string) => server.storage.auditLog!.listByRecipe(recipe_id, 50);
const told = (): Array<{ title: string; text: string }> => (server.storage.db.prepare('SELECT data FROM audit_activities').all() as Array<{ data: string }>)
  .map(({ data }) => JSON.parse(data) as { action: string; detail: string }).filter(({ action }) => action === 'notification_fired')
  .map(({ detail }) => JSON.parse(detail) as { title: string; text: string });

beforeAll(async () => {
  shop = shopAnswers(250, (asked) => refuse?.(asked));
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = input instanceof Request ? input.url : String(input);
    const answer = shop.respond(url, init);
    if (answer === undefined) throw new Error(`not scripted: ${url}`);
    return answer;
  });
  server = await composedServer([bikeShop, frontDesk]);
  await enroll('shop', 'key-of-the-shop');
  await server.install('bike-shop', { chosen_connection: 'shop' });
  await server.install('front-desk');
  imports = composeImports({ storage: server.storage, execution: server.execution, canRun: () => ready, appLabel: () => undefined, changed: (one) => { changed.push(one); } })!;
}, 60_000);
afterEach(() => { refuse = undefined; ready = true; shop.asked.length = 0; changed.length = 0; });
afterAll(async () => { await imports?.stop(); await closeComposedServers(); vi.unstubAllGlobals(); });

describe('an import on the whole server', () => {
  it('reads the list to its end, asks once, saves it, and is one line in the history', async () => {
    const owner = await webclient('front-desk-mac');
    const begun = await owner.start();
    expect(begun).toMatchObject({ recipe_name: 'Customers from the Bike Shop', from: 'Shop', into: 'Front desk', phase: 'reading', read: 100 });
    await imports.tick();
    const review = await owner.look(begun.import_id);
    expect(review).toMatchObject({ phase: 'review', read: 250, review: { new: 250, changed: 0, same: 0, refused: 0, can_take: true, warnings: [] } });
    expect(review.review!.examples[0]).toMatchObject({ id: 'shop-1', entity: 'customer', label: 'Customer 1', state: 'new' });
    expect([shop.asked.map(({ from }) => from), new Set(shop.asked.map(({ authorization }) => authorization))]).toEqual([[0, 100, 200], new Set(['Bearer key-of-the-shop'])]);
    // Nothing is saved before the owner's yes.
    expect(customers()).toBe(0);

    await owner.act({ import_id: begun.import_id, do: 'save', review_id: review.review!.review_id, on_changed: 'keep' });
    await imports.tick();
    expect(await owner.look(begun.import_id)).toMatchObject({ phase: 'finished', saved: 250, refused: 0 });
    expect(customers()).toBe(250);
    expect(server.storage.recordsStore!.ownerGet(DESK, 'customer', 'shop-250')).toMatchObject({ name: 'Customer 250', email: 'c250@example.com' });

    const entries = await history(CUSTOMERS);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ run_id: begun.import_id, commit_status: 'succeeded', output_string: '250 saved.', trigger_source: 'manual' });
    expect(told()).toEqual([
      { title: 'Import from Shop: ready to save', text: '250 records read. Look at them and say yes: nothing is saved before.' },
      { title: 'Import from Shop is finished', text: '250 saved.' },
    ].map((one) => expect.objectContaining(one)));
    expect(changed.length).toBeGreaterThan(0);
    expect(new Set(changed.map(({ import_id }) => import_id))).toEqual(new Set([begun.import_id]));
  }, 60_000);

  it('asks nothing the next time, when nothing is new', async () => {
    const owner = await webclient('front-desk-mac');
    const begun = await owner.start();
    await imports.tick();
    expect(await owner.look(begun.import_id)).toMatchObject({ phase: 'finished', read: 250, same: 250, saved: 0 });
    expect(customers()).toBe(250);
    expect((await history(CUSTOMERS)).map(({ output_string }) => output_string).sort()).toEqual(['250 saved.', '250 there already.']);
  }, 60_000);

  it('waits when the vendor says so, and is no failure in the history', async () => {
    const owner = await webclient('front-desk-mac'), before = (await history(CUSTOMERS)).length;
    refuse = ({ from }) => (from === 100 ? new Response('slow down', { status: 429, headers: { 'retry-after': '3600' } }) : undefined);
    const begun = await owner.start({ config: { only: 'Leeds' } });
    await imports.tick();
    const waiting = await owner.look(begun.import_id);
    expect(waiting).toMatchObject({ phase: 'reading', read: 100, waiting: { until: expect.any(Number) } });
    expect(waiting.halted).toBeUndefined();
    expect(waiting.waiting!.until - Date.now()).toBeGreaterThan(3_500_000);
    await imports.tick();
    expect(shop.asked.map(({ from }) => from)).toEqual([0, 100]);
    expect(await history(CUSTOMERS)).toHaveLength(before);

    refuse = undefined;
    await owner.act({ import_id: begun.import_id, do: 'try_now' });
    await imports.tick();
    expect(await owner.look(begun.import_id)).toMatchObject({ phase: 'finished', read: 250 });
    // Only the owner's own setting reached the vendor, with every part.
    expect(new Set(shop.asked.map(({ town }) => town))).toEqual(new Set(['Leeds']));
  }, 60_000);

  it('begins although the vendor asks it to wait at once, and makes every import from there wait', async () => {
    const owner = await webclient('front-desk-mac');
    refuse = () => new Response('slow down', { status: 429, headers: { 'retry-after': '1800' } });
    const begun = await owner.start({ config: { only: 'Ripon' } });
    expect(begun).toMatchObject({ phase: 'reading', read: 0, from: 'Shop', waiting: { until: expect.any(Number) } });
    refuse = undefined;
    const other = await owner.start({ config: { only: 'Selby' } });
    shop.asked.length = 0;
    await owner.act({ import_id: other.import_id, do: 'cancel' });
    await owner.act({ import_id: begun.import_id, do: 'try_now' });
    await imports.tick();
    expect(await owner.look(begun.import_id)).toMatchObject({ phase: 'finished', read: 250 });
  }, 60_000);

  it('leaves the rest of the vendor\u2019s day to others once most of it is used', async () => {
    const owner = await webclient('front-desk-mac');
    refuse = ({ from }) => Response.json({ customers: [{ id: from + 1, name: 'One', email: 'one@example.com' }], next: `c${from + 100}` },
      { headers: { 'x-daylimit-remaining': '150' } });
    const begun = await owner.start({ config: { only: 'York' } });
    expect(begun).toMatchObject({ phase: 'reading', read: 1,
      waiting: { reason: 'Most of the calls that Shop allows in a day are used. The rest is left to your other programs.' } });
    await imports.tick();
    expect(shop.asked).toHaveLength(1);
    await owner.act({ import_id: begun.import_id, do: 'cancel' });
  }, 60_000);

  it('a connection that was removed leaves no wait for the next one of its name', async () => {
    await enroll('spare', 'key-of-another');
    const waits = vendorWaits(server.storage.db);
    waits.put(['spare', 'shop'], 60_000);
    server.app.connectionStoreRef!.delete('api', 'spare');
    expect([waits.until(['spare']), waits.until(['shop'])]).toEqual([undefined, expect.any(Number)]);
    waits.clear(['shop']);
  }, 60_000);

  it('keeps a part that failed in the history, and tries it again later', async () => {
    const owner = await webclient('front-desk-mac'), before = (await history(CUSTOMERS)).length;
    refuse = ({ from }) => (from === 100 ? new Response('broken', { status: 500 }) : undefined);
    const begun = await owner.start({ config: { only: 'Otley' } });
    await imports.tick();
    const later = await owner.look(begun.import_id);
    expect(later).toMatchObject({ phase: 'reading', read: 100, waiting: { until: expect.any(Number) } });
    expect(later.waiting!.until - Date.now()).toBeLessThanOrEqual(60_000);
    const [failed, ...others] = await history(CUSTOMERS);
    expect([failed!.commit_status, others.length]).toEqual(['failed', before]);
    refuse = undefined;
    await owner.act({ import_id: begun.import_id, do: 'try_now' });
    await imports.tick();
    expect(await owner.look(begun.import_id)).toMatchObject({ phase: 'finished', read: 250 });
  }, 60_000);

  it('stops when the connection is signed in again, and reads from the start when the owner lets it go on', async () => {
    const owner = await webclient('front-desk-mac');
    const begun = await owner.start({ config: { only: 'Thirsk' } });
    await enroll('shop', 'key-of-another-shop');
    await imports.tick();
    expect(await owner.look(begun.import_id)).toMatchObject({ phase: 'reading', read: 100,
      halted: { by: 'problem', reason: 'The connection it reads was signed in again, or changed.' } });
    expect(shop.asked).toHaveLength(1);
    await owner.act({ import_id: begun.import_id, do: 'resume' });
    await imports.tick();
    expect(await owner.look(begun.import_id)).toMatchObject({ phase: 'finished', read: 250 });
    expect(shop.asked.map(({ from, authorization }) => [from, authorization])).toEqual([[0, 'Bearer key-of-the-shop'],
      [0, 'Bearer key-of-another-shop'], [100, 'Bearer key-of-another-shop'], [200, 'Bearer key-of-another-shop']]);
  }, 60_000);

  it('saves nothing with an action the owner switched off, and says where it is', async () => {
    const owner = await webclient('front-desk-mac'), store = server.app.contractStoreRef!;
    const catalog = await recordsCatalogSlug(DESK), rows = store.scan('grant', [catalog]);
    expect(rows.length).toBeGreaterThan(0);
    for (const { segments, value } of rows) store.put('grant', segments, { ...(value as object), allowed: false });
    await expect(owner.start({ config: { only: 'Settle' } })).rejects.toMatchObject({ code: 'import_cannot_save',
      message: 'Saving several records at once is switched off for Front desk. Turn it on in the pack\'s settings, under Access.' });
    expect(shop.asked).toEqual([]);
    for (const { segments, value } of rows) store.put('grant', segments, value);
    expect(await owner.start({ config: { only: 'Settle' } })).toMatchObject({ phase: 'reading', read: 100 });
  }, 60_000);

  it('does nothing while the server is paused, and goes on after', async () => {
    const owner = await webclient('front-desk-mac');
    const begun = await owner.start({ config: { only: 'York' } });
    ready = false;
    await imports.tick();
    expect(await owner.look(begun.import_id)).toMatchObject({ phase: 'reading', read: 100 });
    ready = true;
    await imports.tick();
    expect(await owner.look(begun.import_id)).toMatchObject({ phase: 'finished', read: 250 });
  }, 60_000);

  it('⛔ stops when the browser that started it is signed out', async () => {
    const owner = await webclient('front-desk-mac'), other = await webclient('phone');
    const begun = await other.start({ config: { only: 'Hull' } });
    server.app.clientTokensRef!.revoke(other.token_id, 'signed out');
    await imports.tick();
    const stopped = await owner.look(begun.import_id);
    expect(stopped).toMatchObject({ phase: 'reading', read: 100, halted: { by: 'problem', reason: expect.any(String) } });
    await expect(other.look(begun.import_id)).rejects.toMatchObject({ code: 'unauthorized' });
    // The owner takes it on from another browser.
    await owner.act({ import_id: begun.import_id, do: 'resume' });
    await imports.tick();
    expect(await owner.look(begun.import_id)).toMatchObject({ phase: 'finished', read: 250 });
  }, 60_000);
});

it('begins the same way when the owner asks for it in their chat, and says there how far it is', async () => {
  const owner = await webclient('front-desk-mac');
  const ask = async (name = 'recipe.run', args: object = { recipe_id: CUSTOMERS, config: { only: 'Malton' } }) =>
    (await server.app.internalRegistryRef!.dispatch(name, args, { channel: 'internal_function_call', session_id: 'a-chat',
      message_id: 'one', execution_source: { channel: 'chat', actor: 'user_self', session_id: 'a-chat', message_id: 'one', surface: 'chat', autonomy: 'approve' } } as never)) as { ok: boolean; result: unknown };
  const begun = await ask();
  expect(begun).toEqual({ ok: true, result: { status: 'import', recipe_id: CUSTOMERS, import_id: expect.any(String), phase: 'reading',
    message: 'The import has begun: 100 records read so far. It goes on by itself. Nothing is saved until the owner has looked at it and said yes. They get a message when it is ready.' } });
  // Asked again, also by the recipe's own tool, it is the same one.
  expect(await ask()).toEqual(begun);
  const tool = server.app.internalRegistryRef!.listByTier(2, { hidden: () => true }).find(({ name }) => name.endsWith(`/${CUSTOMERS}`))!.name;
  expect(await ask(tool, { only: 'Malton' })).toEqual(begun);
  expect(shop.asked).toHaveLength(1);
  const [one] = await owner.list();
  await imports.tick();
  expect(await owner.look(one!.import_id)).toMatchObject({ phase: 'finished', read: 250 });
}, 60_000);

describe('its recipe, tried in Kitchen', () => {
  const run = async (config: Record<string, unknown> = {}, context?: Record<string, unknown>) =>
    (await webclient('front-desk-mac')).run({ recipe: importCustomers, config, ...(context ? { context } : {}) });

  it('shows the first part, begins nothing, and is a run in the history like any other', async () => {
    const before = (await history(CUSTOMERS)).length, begun = (await (await webclient('front-desk-mac')).list()).length;
    const answer = await run({ only: 'Bath' });
    expect(answer.success, JSON.stringify(answer.errors)).toBe(true);
    expect(answer.import).toBeUndefined();
    expect(await (await webclient('front-desk-mac')).list()).toHaveLength(begun);
    expect((answer.output.render[0] as unknown as { data: unknown[] }).data).toHaveLength(100);
    expect(customers()).toBe(250);
    expect(await history(CUSTOMERS)).toHaveLength(before + 1);
  }, 60_000);

  it('⛔ takes no place in the list from whoever calls it', async () => {
    const answer = await run({ only: 'Bath' }, { import: { position: 'list_made_up' } });
    expect(answer.success, JSON.stringify(answer.errors)).toBe(true);
    expect(shop.asked.map(({ from }) => from)).toEqual([0]);
  }, 60_000);
});

describe('⛔ what may not be imported', () => {
  const recipe = (id: string, change: (one: any) => void): string => {
    const made = structuredClone(importCustomers) as RecipeDefinition;
    (made as { recipe_id: string }).recipe_id = id;
    change(made);
    server.storage.recipeStore.save(made, 'recued-core', 'inline', Date.now());
    return id;
  };

  it('a recipe that also writes', async () => {
    const owner = await webclient('front-desk-mac');
    const id = recipe('imports-and-writes', (one) => {
      one.steps.push({ id: 'write', op: 'recued-core.front-desk.customer.batch', args: { ops: [] } });
    });
    await expect(owner.start({ recipe_id: id })).rejects.toMatchObject({ code: 'import_does_more' });
    expect(shop.asked).toEqual([]);
  }, 60_000);

  it.each([
    ['saves with an action that is not there', 'recued-core.front-desk.customer.archive', /does not save several records at once/],
    ['saves with one record at a time', 'recued-core.front-desk.customer.get', /does not save several records at once/],
    ['saves into a pack that is not installed', 'recued-core.back-office.customer.batch', /is not installed \(recued-core\.back-office\)/],
  ])('one that %s', async (_name, save, said) => {
    const owner = await webclient('front-desk-mac');
    const id = recipe('imports-into-nothing', (one) => { one.output.import.save = save; });
    await expect(owner.start({ recipe_id: id })).rejects.toMatchObject({ code: 'import_cannot_save', message: expect.stringMatching(said) });
    expect(shop.asked).toEqual([]);
  }, 60_000);

  it('a list whose reading asks the owner each time: it says so, and leaves no question behind', async () => {
    const owner = await webclient('front-desk-mac'), before = (await owner.list()).length, store = server.app.contractStoreRef!;
    // The owner's own rule for this action, as the pack's page writes it.
    await upsertOwnerOperationOverride({ store, getManifest: (slug: string) => server.execution.executeDeps.executorConfig.manifests.get(slug) } as never,
      { ingredient_id: 'bike-shop', operation_id: 'recued-core/bike-shop.customer.list', policy: { approval: 'always' } });
    const answer = await owner.run({ recipe_id: CUSTOMERS, config: { only: 'Selby' } });
    expect(answer).toMatchObject({ success: false, errors: [{ code: 'IMPORT_READ_ASKS', message: expect.stringContaining('asks for your approval each time') }] });
    expect(answer.awaiting_approval).toBeUndefined();
    expect([await server.execution.notificationBlock!.listOpenAsks(), shop.asked, (await owner.list()).length]).toEqual([[], [], before]);
    store.deleteByPrefix('owner_operation', ['bike-shop']);
    expect((await owner.run({ recipe_id: CUSTOMERS, config: { only: 'Selby' } })).import).toMatchObject({ phase: 'reading' });
  }, 60_000);

  it('its recipe, by a schedule from before it became one: the run is refused, not half done', async () => {
    await expect(handleExecute(server.execution.executeDeps, { recipe_id: CUSTOMERS, trigger_source: 'cron' } as never))
      .rejects.toThrow(/cannot run on its own: it imports a list/u);
    expect(shop.asked).toEqual([]);
  });

  it('a recipe that changed since its page was drawn', async () => {
    const owner = await webclient('front-desk-mac');
    await expect(owner.run({ recipe_id: CUSTOMERS, expected_recipe_hash: 'an older one' })).rejects.toMatchObject({ code: 'recipe_changed' });
    expect(shop.asked).toEqual([]);
  }, 60_000);

  it('a list that cannot be read: the run says why like any other, and nothing is begun', async () => {
    const owner = await webclient('front-desk-mac'), before = (await owner.list()).length;
    refuse = () => new Response('{"message":"no such key"}', { status: 401 });
    const answer = await owner.run({ recipe_id: CUSTOMERS, config: { only: 'Filey' } });
    expect(answer).toMatchObject({ success: false, errors: [{ code: 'OAUTH_EXPIRED' }], run_id: expect.any(String) });
    expect(answer.import).toBeUndefined();
    expect(await owner.list()).toHaveLength(before);
  }, 60_000);

  it('anything, by an app at the owner’s methods, or a browser that is not paired', async () => {
    const { client } = await webclient('front-desk-mac');
    const { handlers } = makeImportsHandlers({ imports, clientTokens: server.app.clientTokensRef! });
    for (const other of [{ ...client, client_kind: 'bridge' }, { ...client, client_token_id: 'nobody' }, { ...client, instance_id: 'another' }, { ...client, client_token_id: undefined }]) {
      await expect(handlers['imports.act']({ import_id: 'x', do: 'cancel' }, other as never)).rejects.toMatchObject({ code: 'unauthorized' });
      await expect(handlers['imports.list']({}, other as never)).rejects.toMatchObject({ code: 'unauthorized' });
    }
  });

  it.each([
    [{ import_id: 'x', do: 'save', review_id: 'y' }], [{ import_id: 'x', do: 'save', on_changed: 'keep' }], [{ import_id: 'x', do: 'delete' }],
    [{ import_id: 'x', do: 'cancel', review_id: 'y' }], [{ do: 'pause' }], [{ import_id: 'x', do: 'pause', more: 1 }], ['pause'], [null],
  ])('something other than these acts: %j', async (request) => {
    const { client } = await webclient('front-desk-mac');
    const { handlers } = makeImportsHandlers({ imports, clientTokens: server.app.clientTokensRef! });
    await expect(handlers['imports.act'](request as never, client as never)).rejects.toMatchObject({ code: 'bad_request' });
  });
});
