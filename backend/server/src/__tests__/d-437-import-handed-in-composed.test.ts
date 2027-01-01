/** D-437 §5 — an app hands in its own list, says yes through the pack's operation and reads what was read for it, over the
 *  server's own MCP door with a key made as the app makes one. Nothing but the vendor is made up. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ImportView } from '@recued/contracts';

import { handleInboundTokenIssue } from '../chat-handler.js';
import { handleConnectionEnroll } from '../connection-handler.js';
import { upsertOwnerOperationOverride } from '../contract-handler.js';
import type { ImportSource } from '../imports/import-part.js';
import type { Imports } from '../imports/import-service.js';
import { recordsCatalogSlug } from '@recued/ingredient-authoring';
import { composeImports } from '../serve/compose-imports.js';
import { bikeShop, counterApp, DESK, frontDesk, HAND_IN, READ_ONLY, SAY_YES, shopAnswers } from './helpers/bike-shop-vendor.js';
import { closeComposedServers, composedServer } from './helpers/composed-server.js';

let server: Awaited<ReturnType<typeof composedServer>>;
let imports: Imports, toolOf: (recipe_id: string) => string, lists = 0;
const OWNER: ImportSource = { execution_source: { channel: 'user', actor: 'user_self', user_id: 'local', client_token_id: 'page' }, tool_names: [] };
const look = (import_id: string): ImportView => imports.list({}, OWNER).find((one) => one.import_id === import_id)!;
const customers = (): number => server.storage.recordsStore!.getNamespace(DESK)!.quota.row_count;
const activities = (action: string): any[] => (server.storage.db.prepare('SELECT data FROM audit_activities').all() as Array<{ data: string }>)
  .map(({ data }) => JSON.parse(data) as { action: string; detail: string }).filter((one) => one.action === action).map(({ detail }) => JSON.parse(detail));
const history = (recipe_id: string) => server.storage.auditLog!.listByRecipe(recipe_id, 50);
const people = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => ({ id: from + i, name: `Customer ${from + i}`, email: `c${from + i}@example.com` }));

const app = async (label: string, recipes: readonly string[] = [HAND_IN, SAY_YES, READ_ONLY]) => {
  const { contract_id } = server.execution.contractDefinitionStore!.mint({ minted_by: 'owner', display_name: label, scope: {}, key_authority: 'contract' });
  const set = (entry: string, on: boolean) => { server.execution.grantEntryStore!.set(contract_id, entry, on, Date.now()); };
  for (const recipe_id of recipes) set(`recipe.${toolOf(recipe_id)}`, true);
  const { bearer_plaintext } = await handleInboundTokenIssue(server.app.chatDeps!, { label, contract_id, grants: {}, concurrency_tier: 5, chat_mode: null });
  let calls = 0;
  const call = async (name: string, args: Record<string, unknown>): Promise<any> => {
    const { result } = await server.ingress.mcpHttpDeps!.dispatch({ jsonrpc: '2.0', id: ++calls, method: 'tools/call', params: { name, arguments: args } }, bearer_plaintext) as { result: { content: Array<{ text: string }> } };
    const { text } = result.content[0]!;
    return text.startsWith('{') ? JSON.parse(text) : text;
  };
  const status = (action_ref: string, more: object = {}) => call('recued_actionStatus', { action_ref, ...more });
  return { contract_id, set, call, status,
    hand: (list: string, rows: unknown, last = false, more: object = {}) => call(toolOf(HAND_IN), { rows, list, last, by: 'Mia', ...more }),
    /** Hands in a list of its own and comes back with it, ready for a yes. */
    async ready(rows = people(1, 3)) {
      const { action_ref } = await this.hand(`list ${lists += 1}`, rows, true);
      await imports.tick();
      return status(action_ref);
    },
    yes: ({ action_ref, import: one }: any, more: object = {}) => call(toolOf(SAY_YES), { import_id: action_ref, review_id: one.review.review_id, ...more }),
    /** The first time an app saves with a recipe, the owner is asked about the recipe, as for any other that saves. */
    async firstYes(seen: any, more: object = {}) {
      const { action_ref } = await this.yes(seen, more), [ask] = server.asks();
      await server.answer(ask!, 'run_always');
      await vi.waitFor(async () => { expect(await status(action_ref)).toMatchObject({ terminal: true }); });
      return { ask: ask!, result: await status(action_ref) };
    } };
};

