/** D-247 D8 — a recipe's switch decides, whatever its author chose for AIs: in an app's contract (D-327), in the owner's own
 *  chat, and for each recipe of a pack shared with every app. Read at the server's own MCP door, over HTTP, with the install
 *  composed as `recued serve` composes it (`compose-rpc-context.ts`).
 *
 *  Until 2026-12-23 a recipe its author keeps from AIs could not be turned on for an app at all, one turned on for the owner's
 *  own chat was listed there and could not be run, and a pack shared with everyone brought apps its actions and no recipe. */
import { BULK_PACK_INSTALL_PERMISSION, OWNER_CONTRACT_ID, parseBulkPackManifest, recipeGrantEntry, type BulkPackManifest, type InstallGrantSelection, type RecipeDefinition } from '@recued/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createCollectionRegistry } from '../collections/registry.js';
import { handlePacksInstall } from '../pack-install-handler.js';
import { composeRpcContext, type ComposeRpcContextOptions } from '../serve/compose-rpc-context.js';
import { closeComposedServers } from './helpers/composed-server.js';
import { staffList } from './helpers/made-up-shop.js';
import { closeShopFloors, shopFloor } from './helpers/shop-floor.js';

const PUBLISHER = 'recued-core';
const recipe = (recipe_id: string, name: string, chat_exposed: boolean | undefined, steps: unknown[]): RecipeDefinition => ({
  recipe_id, version: 1, ttl: 0, ...(chat_exposed === undefined ? {} : { chat_exposed }),
  metadata: { name, description: `${name}.`, author: PUBLISHER, supported_platforms: [], tags: ['desk'] },
  variables: {}, prefetch_steps: [], steps, output: { render: [{ type: 'summary', source: `step.${(steps.at(-1) as { id: string }).id}` }], sidebar: [] },
} as unknown as RecipeDefinition);
const note = (id: string, key: string) => ({ id, op: 'core.storage.shared.write', args: { key: `data.shared.desk.${key}`, value: 'written' } });
const say = { id: 'say', transform: 'template', template: 'The desk is open.' };

/** A front desk's pack: two recipes its author offers to AIs, two it keeps from them, and one no app may have. */
const looks = [{ id: 'seen', op: 'core.storage.shared.list', args: { prefix: 'data.shared.desk' } }, say];
const LOOK = recipe('desk-look', 'See the desk', true, looks);
const PEEK = recipe('desk-peek', 'See the ledger', undefined, looks);
const NOTE = recipe('desk-note', 'Write on the desk', true, [note('write', 'note')]);
const KEPT = recipe('desk-ledger', 'Write in the ledger', undefined, [note('write', 'ledger')]);
const MANY = recipe('desk-many', 'Write to everyone', true, [{ ...say, foreach: ['a', 'b'] }]);
const FRONT = [LOOK, PEEK, NOTE, KEPT, MANY];
/** Another's, for what an install turns on for its owner. */
const BACK = [recipe('back-look', 'See the back office', true, looks), recipe('back-note', 'Write in the back office', true, [note('write', 'back')])];
const parsed = (file: unknown): BulkPackManifest => {
  const read = parseBulkPackManifest(file);
  if (!read.ok) throw new Error(JSON.stringify(read.issues[0]));
  return read.manifest;
};
const pack = (slug: string, recipes: readonly RecipeDefinition[], version = 1): BulkPackManifest => parsed({ manifest_version: 2, slug, version, name: 'A desk', description: 'For a desk.',
  publisher: PUBLISHER, recipes: [], requires: [BULK_PACK_INSTALL_PERMISSION], tags: [`pack:${slug}`], pack_kind: 'app_pack', service_kind: 'workflow', dependencies: [],
  contents: recipes.map(({ recipe_id }) => ({ type: 'recipe', slug: recipe_id, version: 1, visible: true })) });

type Floor = Awaited<ReturnType<typeof shopFloor>>;
type Member = Awaited<ReturnType<Floor['member']>>;
let desk: Floor, install: (manifest: BulkPackManifest, install_scope: InstallGrantSelection) => Promise<void>;
const share = (install_scope: InstallGrantSelection, version = 1) => install(pack('front-desk', FRONT, version), install_scope);
const EVERYONE: InstallGrantSelection = { access: 'all', scope: 'all_contracts' };
const ONLY_ME: InstallGrantSelection = { access: 'all', scope: 'owner' };

