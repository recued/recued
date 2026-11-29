/** D-409 slice 1 — a write an AI step decides asks, in a run the owner starts by hand.
 *
 *  The owner (2026-11-28): *"we are gating two things: AI and outside actions"*. The owner's run from the app
 *  takes the `admin` ceiling, where a `write` relaxes; a write an AI step's output reaches now takes the AI's
 *  ceiling, `read`, when it goes to someone else, or when the AI picks which record it acts on.
 *
 *  Driven through the real `handleExecute`, the real gateway and the real gate: the AI step is an `ai-summarize`
 *  call the LLM adapter really dispatches (only `executeLLM` is mocked, as in `d-172-p5-fileref-gate.test.ts`), and
 *  the writes are the kernel's own `mail-send` (reaches others) and `contact-upsert` (only the owner sees it).
 *  Every case that holds is paired with one of the same shape that must not, and each hold is read where the
 *  system reads it, the checkpoint's `gated_step_id`, on both per-call paths (the commit gateway and its fallback
 *  twin when commit storage is off). */
import { describe, expect, it, vi } from 'vitest';
import {
  type Commit,
  type ExecutionSource,
  type IngredientManifest,
  type RecipeDefinition,
} from '@recued/contracts';
import {
  createAuditLogStore,
  createCommitStore,
  createInMemoryCollection,
  type ActivityEntry,
  type AuditEntry,
} from '@recued/storage';
import type { KernelDispatchers } from '@recued/ingredients';
import type { LLMConfig } from '@recued/llm';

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
import { createRecipeStore } from '../recipe-store.js';
import { classifyRecipeAsks } from '../recipe-asks-owner.js';
import { recipeStepWrites } from '../trigger-preapproval-ops.js';
import { heldCallDetailRows } from '../ask-card-held-op-details.js';
import type { Checkpoint } from '@recued/contracts';
import { TRIGGER_PREAPPROVAL_AI_NOTE } from '@recued/contracts';
import { ASK_MESSAGE_TEXT_BUDGET, buildPreflightAsk } from '@recued/gateway';
import { TELEGRAM_TEXT_BUDGET } from '@recued/transport';

/** The owner at their own keyboard: contract-free `user_self`, the `admin` ceiling. */
const ownerSource: ExecutionSource = { channel: 'user', actor: 'user_self', user_id: 'owner-1', client_token_id: 'client-1' };

/** An AI step the adapter dispatches (`author` non-kernel, so it routes by `kind: 'ai'`). */
const aiManifest = {
  slug: 'ai-summarize', name: 'ai-summarize', description: 'Test ai-summarize manifest', author: 'recued-core',
  kind: 'ai', risk_tier: 'read', version: 1, category: 'ai', input: {}, output: { result: 'result' },
} as unknown as IngredientManifest;
/** `core.mail.send`'s backing ingredient: a send reaches others. */
const mailSendManifest = {
  slug: 'mail-send', name: 'mail-send', description: 'Test mail-send manifest', author: 'recued', kind: 'storage',
  risk_tier: 'write', version: 1, category: 'action', input: {}, output: { message_id: 'message_id' },
} as unknown as IngredientManifest;
/** `core.contact.upsert`'s backing ingredient: a contact in Recued only the owner sees. */
const contactManifest = {
  slug: 'contact-upsert', name: 'contact-upsert', description: 'Test contact-upsert manifest', author: 'recued',
  kind: 'storage', risk_tier: 'write', version: 1, category: 'data', input: {}, output: { contact: 'contact' },
} as unknown as IngredientManifest;

const draft = { id: 'draft', ingredient: 'ai-summarize', input: { 'llm.data': 'Anna asks whether we renew the lease for two years.' } };
const send = (body: string) => ({ id: 'send', ingredient: 'mail-send', input: {
  sender_mail_instance: 'work', to: ['anna@example.com'], subject: 'Re: Lease renewal', body,
} });
const contact = (email: string, display_name: string) => ({ id: 'contact', ingredient: 'contact-upsert', input: { email, display_name } });

