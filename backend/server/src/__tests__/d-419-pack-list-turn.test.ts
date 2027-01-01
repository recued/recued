/** D-419 §5.14 — the small call that reads what each pack does is one of its turn's: on the model picked for that chat, with
 *  private names hidden, and stopped with it. Through the real orchestrator, on a scripted model. What it is told and what
 *  becomes of its answer: `../install-offers/__tests__/pack-list.test.ts`. */
import type { AIOutput, InternalToolRegistry, ToolEntry } from '@recued/contracts';
import { piiEgress } from '@recued/gateway';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createChatModelCallWatch } from '../chat-model-call-watch.js';
import { createChatOrchestrator, type ChatAiCallOptions, type ChatTurnInput, type ExecuteChatAiCall } from '../chat-orchestrator.js';
import { PACK_LIST, packsThatDo } from '../install-offers/pack-list.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';

const ONE = PACK_LIST[0]!; const NORA = 'nora@lindhomes.example';
const cleanups: Array<() => void> = [];
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); });

interface Call { readonly input: Record<string, unknown>; readonly opts: ChatAiCallOptions | undefined }
/** A turn that searches once, and what its search was told of packs. `answers`: the list's model. */
const setup = (answers: (call: Call) => Promise<unknown>, more: Partial<Parameters<typeof createChatOrchestrator>[0]> = {}) => {
  const db = new Database(':memory:'); cleanups.push(() => db.close()); ensureChatSchema(db);
  const store = createChatStore(db); store.createSession({ id: 's' }); store.setRollingBriefEnabled(false);
  const watch = createChatModelCallWatch(); const lists: Call[] = []; const turns: Call[] = []; const found: unknown[] = [];
  const registry: InternalToolRegistry = {
    list: () => [], listByTier: () => [], subscribeRefresh: () => () => undefined,
    getByName: (name) => (name === 'look' ? { name, tier: 2, classification: 'read', arg_schema: {}, concurrency_safe: true } as unknown as ToolEntry : null),
    dispatch: async (name, args, ctx) => {
      // A goal's turn reads its record first.
      if (name !== 'look') return { ok: true, result: {} };
      found.push(await packsThatDo((ctx as { turn_state?: Map<string, unknown> }).turn_state, { about: (args as { about: string }).about, has: [] }));
      return { ok: true, result: {} };
    },
  };
  const executeAiCall: ExecuteChatAiCall = async (_manifest, input, opts) => {
    if (String(input['llm.system_prompt']).includes(ONE.does)) { lists.push({ input, opts }); return { body: await answers(lists.at(-1)!) }; }
    turns.push({ input, opts });
    return { body: { response: turns.length === 1 ? '' : 'Done.', events: [], tool_calls: turns.length === 1 ? [{ tool: 'look', args: { about: `warn ${NORA} in time` } }] : [] } satisfies AIOutput };
  };
  const orchestrator = createChatOrchestrator({ chatStore: store, registry, executeAiCall, modelCallWatch: watch, piiLedgerStore: piiEgress.createSessionLedgerStore(),
    selfSignature: { server_kind: 'recued', version: '1', instance_id: 'test' }, ...more });
  const say = (message: string, over: Partial<ChatTurnInput> = {}) => orchestrator.runTurn({ session_id: 's', message, picker_state: { current: 'self' }, model_pref: { current: 'byok', model_hint: 'quality', source_id: 'slot_2' }, ...over });
  return { say, watch, lists, turns, found };
};

/** A goal's turn, as far as the orchestrator sees it: over after its first round. */
const GOAL = { more: { goalTools: () => ({ prepare: async () => ({ ok: true, reads: true }), reads: () => true, ended: () => 'I look again next week.' }) as never },
  over: { goal_turn: { goal_id: 'goal-1', wake_id: 'wake-1', uses: { kinds: [], packs: [] } } } as Partial<ChatTurnInput> };

describe('D-419 §5.14 — a turn reads the list of packs', () => {
  it('⛔ on the model picked for its chat and with private names hidden', async () => {
    const { say, lists, turns, found } = setup(async () => ({ packs: [ONE.name] }));
    await say(`Remind ${NORA} before her contract renews`);
    expect(found).toEqual([[ONE]]); expect(lists).toHaveLength(1);
    const [{ input, opts }] = lists as [Call]; const model = { 'llm.force_layer': 'byok', 'llm.pin_slot': 'slot_2', 'llm.model_hint': 'quality' };
    expect(input).toMatchObject({ ...model, 'llm.output_format': 'json' }); expect(turns[0]!.input).toMatchObject(model); expect(opts).toMatchObject({ budget_kind: 'chat' });
    const packet = JSON.parse(String(input['llm.prompt'])) as Record<string, string>;
    expect(packet.user_message).toMatch(/^What they want: Remind .+ before her contract renews\nWhat was looked for: warn .+ in time\nThey have nothing yet that could be it\.$/u);
    expect(JSON.stringify(lists)).not.toContain(NORA);
    // ⛔ The turn's own prompt has none of the list.
    for (const turn of turns) expect(JSON.stringify(turn.input)).not.toContain(ONE.does);
  });

  // Nobody waits for a goal's turn, and a model that thinks first takes longer than a minute.
  it.each([['a minute in Chat', 60_000, {}, {}, 2], ['three in a goal', 180_000, GOAL.more, GOAL.over, 1]])('⛔ for %s at most, and the turn goes on without it', async (_name, ms, more, over, rounds) => {
    const { say, lists, turns, found } = setup(({ opts }) => new Promise((_, reject) => { opts!.signal!.addEventListener('abort', () => { reject(new Error('too late')); }, { once: true }); }), more);
    const limits: { ms: number; after: number; pass: () => void }[] = [];
    const spy = vi.spyOn(AbortSignal, 'timeout').mockImplementation((wait) => { const one = new AbortController(); limits.push({ ms: wait, after: turns.length, pass: () => { one.abort(); } }); return one.signal; });
    cleanups.push(() => { spy.mockRestore(); });
    const turn = say('Remind me before it is too late', over); await vi.waitFor(() => { expect(lists).toHaveLength(1); });
    // ⛔ Not `timeout_ms`, which each attempt at an answer gets anew. And it starts with the search, not with the turn.
    expect(limits).toMatchObject([{ ms, after: 1 }]); expect(lists[0]!.opts?.timeout_ms).toBeUndefined();
    limits[0]!.pass(); await turn;
    expect(found).toEqual([undefined]); expect(turns).toHaveLength(rounds);
  });

  it('in a goal too', async () => {
    const { say, found } = setup(async () => ({ packs: [ONE.name] }), GOAL.more); await say('Look at the goal.', GOAL.over);
    expect(found).toEqual([[ONE]]);
  });

  it('⛔ not in a scheduled conversation, which would read it again at each run with nobody there', async () => {
    const { say, lists, found } = setup(async () => ({ packs: [ONE.name] }));
    await say('What is new?', { scheduled_prompt: { schedule_id: 'every-morning', occurrence_at: 0, cron: '0 8 * * *' } as never });
    expect(found).toEqual([undefined]); expect(lists).toEqual([]);
  });

  it('⛔ stopped at once when its owner stops the turn', async () => {
    const { say, watch, lists, found } = setup(({ opts }) => new Promise((_, reject) => { opts!.signal!.addEventListener('abort', () => { reject(new Error('stopped')); }, { once: true }); }));
    const turn = say('Remind me before it is too late'); await vi.waitFor(() => { expect(lists).toHaveLength(1); });
    watch.cancel('s'); await turn;
    expect(found).toEqual([undefined]);
  });
});
