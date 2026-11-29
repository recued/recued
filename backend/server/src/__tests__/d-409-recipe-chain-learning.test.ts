/** D-409 slice 3 — the learner widened: a run the owner starts by hand, and the owner's automation, learn from the
 *  asks the owner answers, per address.
 *
 *  The owner (2026-11-28): a run started by hand, *"writes can be ask with 3 learns"*; *"The pin is per address"*;
 *  and a pre-approval *"never happened before … it was unattended"*, so it teaches nothing.
 *
 *  Driven, not read: a recipe whose AI step writes the reply (only `executeLLM` is mocked), the bundled `mail-send`,
 *  the real commit gateway, the real notification block and answer path, the real resumer, and the real chain
 *  stores. The round trip is the point: what the gate matches is what the hold recorded when the owner approved the
 *  same send. Only the delivery is recorded instead of sent. */

import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import {
  CHAIN_RECIPIENT_PIN,
  type Checkpoint, type Commit, type ExecutionSource, type IngredientManifest, type RecipeDefinition,
} from '@recued/contracts';
import { registerPreflightHandler } from '@recued/gateway';
import type { LLMConfig } from '@recued/llm';
import {
  createAuditLogStore, createCommitStore, createInMemoryCollection,
  type ActivityEntry, type AuditEntry, type AuditLogStore, type CheckpointStore,
} from '@recued/storage';
import {
  createAskStore, createNotificationBlock, createNotificationSettingsStore, createUiChannel,
  type NotificationSettings, type PendingAsk,
} from '@recued/notification';

const llmMocks = vi.hoisted(() => ({
  createDefaultRegistry: vi.fn(() => ({ tag: 'adapter-registry' })),
  createQuotaTracker: vi.fn(() => ({ tag: 'quota' })),
  executeLLM: vi.fn(async () => ({ result: 'Two years at the same rent works for me. Thank you!' })),
}));
vi.mock('@recued/llm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@recued/llm')>();
  return {
    ...actual,
    createDefaultRegistry: llmMocks.createDefaultRegistry,
    createQuotaTracker: llmMocks.createQuotaTracker,
    executeLLM: llmMocks.executeLLM,
  };
});

import { handleExecute, type ExecuteHandlerDeps } from '../execute-handler.js';
import { createManifestRegistry } from '../manifest-loader.js';
import { createPreflightResumer } from '../preflight-resumer.js';
import { createRecipeStore } from '../recipe-store.js';
import { createChainEvidenceStore } from '../storage/chain-evidence-store.js';
import { createChainRuleStore } from '../storage/chain-rule-store.js';

const DAY = 86_400_000;
// Far from today, so a gate or learner that read the real clock would judge the rule expired.
const START = Date.parse('2025-03-03T09:00:00Z');
const RECIPE_ID = 'reply-to-the-landlord';

/** An AI step the adapter dispatches (`author` non-kernel, so it routes by `kind: 'ai'`). */
const aiManifest = {
  slug: 'ai-summarize', name: 'ai-summarize', description: 'Test ai-summarize manifest', author: 'recued-core',
  kind: 'ai', risk_tier: 'read', version: 1, category: 'ai', input: {}, output: { result: 'result' },
} as unknown as IngredientManifest;

/** The AI writes the reply; who it goes to, and the email it answers, are the run's. */
const RECIPE = {
  recipe_id: RECIPE_ID, version: 1, ttl: 60,
  metadata: { name: 'Reply to the landlord', description: 'D-409 slice 3 fixture', author: 'test', supported_platforms: ['test'], tags: ['test'] },
  variables: {
    to: { label: 'To', type: 'array', default: [] },
    cc: { label: 'Cc', type: 'array', default: [] },
    in_reply_to: { label: 'In reply to', type: 'string', default: '' },
  },
  prefetch_steps: [],
  steps: [
    { id: 'draft', ingredient: 'ai-summarize', input: { 'llm.data': 'Anna asks whether we renew the lease for two years.' } },
    { id: 'send', op: 'core.mail.send', args: {
      sender_mail_instance: 'recueddev', to: '{{config.to}}', cc: '{{config.cc}}', subject: 'Re: Lease renewal',
      body: '{{step.draft.result}}', body_format: 'text', in_reply_to: '{{config.in_reply_to}}',
    } },
  ],
  output: { sidebar: [] },
} as unknown as RecipeDefinition;

/** The owner at their own keyboard (`ownerRunByHand`). */
const BY_HAND: ExecutionSource = { channel: 'user', actor: 'user_self', user_id: 'owner-1', client_token_id: 'client-1' };
/** The owner's automation: an auto-run's tick (`ownerAutomation`). */
const AUTOMATION: ExecutionSource = { channel: 'reactive', actor: 'system', event_kind: 'auto_run_tick', source_recipe: RECIPE_ID };