const recipeOf = (recipe_id: string, steps: unknown[]): RecipeDefinition => ({
  recipe_id, version: 1, ttl: 60,
  metadata: { name: recipe_id, description: 'D-409 fixture', author: 'test', supported_platforms: ['test'], tags: ['test'] },
  variables: {}, prefetch_steps: [], steps, output: { sidebar: [] },
} as unknown as RecipeDefinition);

const RECIPES = [
  recipeOf('ai-writes-the-reply', [draft, send('{{step.draft.result}}')]),
  recipeOf('ai-present-reply-fixed', [draft, send('Two years works for me.')]),
  recipeOf('reply-fixed-no-ai', [send('Two years works for me.')]),
  recipeOf('ai-names-the-contact', [draft, contact('anna@example.com', '{{step.draft.result}}')]),
  recipeOf('ai-picks-the-contact', [draft, contact('{{step.draft.result}}', 'Anna')]),
  recipeOf('ai-reply-after-a-fixed-write', [draft, contact('anna@example.com', 'Anna'), send('{{step.draft.result}}')]),
  recipeOf('contact-fixed-no-ai', [contact('anna@example.com', 'Anna')]),
];

const harness = (withCommitStore = true) => {
  const registry = createManifestRegistry('/nonexistent');
  for (const manifest of [aiManifest, mailSendManifest, contactManifest]) registry.register(manifest);
  const recipeStore = createRecipeStore('/nonexistent');
  for (const recipe of RECIPES) recipeStore.register(recipe);
  const mailSend = vi.fn(async () => ({ source_id: 'srcid', message_id: '<msgid@example.com>', sent_at: 1_700_000_000_000,
    _id: null, _collection: 'data.mail' as const }));
  const contactUpsert = vi.fn(async () => ({ contact: { email: 'anna@example.com' } }));
  const checkpoints: Array<{ gated_step_id?: string; step_state?: Record<string, unknown> }> = [];
  const deps: ExecuteHandlerDeps = {
    recipeStore,
    executorConfig: {
      manifests: registry,
      kernelDispatchers: { mailSend, contactUpsert } as unknown as KernelDispatchers,
      llmConfig: { slot_1: { provider: 'openai', model: 'gpt-4.1-mini' } } as unknown as LLMConfig,
    },
    baseVault: {},
    instanceId: 'server-test-d409',
    ...(withCommitStore ? { commitStore: createCommitStore(createInMemoryCollection<Commit>()) } : {}),
    checkpointStore: {
      write: vi.fn(async (cp: { gated_step_id?: string }) => { checkpoints.push(cp); }),
    } as unknown as ExecuteHandlerDeps['checkpointStore'],
    auditLog: createAuditLogStore(createInMemoryCollection<AuditEntry>(), createInMemoryCollection<ActivityEntry>()),
  };
  const run = async (recipe_id: string) => await handleExecute(deps, {
    recipe_id, trigger_source: 'manual', execution_source: ownerSource,
  }) as unknown as { awaiting_approval?: unknown; success?: unknown };
  /** The owner's automation: an auto-run's tick, run by the server for the owner (`ownerAutomation`). */
  const runAutomation = async (recipe_id: string) => await handleExecute(deps, {
    recipe_id, trigger_source: 'auto_run',
    execution_source: { channel: 'reactive', actor: 'system', event_kind: 'auto_run_tick', source_recipe: recipe_id },
  }) as unknown as { awaiting_approval?: unknown; success?: unknown };
  return { run, runAutomation, mailSend, contactUpsert, checkpoints };
};

