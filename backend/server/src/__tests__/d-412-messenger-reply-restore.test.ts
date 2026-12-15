/** D-412 (the owner, 2026-12-01: "yes, scope messenger aliasing", "1. every turn. 2. enrolled sender only for now",
 *  "start slice 1", "start slice 2", "start slice 3") — a messenger turn aliases what it sends the model, as the app's
 *  chat does.
 *
 *  Slice 1: the reply a messenger turn saves and sends is the text the privacy layer settled on, what it sent the model
 *  is kept against that reply (the "what we sent" view), and its audit row says how many values went as aliases.
 *  Slice 2: its privacy plan is on by default (`defaultOwnsLlmEgress`), on every messenger chat, the email door's
 *  included. Slice 3: a message from the connection's enrolled owner gets the lookups (their pursuits, the situation
 *  lookup, the contact lookup); anyone else's gets none.
 *
 *  A real orchestrator, the real privacy resolver, and a Telegram (or email-door) turn that reads a mail: its sender
 *  reaches the model as an alias on the next call, and the model's answer echoes the alias. */
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import type { Channel, ChannelInbound, ChannelOutbound, SurfaceTag } from '@recued/chat';
import { createInMemorySessionStore } from '@recued/chat';
import { TIER1_TOOL_DESCRIPTORS, type ExecutionSource, type InternalToolRegistry, type ToolEntry } from '@recued/contracts';
import { piiEgress } from '@recued/gateway';
import { createMiddlewareRegistry, type TurnContext } from '@recued/middleware';
import { PROMPT_CACHE_MIDDLEWARE_ID } from '@recued/middleware-prompt-cache';
import { createChatOrchestrator } from '../chat-orchestrator.js';
import { createChatStreamMiddlewares } from '../chat-stream-middleware.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';
import { createMetaFieldPrivacyResolverFromLocalManifestStore } from '../meta-field-privacy-resolver.js';
import { createLocalManifestStore } from '../ingredient-authoring/local-manifest-store.js';
import { createContractStore } from '../storage/contract-store.js';
import { createSituationQuery } from '../situations/query.js';
import { createSituationAccess } from '../situations/access.js';
import { PURSUITS_BLOCK_HEADER } from '../situations/prefetch.js';
import { markMessengerOwnerVerified } from '../messenger-owner-turn.js';
import { CANONICAL_PII_CATALOG_MANIFESTS, CANONICAL_PII_ENTITY_PRIVACY_TAGS, CANONICAL_PII_ENTITY_SCHEMAS } from '../canonical-pii-schemas.js';

const SENDER = 'ana.lopez@outside.example';
const NOW = Date.parse('2026-12-01T09:00:00Z');
const ALIASED_EMAIL = /^m\d+(?:\.[^@]+)?@d\d+\.invalid$/u;
const TELEGRAM = { surface: 'messenger-telegram', vendor: 'telegram', session: 'messenger:telegram:U-owner' } as const;
const EMAIL_DOOR = { surface: 'messenger-email', vendor: 'email', session: 'mail-chat:owner@home.example' } as const;

interface TurnOptions {
  /** The door: Telegram, or D-318's email door. */
  readonly door?: typeof TELEGRAM | typeof EMAIL_DOOR;
  /** An `ownsLlmEgress` the orchestrator is given; absent, the default rule. */
  readonly ownsLlmEgress?: (surface: SurfaceTag) => boolean;
  /** After reading the mail, the model looks its sender up by the address it saw. */
  readonly searchSender?: boolean;
  /** The message came from the connection's enrolled owner (`owner_verified`). */
  readonly enrolled?: boolean;
  /** The owner has a pursuit, Learn piano, that the lookups can show. */
  readonly pursuits?: boolean;
}

/** One messenger turn: "who wrote mail:seed?", read through `mail.read`, perhaps the sender looked up by the address
 *  the model saw, then answered with that address. */