beforeAll(async () => {
  const shop = shopAnswers(250);
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const answer = shop.respond(input instanceof Request ? input.url : String(input), init);
    if (answer === undefined) throw new Error(`not scripted: ${String(input)}`);
    return answer;
  });
  server = await composedServer([bikeShop, frontDesk, counterApp]);
  await handleConnectionEnroll({ store: server.app.connectionStoreRef!, now: Date.now, getEncryptionKey: server.app.keys!.keyProvider('connection') } as never,
    { name: 'shop', kind: 'api', display_name: 'Shop', config: { vendor: 'bike_shop', base_url: 'https://api.bike-shop.example' }, auth: { type: 'bearer', token: 'key-of-the-shop' } });
  await server.install('bike-shop', { chosen_connection: 'shop' });
  await server.install('front-desk');
  await server.install('counter-app');
  imports = composeImports({ storage: server.storage, execution: server.execution, canRun: () => true, changed: () => {},
    appLabel: (token_id) => server.app.chatInboundTokenStoreRef?.getTokenById(token_id)?.label })!;
  toolOf = (recipe_id) => server.app.internalRegistryRef!.listByTier(2, { hidden: () => true }).find(({ name }) => name.endsWith(`/${recipe_id}`))!.name;
}, 60_000);
afterAll(async () => { await imports?.stop(); await closeComposedServers(); vi.unstubAllGlobals(); });

describe('an app\'s own list', () => {
  it('comes in part by part, is saved after the app\'s yes, and the owner is told nothing', async () => {
    const counter = await app('Front counter'), told = activities('notification_fired').length;
    const first = await counter.hand('contacts', people(1, 60));
    expect(first).toEqual({ status: 'import', recipe_id: HAND_IN, import_id: expect.any(String), phase: 'adding', action_ref: first.import_id, action_query_tool: 'recued_actionStatus',
      message: 'The list has 60 records so far. Run the recipe again for the next part, with the same name for the list, and say with the last one that it is the last. Then it is compared. '
        + 'Nothing is saved before somebody has looked at it and said yes.' });
    expect(await counter.status(first.action_ref)).toMatchObject({ status: 'running', import: { phase: 'adding', read: 60 } });
    // What the recipe's steps check holds for every part.
    expect(await counter.hand('contacts', people(61, 70), false, { by: '' })).toEqual(expect.objectContaining({ success: false }));
    expect(await counter.hand('contacts', people(61, 100), true)).toMatchObject({ action_ref: first.action_ref, phase: 'comparing' });
    expect(await counter.hand('contacts', people(101, 110))).toContain('This list is closed: its last part has come. Hand these records in as another list, under another name.');
    await imports.tick();
    const seen = await counter.status(first.action_ref);
    expect(seen).toMatchObject({ status: 'awaiting_approval', import: { read: 100, review: { new: 100 } },
      status_message: 'The list has 100 records: 100 new. Nothing is saved before somebody says yes: the owner on the recipe\'s page, or this app with a recipe that calls the action they are saved with '
        + 'and gives it this import_id and review_id.' });
    expect([customers(), look(first.action_ref)]).toEqual([0, expect.objectContaining({ app: 'Front counter', handed_in: true, into: 'Front desk' })]);

    const { ask, result } = await counter.firstYes(seen);
    expect(ask.message.text).toContain('- Import: Hand in customers: 100 new\n- Records with other values here: Stay as they are\n- and 1 internal reference in Recued: Review ID\n');
    expect(result).toMatchObject({ status: 'completed', status_message: 'It went through.' });
    await imports.tick();
    expect(await counter.status(first.action_ref)).toMatchObject({ status: 'completed', terminal: true, status_message: 'The import is over. 100 saved.' });
    expect([customers(), activities('notification_fired').length]).toEqual([100, told]);
    // One entry for the list, one for the part whose recipe refused it, and one for the yes.
    const entries = async (recipe_id: string) => (await history(recipe_id)).map(({ commit_status, output_string }: any) => [commit_status, output_string]);
    expect([await entries(HAND_IN), await entries(SAY_YES)]).toEqual([[['failed', undefined], ['succeeded', '100 saved.']], [['succeeded', undefined]]]);
  }, 60_000);

  it('⛔ is not another app\'s to say yes to, and not to be read', async () => {
    const counter = await app('Counter'), office = await app('Office'), before = customers();
    const seen = await counter.ready(people(201, 203));
    const refused = [(await office.firstYes(seen)).result, (await counter.firstYes({ ...seen, import: { review: { review_id: 'another' } } })).result];
    expect(refused.map(({ status }) => status)).toEqual(['failed', 'failed']);
    expect(refused.map((one) => JSON.stringify(one))).toEqual([expect.stringContaining('There is no such import.'), expect.stringContaining('This import is somewhere else by now. Look at it again.')]);
    // The owner has answered "Always" for both: from now on neither asks, and what is refused stays refused.
    expect(await office.yes(seen)).toMatchObject({ success: false, errors: [{ message: expect.stringContaining('There is no such import.') }] });
    expect(await counter.yes(seen, { on_changed: 'replace' })).toMatchObject({ success: false, errors: [{ message: expect.stringContaining('with on_changed "keep" or "take"') }] });
    expect(server.asks()).toEqual([]);
    expect(await counter.status(seen.action_ref, { after: '' })).toBe('These records are there to be saved, not to be read.');
    await imports.tick();
    expect([customers(), look(seen.action_ref).phase]).toEqual([before, 'review']);
  }, 60_000);

  it('⛔ is saved by no app that was not given a recipe for it, nor when the one it came with was taken back', async () => {
    const before = customers(), counter = await app('Counter', [HAND_IN]), seen = await counter.ready(people(301, 303));
    expect(await counter.yes(seen)).toEqual(expect.any(String));
    counter.set(`recipe.${toolOf(SAY_YES)}`, true);
    counter.set(`recipe.${toolOf(HAND_IN)}`, false);
    await counter.firstYes(seen);
    await imports.tick();
    expect(await counter.status(seen.action_ref)).toMatchObject({ status: 'paused', import: { halted: { reason: 'The app that began it may no longer run this recipe.' } } });
    expect(customers()).toBe(before);
  }, 60_000);

  it('asks the owner first where they said "Always ask", by its name and its numbers, and is saved after their yes', async () => {
    const catalog = await recordsCatalogSlug(DESK), manifest = server.execution.executorConfig.manifests.get(catalog)!;
    const store = server.app.contractStoreRef!;
    await upsertOwnerOperationOverride({ store, getManifest: () => manifest } as never, { ingredient_id: catalog, operation_id: manifest.operations!['customer.batch']!.operation_id, policy: { approval: 'always' } } as never);
    const counter = await app('Counter'), before = customers(), seen = await counter.ready([...people(1, 1).map((one) => ({ ...one, name: 'New name' })), ...people(401, 404)]);
    expect(seen.import.review).toMatchObject({ new: 4, changed: 1 });
    const held = await counter.yes(seen, { on_changed: 'take' });
    expect(held).toMatchObject({ action_status: 'awaiting_approval' });
    expect([customers(), look(seen.action_ref).phase]).toEqual([before, 'review']);
    const [ask] = server.asks();
    expect(ask!.message.plain!.text).toContain('- Import: Hand in customers: 4 new, 1 with other values than here\n- Records with other values here: Get the new values\n- and 1 internal reference in Recued: Review ID\n');
    await server.answer(ask!, 'approve');
    await vi.waitFor(() => { expect(look(seen.action_ref).phase).toBe('saving'); });
    await imports.tick();
    expect(await counter.status(seen.action_ref)).toMatchObject({ status_message: 'The import is over. 4 saved, 1 updated.' });
    store.deleteByPrefix('owner_operation', [catalog]);
  }, 60_000);
});

