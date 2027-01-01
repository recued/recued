/** D-419 — `goals.*` as the app calls them, over the real service and its real store: who may call, what each takes, and a
 *  goal from the day it is set to the day it is deleted. */
import { GOAL_END_TOOL, GOAL_KEEP_TOOL, SERVER_RPC_METHODS, type GoalDraft } from '@recued/contracts';
import type { PendingAsk } from '@recued/notification';
import { describe, expect, it } from 'vitest';

import { world } from '../goals/__tests__/goal-world.js';
import { makeGoalsHandlers } from '../goals-handler.js';
import { handlePendingAsks } from '../history-handler.js';

const token = { token_id: 'token-1', client_kind: 'webclient', revoked_at: null, metadata: { instance_id: 'webclient' } };
const paired = { client_token_id: 'token-1', instance_id: 'webclient', client_kind: 'webclient' } as never;
const id = 'goal_00001';
const DRAFT: GoalDraft = { words: 'Sign ten clients', number: { kind: 'owner', question: 'How many have signed?', answer: 'number', ask_on: [1] },
  target: { value: 10, way: 'up' }, target_on: '2027-01-31', automations: [] };

const boot = (clientToken: unknown = token) => {
  let now = Date.parse('2027-01-01T09:00:00Z');
  const goal = world({ now: () => { now += 1_000; return now; } });
  return { ...goal, ...makeGoalsHandlers({ goals: goal.service, clientTokens: { get: (one: string) => (one === 'token-1' ? clientToken : null) } as never }) };
};