describe.each([['the commit gateway', true], ['its fallback twin, no commit storage', false]])(
  'D-409 — the owner\'s own run, through %s',
  (_path, withCommitStore) => {
    it('⛔ a reply the AI wrote is held at the send, after the AI step ran, with its output kept', async () => {
      llmMocks.executeLLM.mockClear();
      const h = harness(withCommitStore);
      const result = await h.run('ai-writes-the-reply');
      expect(result.awaiting_approval).toBe(true);
      expect(h.checkpoints.map((cp) => cp.gated_step_id)).toEqual(['send']);
      expect(h.mailSend).not.toHaveBeenCalled();
      expect(llmMocks.executeLLM).toHaveBeenCalledTimes(1);
      expect(Object.keys(h.checkpoints[0]?.step_state ?? {})).toContain('draft');
    });

    it('the same send with the recipe\'s own text goes, though an AI step ran before it', async () => {
      const h = harness(withCommitStore);
      const result = await h.run('ai-present-reply-fixed');
      expect(result.awaiting_approval).toBeUndefined();
      expect(h.mailSend).toHaveBeenCalledTimes(1);
      expect(h.checkpoints).toEqual([]);
    });

    it('and a recipe with no AI step at all is the owner\'s Run, as before', async () => {
      const h = harness(withCommitStore);
      await h.run('reply-fixed-no-ai');
      expect(h.mailSend).toHaveBeenCalledTimes(1);
      expect(h.checkpoints).toEqual([]);
    });

    it('only the owner sees a contact: the AI\'s words on it are free', async () => {
      const h = harness(withCommitStore);
      const result = await h.run('ai-names-the-contact');
      expect(result.awaiting_approval).toBeUndefined();
      expect(h.contactUpsert).toHaveBeenCalledTimes(1);
    });

    it('⛔ …but the AI picking WHICH contact is held', async () => {
      const h = harness(withCommitStore);
      const result = await h.run('ai-picks-the-contact');
      expect(result.awaiting_approval).toBe(true);
      expect(h.checkpoints.map((cp) => cp.gated_step_id)).toEqual(['contact']);
      expect(h.contactUpsert).not.toHaveBeenCalled();
    });

    it('step by step: a write the AI does not reach runs, the one it reaches is held', async () => {
      const h = harness(withCommitStore);
      const result = await h.run('ai-reply-after-a-fixed-write');
      expect(h.contactUpsert).toHaveBeenCalledTimes(1);
      expect(result.awaiting_approval).toBe(true);
      expect(h.checkpoints.map((cp) => cp.gated_step_id)).toEqual(['send']);
      expect(h.mailSend).not.toHaveBeenCalled();
    });
  },
);

describe('D-409 — the run\'s question before it starts reads the same', () => {
  // D-402's one question asks before a run what will hold it (`classifyRecipeAsks`), each step put to the decision
  // the run's own gate makes. A write an AI decides holds the run now, so the question must say so, or it promises
  // a run that then stops.
  const manifests: Record<string, IngredientManifest> = { 'ai-summarize': aiManifest, 'mail-send': mailSendManifest,
    'contact-upsert': contactManifest };
  const lookups = { packOps: () => new Map(), getManifest: (slug: string) => manifests[slug] };
  const verdictOf = (recipe_id: string, step_id: string) => classifyRecipeAsks(RECIPES.find((r) => r.recipe_id === recipe_id)!,
    ownerSource, lookups).find((step) => step.step_id === step_id)?.verdict;

  it('⛔ a reply the AI wrote asks, as the run holds it; the recipe\'s own reply does not', () => {
    expect(verdictOf('ai-writes-the-reply', 'send')).not.toBe('never');
    expect(verdictOf('ai-present-reply-fixed', 'send')).toBe('never');
  });

  it('the AI picking which contact asks; its words on a contact do not', () => {
    expect(verdictOf('ai-picks-the-contact', 'contact')).not.toBe('never');
    expect(verdictOf('ai-names-the-contact', 'contact')).toBe('never');
  });
});