describe('a list that was read for an app', () => {
  it('is read page by page through the status call, and is over when the app ends it', async () => {
    const counter = await app('Counter');
    const { action_ref } = await counter.call(toolOf(READ_ONLY), { only: 'Sevilla' });
    await imports.tick();
    expect(await counter.status(action_ref)).toMatchObject({ status: 'completed', terminal: true,
      status_message: 'The import has read 250 records. Ask again with after: "" for the first of them. Each answer says what after takes next.' });
    const first = await counter.status(action_ref, { after: '' });
    expect([first.records.length, first.records[0]]).toEqual([100, { id: 'shop-1', values: { name: 'Customer 1', email: 'c1@example.com' } }]);
    const second = await counter.status(action_ref, { after: first.next, limit: 5_000 });
    expect([second.records.length, second.records.at(-1).id, second.next]).toEqual([150, 'shop-250', null]);
    expect(await counter.status(action_ref, { after: 7 })).toContain('after is text');
    expect(await counter.status(action_ref, { page: 1 })).toContain('Only after and limit can go with it');
    expect(await (await app('Office')).status(action_ref, { after: '' })).toBe('Async action not found for this MCP token.');
    expect(await counter.call('recued_stopRecipe', { run_id: action_ref })).toMatchObject({ status: 'stopped', message: 'The import is over. 250 records read.' });
    expect(await counter.status(action_ref, { after: '' })).toBe('This import is over, and what it read is gone.');
  }, 60_000);
});