const messengerTurn = async (options: TurnOptions = {}) => {
  const door = options.door ?? TELEGRAM;
  const db = new Database(':memory:'); ensureChatSchema(db);
  const store = createChatStore(db);
  const catalog: ToolEntry[] = (['mail.read', 'contact.search'] as const).map(name => ({ ...TIER1_TOOL_DESCRIPTORS[name], tier: 1 }));
  const dispatched: Array<{ name: string; args: unknown }> = [];
  const registry: InternalToolRegistry = { list: () => catalog, listByTier: () => catalog,
    getByName: name => catalog.find(tool => tool.name === name) ?? null, subscribeRefresh: () => () => {},
    dispatch: async (name, args) => {
      dispatched.push({ name, args });
      return name === 'mail.read'
        ? { ok: true, result: { body: 'Can we move Thursday?', hot_fields: { __entity: 'mail', from: SENDER } } }
        : { ok: true, result: { contacts: [] } };
    } };
  const packets: string[] = []; const audit: Array<{ action: string; detail?: string }> = [];
  let sawFrom: string | undefined;
  const orchestrator = createChatOrchestrator({ chatStore: store, registry,
    piiLedgerStore: piiEgress.createSessionLedgerStore(),
    fieldPrivacyResolver: createMetaFieldPrivacyResolverFromLocalManifestStore(createLocalManifestStore(db),
      CANONICAL_PII_ENTITY_SCHEMAS, CANONICAL_PII_CATALOG_MANIFESTS, CANONICAL_PII_ENTITY_PRIVACY_TAGS),
    ...(options.ownsLlmEgress ? { piiOwnsLlmEgress: options.ownsLlmEgress } : {}),
    ...(options.pursuits === true ? { getSituationAccess: () => createSituationAccess({ contracts: createContractStore(db, { now: () => NOW }),
      now: () => NOW, isVaultUnlocked: () => true,
      query: createSituationQuery({ now: () => NOW, sources: [], sourceForCollection: collection => ({ verb_op: 'core.work-entity.read', collection }) }),
      closingPursuits: () => [{ id: 'piano-id', name: 'Learn piano', private: false, evening: false }] }) } : {}),
    auditLog: { logActivity: async (entry: { action: string; detail?: string }) => { audit.push(entry); } } as never,
    selfSignature: { server_kind: 'recued', version: 'test', instance_id: 'test' },
    now: () => NOW,
    executeAiCall: async (_manifest, input) => {
      const prompt = String(input['llm.prompt']);
      packets.push(prompt);
      const packet = JSON.parse(prompt) as { prior_tool_calls?: Array<{ result?: { hot_fields?: { from?: string } } }> };
      // A closing brief, if the turn writes one, answers with nothing to restore.
      if ('tool_results_since' in packet) return { body: { intent: '', constraints: [], pending: [], findings: [], completed: [] } };
      const prior = packet.prior_tool_calls ?? [];
      const from = prior[0]?.result?.hot_fields?.from;
      if (from === undefined) return { body: { response: 'Reading it.', events: [], tool_calls: [{ tool: 'mail.read', args: { slug: 'work', record_id: 'mail:seed' } }] } };
      sawFrom = from;
      if (options.searchSender === true && prior.length === 1) {
        return { body: { response: 'Looking them up.', events: [], tool_calls: [{ tool: 'contact.search', args: { email: from } }] } };
      }
      return { body: { response: `It is from ${from}.`, events: [], tool_calls: [] } };
    },
  });
  const sends: string[] = [];
  const channel: Channel = { surface: door.surface, onInbound: () => {},
    deliver: async (event: ChannelOutbound) => { if (event.kind === 'message') sends.push(event.text); } };
  const source = { channel: 'messenger', actor: 'user_self', vendor: door.vendor, from: 'U-owner' } as ExecutionSource;
  const inbound: ChannelInbound = { session_id: door.session, surface: door.surface, text: 'Who wrote mail:seed?', from: 'U-owner',
    source, dispatch_depth: 0, ts: NOW };
  await orchestrator.runMessengerTurn({ channel, sessionStore: createInMemorySessionStore(), inbound,
    ...(options.enrolled === true ? { owner_verified: true as const } : {}) });
  const answer = (await store.listMessages(door.session)).filter(message => message.role === 'assistant').at(-1)!;
  const kept = await store.getEgress(door.session, answer.id);
  const prompts = kept.map(packet => packet.prompt);
  const row = audit.filter(entry => entry.action === 'chat_message_sent').map(entry => JSON.parse(entry.detail ?? '{}') as Record<string, unknown>)
    .find(detail => detail.role === 'assistant');
  db.close();
  return { sends, answer, kept, prompts, row, packets, sawFrom, dispatched };
};

