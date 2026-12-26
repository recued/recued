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
import { recipeEventPickedArgs, recipeStepWrites } from '../trigger-preapproval-ops.js';
import Database from 'better-sqlite3';
import { createTriggerPreapprovalStore } from '../storage/trigger-preapproval-store.js';
import { createTriggerPreapprovalRpcHandlers, createTriggerPreapprovalTargets } from '../trigger-preapproval-rpc.js';
import { heldCallDetailRows } from '../ask-card-held-op-details.js';
import type { Checkpoint } from '@recued/contracts';
import { EVENT_PICKED_NOTES, MAIL_FACT_PICKED_NOTE, TRIGGER_PREAPPROVAL_AI_NOTE, triggeredRunOf } from '@recued/contracts';
import { RECORDS_OUTBOX_EVENT_KIND, WORKFLOW_REPLAY_EVENT_KIND } from '@recued/contracts';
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
  // D-348 A10 — an event's values: the sender's address picks the contact, or the issuer's name only fills it.
  recipeOf('event-picks-the-contact', [contact('{{context.event.payload.record.sender_email}}', 'Anna')]),
  recipeOf('event-names-the-contact', [contact('anna@example.com', '{{context.event.payload.record.issuer}}')]),
  // D-416 — the record the event is about picks it (Recued's envelope), and its words only fill it.
  recipeOf('event-record-picks-the-contact', [contact('{{context.event.payload.record_id}}',
    '{{context.event.payload.record.issuer}}')]),
  // D-416 §4 — the email that arrived, read by its envelope: its sender picks the contact.
  recipeOf('read-picks-the-contact', [{ id: 'message', ingredient: 'mail-get', input: {
    slug: '{{context.event.payload.slug}}', record_id: '{{context.event.payload.record_id}}' } },
  contact('{{step.message.from}}', 'Anna')]),
  // D-416 §3 — a records watcher: the row its change is about picks the contact; a field no one named Recued's does not.
  recipeOf('watcher-row-picks-the-contact', [contact('{{context.event.id}}', '{{context.event.kind}}')]),
  recipeOf('watcher-field-picks-the-contact', [contact('{{context.event.title}}', 'Anna')]),
  // One yes for one item of a list, the item whole: an AI's, or the event's.
  recipeOf('ai-writes-each-reply', [draft, { id: 'send', ingredient: 'mail-send', foreach: '{{step.draft.result}}', input: '{{item}}' }]),
  recipeOf('event-has-each-contact', [{ id: 'contact', ingredient: 'contact-upsert', foreach: '{{context.event.payload.record.people}}', input: '{{item}}' }]),
];
/** `core.mail.get`'s backing ingredient: a read of the owner's own mail. */
const mailGetManifest = {
  slug: 'mail-get', name: 'mail-get', description: 'Test mail-get manifest', author: 'recued', kind: 'storage',
  risk_tier: 'read', version: 1, category: 'data', input: {}, output: { from: 'from' },
} as unknown as IngredientManifest;

/** D-348 A10 — a mail fact's event as the dispatcher builds it: its topic, and the record the email's words are in. */
const MAIL_FACT_TOPIC = 'data.mail_fact.bill.thing.created';
/** Another event's topic: A10 decided mail facts only, D-416 every event (ruling 8 stands for an auto-run's tick). */
const OTHER_TOPIC = 'data.contact.created';
/** An auto-run's own clock: a reactive run no event started. */
const tickSource = (recipe_id = 'r'): ExecutionSource =>
  ({ channel: 'reactive', actor: 'system', event_kind: 'auto_run_tick', source_recipe: recipe_id }) as ExecutionSource;
const BILL = {
  _id: 'thing_1', thing_id: 'thing_1', type: 'bill', sender_email: 'billing@acme.example', issuer: 'Acme Power',
  fact: { fact_id: 'fact_1', email: { slug: 'work', record_id: 'm1' }, data: {} },
  people: [{ email: 'ben@example.com', display_name: 'Ben' }],
};
/** D-416 §3 — the event the Records outbox hands a records watcher (`wire-records-outbox.ts`), all of it Recued's, and
 *  one field more no one has named Recued's (a later change's, say), which carries. */