describe.each([['the commit gateway', true], ['its fallback twin, no commit storage', false]])(
  'D-409 ruling 8 — the owner\'s automation, through %s',
  (_path, withCommitStore) => {
    // The owner: "yes, same split for automations". An automation ran at the `read` ceiling, where every write asked,
    // the AI's draft in a mail watcher included.
    it('a write only the owner sees goes without asking, with or without an AI\'s words in it', async () => {
      for (const recipe_id of ['contact-fixed-no-ai', 'ai-names-the-contact']) {
        const h = harness(withCommitStore);
        const result = await h.runAutomation(recipe_id);
        expect(result.awaiting_approval, recipe_id).toBeUndefined();
        expect(h.contactUpsert, recipe_id).toHaveBeenCalledTimes(1);
      }
    });

    it('⛔ …but the AI picking which contact is held', async () => {
      const h = harness(withCommitStore);
      const result = await h.runAutomation('ai-picks-the-contact');
      expect(result.awaiting_approval).toBe(true);
      expect(h.checkpoints.map((cp) => cp.gated_step_id)).toEqual(['contact']);
      expect(h.contactUpsert).not.toHaveBeenCalled();
    });

    it('⛔ a send still asks there, the recipe\'s own reply as much as the AI\'s', async () => {
      for (const recipe_id of ['reply-fixed-no-ai', 'ai-writes-the-reply']) {
        const h = harness(withCommitStore);
        const result = await h.runAutomation(recipe_id);
        expect(result.awaiting_approval, recipe_id).toBe(true);
        expect(h.checkpoints.map((cp) => cp.gated_step_id), recipe_id).toEqual(['send']);
        expect(h.mailSend, recipe_id).not.toHaveBeenCalled();
      }
    });
  },
);