beforeAll(async () => {
  desk = await shopFloor([]);
  const { storage, app, execution } = desk;
  const rpc = composeRpcContext({ storage, app, execution, collectionRegistry: createCollectionRegistry(),
    schedulerRegistry: { producers: () => new Map(), getScheduler: () => undefined, setScheduler: vi.fn(), stop: vi.fn() } as unknown as ComposeRpcContextOptions['schedulerRegistry'],
    upstreamMergeRegistry: undefined, setActiveContactMergeScanMode: vi.fn(), getApiConnectionLookup: () => undefined, getRefreshAuth: () => undefined,
    getRegisterSalesforceCallEntity: () => undefined, circuitStore: undefined, autoRunSettingsStore: undefined, getAutoRunHandle: () => undefined });
  const deps = { ...rpc.packInstallDeps!, localManifestStore: storage.localManifestStore, registry: execution.executorConfig.manifests, aroundUpdate: desk.approvalAhead.around,
    recipeStore: { ...storage.recipeStore, getBundled: (id: string) => [...FRONT, ...BACK, ...staffList.recipes].find(({ recipe_id }) => recipe_id === id) ?? storage.recipeStore.getBundled(id) } };
  install = async (manifest, install_scope) => {
    const { result } = await handlePacksInstall(deps, { manifest, granted_permissions: [BULK_PACK_INSTALL_PERMISSION, ...(manifest.requires ?? [])], install_scope } as never, PUBLISHER);
    if (!result.ok) throw new Error(JSON.stringify(result.failure));
  };
}, 60_000);
afterAll(async () => { await closeShopFloors(); await closeComposedServers(); });

const recipesOf = async (member: Member): Promise<string[]> => (await member.list()).filter((name) => name.includes('desk-')).map((name) => name.slice(name.indexOf('desk-'))).sort();

describe('a recipe its author keeps from AIs, turned on by hand', () => {
  let app: Member;
  beforeAll(async () => { await share(ONLY_ME); app = await desk.member('Desk app', []); });

  it('⛔ is unknown to an app until its switch is on, and again once it is off', async () => {
    expect(await recipesOf(app)).toEqual([]);
    expect((await app.call('desk-ledger')).raw).toBe(`Tool '${PUBLISHER}/desk-ledger' is not available for this contract.`);
    desk.turnOn(app.contract_id, ['desk-ledger']);
    expect(await recipesOf(app)).toEqual(['desk-ledger']);
    desk.turnOn(app.contract_id, ['desk-ledger'], false);
    expect(await recipesOf(app)).toEqual([]);
    expect((await app.call('desk-ledger')).raw).toBe(`Tool '${PUBLISHER}/desk-ledger' is not available for this contract.`);
  });

  it('runs for the app once the owner says yes to what it changes', async () => {
    desk.turnOn(app.contract_id, ['desk-ledger']);
    const asked = desk.asks().length, held = await app.call('desk-ledger');
    expect(held).toMatchObject({ asked: true, ok: false });
    expect(desk.asks()).toHaveLength(asked + 1);
    await desk.answer(desk.asks().at(-1)!, 'run_always');
    await vi.waitFor(async () => { expect(await app.follow(held.action_ref!)).toMatchObject({ asked: false, ok: true, errors: [] }); }, 5_000);
    // "Always" stands for it as for any other.
    expect(await app.call('desk-ledger')).toMatchObject({ asked: false, ok: true });
  });

  it('⛔ finds nothing at the last door either, for a call whose contract does not name it', async () => {
    const name = `${PUBLISHER}/desk-ledger`, call = (allowed_tools?: readonly string[]) => desk.app.internalRegistryRef!.dispatch(name, {}, {
      channel: 'mcp_wire', mcp_token_id: 'key', ...(allowed_tools ? { contract_snapshot: { allowed_tools } } : {}),
      execution_source: { channel: 'mcp', actor: 'contracted_user', agent_id: 'app', tool_call_id: 'call', mcp_token_id: 'key', contract_id: app.contract_id },
    } as never);
    expect(await call()).toMatchObject({ ok: false, reason: 'unknown_tool' });
    expect(await call([`${PUBLISHER}/desk-note`])).toMatchObject({ ok: false, reason: 'unknown_tool' });
    expect(await call([name])).not.toMatchObject({ reason: 'unknown_tool' });
  });

  it('⛔ cannot be turned on where one call of it could do any amount of work', () => {
    // The whole of what its owner reads there: no code, no step, no method.
    expect(() => desk.turnOn(app.contract_id, ['desk-many'])).toThrow(/^"Write to everyone" cannot be turned on in a contract: it repeats a step for each thing in a list, so using it once could do any amount of work\.$/u);
  });

  it('runs in the owner\'s own chat where their own switch is on, and is offered to them where it is off', async () => {
    let turn = 0;
    const ask = (recipe_id: string, more: Record<string, unknown> = {}) => desk.app.chatOrchestratorRef!.dispatch.dispatchTool({ session_id: 'desk-chat', turn_id: `turn-${String(turn += 1)}`,
      tool_name: `${PUBLISHER}/${recipe_id}`, arg_values: {}, picker_target: 'self', ...more });
    const entry_key = recipeGrantEntry(PUBLISHER, 'desk-peek');
    expect(await ask('desk-peek')).toMatchObject({ ok: false, reason: 'classification_blocked', fixes: [{ kind: 'switch', entry_key }] });
    for (const id of ['desk-peek', 'desk-ledger']) desk.turn(OWNER_CONTRACT_ID, recipeGrantEntry(PUBLISHER, id), true);
    // As one its author offers: what reads runs, what changes something waits for their yes, and a turn that may only read says so.
    expect(await ask('desk-peek')).toMatchObject({ ok: true, result: { success: true } });
    expect(await ask('desk-ledger')).toMatchObject({ ok: true, result: { awaiting_approval: true } });
    expect(await ask('desk-peek', { read_only: true })).toEqual(await ask('desk-look', { read_only: true }));
  });
});