const WATCHED = { type: 'record.created', event_id: 'rev_1', pack_ref: 'publisher-a/contacts', pack_version: 1,
  kind: 'contact', id: 'anna@example.com', revision: 0, changed_fields: ['email'], cause: 'recipe',
  title: 'anna@example.com' };

const eventSource = (topic: string, recipe_id = 'r'): ExecutionSource =>
  ({ channel: 'reactive', actor: 'system', event_kind: topic, source_recipe: recipe_id, trigger_id: 'trg_bills' }) as ExecutionSource;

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
  /** D-348 A10 — an event trigger's run, its event as the dispatcher passes it (`wire-event-triggers.ts`). */
  const runEvent = async (recipe_id: string, topic: string) => await handleExecute(deps, {
    recipe_id, trigger_source: 'event_trigger', execution_source: eventSource(topic, recipe_id),
    // The record the event is about, as its envelope names it (a contact event's: the contact's address).
    context: { event: { topic: topic.split('.'), payload: { record_id: 'anna@example.com', record: BILL } } },
  }) as unknown as { awaiting_approval?: unknown; success?: unknown };
  /** D-416 — a workflow replay, as `workflow-replay.ts` starts it: its own kind, and the event its branch was handed. */
  const runReplay = async (recipe_id: string, topic: string) => await handleExecute(deps, {
    recipe_id, trigger_source: 'event_trigger',
    execution_source: { channel: 'reactive', actor: 'system', event_kind: 'workflow_replay', source_recipe: recipe_id },
    context: { event: { topic: topic.split('.'), payload: { record_id: 'anna@example.com', record: BILL } } },
  }) as unknown as { awaiting_approval?: unknown; success?: unknown };
  /** D-416 §3 — a records watcher's run, as the Records outbox starts it, or its replay, handed the same event. */
  const runWatcher = async (recipe_id: string, replay = false) => await handleExecute(deps, {
    recipe_id, trigger_source: 'event_trigger',
    execution_source: { channel: 'reactive', actor: 'system',
      event_kind: replay ? WORKFLOW_REPLAY_EVENT_KIND : RECORDS_OUTBOX_EVENT_KIND, source_recipe: recipe_id },
    context: { event: WATCHED },
  }) as unknown as { awaiting_approval?: unknown; success?: unknown };
  return { run, runAutomation, runEvent, runReplay, runWatcher, mailSend, contactUpsert, checkpoints };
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

  it('a list of one, whole: every argument of its item is the AI’s, or the event’s (2026-12-26)', async () => {
    llmMocks.executeLLM.mockResolvedValueOnce({ result: [send('Two years works for me.').input] } as never);
    const h = harness(true);
    await h.run('ai-writes-each-reply');
    await h.runEvent('event-has-each-contact', MAIL_FACT_TOPIC);
    expect(h.checkpoints.map((one) => (one as unknown as Checkpoint).preflight_context)).toMatchObject([
      { ai_written_args: ['sender_mail_instance', 'to', 'subject', 'body'] },
      { email_picked_args: ['email', 'display_name'] },
    ]);
  });

  it('a reply whose words the recipe fixes records none, and its ask says nothing of an AI', async () => {
    const h = harness(true);
    await h.runAutomation('ai-present-reply-fixed');
    const checkpoint = h.checkpoints[0] as unknown as Checkpoint;
    expect(checkpoint, 'the send holds in the automation').toBeDefined();
    expect(checkpoint.preflight_context?.ai_written_args).toBeUndefined();
    expect(askOf(checkpoint).message.text).not.toContain(TRIGGER_PREAPPROVAL_AI_NOTE);
  });

  it("its card shows the AI's text whole, and says it is the AI's", async () => {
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
    // The same text, had no AI step written it, is whole too (D-402 ruling 19: an AI app's email arrives as one of the
    // run's settings), and is not said to be the AI's.
    const unmarked = { ...checkpoint, preflight_context: { ...checkpoint.preflight_context, ai_written_args: undefined } } as Checkpoint;
    expect(bodyOf(unmarked)).toBe(long);
    expect(heldCallDetailRows(declaresNothing, 'UTC', unmarked, 'mail-send')?.some((row) => row.ai_written === true)).toBe(false);
  });

  it('a pack send that marks nothing reviewable shows what it sends, and which of it its AI wrote', () => {
    const held = (preflight_context: Record<string, unknown>) => ({
      checkpoint_id: 'checkpoint-1', run_id: 'run-1', recipe_id: 'post-the-answer', gated_step_id: 'post', created_at: 1,
      step_state: { post: { input: { channel_id: '1234', content: 'Two years works for me.' } } },
      preflight_context,
    }) as unknown as Checkpoint;
    const channel = { label: 'channel_id', value: '1234' };
    expect(heldCallDetailRows(declaresNothing, 'UTC', held({}), 'discord.channel.message.send')).toEqual([channel, { label: 'content', value: 'Two years works for me.' }]);
    expect(heldCallDetailRows(declaresNothing, 'UTC', held({ ai_written_args: ['content'] }), 'discord.channel.message.send'))
      .toEqual([channel, { label: 'content', value: 'Two years works for me.', ai_written: true }]);
  });
});

