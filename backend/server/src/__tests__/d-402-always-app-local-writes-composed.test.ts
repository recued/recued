/** An AI app, or a member of staff, holding a key, and a recipe that changes a pack's own records: the owner answers
 *  "Always, for this recipe", and the change is made, that time and every time after.
 *
 *  It was not, for any key the Contracts page makes (found 2026-12-22 with Queue Desk; so on 26.11.29 and 26.12.14 too),
 *  and no test saw it, because the two sides that disagreed were each tested against a stand-in for the other:
 *
 *    - every write after "Always" was refused, "The original contract permissions changed". The contract a run starts
 *      under and the one read again just before its write were built by two functions, and the second left out the
 *      recipes a key was granted and the Records tools they use. A key for any recipe lost the approved write itself;
 *    - with any kind of the owner's data off, the write they had just said yes to was refused for `data.records`, which
 *      no switch turns on.
 *
 *  So everything here is the composed server's own: the key is issued as the app issues it, the call comes in at the MCP
 *  door, the owner's answer goes through the notification block, and what was written is read back from the store. */
import { READABLE_COLLECTIONS, collectionGrantEntry, opGrantEntry, type RecipeDefinition } from '@recued/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { handleInboundTokenIssue } from '../chat-handler.js';
import { collectPreapprovalContractReads } from '../storage/preapproval-contract-reads.js';
import { closeComposedServers, composedServer } from './helpers/composed-server.js';
import { REPAIR_DESK, repairDesk, staffList } from './helpers/made-up-shop.js';

afterEach(() => { vi.restoreAllMocks(); });
afterAll(closeComposedServers);

const JOB = 'recued-core.repair-desk.job';
const STAFF_ONLY = { id: 'staff_only', transform: 'template', template: 'staff', fail_on: '{{context.caller.contract_id}} is_null',
  fail_reason: 'Staff only' };
const recipe = (recipe_id: string, version: number, ...steps: unknown[]) => ({
  recipe_id, version, ttl: 0, chat_exposed: true,
  metadata: { name: 'Note a job', description: 'Writes a note on one job.', author: 'owner', supported_platforms: [] },
  variables: { note: { type: 'string', label: 'Note' } }, prefetch_steps: [],
  // A key may be given a recipe over a pack's records only when its first step refuses a caller without a contract.
  steps: [STAFF_ONLY, { id: 'job', op: `${JOB}.get`, args: { id: 'bike' } }, ...steps],
  output: { render: [{ type: 'summary', source: 'step.job' }], sidebar: [] },
}) as unknown as RecipeDefinition;
/** ⛔ A CHANGE to a record, not a new one: only a change, a delete or a batch is reviewed, and only a reviewed write has
 *  its contract read again. The same recipe adding a job passed with both faults in place. */
const WRITE_NOTE = { id: 'write', op: `${JOB}.update`, args: { id: 'bike', expected_version: 1,
  expected_revision: '{{step.job.record._record.revision}}', set: { note: '{{config.note}}' } } };
const ADD_JOB = { id: 'add', op: `${JOB}.create`, args: { id: '{{config.note}}', values: { what: '{{config.note}}', stage: 'new' } } };
const NOTE_A_JOB = recipe('staff-note-job', 1, WRITE_NOTE);

interface Way {
  readonly kind: 'contract key' | 'older key' | 'older key, standing approval';
  readonly grant?: 'this recipe' | 'any recipe';
  readonly data: 'as issued' | 'all on';
}
const WAYS: readonly Way[] = [
  { kind: 'contract key', data: 'as issued' }, { kind: 'contract key', data: 'all on' },
  { kind: 'contract key', grant: 'any recipe', data: 'as issued' },
  { kind: 'older key', data: 'as issued' }, { kind: 'older key', data: 'all on' },
  { kind: 'older key, standing approval', data: 'as issued' }, { kind: 'older key, standing approval', data: 'all on' },
];