describe('goals.* — the paired owner\'s only', () => {
  it('⛔ refuses every method to a Bridge, a revoked or unknown client, another device\'s token and no token at all', async () => {
    const { handlers, methods } = boot();
    expect([...methods].sort()).toEqual(SERVER_RPC_METHODS.filter((method) => method.startsWith('goals.')).sort());
    for (const method of methods) {
      for (const client of [
        { client_token_id: 'token-1', instance_id: 'webclient', client_kind: 'bridge' }, { client_token_id: 'token-2', instance_id: 'webclient', client_kind: 'webclient' },
        { client_token_id: 'token-1', instance_id: 'another', client_kind: 'webclient' }, { instance_id: 'webclient', client_kind: 'webclient' }, {},
      ]) await expect(handlers[method]({} as never, client as never), method).rejects.toMatchObject({ code: 'unauthorized' });
      await expect(boot({ ...token, revoked_at: 1 }).handlers[method]({} as never, paired), method).rejects.toMatchObject({ code: 'unauthorized' });
      await expect(makeGoalsHandlers(undefined).handlers[method]({} as never, paired), method).rejects.toMatchObject({ code: 'not_configured' });
    }
  });

  it('sets, starts, answers, reads, ends and deletes one', async () => {
    const { handlers: call } = boot();
    const { goal } = await call['goals.save']({ goal_id: id, revision: null, draft: DRAFT }, paired);
    expect(goal).toMatchObject({ goal_id: id, state: 'draft', revision: 1, words: DRAFT.words });
    // It is asked for a new count, and an answer of its owner's has no first day.
    await expect(call['goals.start']({ goal_id: id, revision: 1, value: 3, count_from: '2027-01-01' }, paired)).rejects.toMatchObject({ code: 'conflict' });
    expect((await call['goals.start']({ goal_id: id, revision: 1, value: 3 }, paired)).goal).toMatchObject({ state: 'running', revision: 2 });
    expect((await call['goals.answer']({ goal_id: id, value: 4 }, paired)).page).toMatchObject({ standing: { now: { value: 4 } } });
    expect((await call['goals.list']({}, paired)).goals).toEqual([expect.objectContaining({ goal: expect.objectContaining({ goal_id: id }), waiting: { count: 0 } })]);
    const { page } = await call['goals.get']({ goal_id: id }, paired);
    expect(page.trail.map((entry) => entry.text)).toEqual(['How many have signed? From 3 to 4.', 'You started it. 3 on 1 January, to 10 by 31 January.', 'You set this goal.']);
    expect((await call['goals.trail']({ goal_id: id, before: page.trail[1]!.entry_id }, paired)).trail.map((entry) => entry.text)).toEqual(['You set this goal.']);
    expect((await call['goals.end']({ goal_id: id, revision: 2 }, paired)).goal).toMatchObject({ state: 'ended', ended_why: 'owner' });
    expect(await call['goals.delete']({ goal_id: id }, paired)).toEqual({ deleted: true });
    expect(await call['goals.delete']({ goal_id: id }, paired)).toEqual({ deleted: false });
    await expect(call['goals.get']({ goal_id: id }, paired)).rejects.toMatchObject({ code: 'not_found' });
  });

  it('pauses its own work and lets it go on, says whether it goes on today, and deletes one of its results', async () => {
    const { handlers: call, state, tick } = boot();
    state.turn = async (_turn, tool) => {
      await tool(GOAL_KEEP_TOOL, { title: 'Ten studios to write to', text: '- Acme' });
      await tool(GOAL_END_TOOL, { next: 'work', then: 'Write to the first' });
    };
    await call['goals.save']({ goal_id: id, revision: null, draft: { ...DRAFT, work: { uses: { kinds: [], packs: [] }, quota: { turns: 1, past: 'ask' } } } }, paired);
    await call['goals.start']({ goal_id: id, revision: 1, value: 3 }, paired); await tick();
    const { page } = await call['goals.get']({ goal_id: id }, paired);
    expect(page.work).toMatchObject({ held_back: 'quota', turns_today: 1, results: [{ title: 'Ten studios to write to' }] });

    // "Go on today", from the page: its question elsewhere is closed.
    state.turn = async (_turn, tool) => { await tool(GOAL_END_TOOL, { next: 'wait', then: 'See who answered' }); };
    await call['goals.go_on']({ goal_id: id, yes: true }, paired); await tick();
    expect(state.turns).toHaveLength(2); expect(state.goOn).toEqual([]);

    // What only its owner knows starts a turn for it.
    const { page: told } = await call['goals.tell']({ goal_id: id, text: 'The studio on Main Street has closed' }, paired); await tick();
    expect(told.trail.filter((entry) => entry.kind === 'told').map((entry) => entry.text)).toEqual(['You told it: “The studio on Main Street has closed”']);

    const { goal } = await call['goals.pause']({ goal_id: id, revision: 2, paused: true }, paired);
    expect(goal).toMatchObject({ paused: { by: 'owner' }, revision: 3 });
    // Pressed on a page that was open before: the goal changed since.
    await expect(call['goals.pause']({ goal_id: id, revision: 2, paused: true }, paired)).rejects.toMatchObject({ code: 'conflict' });
    expect((await call['goals.pause']({ goal_id: id, revision: 3, paused: false }, paired)).goal.paused).toBeUndefined();

    const { result_id } = page.work!.results[0]!;
    expect(await call['goals.remove_result']({ goal_id: id, result_id }, paired)).toEqual({ removed: true });
    expect(await call['goals.remove_result']({ goal_id: id, result_id }, paired)).toEqual({ removed: false });
    expect((await call['goals.get']({ goal_id: id }, paired)).page.work!.results).toEqual([]);
  });

  it('an automation its suggestion switched on: kept or switched off once the goal is over, not before and not twice', async () => {
    const { handlers: call, owned, store, state } = boot(); const automation = 'dish:dsh_a'; const said = (keep: boolean) => call['goals.keep_automation']({ goal_id: id, automation, keep }, paired);
    owned.has('remind', 'Remind clients'); owned.owns('dsh_a', 'remind'); state.automations[automation] = { name: 'Remind clients', on: true, stuck: [], waiting: [] };
    await call['goals.save']({ goal_id: id, revision: null, draft: { ...DRAFT, automations: [{ ref: { kind: 'dish', dish_id: 'dsh_a' }, counts: { kind: 'all' } }] } }, paired);
    await call['goals.start']({ goal_id: id, revision: 1, value: 3 }, paired);
    const goal = store.get(id)!; store.save({ ...goal, automations: goal.automations.map((link) => ({ ...link, switched_on_by_goal: true as const })), revision: 3 }, 2, { at: goal.updated_at });
    await expect(said(false)).rejects.toMatchObject({ code: 'conflict' }); expect(owned.state.dishes[0]!.enabled).toBe(true);
    await call['goals.end']({ goal_id: id, revision: 3 }, paired); const { page } = await said(false);
    expect([owned.state.dishes[0]!.enabled, page.trail[0]!.text]).toEqual([false, 'You switched off “Remind clients”.']); expect(page.goal.automations).toEqual([expect.not.objectContaining({ switched_on_by_goal: true })]);
    await expect(said(true)).rejects.toMatchObject({ code: 'conflict' });
  });

  it('⛔ takes only the fields each names, and only what they may hold', async () => {
    const { handlers } = boot();
    const call = handlers as unknown as Record<string, (raw: unknown, client: never) => Promise<unknown>>;
    for (const [method, raw] of [
      ['goals.list', { all: true }], ['goals.get', {}], ['goals.get', { goal_id: '../../etc' }], ['goals.get', { goal_id: 'short' }], ['goals.get', [id]],
      ['goals.trail', { goal_id: id }], ['goals.trail', { goal_id: id, before: 'x'.repeat(101) }], ['goals.choices', { of: 1 }],
      ['goals.try_number', { number: DRAFT.number, target_on: '31/01/2027' }], ['goals.try_number', { number: DRAFT.number, target_on: '2027-01-31' }],
      ['goals.save', { goal_id: id, revision: 0, draft: DRAFT }], ['goals.save', { goal_id: id, draft: DRAFT }], ['goals.save', { goal_id: id, revision: null, draft: DRAFT, state: 'running' }],
      ['goals.save', { goal_id: id, revision: null, draft: DRAFT, value: '3' }], ['goals.save', { goal_id: id, revision: null, draft: { ...DRAFT, state: 'running' } }],
      ['goals.start', { goal_id: id }], ['goals.start', { goal_id: id, revision: 1.5 }], ['goals.start', { goal_id: id, revision: 1, count_from: '1 January' }], ['goals.start', { goal_id: id, revision: 1, count_from: 20270101 }], ['goals.end', { goal_id: id, revision: '1' }],
      ['goals.answer', { goal_id: id, value: 'six' }], ['goals.answer', { goal_id: id, value: Number.NaN }],
      ['goals.pause', { goal_id: id, revision: 1 }], ['goals.pause', { goal_id: id, revision: 1, paused: 'yes' }], ['goals.go_on', { goal_id: id }], ['goals.go_on', { goal_id: id, yes: 1 }],
      ['goals.tell', { goal_id: id }], ['goals.tell', { goal_id: id, text: 1 }], ['goals.tell', { goal_id: id, text: 'x', at: 1 }], ['goals.tell', { text: 'x' }],
      ['goals.keep_automation', { goal_id: id, automation: 'dish:a' }], ['goals.keep_automation', { goal_id: id, automation: 'dish:a', keep: 'yes' }], ['goals.keep_automation', { goal_id: id, automation: '', keep: true }],
      ['goals.keep_automation', { goal_id: id, automation: 'x'.repeat(201), keep: true }], ['goals.keep_automation', { goal_id: id, automation: 'dish:a', keep: true, all: true }],
      ['goals.remove_result', { goal_id: id }], ['goals.remove_result', { goal_id: id, result_id: '' }], ['goals.remove_result', { goal_id: id, result_id: 'x'.repeat(101) }],
    ] as const) await expect(call[method]!(raw, paired), `${method} ${JSON.stringify(raw)}`).rejects.toMatchObject({ code: 'bad_request' });
    expect((await handlers['goals.list']({}, paired)).goals).toEqual([]);
  });
});

describe('notification.pending_asks — the goals an approval serves', () => {
  it('⛔ is on the ask it can be read for, and costs the others nothing', async () => {
    const ask = (ask_id: string) => ({ ask_id, status: 'open', message: { text: 'Send it?' }, options: [], handler_kind: 'preflight', handler_payload: {}, created_at: 1 }) as unknown as PendingAsk;
    const { asks } = await handlePendingAsks({
      listOpenAsks: async () => [ask('a1'), ask('a2'), ask('a3')],
      goalsOfAsk: async (one) => { if (one.ask_id === 'a2') throw new Error('no'); return one.ask_id === 'a1' ? [{ goal_id: id, words: DRAFT.words }] : []; },
    });
    expect(Object.fromEntries(asks.map((one) => [one.ask_id, one.goals]))).toEqual({ a1: [{ goal_id: id, words: DRAFT.words }], a2: undefined, a3: undefined });
  });
});