describe('D-412 — a messenger turn aliases what it sends the model', () => {
  it('Telegram: the model sees the sender as an alias, and Telegram and the saved reply get the real address', async () => {
    const turn = await messengerTurn();
    expect(turn.sawFrom).toMatch(ALIASED_EMAIL);
    expect(turn.packets.join('\n')).not.toContain(SENDER);
    expect(turn.sends).toEqual([`It is from ${SENDER}.`]);
    expect(turn.answer.content).toBe(`It is from ${SENDER}.`);
  });

  it('a tool the model calls with the alias gets the real address', async () => {
    const turn = await messengerTurn({ searchSender: true });
    expect(turn.sawFrom).toMatch(ALIASED_EMAIL);
    expect(turn.dispatched.find(call => call.name === 'contact.search')?.args).toEqual({ email: SENDER });
    expect(turn.sends).toEqual([`It is from ${SENDER}.`]);
  });

  it('the email door: a mail it reads reaches the model aliased, and the answer email has the real address (D-318\'s line)', async () => {
    const turn = await messengerTurn({ door: EMAIL_DOOR });
    expect(turn.sawFrom).toMatch(ALIASED_EMAIL);
    expect(turn.packets.join('\n')).not.toContain(SENDER);
    expect(turn.answer.content).toBe(`It is from ${SENDER}.`);
  });

  it('what the turn sent the model is kept against its reply, as it went (aliased)', async () => {
    const turn = await messengerTurn();
    expect(turn.kept.length).toBeGreaterThanOrEqual(2);
    expect(turn.prompts.join('\n')).toContain(turn.sawFrom!);
    expect(turn.prompts.join('\n')).not.toContain(SENDER);
  });

  it('its audit row says how many values went as aliases', async () => {
    const turn = await messengerTurn();
    expect(turn.row).toMatchObject({ role: 'assistant', surface: TELEGRAM.surface, redaction_summary: { counts: { email: 1 } } });
  });

  it('a message from the enrolled owner brings their pursuits to the model, aliased; anyone else\'s does not (slice 3)', async () => {
    const enrolled = await messengerTurn({ enrolled: true, pursuits: true });
    // The first request, as it went to the model: the pursuits, each ref an alias.
    expect(enrolled.packets[0]).toContain(PURSUITS_BLOCK_HEADER);
    expect(enrolled.packets[0]).toContain('Learn piano');
    expect(enrolled.packets[0]).not.toContain('piano-id');
    expect(enrolled.packets[0]).toMatch(/pii\.[A-Z][a-z]+\d+/u);
    const other = await messengerTurn({ pursuits: true });
    expect(other.packets.join('\n')).not.toContain(PURSUITS_BLOCK_HEADER);
  });

  it('an ownsLlmEgress that says no: the sender goes as written, nothing is kept, nothing counted', async () => {
    const turn = await messengerTurn({ ownsLlmEgress: surface => surface === 'chat' });
    expect(turn.sawFrom).toBe(SENDER);
    expect(turn.sends).toEqual([`It is from ${SENDER}.`]);
    expect(turn.kept).toEqual([]);
    expect(turn.row).toBeDefined();
    expect(turn.row).not.toHaveProperty('redaction_summary');
  });
});

describe('D-412 — on a messenger surface the contact lookup keeps its parts only for the enrolled owner; its answer gate always runs', () => {
  // The owner: "enrolled sender only for now". A messenger turn is aliased (slice 2), so what the lookup found reaches the
  //   model: a message from the connection's enrolled owner keeps it (slice 3), anyone else's does not, as before (the
  //   egress dropped it). The same middleware answers some questions without a model (D-164 P10, D-338), for anyone.
  const lookupFor = async (surface: SurfaceTag, enrolled = false) => {
    const registry = createMiddlewareRegistry();
    registry.register({ id: PROMPT_CACHE_MIDDLEWARE_ID, prompt: (ctx: TurnContext) => {
      ctx.prompt.contribute({ role: 'entity', entity: 'contact', payload: [{ name: 'Ana Lopez' }], render: () => 'Ana Lopez' } as never);
      ctx.prompt.contribute({ role: 'context', text: 'A note.' });
      ctx.resolve('Answered without a model.');
    } });
    const adapter = createChatStreamMiddlewares({ registry, now: () => NOW }).find(middleware => middleware.id === PROMPT_CACHE_MIDDLEWARE_ID)!;
    const parts: Array<{ role: string }> = []; let resolved: string | undefined;
    const state = new Map<string, unknown>(); if (enrolled) markMessengerOwnerVerified(state);
    // A messenger conversation's source on every surface: on `chat`, it is that conversation's continuation.
    await adapter.prompt!({ surface, session_id: 's', state, history: [{ role: 'user', text: 'Did Ana write?' }],
      source: { channel: 'messenger', actor: 'user_self', vendor: 'telegram', from: 'U-owner' },
      prompt: { contribute: (part: { role: string }) => { parts.push(part); }, parts: () => parts },
      resolve: (text: string) => { resolved = text; } } as unknown as TurnContext);
    return { roles: parts.map(part => part.role), resolved };
  };
  it('keeps its parts on the chat surface, a messenger conversation\'s continuation included; on a messenger surface only what is not a lookup', async () => {
    expect(await lookupFor('chat')).toEqual({ roles: ['entity', 'context'], resolved: 'Answered without a model.' });
    expect(await lookupFor('messenger-telegram')).toEqual({ roles: ['context'], resolved: 'Answered without a model.' });
    expect(await lookupFor('messenger-email')).toEqual({ roles: ['context'], resolved: 'Answered without a model.' });
  });
  it('keeps them for a message from the connection\'s enrolled owner (slice 3)', async () => {
    expect(await lookupFor('messenger-telegram', true)).toEqual({ roles: ['entity', 'context'], resolved: 'Answered without a model.' });
  });
});