const server = async () => {
  const { storage, app, execution, ingress, install, write, asks, answer: submit } = await composedServer([staffList, repairDesk]);
  await install('staff-list'); await install('repair-desk');
  storage.recipeStore.register(NOTE_A_JOB);
  const toolOf = (recipe_id: string) => app.internalRegistryRef!.listByTier(2, { hidden: () => true }).find((entry) => entry.name.endsWith(`/${recipe_id}`))!.name;
  await write(REPAIR_DESK, 'job.create', { id: 'bike', values: { what: 'A bike', stage: 'new' } });

  /** What the job's note says in the store, and how many times it has changed. */
  const job = () => {
    const row = storage.recordsStore!.ownerGet(REPAIR_DESK, 'job', 'bike')!;
    return { note: row.note ?? '', revision: row._record.revision };
  };
  const switchTo = (contract_id: string, entries: readonly string[], on: boolean) => {
    for (const entry of entries) execution.grantEntryStore!.set(contract_id, entry, on, Date.now());
  };
  /** A key for one recipe, or for any: the contract's own, as the Contracts page makes one (D-327: its tools are the
   *  contract's switches, and it can have no standing approval), or the older kind, which keeps the list it was issued
   *  with. `data`: which kinds of the owner's data are on. */
  const key = async ({ kind, grant = 'this recipe', data, recipe_id = NOTE_A_JOB.recipe_id }: Way & { recipe_id?: string }) => {
    const tool = toolOf(recipe_id), called = grant === 'this recipe' ? tool : 'recipe.run';
    const definition = kind !== 'contract key' ? undefined
      : execution.contractDefinitionStore!.mint({ minted_by: 'owner', display_name: 'Counter 3', scope: {}, key_authority: 'contract' });
    // Any recipe names none, so each action of what it runs is still the contract's to allow (D-232 § 20.19).
    if (definition !== undefined) switchTo(definition.contract_id, grant === 'this recipe' ? [`recipe.${tool}`]
      : ['primitive.recipe.run', opGrantEntry(`${JOB}.get`), opGrantEntry(`${JOB}.update`)], true);
    const issued = await handleInboundTokenIssue(app.chatDeps!, definition !== undefined
      ? { label: 'Counter 3', contract_id: definition.contract_id, grants: {}, concurrency_tier: 5, chat_mode: null }
      : { label: 'Counter 3', grants: { [called]: true }, concurrency_tier: 3, chat_mode: null, contract_limits: { max_uses: 100 },
        ...(kind === 'older key, standing approval' ? { standing_closure: true } : {}) });
    const contract_id = issued.record.contract_id!, before = new Set(asks().map((ask) => ask.ask_id));
    if (data === 'all on') switchTo(contract_id, READABLE_COLLECTIONS.map((name) => collectionGrantEntry(name)), true);
    let calls = 0;
    const note = async (text: string) => {
      const reply = await ingress.mcpHttpDeps!.dispatch({ jsonrpc: '2.0', id: ++calls, method: 'tools/call',
        params: { name: called, arguments: grant === 'this recipe' ? { note: text }
          : { recipe_id: tool, config: { note: text } } } }, issued.bearer_plaintext) as { result?: { content?: Array<{ text?: string }> } };
      const said = reply.result?.content?.[0]?.text ?? JSON.stringify(reply);
      const run = (said.startsWith('{') ? JSON.parse(said) : { errors: [{ message: said }] }) as { awaiting_approval?: boolean;
        success?: boolean; errors?: Array<{ message: string }> };
      return { asked: run.awaiting_approval === true, ran: run.success === true, why: run.errors?.map((e) => e.message) ?? [] };
    };
    /** What this key's calls have waiting for the owner. */
    const waiting = () => asks().filter((ask) => !before.has(ask.ask_id));
    const answer = async (option: string) => {
      const [ask] = waiting();
      expect(ask?.options.map((each) => each.id)).toContain(option);
      await submit(ask!, option);
    };
    return { contract_id, note, waiting, answer };
  };
  return { storage, job, key, switchTo, toolOf, authority: execution.executeDeps.approvalResumeAuthority! };
};

const ASKED = { asked: true, ran: false, why: [] }, RAN = { asked: false, ran: true, why: [] };
let f: Awaited<ReturnType<typeof server>>;
beforeAll(async () => { f = await server(); }, 60_000);

describe('a key\'s recipe that changes a pack\'s own records, once the owner has answered "Always"', () => {
  it.each(WAYS.map((way) => [`${way.kind}, ${way.grant ?? 'this recipe'}, data ${way.data}`, way] as const))(
    '%s: the write answered for is made, and so is each later one, unasked', async (name, way) => {
      const k = await f.key(way), before = f.job();
      expect(await k.note(`${name} 1`)).toEqual(ASKED);
      expect(f.job()).toEqual(before);
      await k.answer('run_always');
      expect(f.job()).toEqual({ note: `${name} 1`, revision: before.revision + 1 });
      for (const n of [2, 3]) {
        expect(await k.note(`${name} ${n}`)).toEqual(RAN);
        expect(f.job()).toEqual({ note: `${name} ${n}`, revision: before.revision + n });
      }
      expect(k.waiting()).toEqual([]);
    });

  it('a recipe its author keeps from AIs, once its switch is on: made just the same', async () => {
    // D-247 D8: the owner's switch decides, and the contract read again before the write has to find the recipe too.
    f.storage.recipeStore.register({ ...recipe('staff-kept-note', 1, WRITE_NOTE), chat_exposed: false });
    const k = await f.key({ kind: 'contract key', data: 'as issued', recipe_id: 'staff-kept-note' });
    expect(await k.note('kept from AIs 1')).toEqual(ASKED);
    await k.answer('run_always');
    expect(await k.note('kept from AIs 2')).toEqual(RAN);
    expect(f.job().note).toBe('kept from AIs 2');
  });

  it('a standing approval that does not cover the write, because the recipe has gained it since: made just the same', async () => {
    f.storage.recipeStore.register(recipe('staff-later-note', 1, ADD_JOB));
    const k = await f.key({ kind: 'older key, standing approval', data: 'as issued', recipe_id: 'staff-later-note' });
    f.storage.recipeStore.register(recipe('staff-later-note', 2, WRITE_NOTE));
    expect(await k.note('gained 1')).toEqual(ASKED);
    await k.answer('run_always');
    expect(await k.note('gained 2')).toEqual(RAN);
    expect(f.job().note).toBe('gained 2');
  });
});