const server = () => {
  let clock = START;
  const now = () => clock;
  const askStore = createAskStore(createInMemoryCollection<PendingAsk>());
  const block = createNotificationBlock({
    askStore,
    channels: [createUiChannel({ busSink: () => undefined })],
    settingsStore: createNotificationSettingsStore(createInMemoryCollection<NotificationSettings>()),
  });
  const rows = new Map<string, Checkpoint>();
  const checkpoints = {
    write: vi.fn(async (c: Checkpoint) => { rows.set(c.checkpoint_id, c); }),
    get: vi.fn(async (id: string) => rows.get(id) ?? null),
    delete: vi.fn(async (id: string) => { rows.delete(id); }),
    listByRun: vi.fn(async (r: string) => [...rows.values()].filter((c) => c.run_id === r)),
    list: vi.fn(async () => [...rows.values()]),
    size: vi.fn(async () => rows.size),
  } as unknown as CheckpointStore;
  const auditLog = createAuditLogStore(
    createInMemoryCollection<AuditEntry>(), createInMemoryCollection<ActivityEntry>(),
  ) as AuditLogStore;
  const recipeStore = createRecipeStore('/nonexistent');
  recipeStore.register(RECIPE);
  const manifests = createManifestRegistry();
  manifests.register(aiManifest);
  const db = new Database(':memory:');
  const chainEvidence = createChainEvidenceStore(db);
  const chainRules = createChainRuleStore(db, chainEvidence);
  // What the owner is told: the block's own notices, read as they go out.
  // As the server composes it, a held call may join a batch ask; a batch of one falls back to its own ask here, so
  // the drive can answer it, and the test can see which holds tried to batch.
  const registerHold = vi.fn(async () => ({ kind: 'fallback' as const }));
  const notices: string[] = [];
  const notify = block.notify.bind(block);
  block.notify = async (notice) => {
    notices.push(`${notice.title} | ${notice.text}`);
    return notify(notice);
  };
  const sent: string[][] = [];
  const deps = {
    recipeStore,
    executorConfig: {
      manifests,
      kernelDispatchers: {
        mailSend: async (input: { to: string[]; cc?: string[] }) => {
          sent.push([...input.to, ...(input.cc ?? [])]);
          return { source_id: 'src', message_id: `m${sent.length}`, sent_at: clock, _id: null, _collection: 'data.mail' as const };
        },
      },
      llmConfig: { slot_1: { provider: 'openai', model: 'gpt-4.1-mini' } } as unknown as LLMConfig,
    },
    baseVault: {},
    instanceId: 'd409-recipe-chains',
    auditLog,
    checkpointStore: checkpoints,
    preflightNotifier: block,
    commitStore: createCommitStore(createInMemoryCollection<Commit>()),
    listSendCapableMailboxes: () => [{ name: 'recueddev', address: 'recued.dev@gmail.com', provider: 'Gmail' }],
    chainEvidence,
    chainRules,
    batchApprovals: { registerHold },
    now,
  } as unknown as ExecuteHandlerDeps;
  registerPreflightHandler(block, {
    checkpointStore: checkpoints,
    resumer: createPreflightResumer({ getExecuteDeps: () => deps, auditLog }),
  });

  let replies = 0;
  /** One run of the recipe, answering a new email each time; the ask it raised, if any. */
  const run = async (to: readonly string[], opts: { cc?: readonly string[]; source?: ExecutionSource } = {}) => {
    replies += 1;
    const source = opts.source ?? BY_HAND;
    const before = (await askStore.listByStatus('open')).length;
    await handleExecute(deps, {
      recipe_id: RECIPE_ID,
      config: { to: [...to], cc: [...(opts.cc ?? [])], in_reply_to: `<landlord-${String(replies)}@mail.example.com>` },
      trigger_source: source === BY_HAND ? 'manual' : 'auto_run',
      execution_source: source,
    } as never);
    const open = await askStore.listByStatus('open');
    return open.length > before ? open.at(-1) : undefined;
  };
  const answer = async (pending: PendingAsk, option: 'approve' | 'deny' | 'allow_learned') => {
    const before = sent.length;
    await block.submitAnswer({ ask_id: pending.ask_id, option, via: 'ui' });
    if (option !== 'deny') await vi.waitFor(() => expect(sent.length).toBe(before + 1));
  };
  /** `n` runs to `to`, each held and approved, a day apart. */
  const approved = async (n: number, to: readonly string[], opts: { cc?: readonly string[]; source?: ExecutionSource } = {}) => {
    for (let i = 0; i < n; i += 1) {
      const held = await run(to, opts);
      expect(held, `run ${String(i + 1)} to ${to.join(', ')} asks`).toBeDefined();
      await answer(held!, 'approve');
      clock += DAY;
    }
  };
  const used = async () => (await auditLog.listActivities()).filter((row) => row.action === 'chain_rule_used');
  return { run, answer, approved, sent, notices, chainRules, used, now, registerHold, tick: (ms: number) => { clock += ms; } };
};