describe.each([['the commit gateway', true], ['its fallback twin, no commit storage', false]])(
  'D-348 A10 — the email does not pick the record, through %s',
  (_path, withCommitStore) => {
    // The owner (2026-12-20): "I thought once the fact triggers the recipe, it becomes the recipe's territory?" The
    // recipe decides what a run does; in a run a mail fact started, the email's words carry as an AI's output does.
    it('⛔ in a run a mail fact started, the sender\'s address picking which contact is held', async () => {
      const h = harness(withCommitStore);
      const result = await h.runEvent('event-picks-the-contact', MAIL_FACT_TOPIC);
      expect(result.awaiting_approval).toBe(true);
      expect(h.checkpoints.map((cp) => cp.gated_step_id)).toEqual(['contact']);
      expect(h.contactUpsert).not.toHaveBeenCalled();
    });

    it('the email\'s words on a contact the recipe picks go without asking', async () => {
      const h = harness(withCommitStore);
      const result = await h.runEvent('event-names-the-contact', MAIL_FACT_TOPIC);
      expect(result.awaiting_approval).toBeUndefined();
      expect(h.contactUpsert).toHaveBeenCalledTimes(1);
      expect(h.checkpoints).toEqual([]);
    });

    // D-416 (the owner, 2026-12-20): "go all as recommended" — A10's rule for every event, not mail facts alone.
    it('⛔ D-416 — another event\'s values pick it the same: a contact event\'s sender address is held too', async () => {
      const h = harness(withCommitStore);
      const result = await h.runEvent('event-picks-the-contact', OTHER_TOPIC);
      expect(result.awaiting_approval).toBe(true);
      expect(h.checkpoints.map((cp) => cp.gated_step_id)).toEqual(['contact']);
      expect(h.contactUpsert).not.toHaveBeenCalled();
    });

    it('D-416 — the record the event is about picks it without asking, its words filling it', async () => {
      const h = harness(withCommitStore);
      const result = await h.runEvent('event-record-picks-the-contact', OTHER_TOPIC);
      expect(result.awaiting_approval).toBeUndefined();
      expect(h.contactUpsert).toHaveBeenCalledTimes(1);
      expect(h.checkpoints).toEqual([]);
    });

    it('D-416 §3 — a records watcher\'s event is Recued\'s: the row its change is about picks it without asking', async () => {
      const h = harness(withCommitStore);
      expect((await h.runWatcher('watcher-row-picks-the-contact')).awaiting_approval).toBeUndefined();
      expect(h.contactUpsert).toHaveBeenCalledTimes(1);
      expect(h.checkpoints).toEqual([]);
    });
  },
);