describe('the contract read again before a write', () => {
  it('⛔ finds the key\'s recipe and the packs\' Records tools, and reads nothing more for them that a plan being prepared would depend on', async () => {
    // It ran inside the preparation of a plan (D-261) and listed every recipe, which reads the installed packs: the plan
    // then ended when any pack changed, and at the next start of the server.
    const k = await f.key({ kind: 'contract key', data: 'as issued' }), { db } = f.storage;
    const token = db.prepare('SELECT token_id FROM chat_inbound_tokens WHERE contract_id=?').get(k.contract_id) as { token_id: string };
    const reads = <T>(run: () => T) => db.transaction(() => collectPreapprovalContractReads(db, run))();
    // ⚠ Looked up out here: finding a tool's name lists every recipe, which is the very read this is about.
    const tool = f.toolOf('staff-note-job');
    const again = (extra: object) => reads(() => f.authority.resolve({ execution_source: { channel: 'mcp', actor: 'contracted_user',
      agent_id: 'a', tool_call_id: 'c', mcp_token_id: token.token_id, contract_id: k.contract_id }, required_bearer_tool_names: [tool], ...extra }));
    const tools = ({ result }: ReturnType<typeof again>) => (result.admitted ? result.contract_snapshot?.allowed_tools ?? [] : []);
    const all = again({}), without = again({ without_granted_recipes: true });
    // One for each of the two packs.
    expect(tools(all)).toEqual([tool, expect.stringMatching(/^records-/u), expect.stringMatching(/^records-/u)]);
    expect(tools(without)).toEqual([]);
    expect(all.dependencies).toEqual(without.dependencies);
    // And a listing would show here.
    const listed = reads(() => { f.toolOf('staff-note-job'); }).dependencies.map((read) => read.key);
    expect(listed.length).toBeGreaterThan(0);
    expect(all.dependencies.map((read) => read.key).filter((key) => listed.includes(key))).toEqual([]);
  });
});

describe('⛔ what still stops or asks', () => {
  it.each([
    ['another recipe it was given', (c: string) => f.switchTo(c, [`recipe.${f.toolOf('staff-other')}`], false),
      'The original contract permissions changed.'],
    ['a kind of the owner\'s data', (c: string) => f.switchTo(c, [collectionGrantEntry('mail')], false),
      'The original contract permissions changed.'],
    ['the recipe itself', (c: string) => f.switchTo(c, [`recipe.${f.toolOf('staff-note-job')}`], false),
      expect.stringMatching(/no longer grants the approved top-level tool$/u)],
  ])('the owner turns off %s while the recipe runs: its write is refused', async (_what, turnOff, why) => {
    f.storage.recipeStore.register(recipe('staff-other', 1));
    const k = await f.key({ kind: 'contract key', data: 'all on' });
    f.switchTo(k.contract_id, [`recipe.${f.toolOf('staff-other')}`], true);
    expect(await k.note('kept')).toEqual(ASKED);
    await k.answer('run_always');
    expect(f.job().note).toBe('kept');
    // Between the step that reads the job and the one that writes to it.
    const store = f.storage.recordsStore!, real = store.execute.bind(store);
    let reads = 0;
    vi.spyOn(store, 'execute').mockImplementation((call) => {
      if (call.binding.action === 'get' && ++reads === 1) turnOff(k.contract_id);
      return real(call);
    });
    expect(await k.note('too late')).toEqual({ asked: false, ran: false, why: [why] });
    expect(reads).toBe(1);
    expect(f.job().note).toBe('kept');
  });

  it('"Ask me at each step" on a key with standing approval: the write asks at its step, and Approve makes it', async () => {
    const k = await f.key({ kind: 'older key, standing approval', data: 'as issued' }), before = f.job();
    expect(await k.note('step by step')).toEqual(ASKED);
    await k.answer('run_each_step');
    expect(f.job()).toEqual(before);
    await k.answer('approve');
    expect(f.job()).toEqual({ note: 'step by step', revision: before.revision + 1 });
  });
});
