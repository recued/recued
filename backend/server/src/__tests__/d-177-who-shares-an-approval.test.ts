/** D-177 N.10 — when several changes share one approval, on the composed server: an AI app's key as the Contracts page
 *  issues it, its calls at the MCP door, the owner's answers through the notification block, and what was written.
 *
 *  Only what several runs of ONE recipe ask at the same step is shared, and only once the owner has answered "Ask me at
 *  each step". The coordinator's own tests hand it such changes, so they never say how rare they are: until 2026-12-27
 *  the documents spoke of "an AI app's approval" as if every one grew. */
import { opGrantEntry, type RecipeDefinition } from '@recued/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createAnswerInTheApp } from '../answer-in-the-app.js';
import { handleInboundTokenIssue } from '../chat-handler.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { closeComposedServers, composedServer } from './helpers/composed-server.js';

afterAll(closeComposedServers);

const ADD_A_NOTE = {
  recipe_id: 'add-a-note', version: 1, ttl: 0, chat_exposed: true,
  metadata: { name: 'Add a note', description: 'Adds one note.', author: 'owner', supported_platforms: [] },
  variables: { title: { type: 'string', label: 'Title' } }, prefetch_steps: [],
  steps: [{ id: 'add', op: 'core.work-entity.note.create', args: { title: '{{config.title}}', body: 'Held.' } }],
  output: { render: [], sidebar: [] },
} as unknown as RecipeDefinition;

const server = async () => {
  const { storage, app, collection, execution, ingress, asks } = await composedServer();
  // What the listeners add for a change made directly, a note's part of it.
  app.workEntityCrudDepsRef.current = { store: storage.workEntityStoreRef!, dispatchers: collection.workEntityDispatchers!,
    resolver: createWorkEntityResolver(storage.workEntityStoreRef!, {}) };
  storage.recipeStore.register(ADD_A_NOTE);
  const recipe_id = app.internalRegistryRef!.listByTier(2, { hidden: () => true }).find((entry) => entry.name.endsWith('/add-a-note'))!.name;
  const contract = execution.contractDefinitionStore!.mint({ minted_by: 'owner', display_name: 'Desk app', scope: {}, key_authority: 'contract' });
  for (const entry of ['primitive.work.create', 'primitive.recipe.run', 'data.note', opGrantEntry('core.work-entity.note.create')]) {
    execution.grantEntryStore!.set(contract.contract_id, entry, true, Date.now());
  }
  const { bearer_plaintext } = await handleInboundTokenIssue(app.chatDeps!,
    { label: 'Desk app', contract_id: contract.contract_id, grants: {}, concurrency_tier: 5, chat_mode: null });
  let calls = 0;
  /** The app's call, and the one approval it left waiting. */
  const held = async (name: string, args: Record<string, unknown>) => {
    const known = new Set(asks().map((ask) => ask.ask_id));
    const reply = await ingress.mcpHttpDeps!.dispatch({ jsonrpc: '2.0', id: ++calls, method: 'tools/call', params: { name, arguments: args } },
      bearer_plaintext) as { result?: { content?: Array<{ text?: string }> } };
    expect(reply.result?.content?.[0]?.text ?? JSON.stringify(reply)).toContain('awaiting_approval');
    const [ask, ...more] = asks().filter((each) => !known.has(each.ask_id));
    expect(more).toEqual([]);
    return ask!;
  };
  return {
    asks, answer: createAnswerInTheApp(execution.notificationBlock!),
    waiting: () => asks().map((ask) => ask.message.title).sort(),
    note: (title: string) => held('work_create', { kind: 'note', title, body: 'Held.' }),
    run: (title: string) => held('recipe_run', { recipe_id, config: { title } }),
    notes: () => (storage.db.prepare('SELECT title FROM data_note').all() as Array<{ title: string }>).map((row) => row.title).sort(),
  };
};

let s: Awaited<ReturnType<typeof server>>;
beforeAll(async () => { s = await server(); }, 60_000);

describe('two changes an AI app asks for within a minute', () => {
  it('made directly: an approval each, and an answer on one is about that one alone', async () => {
    const first = await s.note('Direct one'), second = await s.note('Direct two');
    expect(s.waiting()).toEqual(['Approve: Add a note', 'Approve: Add a note']);
    expect(await s.answer(first.ask_id, 'approve')).toBeUndefined();
    expect(s.notes()).toEqual(['Direct one']);
    expect(await s.answer(second.ask_id, 'approve')).toBeUndefined();
    expect(s.notes()).toEqual(['Direct one', 'Direct two']);
    expect(s.asks()).toEqual([]);
  });

  it('by one recipe run twice: a question each, about its own run', async () => {
    const first = await s.run('Run one'), second = await s.run('Run two');
    expect(s.waiting()).toEqual(['Run “Add a note”?', 'Run “Add a note”?']);
    await s.answer(second.ask_id, 'run_once');
    expect(s.notes()).toContain('Run two');
    expect(s.notes()).not.toContain('Run one');
    await s.answer(first.ask_id, 'run_no');
    expect(s.asks()).toEqual([]);
  });

  it('by those runs once each is to ask at each step: one approval for both, and the one before it no longer counts', async () => {
    await s.answer((await s.run('Step one')).ask_id, 'run_each_step');
    const [older] = s.asks();
    expect(s.waiting()).toEqual(['Approve: Add a note']);
    await s.answer((await s.run('Step two')).ask_id, 'run_each_step');
    expect(s.waiting()).toEqual(['Approve: Add a note, 2 actions']);
    expect(await s.answer(older!.ask_id, 'approve')).toContain('A newer approval has replaced this one');
    expect(s.notes()).not.toContain('Step one');
    expect(await s.answer(s.asks()[0]!.ask_id, 'approve')).toBeUndefined();
    expect(s.notes()).toEqual(expect.arrayContaining(['Step one', 'Step two']));
    expect(s.asks()).toEqual([]);
  });
});