describe('D-348 A10 — the ask says the email picked it, and shows what it picked', () => {
  const declaresNothing = {
    resolveArgEditSchema: () => ({ fields: [] }),
    lookupRequestSchema: () => undefined,
  } as unknown as Parameters<typeof heldCallDetailRows>[0];

  it('records the argument, says so, and shows its value, not as an AI\'s', async () => {
    const h = harness(true);
    await h.runEvent('event-picks-the-contact', MAIL_FACT_TOPIC);
    const checkpoint = h.checkpoints[0] as unknown as Checkpoint;
    expect(checkpoint.preflight_context?.email_picked_args).toEqual(['email']);
    expect(checkpoint.preflight_context?.event_picked_by).toBe('email');
    expect(checkpoint.preflight_context?.ai_written_args).toBeUndefined();
    const { message } = buildPreflightAsk({
      checkpoint,
      context: { recipe_id: checkpoint.recipe_id!, gated_step_id: checkpoint.gated_step_id!, risk_tier: 'write' },
    });
    expect((message.text ?? '').split('\n')).toContain(MAIL_FACT_PICKED_NOTE);
    expect(message.text).not.toContain(TRIGGER_PREAPPROVAL_AI_NOTE);
    expect(message.plain?.text).toContain(MAIL_FACT_PICKED_NOTE);
    const rows = heldCallDetailRows(declaresNothing, 'UTC', checkpoint, 'contact-upsert') ?? [];
    const picked = rows.find((row) => row.value.includes('billing@acme.example'));
    expect(picked, JSON.stringify(rows)).toBeDefined();
    expect(picked?.ai_written).toBeUndefined();
  });

  it('D-416 — another event\'s ask names what started it: a contact event\'s is a record', async () => {
    const h = harness(true);
    await h.runEvent('event-picks-the-contact', OTHER_TOPIC);
    const checkpoint = h.checkpoints[0] as unknown as Checkpoint;
    expect(checkpoint.preflight_context?.email_picked_args).toEqual(['email']);
    expect(checkpoint.preflight_context?.event_picked_by).toBe('record');
    const askOf = (held: Checkpoint) => buildPreflightAsk({
      checkpoint: held,
      context: { recipe_id: held.recipe_id!, gated_step_id: held.gated_step_id!, risk_tier: 'write' },
    }).message;
    const message = askOf(checkpoint);
    expect((message.text ?? '').split('\n')).toContain(EVENT_PICKED_NOTES.record);
    expect(message.text).not.toContain(MAIL_FACT_PICKED_NOTE);
    expect(message.plain?.text).toContain(EVENT_PICKED_NOTES.record);
    // A hold from before D-416 has no `event_picked_by`: it was a mail fact's, and says the email's words.
    const { event_picked_by: _dropped, ...before } = checkpoint.preflight_context!;
    expect((askOf({ ...checkpoint, preflight_context: before }).text ?? '').split('\n')).toContain(MAIL_FACT_PICKED_NOTE);
  });

  it('D-416 — a workflow replay is read by the event its branch was handed: a calendar change\'s, named so', async () => {
    const h = harness(true);
    const result = await h.runReplay('event-picks-the-contact', 'data.calendar.work.event.updated');
    expect(result.awaiting_approval).toBe(true);
    const checkpoint = h.checkpoints[0] as unknown as Checkpoint;
    expect(checkpoint.gated_step_id).toBe('contact');
    expect(checkpoint.preflight_context?.event_picked_by).toBe('calendar_event');
    // The record the replayed event is about stays free, as in the run it replays.
    const own = harness(true);
    expect((await own.runReplay('event-record-picks-the-contact', 'data.calendar.work.event.updated')).awaiting_approval)
      .toBeUndefined();
    expect(own.contactUpsert).toHaveBeenCalledTimes(1);
  });

  it('D-416 §3 — a records watcher\'s ask names a record, and its replay is read as the watcher\'s run', async () => {
    for (const replay of [false, true]) {
      const h = harness(true);
      expect((await h.runWatcher('watcher-field-picks-the-contact', replay)).awaiting_approval, `replay ${replay}`).toBe(true);
      const checkpoint = h.checkpoints[0] as unknown as Checkpoint;
      expect(checkpoint.gated_step_id).toBe('contact');
      expect(checkpoint.preflight_context?.email_picked_args).toEqual(['email']);
      expect(checkpoint.preflight_context?.event_picked_by).toBe('record');
      // The row it is about stays free in the replay too, as in the run it replays.
      const own = harness(true);
      expect((await own.runWatcher('watcher-row-picks-the-contact', replay)).awaiting_approval, `replay ${replay}`).toBeUndefined();
      expect(own.contactUpsert).toHaveBeenCalledTimes(1);
    }
  });

  it('a write held for another reason records none: the same contact, in the owner\'s own run of a recipe whose AI picks it', async () => {
    const h = harness(true);
    await h.run('ai-picks-the-contact');
    const checkpoint = h.checkpoints[0] as unknown as Checkpoint;
    expect(checkpoint.gated_step_id).toBe('contact');
    expect(checkpoint.preflight_context?.email_picked_args).toBeUndefined();
    expect(checkpoint.preflight_context?.event_picked_by).toBeUndefined();
  });
});