/** Each suggested call as its pins (the address it reaches, and its sender), by address: a rule lists its calls by
 *  their hashes. */
const pinsOf = (views: ReadonlyArray<{ signature?: { pins: Readonly<Record<string, readonly string[]>> } }>) =>
  views.map((view) => view.signature?.pins)
    .sort((a, b) => String(a?.[CHAIN_RECIPIENT_PIN]).localeCompare(String(b?.[CHAIN_RECIPIENT_PIN])));

describe('D-409 slice 3 — a run by hand learns its AI-written reply, per address', () => {
  it('three approved replies to Ann and Ben, each to another email: one rule, a line for each of them', async () => {
    const s = server();
    await s.approved(3, ['ann@example.com', 'ben@example.com']);
    const [suggestion, ...more] = await s.chainRules.listSuggestions(s.now());
    expect(more).toEqual([]);
    expect(suggestion!.recipe).toEqual({ recipe_id: RECIPE_ID, started: 'by_hand' });
    expect(suggestion!.words).toBe('Reply to the landlord');
    // ⛔ The email it answered (a new one each time) is not pinned: it says nothing of whom the reply reaches.
    expect(pinsOf(suggestion!.members)).toEqual([
      { [CHAIN_RECIPIENT_PIN]: ['ann@example.com'], sender_mail_instance: ['recueddev'] },
      { [CHAIN_RECIPIENT_PIN]: ['ben@example.com'], sender_mail_instance: ['recueddev'] },
    ]);
    expect(suggestion!.evidence.occasions).toBe(3);
    // Offered, never silent: the owner is told once, in the recipe's words.
    expect(s.notices).toEqual([expect.stringContaining('When you run "Reply to the landlord" yourself')]);
  });

  it('two approvals are not three: nothing is offered, and the third run still asks', async () => {
    const s = server();
    await s.approved(2, ['ann@example.com']);
    expect(await s.chainRules.listSuggestions(s.now())).toEqual([]);
    expect(await s.run(['ann@example.com'])).toBeDefined();
  });

  it('accepted: fewer of the same people go without asking; anyone new asks', async () => {
    const s = server();
    await s.approved(3, ['ann@example.com', 'ben@example.com']);
    const [suggestion] = await s.chainRules.listSuggestions(s.now());
    const { rule } = await s.chainRules.accept(suggestion!.key_hash, {}, s.now());

    // Ben alone, answering yet another email: covered.
    expect(await s.run(['ben@example.com'])).toBeUndefined();
    expect(s.sent.at(-1)).toEqual(['ben@example.com']);
    // Ann and Ben again: covered, one use.
    expect(await s.run(['ann@example.com', 'ben@example.com'])).toBeUndefined();
    expect((await s.used()).map((row) => JSON.parse(row.detail!).uses_remaining)).toEqual([99, 98]);

    // ⛔ Ann with Carol in Cc: Carol is new, so it asks. Carol alone asks too.
    const withCarol = await s.run(['ann@example.com'], { cc: ['carol@example.com'] });
    expect(withCarol).toBeDefined();
    await s.answer(withCarol!, 'deny');
    const carol = await s.run(['carol@example.com']);
    expect(carol).toBeDefined();
    await s.answer(carol!, 'deny');
    expect(s.sent).toHaveLength(3 + 2);
    expect((await s.used()).map((row) => JSON.parse(row.detail!).rule_id)).toEqual([rule.rule_id, rule.rule_id]);
  });

  it('a refusal starts the count again, as in the owner\'s chats', async () => {
    const s = server();
    await s.approved(2, ['ann@example.com']);
    const refused = await s.run(['ann@example.com']);
    await s.answer(refused!, 'deny');
    s.tick(DAY);
    await s.approved(2, ['ann@example.com']);
    expect(await s.chainRules.listSuggestions(s.now())).toEqual([]);
    await s.approved(1, ['ann@example.com']);
    expect(await s.chainRules.listSuggestions(s.now())).toHaveLength(1);
  });
});