describe('a pack shared with every app', () => {
  let app: Member, older: string;
  const switchesOn = (contract_id: string) => desk.execution.grantEntryStore!.listForContract(contract_id)
    .filter(({ entry_key, granted }) => granted && entry_key.startsWith('recipe.')).map(({ entry_key }) => entry_key.slice(entry_key.indexOf('/') + 1));
  beforeAll(async () => {
    app = await desk.member('Shared app', []);
    older = desk.execution.contractDefinitionStore!.mint({ minted_by: 'owner', display_name: 'Older app', scope: {} }).contract_id;
  });

  it('⛔ brings it the recipes the install says it may do, and none of the others', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await share(EVERYONE, 2);
    expect(await recipesOf(app)).toEqual(['desk-look', 'desk-note']);
    expect((await app.call('desk-look')).raw).toContain('The desk is open.');
    // The one no app may have is left out, and the log says why.
    expect(warn.mock.calls.flat().filter((line) => String(line).includes('desk-many'))).toEqual([expect.stringMatching(/shared with apps without 1 of its recipes: desk-many \(.* repeats a step/u)]);
    warn.mockRestore();
    // A key that keeps a list of its own reads none of these switches, so none is written.
    expect(switchesOn(older)).toEqual([]);
  });

  it('only what reads, where that is all the pack was given', async () => {
    await share({ access: 'read', scope: 'all_contracts' }, 3);
    expect(await recipesOf(app)).toEqual(['desk-look']);
    // The owner's own AI too: decided on the recipe as saved, "Read only" and "Read and write" turned on nothing at all.
    await install(pack('back-desk', BACK), { access: 'read', scope: 'owner' });
    expect(BACK.map(({ recipe_id }) => desk.execution.grantEntryStore!.get(OWNER_CONTRACT_ID, recipeGrantEntry(PUBLISHER, recipe_id)))).toEqual([true, false]);
  });

  it('⛔ leaves a switch the owner set by hand as they set it', async () => {
    desk.turnOn(app.contract_id, ['desk-look'], false);
    await share(EVERYONE, 4);
    expect(await recipesOf(app)).toEqual(['desk-note']);
    desk.turnOn(app.contract_id, ['desk-look']);
    await share(ONLY_ME, 5);
    // Theirs stays; what the share brought goes with it.
    expect(await recipesOf(app)).toEqual(['desk-look']);
  });

  it('⛔ no longer shared, and shared again, a recipe asks first: its "Always" ended with the share', async () => {
    await share(EVERYONE, 6);
    expect((await app.tap('desk-note')).ok).toBe(true);
    expect((await app.call('desk-note')).asked).toBe(false);
    // An update that shares it with the same apps leaves it alone.
    await share(EVERYONE, 7);
    expect((await app.call('desk-note')).asked).toBe(false);
    await share(ONLY_ME, 8);
    expect((await app.call('desk-note')).ok).toBe(false);
    await share(EVERYONE, 9);
    expect((await app.call('desk-note')).asked).toBe(true);
  });

  it('⛔ of a pack that keeps the owner\'s records, brings only the recipes made for an app', async () => {
    const staff = parsed(staffList.manifest);
    const before = switchesOn(app.contract_id), warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await install(staff, EVERYONE);
    expect(switchesOn(app.contract_id).filter((id) => !before.includes(id))).toEqual(['set-up-phone', 'who-am-i']);
    const [said, ...more] = warn.mock.calls.flat().filter((line) => String(line).startsWith('[d-247] staff-list is shared with apps without 2 of its recipes'));
    expect([String(said).match(/it was made for you alone/gu)?.length, more]).toEqual([2, []]);
    warn.mockRestore();
    await install(staff, ONLY_ME);
    expect(switchesOn(app.contract_id)).toEqual(before);
  });

  it('an app made later starts with nothing until the pack is shared again', async () => {
    const late = await desk.member('Late app', []);
    expect(await recipesOf(late)).toEqual([]);
    await share(EVERYONE, 10);
    expect(await recipesOf(late)).toEqual(['desk-look', 'desk-note']);
  });
});