describe('D-409 ruling 8 — what reads the run before it starts agrees', () => {
  const manifests: Record<string, IngredientManifest> = { 'ai-summarize': aiManifest, 'mail-send': mailSendManifest,
    'contact-upsert': contactManifest };
  const recipe = (recipe_id: string) => RECIPES.find((r) => r.recipe_id === recipe_id)!;
  const automation = { channel: 'reactive', actor: 'system', event_kind: 'auto_run_tick', source_recipe: 'r' } as ExecutionSource;

  it('the run\'s question: the automation\'s contact asks nothing, its send asks', () => {
    const lookups = { packOps: () => new Map(), getManifest: (slug: string) => manifests[slug] };
    const verdictOf = (recipe_id: string, step_id: string) => classifyRecipeAsks(recipe(recipe_id), automation, lookups)
      .find((step) => step.step_id === step_id)?.verdict;
    expect(verdictOf('contact-fixed-no-ai', 'contact')).toBe('never');
    expect(verdictOf('ai-picks-the-contact', 'contact')).not.toBe('never');
    expect(verdictOf('reply-fixed-no-ai', 'send')).not.toBe('never');
  });

  it('"Always allow for this trigger" offers only what an automation still asks about; a door\'s keeps it all', () => {
    const deps = { manifestOf: (slug: string) => manifests[slug] };
    const both = recipeOf('contact-then-send', [contact('anna@example.com', 'Anna'), send('Two years works for me.')]);
    expect(recipeStepWrites(both, deps, { automation: true }).map((write) => write.op)).toEqual(['mail-send']);
    expect(recipeStepWrites(both, deps).map((write) => write.op)).toEqual(['contact-upsert', 'mail-send']);
  });
});
describe('D-409 slice 2 — the ask shows what the AI wrote, and says so', () => {
  const askOf = (checkpoint: Checkpoint) => buildPreflightAsk({
    checkpoint,
    context: { recipe_id: checkpoint.recipe_id!, gated_step_id: checkpoint.gated_step_id!, risk_tier: 'write' },
  });
  const linesOf = (text: string | undefined): string[] => (text ?? '').split('\n');
  /** An operation no pack marks reviewable: the card's rows come from the kernel manifest, or nowhere. */
  const declaresNothing = {
    resolveArgEditSchema: () => ({ fields: [] }),
    lookupRequestSchema: () => undefined,
  } as unknown as Parameters<typeof heldCallDetailRows>[0];

  it.each([['a run by hand', 'run'], ["the owner's automation", 'runAutomation']] as const)(
    'in %s, the held reply records the body its AI wrote, and its ask says its AI decides what it writes',
    async (_name, how) => {
      const h = harness(true);
      await h[how]('ai-writes-the-reply');
      const checkpoint = h.checkpoints[0] as unknown as Checkpoint;
      expect(checkpoint.preflight_context?.ai_written_args).toEqual(['body']);
      const { message } = askOf(checkpoint);
      expect(linesOf(message.text)).toContain(TRIGGER_PREAPPROVAL_AI_NOTE);
      expect(message.plain?.text).toContain('wants to go ahead. Its AI decides what it writes');
    },
  );

  it('a reply whose words the recipe fixes records none, and its ask says nothing of an AI', async () => {
    const h = harness(true);
    await h.runAutomation('ai-present-reply-fixed');
    const checkpoint = h.checkpoints[0] as unknown as Checkpoint;
    expect(checkpoint, 'the send holds in the automation').toBeDefined();
    expect(checkpoint.preflight_context?.ai_written_args).toBeUndefined();
    expect(askOf(checkpoint).message.text).not.toContain(TRIGGER_PREAPPROVAL_AI_NOTE);
  });

  it("its card shows the AI's text whole, past the 400 characters any other value is cut at", async () => {
    const long = `${'Two years at the same rent works for me. '.repeat(40)}Thank you!`;
    llmMocks.executeLLM.mockImplementationOnce(async () => ({ result: long }));
    const h = harness(true);
    await h.run('ai-writes-the-reply');
    const checkpoint = h.checkpoints[0] as unknown as Checkpoint;
    const bodyOf = (cp: Checkpoint) => heldCallDetailRows(declaresNothing, 'UTC', cp, 'mail-send')
      ?.find((row) => row.label === 'body')?.value;
    expect(bodyOf(checkpoint)).toBe(long);
    const rows = heldCallDetailRows(declaresNothing, 'UTC', checkpoint, 'mail-send') ?? [];
    expect(rows.find((row) => row.label === 'to')?.value).toContain('anna@example.com');
    expect(rows.find((row) => row.label === 'subject')?.value).toBe('Re: Lease renewal');
    // The row says an AI wrote it, so a message shows it at length too (ruling 9); the recipe's own rows do not.
    expect(rows.find((row) => row.label === 'body')?.ai_written).toBe(true);
    expect(rows.find((row) => row.label === 'to')?.ai_written).toBeUndefined();
    // The control: the same text, had no AI written it, is cut as every value is.
    const unmarked = { ...checkpoint, preflight_context: { ...checkpoint.preflight_context, ai_written_args: undefined } };
    expect(bodyOf(unmarked as Checkpoint)?.length).toBe(401);
  });

  it('a pack send that marks nothing reviewable still shows the message its AI wrote', () => {
    const held = (preflight_context: Record<string, unknown>) => ({
      checkpoint_id: 'checkpoint-1', run_id: 'run-1', recipe_id: 'post-the-answer', gated_step_id: 'post', created_at: 1,
      step_state: { post: { input: { channel_id: '1234', content: 'Two years works for me.' } } },
      preflight_context,
    }) as unknown as Checkpoint;
    // Without the record the card has nothing to show but the action.
    expect(heldCallDetailRows(declaresNothing, 'UTC', held({}), 'discord.channel.message.send')).toBeNull();
    expect(heldCallDetailRows(declaresNothing, 'UTC', held({ ai_written_args: ['content'] }), 'discord.channel.message.send'))
      .toEqual([{ label: 'content', value: 'Two years works for me.', ai_written: true }]);
  });
});

describe('D-409 ruling 9 — one Telegram budget', () => {
  it("an ask's message is sized to the Telegram transport's own budget", () => {
    expect(ASK_MESSAGE_TEXT_BUDGET).toBe(TELEGRAM_TEXT_BUDGET);
  });
});