describe('D-348 A10 — what reads the run before it starts agrees', () => {
  const manifests: Record<string, IngredientManifest> = { 'ai-summarize': aiManifest, 'mail-send': mailSendManifest,
    'contact-upsert': contactManifest, 'mail-get': mailGetManifest };
  const recipe = (recipe_id: string) => RECIPES.find((r) => r.recipe_id === recipe_id)!;

  it('the run\'s question: an event\'s values picking the contact ask; its words on one, its own record, or a tick, do not', () => {
    const lookups = { packOps: () => new Map(), getManifest: (slug: string) => manifests[slug] };
    const verdictOf = (recipe_id: string, source: ExecutionSource) => classifyRecipeAsks(recipe(recipe_id), source, lookups)
      .find((step) => step.step_id === 'contact')?.verdict;
    expect(verdictOf('event-picks-the-contact', eventSource(MAIL_FACT_TOPIC))).not.toBe('never');
    expect(verdictOf('event-names-the-contact', eventSource(MAIL_FACT_TOPIC))).toBe('never');
    // D-416 — another event's the same, and the record it is about stays free.
    expect(verdictOf('event-picks-the-contact', eventSource(OTHER_TOPIC))).not.toBe('never');
    expect(verdictOf('event-record-picks-the-contact', eventSource(OTHER_TOPIC))).toBe('never');
    // An auto-run's tick carries no event: ruling 8 as it was.
    expect(verdictOf('event-picks-the-contact', tickSource())).toBe('never');
  });

  it('D-416 §4 — what a step read from what arrived picks the contact: the run asks, the card names it, it is offered', () => {
    const lookups = { packOps: () => new Map(), getManifest: (slug: string) => manifests[slug] };
    const deps = { manifestOf: (slug: string) => manifests[slug] };
    const reads = recipe('read-picks-the-contact');
    const verdictOf = (source: ExecutionSource) => classifyRecipeAsks(reads, source, lookups)
      .find((step) => step.step_id === 'contact')?.verdict;
    expect(verdictOf(eventSource('data.mail.work.message.created'))).not.toBe('never');
    expect(verdictOf(tickSource())).toBe('never');
    expect(recipeEventPickedArgs(reads, deps, 'contact', 'data.mail.work.message.created'))
      .toEqual({ keys: ['email'], all: false });
    expect(recipeEventPickedArgs(recipe('event-record-picks-the-contact'), deps, 'contact', 'data.contact.created'))
      .toEqual({ keys: [], all: false });
    expect(recipeStepWrites(reads, deps, { automation: true, event: 'data.mail.**.created' }).map((write) => write.op))
      .toEqual(['contact-upsert']);
    expect(recipeStepWrites(reads, deps, { automation: true })).toEqual([]);
  });

  it('"Always allow for this trigger" offers the write an event\'s values pick, whatever event may start it', () => {
    const deps = { manifestOf: (slug: string) => manifests[slug] };
    const picks = recipe('event-picks-the-contact');
    for (const event of ['data.mail_fact.bill.thing.*', 'data.contact.*']) {
      expect(recipeStepWrites(picks, deps, { automation: true, event }).map((write) => write.op), event)
        .toEqual(['contact-upsert']);
    }
    expect(recipeStepWrites(picks, deps, { automation: true }).map((write) => write.op)).toEqual([]);
    expect(recipeStepWrites(recipe('event-names-the-contact'), deps, { automation: true, event: MAIL_FACT_TOPIC })).toEqual([]);
    expect(recipeStepWrites(recipe('event-record-picks-the-contact'), deps, { automation: true, event: 'data.contact.*' }))
      .toEqual([]);
    for (const topic of [MAIL_FACT_TOPIC, OTHER_TOPIC]) {
      expect(triggeredRunOf(eventSource(topic))).toEqual({
        trigger: { kind: 'event_trigger', trigger_id: 'trg_bills' }, event: topic,
      });
    }
  });

  it('the trigger\'s page lists it wherever an event may start the trigger, and not where its own record picks it', async () => {
    const recipeStore = createRecipeStore('/nonexistent');
    recipeStore.register(recipe('event-picks-the-contact'));
    recipeStore.register(recipe('event-record-picks-the-contact'));
    const triggers: Record<string, { recipe_id: string; pattern: string }> = {
      trg_fact: { recipe_id: 'event-picks-the-contact', pattern: 'data.mail_fact.bill.thing.*' },
      trg_other: { recipe_id: 'event-picks-the-contact', pattern: 'data.contact.*' },
      trg_record: { recipe_id: 'event-record-picks-the-contact', pattern: 'data.contact.*' },
    };
    const targets = createTriggerPreapprovalTargets({ triggers: { get: (id) => triggers[id] ?? null } });
    expect(targets.eventOf?.({ kind: 'event_trigger', trigger_id: 'trg_fact' })).toBe('data.mail_fact.bill.thing.*');
    expect(targets.eventOf?.({ kind: 'event_trigger', trigger_id: 'trg_other' })).toBe('data.contact.*');
    expect(targets.eventOf?.({ kind: 'event_trigger', trigger_id: 'trg_gone' })).toBeUndefined();
    expect(targets.eventOf?.({ kind: 'schedule', schedule_id: 'sch_1' })).toBeUndefined();
    const rpc = createTriggerPreapprovalRpcHandlers({
      store: createTriggerPreapprovalStore(new Database(':memory:')), recipeStore,
      manifestOf: (slug: string) => manifests[slug], now: () => Date.UTC(2026, 11, 20), targets,
    });
    const writesOf = async (trigger_id: string) => (await rpc['collection.contract.triggerPreapprovalChoices']({
      trigger: { kind: 'event_trigger', trigger_id } })).recipes[0]?.writes.map((write) => write.op);
    expect(await writesOf('trg_fact')).toEqual(['contact-upsert']);
    expect(await writesOf('trg_other')).toEqual(['contact-upsert']);
    expect(await writesOf('trg_record')).toEqual([]);
  });
});

describe('D-409 ruling 9 — one Telegram budget', () => {
  it("an ask's message is sized to the Telegram transport's own budget", () => {
    expect(ASK_MESSAGE_TEXT_BUDGET).toBe(TELEGRAM_TEXT_BUDGET);
  });
});