describe('D-409 slice 3 — the owner\'s automation learns apart from runs by hand', () => {
  it('a rule from runs by hand does not let the automation send; its own three approvals offer its own rule', async () => {
    const s = server();
    await s.approved(3, ['ann@example.com']);
    const [byHand] = await s.chainRules.listSuggestions(s.now());
    await s.chainRules.accept(byHand!.key_hash, {}, s.now());

    // The auto-run's reply to Ann still asks: its runs are not the owner's hand.
    const automated = await s.run(['ann@example.com'], { source: AUTOMATION });
    expect(automated).toBeDefined();
    await s.answer(automated!, 'approve');
    s.tick(DAY);
    await s.approved(2, ['ann@example.com'], { source: AUTOMATION });
    const suggestions = await s.chainRules.listSuggestions(s.now());
    expect(suggestions.map((row) => row.recipe)).toEqual([{ recipe_id: RECIPE_ID, started: 'reactive' }]);
    expect(suggestions[0]!.key_hash).not.toBe(byHand!.key_hash);
    expect(s.notices.at(-1)).toContain('When "Reply to the landlord" runs by itself');
  });

  it('⛔ a write nobody was asked about teaches nothing: the rule\'s own let-throughs add no evidence', async () => {
    const s = server();
    await s.approved(3, ['ann@example.com']);
    const [suggestion] = await s.chainRules.listSuggestions(s.now());
    await s.chainRules.accept(suggestion!.key_hash, {}, s.now());
    for (let i = 0; i < 3; i += 1) {
      expect(await s.run(['ann@example.com'])).toBeUndefined();
      s.tick(DAY);
    }
    // Still the three asked runs: the three it let through were never asked about.
    const rule = (await s.chainRules.listRules(s.now()))[0]!;
    expect(rule.uses_remaining).toBe(97);
    expect((await s.chainRules.listSuggestions(s.now()))).toEqual([]);
  });
});

describe('D-409 ruling 16 — once learned, the ask itself offers "Always allow (30 days / 100 uses)"', () => {
  const offered = (pending: PendingAsk | undefined) => pending?.options.map((option) => option.id) ?? [];

  it('not before three; then beside Approve, saying what it lets happen and that anyone new still asks', async () => {
    const s = server();
    await s.approved(2, ['ann@example.com']);
    const third = await s.run(['ann@example.com']);
    expect(offered(third)).not.toContain('allow_learned');
    await s.answer(third!, 'approve');
    s.tick(DAY);
    const before = s.registerHold.mock.calls.length;
    const fourth = await s.run(['ann@example.com']);
    expect(fourth?.options.find((option) => option.id === 'allow_learned')?.label).toBe('Always allow (30 days / 100 uses)');
    // ⛔ It asks on its own, never in a batch ask, which offers no "Always allow" (found live, slice 5): the first three
    // tried to batch, this one did not.
    expect(before).toBe(3);
    expect(s.registerHold.mock.calls.length).toBe(before);
    expect(fourth?.message.text).toContain('“Always allow (30 days / 100 uses)” lets "Reply to the landlord" make this change without '
      + 'asking when you run it yourself, for up to 30 days or 100 times: you said yes to it in three runs. Only to these people: '
      + 'anyone new still asks. End it under Contracts.');
  });

  it('⛔ pressed, it sends this one and makes a rule for exactly its people: Ann goes on her own after, Ben still asks', async () => {
    const s = server();
    await s.approved(3, ['ann@example.com', 'ben@example.com']);
    const toAnn = await s.run(['ann@example.com']);
    expect(offered(toAnn)).toContain('allow_learned');
    await s.answer(toAnn!, 'allow_learned');
    const [rule, ...more] = await s.chainRules.listRules(s.now());
    expect(more).toEqual([]);
    expect(rule!.members.map((view) => view.signature?.pins[CHAIN_RECIPIENT_PIN])).toEqual([['ann@example.com']]);
    expect([rule!.max_uses, rule!.uses_remaining, rule!.expires_at - s.now()]).toEqual([100, 100, 30 * DAY]);
    // Ann now goes without asking; Ben, learned but not taken, still asks, and Contracts still offers him.
    expect(await s.run(['ann@example.com'])).toBeUndefined();
    const toBen = await s.run(['ben@example.com']);
    expect(toBen).toBeDefined();
    expect(offered(toBen)).toContain('allow_learned');
    const [suggestion] = await s.chainRules.listSuggestions(s.now());
    expect(suggestion?.rule_id).toBe(rule!.rule_id);
  });

  it('never for someone new, never for the automation from a run by hand\'s learning', async () => {
    const s = server();
    await s.approved(3, ['ann@example.com']);
    expect(offered(await s.run(['carol@example.com']))).not.toContain('allow_learned');
    expect(offered(await s.run(['ann@example.com'], { source: AUTOMATION }))).not.toContain('allow_learned');
  });
});
