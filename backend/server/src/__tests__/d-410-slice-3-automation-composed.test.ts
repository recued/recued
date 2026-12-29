/** D-410 slice 3 — the AI automation on a dish, through the composed server (§12, slice 3):
 *
 *      Gmail (scripted) → the real mail collection, which works out the sender check as it stores the message, with
 *        the checker pinned → the warehouse bus → the dispatcher, which checks the thread's claim → the dish's trigger
 *        → `core.mail.hand-to-ai-automation` in the real kernel → the AI automation the listeners compose
 *        (`composeAiAutomation`) → its own rating pass → the floors → the case's turn, queued in the thread's Chat
 *        (D-408) under the source the host filled from the dish
 *
 *  Only the network and the models are scripted: Gmail answers through `fetch`; the rating's model answers through
 *  the app's `privateAiCall`; and the chat's `runTurn` keeps the turn it is handed instead of running a model on it.
 *  Slice 4a's pass over a reply's draft answers through `privateAiCall` too, and once through the real privacy layer,
 *  the dish's free model answering at a scripted endpoint, which is shown each request as it left the server.
 *
 *  Each floor is paired with the same message without it, so nothing passes by being Normal anyway. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { ExecutionSource, RecipeDefinition } from '@recued/contracts';
// D-410 slice 6 — the reach, as the server composes it.
import { AI_AUTOMATION_LOOKUP_WORDS, aiAutomationOf, aiAutomationTurnReachOf, newDishAiAutomation } from '@recued/contracts';
// D-410 — what a case's turn is offered, once it reaches its model.
import { AI_AUTOMATION_TURN_TOOLS } from '@recued/contracts';
// 2026-12-24 — an entry of its log, as the owner reads it.
import { aiAutomationActionWords } from '@recued/contracts';
// D-410 slice 10 — the owner's own rank for an op, as the pack's page writes it.
import { OWNER_OPERATION_SCOPE } from '@recued/contracts';
// D-410 slice 10 — the email a reply answers, by its settles key.
import { aiAutomationReplySettles } from '@recued/contracts';
// D-410 ruling 17 — a grid of the owner's own.
import { GRID_PRESETS, type GridRow } from '@recued/contracts';
// D-410 slice 9, part 3 — what it knows and reads, for its settings.
import { OWNER_CONTRACT_ID, SENDER_LOOKUPS, type AiAutomationKnowledgeRead } from '@recued/contracts';
// D-410 slice 10 — the send rules, as an ask says each.
import { AI_AUTOMATION_SEND_RULE_WORDS } from '@recued/contracts';
// D-410 slice 10, part 4 — Auto, switched on from its review.
import {
  AI_AUTOMATION_AUTO_REVIEW_MOVED, AI_AUTOMATION_AUTO_SET_BY_SWITCH, AI_AUTOMATION_START_LIMITS, aiAutomationAutoColumns,
} from '@recued/contracts';
import { INSTALL_MANIFEST_MARKER_HEADER } from '@recued/contracts';
// D-410 slice 10, part 3, step 3d — how long an automation's batch kept past its limits waits to be asked about.
import { AI_AUTOMATION_PAST_LIMIT_ASK_EVERY_MS } from '@recued/contracts';
// D-410 slice 4a, part 1's sixth step — what the Chat's Save reads a kept draft with, and the cases' bus kind.
import {
  chatMailReplyDraftContent, verifyChatMailReplyTarget, type ChatMailReplyCallers, type ServerEvent,
} from '@recued/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ChatTurnInput } from '../chat-orchestrator.js';
import { AI_AUTOMATION_CASE_HELD, AI_AUTOMATION_RATING_ATTEMPTS } from '../ai-automation/ai-automation-service.js';
import { makeAiAutomationCaseRpcHandlers } from '../ai-automation/case-rpc-handler.js';
import { NEW_DISH_ID, NEW_TRIGGER_ID } from '../ai-automation/record-starts-preview.js';
import { createDish, updateDish } from '../dish-handler.js';
import { makeRecipeSaveHandlers } from '../recipe-save-handler.js';
import { installPackBySlug, installRecipeBySlug } from '../pack-install-handler.js';
import { composePackInstallRpcDeps } from '../composition/bin/wire-pack-install-rpc-deps.js';
import { handleTriggersCreate, handleTriggersUpdate } from '../triggers/handler.js';
import { getMailConversation } from '../collections/mail/conversation-read.js';
import { handleMailList } from '../collections/mail/enroll.js';
import { makeContactHandlers } from '../contact-handler.js';
import type { MailCollection } from '../collections/mail/mail-collection.js';
import { getMailMessage } from '../collections/mail/message-read.js';
import type { WsClient } from '../ws-server.js';
import { handlePlanApprove, handlePlanCancel, handleSessionsList, type ChatRpcDeps } from '../chat-handler.js';
import { createAskCardDetailResolver } from '../ask-card-held-op-details.js';
import { buildResolverDeps } from '../composition/bin/wire-reception-inbox-deps.js';
import {
  aiAutomationAskDeps, createAskAiAutomationFinder, createAskChatPlanFinder, createHeldBatchCallsFinder,
  handleNotificationRecent, handlePendingAsks,
} from '../history-handler.js';
import { composeAiAutomationAsksApproval, makeAiAutomationAsksRpcHandlers } from '../ai-automation/asks-rpc-handler.js';
import { resolveArgEditSchema } from '../preflight-arg-schema-resolver.js';
import { aiAutomationReplyReconciliationId } from '../ai-automation/case-reply.js';
import { AI_AUTOMATION_DRAFT_READING_MANIFEST, AI_AUTOMATION_DRAFT_READING_SYSTEM_PROMPT } from '../ai-automation/draft-reading.js';
import { createAiAutomationStore } from '../ai-automation/ai-automation-store.js';
import { aiAutomationLeadRunIdOf } from '../ai-automation/lead.js';
import { AI_AUTOMATION_LEAD_SOURCE } from '../ai-automation/lead-crm.js';
import { createPreapprovalCodec } from '../storage/preapproval-codec.js';
import { AI_AUTOMATION_RATING_MANIFEST, AI_AUTOMATION_RATING_SYSTEM_PROMPT } from '../ai-automation/rating.js';
import { createLLMConfigManager } from '../llm-config.js';
// D-410 slice 10, part 2 — Notify first's items.
import { AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND, localMinuteOfDay } from '@recued/contracts';
import { PREFLIGHT_GATHERED_HANDLER_KIND, preflightAskHoldsCheckpoint } from '@recued/gateway';
import { holdTier1Call, type RawOpDispatchDeps } from '../raw-op-dispatch.js';
import { raiseRoundGather, type RoundMember } from '../chat-gather.js';
// D-410 slice 10, part 2 — the gate's Notify first: what a kept call's turn hears.
import { HELD_FOR_ITS_TIME_DETAIL, HELD_WRITE_CARRIES_ON_DETAIL } from '../chat-orchestrator.js';
import { createHousekeepingConfigStore } from '../housekeeping/config-store.js';
import { AI_AUTOMATION_ONLY_TOOL_REFUSED, AI_AUTOMATION_REPLY_WORDS, AI_AUTOMATION_TOOL_REFUSED } from '../ai-automation/turn-text.js';
// D-410 slice 10, step 2c-3b — a no's hand-over has what waits for its time ask.
import { NOTIFY_FIRST_AFTER_MESSAGE_MS, NOTIFY_FIRST_CLOSED_NOTES, NOTIFY_FIRST_HANDED_OVER } from '../ai-automation/notify-first.js';
// D-410 slice 10, step 2d-2 — a messenger connection as the server keeps one: its auth sealed with the vault's key.
import { encodeAuthForStorage } from '../connection-auth-storage.js';
import { bootMailFactsServer, mailRecordId, OWNER, type GmailMessage, type GmailSent } from './helpers/mail-facts-live-server.js';
// D-410 slice 4b — a run's page, as the server composes it.
import { composeObservabilityRpcDeps } from '../composition/bin/wire-observability-rpc-deps.js';
import { handleExecutionGet } from '../execution-feed-handler.js';

const servers: Array<{ close: () => Promise<void> }> = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const DESK: RecipeDefinition = {
  recipe_id: 'd410-desk',
  version: 1,
  ttl: 60,
  metadata: {
    name: 'Front desk', description: 'Hands each new email to the AI automation the dish is.', author: 'recued-core',
    supported_platforms: [], ai_automation: { version: 1 },
  },
  variables: {},
  event_triggers: [{ event: 'data.mail.**.created' }],
  prefetch_steps: [],
  steps: [{
    id: 'hand', op: 'core.mail.hand-to-ai-automation',
    args: { slug: '{{context.event.payload.slug}}', record_id: '{{context.event.payload.record_id}}' },
  }],
  output: { render: [{ type: 'summary', source: 'step.hand' }], sidebar: [] },
} as RecipeDefinition;

/** An ordinary rule on the same mail: a write only the owner sees, which runs unattended (D-409). */
const LOGGER: RecipeDefinition = {
  recipe_id: 'd410-mail-log',
  version: 1,
  ttl: 60,
  metadata: { name: 'Mail log', description: 'Notes each new email.', author: 'recued-core', supported_platforms: [] },
  variables: {},
  event_triggers: [{ event: 'data.mail.**.created' }],
  prefetch_steps: [],
  steps: [{ id: 'note', ingredient: 'shared-write', input: { key: 'data.shared.d410.last', value: '{{context.event.payload.record_id}}' } }],
  output: { render: [{ type: 'summary', source: 'step.note' }], sidebar: [] },
} as RecipeDefinition;

/** D-410 slice 4b — the owner's rule on each new task, which runs unattended: a run a task an AI automation made can
 *  start (§17.1). */
const TASK_RULE: RecipeDefinition = {
  recipe_id: 'd410-task-log',
  version: 1,
  ttl: 60,
  metadata: { name: 'Task log', description: 'Notes each new task.', author: 'recued-core', supported_platforms: [] },
  variables: {},
  event_triggers: [{ event: 'data.work.task.item.created' }],
  prefetch_steps: [],
  steps: [{ id: 'note', ingredient: 'shared-write', input: { key: 'data.shared.d410.task', value: '{{context.event.payload.record_id}}' } }],
  output: { render: [{ type: 'summary', source: 'step.note' }], sidebar: [] },
} as RecipeDefinition;

/** D-410 ruling 17 — a rule that notes each new task, and one that logs each new note: the automation's tasks start
 *  the first, and the second through it. */
const TRIAGE: RecipeDefinition = {
  recipe_id: 'd410-triage',
  version: 1,
  ttl: 60,
  metadata: { name: 'Triage', description: 'Notes each new task.', author: 'recued-core', supported_platforms: [] },
  variables: {},
  event_triggers: [{ event: 'data.work.task.item.created' }],
  prefetch_steps: [],
  steps: [{ id: 'note', op: 'core.work-entity.note.create', input: { body: 'A task came in: {{context.event.payload.record_id}}' } }],
  output: { render: [{ type: 'summary', source: 'step.note' }], sidebar: [] },
} as RecipeDefinition;
const NOTE_LOG: RecipeDefinition = {
  recipe_id: 'd410-note-log',
  version: 1,
  ttl: 60,
  metadata: { name: 'Note log', description: 'Logs each new note.', author: 'recued-core', supported_platforms: [] },
  variables: {},
  event_triggers: [{ event: 'data.work.note.item.created' }],
  prefetch_steps: [],
  steps: [{ id: 'log', ingredient: 'shared-write', input: { key: 'data.shared.d410.note', value: '{{context.event.payload.record_id}}' } }],
  output: { render: [{ type: 'summary', source: 'step.log' }], sidebar: [] },
} as RecipeDefinition;

/** A message from a sender the owner has never answered, saying it is routine. `auth`: what Gmail's own check found
 *  (the stamp `mx.google.com` adds); `planted`: the same pass, stamped by someone other than Gmail. */
const email = (
  id: string, from: string, auth: 'pass' | 'fail' | 'planted', at: number,
  /** D-410 slice 10 — more headers, after its From (a `List-Id`, a `Reply-To`); and its text. */
  more: { readonly headers?: readonly string[]; readonly text?: string } = {},
): GmailMessage => {
  const domain = from.split('@')[1]!;
  const stamp = (checker: string, result: string) => `Authentication-Results: ${checker};\r\n`
    + `       dkim=${result} header.i=@${domain} header.s=s1;\r\n`
    + `       spf=${result} smtp.mailfrom=${from};\r\n`
    + `       dmarc=${result} (p=REJECT sp=REJECT dis=NONE) header.from=${domain}`;
  return {
    id,
    at,
    raw: [
      auth === 'planted' ? stamp('mx.shop-checker.example', 'pass') : stamp('mx.google.com', auth),
      `From: Ana Ruiz <${from}>`,
      ...(more.headers ?? []),
      `To: ${OWNER}`,
      'Subject: Quick question',
      `Date: ${new Date(at).toUTCString()}`,
      `Message-ID: <${id}@${domain}>`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=utf-8',
      '',
      more.text ?? 'Hi! This is routine, nothing urgent: just checking your opening hours on Saturday.',
    ].join('\r\n'),
  };
};

const desk = (new_sender_floor: boolean) => ({
  switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'free_pool', new_sender_floor,
});

/** Slice 4a — the owner's free model, as an OpenAI-compatible endpoint answers. */
const LLM_BASE_URL = 'https://llm.example.test/v1';

/** D-410 slice 10, part 4 — the owner's app: a paired webclient. */
const OWNER_WEBCLIENT = { instance_id: 'webclient-1', client_kind: 'webclient' } as WsClient;
/** D-410 slice 10, part 4 — Auto switched on as its owner switches it, through the server's own rpc: its review read,
 *  then its switch echoing what the review showed. When Auto went on. */
const switchAutoOn = async (f: Awaited<ReturnType<typeof bootMailFactsServer>>): Promise<number> => {
  const handlers = makeAiAutomationCaseRpcHandlers(f.automation!.service)!.handlers;
  const automation_id = f.execution.executeDeps.dishStore!.list().find((dish) => dish.recipe_id === DESK.recipe_id)!.dish_id;
  const review = await handlers['ai_automation.auto.review']({ automation_id }, OWNER_WEBCLIENT);
  return (await handlers['ai_automation.auto.switch_on']({ automation_id, review_digest: review.review_digest }, OWNER_WEBCLIENT)).on_at;
};

const boot = async (opts: {
  floor: boolean; logger?: boolean; rating?: string; send?: boolean; reach?: object;
  /** D-410 slice 4b — the owner's rule on each new task as well. */
  taskRule?: boolean;
  /** D-410 ruling 17 — and a rule that notes each new task, and one that logs each new note. */
  chain?: boolean;
  /** Slice 4a — what the pass over a reply's draft answers: by default, nothing promised and nothing read. */
  draft?: string;
  /** Slice 4a — a model behind the real privacy layer instead: it is shown each request body as it left the server. */
  model?: (body: string) => unknown;
  /** D-410 part 5a — the playbook its cases follow; by default, Support. Slice 10, step 2d-7: Booking too. */
  playbook?: 'sales' | 'per_case' | 'booking';
  /** D-410 part 5b, step 2 — its Sales settings: the lead's readings, and the CRM its leads go to. */
  sales?: object;
  /** D-410 slice 10 — its grid; by default, Balanced. */
  grid?: object;
  /** D-410 slice 10 — whom it speaks for, and its AI line. */
  voice?: object;
  /** D-410 slice 10 — the limits the owner starts it from. */
  limits?: object;
  /** D-410 slice 10, part 4 — Auto switched on, as its owner switches it, before any email arrives. */
  auto?: boolean;
}) => {
  const f = await bootMailFactsServer([DESK, ...(opts.logger === true ? [LOGGER] : []), ...(opts.taskRule === true ? [TASK_RULE] : []),
    ...(opts.chain === true ? [TRIAGE, NOTE_LOG] : [])], {
    aiAutomation: { [DESK.recipe_id]: {
      ...desk(opts.floor), ...(opts.reach !== undefined ? { reach: opts.reach } : {}),
      ...(opts.grid !== undefined ? { grid: opts.grid } : {}),
      ...(opts.voice !== undefined ? { voice: opts.voice } : {}),
      ...(opts.limits !== undefined ? { limits: opts.limits } : {}),
      ...(opts.playbook !== undefined ? { playbook: opts.playbook } : {}),
      ...(opts.sales !== undefined ? { sales: opts.sales } : {}),
    } },
    ...(opts.send === true ? { sendCapable: true } : {}),
  });
  servers.push(f);
  // The rating's model: it reads the email as its sender asks, "routine". Slice 4a — and the pass over a reply's draft,
  // whose answer a test may change between replies.
  const ratings: Array<{ manifest: string; input: Record<string, unknown> }> = [];
  const script = { draft: opts.draft ?? JSON.stringify({ promises: [], variables: {} }) };
  // Slice 4a — the Chats on whose aliases the draft pass was made.
  const draftSessions: string[] = [];
  if (opts.model === undefined) {
    f.app.privateAiCall = async (manifest, input) => {
      ratings.push({ manifest: manifest.slug, input });
      if (manifest.slug === AI_AUTOMATION_DRAFT_READING_MANIFEST.slug) return { body: script.draft } as never;
      return { body: opts.rating ?? JSON.stringify({ rank: 'routine', variables: {} }) } as never;
    };
    f.app.privateAiCallForSession = (session_id) => {
      draftSessions.push(session_id);
      return f.app.privateAiCall;
    };
  }
  // The chat's queue: the turn the host starts, kept as handed.
  const turns: ChatTurnInput[] = [];
  const realRunTurn = f.app.chatDeps!.orchestrator.runTurn;
  vi.spyOn(f.app.chatDeps!.orchestrator, 'runTurn').mockImplementation(async (input: ChatTurnInput) => {
    turns.push(input);
    const ack = { turn_id: `turn-${turns.length}` };
    input.on_accepted?.(ack as never);
    return ack as never;
  });
  const mailbox: GmailMessage[] = [];
  const sent: GmailSent[] = [];
  await f.firstSync(mailbox, sent);
  // Slice 4a — the request bodies a live model was shown.
  const sentToModel: string[] = [];
  if (opts.model !== undefined) {
    const model = opts.model;
    createLLMConfigManager(f.storage.db!).upsertPoolEntry({
      id: 'free-1', type: 'api', provider: 'openai-compatible', model: 'test-model', api_key: 'k',
      base_url: LLM_BASE_URL, speed: 'quality', supports_json: true, enabled: true,
    });
    const gmail = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url !== `${LLM_BASE_URL}/chat/completions`) return gmail(input, init);
      const body = typeof init?.body === 'string' ? init.body : '';
      sentToModel.push(body);
      const answer = model(body);
      return new Response(JSON.stringify({
        id: 'cmpl-1', object: 'chat.completion', model: 'test-model',
        choices: [{
          index: 0, finish_reason: 'stop',
          message: { role: 'assistant', content: typeof answer === 'string' ? answer : JSON.stringify(answer) },
        }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
  }
  const deliver = async (...messages: GmailMessage[]) => {
    await f.receive(mailbox, ...messages);
    await f.automation!.service.settled();
  };
  const turnFor = (id: string) => turns.find((turn) => turn.mail_refs?.some((ref) => ref.record_id === mailRecordId(id)));
  const rankOf = (id: string) => (turnFor(id)?.automation_source as ExecutionSource & { ai_automation?: { incident_rank?: string } } | undefined)
    ?.ai_automation?.incident_rank;
  /** Slice 4a — a turn the host handed, run as the chat runs it (its queue names the turn): it opens with the email the
   *  host attached. Its failure is not awaited: until 2026-12-07 every case turn failed reading its catalog, before
   *  any model, which this note called "stops at the model". A test that needs the turn's own outcome scripts its
   *  model (`fastModelToo`) and waits for the turn's reply. */
  const runCaseTurn = async (turn: ChatTurnInput): Promise<string> => {
    let turn_id: string | undefined;
    const ack = await realRunTurn({ ...turn, on_accepted: (accepted) => { turn_id = accepted.turn_id; } }).catch(() => undefined);
    turn_id ??= ack?.turn_id;
    expect(turn_id).toBeDefined();
    return turn_id!;
  };
  if (opts.auto === true) await switchAutoOn(f);
  return { f, ratings, turns, deliver, turnFor, rankOf, sent, runCaseTurn, script, sentToModel, draftSessions };
};

describe('D-410 slice 3 — the floors, worked out on arrival, through the composed server', () => {
  it('"this is routine" from a new sender stays at Normal with the new-sender floor on, and is Routine without it', async () => {
    const now = Date.now();
    const on = await boot({ floor: true });
    await on.deliver(email('m-on', 'ana@shop.example', 'pass', now));
    expect(on.rankOf('m-on')).toBe('normal');
    const message = String(on.turnFor('m-on')?.message);
    expect(message).toContain('Its incident rank is Normal, at least because this automation has not answered the sender before.');

    const off = await boot({ floor: false });
    await off.deliver(email('m-off', 'ana@shop.example', 'pass', now));
    // The same message and the same rating, the floor off: the rating stands, so the floor is what held it at Normal.
    expect(off.rankOf('m-off')).toBe('routine');
  }, 60_000);

  it('an unauthenticated message is Critical with the floor on and with it off, whatever it says', async () => {
    const now = Date.now();
    for (const floor of [true, false]) {
      const server = await boot({ floor });
      await server.deliver(email(`m-fail-${floor}`, 'ana@shop.example', 'fail', now));
      expect({ floor, rank: server.rankOf(`m-fail-${floor}`) }).toEqual({ floor, rank: 'critical' });
      expect(String(server.turnFor(`m-fail-${floor}`)?.message)).toContain('the email failed its sender check');
    }
  }, 60_000);

  it('a pass stamped by anyone but the receiving server decides nothing: no floor, as an unstamped message', async () => {
    const server = await boot({ floor: false });
    await server.deliver(email('m-planted', 'ana@shop.example', 'planted', Date.now()));
    // Not Critical (a planted pass is not a fail either) and not raised: the rating stands.
    expect(server.rankOf('m-planted')).toBe('routine');
  }, 60_000);

  it('slice 4a, part 3 — a government\'s domain is at least Important, rated Routine; the same message from a shop stands as rated', async () => {
    const now = Date.now();
    const server = await boot({ floor: false });
    await server.deliver(email('m-gov', 'r.khan@hmrc.gov.uk', 'pass', now), email('m-shop', 'r.khan@khan-shop.example', 'pass', now));
    // The rating sees the domain only as an alias (§18.1); the host sets the floor from the real one.
    expect(server.rankOf('m-gov')).toBe('important');
    expect(String(server.turnFor('m-gov')?.message))
      .toContain('Its incident rank is Important, at least because the sender\'s domain is a government\'s.');
    expect(server.rankOf('m-shop')).toBe('routine');
  }, 60_000);

  it('a message the model cannot rate is Critical', async () => {
    const server = await boot({ floor: false, rating: JSON.stringify({ rank: null, variables: {} }) });
    await server.deliver(email('m-unsure', 'ana@shop.example', 'pass', Date.now()));
    expect(server.rankOf('m-unsure')).toBe('critical');
  }, 60_000);
});

describe('D-410 slice 3 — the case\'s turn, under the source the host filled from the dish', () => {
  it('runs as the automation, never the owner: the dish\'s grid and rank, the email attached, its words not in the message', async () => {
    const server = await boot({ floor: true });
    await server.deliver(email('m-turn', 'ana@shop.example', 'pass', Date.now()));
    const turn = server.turnFor('m-turn')!;
    const dish_id = server.f.execution.executeDeps.dishStore!.list().find((dish) => dish.recipe_id === DESK.recipe_id)!.dish_id;
    expect(turn.automation_source).toMatchObject({
      channel: 'reactive', actor: 'system', event_kind: 'ai_automation.turn', source_recipe: DESK.recipe_id,
      ai_automation: { automation_id: dish_id, incident_rank: 'normal', grid: { preset: 'balanced' } },
    });
    expect(turn.automation_source?.ai_automation?.case_id).toMatch(/\S/);
    expect(turn.mail_refs).toEqual([expect.objectContaining({ slug: 'work', record_id: mailRecordId('m-turn') })]);
    // The model the dish chose, pinned, for the turn and for its rating.
    expect(turn.model_pref).toEqual({ current: 'free_pool' });
    expect(server.ratings).toHaveLength(1);
    expect(server.ratings[0]).toMatchObject({ manifest: 'recued-ai-automation-rating', input: { 'llm.force_layer': 'free' } });
    // The message is Recued's: no address, name or words of the sender's (ruling 14).
    expect(String(turn.message)).not.toMatch(/\bana\b|shop\.example|routine, nothing urgent|opening hours/i);
    // It goes in the thread's own Chat (D-408), and the case keeps it.
    const kept = server.f.automation!.service.caseOf(turn.automation_source!.ai_automation!.case_id!);
    expect(kept).toMatchObject({ dish_id, rank: 'normal', chat_session_id: turn.session_id });
  }, 60_000);
});

describe('D-410 slice 4a — the case\'s turn reads its own email, through the composed tools', () => {
  // Found by reading the code (2026-12-02): the turn's opening read went through the sphere fence, which refuses every
  // read of an automation's source (it reads nothing of the owner's), so the model never saw the email it works.
  // Through the composed registry, so the handlers have the situation access production gives them.
  it('reads the email its case holds; the owner\'s other mail and another case\'s email stay refused', async () => {
    const server = await boot({ floor: false });
    const now = Date.now();
    await server.deliver(email('m-mine', 'ana@shop.example', 'pass', now));
    await server.deliver(email('m-other', 'bo@other.example', 'pass', now + 1000));
    await server.deliver(email('m-owner', OWNER, 'pass', now + 2000));
    const turn = server.turnFor('m-mine')!;
    expect(server.turnFor('m-other')).toBeDefined();
    const read = async (id: string) => JSON.stringify(await server.f.app.internalRegistryRef!.dispatch('mail.read',
      { slug: 'work', record_id: mailRecordId(id) },
      { channel: 'internal_function_call', session_id: turn.session_id, turn_id: 'turn-1', execution_source: turn.automation_source! }));
    const mine = await read('m-mine');
    expect(mine).toContain('just checking your opening hours on Saturday');
    expect(mine).not.toContain('permission refusal');
    for (const id of ['m-other', 'm-owner']) {
      const refused = await read(id);
      expect({ id, refused: refused.includes('permission refusal') }).toEqual({ id, refused: true });
      expect(refused).not.toContain('opening hours');
    }
  }, 60_000);
});

describe('D-410 §6 — a case\'s turn reads the earlier emails of its conversation (2026-12-25: every one was refused)', () => {
  /** An email in a thread, answering another; `labels` as Gmail files it. */
  const inThread = (id: string, from: string, auth: 'pass' | 'fail' | 'planted', at: number, text: string,
    opts: { readonly to?: string; readonly answers?: string; readonly labels?: readonly string[]; readonly thread?: string } = {}): GmailMessage => {
    const message = email(id, from, auth, at, { text, ...(opts.answers !== undefined ? { headers: [`In-Reply-To: <${opts.answers}>`] } : {}) });
    return { ...message, threadId: opts.thread ?? 't-offer', raw: opts.to === undefined ? message.raw : message.raw.replace(`To: ${OWNER}`, `To: ${opts.to}`),
      ...(opts.labels !== undefined ? { labels: opts.labels } : {}) };
  };
  const ANA = 'ana@shop.example';
  const ref = (id: string) => ({ slug: 'work', record_id: mailRecordId(id) });

  /** A server whose case turns are answered by `next`, and what each round was asked with. */
  const talking = async (next: (round: number) => unknown) => {
    const RATING = AI_AUTOMATION_RATING_SYSTEM_PROMPT.split('\n')[0]!;
    const asked: string[] = [];
    const server = await boot({ floor: false, model: (body) => {
      if (body.includes(RATING)) return { rank: 'routine', variables: {} };
      asked.push(body);
      return next(asked.length);
    } });
    fastModelToo(server);
    const run = async (id: string, said: string) => {
      const turn = server.turnFor(id)!;
      await server.runCaseTurn(turn);
      await vi.waitFor(async () => expect((await server.f.app.chatDeps!.store.listMessages(turn.session_id))
        .filter((message) => message.role === 'assistant').map((message) => message.content)).toContain(said), { timeout: 20_000 });
    };
    return { server, asked, run };
  };
  const READ_FOR_IT = 'The email this case is about was read for this turn before this round with mail.read, and';

  it('the email the customer answers is opened for its AI with theirs, and the ones before it are its to open', async () => {
    const t = await talking((round) => (round === 1
      ? { response: 'Looking at how it began.', events: [], tool_calls: [{ tool: 'mail.read', args: ref('m-ask') }] }
      : { response: 'They take the Tuesday at ten that was offered.', events: [], tool_calls: [] }));
    const now = Date.now();
    await t.server.deliver(inThread('m-ask', ANA, 'pass', now - 90_000, 'Could you look at my garden gate?'));
    await t.server.deliver(inThread('m-offer', OWNER, 'pass', now - 60_000, 'Would Tuesday at ten suit you?',
      { to: ANA, labels: ['SENT'], answers: 'm-ask@shop.example' }));
    await t.server.deliver(inThread('m-yes', ANA, 'pass', now, 'Tuesday is fine.', { answers: 'm-offer@owner.example' }));
    await t.run('m-yes', 'They take the Tuesday at ten that was offered.');
    // Its first round holds both, and says which is which.
    expect(t.asked).toHaveLength(2);
    for (const text of ['Tuesday is fine.', 'Would Tuesday at ten suit you?', `${READ_FOR_IT} so was the earlier email it answers.`]) expect(t.asked[0]).toContain(text);
    expect(t.asked[0]).not.toContain('garden gate');
    // Its second, the first email of all, which it opened itself: no refusal.
    expect(t.asked[1]).toContain('Could you look at my garden gate?');
    expect(t.asked[1]).not.toContain(AI_AUTOMATION_TOOL_REFUSED);
    expect(t.asked[1]).not.toContain('permission refusal');
    // It is told of no search for more tools: it has its own alone, and one is refused.
    expect(t.asked[0]).not.toContain('Tool catalog (');
  }, 60_000);

  it('2026-12-26 — a reminder\'s turn is opened the reply it follows up, and its AI may find that none is needed: nothing is asked or sent', async () => {
    const NONE = 'No reminder is needed: that reply asks them for nothing.';
    const t = await talking(() => ({ response: NONE, events: [], tool_calls: [] }));
    const now = Date.now();
    await t.server.deliver(inThread('m-ask', ANA, 'pass', now - 90_000, 'Could you look at my garden gate?'));
    await t.server.deliver(inThread('m-paid', ANA, 'pass', now - 60_000, 'The 480 went out this morning.', { answers: 'm-ask@shop.example' }));
    // What the owner wrote her, first and last, then one to somebody else of the thread.
    await t.server.deliver(inThread('m-moment', OWNER, 'pass', now - 55_000, 'One moment, I am out.', { to: ANA, labels: ['SENT'], answers: 'm-paid@shop.example' }));
    await t.server.deliver(inThread('m-thanks', OWNER, 'pass', now - 50_000, 'Thank you, I will watch for it.',
      { to: ANA, labels: ['SENT'], answers: 'm-paid@shop.example' }));
    await t.server.deliver(inThread('m-to-bo', OWNER, 'pass', now - 40_000, 'Bo, has it arrived?', { to: 'bo@supplier.example', labels: ['SENT'] }));
    const { service } = t.server.f.automation!;
    const { case_id } = t.server.turns.at(-1)!.automation_source!.ai_automation!;
    const held = service.caseOf(case_id!)!;
    expect(held.life).toMatchObject({ playbook: 'support', state: 'needs_info' });
    // Two days later.
    const DAYS = 2 * 86_400_000 + 1000;
    t.server.f.storage.db!.prepare("UPDATE ai_automation_cases SET life=json_set(life,'$.waiting_since',?), timer_at=? WHERE case_id=?")
      .run(held.life.waiting_since! - DAYS, held.timer_at! - DAYS, case_id);
    const before = t.server.turns.length;
    service.kick();
    await service.settled();
    expect(t.server.turns).toHaveLength(before + 1);
    const turn = t.server.turns.at(-1)!;
    expect(turn.mail_refs).toEqual([expect.objectContaining(ref('m-paid'))]);
    const asked = t.asked.length;
    await t.server.runCaseTurn(turn);
    await vi.waitFor(async () => expect((await t.server.f.app.chatDeps!.store.listMessages(turn.session_id))
      .filter((message) => message.role === 'assistant').map((message) => message.content)).toContain(NONE), { timeout: 20_000 });
    // One round, holding her email and what she was told last, and which is which.
    expect(t.asked).toHaveLength(asked + 1);
    for (const text of ['The 480 went out this morning.', 'Thank you, I will watch for it.', `${READ_FOR_IT} so was the reply that went to its sender after it.`,
      'Decide from that reply whether they need a reminder.']) expect(t.asked.at(-1)).toContain(text);
    for (const text of ['One moment, I am out.', 'Bo, has it arrived?', 'garden gate', AI_AUTOMATION_TOOL_REFUSED, 'permission refusal']) expect(t.asked.at(-1)).not.toContain(text);
    expect(service.actionsOf(held.dish_id, 0)).toEqual([]);
    expect(t.server.sent).toEqual([]);
  }, 60_000);

  it('an earlier email it may not read is not opened, and its AI is told that there is one', async () => {
    const t = await talking(() => ({ response: 'They take what was offered, which I cannot see.', events: [], tool_calls: [] }));
    const now = Date.now();
    await t.server.deliver(inThread('m-offer', OWNER, 'pass', now - 60_000, 'Would Tuesday at ten suit you?', { to: ANA, labels: ['SENT'] }));
    await t.server.deliver(inThread('m-yes', ANA, 'planted', now, 'Tuesday is fine.', { answers: 'm-offer@owner.example' }));
    await t.run('m-yes', 'They take what was offered, which I cannot see.');
    expect(t.asked).toHaveLength(1);
    for (const text of ['Tuesday is fine.', `${READ_FOR_IT} that call is in`, 'answers an earlier one that you cannot open here']) expect(t.asked[0]).toContain(text);
    expect(t.asked[0]).not.toContain('Would Tuesday at ten suit you?');
  }, 60_000);

  it('a read points a case\'s AI only at what it may open next, and says so of an earlier email it may not; the owner\'s own read is as it was', async () => {
    const server = await boot({ floor: false });
    const now = Date.now();
    await server.deliver(
      inThread('m-offer', OWNER, 'pass', now - 60_000, 'Would Tuesday at ten suit you?', { to: ANA, labels: ['SENT'] }),
      inThread('m-yes', ANA, 'pass', now - 50_000, 'Tuesday is fine.', { answers: 'm-offer@owner.example' }),
      inThread('m-offer-2', OWNER, 'pass', now - 40_000, 'Would Friday suit you?', { to: 'cy@shop.example', labels: ['SENT'], thread: 't-2' }),
      inThread('m-yes-2', 'cy@shop.example', 'planted', now - 30_000, 'Friday is fine.', { answers: 'm-offer-2@owner.example', thread: 't-2' }),
    );
    const read = async (id: string, execution_source: ExecutionSource, works?: string) => {
      const out = await server.f.app.internalRegistryRef!.dispatch('mail.read', ref(id), { channel: 'internal_function_call', session_id: 'chat-1',
        turn_id: 'turn-1', execution_source, ...(works !== undefined ? { ai_automation_mail: [ref(works)] } : {}) });
      return (out as { result: { body?: string; reply_parent?: { record_id?: string }; hint: string } }).result;
    };
    const OPEN = 'Read its slug and record_id with mail.read if needed.';
    const SHUT = 'This email answers an earlier one that you cannot open here. Do not guess what that one said';
    const ana = server.turnFor('m-yes')!.automation_source!;
    const yes = await read('m-yes', ana, 'm-yes');
    expect(yes).toMatchObject({ body: expect.stringContaining('Tuesday is fine.'), reply_parent: { record_id: mailRecordId('m-offer') } });
    expect(yes.hint).toContain(OPEN);
    expect(yes.hint).not.toContain(SHUT);
    expect(await read('m-offer', ana, 'm-yes')).toMatchObject({ body: expect.stringContaining('Would Tuesday at ten suit you?') });
    // A turn whose emails are not its case's opens none by them.
    expect(JSON.stringify(await read('m-offer-2', ana, 'm-yes-2'))).toContain('permission refusal');
    expect(JSON.stringify(await read('m-offer', ana))).toContain('permission refusal');
    // Nothing proves the second sender: the email they answer is not named, and a guess at it is refused.
    const cy = server.turnFor('m-yes-2')!.automation_source!;
    const yes2 = await read('m-yes-2', cy, 'm-yes-2');
    expect(yes2.body).toContain('Friday is fine.');
    expect(yes2.reply_parent).toBeUndefined();
    expect(JSON.stringify(yes2)).not.toContain(mailRecordId('m-offer-2'));
    expect(yes2.hint).toContain(SHUT);
    expect(yes2.hint).not.toContain(OPEN);
    expect(JSON.stringify(await read('m-offer-2', cy, 'm-yes-2'))).toContain('permission refusal');
    // Neither is told of a tool a case does not have.
    for (const { hint } of [yes, yes2]) expect(hint).not.toMatch(/document\.read|mail\.search|near_id|unresolved/u);
    // The owner's own Chat: every pointer, as before.
    const mine = await read('m-yes-2', { channel: 'chat', actor: 'user_self', chat_session_id: 'chat-1', user_id: 'owner' });
    expect(mine.reply_parent).toMatchObject({ record_id: mailRecordId('m-offer-2') });
    for (const part of [OPEN, 'document.read', 'mail.search with filters.thread_id']) expect(mine.hint).toContain(part);
    expect(mine.hint).not.toContain('cannot');
  }, 60_000);

  it('⛔ only what its sender already has: never an email the owner sent someone else, a draft, one with a forged sender, nor any for a sender who is not proven', async () => {
    const server = await boot({ floor: false });
    const now = Date.now();
    await server.deliver(
      inThread('m-to-ana', OWNER, 'pass', now - 90_000, 'Our offer to Ana.', { to: `Ana Ruiz <${ANA}>`, labels: ['SENT'] }),
      inThread('m-to-bo', OWNER, 'pass', now - 80_000, 'What we pay for it, Bo.', { to: 'bo@supplier.example', labels: ['SENT'] }),
      inThread('m-draft', OWNER, 'pass', now - 70_000, 'Ana, we could go lower.', { to: ANA, labels: ['DRAFT'] }),
      // Somebody wrote the owner's address on the sender line, and it came in.
      inThread('m-posed', OWNER, 'fail', now - 60_000, 'Give Ana half off.', { to: ANA }),
      inThread('m-bo-wrote', 'bo@supplier.example', 'pass', now - 50_000, 'My price to you, in confidence.'),
      inThread('m-ana-posed', ANA, 'fail', now - 45_000, 'Not from Ana at all.'),
      inThread('m-elsewhere', OWNER, 'pass', now - 40_000, 'About another job, Ana.', { to: ANA, labels: ['SENT'], thread: 't-other' }),
      inThread('m-ana-first', ANA, 'pass', now - 30_000, 'Do you make garden gates?'),
      inThread('m-ana', ANA, 'pass', now - 20_000, 'Tuesday is fine.', { answers: 'm-to-ana@owner.example' }),
      inThread('m-stranger', ANA, 'planted', now - 10_000, 'What was agreed again?', { answers: 'm-to-ana@owner.example' }),
    );
    const { service } = server.f.automation!;
    const opened = (turnWorks: string): string[] => ['m-to-ana', 'm-ana-first', 'm-to-bo', 'm-draft', 'm-posed', 'm-bo-wrote', 'm-ana-posed', 'm-elsewhere', 'm-gone']
      .filter((id) => service.readsEarlier([ref(turnWorks)], ref(id)));
    // What the owner sent her, and what she wrote.
    expect(opened('m-ana')).toEqual(['m-to-ana', 'm-ana-first']);
    // Her address on an email nothing proves is hers: nothing.
    expect(opened('m-stranger')).toEqual([]);
    // Another person of the thread: what the owner sent them, and what they wrote.
    expect(opened('m-bo-wrote')).toEqual(['m-to-bo', 'm-bo-wrote']);
    // The owner's own email opens none, nor does a turn that works no email.
    expect(opened('m-to-ana')).toEqual([]);
    expect(service.readsEarlier([], ref('m-to-ana'))).toBe(false);
    // The one opened for the turn: what its own email answers, when it reads that one and was not handed it already.
    expect(service.answeredEmail([ref('m-ana')])).toEqual(ref('m-to-ana'));
    expect(service.answeredEmail([ref('m-ana'), ref('m-to-ana')])).toBeUndefined();
    for (const works of [[ref('m-stranger')], [ref('m-ana-first')], [ref('m-gone')], []]) expect(service.answeredEmail(works)).toBeUndefined();
  }, 60_000);
});

describe('D-410 slice 4a — the automation\'s log and its asks, through the composed server', () => {
  const TASK = { kind: 'task', title: 'Call Ana back about Saturday' };
  /** The case's turn asks for a task, through the chat's own gate (as the model's call goes). */
  const askFor = async (server: Awaited<ReturnType<typeof boot>>, turn: ChatTurnInput) =>
    server.f.app.chatDeps!.orchestrator.dispatch.dispatchTool({
      session_id: turn.session_id, turn_id: 'turn-1', tool_name: 'work.create', arg_values: TASK, picker_target: 'self',
      execution_source: turn.automation_source!,
    } as never);
  const automationOf = (turn: ChatTurnInput) =>
    (turn.automation_source as ExecutionSource & { ai_automation: { automation_id: string } }).ai_automation.automation_id;

  it('a case\'s ask goes in its log with its hold; the owner\'s no settles it and hands the case over', async () => {
    const server = await boot({ floor: false });
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const turn = server.turnFor('m-1')!;
    // In rehearsal, a task the owner alone sees (rank 2) asks.
    expect(await askFor(server, turn)).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    const service = server.f.automation!.service;
    const [action] = service.actionsOf(automationOf(turn), 0);
    expect(action).toMatchObject({ tool_name: 'work.create', decision: 'ask', grid: { action_rank: 2, rehearsal: true } });
    expect(action!.outcome).toBeUndefined();
    // Its hold is the card's: the answer the log waits for is the one the owner gives.
    const [plan] = await server.f.app.chatDeps!.planApprovalStore!.listPending(turn.session_id);
    expect(plan!.hold?.run_id).toBe(action!.hold_run_id);
    const block = server.f.execution.notificationBlock!;
    const [ask] = await block.listUnresolvedAsks();
    await block.submitAnswer({ ask_id: ask!.ask_id, option: 'deny', via: 'ui' });
    await vi.waitFor(() => expect(service.actionsOf(automationOf(turn), 0)[0]!.outcome).toBe('denied'));
    expect(service.caseOf(action!.case_id)).toMatchObject({ life: { state: 'escalated', handed_over: true } });
  }, 60_000);

  it('D-410 slice 4b — the task its case asked for, once the owner allows it, is the automation\'s in the ledger, its case '
    + 'its run; deleted, it is forgotten', async () => {
    const server = await boot({ floor: false });
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const turn = server.turnFor('m-1')!;
    expect(await askFor(server, turn)).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    const [action] = server.f.automation!.service.actionsOf(automationOf(turn), 0);
    const block = server.f.execution.notificationBlock!;
    const [ask] = await block.listUnresolvedAsks();
    expect(ask!.options.map((option) => option.id)).toEqual(['approve', 'deny']);
    expect(await block.submitAnswer({ ask_id: ask!.ask_id, option: 'approve', via: 'ui' })).toBe('answered');
    // The approved call runs as the turn asked for it, under the automation's source, through the chat's own tool.
    const work = server.f.storage.workEntityStoreRef!;
    const made = () => work.listTasks().filter((row) => row.title === TASK.title);
    await vi.waitFor(() => expect(made()).toHaveLength(1));
    const record = { kind: 'work', entity: 'task', id: made()[0]!.id } as const;
    const dish = server.f.execution.executeDeps.dishStore!.list().find((row) => row.dish_id === automationOf(turn))!;
    const ledger = server.f.storage.runRecordLedgerStore;
    expect(ledger.forRecord(record)).toEqual([{
      action: 'made', record, operation_id: 'work.create', run_id: action!.case_id, run_kind: 'ai_automation',
      at: expect.any(Number), recipe_id: dish.recipe_id, dish_id: dish.dish_id,
    }]);
    // Kept while the task exists (§15.6): in the trash it can be restored; deleted, its entries go with it.
    expect(work.deleteTask(record.id, { tombstone: true })).toBe(true);
    expect(ledger.forRecord(record)).toHaveLength(1);
    expect(work.deleteTask(record.id)).toBe(true);
    expect(ledger.forRecord(record)).toEqual([]);
  }, 60_000);

  it('D-410 slice 4b — a run of the owner\'s rule the task started names the task, and the automation that made it, as '
    + 'Data and its cases name them; in the trash it still does; deleted, it names neither', async () => {
    const server = await boot({ floor: false, taskRule: true });
    const { f } = server;
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const turn = server.turnFor('m-1')!;
    expect(await askFor(server, turn)).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    const block = f.execution.notificationBlock!;
    const [ask] = await block.listUnresolvedAsks();
    expect(await block.submitAnswer({ ask_id: ask!.ask_id, option: 'approve', via: 'ui' })).toBe('answered');
    const work = f.storage.workEntityStoreRef!;
    const made = () => work.listTasks().filter((row) => row.title === TASK.title);
    await vi.waitFor(() => expect(made()).toHaveLength(1));
    const record = { kind: 'work', entity: 'task', id: made()[0]!.id } as const;
    // The task's event started the owner's rule, nobody watching.
    const ruleRuns = async () => (await f.fired()).filter((activity) => activity.recipe_id === TASK_RULE.recipe_id);
    await vi.waitFor(async () => expect(await ruleRuns()).toHaveLength(1));
    const run_id = (await ruleRuns())[0]!.run_id!;
    expect(run_id).toEqual(expect.any(String));
    // Its page in Logs, as the server composes it (`compose-rpc-context.ts`; pinned below).
    const feed = composeObservabilityRpcDeps({
      recipeStore: f.storage.recipeStore, packOperations: { shipped: () => [], installed: undefined },
      retryDishStore: f.execution.executeDeps.dishStore, approvalStore: f.storage.approvalStore,
      eventBus: f.storage.eventBus!, serverStartedAt: Date.now(), db: f.storage.db, auditLog: f.storage.auditLog,
      checkpointStore: f.storage.checkpointStore, commitStore: f.storage.commitStore, runLedger: f.storage.runRecordLedgerStore,
      workEntityStore: f.storage.workEntityStoreRef, serverInstanceId: f.storage.serverInstanceId, pairing: undefined,
      circuitStore: undefined, getAutoRunHandle: () => undefined,
    }).executionFeedDeps!;
    const page = async () => (await handleExecutionGet(feed, { run_id })).run;
    const automation_id = automationOf(turn);
    const [entry] = f.storage.runRecordLedgerStore.forRecord(record);
    expect(entry).toMatchObject({ action: 'made', run_kind: 'ai_automation', dish_id: automation_id });
    // The automation as its cases name it.
    const name = f.automation!.service.automationNameOf(automation_id);
    expect(name).toBe(DESK.metadata.name);
    expect((await page()).started_by).toEqual({ record, made: entry, title: TASK.title, automation_name: name });
    // In the trash it can be restored, and it still started the run, which says it is deleted since (Data would not
    // open it: 9c); deleted outright, the run's page names neither.
    expect(work.deleteTask(record.id, { tombstone: true })).toBe(true);
    expect((await page()).started_by).toMatchObject({ record, title: TASK.title, automation_name: name, deleted: true });
    expect(work.deleteTask(record.id)).toBe(true);
    expect(await page()).not.toHaveProperty('started_by');
  }, 60_000);

  it('D-410 ruling 17 — What it does lists the owner\'s recipes its tasks can start before any has run, through the '
    + 'recipe in between, each linked; then how many it started, and an Always allow said in the Contracts page\'s words',
  async () => {
    const server = await boot({ floor: false, taskRule: true, chain: true });
    const { f } = server;
    const rules = f.triggers.store.list();
    const ruleOf = (recipe_id: string) => rules.find((trigger) => trigger.recipe_id === recipe_id)!;
    const [taskLog, triage, noteLog] = [ruleOf(TASK_RULE.recipe_id), ruleOf(TRIAGE.recipe_id), ruleOf(NOTE_LOG.recipe_id)];
    for (const rule of [taskLog, triage, noteLog]) expect(rule).toMatchObject({ enabled: true, dish_id: expect.any(String) });
    const automation_id = f.execution.executeDeps.dishStore!.list().find((dish) => dish.recipe_id === DESK.recipe_id)!.dish_id;
    const listed = async () => (await f.automation!.service.whatItDoes(automation_id))!.sections
      .flatMap((section) => section.lines.map((line) => ({ ...line, section: section.key })))
      .filter((line) => line.key === 'makes' || line.key.startsWith('starts'));
    const link = (rule: typeof taskLog, name: string) => ({ kind: 'automation', automation_id: rule.dish_id, words: `“${name}”` });
    // Before anything has run: by kind, through the recipe in between, each linked to its own page.
    expect(await listed()).toEqual([
      { key: 'makes', section: 'others', text: 'It can make tasks, notes, commitments, projects and assets.' },
      { key: `starts:${taskLog.trigger_id}`, section: 'others', where: link(taskLog, 'Task log'),
        text: 'Tasks it makes start “Task log”, whose changes ask you.' },
      { key: `starts:${triage.trigger_id}`, section: 'others', where: link(triage, 'Triage'),
        text: 'Tasks it makes start “Triage”, whose changes ask you.' },
      { key: `starts:${noteLog.trigger_id}`, section: 'others', where: link(noteLog, 'Note log'),
        text: 'Notes it makes start “Note log”, whose changes ask you.' },
    ]);
    // The automation makes notes too, so "Note log" is its own records' first. Its grid set to make only what reaches
    // the owner alone (column 4 Not allowed): only tasks, and "Note log" is reached through "Triage", by what that
    // recipe's own steps make as installed.
    const dishes = f.execution.executeDeps.dishStore!;
    const desk = dishes.get(automation_id)!;
    const closed = (row: GridRow): GridRow => [row[0], row[1], row[2], 'not_allowed', row[4]];
    const balanced = GRID_PRESETS.balanced;
    dishes.set({ ...desk, ai_automation: { ...desk.ai_automation!, grid: { preset: 'custom', cells: {
      routine: closed(balanced.routine), normal: closed(balanced.normal), important: closed(balanced.important),
      critical: closed(balanced.critical),
    } } } });
    expect((await listed()).map((each) => each.text)).toEqual([
      'It can make tasks.',
      'Tasks it makes start “Task log”, whose changes ask you.',
      'Tasks it makes start “Triage”, whose changes ask you.',
      'Notes that “Triage” makes start “Note log”, whose changes ask you.',
    ]);
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const turn = server.turnFor('m-1')!;
    expect(automationOf(turn)).toBe(automation_id);
    expect(await askFor(server, turn)).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    const block = f.execution.notificationBlock!;
    const [ask] = await block.listUnresolvedAsks();
    expect(await block.submitAnswer({ ask_id: ask!.ask_id, option: 'approve', via: 'ui' })).toBe('answered');
    const work = f.storage.workEntityStoreRef!;
    await vi.waitFor(() => expect(work.listTasks().filter((row) => row.title === TASK.title)).toHaveLength(1));
    // The task's event started both rules on tasks.
    const runsOf = async (recipe_id: string) => (await f.fired()).filter((activity) => activity.recipe_id === recipe_id);
    await vi.waitFor(async () => expect((await runsOf(TASK_RULE.recipe_id)).length * (await runsOf(TRIAGE.recipe_id)).length)
      .toBe(1));
    const line = async (rule: typeof taskLog) => (await listed()).find((each) => each.key === `starts:${rule.trigger_id}`);
    expect((await line(taskLog))?.text).toBe('Tasks it makes start “Task log”, whose changes ask you. So far, a task it made'
      + ' has started it.');
    // Its Always allow on, as the Contracts page turns it on and lists it: it acts without asking.
    const on = await f.triggerPreapprovals.grant({
      trigger: { kind: 'event_trigger', trigger_id: taskLog.trigger_id }, recipe_id: TASK_RULE.recipe_id, writes: ['*'],
    }, 'test');
    const view = (await f.triggerPreapprovals.list('test')).find((each) => each.id === on.id)!;
    expect(view).toMatchObject({ state: 'live', recipe_name: TASK_RULE.metadata.name });
    expect((await line(taskLog))?.text).toBe(`Tasks it makes start “Task log”, which acts without asking. ${view.description}`
      + ' This automation\'s grid does not decide what that recipe does. So far, a task it made has started it.');
    // Turned off, as Contracts turns it off: it asks again, and is still listed.
    expect(await f.triggerPreapprovals.revoke({ id: on.id }, 'test')).toMatchObject({ state: 'revoked' });
    expect((await line(taskLog))?.text).toMatch(/^Tasks it makes start “Task log”, whose changes ask you\./u);
    // Ruling 17, part 4c's second step — parked for a reviewed run (D-261), as `declarative-trigger-reconciler.test.ts`
    // parks one: its stored switch is off, the owner's is on, and its next match starts that run of its recipe. Still
    // listed: a park ends. The preview of a change reads each rule the same way.
    f.triggers.store.update(taskLog.trigger_id, { enabled: false });
    f.storage.db!.prepare(`INSERT INTO preapproval_activations(future_ref, target_kind, target_key, target_incarnation,
      target_revision, original_enabled, owner_mode, due_at, selector_sequence)
      VALUES ('fx_park', 'next_trigger', ?, 'inc', 1, 1, 'owner', NULL, 0)`).run(taskLog.trigger_id);
    expect([f.triggers.store.get(taskLog.trigger_id)!.enabled, f.triggers.store.ownerEnabled(taskLog.trigger_id)])
      .toEqual([false, true]);
    expect((await line(taskLog))?.text)
      .toEqual(expect.stringMatching(/^Tasks it makes start “Task log”, whose changes ask you\./u));
    f.storage.db!.prepare("UPDATE preapproval_activations SET retired_at = 1 WHERE future_ref = 'fx_park'").run();
    // A rule switched off starts nothing, so it is not listed; nor one whose dish is off.
    f.triggers.store.update(taskLog.trigger_id, { enabled: false });
    expect(await line(taskLog)).toBeUndefined();
    dishes.set({ ...dishes.get(triage.dish_id!)!, enabled: false });
    expect([await line(triage), await line(noteLog)]).toEqual([undefined, undefined]);
    expect((await listed()).map((each) => each.text)).toEqual(['It can make tasks. None of your recipes starts on those now.']);
  }, 60_000);

  it('⛔ D-410 ruling 17 — the server\'s What it does reads what its recipes make, its own ledger and the granter the '
    + 'Contracts page lists pre-approvals through: the test server\'s reader is not a copy', () => {
    const source = readFileSync(fileURLToPath(new URL('../serve/compose-listeners.ts', import.meta.url)), 'utf8');
    const call = source.indexOf('composeAiAutomation({');
    const at = source.indexOf('\n        recordStarts: {\n', call);
    expect(call).toBeGreaterThan(-1);
    expect(at).toBeGreaterThan(call);
    // Inside the automation's composition, before its input closes.
    expect(source.slice(call, at)).not.toMatch(/\n {6}\}\)\n/u);
    const reader = source.slice(at, source.indexOf('\n        },\n', at));
    expect(reader).toMatch(/\n\s*makes: recipeMakesOf\(\{ recipes: execution\.executeDeps\.recipeStore, \.\.\.recipeOps \}\),\n/u);
    // Each step's op read from the server's catalogs (slice 2c's preview reads a recipe written the same way).
    const opsAt = source.indexOf('\n  const recipeOps: RecipeMakesDeps = {\n');
    expect(opsAt).toBeGreaterThan(-1);
    expect(source.slice(opsAt, source.indexOf('\n  };\n', opsAt)))
      .toMatch(/\n\s*manifestOf: slug => execution\.executorConfig\.manifests\.get\(slug\),\n/u);
    expect(reader).toMatch(/\n\s*ledger: storage\.runRecordLedgerStore,$/u);
    expect(reader).toMatch(/\n\s*preapprovals: \(\) => triggerPreapprovalGranter\.list\('ai_automation\.what_it_does'\),\n/u);
    // The server's one granter: the one its Contracts rpcs list and end them through.
    expect(source.match(/const triggerPreapprovalGranter = createTriggerPreapprovalGranter\(/gu)).toHaveLength(1);
  });

  it('⛔ D-410 slice 4b — a run\'s page reads the server\'s own ledger and work store: the composition above is not a copy', () => {
    const source = readFileSync(fileURLToPath(new URL('../serve/compose-rpc-context.ts', import.meta.url)), 'utf8');
    const call = source.slice(source.indexOf('const observabilityBundle = composeObservabilityRpcDeps({'));
    const input = call.slice(0, call.indexOf('\n  });\n'));
    expect(input).toMatch(/\n\s*recipeStore: storage\.recipeStore,\n/u);
    expect(input).toMatch(/\n\s*retryDishStore: options\.execution\.executeDeps\.dishStore,\n/u);
    expect(input).toMatch(/\n\s*runLedger: storage\.runRecordLedgerStore,\n/u);
    expect(input).toMatch(/\n\s*\.\.\.\(storage\.workEntityStoreRef !== undefined \? \{ workEntityStore: storage\.workEntityStoreRef \} : \{\}\),\n/u);
  });

  it('⛔ D-410 slice 4b — the server\'s work tools take the same ledger: this test server\'s is not a copy', () => {
    // The chat's work tools are composed with the listeners, which no test runs with a mail pipeline behind them, so
    // their ledger is read where it is written, as this test server passes it.
    const source = readFileSync(fileURLToPath(new URL('../serve/compose-listeners.ts', import.meta.url)), 'utf8');
    const shared = source.slice(source.indexOf('const workEntityCrudDepsShared ='));
    expect(shared.slice(0, shared.indexOf('app.workEntityCrudDepsRef.current = workEntityCrudDepsShared')))
      .toMatch(/\n\s*runRecordLedger: storage\.runRecordLedgerStore,\n/u);
  });

  it('the owner\'s reply in the thread withdraws the case\'s ask everywhere, saying why, with nothing run', async () => {
    const server = await boot({ floor: false });
    const now = Date.now();
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', now));
    const turn = server.turnFor('m-1')!;
    expect(await askFor(server, turn)).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    const service = server.f.automation!.service;
    const block = server.f.execution.notificationBlock!;
    expect(await block.listUnresolvedAsks()).toHaveLength(1);
    // The owner answers the customer in the thread themselves.
    await server.deliver({ ...email('m-reply', OWNER, 'pass', now + 1000), threadId: 'm-1' });
    await vi.waitFor(() => expect(service.actionsOf(automationOf(turn), 0)[0]!.outcome).toBe('withdrawn'));
    expect(await block.listUnresolvedAsks()).toHaveLength(0);
    const records = await server.f.app.chatDeps!.planApprovalStore!.listForSession!(turn.session_id);
    expect(records.map((record) => record.plan.hold?.withdrawn)).toEqual(['owner_answered']);
    // Withdrawn, not answered: the case waits on its customer, not handed over.
    const [action] = service.actionsOf(automationOf(turn), 0);
    expect(service.caseOf(action!.case_id)).toMatchObject({ life: { state: 'needs_info', handed_over: false } });
  }, 60_000);
});

describe('D-410 slice 4b — an automation\'s What it does, each piece read where the server keeps it (§17.3)', () => {
  const OWNER_APP = { instance_id: 'webclient-1', client_kind: 'webclient' } as WsClient;
  const read = (server: Awaited<ReturnType<typeof boot>>, automation_id: string) =>
    makeAiAutomationCaseRpcHandlers(server.f.automation!.service)!.handlers['ai_automation.what_it_does']({ automation_id }, OWNER_APP);
  type Page = Awaited<ReturnType<typeof read>>;
  const line = (page: Page, key: string) =>
    page.sections.flatMap((section) => section.lines.map((each) => ({ ...each, section: section.key }))).find((each) => each.key === key);

  it('its mail from its triggers, its model from Settings, its notes from Memory, its asks and pauses as the server holds them', async () => {
    const server = await boot({ floor: false, logger: true });
    const { f } = server;
    const dishes = f.execution.executeDeps.dishStore!;
    const desk = dishes.list().find((dish) => dish.recipe_id === DESK.recipe_id)!;
    const automation_id = desk.dish_id;
    let page = await read(server, automation_id);
    // Its trigger takes every mailbox's new mail, and names the one connected now.
    expect(line(page, 'source')).toMatchObject({
      section: 'reads', text: `It works each new email to every mailbox you connect (now ${OWNER}) as a case.`,
    });
    // The free pool it runs on is not set up on this server: a gap, never a line that reads as working.
    expect(line(page, 'model')).toMatchObject({
      section: 'missing', text: 'Its AI runs on the free pool, which is not set up now, so its emails cannot be worked.',
    });
    // No notes, asks in the app alone, nothing paused, and no other automation: the mail log is a plain rule.
    expect(line(page, 'knowledge')?.section).toBe('missing');
    expect(line(page, 'asks')?.text).toBe('Its asks wait in Approvals and the tray.');
    expect(line(page, 'messenger')?.section).toBe('missing');
    expect(line(page, 'pause_all')?.text).toBe('Pause AI holds it too, as it holds every automation.');
    // Ruling 17 — what it can make, and no rule of the owner's on any of it: the mail log takes mail, so D-432 names it.
    const log = dishes.list().find((dish) => dish.recipe_id === LOGGER.recipe_id)!.dish_id;
    expect(page.sections.find((section) => section.key === 'others')!.lines.map((each) => [each.key, each.text])).toEqual([
      [`held_back:${log}`, '“Mail log” starts on new emails to every mailbox too. One this automation takes does not start it.'],
      ['makes', 'It can make tasks, notes, commitments, projects and assets. None of your recipes starts on those now.'],
      ['stand_down', expect.any(String)],
    ]);
    expect(page.sections.flatMap((section) => section.lines).filter((each) => each.unreadable === true)).toEqual([]);

    // Each set where it is set: a free model in Settings, two notes in Memory (one deleted since), a lookup in its reach,
    // and Pause AI for an hour.
    createLLMConfigManager(f.storage.db!).upsertPoolEntry({
      id: 'free-1', type: 'api', provider: 'openai-compatible', model: 'test-model', api_key: 'k',
      base_url: LLM_BASE_URL, speed: 'quality', supports_json: true, enabled: true,
    });
    const notes = f.app.userMemoryStore!;
    const kept = await notes.create({ kind: 'note', body: 'Saturday hours are 9 to 1.' });
    const gone = await notes.create({ kind: 'note', body: 'Returns within 30 days.' });
    expect(await notes.delete(gone.memory_id)).toBe(true);
    dishes.set({
      ...desk,
      ai_automation: {
        ...(desk.ai_automation as object), knowledge: { memory_ids: [kept.memory_id, gone.memory_id] },
        reach: { lookups: ['recued-core/shopify.order.search'] },
      },
    } as never);
    const housekeeping = createHousekeepingConfigStore(f.storage.db!);
    housekeeping.write({ preset: housekeeping.read().preset, pause_background_ai_until: Date.now() + 60 * 60_000 }, Date.now());
    page = await read(server, automation_id);
    expect(line(page, 'model')?.section).toBe('reads');
    // Its only entry switched off, the pool is not set up: no run would find a model in it.
    const llm = createLLMConfigManager(f.storage.db!);
    expect(llm.setPoolEntryEnabled('free-1', false)).toBe(true);
    expect(line(await read(server, automation_id), 'model')?.section).toBe('missing');
    llm.setPoolEntryEnabled('free-1', true);
    expect(line(page, 'knowledge')).toMatchObject({
      section: 'reads',
      text: 'It reads 1 of your notes, and may quote them to any customer. 1 note it was given is deleted, and it reads it no more.',
    });
    // The lookup's app is not installed on this server, so it cannot look an order up.
    expect(line(page, 'lookups_app')).toMatchObject({
      section: 'missing', text: 'It may look up their Shopify orders, but Shopify is not installed, so it cannot.',
    });
    expect(line(page, 'pause_all')?.text).toMatch(/^Pause AI is on until \d\d:\d\d on \d+ [A-Z][a-z]+, so no automation works/u);

    // Its trigger narrowed to a mailbox that is not connected, then to the one that is but switched off: no new email
    // reaches it, and why; switched on, the mailbox alone, not every one.
    const trigger = f.triggers.store.list().find((each) => each.dish_id === automation_id)!;
    f.triggers.store.update(trigger.trigger_id, { pattern: 'data.mail.other.message.created' });
    expect(line(await read(server, automation_id), 'source')).toMatchObject({
      section: 'missing', text: 'Its triggers take no mailbox you have connected, so no new email reaches it.',
    });
    f.triggers.store.update(trigger.trigger_id, { pattern: 'data.mail.work.message.created', enabled: false });
    expect(line(await read(server, automation_id), 'source')?.text).toBe('None of its triggers is on, so no new email reaches it.');
    f.triggers.store.update(trigger.trigger_id, { enabled: true });
    expect(line(await read(server, automation_id), 'source')?.text).toBe(`It works each new email to ${OWNER} as a case.`);
    // A filter on its trigger lets only some of that mail through, and the line says so.
    f.triggers.store.update(trigger.trigger_id, { filter: { 'record.from': 'ana@shop.example' } });
    expect(line(await read(server, automation_id), 'source')?.text)
      .toBe(`It works each new email to ${OWNER} as a case, when its triggers' filters let it through.`);
    f.triggers.store.update(trigger.trigger_id, { filter: null });
    // A trigger that is off takes nothing: not every mailbox while another is on, nor a mailbox the one on does not take.
    const off = f.triggers.store.create({
      trigger_id: 'trg-what-off', recipe_id: trigger.recipe_id, publisher_id: trigger.publisher_id,
      pattern: 'data.mail.**.created', enabled: false, dish_id: automation_id, created_at: Date.now(),
    });
    expect(line(await read(server, automation_id), 'source')?.text).toBe(`It works each new email to ${OWNER} as a case.`);
    f.triggers.store.update(trigger.trigger_id, { pattern: 'data.mail.other.message.created' });
    f.triggers.store.update(off.trigger_id, { pattern: 'data.mail.work.message.created' });
    expect(line(await read(server, automation_id), 'source')?.text)
      .toBe('Its triggers take no mailbox you have connected, so no new email reaches it.');
    f.triggers.store.remove(off.trigger_id);
    f.triggers.store.update(trigger.trigger_id, { pattern: 'data.mail.work.message.created' });
    // Another AI automation on that mail shares it (§7): it is no rule of the owner's that this one holds back (D-432).
    dishes.set({ ...desk, dish_id: 'dsh_second', name: 'Second desk', is_default: false,
      ai_automation: { ...(desk.ai_automation as object), model_source_id: 'free_pool' } } as never);
    f.triggers.store.create({
      trigger_id: 'trg-second', recipe_id: trigger.recipe_id, publisher_id: trigger.publisher_id,
      pattern: 'data.mail.work.message.created', enabled: true, dish_id: 'dsh_second', created_at: Date.now(),
    });
    expect((await read(server, automation_id)).sections.flatMap((section) => section.lines).map((each) => each.key)
      .filter((key) => /^(?:automation|held_back)\b/u.test(key))).toEqual(['automation:dsh_second', `held_back:${log}`]);
    // A dish that is no AI automation is not found.
    const logger = dishes.list().find((dish) => dish.recipe_id === LOGGER.recipe_id)!;
    await expect(read(server, logger.dish_id)).rejects.toMatchObject({ code: 'not_found' });
  }, 60_000);

  it('its line on the Set up page, made from its What it does, for each recipe the server holds that declares one', async () => {
    const server = await boot({ floor: false, logger: true });
    const { f } = server;
    const lines = async (recipe_id: string) =>
      (await makeAiAutomationCaseRpcHandlers(f.automation!.service)!.handlers['ai_automation.setup'](undefined, OWNER_APP))
        .automations.filter((line) => line.recipe_id === recipe_id);
    const dishes = f.execution.executeDeps.dishStore!;
    const desk = dishes.list().find((dish) => dish.recipe_id === DESK.recipe_id)!;
    // Another recipe that declares one, installed and never switched on.
    f.execution.executeDeps.recipeStore.save(
      { ...DESK, recipe_id: 'd410-returns', metadata: { ...DESK.metadata, name: 'Returns desk' } } as RecipeDefinition,
      'recued-core', 'inline',
    );
    const page = await read(server, desk.dish_id);
    expect(await lines(DESK.recipe_id)).toEqual([{
      recipe_id: DESK.recipe_id, automation_id: desk.dish_id, name: page.name, state: 'todo',
      text: `“${page.name}” is switched on, in rehearsal.`,
      gaps: page.sections.filter((section) => section.key === 'missing' || section.key === 'out_of_date').flatMap((section) => section.lines),
    }]);
    expect((await lines(DESK.recipe_id))[0]!.gaps.map((gap) => gap.key)).toEqual(['model', 'knowledge', 'lookups', 'messenger']);
    expect(await lines('d410-returns'))
      .toEqual([{ recipe_id: 'd410-returns', name: 'Returns desk', state: 'todo', text: '“Returns desk” is not switched on.', gaps: [] }]);
    // The mail log declares none, so it has no line.
    expect(await lines(LOGGER.recipe_id)).toEqual([]);
    // Its dish switched off, as the dish store keeps it: the line says so.
    dishes.set({ ...desk, enabled: false });
    expect((await lines(DESK.recipe_id))[0]).toMatchObject({ state: 'todo', text: `“${page.name}” is switched off.` });
  }, 60_000);
});

describe('D-410 ruling 17, part 4c\'s second step — a change previewed before it goes, through the composed server (§6.1)', () => {
  const OWNER_APP = { instance_id: 'webclient-1', client_kind: 'webclient' } as WsClient;

  it('what the preview names is what the change then does: a rule or a dish switched on, a rule or a dish made, an '
    + 'Always allow turned on; a change that adds nothing names nothing', async () => {
    const server = await boot({ floor: false, taskRule: true, chain: true });
    const { f } = server;
    const preview = (method: string, request: Record<string, unknown>) =>
      makeAiAutomationCaseRpcHandlers(f.automation!.service)!.handlers['ai_automation.record_starts.preview'](
        { method, request } as never, OWNER_APP);
    const dishes = f.execution.executeDeps.dishStore!;
    const automation_id = dishes.list().find((dish) => dish.recipe_id === DESK.recipe_id)!.dish_id;
    const ruleOf = (recipe_id: string) => f.triggers.store.list().find((trigger) => trigger.recipe_id === recipe_id)!;
    const [taskLog, triage, noteLog] = [ruleOf(TASK_RULE.recipe_id), ruleOf(TRIAGE.recipe_id), ruleOf(NOTE_LOG.recipe_id)];
    // What it does's list as the server reads it: each recipe the automation's records start, by its rule.
    const listed = async () => new Set((await f.automation!.service.whatItDoes(automation_id))!.sections
      .flatMap((section) => section.lines).filter((line) => line.key.startsWith('starts:'))
      .map((line) => line.key.slice('starts:'.length)));
    const KINDS = ['task', 'note', 'commitment', 'project', 'asset'];
    const gained = (recipes: unknown[]) => ({
      automations: [{ automation_id, name: 'Front desk', kinds: KINDS, deeper: false, recipes }],
    });

    // A rule switched off, then previewed switched on: named, and then listed.
    await handleTriggersUpdate(f.triggers.triggersDeps, { trigger_id: taskLog.trigger_id, enabled: false });
    expect(await listed()).toEqual(new Set([triage.trigger_id, noteLog.trigger_id]));
    const request = { trigger_id: taskLog.trigger_id, enabled: true };
    expect(await preview('triggers.update', request)).toEqual(gained([
      { trigger_id: taskLog.trigger_id, name: 'Task log', kinds: ['task'], gained: 'starts', preapprovals: [] },
    ]));
    await handleTriggersUpdate(f.triggers.triggersDeps, request);
    expect(await listed()).toEqual(new Set([taskLog.trigger_id, triage.trigger_id, noteLog.trigger_id]));
    // Asked again, now that it is so: nothing to warn of. Nor a rename.
    expect(await preview('triggers.update', request)).toEqual({ automations: [] });
    expect(await preview('dishes.update', { dish_id: triage.dish_id!, name: 'Sort tasks' })).toEqual({ automations: [] });

    // A dish switched off, then previewed switched on: its rule named (by the dish's name), and then listed.
    updateDish(f.dishDeps, triage.dish_id!, { enabled: false, name: 'Sort tasks' });
    expect(await listed()).toEqual(new Set([taskLog.trigger_id, noteLog.trigger_id]));
    expect(await preview('dishes.update', { dish_id: triage.dish_id!, enabled: true })).toEqual(gained([
      { trigger_id: triage.trigger_id, name: 'Sort tasks', kinds: ['task'], gained: 'starts', preapprovals: [] },
    ]));
    updateDish(f.dishDeps, triage.dish_id!, { enabled: true });
    expect(await listed()).toEqual(new Set([taskLog.trigger_id, triage.trigger_id, noteLog.trigger_id]));

    // An Always allow turned on, on a rule its records start: it would act without asking. Once on, asked again, nothing.
    const grant = { trigger: { kind: 'event_trigger', trigger_id: taskLog.trigger_id }, recipe_id: TASK_RULE.recipe_id, writes: ['*'] };
    expect(await preview('collection.contract.grantTriggerPreapproval', grant)).toEqual(gained([
      { trigger_id: taskLog.trigger_id, name: 'Task log', kinds: ['task'], gained: 'acts', preapprovals: [] },
    ]));
    const on = await f.triggerPreapprovals.grant(grant, 'test');
    expect(await preview('collection.contract.grantTriggerPreapproval', grant)).toEqual({ automations: [] });
    // Switched off and previewed on again: it acts without asking, so its Always allow is named, to be offered off.
    await handleTriggersUpdate(f.triggers.triggersDeps, { trigger_id: taskLog.trigger_id, enabled: false });
    const view = (await f.triggerPreapprovals.list('test')).find((each) => each.id === on.id)!;
    expect(await preview('triggers.update', request)).toEqual(gained([{
      trigger_id: taskLog.trigger_id, name: 'Task log', kinds: ['task'], gained: 'starts',
      preapprovals: [{ id: on.id, description: view.description }],
    }]));

    // A rule made on a recipe that has a dish: on its main dish, named, and then listed under its real id.
    const made = { recipe_id: NOTE_LOG.recipe_id, publisher_id: noteLog.publisher_id, pattern: 'data.work.project.item.created' };
    expect(await preview('triggers.create', made)).toEqual(gained([
      { trigger_id: NEW_TRIGGER_ID, name: 'Note log', kinds: ['project'], gained: 'starts', preapprovals: [] },
    ]));
    const before = await listed();
    const { trigger } = await handleTriggersCreate(f.triggers.triggersDeps, made);
    expect(trigger.dish_id).toBe(noteLog.dish_id);
    expect(await listed()).toEqual(new Set([...before, trigger.trigger_id]));

    // A second dish of a recipe: its own rule made and switched on with it, named by the dish, and then listed.
    const second = { recipe_id: TRIAGE.recipe_id, publisher_id: triage.publisher_id, name: 'Triage two' };
    const previewed = await preview('dishes.create', second);
    expect(previewed).toEqual(gained([
      { trigger_id: expect.any(String), name: 'Triage two', kinds: ['task'], gained: 'starts', preapprovals: [] },
    ]));
    const { dish } = createDish(f.dishDeps, second);
    const rows = f.triggers.store.list().filter((row) => row.dish_id === dish.dish_id);
    expect(rows.map((row) => [row.pattern, row.enabled])).toEqual([['data.work.task.item.created', true]]);
    expect(await listed()).toEqual(new Set([...before, trigger.trigger_id, rows[0]!.trigger_id]));
    // The preview's copy made nothing on the server: no dish or rule under its own ids, before or after.
    expect(dishes.get(NEW_DISH_ID)).toBeNull();
    expect(f.triggers.store.get(NEW_TRIGGER_ID)).toBeNull();
    expect(f.triggers.store.list().some((row) => row.trigger_id === previewed.automations[0]!.recipes[0]!.trigger_id)).toBe(false);
  }, 60_000);

  it('a new AI automation is previewed where it is told where its AI runs: made so, before its dish is made; made with '
    + 'none, as a schedule or a timer makes a main dish, once its model is chosen', async () => {
    const server = await boot({ floor: false, taskRule: true });
    const { f } = server;
    const preview = (method: string, request: Record<string, unknown>) =>
      makeAiAutomationCaseRpcHandlers(f.automation!.service)!.handlers['ai_automation.record_starts.preview'](
        { method, request } as never, OWNER_APP);
    const taskLog = f.triggers.store.list().find((trigger) => trigger.recipe_id === TASK_RULE.recipe_id)!;
    const chosen = { ...newDishAiAutomation(), model_source_id: 'free_pool' };
    const starts = (name: string, automation_id?: string) => ({ automations: [{
      ...(automation_id !== undefined ? { automation_id } : {}), name, kinds: ['task', 'note', 'commitment', 'project', 'asset'],
      deeper: false, recipes: [{ trigger_id: taskLog.trigger_id, name: 'Task log', kinds: ['task'], gained: 'starts', preapprovals: [] }],
    }] });
    // Made by the switch-on form, its model chosen: every rule its records would start, before its dish is made.
    const request = { recipe_id: DESK.recipe_id, publisher_id: 'recued-core', name: 'Second desk', ai_automation: chosen };
    expect(await preview('dishes.create', request)).toEqual(starts('Second desk'));
    const { dish } = createDish(f.dishDeps, request);
    const page = (await f.automation!.service.whatItDoes(dish.dish_id))!;
    expect(page.sections.flatMap((section) => section.lines).filter((line) => line.key.startsWith('starts:'))
      .map((line) => line.key)).toEqual([`starts:${taskLog.trigger_id}`]);

    // Made as a new one starts, with no model chosen, as `mainDishFor` makes a recipe's main dish for a schedule or a
    // timer (through `createDish`): it hands nothing, so there is nothing to say yet.
    const bare = { recipe_id: DESK.recipe_id, publisher_id: 'recued-core', name: 'Third desk' };
    expect(await preview('dishes.create', bare)).toEqual({ automations: [] });
    const { dish: third } = createDish(f.dishDeps, bare);
    expect(third.ai_automation).toEqual(newDishAiAutomation());
    // Its model chosen: the warning stands there, with every rule its records would start.
    expect(await preview('dishes.update', { dish_id: third.dish_id, ai_automation: chosen }))
      .toEqual(starts('Third desk', third.dish_id));
  }, 60_000);

  it('⛔ the server\'s preview reads the reconcile\'s own recipes, vendors and groups, and compiles a rule\'s `on` as the '
    + 'trigger rpcs do: the test server\'s is not a copy', () => {
    const source = readFileSync(fileURLToPath(new URL('../serve/compose-listeners.ts', import.meta.url)), 'utf8');
    const call = source.indexOf('composeAiAutomation({');
    const at = source.indexOf('\n        recordStartsPreview: {\n', call);
    expect(call).toBeGreaterThan(-1);
    expect(at).toBeGreaterThan(call);
    expect(source.slice(call, at)).not.toMatch(/\n {6}\}\)\n/u);
    const reader = source.slice(at, source.indexOf('\n        },\n', at));
    expect(reader).toMatch(/\n\s*stored: \(\) => execution\.executeDeps\.recipeStore\.listStored\(\),\n/u);
    expect(reader).toMatch(/\n\s*vendorEntities: eventTriggersBundle\.getVendorEntities,\n/u);
    expect(reader).toMatch(/\n\s*groupOverlay: group_id => execution\.executeDeps\.dishGroupStore\?\.get\(group_id\)\?\.config_overlay,\n/u);
    expect(reader).toMatch(/\n\s*recipeAiAutomation: recipe_id => recipeDeclaresAiAutomation\(execution\.executeDeps\.recipeStore\.get\(recipe_id\)\),\n/u);
    expect(reader).toMatch(/\n\s*shorthand: previewShorthand\(eventTriggersBundle\.triggersDeps\.mailFactTypes !== undefined\n/u);
    // Slice 2d — Discover's install, read with the deps its rpc is handed, unmarked.
    expect(reader).toMatch(
      /\n\s*recipeInstallBySlug: slug => recipeInstallBySlugRow\(packInstallDepsWithComposition, slug, \{ install: false \}\),\n/u);
    // A reviewed dependency update's apply, read from the store the apply reads.
    expect(reader).toMatch(/\n\s*packUpdateApplied: raw => packUpdateApplyWrites\(packUpdateDeps\.store, raw\),\n/u);
    // A pack's install, by its own walk run as a plan, from the deps the install's rpcs are handed.
    expect(reader).toMatch(
      /\n\s*packInstalled: \(method, raw\) => packInstallWrites\(packInstallDepsWithComposition, method, raw\),\n/u);
    // The reconcile the server runs reads the same pieces (`wire-event-triggers.ts`).
    const wire = readFileSync(fileURLToPath(new URL('../composition/bin/wire-event-triggers.ts', import.meta.url)), 'utf8');
    expect(wire).toMatch(/\n\s*const groupOverlay = \(group_id: string\) => executeDeps\.dishGroupStore\?\.get\(group_id\)\?\.config_overlay;\n/u);
    expect(wire).toMatch(/\n\s*listStored: \(\) => executeDeps\.recipeStore\.listStored\(\),\n/u);
    expect(wire).toMatch(/\n\s*getVendorEntities: reconcilerDeps\.getVendorEntities,\n/u);
  });

  it('slice 2b — an ask answered "Always allow for this trigger", on a rule its tasks start: previewed as acting without '
    + 'asking, and the answer then turns on what the preview named', async () => {
    const server = await boot({ floor: false, taskRule: true, chain: true });
    const { f } = server;
    const preview = (method: string, request: Record<string, unknown>) =>
      makeAiAutomationCaseRpcHandlers(f.automation!.service)!.handlers['ai_automation.record_starts.preview'](
        { method, request } as never, OWNER_APP);
    const triage = f.triggers.store.list().find((trigger) => trigger.recipe_id === TRIAGE.recipe_id)!;
    const automation_id = f.execution.executeDeps.dishStore!.list().find((dish) => dish.recipe_id === DESK.recipe_id)!.dish_id;
    // The automation's task, approved: it starts Triage, whose note waits for the owner and offers its Always allow.
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const turn = server.turnFor('m-1')!;
    expect(await f.app.chatDeps!.orchestrator.dispatch.dispatchTool({
      session_id: turn.session_id, turn_id: 'turn-1', tool_name: 'work.create', picker_target: 'self',
      arg_values: { kind: 'task', title: 'Call Ana back about Saturday' }, execution_source: turn.automation_source!,
    } as never)).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    const block = f.execution.notificationBlock!;
    const [made] = await block.listUnresolvedAsks();
    expect(await block.submitAnswer({ ask_id: made!.ask_id, option: 'approve', via: 'ui' })).toBe('answered');
    const held = async () => (await block.listUnresolvedAsks())
      .find((ask) => (ask.handler_payload as { recipe_id?: unknown }).recipe_id === TRIAGE.recipe_id);
    await vi.waitFor(async () => expect(await held()).toBeDefined());
    const ask = (await held())!;
    expect(ask.options.map((option) => option.id)).toEqual(['approve', 'allow_trigger', 'deny']);
    // Approved once: nothing turned on. Always allow: Triage would act on the automation's tasks without asking.
    await expect(preview('notification.submitAnswer', { ask_id: ask.ask_id, option_id: 'approve' }))
      .resolves.toEqual({ automations: [] });
    await expect(preview('notification.submitAnswer', { ask_id: ask.ask_id, option_id: 'allow_trigger' })
      .then((always) => always.automations.map((each) => [each.automation_id, each.recipes.map((recipe) =>
        [recipe.trigger_id, recipe.name, recipe.kinds, recipe.gained, recipe.preapprovals])])))
      .resolves.toEqual([[automation_id, [[triage.trigger_id, 'Triage', ['task'], 'acts', []]]]]);
    // So answered: the one Always allow the Contracts page lists is that rule's, as the preview said.
    expect(await block.submitAnswer({ ask_id: ask.ask_id, option: 'allow_trigger', via: 'ui' })).toBe('answered');
    await vi.waitFor(async () => expect((await f.triggerPreapprovals.list('test'))
      .filter((view) => view.state === 'live').map((view) => view.trigger))
      .toEqual([{ kind: 'event_trigger', trigger_id: triage.trigger_id }]));
    // Asked again, the ask is answered: nothing more to turn on.
    await expect(preview('notification.submitAnswer', { ask_id: ask.ask_id, option_id: 'allow_trigger' }))
      .resolves.toEqual({ automations: [] });
  }, 60_000);

  it('⛔ slice 2b — the server\'s preview reads an activation\'s review from its one rehearsal store, and an ask\'s offer '
    + 'from its block and the checkpoints its holds keep: the test server\'s ask reader is not a copy', () => {
    const source = readFileSync(fileURLToPath(new URL('../serve/compose-listeners.ts', import.meta.url)), 'utf8');
    const at = source.indexOf('\n        recordStartsPreview: {\n', source.indexOf('composeAiAutomation({'));
    expect(at).toBeGreaterThan(-1);
    const reader = source.slice(at, source.indexOf('\n        },\n', at));
    expect(reader).toMatch(/\n\s*const reviewed = await automationRehearsalDeps\.store\.reviewed\(target, review_id\);\n/u);
    expect(reader).toMatch(new RegExp(['askAlwaysAllowsRules: askAlwaysAllowsRulesOf\\(\\{',
      'getAsk: ask_id => execution\\.notificationBlock!\\.getAsk\\(ask_id\\),',
      'getCheckpoint: checkpoint_id => execution\\.executeDeps\\.checkpointStore!\\.get\\(checkpoint_id\\),'].join('\\n\\s*'), 'u'));
    // One rehearsal store: the one its rpcs prepare and activate through.
    expect(source.match(/createAutomationRehearsalStore\(/gu)).toHaveLength(1);
  });

  it('slice 2c — a recipe saved in the Kitchen whose rule now follows what the automation makes: named before, as the '
    + 'rule it was, and then listed; the preview wrote nothing', async () => {
    const server = await boot({ floor: false, logger: true, taskRule: true });
    const { f } = server;
    const preview = (method: string, request: Record<string, unknown>) =>
      makeAiAutomationCaseRpcHandlers(f.automation!.service)!.handlers['ai_automation.record_starts.preview'](
        { method, request } as never, OWNER_APP);
    const recipes = f.execution.executeDeps.recipeStore;
    // As compose-listeners has it: a recipe written reconciles its rules.
    recipes.setOnMutated(() => f.triggers.reconcile());
    const save = (request: Record<string, unknown>) =>
      makeRecipeSaveHandlers({ store: recipes })!.handlers['recipe.save'](request as never, OWNER_APP);
    const automation_id = f.execution.executeDeps.dishStore!.list().find((dish) => dish.recipe_id === DESK.recipe_id)!.dish_id;
    const rulesOf = (recipe_id: string) => f.triggers.store.list().filter((trigger) => trigger.recipe_id === recipe_id);
    const [taskLog] = rulesOf(TASK_RULE.recipe_id), [mailLog] = rulesOf(LOGGER.recipe_id);
    const listed = async () => new Set((await f.automation!.service.whatItDoes(automation_id))!.sections
      .flatMap((section) => section.lines).filter((line) => line.key.startsWith('starts:'))
      .map((line) => line.key.slice('starts:'.length)));
    // The mail log is on, and the automation's records start none of it.
    expect(mailLog!.enabled).toBe(true);
    expect(await listed()).toEqual(new Set([taskLog!.trigger_id]));

    // Saved on each new task instead: its rule, carried over on, would start, named as the rule it was.
    const request = { recipe: { ...LOGGER, version: 2, event_triggers: [{ event: 'data.work.task.item.created' }] }, publisher_id: 'recued-core' };
    await expect(preview('recipe.save', request)).resolves.toEqual({ automations: [{
      automation_id, name: 'Front desk', kinds: ['task', 'note', 'commitment', 'project', 'asset'], deeper: false,
      recipes: [{ trigger_id: mailLog!.trigger_id, name: 'Mail log', kinds: ['task'], gained: 'starts', preapprovals: [] }],
    }] });
    // The preview wrote nothing: the recipe and its rule as they were.
    expect(recipes.get(LOGGER.recipe_id)!.version).toBe(1);
    expect(rulesOf(LOGGER.recipe_id)).toEqual([mailLog]);
    // Saved: its rule follows, on, and What it does lists it.
    await save(request);
    const [carried] = rulesOf(LOGGER.recipe_id);
    expect([carried!.pattern, carried!.enabled, carried!.dish_id]).toEqual(['data.work.task.item.created', true, mailLog!.dish_id]);
    expect(await listed()).toEqual(new Set([taskLog!.trigger_id, carried!.trigger_id]));
    // Asked again, now that it is so: nothing to warn of.
    expect(await preview('recipe.save', request)).toEqual({ automations: [] });
    // A reviewed release's activation: this server keeps no releases, and says it cannot read one.
    await expect(preview('recipe.release.activate', { recipe_id: LOGGER.recipe_id, expected_revision: 1, review_id: 'rv_1',
      request_id: 'rq_1' })).rejects.toThrow('This server cannot read what an activation would let its AI automations start.');
  }, 60_000);

  it('slice 2d — a recipe installed from Discover whose rule now follows what the automation makes: read as the install '
    + 'reads it, unmarked, and named before as the rule it was; installed, it is listed', async () => {
    const server = await boot({ floor: false, logger: true, taskRule: true });
    const { f } = server;
    const preview = (method: string, request: Record<string, unknown>) =>
      makeAiAutomationCaseRpcHandlers(f.automation!.service)!.handlers['ai_automation.record_starts.preview'](
        { method, request } as never, OWNER_APP);
    const recipes = f.execution.executeDeps.recipeStore;
    // As compose-listeners has it: a recipe written reconciles its rules.
    recipes.setOnMutated(() => f.triggers.reconcile());
    const automation_id = f.execution.executeDeps.dishStore!.list().find((dish) => dish.recipe_id === DESK.recipe_id)!.dish_id;
    const rulesOf = (recipe_id: string) => f.triggers.store.list().filter((trigger) => trigger.recipe_id === recipe_id);
    const [taskLog] = rulesOf(TASK_RULE.recipe_id), [mailLog] = rulesOf(LOGGER.recipe_id);
    const listed = async () => new Set((await f.automation!.service.whatItDoes(automation_id))!.sections
      .flatMap((section) => section.lines).filter((line) => line.key.startsWith('starts:'))
      .map((line) => line.key.slice('starts:'.length)));
    // The marketplace, serving the mail log's next version as the apex serves it: on each new task instead. Each read
    // is kept, marked as an install started or not.
    const next = { ...LOGGER, version: 2, event_triggers: [{ event: 'data.work.task.item.created' }] };
    const reads: Array<{ slug: string; install: boolean }> = [];
    let down = false;
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      if (down) throw new Error('offline');
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const slug = decodeURIComponent(url.slice(url.lastIndexOf('/') + 1).replace(/\.json$/u, ''));
      reads.push({ slug, install: new Headers(init?.headers).has(INSTALL_MANIFEST_MARKER_HEADER) });
      if (slug !== LOGGER.recipe_id) return new Response('{}', { status: 404 });
      return new Response(JSON.stringify({ recipe_id: LOGGER.recipe_id, publisher_id: 'recued-core', version: 2, recipe: next }),
        { status: 200, headers: { 'content-type': 'application/json' } });
    });
    try {
      const request = { slug: LOGGER.recipe_id };
      await expect(preview('recipe.installBySlug', request)).resolves.toEqual({ automations: [{
        automation_id, name: 'Front desk', kinds: ['task', 'note', 'commitment', 'project', 'asset'], deeper: false,
        recipes: [{ trigger_id: mailLog!.trigger_id, name: 'Mail log', kinds: ['task'], gained: 'starts', preapprovals: [] }],
      }] });
      // Read once, unmarked, and nothing written: the recipe and its rule as they were.
      expect(reads).toEqual([{ slug: LOGGER.recipe_id, install: false }]);
      expect(recipes.get(LOGGER.recipe_id)!.version).toBe(1);
      expect(rulesOf(LOGGER.recipe_id)).toEqual([mailLog]);
      // A recipe the marketplace does not have installs nothing: nothing to warn of.
      await expect(preview('recipe.installBySlug', { slug: 'd410-not-there' })).resolves.toEqual({ automations: [] });
      // A marketplace that does not answer is said so, never taken as nothing.
      down = true;
      await expect(preview('recipe.installBySlug', request)).rejects.toThrow(
        'Recued could not read the recipe from the marketplace to check it.');
      down = false;
      // Installed through the install its rpc runs, its read marked: its rule follows, on, and What it does lists it. The
      // recipe there is the owner's own, so they are asked about that too (D-182).
      const { packInstallDeps } = composePackInstallRpcDeps({ recipeStore: recipes });
      expect((await installRecipeBySlug(packInstallDeps!, request)).result).toMatchObject({ ok: false, failure: { code: 'own_recipe' } });
      reads.length = 0;
      const { result } = await installRecipeBySlug(packInstallDeps!, { ...request, own_recipe: 'replace' });
      expect(result.ok).toBe(true);
      expect(reads).toEqual([{ slug: LOGGER.recipe_id, install: true }]);
      const [carried] = rulesOf(LOGGER.recipe_id);
      expect([carried!.pattern, carried!.enabled, carried!.dish_id]).toEqual(['data.work.task.item.created', true, mailLog!.dish_id]);
      expect(await listed()).toEqual(new Set([taskLog!.trigger_id, carried!.trigger_id]));
      // Asked again, now that it is so: nothing to warn of.
      expect(await preview('recipe.installBySlug', request)).toEqual({ automations: [] });
    } finally {
      vi.unstubAllGlobals();
    }
  }, 60_000);

  it('slice 2c — an Always allow an edit ended: the version it was given for, written back, is previewed acting without '
    + 'asking under it, and the save brings it back', async () => {
    const server = await boot({ floor: false, taskRule: true });
    const { f } = server;
    const preview = (method: string, request: Record<string, unknown>) =>
      makeAiAutomationCaseRpcHandlers(f.automation!.service)!.handlers['ai_automation.record_starts.preview'](
        { method, request } as never, OWNER_APP);
    const recipes = f.execution.executeDeps.recipeStore;
    recipes.setOnMutated(() => f.triggers.reconcile());
    const save = (request: Record<string, unknown>) =>
      makeRecipeSaveHandlers({ store: recipes })!.handlers['recipe.save'](request as never, OWNER_APP);
    const automation_id = f.execution.executeDeps.dishStore!.list().find((dish) => dish.recipe_id === DESK.recipe_id)!.dish_id;
    const taskLog = f.triggers.store.list().find((trigger) => trigger.recipe_id === TASK_RULE.recipe_id)!;
    const on = await f.triggerPreapprovals.grant({ trigger: { kind: 'event_trigger', trigger_id: taskLog.trigger_id },
      recipe_id: TASK_RULE.recipe_id, writes: ['*'] }, 'test');
    const viewOf = async () => (await f.triggerPreapprovals.list('test')).find((view) => view.id === on.id)!;
    expect((await viewOf()).state).toBe('live');
    // Edited: its Always allow ends, and the rule asks. Less than it did: nothing to warn of.
    const edited = { recipe: { ...TASK_RULE, version: 2, metadata: { ...TASK_RULE.metadata, description: 'Notes each task.' } },
      publisher_id: 'recued-core' };
    await expect(preview('recipe.save', edited)).resolves.toEqual({ automations: [] });
    await save(edited);
    expect((await viewOf()).state).toBe('outdated');
    // Written back as it was when allowed: it would act without asking again, under that Always allow.
    const back = { recipe: TASK_RULE, publisher_id: 'recued-core' };
    await expect(preview('recipe.save', back)).resolves.toEqual({ automations: [{
      automation_id, name: 'Front desk', kinds: ['task', 'note', 'commitment', 'project', 'asset'], deeper: false,
      recipes: [{ trigger_id: taskLog.trigger_id, name: 'Task log', kinds: ['task'], gained: 'acts',
        preapprovals: [{ id: on.id, description: (await viewOf()).description }] }],
    }] });
    await save(back);
    expect((await viewOf()).state).toBe('live');
    expect(await preview('recipe.save', back)).toEqual({ automations: [] });
  }, 60_000);

  it('slice 2c — a recipe saved with a step that now makes notes: the rule notes start is named, through it, as the '
    + 'server reads that step', async () => {
    const server = await boot({ floor: false, taskRule: true, chain: true });
    const { f } = server;
    const preview = (method: string, request: Record<string, unknown>) =>
      makeAiAutomationCaseRpcHandlers(f.automation!.service)!.handlers['ai_automation.record_starts.preview'](
        { method, request } as never, OWNER_APP);
    const rulesOf = (recipe_id: string) => f.triggers.store.list().filter((trigger) => trigger.recipe_id === recipe_id);
    const [noteLog] = rulesOf(NOTE_LOG.recipe_id), [triage] = rulesOf(TRIAGE.recipe_id);
    const automation_id = f.execution.executeDeps.dishStore!.list().find((dish) => dish.recipe_id === DESK.recipe_id)!.dish_id;
    // The automation makes only tasks (column 4 Not allowed, as above), and Triage is off: nothing its records start
    // makes a note, so the note log is not reached.
    const dishes = f.execution.executeDeps.dishStore!;
    const desk = dishes.get(automation_id)!;
    const closed = (row: GridRow): GridRow => [row[0], row[1], row[2], 'not_allowed', row[4]];
    const balanced = GRID_PRESETS.balanced;
    dishes.set({ ...desk, ai_automation: { ...desk.ai_automation!, grid: { preset: 'custom', cells: {
      routine: closed(balanced.routine), normal: closed(balanced.normal), important: closed(balanced.important),
      critical: closed(balanced.critical),
    } } } });
    updateDish(f.dishDeps, triage!.dish_id!, { enabled: false });
    const withNote = { ...TASK_RULE, version: 2, steps: [...TASK_RULE.steps, { ...TRIAGE.steps[0]!, id: 'make_note' }] };
    await expect(preview('recipe.save', { recipe: withNote, publisher_id: 'recued-core' })).resolves.toEqual({ automations: [{
      automation_id, name: 'Front desk', kinds: ['task'], deeper: false,
      recipes: [{ trigger_id: noteLog!.trigger_id, name: 'Note log', kinds: ['note'], gained: 'starts', through: 'Task log',
        preapprovals: [] }],
    }] });
    // Its steps as they are: nothing.
    await expect(preview('recipe.save', { recipe: TASK_RULE, publisher_id: 'recued-core' })).resolves.toEqual({ automations: [] });
  }, 60_000);

  it('⛔ slice 2c — the server\'s preview reads a recipe written as What it does reads one installed, and a release\'s '
    + 'draft from the one store its rpcs activate through; a recipe written reconciles its rules, as the copy does', () => {
    const source = readFileSync(fileURLToPath(new URL('../serve/compose-listeners.ts', import.meta.url)), 'utf8');
    const at = source.indexOf('\n        recordStartsPreview: {\n', source.indexOf('composeAiAutomation({'));
    expect(at).toBeGreaterThan(-1);
    const reader = source.slice(at, source.indexOf('\n        },\n', at));
    expect(reader).toMatch(/\n\s*recipeMakes: recipeDefinitionMakesOf\(recipeOps\),\n/u);
    expect(reader).toMatch(/\n\s*releaseReviewed: \(recipe_id, review_id\) => recipeReleases\.reviewed\(recipe_id, review_id, \(\) => \{\}\),\n/u);
    // What it does reads a recipe's ops the same way, and the release store is the one its rpcs are handed.
    expect(source).toMatch(/\n\s*makes: recipeMakesOf\(\{ recipes: execution\.executeDeps\.recipeStore, \.\.\.recipeOps \}\),\n/u);
    expect(source).toMatch(/\n\s*const recipeReleases = recipeReleaseDeps\?\.store;\n/u);
    expect(source.match(/createRecipeReleaseStore\(/gu)).toHaveLength(1);
    expect(source).toMatch(/\n\s*execution\.executeDeps\.recipeStore\.setOnMutated\(\(\) => \{\n\s*eventTriggersBundle\?\.reconcile\(\);\n/u);
  });

  it('slice 2d — a pack installed from the marketplace whose recipe\'s rule now follows what the automation makes: read '
    + 'as the install reads it, unmarked, and named before as the rule it was; installed, it is listed', async () => {
    const server = await boot({ floor: false, logger: true, taskRule: true });
    const { f } = server;
    const preview = (method: string, request: Record<string, unknown>) =>
      makeAiAutomationCaseRpcHandlers(f.automation!.service)!.handlers['ai_automation.record_starts.preview'](
        { method, request } as never, OWNER_APP);
    const recipes = f.execution.executeDeps.recipeStore;
    // As compose-listeners has it: a recipe written reconciles its rules.
    recipes.setOnMutated(() => f.triggers.reconcile());
    const automation_id = f.execution.executeDeps.dishStore!.list().find((dish) => dish.recipe_id === DESK.recipe_id)!.dish_id;
    const rulesOf = (recipe_id: string) => f.triggers.store.list().filter((trigger) => trigger.recipe_id === recipe_id);
    const [taskLog] = rulesOf(TASK_RULE.recipe_id), [mailLog] = rulesOf(LOGGER.recipe_id);
    const listed = async () => new Set((await f.automation!.service.whatItDoes(automation_id))!.sections
      .flatMap((section) => section.lines).filter((line) => line.key.startsWith('starts:'))
      .map((line) => line.key.slice('starts:'.length)));
    // The marketplace, serving a pack with the mail log's next version as the apex serves them: on each new task
    // instead. Each read is kept, marked as an install started or not.
    const next = { ...LOGGER, version: 2, event_triggers: [{ event: 'data.work.task.item.created' }] };
    const PACK = {
      manifest_version: 1, slug: 'd410-mail-log-pack', publisher: 'recued-core', name: 'Mail log pack',
      description: 'The mail log, on tasks.', version: 1, recipes: [{ slug: LOGGER.recipe_id, version: 2 }],
      requires: ['install_bulk_pack'], tags: [],
    };
    const reads: Array<{ slug: string; install: boolean }> = [];
    let down = false;
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      if (down) throw new Error('offline');
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const slug = decodeURIComponent(url.slice(url.lastIndexOf('/') + 1).replace(/\.json$/u, ''));
      reads.push({ slug, install: new Headers(init?.headers).has(INSTALL_MANIFEST_MARKER_HEADER) });
      const body = url.includes('/packs/') && slug === PACK.slug ? PACK
        : url.includes('/recipes/') && slug === LOGGER.recipe_id
          ? { recipe_id: LOGGER.recipe_id, publisher_id: 'recued-core', version: 2, recipe: next } : undefined;
      if (body === undefined) return new Response('{}', { status: 404 });
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    try {
      const request = { slug: PACK.slug, granted_permissions: ['install_bulk_pack'] };
      await expect(preview('packs.installBySlug', request)).resolves.toEqual({ automations: [{
        automation_id, name: 'Front desk', kinds: ['task', 'note', 'commitment', 'project', 'asset'], deeper: false,
        recipes: [{ trigger_id: mailLog!.trigger_id, name: 'Mail log', kinds: ['task'], gained: 'starts', preapprovals: [] }],
      }] });
      // Read unmarked, and nothing written: the recipe and its rule as they were.
      expect(reads).toEqual([{ slug: PACK.slug, install: false }, { slug: LOGGER.recipe_id, install: false }]);
      expect(recipes.get(LOGGER.recipe_id)!.version).toBe(1);
      expect(rulesOf(LOGGER.recipe_id)).toEqual([mailLog]);
      // A pack the marketplace does not have installs nothing, nor does a request the install refuses: nothing to warn
      // of. A marketplace that does not answer is said so, never taken as nothing.
      await expect(preview('packs.installBySlug', { ...request, slug: 'd410-not-there' })).resolves.toEqual({ automations: [] });
      await expect(preview('packs.install', { pack_slug: PACK.slug })).resolves.toEqual({ automations: [] });
      down = true;
      await expect(preview('packs.installBySlug', request)).rejects.toThrow('offline');
      down = false;
      // Installed through the install its rpc runs, its reads marked: its rule follows, on, and What it does lists it.
      // The mail log is the owner's own here, so they agreed that the pack's takes its place (D-182).
      reads.length = 0;
      const { result } = await installPackBySlug(composePackInstallRpcDeps({ recipeStore: recipes }).packInstallDeps!,
        { ...request, replace_own_recipes: [LOGGER.recipe_id] });
      expect(result.ok).toBe(true);
      expect(reads).toEqual([{ slug: PACK.slug, install: true }, { slug: LOGGER.recipe_id, install: true }]);
      const [carried] = rulesOf(LOGGER.recipe_id);
      expect([carried!.pattern, carried!.enabled, carried!.dish_id]).toEqual(['data.work.task.item.created', true, mailLog!.dish_id]);
      expect(await listed()).toEqual(new Set([taskLog!.trigger_id, carried!.trigger_id]));
      // Asked again, now that it is so: nothing to warn of.
      expect(await preview('packs.installBySlug', request)).toEqual({ automations: [] });
    } finally {
      vi.unstubAllGlobals();
    }
  }, 60_000);
});

describe('D-410 slice 3 — one worker per thread (§7, §15.4), through the composed dispatcher', () => {
  it('a thread the automation holds starts none of the other rules; mail it does not work starts them as before', async () => {
    const server = await boot({ floor: false, logger: true });
    const now = Date.now();
    await server.deliver(email('m-held', 'ana@shop.example', 'pass', now));
    const started = async () => (await server.f.fired()).map((activity) => activity.recipe_id);
    expect(await started()).toEqual([DESK.recipe_id]);
    expect(server.turns).toHaveLength(1);

    // The owner's own mail in another thread: the automation does not work it, so the other rule runs on it.
    await server.deliver(email('m-own', OWNER, 'pass', now + 1000));
    expect((await started()).filter((recipe_id) => recipe_id === LOGGER.recipe_id)).toHaveLength(1);
    expect(server.turns).toHaveLength(1);
  }, 60_000);

  it('D-410 ruling 28 — the owner\'s email that pinned its mailbox\'s checker is theirs: no case, and the other rule runs on it',
    async () => {
    const server = await boot({ floor: false, logger: true });
    const pins = server.f.collection.mailCheckerPins!;
    const code = (pins.start(OWNER, 'work') as { code: string }).code;
    // Its store settled as an IMAP mailbox's settles it when the email lands: a Gmail mailbox needs no pin, but the store
    // and the automation's reading of it are the same.
    expect(pins.arrived({
      from: 'Me <me@personal.example>', subject: `Pin ${code}`, body_text: '',
      headers: { 'authentication-results': 'mx.google.com; dmarc=pass header.from=personal.example' },
      rfc_message_id: '<m-pin@personal.example>',
    } as never, OWNER)).toBe(true);
    const now = Date.now();
    const started = async () => (await server.f.fired()).map((activity) => activity.recipe_id);
    await server.deliver(email('m-pin', 'me@personal.example', 'pass', now));
    expect(server.turnFor('m-pin')).toBeUndefined();
    expect((await started()).filter((recipe_id) => recipe_id === LOGGER.recipe_id)).toHaveLength(1);
    // Only that email: the next one from the address is worked as any customer's.
    await server.deliver(email('m-after', 'me@personal.example', 'pass', now + 1000));
    expect(server.turnFor('m-after')).toBeDefined();
  }, 60_000);

  it('its dish switched off, it claims no new thread: the other rule works a customer\'s email, and no turn starts', async () => {
    const server = await boot({ floor: false, logger: true });
    const dishes = server.f.execution.executeDeps.dishStore!;
    const desk = dishes.list().find((dish) => dish.recipe_id === DESK.recipe_id)!;
    dishes.set({ ...desk, enabled: false });
    await server.deliver(email('m-dark', 'ana@shop.example', 'pass', Date.now()));
    const started = (await server.f.fired()).map((activity) => activity.recipe_id);
    expect(started).toEqual([LOGGER.recipe_id]);
    expect(server.turns).toHaveLength(0);
  }, 60_000);
});

/** What an AI automation's ask is read from, as `compose-listeners` composes it: its hold, its case, its log, its dish. */
const askDepsOf = (server: Awaited<ReturnType<typeof boot>>) => {
  const { execution, automation, dishDeps } = server.f;
  return aiAutomationAskDeps({
    getCheckpoint: (id: string) => execution.executeDeps.checkpointStore!.get(id),
    service: () => automation?.service,
    dishOf: (dish_id: string) => dishDeps.store.get(dish_id),
    recipeNameOf: (recipe_id: string) => execution.executeDeps.recipeStore.get(recipe_id)?.metadata.name,
    chatTitleOf: (chat_session_id: string) => server.f.app.chatDeps?.store.getSession(chat_session_id)?.title,
  });
};
/** `notification.pending_asks` as `compose-listeners` wires it, over the composed server's holds and asks. */
const pendingAsks = async (
  server: Awaited<ReturnType<typeof boot>>,
  /** D-410 slice 10, part 3 — a dep replaced, to see what one that fails costs. */
  over: Partial<Parameters<typeof handlePendingAsks>[0]> = {},
) => {
  const { storage, execution, app } = server.f;
  const checkpoints = execution.executeDeps.checkpointStore!;
  return (await handlePendingAsks({
    listOpenAsks: () => execution.notificationBlock!.listOpenAsks(),
    resolveAskDetails: createAskCardDetailResolver({
      getCheckpoint: (id: string) => checkpoints.get(id),
      getAnchor: (run_id: string) => storage.auditLog!.get(run_id),
      resolveArgEditSchema: (operationId, prefilledArgs) =>
        resolveArgEditSchema(operationId, prefilledArgs, buildResolverDeps(storage.localManifestStore)),
      lookupRequestSchema: (operationId) =>
        buildResolverDeps(storage.localManifestStore).lookupOperation(operationId)?.request_schema,
    }),
    findAskChatPlan: createAskChatPlanFinder(app.chatDeps!.planApprovalStore!),
    findAskAiAutomation: createAskAiAutomationFinder(askDepsOf(server)),
    findHeldBatchCalls: createHeldBatchCallsFinder(askDepsOf(server)),
    ...over,
  })).asks;
};

describe('D-410 slice 4a — the case\'s reply, through the composed server', () => {
  const automationOf = (turn: ChatTurnInput) =>
    (turn.automation_source as ExecutionSource & { ai_automation: { automation_id: string } }).ai_automation.automation_id;
  /** The case's turn answers the sender, through the chat's own gate (as the model's call goes). */
  const reply = (server: Awaited<ReturnType<typeof boot>>, turn: ChatTurnInput, turn_id: string, args: Record<string, unknown>) =>
    server.f.app.chatDeps!.orchestrator.dispatch.dispatchTool({
      session_id: turn.session_id, turn_id, tool_name: 'case.reply', arg_values: args, picker_target: 'self',
      execution_source: turn.automation_source!,
    } as never);

  it('asks in rehearsal; approved with its text changed, it goes to the sender in the email\'s thread, once', async () => {
    const server = await boot({ floor: false, send: true });
    const now = Date.now();
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', now));
    const turn = server.turnFor('m-1')!;
    const turn_id = await server.runCaseTurn(turn);
    // The model names someone else: whom a reply answers is the case's.
    expect(await reply(server, turn, turn_id, { body: 'We open 9 to 1 on Saturdays.', to: 'someone@else.example' }))
      .toMatchObject({ ok: false, reason: 'awaiting_approval' });
    const service = server.f.automation!.service;
    const [action] = service.actionsOf(automationOf(turn), 0);
    const settles = `message:work/${mailRecordId('m-1')}`;
    expect(action).toMatchObject({
      tool_name: 'case.reply', decision: 'ask', settles, grid: { term: 'reply', action: 'ask', rehearsal: true },
    });
    // An email gets one answer: a second reply waits behind the first, and is not asked.
    expect(await reply(server, turn, turn_id, { body: 'Or 9 to 2.' }))
      .toMatchObject({ ok: false, reason: 'classification_blocked', detail: AI_AUTOMATION_REPLY_WORDS.under_way });
    const pending = await server.f.app.chatDeps!.planApprovalStore!.listPending(turn.session_id);
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      tool: 'case.reply', editable_args: ['body'],
      args: { body: 'We open 9 to 1 on Saturdays.', to: 'ana@shop.example', answers: { slug: 'work', record_id: mailRecordId('m-1') } },
    });
    expect(server.sent).toEqual([]);
    // The owner changes the text on the ask, and approves it.
    await handlePlanApprove(server.f.app.chatDeps as ChatRpcDeps, {
      plan_id: pending[0]!.plan_id, edited_args: { body: 'We open 9 to 1 on Saturdays, Ana. See you then!' },
    });
    await vi.waitFor(() => expect(service.actionsOf(automationOf(turn), 0)[0]!.outcome).toBe('edited'));
    expect(server.sent).toHaveLength(1);
    const [out] = server.sent;
    // From the case's mailbox, in the email's thread, to its sender alone, with the owner's words.
    expect(out!.threadId).toBe('m-1');
    expect(out!.raw).toMatch(/^To: ana@shop\.example\r?$/m);
    expect(out!.raw).toMatch(/^Subject: Re: Quick question\r?$/m);
    expect(out!.raw).toMatch(/^In-Reply-To: <m-1@shop\.example>\r?$/m);
    expect(out!.raw).toContain(aiAutomationReplyReconciliationId(action!.case_id, settles));
    expect(out!.raw).toContain('We open 9 to 1 on Saturdays, Ana. See you then!');
    expect(out!.raw).not.toContain('someone@else.example');
    const waiting = service.caseOf(action!.case_id)!;
    expect(waiting).toMatchObject({ life: { state: 'needs_info', handed_over: false } });
    // Answered: another reply to it is refused before it is asked.
    expect(await reply(server, turn, turn_id, { body: 'One more thing.' }))
      .toMatchObject({ ok: false, reason: 'classification_blocked', detail: AI_AUTOMATION_REPLY_WORDS.answered });
    // Gmail's Sent copy lands back in the thread, with the From Gmail adds: the automation's own (Recued's send claim
    // holds its id), never the owner answering, so the wait holds.
    const onMailStored = vi.spyOn(service, 'onMailStored');
    await server.deliver({ id: out!.id, threadId: 'm-1', at: now + 60_000, labels: ['SENT'], raw: `From: ${OWNER}\r\n${out!.raw}` });
    expect(onMailStored).toHaveBeenCalledWith({ slug: 'work', record_id: mailRecordId(out!.id) });
    await onMailStored.mock.results[0]!.value;
    expect(service.caseOf(action!.case_id)!.life.waiting_since).toBe(waiting.life.waiting_since);
    expect(server.sent).toHaveLength(1);
  }, 60_000);

  it('its ask says it in the owner\'s words in every channel: the reply whole, whom it goes to, and why it asks', async () => {
    // D-410 slice 4a, part 2 (§1.1, §15.5) — the ask is the product: it said "An AI agent wants to case.reply", the
    // reply cut at 96 characters beside the raw arguments (`answers: slug: work, record_id: mail:…`).
    const server = await boot({ floor: false, send: true });
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const turn = server.turnFor('m-1')!;
    const turn_id = await server.runCaseTurn(turn);
    const body = `Hello Ana, thank you for writing. ${'We open 9 to 1 on Saturdays, and we close on Sundays. '.repeat(3)}\n\nSee you then!`;
    expect(await reply(server, turn, turn_id, { body })).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    // 2026-12-24 — its reasons, never how its grid came to it (the case's rank, the action's, the cell).
    const why = (more: string[]) => [
      ...more,
      '- If you deny: the case becomes yours, and its AI only drafts in it until you hand it back',
    ];
    const block = server.f.execution.notificationBlock!;
    const [ask] = await block.listUnresolvedAsks();
    const plain = ask!.message.plain!;
    expect(plain.title).toBe('Approve: Reply to an email');
    // D-410 slice 7 — and how far the automation has learned replies to this address (ruling 24).
    const learning = ['- Learning: 0 of 3 approvals for this address; at 3, it goes without asking for 30 days, once Auto is on'];
    expect(plain.text.split('\n').slice(0, 11)).toEqual([
      // D-410 slice 4b — by its name, as its owner knows it: the dish's, else its recipe's.
      'Your AI automation “Front desk” wants to reply to an email:',
      // 2026-12-25 — in its paragraphs, each line behind a mark.
      '- Reply:', `│ ${body.split('\n')[0]!.trim()}`, '│', '│ See you then!',
      // D-410 slice 10 — and what Recued adds below it as it goes (§5).
      '- Ends with: Written by an AI assistant.',
      '- To: ana@shop.example',
      '- Thread: “Quick question”',
      '',
      ...why(learning),
    ]);
    for (const raw of ['case.reply', 'record_id', 'An AI agent', 'Its grid', 'rank 4 of 5']) expect(plain.text).not.toContain(raw);
    // The app's text lists the same rows after its Technical line, where the card reads them.
    expect(ask!.message.text)
      .toContain(`\n\n- Reply: ${body.replace(/\s+/gu, ' ').trim()}\n- Ends with: Written by an AI assistant.\n- To: ana@shop.example\n`);
    expect(ask!.message.text).toContain(`\n\n${why(learning).join('\n')}\n\n`);
    // D-410 slice 4b — its case, by its Chat's name, which a reply's card can change it in: said once, by that line.
    expect(server.f.app.chatDeps!.store.getSession(turn.session_id)?.title).toBe('Quick question');
    for (const said of [plain.text, ask!.message.text]) {
      expect(said).toMatch(/\n\nTo change it first, open the chat “Quick question” in Recued\.(?:\n\nApprove\?)?$/u);
      expect(said).not.toContain('Its case is');
    }

    // A task in the case keeps its own words, and says that rehearsal is why it asks.
    await server.f.app.chatDeps!.orchestrator.dispatch.dispatchTool({
      session_id: turn.session_id, turn_id, tool_name: 'work.create', arg_values: { kind: 'task', title: 'Call Ana back about Saturday' },
      picker_target: 'self', execution_source: turn.automation_source!,
    } as never);
    const taskAsk = (await block.listUnresolvedAsks()).find((each) => each.ask_id !== ask!.ask_id)!;
    const task = taskAsk.message.plain!;
    expect(task.text.split('\n').slice(0, 5)).toEqual([
      'Your AI automation “Front desk” wants to add a task:', '- Title: Call Ana back about Saturday', '',
      ...why(['- In rehearsal: every action asks until you switch Auto on']),
    ]);
    // D-410 slice 4b — a task's card cannot change it, so its case is named on a line of its own: named, never linked.
    for (const said of [task.text, taskAsk.message.text]) {
      expect(said).toMatch(/\n\nIts case is the chat “Quick question” in Recued\.(?:\n\nApprove\?)?$/u);
      expect(said).not.toContain('To change it first');
      expect(said).not.toContain(turn.session_id);
    }
  }, 60_000);

  it('2026-12-25 — ⛔ one who only looks like a known supplier is seen from their first email on, and every approval says so,'
    + ' until the owner saves them', async () => {
    // Through the real sync, whose contacts are written before the case is judged: the sender's own email had put them on
    // file, and the check ended there, so it never once fired.
    const server = await boot({ floor: false, send: true });
    const SUPPLIER = 'billing@harbor.example';
    const COPY = 'billing@harbour.example';
    const now = Date.now();
    const contacts = server.f.app.contactStoreRef!;
    const block = server.f.execution.notificationBlock!;
    const carried = (id: string) => aiAutomationOf(server.turnFor(id)!.automation_source)?.lookalike;
    await server.deliver(email('m-known', SUPPLIER, 'pass', now - 20 * 86_400_000));
    await server.deliver(email('m-copy', COPY, 'pass', now));
    expect(contacts.getByAnyEmail(COPY)).not.toBeNull();
    expect([server.rankOf('m-known'), server.rankOf('m-copy')]).toEqual(['routine', 'important']);
    expect(carried('m-known')).toBeUndefined();
    expect(carried('m-copy')).toEqual({ sender: COPY, of: 'harbor.example' });
    const turn = server.turnFor('m-copy')!;
    expect(String(turn.message)).toContain('the sender\'s domain looks like one the owner knows, but is not that one');
    expect(String(turn.message)).toContain('the sender is not on file as one of the owner\'s contacts');
    expect(String(turn.message)).not.toMatch(/harbou?r/iu);

    expect(await reply(server, turn, await server.runCaseTurn(turn), { body: 'Our bank details have not changed.' }))
      .toMatchObject({ ok: false, reason: 'awaiting_approval' });
    const CHECK = `${COPY} looks like an address at harbor.example, which you know, but it is not one`;
    const KNOW = 'open them in Contacts, choose Edit, then Save, and Recued stops warning you about them';
    const [ask] = await block.listUnresolvedAsks();
    for (const said of [ask!.message.plain!.text, ask!.message.text]) {
      const lines = said.split('\n');
      expect(lines).toContain(`- Check the sender: ${CHECK}`);
      expect(lines.indexOf(`- If you know them: ${KNOW}`)).toBeGreaterThan(lines.indexOf(`- Check the sender: ${CHECK}`));
    }
    expect((await pendingAsks(server))[0]!.ai_automation!.why.filter((row) => row.detail !== true)).toEqual(expect.arrayContaining([
      { label: 'Check the sender', value: CHECK }, { label: 'If you know them', value: KNOW },
    ]));

    // The owner answers them, as someone who was fooled would: the next email still only looks like the supplier's.
    await server.deliver({ id: 'm-answer', threadId: 'm-copy', at: now + 60_000, labels: ['SENT'], raw: [
      `From: ${OWNER}`, `To: ${COPY}`, 'Subject: Re: Quick question', `Date: ${new Date(now + 60_000).toUTCString()}`,
      'Message-ID: <m-answer@owner.example>', 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', '', 'Thank you.',
    ].join('\r\n') });
    await server.deliver(email('m-copy-2', COPY, 'pass', now + 120_000), email('m-known-2', SUPPLIER, 'pass', now + 130_000));
    expect(carried('m-copy-2')).toEqual({ sender: COPY, of: 'harbor.example' });
    expect(String(server.turnFor('m-copy-2')!.message)).toContain('the sender is not on file as one of the owner\'s contacts');
    // The supplier is in no doubt, with the copy on file beside them.
    expect([carried('m-known-2'), server.rankOf('m-known-2')]).toEqual([undefined, 'routine']);

    // Saved in the owner's app, as the ask says to: the server stops, and says they are on file.
    await makeContactHandlers({ store: contacts })!.handlers['contact.upsert']({ email: COPY } as never, OWNER_WEBCLIENT);
    await server.deliver(email('m-copy-3', COPY, 'pass', now + 180_000));
    expect(carried('m-copy-3')).toBeUndefined();
    expect(String(server.turnFor('m-copy-3')!.message)).toContain('the sender is on file as one of the owner\'s contacts');
    expect(String(server.turnFor('m-copy-3')!.message)).not.toContain('looks like one the owner knows');
  }, 60_000);

  it('2026-12-25 — a sender is on file once the owner has written to them or saved them, never for having written', async () => {
    const server = await boot({ floor: false });
    const now = Date.now();
    const told = (id: string) => String(server.turnFor(id)!.message).includes('the sender is on file as one of the owner\'s contacts');
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', now));
    await server.deliver(email('m-2', 'ana@shop.example', 'pass', now + 60_000));
    expect([told('m-1'), told('m-2')]).toEqual([false, false]);
    await server.deliver({ id: 'm-mine', threadId: 't-mine', at: now + 90_000, labels: ['SENT'], raw: [
      `From: ${OWNER}`, 'To: Ana Ruiz <Ana@Shop.example>', 'Subject: Our new price list', `Date: ${new Date(now + 90_000).toUTCString()}`,
      'Message-ID: <m-mine@owner.example>', 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', '', 'Here it is.',
    ].join('\r\n') });
    await server.deliver(email('m-3', 'ana@shop.example', 'pass', now + 120_000));
    expect(told('m-3')).toBe(true);
    // Someone they saved and never wrote to.
    await makeContactHandlers({ store: server.f.app.contactStoreRef! })!.handlers['contact.upsert']({ email: 'bo@else.example' } as never, OWNER_WEBCLIENT);
    await server.deliver(email('m-4', 'bo@else.example', 'pass', now + 150_000));
    expect(told('m-4')).toBe(true);
  }, 60_000);

  it('its card names the case, links its Chat, says why it asks, and shows the reply whole', async () => {
    // D-410 slice 4a, part 2 (§7, §15.5, §17.1) — the card's projection matched only a recipe's ask: an automation's
    // read as prose, its reply cut with its line breaks gone, and no case, Chat or Take over.
    const server = await boot({ floor: false, send: true });
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const turn = server.turnFor('m-1')!;
    const turn_id = await server.runCaseTurn(turn);
    const body = `Hello Ana,\n\n${'We open 9 to 1 on Saturdays, and we close on Sundays. '.repeat(5).trim()}\n\nSee you then!`;
    expect(await reply(server, turn, turn_id, { body })).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    const service = server.f.automation!.service;
    const [action] = service.actionsOf(automationOf(turn), 0);
    const [ask] = await pendingAsks(server);
    expect(ask!.ai_automation).toEqual({
      case_id: action!.case_id,
      chat_session_id: turn.session_id,
      // D-410 slice 4a, part 2's last step — its kind, as its log decided it, said with the automation's name.
      kind: { key: JSON.stringify([automationOf(turn), 'reply', 'routine']), words: 'Reply, in Routine cases, by Front desk' },
      why: [
        // 2026-12-24 — how its grid came to it, marked: the card keeps it under "The technical bits".
        { label: 'Case', value: 'Routine', detail: true },
        { label: 'Action', value: 'Reply, rank 4 of 5', detail: true },
        { label: 'Its grid', value: 'Ask until learned, from Balanced', detail: true },
        // D-410 slice 7 — how far the automation has learned replies to this address (ruling 24).
        { label: 'Learning', value: '0 of 3 approvals for this address; at 3, it goes without asking for 30 days, once Auto is on' },
        { label: 'If you deny', value: 'the case becomes yours, and its AI only drafts in it until you hand it back' },
      ],
      // D-410 slice 4b — the case by its Chat's name, and the email the reply answers, which the card links (§17.1).
      case_title: 'Quick question',
      record: { kind: 'email', slug: 'work', record_id: mailRecordId('m-1') },
    });
    // The rows the host wrote, not the call's arguments: the reply whole with its line breaks, whom it goes to, and
    // the thread it answers.
    expect(ask!.details).toEqual([
      { label: 'Reply', value: body, ai_written: true },
      { label: 'Ends with', value: 'Written by an AI assistant.' },
      { label: 'To', value: 'ana@shop.example' },
      { label: 'Thread', value: '“Quick question”' },
    ]);
    // Its card in Chat too, where it is changed before the yes.
    expect(ask!.chat_plan).toMatchObject({ session_id: turn.session_id, changeable: true });

    // Changed on its card in Chat, the hold runs the new text: the rows describe the reply as written, so they go,
    // and the card shows the reply as it now stands.
    const [plan] = await server.f.app.chatDeps!.planApprovalStore!.listPending(turn.session_id);
    const holds = await server.f.execution.executeDeps.checkpointStore!.listByRun(plan!.hold!.run_id);
    await server.f.execution.executeDeps.checkpointStore!.setArgOverrides(holds[0]!.checkpoint_id,
      { arg_overrides: { body: 'Hello Ana, see you Saturday.' } });
    const [changed] = await pendingAsks(server);
    expect(JSON.stringify(changed!.details ?? [])).not.toContain('We open 9 to 1');
    expect(changed!.ai_automation?.why).toEqual(ask!.ai_automation!.why);
    // Its text changed, its email did not: the owner changes what it says, never whom it answers.
    expect(changed!.ai_automation?.record).toEqual(ask!.ai_automation!.record);
    // The case is named as its Chat is now: renamed, the ask follows.
    expect(server.f.app.chatDeps!.store.setTitle(turn.session_id, 'Ana  asks about\nSaturday')).toBe(true);
    expect((await pendingAsks(server))[0]!.ai_automation?.case_title).toBe('Ana asks about Saturday');

    // Taken over, the case is the owner's: its asks are withdrawn, and none is left to name it.
    await service.takeOver(action!.case_id);
    expect(await pendingAsks(server)).toEqual([]);
  }, 60_000);

  it('a task in a case is named by its case too; a call outside any case, or in a case that is gone, is not', async () => {
    const server = await boot({ floor: false, send: true });
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const turn = server.turnFor('m-1')!;
    const turn_id = await server.runCaseTurn(turn);
    await server.f.app.chatDeps!.orchestrator.dispatch.dispatchTool({
      session_id: turn.session_id, turn_id, tool_name: 'work.create', arg_values: { kind: 'task', title: 'Call Ana back about Saturday' },
      picker_target: 'self', execution_source: turn.automation_source!,
    } as never);
    const [action] = server.f.automation!.service.actionsOf(automationOf(turn), 0);
    const [ask] = await pendingAsks(server);
    expect(ask!.ai_automation).toMatchObject({ case_id: action!.case_id, chat_session_id: turn.session_id, case_title: 'Quick question' });
    expect(ask!.ai_automation!.why.map((row) => row.label))
      .toEqual(['Case', 'Action', 'Its grid', 'In rehearsal', 'If you deny']);
    // D-410 slice 4b — a task names no record: it makes one only once approved.
    expect(ask!.ai_automation).not.toHaveProperty('record');

    // The finder alone: a case no longer there names nothing, and neither does an ask with no hold.
    const find = createAskAiAutomationFinder({
      getCheckpoint: (id: string) => server.f.execution.executeDeps.checkpointStore!.get(id),
      caseOf: () => null,
    });
    const [open] = await server.f.execution.notificationBlock!.listOpenAsks();
    expect(await find(open!)).toBeNull();
    expect(await find({ ...open!, handler_payload: {} })).toBeNull();
  }, 60_000);

  it('D-410 slice 4b — a name that cannot be read is left out of the ask, and never costs the hold', async () => {
    const server = await boot({ floor: false, send: true });
    const named = vi.spyOn(server.f.automation!.service, 'automationNameOf').mockImplementation(() => { throw new Error('dish store closed'); });
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const turn = server.turnFor('m-1')!;
    const turn_id = await server.runCaseTurn(turn);
    expect(await reply(server, turn, turn_id, { body: 'Hello Ana, we open 9 to 1.' })).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    expect(named).toHaveBeenCalledWith(automationOf(turn));
    const [ask] = await server.f.execution.notificationBlock!.listUnresolvedAsks();
    // Unnamed, and still held: the Chat it can be changed in is named all the same.
    expect(ask!.message.plain!.text.split('\n')[0]).toBe('Your AI automation wants to reply to an email:');
    expect(ask!.message.text).toContain('\n\nTo change it first, open the chat “Quick question” in Recued.');
  }, 60_000);

  it('every ask of one kind, approved at once: each reply goes once, and the log keeps them as one group (§15.5)', async () => {
    // D-410 slice 4a, part 2's last step (ruling 14) — a selection on the Approvals page, by automation, term and rank.
    const server = await boot({ floor: false, send: true });
    const now = Date.now();
    const turns: ChatTurnInput[] = [];
    for (const [id, from, at] of [['m-1', 'ana@shop.example', now], ['m-2', 'bo@shop.example', now + 1], ['m-3', 'cy@shop.example', now + 2]] as const) {
      await server.deliver(email(id, from, 'pass', at));
      turns.push(server.turnFor(id)!);
    }
    const [first, second, third] = turns as [ChatTurnInput, ChatTurnInput, ChatTurnInput];
    expect(await reply(server, first, await server.runCaseTurn(first), { body: 'Hello Ana, we open 9 to 1.' }))
      .toMatchObject({ ok: false, reason: 'awaiting_approval' });
    expect(await reply(server, second, await server.runCaseTurn(second), { body: 'Hello Bo, we open 9 to 1.' }))
      .toMatchObject({ ok: false, reason: 'awaiting_approval' });
    // A task in the third case: another kind, which approving the replies leaves waiting.
    await server.f.app.chatDeps!.orchestrator.dispatch.dispatchTool({
      session_id: third.session_id, turn_id: await server.runCaseTurn(third), tool_name: 'work.create',
      arg_values: { kind: 'task', title: 'Call Cy back' }, picker_target: 'self', execution_source: third.automation_source!,
    } as never);
    const asks = await pendingAsks(server);
    const dish = automationOf(first);
    const REPLY = { key: JSON.stringify([dish, 'reply', 'routine']), words: 'Reply, in Routine cases, by Front desk' };
    const TASK = { key: JSON.stringify([dish, 'create_inside', 'routine']), words: 'Create inside, in Routine cases, by Front desk' };
    const ofKind = (key: string): string[] =>
      asks.filter((each) => each.ai_automation?.kind?.key === key).map((each) => each.ask_id).sort();
    expect(asks).toHaveLength(3);
    expect(asks.filter((each) => each.ai_automation?.kind?.key === REPLY.key).map((each) => each.ai_automation?.kind)).toEqual([REPLY, REPLY]);
    expect(asks.filter((each) => each.ai_automation?.kind?.key === TASK.key).map((each) => each.ai_automation?.kind)).toEqual([TASK]);
    const [ana, bo] = ofKind(REPLY.key) as [string, string];
    const [task] = ofKind(TASK.key) as [string];
    const waiting = async (): Promise<string[]> => (await pendingAsks(server)).map((each) => each.ask_id).sort();

    const approve = makeAiAutomationAsksRpcHandlers(composeAiAutomationAsksApproval({
      block: server.f.execution.notificationBlock!, askDeps: askDepsOf(server), log: server.f.automation!.service,
      groupId: () => 'grp-1',
    }))!.handlers['ai_automation.asks.approve'];
    const app = { instance_id: 'webclient-1', client_kind: 'webclient' } as WsClient;
    // Not all of one kind: refused before any is approved.
    await expect(approve({ ask_ids: [ana, task] }, app)).rejects.toMatchObject({ code: 'conflict', status: 409 });
    expect(await waiting()).toEqual([ana, bo, task].sort());
    expect(server.sent).toEqual([]);

    expect(await approve({ ask_ids: [ana, bo] }, app)).toEqual({ approved: [ana, bo], not_approved: [] });
    await vi.waitFor(() => expect(server.sent).toHaveLength(2));
    // Each to its own sender, in its own thread, as its card's Approve sends it.
    expect(server.sent.map((out) => out.threadId).sort()).toEqual(['m-1', 'm-2']);
    expect(server.sent.find((out) => out.threadId === 'm-1')!.raw).toMatch(/^To: ana@shop\.example\r?$/m);
    expect(server.sent.find((out) => out.threadId === 'm-2')!.raw).toMatch(/^To: bo@shop\.example\r?$/m);
    // The log keeps them approved, as one group: learning counts it once (§4).
    const service = server.f.automation!.service;
    await vi.waitFor(() => expect(service.actionsOf(dish, 0).filter((action) => action.tool_name === 'case.reply')
      .map((action) => [action.outcome, action.approved_with])).toEqual([['approved', 'grp-1'], ['approved', 'grp-1']]));
    expect(service.actionsOf(dish, 0).find((action) => action.tool_name === 'work.create')).not.toHaveProperty('approved_with');
    // The task still waits; the replies, approved, are no longer there to approve again.
    expect(await waiting()).toEqual([task]);
    expect(await approve({ ask_ids: [ana, bo] }, app)).toEqual({ approved: [], not_approved: [ana, bo] });
    expect(server.sent).toHaveLength(2);
  }, 60_000);

  it('from a mailbox that cannot send, the reply is refused before the owner is asked, and the turn told to leave a task', async () => {
    // Gmail, signed in without its send scope (D-127).
    const server = await boot({ floor: false });
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const turn = server.turnFor('m-1')!;
    const turn_id = await server.runCaseTurn(turn);
    expect(await reply(server, turn, turn_id, { body: 'We open 9 to 1 on Saturdays.' }))
      .toMatchObject({ ok: false, reason: 'classification_blocked', detail: AI_AUTOMATION_REPLY_WORDS.cannot_send });
    expect(await server.f.app.chatDeps!.planApprovalStore!.listPending(turn.session_id)).toEqual([]);
    expect(server.sent).toEqual([]);
  }, 60_000);

  it('the owner\'s chat is never offered it, and its call is refused before anything runs', async () => {
    const server = await boot({ floor: false, send: true });
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const turn = server.turnFor('m-1')!;
    const registry = server.f.app.internalRegistryRef!;
    // Reachable by name, so a held reply resumes; listed nowhere.
    expect(registry.getByName('case.reply')).toMatchObject({ name: 'case.reply', tier: 1 });
    expect(registry.list().map((entry) => entry.name)).not.toContain('case.reply');
    // The owner's own chat names it anyway (its source is the owner's, not an automation's).
    expect(await server.f.app.chatDeps!.orchestrator.dispatch.dispatchTool({
      session_id: turn.session_id, turn_id: 'turn-owner', tool_name: 'case.reply', arg_values: { body: 'Hi' }, picker_target: 'self',
    } as never)).toMatchObject({ ok: false, reason: 'unknown_tool', detail: AI_AUTOMATION_ONLY_TOOL_REFUSED });
    // Straight to the registry, as any other caller's would go: refused the same.
    expect(await registry.dispatch('case.reply', { body: 'Hi', to: 'ana@shop.example', answers: { slug: 'work', record_id: mailRecordId('m-1') } },
      { channel: 'internal_function_call', session_id: turn.session_id, turn_id: 'turn-owner' }))
      .toMatchObject({ ok: false, reason: 'unknown_tool', detail: AI_AUTOMATION_ONLY_TOOL_REFUSED });
    expect(await server.f.app.chatDeps!.planApprovalStore!.listPending(turn.session_id)).toEqual([]);
    expect(server.sent).toEqual([]);
  }, 60_000);

  // Slice 4a — what a reply's draft promises (§3.4, 8), read by the automation's own pass before the gate.
  const caseOfTurn = (turn: ChatTurnInput) =>
    (turn.automation_source as ExecutionSource & { ai_automation: { case_id: string } }).ai_automation.case_id;

  it('a reply ranks as what its draft promises: a refund asks as a Refund, at 5; a draft promising nothing is a Reply, at 4', async () => {
    const server = await boot({ floor: false, send: true, draft: JSON.stringify({
      promises: [{ kind: 'refund', amount: '12.50', date: null, stated: true }],
      variables: { fix_offered: 'a refund of the second charge' },
    }) });
    const now = Date.now();
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', now), email('m-2', 'bo@shop.example', 'pass', now));
    const service = server.f.automation!.service;
    const replyOn = async (id: string, body: string) => {
      const turn = server.turnFor(id)!;
      expect(await reply(server, turn, await server.runCaseTurn(turn), { body })).toMatchObject({ ok: false, reason: 'awaiting_approval' });
      const action = service.actionsOf(automationOf(turn), 0).find((one) => one.case_id === caseOfTurn(turn) && one.tool_name === 'case.reply');
      const [pending] = await server.f.app.chatDeps!.planApprovalStore!.listPending(turn.session_id);
      return { action, pending, turn };
    };
    const refund = await replyOn('m-1', 'We will refund the second 12.50 charge.');
    expect(refund.action).toMatchObject({ decision: 'ask', grid: { term: 'refund', action_rank: 5, cell: 'ask_every_time' } });
    // The fix it offers rides on the ask.
    expect(refund.pending).toMatchObject({ tool: 'case.reply', args: { fix_offered: 'a refund of the second charge' } });
    // The pass read the draft as the turn wrote it, under its own manifest, on the dish's model.
    const drafts = server.ratings.filter((call) => call.manifest === AI_AUTOMATION_DRAFT_READING_MANIFEST.slug);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]!.input).toMatchObject({ 'llm.force_layer': 'free' });
    expect(String(drafts[0]!.input['llm.prompt'])).toContain('We will refund the second 12.50 charge.');
    // The same automation, a draft that promises nothing: a Reply, at 4.
    server.script.draft = JSON.stringify({ promises: [], variables: {} });
    const plain = await replyOn('m-2', 'We open 9 to 1 on Saturdays.');
    expect(plain.action).toMatchObject({ decision: 'ask', grid: { term: 'reply', action_rank: 4 } });
    expect(plain.pending!.args).not.toHaveProperty('fix_offered');
    // Each pass on its own case's Chat: a value its turn's model was shown as an alias goes out as that alias again.
    expect(server.draftSessions).toEqual([refund.turn.session_id, plain.turn.session_id]);
    expect(refund.turn.session_id).not.toBe(plain.turn.session_id);
  }, 60_000);

  it('D-410 slice 9 — a reply that asked only for a promise no note states counts toward that gap on What it does (§17.3)', async () => {
    const server = await boot({ floor: false, send: true, draft: JSON.stringify({
      promises: [{ kind: 'delivery', amount: null, date: null, stated: false }], variables: {},
    }) });
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const service = server.f.automation!.service;
    const turn = server.turnFor('m-1')!;
    expect(await reply(server, turn, await server.runCaseTurn(turn), { body: 'It will reach you soon.' }))
      .toMatchObject({ ok: false, reason: 'awaiting_approval' });
    const action = service.actionsOf(automationOf(turn), 0).find((one) => one.tool_name === 'case.reply');
    // Kept on its decision as the store reads it back.
    expect(action).toMatchObject({ decision: 'ask', grid: { term: 'reply', cell: 'ask_every_time', unstated: ['delivery'] } });
    const OWNER_APP = { instance_id: 'webclient-1', client_kind: 'webclient' } as WsClient;
    const page = await makeAiAutomationCaseRpcHandlers(service)!.handlers['ai_automation.what_it_does']({ automation_id: automationOf(turn) }, OWNER_APP);
    const missing = page!.sections.find((section) => section.key === 'missing')!.lines;
    expect(missing[0]!.key).toBe('knowledge');
    expect(missing[0]!.text).toMatch(/ In its log, 1 reply asked you because of it\.$/u);
  }, 60_000);

  it('a reply that offered a fix, let go as drafted, starts the case\'s 7 quiet days; one the owner rewrote offers none', async () => {
    const server = await boot({ floor: false, send: true, draft: JSON.stringify({ promises: [], variables: { fix_offered: 'restart the router' } }) });
    const now = Date.now();
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', now), email('m-2', 'bo@shop.example', 'pass', now));
    const service = server.f.automation!.service;
    const letGo = async (id: string, edited_args?: Record<string, unknown>) => {
      const turn = server.turnFor(id)!;
      await reply(server, turn, await server.runCaseTurn(turn), { body: 'Please restart the router.' });
      const [pending] = await server.f.app.chatDeps!.planApprovalStore!.listPending(turn.session_id);
      await handlePlanApprove(server.f.app.chatDeps as ChatRpcDeps, {
        plan_id: pending!.plan_id, ...(edited_args !== undefined ? { edited_args } : {}),
      });
      // Sent, and the case moved: it waits on its sender.
      await vi.waitFor(() => expect(service.caseOf(caseOfTurn(turn))!.life.waiting_since).toBeDefined());
      return service.caseOf(caseOfTurn(turn))!;
    };
    expect((await letGo('m-1')).life).toMatchObject({ fix_sent: true });
    // The owner rewrote the text on the ask: theirs, which the pass never read.
    expect((await letGo('m-2', { body: 'I will call you tomorrow.' })).life.fix_sent).not.toBe(true);
    expect(server.sent.map((out) => out.raw.includes('I will call you tomorrow.'))).toEqual([false, true]);
  }, 60_000);

  it('through the real privacy layer, the pass is made on its case Chat\'s own aliases, and with none, not at all', async () => {
    const RATING = AI_AUTOMATION_RATING_SYSTEM_PROMPT.split('\n')[0]!;
    const DRAFT = AI_AUTOMATION_DRAFT_READING_SYSTEM_PROMPT.split('\n')[0]!;
    const server = await boot({ floor: false, send: true, model: (body) => {
      if (body.includes(RATING)) return { rank: 'routine', variables: {} };
      return { promises: [{ kind: 'refund', amount: '12.50', date: null, stated: true }], variables: {} };
    } });
    const now = Date.now();
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', now), email('m-2', 'bo@shop.example', 'pass', now));
    const drafts = () => server.sentToModel.filter((body) => body.includes(DRAFT));
    const replyOf = (turn: ChatTurnInput) =>
      server.f.automation!.service.actionsOf(automationOf(turn), 0).find((one) => one.case_id === caseOfTurn(turn) && one.tool_name === 'case.reply');
    // A case's turn opens with its email, aliased on its Chat's ledger (on this server it stops before its model).
    const aliasesOf = (session_id: string) => server.f.app.privateAiCallForSession!(session_id);
    const one = server.turnFor('m-1')!;
    const oneTurn = await server.runCaseTurn(one);
    await vi.waitFor(() => expect(aliasesOf(one.session_id)).toBeDefined());
    // The turn's call as the chat hands it on, its aliases restored (D-167).
    expect(await reply(server, one, oneTurn, { body: 'We will refund the 12.50 to ana@shop.example today.' }))
      .toMatchObject({ ok: false, reason: 'awaiting_approval' });
    expect(drafts()).toHaveLength(1);
    expect(drafts()[0]).toMatch(/We will refund the 12\.50 to m\d+@d\d+\.invalid today\./);
    expect(drafts()[0]).not.toContain('ana@shop.example');
    // What it read counted at the gate: a Refund, at 5.
    expect(replyOf(one)).toMatchObject({ grid: { term: 'refund', action_rank: 5 } });

    // A Chat whose aliases are gone (dropped, as a deleted Chat's are): nothing says which of the draft's values its
    // turn's model was shown as aliases, and a fresh ledger would send a looked-up name or phone as written
    // (`d-410-slice-4a-draft-aliases.test.ts`). No draft goes out, and the reply asks every time, unread.
    const two = server.turnFor('m-2')!;
    const twoTurn = await server.runCaseTurn(two);
    await vi.waitFor(() => expect(aliasesOf(two.session_id)).toBeDefined());
    (server.f.app.chatDeps as ChatRpcDeps).dropSessionPiiLedger!(two.session_id);
    expect(aliasesOf(two.session_id)).toBeUndefined();
    expect(await reply(server, two, twoTurn, { body: 'We will refund the 12.50 to bo@shop.example today.' }))
      .toMatchObject({ ok: false, reason: 'awaiting_approval' });
    expect(drafts()).toHaveLength(1);
    expect(server.sentToModel.join('\n')).not.toContain('to bo@shop.example today');
    expect(replyOf(two)).toMatchObject({ grid: { term: 'reply', action_rank: 5, cell: 'ask_every_time' } });
  }, 60_000);
});

describe('D-410 slice 6 — the reach, as the server composes it', () => {
  const ORDERS = 'recued-core/shopify.order.search';
  it('the turn carries the dish\'s reach and its sender check; the gate is handed the case\'s sender; case.lookup is wired', async () => {
    const server = await boot({ floor: false, reach: { lookups: [ORDERS] } });
    const now = Date.now();
    await server.deliver(email('m-pass', 'ana@shop.example', 'pass', now));
    await server.deliver(email('m-fail', 'bo@other.example', 'fail', now + 1000));
    const passed = server.turnFor('m-pass')!.automation_source!;
    expect(aiAutomationTurnReachOf(passed)).toMatchObject({ reach: { lookups: [ORDERS] }, sender_passed: true });
    expect(aiAutomationTurnReachOf(server.turnFor('m-fail')!.automation_source!)?.sender_passed).toBe(false);
    // The gate's hook as the execute deps compose it: the case's sender, bare, read from the sealed store.
    expect(await server.f.execution.executeDeps.aiAutomationCaseSender!(aiAutomationOf(passed)!.case_id!)).toBe('ana@shop.example');
    expect(await server.f.execution.executeDeps.aiAutomationCaseSender!('case_unknown')).toBeUndefined();
    // The tool reaches its handler through the composed registry: no Shopify here, so the app is not installed.
    const out = await server.f.app.internalRegistryRef!.dispatch('case.lookup', { lookup: 'shopify_orders' },
      { channel: 'internal_function_call', session_id: server.turnFor('m-pass')!.session_id, turn_id: 'turn-1', execution_source: passed });
    expect(out).toEqual({ ok: false, reason: 'connection_unavailable', detail: AI_AUTOMATION_LOOKUP_WORDS.no_app });
  }, 60_000);
});

/** A turn's model, beside the rating's: the chat's main turn asks the pool for a fast one, which the harness's
 *  quality entry is not. The same address, so the same scripted model answers. */
const fastModelToo = (server: Awaited<ReturnType<typeof boot>>): void => {
  createLLMConfigManager(server.f.storage.db!).upsertPoolEntry({
    id: 'free-fast', type: 'api', provider: 'openai-compatible', model: 'test-model', api_key: 'k',
    base_url: LLM_BASE_URL, speed: 'fast', supports_json: true, enabled: true,
  });
};

describe('D-410 — a case\'s turn, through the composed server, reaches its model', () => {
  /** The tools a request to the model offered, by name: its packet is the user message's JSON. */
  const offeredIn = (body: string): string[] => {
    const messages = (JSON.parse(body) as { messages: Array<{ role: string; content: unknown }> }).messages;
    for (const message of messages) {
      if (typeof message.content !== 'string') continue;
      try {
        const packet = JSON.parse(message.content) as { available_tools?: Array<{ recipe_slug: string }> };
        if (Array.isArray(packet.available_tools)) return packet.available_tools.map((tool) => tool.recipe_slug);
      } catch {
        // Not the packet.
      }
    }
    return [];
  };

  it('offered its own tools alone: the owner\'s catalog guard refuses a second tenant, and an automation is none '
    + '(every case turn failed there before its model)', async () => {
    const RATING = AI_AUTOMATION_RATING_SYSTEM_PROMPT.split('\n')[0]!;
    const asked: string[] = [];
    const server = await boot({ floor: false, model: (body) => {
      if (body.includes(RATING)) return { rank: 'routine', variables: {} };
      asked.push(body);
      return { response: 'They ask about Saturday hours.', events: [], tool_calls: [] };
    } });
    fastModelToo(server);
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const turn = server.turnFor('m-1')!;
    await server.runCaseTurn(turn);
    const said = async () => (await server.f.app.chatDeps!.store.listMessages(turn.session_id))
      .filter((message) => message.role === 'assistant').map((message) => message.content);
    await vi.waitFor(async () => expect(await said()).toEqual(['They ask about Saturday hours.']), { timeout: 20_000 });
    expect(asked).toHaveLength(1);
    const offered = offeredIn(asked[0]!);
    expect(offered).toContain('case.reply');
    expect(offered.filter((name) => !AI_AUTOMATION_TURN_TOOLS.has(name))).toEqual([]);
    // The owner's own turn, in the same server, is still refused nothing and offered no case's tools.
    expect(offered).not.toContain('tools.search');
  }, 60_000);
});

describe('D-410 slice 4a — the owner takes a case over and hands it back, through the composed server (ruling 15)', () => {
  const OWNER_APP = { instance_id: 'webclient-1', client_kind: 'webclient' } as WsClient;
  const TASK = { kind: 'task', title: 'Call Ana back about Saturday' };
  const caseOfTurn = (turn: ChatTurnInput): string => turn.automation_source!.ai_automation!.case_id!;
  /** The case's turn calls a tool through the chat's own gate, as the model's call goes. */
  const call = (server: Awaited<ReturnType<typeof boot>>, turn: ChatTurnInput, turn_id: string, tool_name: string,
    args: Record<string, unknown>) =>
    server.f.app.chatDeps!.orchestrator.dispatch.dispatchTool({
      session_id: turn.session_id, turn_id, tool_name, arg_values: args, picker_target: 'self',
      execution_source: turn.automation_source!,
    } as never);
  /** The owner's controls, as the server serves them to the app. */
  const controls = (server: Awaited<ReturnType<typeof boot>>) => makeAiAutomationCaseRpcHandlers(server.f.automation!.service)!.handlers;
  /** What the Chat's Save reads a reply draft's email with, made as the server makes it (compose-listeners). */
  const saveReaders = (server: Awaited<ReturnType<typeof boot>>): ChatMailReplyCallers => {
    const { collection, app } = server.f;
    const mailOf = (slug: string) => collection.collectionRegistry.get('mail', slug) as MailCollection | undefined;
    const incarnationOf = (slug: string) => collection.mailStack?.instances?.getIncarnation?.('mail', slug) ?? null;
    return {
      get: (input) => getMailMessage({ getCollection: mailOf, listMailInstances: () => handleMailList(collection.mailStack!.enrollDeps),
        getIncarnation: incarnationOf, ...(app.cacheBlobs ? { blobs: app.cacheBlobs } : {}), isPaused: () => false }, input),
      conversation: async (input) => getMailConversation({ getCollection: mailOf, getIncarnation: incarnationOf }, input),
    };
  };
  /** The drafts of Recued's own the case's Chat holds. */
  const draftsIn = async (server: Awaited<ReturnType<typeof boot>>, session_id: string) =>
    (await server.f.app.chatDeps!.store.listMessages(session_id)).filter((message) => message.model_used.model_id === 'ai-automation-draft');

  it('taking it over withdraws its asks everywhere at once, and keeps its reply in its Chat as a draft Save takes', async () => {
    const server = await boot({ floor: false, send: true });
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const turn = server.turnFor('m-1')!;
    const turn_id = await server.runCaseTurn(turn);
    const case_id = caseOfTurn(turn);
    const told: ServerEvent[] = [];
    server.f.storage.eventBus!.subscribe({ test: 'd410-take-over' }, { kinds: ['ai_automation.case_changed'] }, (event) => { told.push(event); });
    // In rehearsal, its reply and a task each ask.
    expect(await call(server, turn, turn_id, 'case.reply', { body: 'We open 9 to 1 on Saturdays.' }))
      .toMatchObject({ ok: false, reason: 'awaiting_approval' });
    expect(await call(server, turn, turn_id, 'work.create', TASK)).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    const block = server.f.execution.notificationBlock!;
    expect(await block.listUnresolvedAsks()).toHaveLength(2);
    // The owner takes the case over, from the app.
    const taken = await controls(server)['ai_automation.case.take_over']({ case_id }, OWNER_APP);
    expect(taken).toMatchObject({ withdrawn: 2, drafts: 1, dropped: 0, case: { case_id, life: { handed_over: true } } });
    // Withdrawn everywhere, saying why, with nothing run or sent.
    expect(await block.listUnresolvedAsks()).toHaveLength(0);
    const records = await server.f.app.chatDeps!.planApprovalStore!.listForSession!(turn.session_id);
    expect(records.map((record) => record.plan.hold?.withdrawn)).toEqual(['taken_over', 'taken_over']);
    expect(taken.case.actions.map((action) => [action.tool_name, action.outcome]))
      .toEqual([['work.create', 'withdrawn'], ['case.reply', 'withdrawn']]);
    expect(server.sent).toEqual([]);
    // Its reply is in the case's Chat as a draft of Recued's own, and Save takes it: read again as Save reads it, it
    // answers Ana's email, in its thread, from the case's mailbox.
    const drafts = await draftsIn(server, turn.session_id);
    expect(drafts.map((message) => message.content)).toEqual(['We open 9 to 1 on Saturdays.']);
    const verified = await verifyChatMailReplyTarget(drafts[0]!, saveReaders(server));
    expect(verified!.target.record_id).toBe(mailRecordId('m-1'));
    expect(chatMailReplyDraftContent(verified!, drafts[0]!.content)).toMatchObject({
      sender_mail_instance: 'work', subject: 'Re: Quick question', body: 'We open 9 to 1 on Saturdays.',
    });
    expect(JSON.stringify(chatMailReplyDraftContent(verified!, drafts[0]!.content).to)).toContain('ana@shop.example');
    // The app is told the case changed, by its ids alone, and reads it from its Chat.
    expect(told.length).toBeGreaterThan(0);
    for (const event of told) expect(event).toMatchObject({ kind: 'ai_automation.case_changed', case_id, chat_session_id: turn.session_id });
    // As a word: an id is random, and one held "sanax".
    expect(JSON.stringify(told)).not.toMatch(/\bana\b|shop\.example/i);
    // Slice 4b — named as its owner reads it: the dish has no name of its own, so its recipe's, read where the server
    // keeps recipes.
    expect(await controls(server)['ai_automation.case.get']({ chat_session_id: turn.session_id }, OWNER_APP))
      .toMatchObject({ case_id, automation_name: 'Front desk', life: { handed_over: true } });
    // Slice 4b — the Chat list, as the server composes it: the case's Chat is marked, kept under its automation and
    // under "handed over to you", and its automation is offered by name.
    const automation_id = server.f.execution.executeDeps.dishStore!.list().find((dish) => dish.recipe_id === DESK.recipe_id)!.dish_id;
    const listed = (filters: Record<string, unknown>) => handleSessionsList(server.f.app.chatDeps!, {
      limit: 50, filters: { source: 'all', vendor: 'all', needs_attention: false, ...filters },
    } as never);
    const yours = listed({ automation: automation_id, handed_over: true });
    expect(yours.sessions.map((session) => [session.id, session.ai_case]))
      .toEqual([[turn.session_id, { automation_id, handed_over: true }]]);
    expect(yours).toMatchObject({ ai_case_filters_available: true, ai_automations: [{ automation_id, name: 'Front desk' }] });
    expect(listed({ automation: 'dsh_other' }).sessions).toEqual([]);
    // Slice 4b — the automation's log, as its dish's page reads it: the two withdrawn asks, newest first, each as the
    // case's own view says it, with its case and the case's Chat; one page holds all of it.
    const log = await controls(server)['ai_automation.log.list']({ automation_id }, OWNER_APP);
    expect(log.entries.map((entry) => [entry.tool_name, entry.outcome, entry.case_id, entry.chat_session_id])).toEqual([
      ['work.create', 'withdrawn', case_id, turn.session_id], ['case.reply', 'withdrawn', case_id, turn.session_id],
    ]);
    expect(log.entries.map(({ case_id: _case, chat_session_id: _chat, case_name: _name, ...action }) => action)).toEqual(taken.case.actions);
    expect(log).not.toHaveProperty('next_cursor');
    // 2026-12-24 — and which email each is about: the case's name, its Chat's title, as it is when the log is read. A
    // Chat with no name leaves it out.
    const names = async () =>
      (await controls(server)['ai_automation.log.list']({ automation_id }, OWNER_APP)).entries.map((entry) => entry.case_name);
    expect(await names()).toEqual(['Quick question', 'Quick question']);
    server.f.app.chatDeps!.store.setTitle(turn.session_id, ' Ana,\n Saturday ');
    expect(await names()).toEqual(['Ana, Saturday', 'Ana, Saturday']);
    server.f.app.chatDeps!.store.setTitle(turn.session_id, ' ');
    expect((await controls(server)['ai_automation.log.list']({ automation_id }, OWNER_APP)).entries[0]).not.toHaveProperty('case_name');
    expect(await controls(server)['ai_automation.log.list']({ automation_id: 'dsh_other' }, OWNER_APP)).toEqual({ entries: [] });
  }, 60_000);

  it('in a case the owner holds, a task is refused as theirs and a reply is kept as a draft, with nothing asked or sent', async () => {
    const server = await boot({ floor: false, send: true });
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const turn = server.turnFor('m-1')!;
    const turn_id = await server.runCaseTurn(turn);
    const case_id = caseOfTurn(turn);
    const service = server.f.automation!.service;
    await service.takeOver(case_id);
    const task = await call(server, turn, turn_id, 'work.create', TASK);
    expect(task).toMatchObject({ ok: false });
    expect(JSON.stringify(task)).toContain(AI_AUTOMATION_CASE_HELD);
    expect(JSON.stringify(task)).not.toContain('ai_automation_paused');
    const drafted = await call(server, turn, turn_id, 'case.reply', { body: 'Sorry for the wait, Ana: I will look into it.' });
    expect(drafted).toMatchObject({ ok: true });
    expect(JSON.stringify(drafted)).toContain('"drafted":true');
    expect(server.sent).toEqual([]);
    expect(await server.f.execution.notificationBlock!.listUnresolvedAsks()).toHaveLength(0);
    expect((await draftsIn(server, turn.session_id)).map((message) => message.content))
      .toEqual(['Sorry for the wait, Ana: I will look into it.']);
    // Its log: the reply run as a draft, the task refused as the owner's; neither is a no, so the case stays theirs.
    const view = (await service.caseView({ case_id }))!;
    expect(view.actions.map((action) => [action.tool_name, action.decision, action.outcome]))
      .toEqual([['case.reply', 'run', 'auto'], ['work.create', 'refuse', 'refused']]);
    expect(view.actions[1]!.grid).toMatchObject({ action: 'refuse', held: true });
    expect(view.actions[0]!.grid).toMatchObject({ action_rank: 1, term: 'look_draft' });
    // 2026-12-24 — and it reads as a draft, never as a reply the customer got.
    expect(aiAutomationActionWords(view.actions[0]!)).toEqual({ what: 'A draft reply for you', became: 'Nothing was sent' });
    expect(view.life).toMatchObject({ handed_over: true });
  }, 60_000);

  it('handing it back works the sender\'s newest unanswered email as a new one, in the case\'s Chat, not rated again', async () => {
    const server = await boot({ floor: false });
    const now = Date.now();
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', now));
    const turn = server.turnFor('m-1')!;
    const case_id = caseOfTurn(turn);
    const service = server.f.automation!.service;
    await service.takeOver(case_id);
    // While the owner holds it, Ana writes again in the thread: that turn is told the case is the owner's.
    await server.deliver({ ...email('m-2', 'ana@shop.example', 'pass', now + 1000), threadId: 'm-1' });
    expect(String(server.turnFor('m-2')!.message)).toContain('The owner holds this case');
    const rated = () => server.ratings.filter((rating) => rating.manifest === 'recued-ai-automation-rating').length;
    expect(rated()).toBe(2);
    const back = await controls(server)['ai_automation.case.hand_back']({ case_id }, OWNER_APP);
    expect(back).toMatchObject({ working_newest: true, case: { case_id, life: { handed_over: false } } });
    await service.settled();
    expect(server.turns).toHaveLength(3);
    const again = server.turns[2]!;
    expect(again.session_id).toBe(turn.session_id);
    expect(again.mail_refs).toEqual([expect.objectContaining({ slug: 'work', record_id: mailRecordId('m-2') })]);
    expect(String(again.message)).toContain('The owner handed this case back to this automation');
    expect(String(again.message)).not.toContain('The owner holds this case');
    expect(rated()).toBe(2);
    expect(service.caseHeld(case_id)).toBeUndefined();
  }, 60_000);
});

/** D-410 slice 4b — each notice links its place (§15.5, §17), through the composed server: the app opens its own
 *  address; a messenger, email and the Bridge get it through the server's public address, never bare (each appends
 *  `link_url` as a line, where `#chat/…` opens nothing and names the Chat). */
describe('D-410 slice 4b — a notice links its place, as each channel reads it', () => {
  /** What the block was handed, what the app was told, and the history the app's catch-up reads. */
  const watch = (server: Awaited<ReturnType<typeof boot>>) => {
    const notify = vi.spyOn(server.f.execution.notificationBlock!, 'notify');
    const told: ServerEvent[] = [];
    server.f.storage.eventBus!.subscribe({ test: 'd410-notice' }, { kinds: ['notification.notify'] }, (event) => { told.push(event); });
    const sent = (title: string) => notify.mock.calls.find(([message]) => message.title === title);
    const history = async (base: string | null) =>
      (await handleNotificationRecent({ auditLog: server.f.storage.auditLog!, ownerBaseUrl: () => base }, {})).notifications;
    return { notify, told, sent, history };
  };

  it('⛔ the server composes its automation with the same wiring: this test server\'s is not a copy', () => {
    // Nothing runs `compose-listeners`' call with a mail pipeline behind it, so its wiring is read where it is written:
    // the call to `composeAiAutomation` takes the notices from `aiAutomationNoticeInputs`, as this test server does.
    const source = readFileSync(fileURLToPath(new URL('../serve/compose-listeners.ts', import.meta.url)), 'utf8');
    const call = source.slice(source.indexOf('? composeAiAutomation({'));
    expect(call.slice(0, call.indexOf('\n    : undefined;'))).toMatch(
      /\.\.\.aiAutomationNoticeInputs\(\{\s*block: execution\.notificationBlock, auditLog: storage\.auditLog, publicAddress: storage\.publicAddress,\s*\}\)/u);
  });

  it('a Critical case\'s notice: kept first, its Chat in the app, through the public address elsewhere', async () => {
    vi.stubEnv('RECUED_PUBLIC_BASE_URL', 'https://desk.example');
    const server = await boot({ floor: false });
    const w = watch(server);
    await server.deliver(email('m-crit', 'ana@shop.example', 'fail', Date.now()));
    expect(server.rankOf('m-crit')).toBe('critical');
    const chat = `#chat/session/${encodeURIComponent(server.turnFor('m-crit')!.session_id)}`;
    await vi.waitFor(() => expect(w.sent('AI automation: a Critical case')).toBeDefined());
    const [message, channels, extras] = w.sent('AI automation: a Critical case')!;
    // What every channel reads: the public address, never the app's bare one.
    expect(message.link_url).toBe(`https://desk.example/${chat}`);
    expect(channels).toBeUndefined();
    expect(extras).toEqual({ persisted_activity_id: expect.stringMatching(/^ai-automation-notice:/), ui_link_url: chat });
    // What the app was told: its own address, and the history row it is.
    await vi.waitFor(() => expect(w.told).toHaveLength(1));
    expect(w.told[0]).toMatchObject({ kind: 'notification.notify', activity_id: extras!.persisted_activity_id, link_url: chat });
    // Kept: the catch-up reads it back with the app's own address.
    expect((await w.history('https://desk.example')).find((row) => row.id === extras!.persisted_activity_id))
      .toMatchObject({ title: 'AI automation: a Critical case', link_url: `https://desk.example/${chat}`, ui_link_url: chat });
  }, 60_000);

  it('with no public address, the other channels get no link; the app still opens the Chat', async () => {
    vi.stubEnv('RECUED_PUBLIC_BASE_URL', '');
    const server = await boot({ floor: false });
    const w = watch(server);
    await server.deliver(email('m-crit-2', 'ana@shop.example', 'fail', Date.now()));
    const chat = `#chat/session/${encodeURIComponent(server.turnFor('m-crit-2')!.session_id)}`;
    await vi.waitFor(() => expect(w.sent('AI automation: a Critical case')).toBeDefined());
    const [message, , extras] = w.sent('AI automation: a Critical case')!;
    expect(message.link_url).toBeUndefined();
    expect(extras).toMatchObject({ ui_link_url: chat });
    await vi.waitFor(() => expect(w.told).toHaveLength(1));
    expect(w.told[0]).toMatchObject({ link_url: chat });
    expect((await w.history(null)).find((row) => row.id === extras!.persisted_activity_id))
      .toMatchObject({ link_url: chat, ui_link_url: chat });
  }, 60_000);

  it('one ownership alert links to its log, which shows the count without exposing the records', async () => {
    const server = await boot({ floor: false });
    const w = watch(server);
    await server.deliver(email('m-alert', 'ana@shop.example', 'pass', Date.now()));
    const source = server.turnFor('m-alert')!.automation_source!;
    const id = server.f.execution.executeDeps.dishStore!.list().find(d => d.recipe_id === DESK.recipe_id)!.dish_id;
    for (let n = 0; n < 5; n++) server.f.execution.executeDeps.ownerWordLedger!.observe({
      outcome: 'failed', failure_mode: 'term_refused', execution_source: source, ingredient_id: 'acme', operation_id: 'acme.read',
      refusal: { cause: 'not_the_cases', record: { id: 'private-record' } },
    } as never);
    const title = 'Unusual attempts to access other people’s records';
    await vi.waitFor(() => expect(w.sent(title)).toBeDefined());
    const [message, , extras] = w.sent(title)!;
    expect(message.text).toContain('3 attempts by “Front desk”');
    expect(message.text).not.toContain('private-record');
    expect(extras).toMatchObject({ ui_link_url: `#automation/dishes/${encodeURIComponent(id)}/log` });
    expect(w.notify.mock.calls.filter(([sent]) => sent.title === title)).toHaveLength(1);
    expect(server.f.automation!.service.logPage({ automation_id: id }).refusal_alert).toMatchObject({ count: 3, previous_peak: 0 });
  }, 60_000);

  it('messages not rated: one notice for the automation, naming it, linked to its own page', async () => {
    vi.stubEnv('RECUED_PUBLIC_BASE_URL', 'https://desk.example');
    // An answer of the wrong shape is tried again, then the message goes on unrated.
    const server = await boot({ floor: false, rating: 'not a rating' });
    const w = watch(server);
    await server.deliver(email('m-unrated', 'ana@shop.example', 'pass', Date.now()));
    for (let attempt = 1; attempt < AI_AUTOMATION_RATING_ATTEMPTS; attempt++) {
      // Each try again, brought due now rather than in 30 seconds and more.
      server.f.storage.db!.prepare(`UPDATE ai_automation_messages SET next_at=0 WHERE state='waiting'`).run();
      server.f.automation!.service.kick();
      await server.f.automation!.service.settled();
    }
    expect(server.rankOf('m-unrated')).toBe('critical');
    const dish_id = server.f.execution.executeDeps.dishStore!.list().find((dish) => dish.recipe_id === DESK.recipe_id)!.dish_id;
    const page = `#automation/dishes/${encodeURIComponent(dish_id)}`;
    await vi.waitFor(() => expect(w.sent('AI automation: messages not rated')).toBeDefined());
    const [message, , extras] = w.sent('AI automation: messages not rated')!;
    expect(message).toEqual({
      title: 'AI automation: messages not rated',
      text: 'One message could not be rated by the model your AI automation “Front desk” uses, so it was handled as '
        + 'Critical. Check the model it is set to use.',
      link_url: `https://desk.example/${page}`,
    });
    expect(extras).toMatchObject({ ui_link_url: page });
    expect(w.notify.mock.calls.filter(([sent]) => sent.title === 'AI automation: messages not rated')).toHaveLength(1);
  }, 60_000);
});

describe('D-410 part 5b — a lead asks the owner, through the composed server (§7.3)', () => {
  const LEAD = JSON.stringify({ rank: 'routine', variables: { need: 'oak desks', scope: '20 units' } });

  it('⛔ the server composes the lead\'s ask with the same wiring: this test server\'s is not a copy', () => {
    // As for the notices (above): nothing runs `compose-listeners`' call with a mail pipeline behind it, so its wiring
    // is read where it is written. The owner's asks, the task tools the chat's work tools take, and the task updates
    // the Tasks page reads.
    const source = readFileSync(fileURLToPath(new URL('../serve/compose-listeners.ts', import.meta.url)), 'utf8');
    const call = source.slice(source.indexOf('? composeAiAutomation({'));
    expect(call.slice(0, call.indexOf('\n    : undefined;'))).toMatch(new RegExp([
      'leads: \\{', 'block: execution\\.notificationBlock,', 'createTask: input => collection\\.workEntityDispatchers!\\.taskCreate\\(input\\),',
      'readTask: id => storage\\.workEntityStoreRef!\\.readTask\\(id\\),',
      '\\.\\.\\.\\(taskUpdates !== undefined \\? \\{ addTaskUpdate: input => taskUpdates\\.add\\(input\\) \\} : \\{\\}\\),',
      // Part 5b, step 2 — and a lead in the owner's CRM, the owner's own run through the executor, its anchor first.
      '(?://[^\\n]*\\s*)?\\.\\.\\.\\(storage\\.auditLog !== undefined \\? \\{', 'crm: createAiAutomationLeadCrmRunner\\(\\{',
      'execute: \\(request, internal\\) => handleExecute\\(execution\\.executeDeps, request, internal\\),',
      'anchor: run_id => storage\\.auditLog!\\.get\\(run_id\\),',
    ].join('\\s*'), 'u'));
    // ...and those updates read the mail and the enrollments the composed mail does, as this test server's.
    expect(source).toMatch(/const taskUpdates = [^;]*createTaskUpdates\(\{ db: storage\.db, work: storage\.workEntityStoreRef, getIncarnation: incarnationOf,\s*getMail: \(slug, id\) => mailOf\(slug\)\?\.get\(id\) \?\? null \}\)/u);
    expect(source).toMatch(/const mailOf = \(slug: string\) => collection\.collectionRegistry\.get\('mail', slug\) as MailCollection \| undefined;/u);
    expect(source).toMatch(/const incarnationOf = \(slug: string\) => collection\.mailStack\?\.instances\?\.getIncarnation\?\.\('mail', slug\) \?\? null;/u);
  });

  it('a lead asks once, in place of its notice; Create the lead makes its task, and the sender\'s next thread joins it', async () => {
    vi.stubEnv('RECUED_PUBLIC_BASE_URL', 'https://desk.example');
    const server = await boot({ floor: false, rating: LEAD, playbook: 'sales' });
    const block = server.f.execution.notificationBlock!;
    const notify = vi.spyOn(block, 'notify');
    const service = server.f.automation!.service;
    const open = async () => (await block.listUnresolvedAsks()).filter((ask) => ask.handler_kind === 'ai_automation.lead');
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    await vi.waitFor(async () => expect(await open()).toHaveLength(1));
    const [ask] = await open();
    const case_id = ask!.handler_payload.case_id as string;
    const held = service.caseOf(case_id)!;
    expect(held.life).toMatchObject({ playbook: 'sales', state: 'qualified', handed_over: false });
    expect(ask!.options.map((option) => option.label)).toEqual(['Create the lead', 'Not a lead']);
    // Its Chat linked through the public address.
    expect(ask!.message).toMatchObject({
      title: 'AI automation: a new lead', link_url: `https://desk.example/#chat/session/${encodeURIComponent(held.chat_session_id!)}`,
    });
    // ⚠ Named nobody, though the email's From is "Ana Ruiz": the stored email keeps only the address, and the contact its
    // mail made is named by the address's first part, which says nothing the address does not.
    const contacts = server.f.app.contactStoreRef!;
    expect(contacts.getByAnyEmail('ana@shop.example')?.name).toBe('ana');
    expect(ask!.message.text.split('\n')[0]).toBe('“Quick question” is a lead: oak desks, 20 units.');
    // No notice beside it.
    expect(notify.mock.calls.filter(([message]) => (message.title ?? '').startsWith('AI automation'))).toEqual([]);
    expect(await block.submitAnswer({ ask_id: ask!.ask_id, option: 'create_lead', via: 'ui' })).toBe('answered');
    const work = server.f.storage.workEntityStoreRef!;
    const leads = () => work.listTasks().filter((row) => row.title.startsWith('Lead: '));
    expect(leads()).toEqual([expect.objectContaining({ title: 'Lead: ana@shop.example' })]);
    const [lead] = leads();
    expect(lead!.body).toContain('Email: ana@shop.example');
    expect(service.caseOf(case_id)!.life).toMatchObject({ lead: 'created', lead_task_id: lead!.id });
    // The owner names the contact. The same sender, in a thread of its own: a lead again, named as the contacts name
    // them now, whose ask says theirs is open, and which joins it.
    contacts.upsertManual({ email: 'ana@shop.example', name: 'Ana Ruiz' });
    await server.deliver(email('m-2', 'ana@shop.example', 'pass', Date.now() + 60_000));
    await vi.waitFor(async () => expect(await open()).toHaveLength(1));
    const [again] = await open();
    expect(again!.handler_payload.case_id).not.toBe(case_id);
    expect(again!.message.text.split('\n')[0]).toBe('Ana Ruiz: oak desks, 20 units.');
    expect(again!.message.text).toContain(`Ana Ruiz has an open lead already, the task “${lead!.title}”`);
    await block.submitAnswer({ ask_id: again!.ask_id, option: 'create_lead', via: 'ui' });
    expect(leads()).toHaveLength(1);
    expect(service.caseOf(again!.handler_payload.case_id as string)!.life).toMatchObject({ lead: 'created', lead_task_id: lead!.id });
    // Its email is a dated update on the lead, read back as the Tasks page reads it: the stored email, still there.
    const { entries } = server.f.taskUpdates!.read(work.readTask(lead!.id)!)!;
    expect(entries).toEqual([expect.objectContaining({
      note: '“Quick question”: oak desks, 20 units', email: expect.objectContaining({ subject: 'Quick question' }),
    })]);
    expect(entries[0]!.email!.ref.record_id).toBe(mailRecordId('m-2'));
  }, 60_000);

  it('part 5b, step 4 — its card names its case and links its Chat; Take over leaves it, which then says the case is the '
    + 'owner\'s', async () => {
    // As the list of asks gives it to the card and the tray (`notification.pending_asks`): the case its payload names,
    // read as the case stands now. Take over moves the case to the owner and withdraws its held calls, never the lead's
    // ask: whether the sender is a lead waits for its own answer.
    const server = await boot({ floor: false, rating: LEAD, playbook: 'sales' });
    const block = server.f.execution.notificationBlock!;
    const service = server.f.automation!.service;
    const open = async () => (await block.listUnresolvedAsks()).filter((ask) => ask.handler_kind === 'ai_automation.lead');
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    await vi.waitFor(async () => expect(await open()).toHaveLength(1));
    const [raised] = await open();
    const case_id = raised!.handler_payload.case_id as string;
    const chat_session_id = service.caseOf(case_id)!.chat_session_id!;
    const listed = async () => (await pendingAsks(server)).find((each) => each.ask_id === raised!.ask_id);
    expect((await listed())?.ai_automation).toEqual({ case_id, chat_session_id, lead: true, why: [], case_title: 'Quick question' });
    await service.takeOver(case_id);
    expect(service.caseOf(case_id)!.life.handed_over).toBe(true);
    expect((await open()).map((ask) => ask.ask_id)).toEqual([raised!.ask_id]);
    expect((await listed())?.ai_automation).toEqual({
      case_id, chat_session_id, handed_over: true, lead: true, why: [], case_title: 'Quick question',
    });
  }, 60_000);

  it('with Close named, the ask says so; its answer runs through the composed executor, and Close not installed, asks again',
    async () => {
      // Part 5b, step 2 — where the automation's leads go is read through the composed server's dishes, and the answer
      // runs through its executor as the owner's own run. This server has no Close installed: the run is refused before
      // it begins, nothing is made, no task in its place, and the ask comes again saying what to do.
      const server = await boot({
        floor: false, rating: LEAD, playbook: 'sales',
        sales: { crm: { create: 'recued-core/close.lead.create', emails_new_leads: true } },
      });
      const block = server.f.execution.notificationBlock!;
      const open = async () => (await block.listUnresolvedAsks()).filter((ask) => ask.handler_kind === 'ai_automation.lead');
      await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
      await vi.waitFor(async () => expect(await open()).toHaveLength(1));
      const [ask] = await open();
      const case_id = ask!.handler_payload.case_id as string;
      expect(ask!.handler_payload).toEqual({ case_id, title: 'Quick question', crm: 'recued-core/close.lead.create' });
      expect(ask!.message.text.split('\n').at(-1)).toBe(
        'Create the lead makes a lead in Close for them; Close emails new leads, so they get an email.');
      expect(await block.submitAnswer({ ask_id: ask!.ask_id, option: 'create_lead', via: 'ui' })).toBe('answered');
      await vi.waitFor(async () => expect((await open()).map((again) => again.ask_id)).toEqual([expect.not.stringMatching(ask!.ask_id)]));
      const [again] = await open();
      expect(again!.handler_payload).toEqual({ case_id, title: 'Quick question', crm: 'recued-core/close.lead.create', attempt: 1 });
      expect(again!.message.title).toBe('AI automation: the lead was not made');
      // The run names Close's pack (`depends_on`), so the server refuses it as a pack not installed, in the owner's words,
      // and not as a runner it lacks ("this server makes no leads in it").
      expect(again!.message.text.split('\n')[0])
        .toBe('Close did not make the lead: the Close pack is not installed; install it, then create the lead again.');
      expect(server.f.storage.workEntityStoreRef!.listTasks().filter((row) => row.title.startsWith('Lead: '))).toEqual([]);
      expect(server.f.automation!.service.caseOf(case_id)!.life.lead).toBeUndefined();
      // Refused before it began: no run of its id, so its answer dispatched again would send it as attempt 0 still.
      expect(await server.f.storage.auditLog!.get(aiAutomationLeadRunIdOf(case_id, 0))).toBeNull();
    }, 60_000);

  it('Not a lead makes nothing; a case asking off the listed terms with the lead read asks once and is the owner\'s', async () => {
    const server = await boot({
      floor: false, playbook: 'sales',
      rating: JSON.stringify({ rank: 'routine', variables: { need: 'oak desks', scope: '20 units', off_terms: true } }),
    });
    const block = server.f.execution.notificationBlock!;
    const notify = vi.spyOn(block, 'notify');
    const open = async () => (await block.listUnresolvedAsks()).filter((ask) => ask.handler_kind === 'ai_automation.lead');
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    await vi.waitFor(async () => expect(await open()).toHaveLength(1));
    const [ask] = await open();
    expect(ask!.message.text).toContain('so the case is yours now');
    const case_id = ask!.handler_payload.case_id as string;
    const service = server.f.automation!.service;
    expect(service.caseOf(case_id)!).toMatchObject({ rank: 'important', life: { state: 'escalated', handed_over: true } });
    // The ask is the owner's word on it: no surfaced notice goes beside it.
    expect(notify.mock.calls.filter(([message]) => (message.title ?? '').startsWith('AI automation'))).toEqual([]);
    await block.submitAnswer({ ask_id: ask!.ask_id, option: 'not_a_lead', via: 'ui' });
    expect(server.f.storage.workEntityStoreRef!.listTasks().filter((row) => row.title.startsWith('Lead: '))).toEqual([]);
    // Still the owner's: the answer moves no case toward the automation.
    expect(service.caseOf(case_id)!.life).toMatchObject({ lead: 'not_a_lead', handed_over: true });
  }, 60_000);

  it('a lead the gate held keeps its record once the owner\'s yes runs it: the run\'s settling reaches the leads through the '
    + 'server\'s chat', async () => {
    // Part 5b, step 2 (ii) — the composed automation hears every run that waited for the owner where it settles, after
    // the chat records it (`app.onChatRunSettled`, `compose-ai-automation.ts`). This server has no Pipedrive: the case is
    // given the run its held create keeps, and the run settles through the sink the resumer gives each settled run to.
    const pipedrive = 'recued-core/pipedrive.person.create';
    const server = await boot({ floor: false, rating: LEAD, playbook: 'sales', sales: { crm: { create: pipedrive, emails_new_leads: true } } });
    const block = server.f.execution.notificationBlock!;
    const open = async () => (await block.listUnresolvedAsks()).filter((ask) => ask.handler_kind === 'ai_automation.lead');
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    await vi.waitFor(async () => expect(await open()).toHaveLength(1));
    const case_id = (await open())[0]!.handler_payload.case_id as string;
    const run_id = aiAutomationLeadRunIdOf(case_id, 0);
    const made_at = Date.now();
    const cases = createAiAutomationStore(server.f.storage.db!, createPreapprovalCodec(() => new Uint8Array(32).fill(7)), Date.now);
    cases.step(case_id, { kind: 'lead_answer', at: made_at, answer: 'created', run: { create: pipedrive, run_id, made_at } });
    const service = server.f.automation!.service;
    expect(service.caseOf(case_id)!.life.lead_run).toEqual({ create: pipedrive, run_id, made_at });
    // As the resumer gives a run it resumed: its own response, the step's value Pipedrive's answer.
    const settle = (settled_run_id: string, id: number): Promise<void> => server.f.app.chatRunSettledSink!({
      execution_source: AI_AUTOMATION_LEAD_SOURCE, run_id: settled_run_id, tool_name: 'recued-core.pipedrive.person.create',
      ts: Date.now(),
      result: {
        recipe_id: 'ai-automation-lead', success: true, steps: [], errors: [],
        output: { render: [{ type: 'summary', data: { headers: {}, result: { success: true, data: { id, is_deleted: false } } } }] },
      },
    }) as unknown as Promise<void>;
    await settle(run_id, 7001);
    await vi.waitFor(() => expect(service.caseOf(case_id)!.life.lead_record).toEqual({ create: pipedrive, id: '7001', made_at }));
    expect(service.caseOf(case_id)!.life.lead_run).toBeUndefined();
    // Disposed, the automation hears no more: another person's lead run settling after it moves nothing.
    await server.deliver(email('m-2', 'bea@shop.example', 'pass', Date.now()));
    await vi.waitFor(async () => expect(await open()).toHaveLength(2));
    const other = (await open()).map((ask) => ask.handler_payload.case_id as string).find((id) => id !== case_id)!;
    const later = { create: pipedrive, run_id: aiAutomationLeadRunIdOf(other, 0), made_at };
    cases.step(other, { kind: 'lead_answer', at: made_at, answer: 'created', run: later });
    await server.f.automation!.dispose();
    const kept = service.caseOf(other)!.life;
    expect(kept.lead_run).toEqual(later);
    await settle(later.run_id, 7002);
    // Heard, it would be kept within a tick: the leads keep it in the turn after the sink tells them.
    await new Promise((resolve) => { setTimeout(resolve, 100); });
    expect(service.caseOf(other)!.life).toEqual(kept);
  }, 60_000);
  it('part 5b, step 3 — the owner\'s discount limit, set in its Sales settings, reaches its pass as a note and its turn as a '
    + 'line; a draft offering a share within it is in pattern at the gate, one over it asks every time', async () => {
    const automationOf = (turn: ChatTurnInput) =>
      (turn.automation_source as ExecutionSource & { ai_automation: { automation_id: string } }).ai_automation.automation_id;
    const caseOf = (turn: ChatTurnInput) => turn.automation_source!.ai_automation!.case_id!;
    const offering = (amount: string) => JSON.stringify({ promises: [{ kind: 'change_owed', amount, stated: false }], variables: {} });
    const server = await boot({
      floor: false, send: true, playbook: 'sales', sales: { discount_limit: 10 },
      rating: JSON.stringify({ rank: 'routine', variables: { need: 'oak desks' } }), draft: offering('5% off'),
    });
    const now = Date.now();
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', now), email('m-2', 'bo@shop.example', 'pass', now));
    const ratings = server.ratings.filter((call) => call.manifest === AI_AUTOMATION_RATING_MANIFEST.slug);
    expect(ratings).toHaveLength(2);
    const notesOf = (input: Record<string, unknown>) => (JSON.parse(String(input['llm.prompt'])) as {
      prior_tool_calls: Array<{ tool_name: string; result: { notes?: unknown } }>;
    }).prior_tool_calls.find((tool) => tool.tool_name === 'knowledge.read')!.result.notes;
    const LIMIT = { id: 'note-discount-limit', text: 'A discount of up to 10% off the listed prices is offered; a larger one is not.' };
    for (const rating of ratings) expect(notesOf(rating.input)).toEqual([LIMIT]);
    const service = server.f.automation!.service;
    const replyOn = async (id: string, body: string) => {
      const turn = server.turnFor(id)!;
      expect(turn.message).toContain('If the sender asks for a discount, the owner offers up to 10% off the listed prices');
      const turn_id = await server.runCaseTurn(turn);
      await server.f.app.chatDeps!.orchestrator.dispatch.dispatchTool({
        session_id: turn.session_id, turn_id, tool_name: 'case.reply', arg_values: { body }, picker_target: 'self',
        execution_source: turn.automation_source!,
      } as never);
      return service.actionsOf(automationOf(turn), 0).find((one) => one.case_id === caseOf(turn) && one.tool_name === 'case.reply');
    };
    const within = await replyOn('m-1', 'We can do 5% off the desks.');
    server.script.draft = offering('15% off');
    const over = await replyOn('m-2', 'We can do 15% off the desks.');
    // Both rank as Change what's owed, at 5, which Balanced asks every time. Within the limit it is in pattern: where the
    // owner lets the grid learn (Hands-off), it asks until learned. Over it, nothing holds its amount: every time, there too.
    expect(within).toMatchObject({ decision: 'ask', grid: {
      term: 'change_owed', action_rank: 5, cell: 'ask_every_time',
      by_preset: { balanced: 'ask_every_time', cautious: 'ask_every_time', hands_off: 'ask_until_learned' },
    } });
    expect(over).toMatchObject({ decision: 'ask', grid: {
      term: 'change_owed', action_rank: 5, cell: 'ask_every_time',
      by_preset: { balanced: 'ask_every_time', cautious: 'ask_every_time', hands_off: 'ask_every_time' },
    } });
  }, 60_000);
});

describe('D-410 slice 7 — the automation learns its own rules, through the composed server (§4; ruling 24)', () => {
  const automationOf = (turn: ChatTurnInput) =>
    (turn.automation_source as ExecutionSource & { ai_automation: { automation_id: string } }).ai_automation.automation_id;
  /** The case's turn answers its sender through the chat's own gate, under the source the host made for its email: with
   *  Auto on once its owner switched it on (`switchAutoOn`) before the email came. */
  const reply = (server: Awaited<ReturnType<typeof boot>>, turn: ChatTurnInput, turn_id: string, body: string) =>
    server.f.app.chatDeps!.orchestrator.dispatch.dispatchTool({
      session_id: turn.session_id, turn_id, tool_name: 'case.reply', arg_values: { body }, picker_target: 'self',
      execution_source: turn.automation_source!,
    } as never);
  /** The learning row of the open ask for this email's case, as every channel says it. */
  const learningLine = async (server: Awaited<ReturnType<typeof boot>>, turn: ChatTurnInput): Promise<string | undefined> => {
    const asks = await server.f.execution.notificationBlock!.listUnresolvedAsks();
    const ask = asks.find((each) => each.message.plain?.text.includes(`“${server.f.app.chatDeps!.store.getSession(turn.session_id)?.title ?? ''}”`)
      && each.message.plain.text.includes('wants to reply'));
    return ask?.message.plain?.text.split('\n').find((line) => line.startsWith('- Learn'));
  };

  it('three replies to Ana, approved as they were, teach it: the third ask says so; with Auto on the next goes on its own', async () => {
    const server = await boot({ floor: false, send: true });
    const now = Date.now();
    const service = server.f.automation!.service;
    const chatDeps = server.f.app.chatDeps as ChatRpcDeps;
    for (const [i, id] of (['m-1', 'm-2', 'm-3'] as const).entries()) {
      await server.deliver(email(id, 'ana@shop.example', 'pass', now + i * 1000));
      const turn = server.turnFor(id)!;
      expect(await reply(server, turn, await server.runCaseTurn(turn), `Hello Ana (${id}), we open 9 to 1.`))
        .toMatchObject({ ok: false, reason: 'awaiting_approval' });
      expect(await learningLine(server, turn)).toBe(i < 2
        ? `- Learning: ${String(i)} of 3 approvals for this address; at 3, it goes without asking for 30 days, once Auto is on`
        : '- Learning: 2 of 3 approvals for this address; approving this one teaches it: the next goes without asking for 30 days, once Auto is on');
      const [plan] = await chatDeps.planApprovalStore!.listPending(turn.session_id);
      await handlePlanApprove(chatDeps, { plan_id: plan!.plan_id });
      await vi.waitFor(() => expect(server.sent).toHaveLength(i + 1));
      await vi.waitFor(() => expect(service.actionsOf(automationOf(turn), 0).map((action) => action.outcome))
        .toEqual(Array.from({ length: i + 1 }, () => 'approved')));
    }
    // In rehearsal, as every automation is until its owner switches Auto on, it still asks, saying what it learned.
    await server.deliver(email('m-4', 'ana@shop.example', 'pass', now + 3000));
    const fourth = server.turnFor('m-4')!;
    expect(await reply(server, fourth, await server.runCaseTurn(fourth), 'Hello again, Ana.'))
      .toMatchObject({ ok: false, reason: 'awaiting_approval' });
    expect(await learningLine(server, fourth)).toBe('- Learned: you approved it 3 times for this address; once Auto is on, it goes without asking');
    // Auto switched on, as its owner switches it: the next reply to Ana goes on its own, to her, in its own thread, and
    // the log names the rule.
    await switchAutoOn(server.f);
    await server.deliver(email('m-5', 'ana@shop.example', 'pass', now + 4000));
    const fifth = server.turnFor('m-5')!;
    const ran = await reply(server, fifth, await server.runCaseTurn(fifth), 'We open 9 to 1 on Saturdays, Ana.');
    expect(ran).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(server.sent).toHaveLength(4));
    expect(server.sent[3]!.threadId).toBe('m-5');
    expect(server.sent[3]!.raw).toMatch(/^To: ana@shop\.example\r?$/m);
    const dish = automationOf(fifth);
    expect(service.actionsOf(dish, 0).at(-1)).toMatchObject({
      tool_name: 'case.reply', decision: 'run', outcome: 'auto',
      grid: { cell: 'ask_until_learned', action: 'run', learning: { learned: true } },
    });
    expect(service.actionsOf(dish, 0).at(-1)!.grid!.pieces).toContain('learned: you approved it 3 times for this address, so it goes without asking');
    // Bo, at the same ranks with Auto on, still asks: nothing about him was learned.
    await server.deliver(email('m-6', 'bo@shop.example', 'pass', now + 5000));
    const bo = server.turnFor('m-6')!;
    expect(await reply(server, bo, await server.runCaseTurn(bo), 'Hello Bo.'))
      .toMatchObject({ ok: false, reason: 'awaiting_approval' });
    expect(server.sent).toHaveLength(4);
  }, 90_000);

  it('three replies approved at once, as one kind, count once; the owner\'s no ends what was learned (ruling 14; D-348 Q4)', async () => {
    const server = await boot({ floor: false, send: true });
    const now = Date.now();
    const turns: ChatTurnInput[] = [];
    for (const [i, id] of (['m-1', 'm-2', 'm-3'] as const).entries()) {
      await server.deliver(email(id, 'ana@shop.example', 'pass', now + i * 1000));
      const turn = server.turnFor(id)!;
      turns.push(turn);
      expect(await reply(server, turn, await server.runCaseTurn(turn), `Hello Ana (${id}).`)).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    }
    const approve = makeAiAutomationAsksRpcHandlers(composeAiAutomationAsksApproval({
      block: server.f.execution.notificationBlock!, askDeps: askDepsOf(server), log: server.f.automation!.service,
      groupId: () => 'grp-1',
    }))!.handlers['ai_automation.asks.approve'];
    const ids = (await pendingAsks(server)).map((each) => each.ask_id);
    expect(ids).toHaveLength(3);
    expect(await approve({ ask_ids: ids }, { instance_id: 'webclient-1', client_kind: 'webclient' } as WsClient))
      .toMatchObject({ approved: expect.arrayContaining(ids) });
    await vi.waitFor(() => expect(server.sent).toHaveLength(3));
    const service = server.f.automation!.service;
    const dish = automationOf(turns[0]!);
    await vi.waitFor(() => expect(service.actionsOf(dish, 0).map((action) => [action.outcome, action.approved_with]))
      .toEqual([['approved', 'grp-1'], ['approved', 'grp-1'], ['approved', 'grp-1']]));
    // One approval, not three: with Auto switched on, the next still asks, saying 1 of 3.
    await switchAutoOn(server.f);
    await server.deliver(email('m-4', 'ana@shop.example', 'pass', now + 3000));
    const fourth = server.turnFor('m-4')!;
    expect(await reply(server, fourth, await server.runCaseTurn(fourth), 'Hello again.'))
      .toMatchObject({ ok: false, reason: 'awaiting_approval' });
    expect(await learningLine(server, fourth))
      .toBe('- Learning: 1 of 3 approvals for this address; at 3, it goes without asking for 30 days');
    // The owner says no to it: replies to Ana count again from none.
    const block = server.f.execution.notificationBlock!;
    const [held] = (await block.listUnresolvedAsks()).filter((each) => each.message.plain?.text.includes('wants to reply'));
    await block.submitAnswer({ ask_id: held!.ask_id, option: 'deny', via: 'ui' });
    await vi.waitFor(() => expect(service.actionsOf(dish, 0).at(-1)!.outcome).toBe('denied'));
    await server.deliver(email('m-5', 'ana@shop.example', 'pass', now + 4000));
    const fifth = server.turnFor('m-5')!;
    expect(await reply(server, fifth, await server.runCaseTurn(fifth), 'Hello once more.'))
      .toMatchObject({ ok: false, reason: 'awaiting_approval' });
    expect(await learningLine(server, fifth))
      .toBe('- Learning: 0 of 3 approvals for this address; at 3, it goes without asking for 30 days');
  }, 90_000);

  it('part 2 — replies drawn from the same note teach the answer: three senders approved, a fourth\'s goes on its own (ruling 26)', async () => {
    const server = await boot({ floor: false, send: true });
    const { f } = server;
    // Two of the owner's notes, given to the automation before any mail comes.
    const notes = f.app.userMemoryStore!;
    const hours = await notes.create({ kind: 'note', summary: 'Opening hours', body: 'We open 9 to 1 on Saturdays.' });
    const returns = await notes.create({ kind: 'note', summary: 'Returns', body: 'Returns are taken within 30 days.' });
    const dishes = f.execution.executeDeps.dishStore!;
    const desk = dishes.list().find((dish) => dish.recipe_id === DESK.recipe_id)!;
    dishes.set({ ...desk, ai_automation: { ...desk.ai_automation!, knowledge: { memory_ids: [hours.memory_id, returns.memory_id] } } });
    const chatDeps = f.app.chatDeps as ChatRpcDeps;
    const tool = (turn: ChatTurnInput, turn_id: string, tool_name: string, args: Record<string, unknown>) =>
      f.app.chatDeps!.orchestrator.dispatch.dispatchTool({
        session_id: turn.session_id, turn_id, tool_name, arg_values: args, picker_target: 'self',
        execution_source: turn.automation_source!,
      } as never);
    const now = Date.now();
    for (const [i, [id, from]] of ([['m-1', 'ana@shop.example'], ['m-2', 'bo@shop.example'], ['m-3', 'cy@shop.example']] as const).entries()) {
      await server.deliver(email(id, from, 'pass', now + i * 1000));
      const turn = server.turnFor(id)!;
      const turn_id = await server.runCaseTurn(turn);
      // Its turn lists the notes by title, then reads the hours.
      expect(await tool(turn, turn_id, 'case.notes', {})).toMatchObject({
        ok: true, result: { notes: [{ note: 1, title: 'Opening hours' }, { note: 2, title: 'Returns' }] },
      });
      expect(await tool(turn, turn_id, 'case.notes', { notes: [1] })).toMatchObject({
        ok: true, result: { notes: [{ note: 1, title: 'Opening hours', text: 'We open 9 to 1 on Saturdays.' }] },
      });
      expect(await reply(server, turn, turn_id, `Hello, we open 9 to 1 on Saturdays (${id}).`))
        .toMatchObject({ ok: false, reason: 'awaiting_approval' });
      expect(await learningLine(server, turn)).toBe(i < 2
        ? `- Learning: 0 of 3 approvals for this address, ${String(i)} of 3 for this answer; at 3 either way, it goes without asking for 30 days, once Auto is on`
        : '- Learning: 0 of 3 approvals for this address, 2 of 3 for this answer; approving this one teaches the answer: any reply'
          + ' drawing on the same notes and records goes without asking for 30 days, once Auto is on');
      const [plan] = await chatDeps.planApprovalStore!.listPending(turn.session_id);
      await handlePlanApprove(chatDeps, { plan_id: plan!.plan_id });
      await vi.waitFor(() => expect(server.sent).toHaveLength(i + 1));
    }
    // Dee writes for the first time: with Auto switched on, her reply drawn from the same note goes on its own.
    await switchAutoOn(f);
    await server.deliver(email('m-4', 'dee@shop.example', 'pass', now + 3000));
    const dee = server.turnFor('m-4')!;
    const deeTurn = await server.runCaseTurn(dee);
    expect(await tool(dee, deeTurn, 'case.notes', { notes: [1] })).toMatchObject({ ok: true });
    expect(await reply(server, dee, deeTurn, 'Hello Dee, we open 9 to 1 on Saturdays.'))
      .toMatchObject({ ok: true });
    await vi.waitFor(() => expect(server.sent).toHaveLength(4));
    expect(server.sent[3]!.raw).toMatch(/^To: dee@shop\.example\r?$/m);
    const service = f.automation!.service;
    expect(service.actionsOf(desk.dish_id, 0).at(-1)).toMatchObject({
      tool_name: 'case.reply', decision: 'run', outcome: 'auto', grid: { learning: { learned: true, answer: { learned: true } } },
    });
    // Eve's reply, drawn from nothing, still asks.
    await server.deliver(email('m-5', 'eve@shop.example', 'pass', now + 4000));
    const eve = server.turnFor('m-5')!;
    expect(await reply(server, eve, await server.runCaseTurn(eve), 'Hello Eve.'))
      .toMatchObject({ ok: false, reason: 'awaiting_approval' });
    expect(server.sent).toHaveLength(4);
  }, 120_000);

  it('part 3 — its page lists the rule with the asks that taught it; End rule ends it, and the next reply asks again', async () => {
    const server = await boot({ floor: false, send: true });
    const now = Date.now();
    const service = server.f.automation!.service;
    const chatDeps = server.f.app.chatDeps as ChatRpcDeps;
    const OWNER_APP = { instance_id: 'webclient-1', client_kind: 'webclient' } as WsClient;
    // The server's own handlers over the service it composed.
    const handlers = makeAiAutomationCaseRpcHandlers(service)!.handlers;
    const turns: ChatTurnInput[] = [];
    for (const [i, id] of (['m-1', 'm-2', 'm-3'] as const).entries()) {
      await server.deliver(email(id, 'ana@shop.example', 'pass', now + i * 1000));
      const turn = server.turnFor(id)!;
      turns.push(turn);
      expect(await reply(server, turn, await server.runCaseTurn(turn), `Hello Ana (${id}).`))
        .toMatchObject({ ok: false, reason: 'awaiting_approval' });
      const [plan] = await chatDeps.planApprovalStore!.listPending(turn.session_id);
      await handlePlanApprove(chatDeps, { plan_id: plan!.plan_id });
      await vi.waitFor(() => expect(server.sent).toHaveLength(i + 1));
      await vi.waitFor(() => expect(service.actionsOf(automationOf(turn), 0).map((action) => action.outcome))
        .toEqual(Array.from({ length: i + 1 }, () => 'approved')));
    }
    const automation_id = automationOf(turns[0]!);
    const listed = await handlers['ai_automation.learned.list']({ automation_id }, OWNER_APP);
    expect(listed.rules.map((rule) => [rule.what, rule.where, rule.rehearsal])).toEqual([
      ['Replies to ana@shop.example', 'Reply, in Routine cases', true],
    ]);
    // Each ask that taught it, in its own case's Chat, which its page links to.
    expect(listed.rules[0]!.taught_by.map((ask) => [ask.tool_name, ask.outcome, ask.chat_session_id]))
      .toEqual(turns.map((turn) => ['case.reply', 'approved', turn.session_id]));
    // 2026-12-24 — and which email each was about, by its case's name.
    const chats = turns.map((turn, i) => {
      chatDeps.store.setTitle(turn.session_id, `Question ${String(i + 1)}`);
      return `Question ${String(i + 1)}`;
    });
    expect((await handlers['ai_automation.learned.list']({ automation_id }, OWNER_APP)).rules[0]!.taught_by.map((ask) => ask.case_name))
      .toEqual(chats);
    // Contracts lists every automation's: here, the same one.
    expect((await handlers['ai_automation.learned.list'](undefined, OWNER_APP)).rules.map((rule) => rule.key_hash))
      .toEqual([listed.rules[0]!.key_hash]);
    // Its What it does counts it.
    const learnedLine = async () => (await handlers['ai_automation.what_it_does']({ automation_id }, OWNER_APP)).sections
      .flatMap((section) => section.lines).find((line) => line.key === 'learned')?.text;
    expect(await learnedLine()).toMatch(/^Your approvals have taught it 1 rule\. /u);
    // End rule: gone from its page, and counted again from none.
    expect(await handlers['ai_automation.learned.end']({ automation_id, key_hash: listed.rules[0]!.key_hash }, OWNER_APP))
      .toEqual({ ended: true });
    expect((await handlers['ai_automation.learned.list']({ automation_id }, OWNER_APP)).rules).toEqual([]);
    expect(await learnedLine()).toMatch(/^It has learned nothing yet\. /u);
    // With Auto switched on, the next reply to Ana asks again.
    await switchAutoOn(server.f);
    await server.deliver(email('m-4', 'ana@shop.example', 'pass', now + 3000));
    const fourth = server.turnFor('m-4')!;
    expect(await reply(server, fourth, await server.runCaseTurn(fourth), 'Hello again, Ana.'))
      .toMatchObject({ ok: false, reason: 'awaiting_approval' });
    expect(await learningLine(server, fourth))
      .toBe('- Learning: 0 of 3 approvals for this address; at 3, it goes without asking for 30 days');
    expect(server.sent).toHaveLength(3);
  }, 90_000);
});

describe('D-410 slice 9 — an automation\'s grid, kept as its page keeps it, through the composed server (ruling 27)', () => {
  it('the grid its settings keep is the grid its gate decides by; what each preset would have done is counted', async () => {
    const server = await boot({ floor: false, send: true });
    const { f } = server;
    const now = Date.now();
    const service = f.automation!.service;
    const OWNER_APP = { instance_id: 'webclient-1', client_kind: 'webclient' } as WsClient;
    const handlers = makeAiAutomationCaseRpcHandlers(service)!.handlers;
    const reply = (turn: ChatTurnInput, turn_id: string, body: string) =>
      f.app.chatDeps!.orchestrator.dispatch.dispatchTool({
        session_id: turn.session_id, turn_id, tool_name: 'case.reply', arg_values: { body }, picker_target: 'self',
        execution_source: turn.automation_source!,
      } as never);
    const desk = f.execution.executeDeps.dishStore!.list().find((dish) => dish.recipe_id === DESK.recipe_id)!;
    // Under Balanced, a Routine reply's cell is Ask until learned.
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', now));
    const first = server.turnFor('m-1')!;
    expect(await reply(first, await server.runCaseTurn(first), 'Hello Ana.')).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    expect(service.actionsOf(desk.dish_id, 0).at(-1)!.grid).toMatchObject({ preset: 'balanced', cell: 'ask_until_learned' });
    // Its page keeps Hands-off as its settings keep it: the dish's whole setting, with the new grid, through dishes.update.
    updateDish(f.dishDeps, desk.dish_id, { ai_automation: { ...desk.ai_automation!, grid: { preset: 'hands_off' } } });
    await server.deliver(email('m-2', 'bo@shop.example', 'pass', now + 1000));
    const second = server.turnFor('m-2')!;
    // In rehearsal it still asks; its log keeps Hands-off's cell, Auto.
    expect(await reply(second, await server.runCaseTurn(second), 'Hello Bo.')).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    expect(service.actionsOf(desk.dish_id, 0).at(-1)!.grid).toMatchObject({ preset: 'hands_off', cell: 'auto', action: 'ask', rehearsal: true });
    // What each preset would have done with those two replies, for its grid's choices.
    expect(await handlers['ai_automation.rehearsal.presets']({ automation_id: desk.dish_id }, OWNER_APP))
      .toEqual({ read: 2, total: 2, more: false, on_its_own: { balanced: 0, cautious: 0, hands_off: 2 } });
    // D-410 slice 10, part 4 — and its busiest hour and day, which its limits follow: what rehearsal asked about went on
    // its own nowhere, so none.
    expect(await handlers['ai_automation.limits.history']({ automation_id: desk.dish_id }, OWNER_APP))
      .toEqual({ busiest_hour: 0, busiest_day: 0 });
  }, 90_000);

  it('part 2 — who it serves, kept as its page keeps it, is how its mail is ranked and held', async () => {
    const server = await boot({ floor: false });
    const { f } = server;
    const now = Date.now();
    const desk = f.execution.executeDeps.dishStore!.list().find((dish) => dish.recipe_id === DESK.recipe_id)!;
    // Before: a new sender's mail is ranked by what it says.
    await server.deliver(email('m-0', 'cy@shop.example', 'pass', now));
    expect(server.rankOf('m-0')).toBe('routine');
    // Its page keeps the floor on and both lists, as its settings keep them: the dish's whole setting, through dishes.update.
    updateDish(f.dishDeps, desk.dish_id, { ai_automation: {
      ...desk.ai_automation!, new_sender_floor: true, important: ['@vip.example'], blocked: ['@spam.example'],
    } });
    await server.deliver(email('m-1', 'bo@vip.example', 'pass', now + 1000));
    await server.deliver(email('m-2', 'eve@spam.example', 'pass', now + 2000));
    await server.deliver(email('m-3', 'dee@shop.example', 'pass', now + 3000));
    expect(server.rankOf('m-1')).toBe('important');
    // A blocked sender's mail is not handled at all: no case, no turn.
    expect(server.turnFor('m-2')).toBeUndefined();
    expect(server.rankOf('m-3')).toBe('normal');
  }, 90_000);

  it('part 3 — what it knows and reads, from the owner\'s own notes in Memory, kept as its page keeps it', async () => {
    const server = await boot({ floor: false });
    const { f } = server;
    const OWNER_APP = { instance_id: 'webclient-1', client_kind: 'webclient' } as WsClient;
    const handlers = makeAiAutomationCaseRpcHandlers(f.automation!.service)!.handlers;
    const knows = async (automation_id: string): Promise<AiAutomationKnowledgeRead> =>
      await handlers['ai_automation.knowledge.read']({ automation_id }, OWNER_APP) as AiAutomationKnowledgeRead;
    const review = async (automation_id: string) => (await handlers['ai_automation.what_it_does']({ automation_id }, OWNER_APP))!
      .sections.flatMap((section) => section.lines).find((line) => line.key === 'knowledge_review')?.text;
    const notes = f.app.userMemoryStore!;
    const hours = await notes.create({ kind: 'note', summary: 'Opening hours', body: 'We open 9 to 1 on Saturdays.' });
    const returns = await notes.create({ kind: 'note', summary: 'Returns', body: 'Returns are taken within 30 days.' });
    // An agent's note is not the owner's: what the chat learned about someone is never offered to quote to customers.
    await notes.writeAuthored({
      origin_actor: 'contracted_user', author_contract_id: OWNER_CONTRACT_ID, kind: 'chat_memory', summary: 'Dana prefers phone calls',
    });
    const desk = f.execution.executeDeps.dishStore!.list().find((dish) => dish.recipe_id === DESK.recipe_id)!;
    const before = await knows(desk.dish_id);
    expect(before.notes).toEqual([]);
    expect(before.others.map((note) => note.title).sort()).toEqual(['Opening hours', 'Returns']);
    expect(before.lookups.map((lookup) => lookup.op_id)).toEqual(Object.keys(SENDER_LOOKUPS));
    // Its page keeps both notes, chosen where there were none, so reviewed then, and a lookup: through dishes.update.
    updateDish(f.dishDeps, desk.dish_id, { ai_automation: {
      ...desk.ai_automation!, knowledge: { memory_ids: [hours.memory_id, returns.memory_id], reviewed_at: Date.now() },
      reach: { lookups: ['recued-core/shopify.order.search'] },
    } });
    const after = await knows(desk.dish_id);
    expect(after.notes).toEqual([{ memory_id: hours.memory_id, title: 'Opening hours' }, { memory_id: returns.memory_id, title: 'Returns' }]);
    expect(after.others).toEqual([]);
    // Reviewed now: What it does counts nothing in them out of date.
    expect(await review(desk.dish_id)).toBeUndefined();
    // A note deleted in Memory is said to be gone; the rest are read.
    expect(await notes.delete(returns.memory_id)).toBe(true);
    const later = await knows(desk.dish_id);
    expect(later.gone).toEqual([returns.memory_id]);
    expect(later.notes.map((note) => note.title)).toEqual(['Opening hours']);
    // Never marked reviewed: What it does says so, which Still correct answers.
    const saved = f.execution.executeDeps.dishStore!.get(desk.dish_id)!.ai_automation as unknown as Record<string, unknown>;
    updateDish(f.dishDeps, desk.dish_id, { ai_automation: { ...saved, knowledge: { memory_ids: [hours.memory_id] } } });
    expect(await review(desk.dish_id)).toMatch(/^Its notes have never been marked reviewed/u);
    updateDish(f.dishDeps, desk.dish_id, { ai_automation: { ...saved, knowledge: { memory_ids: [hours.memory_id], reviewed_at: Date.now() } } });
    expect(await review(desk.dish_id)).toBeUndefined();
  }, 90_000);
});

describe('D-410 part 5e — a price source tried and kept, through the composed server (§3.9)', () => {
  const OWNER_APP = { instance_id: 'webclient-1', client_kind: 'webclient' } as WsClient;
  /** The owner's own price recipe: it reads nothing, and works a flat price out for the address it is given. */
  const FLAT = {
    recipe_id: 'd410-flat-price', version: 1, ttl: 60,
    metadata: { name: 'Flat price', description: 'A flat price for anyone who asks.', author: 'owner', supported_platforms: ['server'] },
    variables: { email: null },
    prefetch_steps: [],
    steps: [{ id: 'price', transform: 'merge', sources: [{
      currency: 'GBP', customer: '{{config.email}}',
      figures: [{ label: '10 large platters', amount: '960.00' }, { label: 'Delivery', amount: '15.00' }], total: '975.00',
    }] }],
    output: { render: [{ type: 'summary', source: 'step.price', label: 'Price' }], sidebar: [] },
  } as unknown as RecipeDefinition;
  const PRICE = {
    currency: 'GBP', customer: 'ana@shop.example',
    figures: [{ label: '10 large platters', amount: '960.00' }, { label: 'Delivery', amount: '15.00' }], total: '975.00',
  };

  it('tries the owner\'s own recipe through the server\'s own proof and run, and keeps it on the dish, which a save keeps', async () => {
    const server = await boot({ floor: false, playbook: 'sales', sales: { discount_limit: 5 } });
    const { f } = server;
    const dishes = f.execution.executeDeps.dishStore!;
    const desk = dishes.list().find((dish) => dish.recipe_id === DESK.recipe_id)!;
    const handlers = makeAiAutomationCaseRpcHandlers(f.automation!.service)!.handlers;
    const draft = { recipe_id: FLAT.recipe_id, config: { email: 'sender' }, section: 'Price' };
    const asked = { automation_id: desk.dish_id, price_source: draft, inputs: { sender: 'ana@shop.example' } };
    // Registered, not the owner's own: refused before anything runs.
    f.execution.executeDeps.recipeStore.register(FLAT);
    expect(await handlers['ai_automation.price_source.try'](asked as never, OWNER_APP)).toEqual({
      inputs: asked.inputs, problems: ['d410-flat-price is not one of your recipes: install it or save it on this server first.'],
    });
    f.execution.executeDeps.recipeStore.save(FLAT, 'owner', 'pair-sync');
    expect(await handlers['ai_automation.price_source.try'](asked as never, OWNER_APP)).toEqual({ inputs: asked.inputs, price: PRICE, problems: [] });
    expect((dishes.get(desk.dish_id)!.ai_automation as { sales?: object }).sales).toEqual({ discount_limit: 5 });
    const set = await handlers['ai_automation.price_source.set'](asked as never, OWNER_APP);
    const kept = { ...draft, recipe_hash: expect.stringMatching(/^[0-9a-f]{64}$/u) };
    expect(set).toEqual({ kept: true, tried: { inputs: asked.inputs, price: PRICE, problems: [] }, price_source: kept });
    expect((dishes.get(desk.dish_id)!.ai_automation as { sales?: object }).sales).toEqual({ discount_limit: 5, price_source: kept });
    // A save from the page that leaves it out keeps it; one that names another is refused, and the dish stays.
    const saved = dishes.get(desk.dish_id)!.ai_automation as unknown as Record<string, unknown>;
    updateDish(f.dishDeps, desk.dish_id, { ai_automation: { ...saved, sales: { discount_limit: 8 } } });
    expect((dishes.get(desk.dish_id)!.ai_automation as { sales?: object }).sales)
      .toEqual({ discount_limit: 8, price_source: set.price_source });
    expect(() => updateDish(f.dishDeps, desk.dish_id, {
      ai_automation: { ...saved, sales: { discount_limit: 8, price_source: { ...set.price_source!, section: 'Quote' } } },
    })).toThrow(/kept from its own form/u);
    // Taken away by its own write.
    expect(await handlers['ai_automation.price_source.set']({ automation_id: desk.dish_id, price_source: null } as never, OWNER_APP))
      .toEqual({ kept: false, price_source: null });
    expect((dishes.get(desk.dish_id)!.ai_automation as { sales?: object }).sales).toEqual({ discount_limit: 8 });
  }, 60_000);

  it('⛔ the server passes the automation the price checkpoint over the owner checks\' own recipe proof: the test server\'s is '
    + 'not a copy', () => {
    const source = readFileSync(fileURLToPath(new URL('../serve/compose-listeners.ts', import.meta.url)), 'utf8');
    const call = source.indexOf('composeAiAutomation({');
    const at = source.indexOf('\n        prices: {\n', call);
    expect(call).toBeGreaterThan(-1);
    expect(at).toBeGreaterThan(call);
    // Inside the automation's composition, before its input closes.
    expect(source.slice(call, at)).not.toMatch(/\n {6}\}\)\n/u);
    const prices = source.slice(at, source.indexOf('\n        },\n', at));
    expect(prices).toMatch(/\n\s*prices: createAiAutomationPrices\(\{\n\s*recipeCheck: ownerCheckRecipeDeps, runRecipe: \(run\) => runOwnerCheckRecipe\(execution\.executeDeps, run\),\n/u);
    expect(prices).toMatch(/keepPriceSource: \(dish_id: string, source\) => setDishPriceSource\(dishDeps, dish_id, source\) !== null/u);
    // One proof for both: the owner checks' recipes are proven by the same deps.
    expect(source.match(/const ownerCheckRecipeDeps: OwnerCheckRecipeDeps = \{/gu)).toHaveLength(1);
    expect(source).toMatch(/\n\s*recipeCheck: ownerCheckRecipeDeps,\n/u);
  });
});

describe('D-410 slice 10, part 4 — Auto, switched on from its review, through the composed server (§1.1; the owner, 2026-12-11)', () => {
  const automationOf = (turn: ChatTurnInput) =>
    (turn.automation_source as ExecutionSource & { ai_automation: { automation_id: string } }).ai_automation.automation_id;
  const autoOnOf = (turn: ChatTurnInput) =>
    (turn.automation_source as ExecutionSource & { ai_automation: { auto_on?: true } }).ai_automation.auto_on === true;
  /** The case's turn answers its sender through the chat's own gate, under the source the host made for its email. */
  const reply = (server: Awaited<ReturnType<typeof boot>>, turn: ChatTurnInput, turn_id: string, body: string) =>
    server.f.app.chatDeps!.orchestrator.dispatch.dispatchTool({
      session_id: turn.session_id, turn_id, tool_name: 'case.reply', arg_values: { body }, picker_target: 'self',
      execution_source: turn.automation_source!,
    } as never);
  const deskOf = (server: Awaited<ReturnType<typeof boot>>) =>
    server.f.execution.executeDeps.dishStore!.list().find((dish) => dish.recipe_id === DESK.recipe_id)!;
  const autoOf = (server: Awaited<ReturnType<typeof boot>>) => (deskOf(server).ai_automation as { auto?: { on_at: number } }).auto;
  /** Auto's switches as the server keeps them: when each went on, what its owner was shown, when and why it went off. */
  const switches = (server: Awaited<ReturnType<typeof boot>>) => (server.f.storage.db!
    .prepare('SELECT on_at, shown, off_at, off_why FROM ai_automation_auto_switches WHERE dish_id=? ORDER BY on_at')
    .all(deskOf(server).dish_id) as Array<{ on_at: number; shown: string; off_at: number | null; off_why: string | null }>)
    .map((row) => ({ ...row, shown: JSON.parse(row.shown) as unknown }));

  it('its review says what it would do; switched on, a reply its grid lets go goes on its own; Turn off Auto, the next asks '
    + 'again', async () => {
    const server = await boot({ floor: false, send: true, grid: { preset: 'hands_off' } });
    const service = server.f.automation!.service;
    const handlers = makeAiAutomationCaseRpcHandlers(service)!.handlers;
    const desk = deskOf(server);
    const now = Date.now();
    // In rehearsal a Routine reply asks, though Hands-off's cell for it is Auto.
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', now));
    const first = server.turnFor('m-1')!;
    expect(autoOnOf(first)).toBe(false);
    expect(await reply(server, first, await server.runCaseTurn(first), 'Hello Ana.')).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    // Its review: that reply its grid would have made without asking, each column it acts in, nothing learned, its
    // limits. It sets nothing.
    const review = await handlers['ai_automation.auto.review']({ automation_id: desk.dish_id }, OWNER_WEBCLIENT);
    expect(review).toMatchObject({
      automation_id: desk.dish_id, switched_over: true, grid: 'hands_off',
      rehearsal: { read: 1, total: 1, more: false, on_its_own: 1 }, learned: [], limits: AI_AUTOMATION_START_LIMITS,
    });
    expect(review.columns).toEqual(aiAutomationAutoColumns({ preset: 'hands_off' }));
    expect(review).not.toHaveProperty('on_at');
    expect(autoOf(server)).toBeUndefined();
    // Switched on: its dish keeps when, and the server keeps what the owner was shown.
    const { on_at } = await handlers['ai_automation.auto.switch_on']({ automation_id: desk.dish_id, review_digest: review.review_digest },
      OWNER_WEBCLIENT);
    expect(autoOf(server)).toEqual({ on_at });
    expect(switches(server)).toEqual([{ on_at, shown: review, off_at: null, off_why: null }]);
    // Its What it does says so.
    const firstLine = async () => (await handlers['ai_automation.what_it_does']({ automation_id: desk.dish_id }, OWNER_WEBCLIENT))
      .sections.flatMap((section) => section.lines).find((line) => line.key === 'auto' || line.key === 'rehearsal')?.key;
    expect(await firstLine()).toBe('auto');
    // The next email's turn carries it, and its reply goes on its own: to Bo, in his thread.
    await server.deliver(email('m-2', 'bo@shop.example', 'pass', now + 1000));
    const second = server.turnFor('m-2')!;
    expect(autoOnOf(second)).toBe(true);
    expect(await reply(server, second, await server.runCaseTurn(second), 'We open 9 to 1 on Saturdays, Bo.')).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(server.sent).toHaveLength(1));
    expect(server.sent[0]!.threadId).toBe('m-2');
    expect(server.sent[0]!.raw).toMatch(/^To: bo@shop\.example\r?$/m);
    expect(service.actionsOf(desk.dish_id, 0).at(-1)).toMatchObject({
      tool_name: 'case.reply', decision: 'run', outcome: 'auto', grid: { cell: 'auto', action: 'run' },
    });
    expect(service.actionsOf(desk.dish_id, 0).at(-1)!.grid).not.toHaveProperty('rehearsal');
    // Switched on again: it stays on from then.
    expect(await handlers['ai_automation.auto.switch_on']({ automation_id: desk.dish_id, review_digest: review.review_digest },
      OWNER_WEBCLIENT)).toEqual({ on_at });
    // Turn off Auto: kept as turned off, and the next email's reply asks again.
    expect(await handlers['ai_automation.auto.turn_off']({ automation_id: desk.dish_id }, OWNER_WEBCLIENT))
      .toEqual({ turned_off: true, rules_ended: 0 });
    expect(autoOf(server)).toBeUndefined();
    expect(switches(server)).toEqual([{ on_at, shown: review, off_at: expect.any(Number), off_why: 'turned_off' }]);
    expect(await firstLine()).toBe('rehearsal');
    await server.deliver(email('m-3', 'cy@shop.example', 'pass', now + 2000));
    const third = server.turnFor('m-3')!;
    expect(autoOnOf(third)).toBe(false);
    expect(await reply(server, third, await server.runCaseTurn(third), 'Hello Cy.')).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    expect(server.sent).toHaveLength(1);
  }, 90_000);

  it('a save cannot switch it on, and keeps it; switched back to today\'s rules, Auto goes off and the rule it learned with it',
    async () => {
    const server = await boot({ floor: false, send: true });
    const { f } = server;
    const service = f.automation!.service;
    const chatDeps = f.app.chatDeps as ChatRpcDeps;
    const handlers = makeAiAutomationCaseRpcHandlers(service)!.handlers;
    const now = Date.now();
    // Three replies to Ana, approved as they were, teach it (slice 7).
    for (const [i, id] of (['m-1', 'm-2', 'm-3'] as const).entries()) {
      await server.deliver(email(id, 'ana@shop.example', 'pass', now + i * 1000));
      const turn = server.turnFor(id)!;
      expect(await reply(server, turn, await server.runCaseTurn(turn), `Hello Ana (${id}).`))
        .toMatchObject({ ok: false, reason: 'awaiting_approval' });
      const [plan] = await chatDeps.planApprovalStore!.listPending(turn.session_id);
      await handlePlanApprove(chatDeps, { plan_id: plan!.plan_id });
      await vi.waitFor(() => expect(server.sent).toHaveLength(i + 1));
      await vi.waitFor(() => expect(service.actionsOf(automationOf(turn), 0).map((action) => action.outcome))
        .toEqual(Array.from({ length: i + 1 }, () => 'approved')));
    }
    const desk = deskOf(server);
    // Its settings as its page read them, before Auto.
    const read = desk.ai_automation!;
    // A save cannot switch it on.
    expect(() => updateDish(f.dishDeps, desk.dish_id, { ai_automation: { ...read, auto: { on_at: now } } }))
      .toThrow(AI_AUTOMATION_AUTO_SET_BY_SWITCH);
    expect(autoOf(server)).toBeUndefined();
    // Its review lists the rule, which goes at once; switched on, its page no longer says the rule waits.
    const review = await handlers['ai_automation.auto.review']({ automation_id: desk.dish_id }, OWNER_WEBCLIENT);
    expect(review.learned).toEqual([{ what: 'Replies to ana@shop.example', where: 'Reply, in Routine cases' }]);
    const { on_at } = await handlers['ai_automation.auto.switch_on']({ automation_id: desk.dish_id, review_digest: review.review_digest },
      OWNER_WEBCLIENT);
    const [rule] = (await handlers['ai_automation.learned.list']({ automation_id: desk.dish_id }, OWNER_WEBCLIENT)).rules;
    expect(rule).toMatchObject({ what: 'Replies to ana@shop.example' });
    expect(rule).not.toHaveProperty('rehearsal');
    // A save of the page as read before the switch keeps it.
    updateDish(f.dishDeps, desk.dish_id, { ai_automation: { ...read, limits: { per_hour: 20, per_day: 80 } } });
    expect(autoOf(server)).toEqual({ on_at });
    // The next reply to Ana goes on its own, by the rule.
    await server.deliver(email('m-4', 'ana@shop.example', 'pass', now + 3000));
    const fourth = server.turnFor('m-4')!;
    expect(autoOnOf(fourth)).toBe(true);
    expect(await reply(server, fourth, await server.runCaseTurn(fourth), 'We open 9 to 1 on Saturdays, Ana.')).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(server.sent).toHaveLength(4));
    expect(service.actionsOf(desk.dish_id, 0).at(-1)).toMatchObject({
      decision: 'run', outcome: 'auto', grid: { cell: 'ask_until_learned', action: 'run', learning: { learned: true } },
    });
    // Switched back to today's rules: Auto goes, kept as switched back, and the rule it learned ends with it.
    updateDish(f.dishDeps, desk.dish_id, { ai_automation: { ...read, switched_over: false } });
    expect(autoOf(server)).toBeUndefined();
    expect(switches(server)).toEqual([{ on_at, shown: review, off_at: expect.any(Number), off_why: 'switched_back' }]);
    expect(f.storage.db!.prepare('SELECT end_reason FROM ai_automation_learn_keys WHERE learned_at IS NOT NULL').all())
      .toEqual([{ end_reason: 'auto_off' }]);
    // Switched over again, it rehearses: nothing learned, and the switch its old review would make is refused.
    updateDish(f.dishDeps, desk.dish_id, { ai_automation: read });
    expect(autoOf(server)).toBeUndefined();
    expect((await handlers['ai_automation.learned.list']({ automation_id: desk.dish_id }, OWNER_WEBCLIENT)).rules).toEqual([]);
    const again = await handlers['ai_automation.auto.review']({ automation_id: desk.dish_id }, OWNER_WEBCLIENT);
    expect(again).not.toHaveProperty('on_at');
    expect(again.learned).toEqual([]);
    await expect(handlers['ai_automation.auto.switch_on']({ automation_id: desk.dish_id, review_digest: review.review_digest },
      OWNER_WEBCLIENT)).rejects.toMatchObject({ code: 'conflict', message: AI_AUTOMATION_AUTO_REVIEW_MOVED });
    expect(autoOf(server)).toBeUndefined();
  }, 120_000);

  it('step 4a-2 — the gate reads Auto as it decides: Turn off Auto holds the next call of a turn that started with it on, '
    + 'and switched on while a turn runs, a call of that turn still asks', async () => {
    const server = await boot({ floor: false, send: true, grid: { preset: 'hands_off' }, auto: true });
    const service = server.f.automation!.service;
    const handlers = makeAiAutomationCaseRpcHandlers(service)!.handlers;
    const desk = deskOf(server);
    const now = Date.now();
    // Two turns started with Auto on: Ana's reply goes on its own.
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', now));
    await server.deliver(email('m-2', 'bo@shop.example', 'pass', now + 1000));
    const [ana, bo] = [server.turnFor('m-1')!, server.turnFor('m-2')!];
    expect([autoOnOf(ana), autoOnOf(bo)]).toEqual([true, true]);
    const [anaTurn, boTurn] = [await server.runCaseTurn(ana), await server.runCaseTurn(bo)];
    expect(await reply(server, ana, anaTurn, 'We open 9 to 1 on Saturdays, Ana.')).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(server.sent).toHaveLength(1));
    // Turn off Auto while Bo's turn runs: its reply, though its source still says on, asks as in rehearsal.
    expect(await handlers['ai_automation.auto.turn_off']({ automation_id: desk.dish_id }, OWNER_WEBCLIENT))
      .toEqual({ turned_off: true, rules_ended: 0 });
    expect(autoOnOf(bo)).toBe(true);
    expect(await reply(server, bo, boTurn, 'We open 9 to 1 on Saturdays, Bo.')).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    await vi.waitFor(() => expect(service.actionsOf(desk.dish_id, 0).at(-1)).toMatchObject({
      tool_name: 'case.reply', decision: 'ask', grid: { cell: 'auto', action: 'ask', rehearsal: true },
    }));
    expect(server.sent).toHaveLength(1);
    // Cy's turn starts in rehearsal; Auto switched on while it runs: its reply still asks. The next email's goes.
    await server.deliver(email('m-3', 'cy@shop.example', 'pass', now + 2000));
    const cy = server.turnFor('m-3')!;
    expect(autoOnOf(cy)).toBe(false);
    const cyTurn = await server.runCaseTurn(cy);
    await switchAutoOn(server.f);
    expect(autoOf(server)).toBeDefined();
    expect(await reply(server, cy, cyTurn, 'Hello Cy.')).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    await server.deliver(email('m-4', 'ana@shop.example', 'pass', now + 3000));
    const again = server.turnFor('m-4')!;
    expect(autoOnOf(again)).toBe(true);
    expect(await reply(server, again, await server.runCaseTurn(again), 'Hello again, Ana.')).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(server.sent).toHaveLength(2));
    expect(server.sent[1]!.threadId).toBe('m-4');
  }, 90_000);

  it('⛔ the server passes the automation the dish\'s write for its Auto, and binds its switching back: the test server\'s is '
    + 'not a copy', () => {
    const source = readFileSync(fileURLToPath(new URL('../serve/compose-listeners.ts', import.meta.url)), 'utf8');
    const call = source.indexOf('? composeAiAutomation({');
    expect(call).toBeGreaterThan(-1);
    const composed = source.slice(call, source.indexOf('\n    : undefined;', call));
    expect(composed).toMatch(/\n\s*\.\.\.\(dishDeps \? \{ keepAuto: \(dish_id: string, auto\) => setDishAuto\(dishDeps, dish_id, auto\) !== null \} : \{\}\),\n/u);
    expect(source).toMatch(/\n\s*if \(aiAutomation && dishDeps\) dishDeps\.aiAutomationAutoEnded = dish_id => aiAutomation\.service\.autoEnded\(dish_id\);\n/u);
  });
});

describe('D-410 slice 10 — what a send nobody reviews never does, through the composed server (§3.3, §5)', () => {
  const automationOf = (turn: ChatTurnInput) =>
    (turn.automation_source as ExecutionSource & { ai_automation: { automation_id: string } }).ai_automation.automation_id;
  /** The case's turn answers its sender through the chat's own gate, with Auto on: switched on through its review before
   *  the email came (`boot({ auto: true })`). */
  const reply = async (server: Awaited<ReturnType<typeof boot>>, id: string, body: string) => {
    const turn = server.turnFor(id)!;
    const turn_id = await server.runCaseTurn(turn);
    const result = await server.f.app.chatDeps!.orchestrator.dispatch.dispatchTool({
      session_id: turn.session_id, turn_id, tool_name: 'case.reply', arg_values: { body }, picker_target: 'self',
      execution_source: turn.automation_source!,
    } as never);
    const decided = server.f.automation!.service.actionsOf(automationOf(turn), 0).at(-1);
    return { result, decided };
  };
  /** The open asks, as every channel says each. */
  const askTexts = async (server: Awaited<ReturnType<typeof boot>>): Promise<string[]> =>
    (await server.f.execution.notificationBlock!.listUnresolvedAsks()).map((each) => each.message.plain?.text ?? '');

  it('with Auto on, a Routine Reply goes on its own; each email a send nobody reviews never answers asks every time, '
    + 'saying why, and nothing more is sent', async () => {
    // Hands-off: a Routine Reply in the case is Auto (§4), so only the send rules hold one back.
    const server = await boot({ floor: false, send: true, auto: true, grid: { preset: 'hands_off' } });
    const now = Date.now();
    await server.deliver(email('m-ok', 'ana@shop.example', 'pass', now));
    const ok = await reply(server, 'm-ok', 'We open 9 to 1 on Saturdays, Ana.');
    expect(ok.result).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(server.sent).toHaveLength(1));
    expect(ok.decided).toMatchObject({ outcome: 'auto', grid: { term: 'reply', cell: 'auto', action: 'run' } });

    const held = [
      // A list's email, which Recued reads as possibly automatic.
      { id: 'm-list', mail: email('m-list', 'ana@shop.example', 'pass', now + 1000, { headers: ['List-Id: Shop news <news.shop.example>'] }),
        why: AI_AUTOMATION_SEND_RULE_WORDS.maybe_automatic },
      // An address no person reads, though it passed its check.
      { id: 'm-noreply', mail: email('m-noreply', 'noreply@shop.example', 'pass', now + 2000), why: AI_AUTOMATION_SEND_RULE_WORDS.no_person },
      // A pass stamped by someone other than the mailbox's own server: who sent it is not known.
      { id: 'm-planted', mail: email('m-planted', 'cy@shop.example', 'planted', now + 3000), why: AI_AUTOMATION_SEND_RULE_WORDS.sender_unknown },
    ] as const;
    for (const each of held) {
      await server.deliver(each.mail);
      const asked = await reply(server, each.id, 'We open 9 to 1 on Saturdays.');
      expect(asked.result, each.id).toMatchObject({ ok: false, reason: 'awaiting_approval' });
      expect(asked.decided, each.id).toMatchObject({ grid: { cell: 'ask_every_time', action: 'ask' } });
      expect(asked.decided!.grid!.pieces, each.id).toContain(`asks every time: ${each.why}`);
      // Its ask says why, in every channel: one open ask per email, each with its own reason.
      expect((await askTexts(server)).filter((text) => text.includes(`- Asks every time: ${each.why}`)), each.id).toHaveLength(1);
    }
    expect(await askTexts(server)).toHaveLength(held.length);
    // The unauthenticated sender's reply is a Send as well (§3.3), which a Reply's Auto never covers.
    expect(server.f.automation!.service.actionsOf(automationOf(server.turnFor('m-planted')!), 0).at(-1)).toMatchObject({ grid: { term: 'send' } });
    expect(server.sent).toHaveLength(1);
  });

  it('2026-12-25 — with Auto on, a reply Gmail refuses never reads as done: the log says it failed, and the case is the '
    + 'owner\'s, with its notice', async () => {
    const server = await boot({ floor: false, send: true, auto: true, grid: { preset: 'hands_off' } });
    await server.deliver(email('m-refused', 'ana@shop.example', 'pass', Date.now()));
    const gmail = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      return url.includes('/messages/send') ? new Response('{"error":{"message":"Mail service not enabled"}}', { status: 400 }) : gmail(input, init);
    });
    const { result } = await reply(server, 'm-refused', 'We open 9 to 1 on Saturdays, Ana.');
    expect(result).toMatchObject({ ok: false, reason: 'execution_error' });
    expect(server.sent).toEqual([]);
    const { service } = server.f.automation!;
    const turn = server.turnFor('m-refused')!;
    await vi.waitFor(() => expect(service.actionsOf(automationOf(turn), 0).at(-1)).toMatchObject({ decision: 'run', outcome: 'failed' }));
    const view = (await service.caseView({ chat_session_id: turn.session_id }))!;
    expect(aiAutomationActionWords(view.actions[0]!)).toEqual({ what: 'A reply to the customer', became: 'Tried on its own, and it failed' });
    expect(view.life).toMatchObject({ state: 'escalated', handed_over: true });
    const told = async () => JSON.stringify(
      (await handleNotificationRecent({ auditLog: server.f.storage.auditLog!, ownerBaseUrl: () => null }, {})).notifications);
    await vi.waitFor(async () => expect(await told()).toContain('needs you: its reply was not sent. The case is yours now'));
  });

  it('with Auto on, a reply whose text still holds an alias asks every time; the same text restored goes', async () => {
    const server = await boot({ floor: false, send: true, auto: true, grid: { preset: 'hands_off' } });
    const now = Date.now();
    await server.deliver(email('m-alias', 'ana@shop.example', 'pass', now));
    const asked = await reply(server, 'm-alias', 'Dear pii.Person2, we open 9 to 1 on Saturdays.');
    expect(asked.result).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    expect(asked.decided!.grid!.pieces).toContain(`asks every time: ${AI_AUTOMATION_SEND_RULE_WORDS.alias}`);
    await server.deliver(email('m-clean', 'ana@shop.example', 'pass', now + 1000));
    expect((await reply(server, 'm-clean', 'Dear Ana, we open 9 to 1 on Saturdays.')).result).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(server.sent).toHaveLength(1));
    expect(server.sent[0]!.raw).toContain('Dear Ana');
  });

  it('D-410 slice 11 — with Auto on, a reply still holding a placeholder asks every time; the same text filled in goes',
    async () => {
    const server = await boot({ floor: false, send: true, auto: true, grid: { preset: 'hands_off' } });
    const now = Date.now();
    await server.deliver(email('m-placeholder', 'ana@shop.example', 'pass', now));
    const asked = await reply(server, 'm-placeholder', 'We open 9 to 1 on Saturdays.\n\nBest regards,\n[Owner]');
    expect(asked.result).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    expect(asked.decided!.grid!.pieces).toContain(`asks every time: ${AI_AUTOMATION_SEND_RULE_WORDS.placeholder}`);
    await server.deliver(email('m-filled', 'ana@shop.example', 'pass', now + 1000));
    expect((await reply(server, 'm-filled', 'We open 9 to 1 on Saturdays.\n\nBest regards')).result).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(server.sent).toHaveLength(1));
    expect(server.sent[0]!.raw).not.toContain('[Owner]');
  });

  it('with Auto on, a reply to an email asking its replies to go elsewhere is a Send, which asks; the Reply twin goes',
    async () => {
      const server = await boot({ floor: false, send: true, auto: true, grid: { preset: 'hands_off' } });
      const now = Date.now();
      // A contact form's email: the site sends it, and the customer is in its Reply-To. The reply would go to the From.
      await server.deliver(email('m-form', 'forms@shop.example', 'pass', now, { headers: ['Reply-To: Bo <bo@mail.example>'] }));
      const form = await reply(server, 'm-form', 'We open 9 to 1 on Saturdays.');
      expect(form.result).toMatchObject({ ok: false, reason: 'awaiting_approval' });
      expect(form.decided).toMatchObject({ grid: { term: 'send', cell: 'ask_until_learned', action: 'ask' } });
      expect(form.decided!.grid!.pieces).toContain('Ask until learned instead: only a Reply in the case goes out on its own, and this is not one');
      // Its Reply-To naming only its From is a Reply.
      await server.deliver(email('m-same', 'dee@shop.example', 'pass', now + 1000, { headers: ['Reply-To: Dee <dee@shop.example>'] }));
      expect((await reply(server, 'm-same', 'We open 9 to 1 on Saturdays, Dee.')).decided)
        .toMatchObject({ outcome: 'auto', grid: { term: 'reply', cell: 'auto' } });
      await vi.waitFor(() => expect(server.sent).toHaveLength(1));
      expect(server.sent[0]!.raw).toMatch(/^To: dee@shop\.example\r?$/m);
    });
});

describe('D-410 slice 10 — the automatic mark and the AI line, through the composed server (§5, §15.4)', () => {
  const automationOf = (turn: ChatTurnInput) =>
    (turn.automation_source as ExecutionSource & { ai_automation: { automation_id: string } }).ai_automation.automation_id;
  /** The case's turn answers its sender through the chat's own gate: with Auto on where its server switched it on through
   *  its review before the email came (`boot({ auto: true })`). */
  const reply = async (server: Awaited<ReturnType<typeof boot>>, id: string, body: string) => {
    const turn = server.turnFor(id)!;
    const turn_id = await server.runCaseTurn(turn);
    return server.f.app.chatDeps!.orchestrator.dispatch.dispatchTool({
      session_id: turn.session_id, turn_id, tool_name: 'case.reply', arg_values: { body }, picker_target: 'self',
      execution_source: turn.automation_source!,
    } as never);
  };
  const AUTOMATIC = /^Auto-Submitted: auto-replied\r?$/m;

  it('a reply its Auto cell let go is marked automatic, and ends with the AI line in its voice', async () => {
    const server = await boot({ floor: false, send: true, auto: true, grid: { preset: 'hands_off' } });
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    expect(await reply(server, 'm-1', 'We open 9 to 1 on Saturdays, Ana.')).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(server.sent).toHaveLength(1));
    expect(server.sent[0]!.raw).toMatch(AUTOMATIC);
    expect(server.sent[0]!.raw).toMatch(/We open 9 to 1 on Saturdays, Ana\.\r?\n\r?\nWritten by an AI assistant\./);
    expect(server.f.automation!.service.actionsOf(automationOf(server.turnFor('m-1')!), 0).at(-1)).toMatchObject({ outcome: 'auto' });
  });

  it('a reply the owner approved carries the AI line, which its ask shows, and no automatic mark', async () => {
    const server = await boot({ floor: false, send: true });
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    expect(await reply(server, 'm-1', 'We open 9 to 1 on Saturdays, Ana.')).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    const [ask] = await server.f.execution.notificationBlock!.listUnresolvedAsks();
    expect(ask!.message.plain!.text).toContain('- Reply: We open 9 to 1 on Saturdays, Ana.\n- Ends with: Written by an AI assistant.\n- To: ana@shop.example');
    const chatDeps = server.f.app.chatDeps as ChatRpcDeps;
    const [plan] = await chatDeps.planApprovalStore!.listPending(server.turnFor('m-1')!.session_id);
    await handlePlanApprove(chatDeps, { plan_id: plan!.plan_id });
    await vi.waitFor(() => expect(server.sent).toHaveLength(1));
    expect(server.sent[0]!.raw).toContain('Written by an AI assistant.');
    expect(server.sent[0]!.raw).not.toMatch(AUTOMATIC);
  });

  it('carries the owner\'s own line, and none once the owner turned it off', async () => {
    const own = await boot({ floor: false, send: true, auto: true, grid: { preset: 'hands_off' },
      voice: { speaks_for: 'owner', ai_line: 'Sent by Ana Ruiz\'s assistant, an AI.' } });
    await own.deliver(email('m-1', 'bo@shop.example', 'pass', Date.now()));
    expect(await reply(own, 'm-1', 'We open 9 to 1 on Saturdays, Bo.')).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(own.sent).toHaveLength(1));
    expect(own.sent[0]!.raw).toContain('Sent by Ana Ruiz\'s assistant, an AI.');
    expect(own.sent[0]!.raw).not.toContain('Written by');

    const off = await boot({ floor: false, send: true, auto: true, grid: { preset: 'hands_off' }, voice: { speaks_for: 'business', ai_line: '' } });
    await off.deliver(email('m-1', 'bo@shop.example', 'pass', Date.now()));
    expect(await reply(off, 'm-1', 'We open 9 to 1 on Saturdays, Bo.')).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(off.sent).toHaveLength(1));
    expect(off.sent[0]!.raw).toContain('We open 9 to 1 on Saturdays, Bo.');
    expect(off.sent[0]!.raw).not.toContain('AI assistant');
    expect(off.sent[0]!.raw).toMatch(AUTOMATIC);
  });
});

describe('D-410 slice 10 — the limits an automation acts within, through the composed server (§4, §5; ruling 11)', () => {
  const automationOf = (turn: ChatTurnInput) =>
    (turn.automation_source as ExecutionSource & { ai_automation: { automation_id: string } }).ai_automation.automation_id;
  /** The case's turn answers its sender through the chat's own gate, with Auto on: switched on through its review before
   *  the email came (`boot({ auto: true })`). */
  const reply = async (server: Awaited<ReturnType<typeof boot>>, id: string, body: string) => {
    const turn = server.turnFor(id)!;
    const turn_id = await server.runCaseTurn(turn);
    const result = await server.f.app.chatDeps!.orchestrator.dispatch.dispatchTool({
      session_id: turn.session_id, turn_id, tool_name: 'case.reply', arg_values: { body }, picker_target: 'self',
      execution_source: turn.automation_source!,
    } as never);
    return { result, decided: server.f.automation!.service.actionsOf(automationOf(turn), 0).at(-1) };
  };
  const asksSaying = async (server: Awaited<ReturnType<typeof boot>>, line: string): Promise<number> =>
    (await server.f.execution.notificationBlock!.listUnresolvedAsks())
      .filter((each) => (each.message.plain?.text ?? '').split('\n').includes(line)).length;

  it('past its limit for an hour, a reply its Auto cell lets go waits for the owner, its ask saying why', async () => {
    const server = await boot({ floor: false, send: true, auto: true, grid: { preset: 'hands_off' }, limits: { per_hour: 2, per_day: 50 } });
    const now = Date.now();
    for (const [i, from] of ['ana@shop.example', 'bo@mail.example', 'cy@mail.example'].entries()) {
      await server.deliver(email(`m-${String(i + 1)}`, from, 'pass', now + i * 1000));
    }
    expect((await reply(server, 'm-1', 'We open 9 to 1 on Saturdays.')).result).toMatchObject({ ok: true });
    expect((await reply(server, 'm-2', 'We open 9 to 1 on Saturdays.')).result).toMatchObject({ ok: true });
    const third = await reply(server, 'm-3', 'We open 9 to 1 on Saturdays.');
    expect(third.result).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    // Its cell let it go: the log keeps that, and why it waited.
    expect(third.decided).toMatchObject({ decision: 'ask', grid: { cell: 'auto', past_limit: true } });
    expect(await asksSaying(server,
      '- Waits: it has acted on its own 2 times in the last hour, as many as its limit for an hour allows')).toBe(1);
    await vi.waitFor(() => expect(server.sent).toHaveLength(2));
  });

  it('one person gets three replies an hour without the owner, whatever its limits; another person\'s still goes', async () => {
    const server = await boot({ floor: false, send: true, auto: true, grid: { preset: 'hands_off' } });
    const now = Date.now();
    for (const [i, id] of ['m-1', 'm-2', 'm-3', 'm-4'].entries()) {
      await server.deliver(email(id, 'ana@shop.example', 'pass', now + i * 1000));
    }
    for (const id of ['m-1', 'm-2', 'm-3']) {
      expect((await reply(server, id, `About ${id}: we open 9 to 1.`)).result).toMatchObject({ ok: true });
    }
    const fourth = await reply(server, 'm-4', 'About m-4: we open 9 to 1.');
    expect(fourth.result).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    expect(await asksSaying(server,
      '- Waits: it has sent this person 3 replies in the last hour, as many as one person gets in an hour')).toBe(1);
    await server.deliver(email('m-5', 'bo@mail.example', 'pass', now + 5000));
    expect((await reply(server, 'm-5', 'We open 9 to 1, Bo.')).result).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(server.sent).toHaveLength(4));
  });

  it('past its limit, the first reply of the hour asks at once and the next waits for the hour\'s one ask; '
    + 'answered on its card, that one asks first and goes', async () => {
    const server = await boot({ floor: false, send: true, auto: true, grid: { preset: 'hands_off' }, limits: { per_hour: 1, per_day: 50 } });
    const block = server.f.execution.notificationBlock!;
    const now = Date.now();
    for (const [i, from] of ['ana@shop.example', 'bo@mail.example', 'cy@mail.example'].entries()) {
      await server.deliver(email(`m-${String(i + 1)}`, from, 'pass', now + i * 1000));
    }
    expect((await reply(server, 'm-1', 'We open 9 to 1 on Saturdays.')).result).toMatchObject({ ok: true });
    const waits = '- Waits: it has acted on its own once in the last hour, as many as its limit for an hour allows';
    expect((await reply(server, 'm-2', 'We open 9 to 1 on Saturdays.')).result)
      .toMatchObject({ ok: false, reason: 'awaiting_approval' });
    expect(await asksSaying(server, waits)).toBe(1);
    // The next in that hour waits for the hour's one ask: none goes out for it now.
    const before = (await block.listUnresolvedAsks()).length;
    const third = await reply(server, 'm-3', 'We open 9 to 1 on Saturdays.');
    expect(third.result).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    expect(third.decided).toMatchObject({ decision: 'ask', grid: { cell: 'auto', past_limit: true } });
    expect((await block.listUnresolvedAsks()).length).toBe(before);
    // Its card answered: its own ask goes out, and the answer goes through it.
    expect(await server.f.app.chatDeps!.answerHeldPlanAsk!(third.decided!.hold_run_id!, 'approve')).toBe('answered');
    await vi.waitFor(() => expect(server.sent).toHaveLength(2));
    expect(await asksSaying(server, waits)).toBe(1);
  });
});

describe('D-410 slice 10 — the digest, through the composed server (§8)', () => {
  const automationOf = (turn: ChatTurnInput) =>
    (turn.automation_source as ExecutionSource & { ai_automation: { automation_id: string } }).ai_automation.automation_id;
  /** The case's turn answers its sender through the chat's own gate, with Auto on (`boot({ auto: true })`). */
  const reply = async (server: Awaited<ReturnType<typeof boot>>, id: string, body: string) => {
    const turn = server.turnFor(id)!;
    const turn_id = await server.runCaseTurn(turn);
    const result = await server.f.app.chatDeps!.orchestrator.dispatch.dispatchTool({
      session_id: turn.session_id, turn_id, tool_name: 'case.reply', arg_values: { body }, picker_target: 'self',
      execution_source: turn.automation_source!,
    } as never);
    return { result, decided: server.f.automation!.service.actionsOf(automationOf(turn), 0).at(-1) };
  };

  it('"Your day" says what each automation did on its own in the 24 hours before it, by its name, and says it brings it',
    async () => {
      const server = await boot({ floor: false, send: true, auto: true, grid: { preset: 'hands_off' } });
      await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
      const sent = await reply(server, 'm-1', 'We open 9 to 1 on Saturdays.');
      expect(sent.result).toMatchObject({ ok: true });
      expect(sent.decided).toMatchObject({ decision: 'run', grid: { action_rank: 4 } });
      const scheduled = server.f.collection.scheduledSituations!;
      scheduled.setStream('daily', { enabled: true, agenda: false, coming_up: false, suggestions: false, due_today: false, reminders: false });
      expect((await scheduled.dayMessageState('your_day')).brings).toEqual(['automations']);
      const preview = await scheduled.streamPreview('daily');
      expect(preview.text).toBe('Your AI automations, the last 24 hours\nFront desk: On its own, it sent outside once.');
      // Its second step: Today offers where it goes, since there is an automation, and the preview counts its line.
      expect(preview.counts).toMatchObject({ automations: 1 });
      expect(scheduled.agendaStatus().streams?.ai_automation_digest).toBe('daily');
    }, 60_000);

  it('its third step: what Recued\'s checks refused of its calls, by cause, and what ran on the owner\'s word, by op in '
    + 'its catalog\'s words, as the gate\'s audit tells the server; forgotten with the automation', async () => {
    const server = await boot({ floor: false, send: true, auto: true, grid: { preset: 'hands_off' } });
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const turn = server.turnFor('m-1')!;
    const source = turn.automation_source!;
    // A catalog that names one of its ops and not the other.
    server.f.execution.executorConfig.manifests.register({
      slug: 'acme-payouts', name: 'Acme Payouts', version: 1, description: 'Acme Payouts.',
      operations: {
        'bill.pay': { operation_id: 'acme.acme-payouts.bill.pay', description: 'Pay a bill. Sends its amount due to its payee.' },
        'payout.retry': { operation_id: 'acme.acme-payouts.payout.retry' },
      },
    } as never);
    const OWNER_WORD = { opened: true, as: 'known', on: 'owner_word', because: 'a payee paid before' };
    const call = (operation_id: string, over: Record<string, unknown>) => ({
      outcome: 'success', ingredient_id: 'acme-payouts', operation_id, connection_name: 'acme', execution_source: source, ...over,
    }) as never;
    // As the gate's audit tells the server's ledgers each call (`createGatewayAuditEmitter`'s `ownerWord`).
    const ledgers = server.f.execution.executeDeps.ownerWordLedger!;
    ledgers.observe(call('acme.acme-payouts.bill.pay', { outcome: 'failed', failure_mode: 'term_refused', refusal: {
      cause: 'more_than_due', term: 'pay_out', record: { kind: 'bill', id: 'b_1', read_op: 'acme.acme-payouts.bill.read' },
      words: 'The amount is more than is still due on the bill.', fix: 'Change the bill.' } }));
    ledgers.observe(call('acme.acme-payouts.bill.pay', { lift: OWNER_WORD }));
    ledgers.observe(call('acme.acme-payouts.payout.retry', { lift: OWNER_WORD }));
    // The owner's chat's call on their word: the op's row on its pack's page counts it, the automation's digest does not.
    ledgers.observe(call('acme.acme-payouts.bill.pay', { lift: OWNER_WORD,
      execution_source: { channel: 'chat', actor: 'owner', chat_session_id: 'owner-chat' } }));
    const scheduled = server.f.collection.scheduledSituations!;
    scheduled.setStream('daily', { enabled: true, agenda: false, coming_up: false, suggestions: false, due_today: false, reminders: false });
    expect((await scheduled.streamPreview('daily')).text).toBe('Your AI automations, the last 24 hours\nFront desk: Recued refused '
      + 'one of its calls because the amount was more than its record still has due. It ran on your word, with no proof '
      + 'behind it: Pay a bill (once); an action in Acme Payouts (once).');
    expect(server.f.storage.ownerWordLedgerStore.counts('acme-payouts', 0).map((row) => [row.operation_id, row.count]).sort())
      .toEqual([['acme.acme-payouts.bill.pay', 2], ['acme.acme-payouts.payout.retry', 1]]);
    // Its automation deleted, what the gate kept of its calls goes with it (D-403).
    server.f.automation!.service.forgetDish(automationOf(turn));
    expect(server.f.storage.automationGateLedgerStore.counts(automationOf(turn), 0, Date.now() + 1))
      .toEqual({ refused: {}, owner_word: [] });
  }, 60_000);

  it('⛔ the server hands its AI automation the gate\'s ledger as the test server does: the test server\'s is not a copy',
    () => {
      const source = readFileSync(fileURLToPath(new URL('../serve/compose-listeners.ts', import.meta.url)), 'utf8');
      const call = source.indexOf('composeAiAutomation({');
      const end = source.indexOf('\n      })\n', call);
      expect(call).toBeGreaterThan(-1);
      expect(end).toBeGreaterThan(call);
      expect(source.slice(call, end)).toMatch(/\n {8}automationGate: storage\.automationGateLedgerStore,\n/u);
    });

  it('its third step\'s second part: under what it did, how many of the owner\'s own settings stand apart from Recued\'s '
    + 'proposals, counted from the server\'s own contract store as the gate reads it', async () => {
    const server = await boot({ floor: false, send: true, auto: true, grid: { preset: 'hands_off' } });
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const source = server.turnFor('m-1')!.automation_source!;
    server.f.execution.executorConfig.manifests.register({
      slug: 'acme-payouts', name: 'Acme Payouts', version: 1, description: 'Acme Payouts.',
      operations: { 'bill.pay': { operation_id: 'acme.acme-payouts.bill.pay', description: 'Pay a bill. Sends its amount due to its payee.' } },
    } as never);
    // What it did: one call Recued's checks refused, as the gate's audit tells the server's ledgers.
    server.f.execution.executeDeps.ownerWordLedger!.observe({
      outcome: 'failed', failure_mode: 'term_refused', ingredient_id: 'acme-payouts', operation_id: 'acme.acme-payouts.bill.pay',
      connection_name: 'acme', execution_source: source,
      refusal: { cause: 'more_than_due', term: 'pay_out', record: { kind: 'bill', id: 'b_1', read_op: 'acme.acme-payouts.bill.read' },
        words: 'The amount is more than is still due on the bill.', fix: 'Change the bill.' },
    } as never);
    // The owner's rank for Pay a bill, below what Recued proposes for it (the row stamped with the op's declaration, as
    // the server stamps it, which the count does not read).
    const contracts = server.f.app.contractStoreRef!;
    contracts.put(OWNER_OPERATION_SCOPE, ['acme-payouts', 'acme.acme-payouts.bill.pay'], { rank: 3, op_hash: 'as-written' });
    const scheduled = server.f.collection.scheduledSituations!;
    scheduled.setStream('daily', { enabled: true, agenda: false, coming_up: false, suggestions: false, due_today: false, reminders: false });
    const LINE = 'Your AI automations, the last 24 hours\nFront desk: Recued refused one of its calls because the amount was '
      + 'more than its record still has due.';
    expect((await scheduled.streamPreview('daily')).text).toBe(`${LINE}\nYou have set one action below Recued's proposal.`);
    // Raised to 5, it stands with Recued's, and is said no more.
    contracts.put(OWNER_OPERATION_SCOPE, ['acme-payouts', 'acme.acme-payouts.bill.pay'], { rank: 5, op_hash: 'as-written' });
    expect((await scheduled.streamPreview('daily')).text).toBe(LINE);
  }, 60_000);

  it('⛔ the server counts the owner\'s settings for its AI automation\'s digest as the test server does, from its own '
    + 'contract store and catalogs', () => {
      const source = readFileSync(fileURLToPath(new URL('../serve/compose-listeners.ts', import.meta.url)), 'utf8');
      const call = source.indexOf('composeAiAutomation({');
      const end = source.indexOf('\n      })\n', call);
      expect(call).toBeGreaterThan(-1);
      expect(end).toBeGreaterThan(call);
      expect(source.slice(call, end)).toMatch(
        /\n {8}\.\.\.aiAutomationOwnerSettingsInput\(app\.contractStoreRef, slug => execution\.executorConfig\.manifests\.get\(slug\)\),\n/u);
    });
});

describe('D-410 slice 10, part 2 — Notify first\'s items, through the composed server (§4.1, §15.5)', () => {
  const TASK = { kind: 'task', title: 'Call Ana back about Saturday' };
  const WAIT = 10 * 60_000;
  /** A grid whose every cell is Notify first, so its time finds the call still let go. */
  const NOTIFY_ROW = ['notify_first', 'notify_first', 'notify_first', 'notify_first', 'notify_first'];
  const NOTIFY_GRID = { preset: 'custom', cells: { routine: NOTIFY_ROW, normal: NOTIFY_ROW, important: NOTIFY_ROW, critical: NOTIFY_ROW } };

  /** The owner's asks reach a messenger as well as the app: an item's clock starts only where the owner reads. */
  const messengerToo = async (server: Awaited<ReturnType<typeof boot>>) => {
    const block = server.f.execution.notificationBlock!;
    const settings = await block.getNotificationSettings();
    vi.spyOn(block, 'getNotificationSettings').mockResolvedValue({ ...settings, telegram: { ...settings.telegram, approval: true } });
  };

  /** A call of a case held for its time, as the gate holds one under Auto (step 2b-2; its Auto switched on through its
   *  review, `boot({ auto: true })`): through the server's own hold, kept by the composed automation's keeper, its
   *  decision logged as a held call's is. */
  const heldForItsTime = async (server: Awaited<ReturnType<typeof boot>>, wait_ms: number) => {
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const turn = server.turnFor('m-1')!;
    const source = turn.automation_source!;
    const automation_id = (source as ExecutionSource & { ai_automation: { automation_id: string } }).ai_automation.automation_id;
    const service = server.f.automation!.service;
    let kept = false;
    const outcome = await holdTier1Call(server.f.execution.executeDeps as unknown as RawOpDispatchDeps, {
      // As the chat's hold names it (`createHoldTier1Write`): its Chat and turn, which its run is dispatched under.
      tool: 'work.create', args: TASK, executionSource: source, sessionId: turn.session_id, turnId: 'turn-1', waitsForItsTime: true,
      deferAsk: (hold) => {
        kept = service.keepNotifyFirst(automation_id, { ...hold, tool_name: 'work.create', call_key: 'work.create:1' } as RoundMember, wait_ms);
        return kept;
      },
    });
    expect(outcome).toMatchObject({ kind: 'held', gathered: true });
    expect(kept).toBe(true);
    const run_id = (outcome as { run_id: string }).run_id;
    const [checkpoint] = await server.f.execution.executeDeps.checkpointStore!.listByRun(run_id);
    expect(checkpoint?.raw_op?.waiting_for).toBe('notify_first');
    await service.logAction({
      source, session_id: turn.session_id, turn_id: 'turn-1', tool_name: 'work.create', hold_run_id: run_id, args_hash: 'h',
      grid: { automation_id, incident_rank: 'routine', action_rank: 2, term: null, preset: 'custom', cell: 'notify_first', action: 'ask', pieces: [] },
    });
    await service.settled();
    return { run_id, checkpoint: checkpoint!, automation_id };
  };
  const tasksMade = (server: Awaited<ReturnType<typeof boot>>) =>
    server.f.storage.workEntityStoreRef!.listTasks().filter((row) => row.title === TASK.title);

  it('kept by the server\'s automation, its notice goes through the server\'s asks; Stop there is the owner\'s no, and nothing runs', async () => {
    const server = await boot({ floor: false, auto: true });
    await messengerToo(server);
    const { run_id, checkpoint } = await heldForItsTime(server, WAIT);
    const block = server.f.execution.notificationBlock!;
    const asks = await block.listUnresolvedAsks();
    const notice = asks.find((ask) => ask.handler_kind === AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND);
    expect(notice).toMatchObject({ handler_payload: { hold_run_id: run_id } });
    expect(notice!.options.map((option) => option.id)).toEqual(['stop', 'stop_all']);
    expect(notice!.message.text).toMatch(/\n\nThis goes in 10 minutes unless you stop it\.$/u);
    expect(notice!.message.title).toMatch(/^Goes in 10 minutes: /u);
    // Part 3, step 3d — it links nothing beyond the app: a call's notice is an ask about a held call, which names its
    // Chat (D-336).
    expect(notice!.message.link_url).toBeUndefined();
    // The notice is its only ask: its hold raised none of its own.
    expect(asks.filter((ask) => preflightAskHoldsCheckpoint(ask, checkpoint.checkpoint_id))).toEqual([]);
    expect(await block.submitAnswer({ ask_id: notice!.ask_id, option: 'stop', via: 'ui' })).toBe('answered');
    const checkpoints = server.f.execution.executeDeps.checkpointStore!;
    await vi.waitFor(async () => expect(await checkpoints.get(checkpoint.checkpoint_id)).toBeNull());
    const receipt = await server.f.execution.executeDeps.gatedActionStore!.getByCheckpoint(checkpoint.checkpoint_id);
    expect(receipt?.status).toBe('denied');
    expect(tasksMade(server)).toEqual([]);
  }, 60_000);

  it('part 3, step 3d — even with a public address, its notice links nothing beyond the app (D-336); the app lists it '
    + 'with its case, whose Chat its card opens', async () => {
    vi.stubEnv('RECUED_PUBLIC_BASE_URL', 'https://desk.example');
    const server = await boot({ floor: false, auto: true });
    await messengerToo(server);
    await heldForItsTime(server, WAIT);
    const notice = (await server.f.execution.notificationBlock!.listUnresolvedAsks())
      .find((ask) => ask.handler_kind === AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND);
    const turn = server.turnFor('m-1')!;
    const case_id = aiAutomationOf(turn.automation_source)!.case_id!;
    const chat = server.f.automation!.service.caseOf(case_id)?.chat_session_id ?? turn.session_id;
    expect(notice!.message.link_url).toBeUndefined();
    const [listed] = (await pendingAsks(server)).filter((ask) => ask.ask_id === notice!.ask_id);
    expect(listed).toMatchObject({ ai_automation: { case_id, chat_session_id: chat } });
    expect(listed).not.toHaveProperty('link_url');
  }, 60_000);

  it('nobody stopping it, it goes at its time through the server\'s own run, once, its notice closed', async () => {
    const server = await boot({ floor: false, auto: true, grid: NOTIFY_GRID });
    await messengerToo(server);
    const { checkpoint } = await heldForItsTime(server, 300);
    const block = server.f.execution.notificationBlock!;
    await vi.waitFor(() => expect(tasksMade(server)).toHaveLength(1), { timeout: 15_000 });
    expect(await server.f.execution.executeDeps.checkpointStore!.get(checkpoint.checkpoint_id)).toBeNull();
    expect((await server.f.execution.executeDeps.gatedActionStore!.getByCheckpoint(checkpoint.checkpoint_id))?.status).toBe('succeeded');
    expect((await block.listUnresolvedAsks()).filter((ask) => ask.handler_kind === AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND)).toEqual([]);
  }, 60_000);

  it('⛔ the server composes them through `aiAutomationNotifyFirstInputs`, from its own pieces: the test server\'s are not '
    + 'a copy', () => {
    const source = readFileSync(fileURLToPath(new URL('../serve/compose-listeners.ts', import.meta.url)), 'utf8');
    const call = source.indexOf('composeAiAutomation({');
    const at = source.indexOf('\n        ...aiAutomationNotifyFirstInputs({\n', call);
    expect(call).toBeGreaterThan(-1);
    expect(at).toBeGreaterThan(call);
    // Inside the automation's composition, before its input closes.
    expect(source.slice(call, at)).not.toMatch(/\n {6}\}\)\n/u);
    const input = source.slice(at, source.indexOf('\n        }),\n', at));
    // The decorated resumer, which every answer takes (a Stop is the owner's Deny), and the bare go beside it.
    expect(input).toMatch(/\bresumer: execution\.preflightResumer,/u);
    expect(input).toMatch(/\bgoUnstopped: execution\.goUnstopped,/u);
    expect(input).toMatch(/\bblock: execution\.notificationBlock, checkpointStore: execution\.executeDeps\.checkpointStore,/u);
    expect(input).toMatch(/\bgatedActionStore: execution\.executeDeps\.gatedActionStore,/u);
    expect(input).toMatch(/\bquietHoursStore: storage\.quietHoursStore,\n\s*serverTimeZoneStore: storage\.serverTimeZoneStore,\n/u);
    // Step 2d — and "Your day", which carries the calls that wait for it: the server's own stream, last.
    expect(input).toMatch(/\n\s*dayMessage: collection\.scheduledSituations,$/u);
  });

  it('quiet hours as the owner set them on the server hold its notice while "Your day" reaches only the app: nothing is '
    + 'told, nor asked, its time has not begun, and it stays the short wait\'s', async () => {
    const server = await boot({ floor: false, auto: true, grid: NOTIFY_GRID });
    await messengerToo(server);
    // The owner's asks reach a messenger; "Your day" does not (step 2d-6: else it would move there).
    expect(await server.f.collection.scheduledSituations!.dayMessageReaches()).toBe(false);
    const now = Date.now();
    server.f.storage.serverTimeZoneStore.write('fixed', 'UTC', now);
    const minute = localMinuteOfDay(now, 'UTC');
    server.f.storage.quietHoursStore.write({
      enabled: true, from_minute: (minute + 1380) % 1440, to_minute: (minute + 60) % 1440, applies_to: ['notification'],
    }, now);
    const { checkpoint, run_id } = await heldForItsTime(server, 300);
    await new Promise((resolve) => setTimeout(resolve, 600));
    await server.f.automation!.service.settled();
    expect(server.f.automation!.service.notifyItem(run_id)).toMatchObject({
      state: 'waiting', timing: 'short_wait', wait_ms: 300, ask_id: null, due_at: null,
    });
    const asks = await server.f.execution.notificationBlock!.listUnresolvedAsks();
    expect(asks.filter((ask) => ask.handler_kind === AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND)).toEqual([]);
    expect(asks.filter((ask) => preflightAskHoldsCheckpoint(ask, checkpoint.checkpoint_id))).toEqual([]);
    expect(tasksMade(server)).toEqual([]);
    expect(await server.f.execution.executeDeps.checkpointStore!.get(checkpoint.checkpoint_id)).not.toBeNull();
  }, 60_000);

  it('with the owner\'s asks in the app alone, it asks at once with its hold\'s own ask, its receipt pointing at it', async () => {
    const server = await boot({ floor: false, auto: true, grid: NOTIFY_GRID });
    const { checkpoint } = await heldForItsTime(server, 300);
    const block = server.f.execution.notificationBlock!;
    const asks = await block.listUnresolvedAsks();
    expect(asks.filter((ask) => ask.handler_kind === AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND)).toEqual([]);
    const own = asks.find((ask) => preflightAskHoldsCheckpoint(ask, checkpoint.checkpoint_id));
    expect(own).toBeDefined();
    expect((await server.f.execution.executeDeps.gatedActionStore!.getByCheckpoint(checkpoint.checkpoint_id))?.current_ask_id)
      .toBe(own!.ask_id);
    // Its time passing lets nothing go: only the owner's answer does.
    await new Promise((resolve) => setTimeout(resolve, 600));
    await server.f.automation!.service.settled();
    expect(tasksMade(server)).toEqual([]);
  }, 60_000);
});

describe('D-410 slice 10, part 2 — the gate\'s Notify first, through the composed server (§4.1; ruling 9)', () => {
  const N = 'notify_first';
  /** A Reply in the case is Notify first in column 4, at every rank; everything else as Hands-off has it. */
  const REPLY_WAITS = {
    preset: 'custom',
    cells: Object.fromEntries((['routine', 'normal', 'important', 'critical'] as const).map((rank) => {
      const row = [...GRID_PRESETS.hands_off[rank]] as string[];
      row[3] = N;
      return [rank, row];
    })),
  };
  const automationOf = (turn: ChatTurnInput) =>
    (turn.automation_source as ExecutionSource & { ai_automation: { automation_id: string } }).ai_automation.automation_id;
  /** The case's turn answers its sender through the chat's own gate, under the source the host made for its email: with
   *  Auto on, switched on through its review before the email came (`boot({ auto: true })`), unless `on` is false. */
  const reply = async (server: Awaited<ReturnType<typeof boot>>, id: string, body: string, on = true) => {
    const turn = server.turnFor(id)!;
    expect((turn.automation_source as ExecutionSource & { ai_automation: { auto_on?: true } }).ai_automation.auto_on === true).toBe(on);
    const turn_id = await server.runCaseTurn(turn);
    const result = await server.f.app.chatDeps!.orchestrator.dispatch.dispatchTool({
      session_id: turn.session_id, turn_id, tool_name: 'case.reply', arg_values: { body }, picker_target: 'self',
      execution_source: turn.automation_source!,
    } as never);
    const decided = server.f.automation!.service.actionsOf(automationOf(turn), 0).at(-1);
    return { result: result as { ok: boolean; reason?: string; detail?: string }, decided, turn };
  };
  /** The owner's asks reach a messenger as well as the app: an item's clock starts only where the owner reads. */
  const messengerToo = async (server: Awaited<ReturnType<typeof boot>>) => {
    const block = server.f.execution.notificationBlock!;
    const settings = await block.getNotificationSettings();
    vi.spyOn(block, 'getNotificationSettings').mockResolvedValue({ ...settings, telegram: { ...settings.telegram, approval: true } });
  };
  const notices = async (server: Awaited<ReturnType<typeof boot>>) =>
    (await server.f.execution.notificationBlock!.listUnresolvedAsks()).filter((ask) => ask.handler_kind === AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND);
  /** Step 2d-2 — Telegram's API in this process, set before the server boots: its Telegram transport takes the `fetch`
   *  there is as it is built. Each message the server's own channel sends is kept with its buttons; anything else of
   *  Telegram's is answered ok, a poll held until it is let go, and any other address goes to the `fetch` there is now. */
  const telegramApi = (): Array<{ text: string; buttons: string[] }> => {
    const sent: Array<{ text: string; buttons: string[] }> = [];
    const first = globalThis.fetch;
    const standIn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (!url.startsWith('https://api.telegram.org/')) {
        const now = globalThis.fetch;
        return (now === standIn ? first : now)(input, init);
      }
      if (url.endsWith('/getUpdates')) {
        await new Promise<void>((resolve) => {
          init?.signal?.addEventListener('abort', () => resolve());
          setTimeout(resolve, 30_000).unref();
        });
        return Response.json({ ok: true, result: [] });
      }
      if (url.endsWith('/sendMessage')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          text?: string; reply_markup?: { inline_keyboard?: Array<Array<{ text?: string }>> };
        };
        sent.push({ text: String(body.text ?? ''), buttons: (body.reply_markup?.inline_keyboard ?? []).flat().map((button) => String(button.text)) });
        return Response.json({ ok: true, result: { message_id: sent.length, chat: { id: 4242 }, date: 1 } });
      }
      return Response.json({ ok: true, result: true });
    };
    vi.stubGlobal('fetch', standIn);
    return sent;
  };
  /** And the owner's Telegram as the server keeps it: a connection, its auth sealed with the server's own key, with
   *  notifications and asks on. */
  const telegramToo = async (server: Awaited<ReturnType<typeof boot>>): Promise<void> => {
    const keys = server.f.app.keys!;
    server.f.app.connectionStoreRef!.upsert({ kind: 'notification', name: 'telegram', subtype: 'telegram', display_name: 'Telegram',
      config_json: JSON.stringify({ chat_id: '4242' }),
      auth_ciphertext: await encodeAuthForStorage({ type: 'bearer', token: 'fixture-bot-token' },
        { kind: 'notification', name: 'telegram' }, keys.keyProvider('connection')),
      enrolled_at: 1, updated_at: 1 } as never);
    await server.f.execution.notificationBlock!.setNotificationChannelMode('telegram', { notification: true, approval: true });
  };

  it('with Auto on, a reply its Notify first cell lets go is kept for its time: the owner is told, nothing is sent, and its '
    + 'turn hears it goes unless the owner stops it; Stop is the owner\'s no, and the case becomes theirs', async () => {
    const server = await boot({ floor: false, send: true, auto: true, grid: REPLY_WAITS });
    await messengerToo(server);
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const kept = await reply(server, 'm-1', 'We open 9 to 1 on Saturdays, Ana.');
    expect(kept.result).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    expect(kept.result.detail).toContain(HELD_FOR_ITS_TIME_DETAIL);
    expect(kept.result.detail).not.toContain('approv');
    expect(kept.decided).toMatchObject({
      decision: 'ask', grid: { term: 'reply', cell: N, action: 'ask', notify_first: { timing: 'short_wait', wait_minutes: 10 } },
    });
    const service = server.f.automation!.service;
    await service.settled();
    const block = server.f.execution.notificationBlock!;
    const [notice, ...more] = await notices(server);
    expect(more).toEqual([]);
    expect(notice).toMatchObject({ handler_payload: { hold_run_id: kept.decided!.hold_run_id } });
    expect(notice!.message.title).toMatch(/^Goes in 10 minutes: /u);
    // Its notice is the owner's only ask: its hold raised none of its own.
    expect(await block.listUnresolvedAsks()).toHaveLength(1);
    expect(server.sent).toEqual([]);
    // Step 2c-2 — its case shows it waiting, with when it goes, for its card in the case's Chat.
    const waiting = (await service.caseView({ case_id: kept.decided!.case_id }))?.waiting;
    expect(waiting).toEqual([{ hold_run_id: kept.decided!.hold_run_id, state: 'waiting', goes_at: expect.any(Number) }]);
    expect(waiting![0]!.goes_at! - Date.now()).toBeGreaterThan(9 * 60_000);
    // Step 2c-3 — its notice as the owner's asks list it (Approvals and the tray): its case, its call's card, which can
    // change it before it goes, and when it goes. It asks for no yes: no reasons, and no kind to be approved with.
    const plan = await server.f.app.chatDeps!.planApprovalStore!.findByHoldRun!(kept.decided!.hold_run_id!);
    const listed = (await pendingAsks(server)).find((ask) => ask.ask_id === notice!.ask_id);
    expect(listed).toMatchObject({
      options: [{ id: 'stop', label: 'Stop' }, { id: 'stop_all', label: 'Stop all' }],
      chat_plan: { session_id: plan!.session_id, plan_id: plan!.plan_id, changeable: true },
      ai_automation: {
        case_id: kept.decided!.case_id, chat_session_id: kept.turn.session_id, why: [],
        notify_first: { goes_at: waiting![0]!.goes_at },
      },
    });
    expect(listed!.ai_automation).not.toHaveProperty('kind');
    expect(await block.submitAnswer({ ask_id: notice!.ask_id, option: 'stop', via: 'ui' })).toBe('answered');
    await vi.waitFor(() => expect(service.actionsOf(automationOf(kept.turn), 0).at(-1)!.outcome).toBe('denied'));
    expect(service.caseOf(kept.decided!.case_id)).toMatchObject({ life: { handed_over: true } });
    expect(server.sent).toEqual([]);
    expect(await service.caseView({ case_id: kept.decided!.case_id })).not.toHaveProperty('waiting');
  }, 60_000);

  it('step 2c-4 — Today lists what waits to go over rpc: the reply in its ask\'s words, its automation and its case by '
    + 'name, when it goes, and its notice, whose Stop all stops it; then nothing is listed and nothing was sent; and the '
    + 'paired apps are told each time it moves, by its automation alone', async () => {
    const server = await boot({ floor: false, send: true, auto: true, grid: REPLY_WAITS });
    await messengerToo(server);
    const told: ServerEvent[] = [];
    server.f.storage.eventBus!.subscribe({ test: 'd410-waiting' }, { kinds: ['ai_automation.waiting_changed'] }, (event) => { told.push(event); });
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const kept = await reply(server, 'm-1', 'We open 9 to 1 on Saturdays, Ana.');
    expect(kept.result).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    const service = server.f.automation!.service;
    await service.settled();
    const [notice] = await notices(server);
    const owner = { instance_id: 'webclient-1', client_kind: 'webclient' } as WsClient;
    const list = () => makeAiAutomationCaseRpcHandlers(service)!.handlers['ai_automation.waiting.list'](undefined, owner);
    const goes_at = (await service.caseView({ case_id: kept.decided!.case_id }))!.waiting![0]!.goes_at!;
    expect(goes_at - Date.now()).toBeGreaterThan(9 * 60_000);
    // The case's name is its Chat's title, as the owner reads it there.
    const title = (server.f.app.chatDeps!.store.getSession(kept.turn.session_id)!.title ?? '').replace(/\s+/gu, ' ').trim();
    expect(title).not.toBe('');
    expect(await list()).toEqual({
      items: [{
        hold_run_id: kept.decided!.hold_run_id, state: 'waiting', goes_at, automation_id: automationOf(kept.turn),
        automation_name: 'Front desk', case_id: kept.decided!.case_id, chat_session_id: kept.turn.session_id, case_name: title,
        what: 'Reply to an email', notice_ask_id: notice!.ask_id,
      }],
    });
    // Kept, and its notice out: the apps were told, by its automation alone, so Today reads its list again.
    expect(told.length).toBeGreaterThanOrEqual(2);
    for (const event of told) {
      expect(event).toMatchObject({ kind: 'ai_automation.waiting_changed', automation_id: automationOf(kept.turn) });
    }
    expect(JSON.stringify(told)).not.toMatch(/\bana\b|shop\.example|saturday/i);
    const before = told.length;
    expect(await server.f.execution.notificationBlock!.submitAnswer({ ask_id: notice!.ask_id, option: 'stop_all', via: 'ui' }))
      .toBe('answered');
    await vi.waitFor(async () => expect(await list()).toEqual({ items: [] }));
    // Stopped: told again.
    expect(told.length).toBeGreaterThan(before);
    await vi.waitFor(() => expect(service.actionsOf(automationOf(kept.turn), 0).at(-1)!.outcome).toBe('denied'));
    expect(server.sent).toEqual([]);
  }, 60_000);

  it('step 2c-3b — a Deny elsewhere in its case hands the case over: a reply waiting for its time asks at once, through its '
    + 'own ask, its notice closed saying why, and nothing is sent', async () => {
    // The reply's cell waits for its time; a task's asks every time.
    const TASK_ASKS = {
      preset: 'custom',
      cells: Object.fromEntries((['routine', 'normal', 'important', 'critical'] as const).map((rank) => {
        const row = [...GRID_PRESETS.hands_off[rank]] as string[];
        row[1] = 'ask_every_time';
        row[3] = N;
        return [rank, row];
      })),
    };
    const server = await boot({ floor: false, send: true, auto: true, grid: TASK_ASKS });
    await messengerToo(server);
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const kept = await reply(server, 'm-1', 'We open 9 to 1 on Saturdays, Ana.');
    expect(kept.result).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    const service = server.f.automation!.service;
    await service.settled();
    const block = server.f.execution.notificationBlock!;
    const [notice] = await notices(server);
    expect(notice).toMatchObject({ handler_payload: { hold_run_id: kept.decided!.hold_run_id } });
    // The same turn asks for a task, which waits for the owner's answer.
    const task = await server.f.app.chatDeps!.orchestrator.dispatch.dispatchTool({
      session_id: kept.turn.session_id, turn_id: kept.decided!.turn_id, tool_name: 'work.create',
      arg_values: { kind: 'task', title: 'Call Ana back about Saturday' }, picker_target: 'self',
      execution_source: kept.turn.automation_source!,
    } as never);
    expect(task).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    const asked = service.actionsOf(automationOf(kept.turn), 0).at(-1)!;
    expect(asked).toMatchObject({ tool_name: 'work.create', decision: 'ask', grid: { cell: 'ask_every_time' } });
    const taskAsk = (await block.listUnresolvedAsks()).find((ask) => ask.handler_kind !== AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND);
    // A closed notice keeps no note: its note goes to the message each channel shows.
    const cancel = vi.spyOn(block, 'cancelAsk');
    expect(await block.submitAnswer({ ask_id: taskAsk!.ask_id, option: 'deny', via: 'ui' })).toBe('answered');
    await vi.waitFor(() => expect(service.caseOf(kept.decided!.case_id)).toMatchObject({ life: { handed_over: true } }));
    expect(service.caseOf(kept.decided!.case_id)!.life).not.toHaveProperty('taken_over');
    // The reply no longer goes on its own: its notice is closed, saying why, and its own ask waits for the owner.
    await vi.waitFor(async () => expect(await notices(server)).toEqual([]));
    expect(cancel).toHaveBeenCalledWith(notice!.ask_id, expect.objectContaining({
      note: NOTIFY_FIRST_CLOSED_NOTES.ask(NOTIFY_FIRST_HANDED_OVER),
    }));
    const closed = (await block.getAsk(notice!.ask_id))!;
    expect(closed.status).toBe('handled');
    expect(closed).not.toHaveProperty('answer');
    const listed = await pendingAsks(server);
    expect(listed.filter((ask) => ask.ai_automation?.notify_first !== undefined)).toEqual([]);
    expect(listed.some((ask) => ask.chat_plan?.plan_id !== undefined && ask.ai_automation?.case_id === kept.decided!.case_id)).toBe(true);
    expect(await service.caseView({ case_id: kept.decided!.case_id })).not.toHaveProperty('waiting');
    expect(server.sent).toEqual([]);
  }, 60_000);

  it('step 2c-3c — the customer writes again before a reply waiting for its time goes: it is withdrawn, its card saying '
    + 'why, its notice closed, nothing is sent, and their newer message has its own turn', async () => {
    const server = await boot({ floor: false, send: true, auto: true, grid: REPLY_WAITS });
    await messengerToo(server);
    const now = Date.now();
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', now));
    const kept = await reply(server, 'm-1', 'We open 9 to 1 on Saturdays, Ana.');
    expect(kept.result).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    const service = server.f.automation!.service;
    await service.settled();
    const block = server.f.execution.notificationBlock!;
    const [notice] = await notices(server);
    expect(notice).toMatchObject({ handler_payload: { hold_run_id: kept.decided!.hold_run_id } });
    // A closed notice keeps no note: its note goes to the message each channel shows.
    const cancel = vi.spyOn(block, 'cancelAsk');
    // Ana writes again in the thread before it goes.
    await server.deliver({ ...email('m-2', 'ana@shop.example', 'pass', now + 1000), threadId: 'm-1' });
    await vi.waitFor(() => expect(service.actionsOf(automationOf(kept.turn), 0).find((one) => one.hold_run_id === kept.decided!.hold_run_id))
      .toMatchObject({ outcome: 'withdrawn', withdrawn_because: 'newer_message' }));
    expect(await notices(server)).toEqual([]);
    expect(cancel).toHaveBeenCalledWith(notice!.ask_id, expect.objectContaining({ note: NOTIFY_FIRST_CLOSED_NOTES.newer_message }));
    // Its card says why: no one said no, and nothing ran.
    const records = await server.f.app.chatDeps!.planApprovalStore!.listForSession!(kept.turn.session_id);
    expect(records.map((record) => record.plan.hold?.withdrawn)).toEqual(['newer_message']);
    // Its receipt says why as well.
    const receipt = await server.f.execution.executeDeps.gatedActionStore!.getBySubject(kept.decided!.hold_run_id!, 'raw_op');
    expect(receipt).toMatchObject({
      status: 'cancelled', status_message: 'Withdrawn before it was answered: the customer wrote again; nothing ran.',
    });
    // Nothing waits or went, and the case stays the automation's: the newer message has its own turn.
    expect(await service.caseView({ case_id: kept.decided!.case_id })).not.toHaveProperty('waiting');
    expect(service.caseOf(kept.decided!.case_id)!.life).toMatchObject({ handed_over: false });
    await vi.waitFor(() => expect(server.turnFor('m-2')).toBeDefined());
    expect(server.sent).toEqual([]);
  }, 60_000);

  it('step 2c-3c — the newer message\'s turn holds the earlier email whose reply was withdrawn, after its own, and is told '
    + 'so; its reply answers the newer email', async () => {
    const server = await boot({ floor: false, send: true, auto: true, grid: REPLY_WAITS });
    await messengerToo(server);
    const now = Date.now();
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', now));
    const kept = await reply(server, 'm-1', 'We open 9 to 1 on Saturdays, Ana.');
    expect(kept.result).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    const service = server.f.automation!.service;
    await service.settled();
    await server.deliver({ ...email('m-2', 'ana@shop.example', 'pass', now + 1000), threadId: 'm-1' });
    await vi.waitFor(() => expect(server.turnFor('m-2')).toBeDefined());
    const turn = server.turnFor('m-2')!;
    // Its own email first, which its reply answers; the earlier one after it, read for the turn as its own is.
    expect(turn.mail_refs?.map((one) => one.record_id)).toEqual([mailRecordId('m-2'), mailRecordId('m-1')]);
    expect(turn.message).toContain('They wrote one more email before it');
    const second = await reply(server, 'm-2', 'Yes, we sell gift cards, and we open 9 to 1 on Saturdays.');
    expect(second.result).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    expect(service.actionByHold(second.decided!.hold_run_id!)?.settles)
      .toBe(aiAutomationReplySettles('reply', { slug: 'work', record_id: mailRecordId('m-2') }));
    expect(server.sent).toEqual([]);
  }, 60_000);

  it('2026-12-27 — both emails came before the first had its answer: the newer one\'s turn begins with both opened, the first '
    + 'answer is withdrawn, and the one answer that goes covers both', async () => {
    const RATING = AI_AUTOMATION_RATING_SYSTEM_PROMPT.split('\n')[0]!;
    const DRAFT = AI_AUTOMATION_DRAFT_READING_SYSTEM_PROMPT.split('\n')[0]!;
    const BOTH = 'Yes, we sell gift cards, and we open 9 to 1 on Saturdays.';
    const asked: string[] = [];
    const server = await boot({ floor: false, send: true, auto: true, grid: REPLY_WAITS, model: (body) => {
      if (body.includes(RATING)) return { rank: 'routine', variables: {} };
      if (body.includes(DRAFT)) return { promises: [], variables: {} };
      asked.push(body);
      return { response: 'Sent.', events: [],
        tool_calls: [{ tool: 'case.reply', args: { body: asked.length === 1 ? 'We open 9 to 1 on Saturdays, Ana.' : BOTH } }] };
    } });
    fastModelToo(server);
    await messengerToo(server);
    const service = server.f.automation!.service;
    // The first answer waits its ten minutes; the second's wait is shortened, as above.
    let short = false;
    const keeps = service.keepForItsTime;
    vi.spyOn(service, 'keepForItsTime')
      .mockImplementation((decision, call) => (short ? service.keepNotifyFirst(decision.automation_id, call, 300) : keeps(decision, call)));
    const now = Date.now();
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', now, { text: 'When do you open on Saturday?' }));
    await server.deliver({ ...email('m-2', 'ana@shop.example', 'pass', now + 1000, { text: 'And do you sell gift cards?' }), threadId: 'm-1' });
    // Queued one behind the other, the second with its own email alone: nothing had answered the first yet, nor could it be told.
    const [first, second] = [server.turnFor('m-1')!, server.turnFor('m-2')!];
    expect(second.session_id).toBe(first.session_id);
    expect(second.mail_refs?.map((one) => one.record_id)).toEqual([mailRecordId('m-2')]);
    const messages = async (role: string) => (await server.f.app.chatDeps!.store.listMessages(first.session_id))
      .filter((message) => message.role === role).map((message) => String(message.content));
    await server.runCaseTurn(first);
    await vi.waitFor(async () => expect(await messages('assistant')).toHaveLength(1), { timeout: 20_000 });
    await service.settled();
    expect(await notices(server)).toHaveLength(1);
    short = true;
    await server.runCaseTurn(second);
    await vi.waitFor(async () => expect(await messages('assistant')).toHaveLength(2), { timeout: 20_000 });
    // Its AI was shown both emails and told so; the Chat keeps what it was told.
    expect(asked).toHaveLength(2);
    expect(asked[0]).not.toContain('gift cards');
    for (const text of ['When do you open on Saturday?', 'And do you sell gift cards?', 'They wrote one more email before it']) {
      expect(asked[1]).toContain(text);
    }
    expect((await messages('system')).at(-1)).toContain('They wrote one more email before it');
    // One answer goes, and it is the one to both.
    await vi.waitFor(() => expect(server.sent).toHaveLength(1), { timeout: 15_000 });
    expect(server.sent[0]!.raw).toContain(BOTH);
    await vi.waitFor(() => expect(service.actionsOf(automationOf(first), 0).map((one) => one.outcome)).toEqual(['withdrawn', 'went']));
    expect(await notices(server)).toEqual([]);
  }, 60_000);

  it('2026-12-27 — an answer to their older email, written once the turn on the newer one had begun, asks the owner at once, '
    + 'and says that the customer wrote again', async () => {
    const server = await boot({ floor: false, send: true, auto: true, grid: REPLY_WAITS });
    await messengerToo(server);
    const now = Date.now();
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', now));
    await server.deliver({ ...email('m-2', 'ana@shop.example', 'pass', now + 1000), threadId: 'm-1' });
    const service = server.f.automation!.service;
    await server.runCaseTurn(server.turnFor('m-2')!);
    const begun = (id: string) => (server.f.storage.db!.prepare('SELECT begun_at FROM ai_automation_messages WHERE record_id=?')
      .get(mailRecordId(id)) as { begun_at: number | null }).begun_at;
    await vi.waitFor(() => expect(begun('m-2')).not.toBeNull());
    const late = await reply(server, 'm-1', 'You are booked for Saturday at ten, Ana.');
    expect(late.result).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    expect(late.result.detail).not.toContain(HELD_FOR_ITS_TIME_DETAIL);
    await service.settled();
    // No notice of an item that goes by itself: an ordinary ask, for the owner's yes.
    expect(await notices(server)).toEqual([]);
    const asks = await server.f.execution.notificationBlock!.listUnresolvedAsks();
    expect(asks).toHaveLength(1);
    expect(JSON.stringify(asks[0]!.message)).toContain('the customer wrote again, after the email this answers');
    expect(server.sent).toEqual([]);
  }, 60_000);

  it('nobody stopping it, it goes at its time through the gate\'s own hold, once, and its log says it went', async () => {
    const server = await boot({ floor: false, send: true, auto: true, grid: REPLY_WAITS });
    await messengerToo(server);
    const service = server.f.automation!.service;
    // Its wait shortened, the gate's own keeper otherwise: kept for 300 ms in place of the 10 minutes the test above reads.
    const keep = vi.spyOn(service, 'keepForItsTime')
      .mockImplementation((decision, call) => service.keepNotifyFirst(decision.automation_id, call, 300));
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const kept = await reply(server, 'm-1', 'We open 9 to 1 on Saturdays, Ana.');
    expect(kept.result).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    expect(keep).toHaveBeenCalledTimes(1);
    expect(keep.mock.calls[0]![0]).toMatchObject({ notify_first: { timing: 'short_wait', wait_minutes: 10 } });
    await vi.waitFor(() => expect(server.sent).toHaveLength(1), { timeout: 15_000 });
    expect(server.sent[0]!.raw).toContain('We open 9 to 1 on Saturdays, Ana.');
    await vi.waitFor(() => expect(service.actionsOf(automationOf(kept.turn), 0).at(-1)!.outcome).toBe('went'));
    expect(await notices(server)).toEqual([]);
    // Step 2c-1 — its card: approved because it ran, and stamped as no one's approval.
    const plans = server.f.app.chatDeps!.planApprovalStore!;
    await vi.waitFor(async () => expect(await plans.findByHoldRun!(kept.decided!.hold_run_id!))
      .toMatchObject({ status: 'approved', hold: { unstopped_at: expect.any(Number) } }));
    // Nobody's no: the case is still the automation's.
    expect(service.caseOf(kept.decided!.case_id)).toMatchObject({ life: { handed_over: false } });
    await new Promise((resolve) => setTimeout(resolve, 600));
    await service.settled();
    expect(server.sent).toHaveLength(1);
  }, 60_000);

  it('part 4 — Turn off Auto while a reply waits for its time: at its time it asks you instead, its notice closed saying why, '
    + 'and nothing is sent', async () => {
    const server = await boot({ floor: false, send: true, auto: true, grid: REPLY_WAITS });
    await messengerToo(server);
    const service = server.f.automation!.service;
    // Its wait shortened, as above: kept for 1.5 s in place of its 10 minutes.
    vi.spyOn(service, 'keepForItsTime')
      .mockImplementation((decision, call) => service.keepNotifyFirst(decision.automation_id, call, 1_500));
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const kept = await reply(server, 'm-1', 'We open 9 to 1 on Saturdays, Ana.');
    expect(kept.result).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    expect(kept.decided).toMatchObject({ grid: { cell: N, notify_first: { timing: 'short_wait' } } });
    await service.settled();
    const [notice] = await notices(server);
    expect(notice).toMatchObject({ handler_payload: { hold_run_id: kept.decided!.hold_run_id } });
    const block = server.f.execution.notificationBlock!;
    const cancel = vi.spyOn(block, 'cancelAsk');
    // Turned off before its time, through the server's own rpc.
    const handlers = makeAiAutomationCaseRpcHandlers(service)!.handlers;
    expect(await handlers['ai_automation.auto.turn_off']({ automation_id: automationOf(kept.turn) }, OWNER_WEBCLIENT))
      .toEqual({ turned_off: true, rules_ended: 0 });
    // At its time it asks: its notice closed, saying why, and its own ask waits for the owner.
    await vi.waitFor(async () => expect(await notices(server)).toEqual([]), { timeout: 15_000 });
    expect(cancel).toHaveBeenCalledWith(notice!.ask_id, expect.objectContaining({
      note: NOTIFY_FIRST_CLOSED_NOTES.ask('Auto was off when its time came'),
    }));
    const listed = await pendingAsks(server);
    expect(listed.some((ask) => ask.chat_plan?.plan_id !== undefined && ask.ai_automation?.case_id === kept.decided!.case_id)).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await service.settled();
    expect(server.sent).toEqual([]);
  }, 60_000);

  it('step 2c-2 — its card answered while it goes, nobody having stopped it in its time, finds it closed: the card is '
    + 'never cancelled while its reply goes, once, and then says it went', async () => {
    const server = await boot({ floor: false, send: true, auto: true, grid: REPLY_WAITS });
    await messengerToo(server);
    const service = server.f.automation!.service;
    vi.spyOn(service, 'keepForItsTime')
      .mockImplementation((decision, call) => service.keepNotifyFirst(decision.automation_id, call, 300));
    // Its send held at the provider: its time came, and it is going.
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const gmail = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/messages/send')) await held;
      return gmail(input, init);
    });
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const kept = await reply(server, 'm-1', 'We open 9 to 1 on Saturdays, Ana.');
    const view = async () => (await service.caseView({ case_id: kept.decided!.case_id }))?.waiting;
    const plans = server.f.app.chatDeps!.planApprovalStore!;
    let plan_id = '';
    try {
      await vi.waitFor(async () => expect(await view()).toEqual([expect.objectContaining({ state: 'going' })]),
        { timeout: 15_000 });
      const plan = (await plans.findByHoldRun!(kept.decided!.hold_run_id!))!;
      plan_id = plan.plan_id;
      expect(plan.status).toBe('proposed');
      // The owner's Stop on its card, too late: it is not a no, and nothing says it did not run.
      const answered = await handlePlanCancel(server.f.app.chatDeps as ChatRpcDeps, { plan_id });
      expect(answered.plan.status).toBe('proposed');
      expect((await plans.get(plan_id))!.status).toBe('proposed');
    } finally {
      release();
    }
    await vi.waitFor(() => expect(server.sent).toHaveLength(1), { timeout: 15_000 });
    await vi.waitFor(async () => expect(await plans.get(plan_id))
      .toMatchObject({ status: 'approved', hold: { unstopped_at: expect.any(Number) } }));
    await vi.waitFor(() => expect(service.actionsOf(automationOf(kept.turn), 0).at(-1)!.outcome).toBe('went'));
    expect(service.caseOf(kept.decided!.case_id)).toMatchObject({ life: { handed_over: false } });
    expect(await view()).toBeUndefined();
  }, 60_000);

  it('an item waiting for its time counts toward the limits: past them, the next reply waits for the owner, its ask saying '
    + 'what still goes unless they stop it', async () => {
    const server = await boot({ floor: false, send: true, auto: true, grid: REPLY_WAITS, limits: { per_hour: 1, per_day: 50 } });
    await messengerToo(server);
    const now = Date.now();
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', now), email('m-2', 'bo@mail.example', 'pass', now + 1000),
      email('m-3', 'cy@mail.example', 'pass', now + 2000));
    const first = await reply(server, 'm-1', 'We open 9 to 1 on Saturdays, Ana.');
    expect(first.decided).toMatchObject({ grid: { cell: N, notify_first: { timing: 'short_wait' } } });
    const second = await reply(server, 'm-2', 'We open 9 to 1 on Saturdays, Bo.');
    expect(second.result).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    expect(second.result.detail).toContain(HELD_WRITE_CARRIES_ON_DETAIL);
    expect(second.decided).toMatchObject({ decision: 'ask', grid: { cell: N, action: 'ask', past_limit: true } });
    expect(second.decided!.grid!.notify_first).toBeUndefined();
    await server.f.automation!.service.settled();
    const texts = (await server.f.execution.notificationBlock!.listUnresolvedAsks()).map((ask) => ask.message.plain?.text ?? '');
    expect(texts.filter((text) => text.split('\n').includes(
      '- Waits: 1 of its actions from the last hour goes unless you stop it, as many as its limit for an hour allows'))).toHaveLength(1);
    // The first's notice, and the second's own ask.
    expect(await notices(server)).toHaveLength(1);
    expect(texts).toHaveLength(2);
    expect(second.result).not.toHaveProperty('held_for_its_time');
    // A third in the hour is kept for the hour's one notice (part 1): kept, but for the owner's answer, not its time.
    const third = await reply(server, 'm-3', 'We open 9 to 1 on Saturdays, Cy.');
    expect(third.decided).toMatchObject({ grid: { cell: N, past_limit: true } });
    expect(third.result.detail).toContain(HELD_WRITE_CARRIES_ON_DETAIL);
    expect(third.result.detail).not.toContain(HELD_FOR_ITS_TIME_DETAIL);
    expect(third.result).not.toHaveProperty('held_for_its_time');
    await server.f.automation!.service.settled();
    expect(await server.f.execution.notificationBlock!.listUnresolvedAsks()).toHaveLength(2);
    expect(server.sent).toEqual([]);
  }, 60_000);

  it('on a real case turn, the model\'s reply kept for its time: the dispatch says so, and the turn ends saying it goes '
    + 'unless the owner stops it, never that it waits for their approval, with no further model call', async () => {
    const RATING = AI_AUTOMATION_RATING_SYSTEM_PROMPT.split('\n')[0]!;
    const DRAFT = AI_AUTOMATION_DRAFT_READING_SYSTEM_PROMPT.split('\n')[0]!;
    let rounds = 0;
    const server = await boot({ floor: false, send: true, auto: true, grid: REPLY_WAITS, model: (body) => {
      if (body.includes(RATING)) return { rank: 'routine', variables: {} };
      if (body.includes(DRAFT)) return { promises: [], variables: {} };
      rounds += 1;
      return { response: 'Sent.', events: [], tool_calls: [{ tool: 'case.reply', args: { body: 'We open 9 to 1 on Saturdays, Ana.' } }] };
    } });
    fastModelToo(server);
    await messengerToo(server);
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const turn = server.turnFor('m-1')!;
    await server.runCaseTurn(turn);
    const said = async () => (await server.f.app.chatDeps!.store.listMessages(turn.session_id))
      .filter((message) => message.role === 'assistant').map((message) => message.content);
    await vi.waitFor(async () => expect(await said()).toHaveLength(1), { timeout: 20_000 });
    expect(await said()).toEqual(['Goes unless you stop it: Reply to an email. Once it goes or you stop it, this conversation '
      + 'carries on by itself.']);
    expect(rounds).toBe(1);
    // The call as the turn kept it: held, as its automation decided, its card the one the item's hold is.
    const decided = server.f.automation!.service.actionsOf(automationOf(turn), 0).at(-1);
    expect(decided).toMatchObject({ tool_name: 'case.reply', grid: { cell: N, notify_first: { timing: 'short_wait', wait_minutes: 10 } } });
    const pending = await server.f.app.chatDeps!.planApprovalStore!.listPending(turn.session_id);
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ tool: 'case.reply', args: { body: 'We open 9 to 1 on Saturdays, Ana.' } });
    expect(pending[0]!.hold?.run_id).toBe(decided!.hold_run_id);
    await server.f.automation!.service.settled();
    expect(await notices(server)).toHaveLength(1);
    expect(server.sent).toEqual([]);
  }, 60_000);

  /** Hands-off, with a task (column 2) and a Reply (column 4) Notify first at every rank. */
  const TASKS_WAIT = (timings?: Record<string, string>) => ({
    preset: 'custom',
    cells: Object.fromEntries((['routine', 'normal', 'important', 'critical'] as const).map((rank) => {
      const row = [...GRID_PRESETS.hands_off[rank]] as string[];
      row[1] = N;
      row[3] = N;
      return [rank, row];
    })),
    ...(timings !== undefined ? { notify_first: { timings } } : {}),
  });
  /** A case's real turn whose first round makes `calls`; later rounds only answer. */
  const turnMaking = async (grid: object, calls: ReadonlyArray<{ tool: string; args: object }>) => {
    const RATING = AI_AUTOMATION_RATING_SYSTEM_PROMPT.split('\n')[0]!;
    const DRAFT = AI_AUTOMATION_DRAFT_READING_SYSTEM_PROMPT.split('\n')[0]!;
    let rounds = 0;
    const server = await boot({ floor: false, send: true, auto: true, grid, model: (body) => {
      if (body.includes(RATING)) return { rank: 'routine', variables: {} };
      if (body.includes(DRAFT)) return { promises: [], variables: {} };
      rounds += 1;
      return rounds === 1 ? { response: '', events: [], tool_calls: calls } : { response: 'Noted.', events: [], tool_calls: [] };
    } });
    fastModelToo(server);
    await messengerToo(server);
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const turn = server.turnFor('m-1')!;
    await server.runCaseTurn(turn);
    const said = async () => (await server.f.app.chatDeps!.store.listMessages(turn.session_id))
      .filter((message) => message.role === 'assistant').map((message) => message.content);
    await vi.waitFor(async () => expect(await said()).toHaveLength(1), { timeout: 20_000 });
    await server.f.automation!.service.settled();
    const service = server.f.automation!.service;
    return {
      server, turn, said: (await said())[0], rounds: () => rounds,
      actions: service.actionsOf(automationOf(turn), 0),
      pending: await server.f.app.chatDeps!.planApprovalStore!.listPending(turn.session_id),
      asks: await server.f.execution.notificationBlock!.listUnresolvedAsks(),
    };
  };
  const TASKS = [
    { tool: 'work.create', args: { kind: 'task', title: 'Call Ana back' } },
    { tool: 'work.create', args: { kind: 'task', title: 'Check the Saturday rota' } },
  ];

  it('the first of two tasks of one round is kept for its time, its own item, never its round\'s one approval; the '
    + 'turn\'s later calls wait for it, as for any call held in it, its repeat included', async () => {
    const made = await turnMaking(TASKS_WAIT({ 'routine.2': 'short_wait' }),
      [...TASKS, { tool: 'case.reply', args: { body: 'We open 9 to 1 on Saturdays, Ana.' } }]);
    expect(made.actions.map((action) => [action.tool_name, action.grid?.notify_first]))
      .toEqual([['work.create', { timing: 'short_wait', wait_minutes: 10 }]]);
    // Its own card, never grouped as a round's one approval.
    expect(made.pending).toHaveLength(1);
    expect(made.pending[0]!.hold).toBeDefined();
    expect(made.pending[0]!.hold!.group).toBeUndefined();
    // Its notice and no other ask: the second task and the reply are not asked yet (D-337 slice K), so neither could
    // go while the owner stops the first; the conversation makes them once it goes or is stopped.
    expect(made.asks.map((ask) => ask.handler_kind)).toEqual([AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND]);
    expect(made.rounds()).toBe(2);
    expect(made.said).toBe('Noted.');
    expect(made.server.sent).toEqual([]);
  }, 60_000);

  it('two tasks of one round timed for "Your day", while that message does not reach the owner beyond the app (on, it '
    + 'reaches only the app: no messenger is set up), are asked as any round\'s are: one approval for both, at the round\'s '
    + 'end', async () => {
    const made = await turnMaking(TASKS_WAIT(), TASKS);
    // The daily stream is on (it took over the Coming up a new server sends daily), and reaches only the app.
    expect(made.server.f.collection.scheduledSituations!.streamSettings('daily').enabled).toBe(true);
    expect(await made.server.f.collection.scheduledSituations!.dayMessageReaches()).toBe(false);
    expect(made.actions.map((action) => action.grid?.notify_first)).toEqual([{ timing: 'your_day' }, { timing: 'your_day' }]);
    expect(made.pending).toHaveLength(2);
    expect(made.pending[0]!.hold?.group).toBeDefined();
    expect(made.pending[1]!.hold?.group).toBe(made.pending[0]!.hold?.group);
    expect(made.asks).toHaveLength(1);
    expect(made.asks[0]!.handler_kind).not.toBe(AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND);
    expect(made.said).toMatch(/^Waiting for your approval: /u);
    expect(made.rounds()).toBe(1);
  }, 60_000);

  it('in rehearsal it asks at once, as every action does; a cell timed for "Your day", while that message reaches only the '
    + 'app, asks at once too', async () => {
    const rehearsing = await boot({ floor: false, send: true, grid: REPLY_WAITS });
    await messengerToo(rehearsing);
    await rehearsing.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const asked = await reply(rehearsing, 'm-1', 'We open 9 to 1 on Saturdays, Ana.', false);
    expect(asked.result.detail).toContain(HELD_WRITE_CARRIES_ON_DETAIL);
    expect(asked.decided).toMatchObject({ decision: 'ask', grid: { cell: N, action: 'ask', rehearsal: true } });
    expect(asked.decided!.grid!.notify_first).toBeUndefined();
    await rehearsing.f.automation!.service.settled();
    expect(await notices(rehearsing)).toEqual([]);
    expect(await rehearsing.f.execution.notificationBlock!.listUnresolvedAsks()).toHaveLength(1);

    const yourDay = await boot({ floor: false, send: true, auto: true, grid: { ...REPLY_WAITS, notify_first: { timings: { 'routine.4': 'your_day' } } } });
    await messengerToo(yourDay);
    await yourDay.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    // On, with no messenger set up for it: it reaches only the app.
    expect(yourDay.f.collection.scheduledSituations!.streamSettings('daily').enabled).toBe(true);
    expect(await yourDay.f.collection.scheduledSituations!.dayMessageReaches()).toBe(false);
    const later = await reply(yourDay, 'm-1', 'We open 9 to 1 on Saturdays, Ana.');
    expect(later.result.detail).toContain(HELD_WRITE_CARRIES_ON_DETAIL);
    expect(later.decided).toMatchObject({ decision: 'ask', grid: { cell: N, notify_first: { timing: 'your_day' } } });
    await yourDay.f.automation!.service.settled();
    expect(await notices(yourDay)).toEqual([]);
    expect(await yourDay.f.execution.notificationBlock!.listUnresolvedAsks()).toHaveLength(1);
    expect([...rehearsing.sent, ...yourDay.sent]).toEqual([]);
  }, 60_000);

  it('step 2d-2 — with "Your day" reaching the owner on Telegram, a reply its cell times for that message is kept for it: '
    + 'nothing is told on its own; the message lists it with its notice\'s buttons, it goes an hour after the message '
    + 'unless stopped, and Stop stops it, nothing sent', async () => {
    const telegram = telegramApi();
    const server = await boot({ floor: false, send: true, auto: true, grid: { ...REPLY_WAITS, notify_first: { timings: { 'routine.4': 'your_day' } } } });
    await telegramToo(server);
    const scheduled = server.f.collection.scheduledSituations!;
    expect(scheduled.streamsActive()).toBe(true);
    scheduled.setStream('daily', { enabled: true, agenda: false, coming_up: false, suggestions: false, due_today: false });
    expect(await scheduled.dayMessageReaches()).toBe(true);
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const kept = await reply(server, 'm-1', 'We open 9 to 1 on Saturdays, Ana.');
    expect(kept.result).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    expect(kept.result.detail).toContain(HELD_FOR_ITS_TIME_DETAIL);
    expect(kept.decided).toMatchObject({ decision: 'ask', grid: { cell: N, notify_first: { timing: 'your_day' } } });
    const service = server.f.automation!.service;
    await service.settled();
    // Kept for the message: no notice of its own, nothing asked, nothing on Telegram yet; Today says it waits.
    const block = server.f.execution.notificationBlock!;
    expect(await block.listUnresolvedAsks()).toEqual([]);
    expect(telegram).toEqual([]);
    const owner = { instance_id: 'webclient-1', client_kind: 'webclient' } as WsClient;
    const list = () => makeAiAutomationCaseRpcHandlers(service)!.handlers['ai_automation.waiting.list'](undefined, owner);
    expect((await list()).items).toEqual([expect.objectContaining({
      hold_run_id: kept.decided!.hold_run_id, state: 'waiting', what: 'Reply to an email' })]);
    expect((await list()).items[0]).not.toHaveProperty('notice_ask_id');
    // "Your day" goes: on Telegram, the reply listed under "Waiting to go", with its notice's buttons.
    const sentAt = Date.now();
    await scheduled.sendStreamNow('daily');
    const day = telegram.filter((message) => message.text.includes('Waiting to go'));
    expect(day).toHaveLength(1);
    expect(day[0]!.text).toMatch(/Waiting to go\n1\. Reply to an email · [^\n]+\nIt goes at \d\d:\d\d unless you stop it\./u);
    expect(day[0]!.buttons.join(' | ')).toMatch(/Stop/u);
    // Its notice is out, and it goes an hour after the message.
    const [notice, ...others] = await notices(server);
    expect(others).toEqual([]);
    const item = (await list()).items[0]!;
    expect(item).toMatchObject({ state: 'waiting', notice_ask_id: notice!.ask_id });
    expect(item.goes_at! - sentAt).toBeGreaterThan(59 * 60_000);
    expect(item.goes_at! - Date.now()).toBeLessThanOrEqual(60 * 60_000);
    // Stop, pressed on the message in the owner's own Telegram chat: stopped, and nothing sent. The same press from
    // another chat answers nothing.
    const press = (chat: string) => block.submitAnswer({ ask_id: notice!.ask_id, option: 'stop', via: 'telegram',
      origin: { connection_name: 'telegram', connection_enrolled_at: 1, recipient: chat, sender: chat } });
    expect(await press('999')).toBe('ignored');
    expect((await list()).items).toHaveLength(1);
    expect(await press('4242')).toBe('answered');
    await vi.waitFor(async () => expect(await list()).toEqual({ items: [] }));
    await vi.waitFor(() => expect(service.actionsOf(automationOf(kept.turn), 0).at(-1)!.outcome).toBe('denied'));
    expect(server.sent).toEqual([]);
  }, 60_000);

  it('part 3, step 3d — the app\'s notice of a reply "Your day" carries opens its case\'s Chat by the app\'s own '
    + 'address, even with a public address; on Telegram the message names the case and links nothing (D-336)', async () => {
    vi.stubEnv('RECUED_PUBLIC_BASE_URL', 'https://desk.example');
    const telegram = telegramApi();
    const server = await boot({ floor: false, send: true, auto: true, grid: { ...REPLY_WAITS, notify_first: { timings: { 'routine.4': 'your_day' } } } });
    await telegramToo(server);
    const scheduled = server.f.collection.scheduledSituations!;
    scheduled.setStream('daily', { enabled: true, agenda: false, coming_up: false, suggestions: false, due_today: false });
    expect(await scheduled.dayMessageReaches()).toBe(true);
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const kept = await reply(server, 'm-1', 'We open 9 to 1 on Saturdays, Ana.');
    expect(kept.decided).toMatchObject({ decision: 'ask', grid: { cell: N, notify_first: { timing: 'your_day' } } });
    const service = server.f.automation!.service;
    await service.settled();
    const case_id = aiAutomationOf(kept.turn.automation_source)!.case_id!;
    const chat = service.caseOf(case_id)?.chat_session_id ?? kept.turn.session_id;
    const inApp = `#chat/session/${encodeURIComponent(chat)}`;
    // As the server's own stream reads what waits: the app's address of the case's Chat, and no link of its own.
    const { items } = await service.dayMessageItems('your_day')!.read(10, Date.now());
    expect(items.map((item) => [item.case_id, item.ask.ui_link_url, item.ask.message.link_url]))
      .toEqual([[case_id, inApp, undefined]]);
    const told: ServerEvent[] = [];
    server.f.storage.eventBus!.subscribe({ test: 'd410-3d' }, { kinds: ['notification.ask'] }, (event) => { told.push(event); });
    await scheduled.sendStreamNow('daily');
    const [notice, ...others] = await notices(server);
    expect(others).toEqual([]);
    // The app's notice of it opens that Chat there.
    expect(told.flatMap((event) => event.kind === 'notification.ask' && event.reminder === true
      ? [[event.ask_id, event.link_url]] : [])).toEqual([[notice!.ask_id, inApp]]);
    // Telegram's message names the case and links nothing; nor does the notice itself.
    const day = telegram.filter((message) => message.text.includes('Waiting to go'));
    expect(day).toHaveLength(1);
    expect(day[0]!.text).toMatch(/Waiting to go\n1\. Reply to an email · [^\n]+\n/u);
    expect(day[0]!.text).not.toMatch(/desk\.example|#chat\//u);
    expect(notice!.message.link_url).toBeUndefined();
  }, 60_000);

  it('step 2d-2 — whether "Your day" reaches the owner cannot be read: the reply it would have waited for asks at once, '
    + 'as any ask does, and nothing is kept', async () => {
    telegramApi();
    const server = await boot({ floor: false, send: true, auto: true, grid: { ...REPLY_WAITS, notify_first: { timings: { 'routine.4': 'your_day' } } } });
    await telegramToo(server);
    const scheduled = server.f.collection.scheduledSituations!;
    scheduled.setStream('daily', { enabled: true, agenda: false, coming_up: false, suggestions: false, due_today: false });
    expect(await scheduled.dayMessageReaches()).toBe(true);
    const service = server.f.automation!.service;
    const read = vi.spyOn(service, 'messageOn').mockRejectedValue(new Error('unreadable'));
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const asked = await reply(server, 'm-1', 'We open 9 to 1 on Saturdays, Ana.');
    expect(read).toHaveBeenCalledWith('your_day');
    expect(asked.result).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    expect(asked.result.detail).toContain(HELD_WRITE_CARRIES_ON_DETAIL);
    expect(asked.result.detail).not.toContain(HELD_FOR_ITS_TIME_DETAIL);
    await service.settled();
    expect(await notices(server)).toEqual([]);
    expect(await server.f.execution.notificationBlock!.listUnresolvedAsks()).toHaveLength(1);
    expect(service.notifyItem(asked.decided!.hold_run_id!)).toBeNull();
    expect(server.sent).toEqual([]);
  }, 60_000);

  it('step 2d-6 — a reply kept for the short wait, decided in quiet hours while "Your day" reaches the owner on Telegram, '
    + 'moves to that message: nothing is told at night; once quiet hours end, the message lists it with its notice\'s '
    + 'buttons, and it goes an hour after the message unless stopped', async () => {
    const telegram = telegramApi();
    const server = await boot({ floor: false, send: true, auto: true, grid: REPLY_WAITS });
    await telegramToo(server);
    const scheduled = server.f.collection.scheduledSituations!;
    scheduled.setStream('daily', { enabled: true, agenda: false, coming_up: false, suggestions: false, due_today: false });
    expect(await scheduled.dayMessageReaches()).toBe(true);
    const now = Date.now();
    server.f.storage.serverTimeZoneStore.write('fixed', 'UTC', now);
    const minute = localMinuteOfDay(now, 'UTC');
    const quiet = (enabled: boolean) => server.f.storage.quietHoursStore.write({
      enabled, from_minute: (minute + 1380) % 1440, to_minute: (minute + 60) % 1440, applies_to: ['notification'],
    }, Date.now());
    quiet(true);
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const kept = await reply(server, 'm-1', 'We open 9 to 1 on Saturdays, Ana.');
    expect(kept.result.detail).toContain(HELD_FOR_ITS_TIME_DETAIL);
    expect(kept.decided).toMatchObject({ decision: 'ask', grid: { cell: N } });
    const service = server.f.automation!.service;
    await service.settled();
    // At night: no notice of its own, nothing asked, nothing on Telegram; it waits for "Your day", an hour after it.
    const block = server.f.execution.notificationBlock!;
    expect(await block.listUnresolvedAsks()).toEqual([]);
    expect(telegram).toEqual([]);
    expect(service.notifyItem(kept.decided!.hold_run_id!)).toMatchObject({
      state: 'waiting', timing: 'your_day', wait_ms: NOTIFY_FIRST_AFTER_MESSAGE_MS, ask_id: null, due_at: null,
    });
    // Quiet hours over, "Your day" goes: on Telegram, the reply listed under "Waiting to go", with its notice's buttons.
    quiet(false);
    const sentAt = Date.now();
    await scheduled.sendStreamNow('daily');
    const day = telegram.filter((message) => message.text.includes('Waiting to go'));
    expect(day).toHaveLength(1);
    expect(day[0]!.text).toMatch(/Waiting to go\n1\. Reply to an email · [^\n]+\nIt goes at \d\d:\d\d unless you stop it\./u);
    expect(day[0]!.buttons.join(' | ')).toMatch(/Stop/u);
    const [notice, ...others] = await notices(server);
    expect(others).toEqual([]);
    const item = service.notifyItem(kept.decided!.hold_run_id!)!;
    expect(item).toMatchObject({ state: 'waiting', ask_id: notice!.ask_id });
    expect(item.due_at! - sentAt).toBeGreaterThan(59 * 60_000);
    expect(server.sent).toEqual([]);
  }, 60_000);

  it('step 2d-7 — a reply in a booking case, its cell timed for "Your day": asked at once when its booking comes before '
    + 'the message would let it go, an hour after it; kept for the message, with that time, when the booking is days '
    + 'away', async () => {
    telegramApi();
    const server = await boot({
      floor: false, send: true, auto: true, playbook: 'booking',
      grid: { ...REPLY_WAITS, notify_first: { timings: { 'routine.4': 'your_day' } } },
    });
    await telegramToo(server);
    const scheduled = server.f.collection.scheduledSituations!;
    scheduled.setStream('daily', { enabled: true, agenda: false, coming_up: false, suggestions: false, due_today: false });
    expect(await scheduled.dayMessageReaches()).toBe(true);
    const next = scheduled.messageNextAt('your_day');
    expect(next).toEqual(expect.any(Number));
    const service = server.f.automation!.service;
    const caseOf = (message: string) =>
      (server.turnFor(message)!.automation_source as ExecutionSource & { ai_automation: { case_id: string } }).ai_automation.case_id;
    // Its booking half an hour after "Your day": the reply would go half an hour late, so it asks at once.
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const soon = next! + 30 * 60_000;
    service.stepBooking(caseOf('m-1'), { kind: 'booking_made', at: Date.now(), action: 'book', booking: { app: 'calcom', id: 'uid-1', start: soon } });
    const asked = await reply(server, 'm-1', 'See you then, Ana.');
    expect(asked.decided).toMatchObject({ decision: 'ask', grid: { cell: N, notify_first: { timing: 'your_day' } } });
    expect(asked.result.detail).toContain(HELD_WRITE_CARRIES_ON_DETAIL);
    expect(asked.result.detail).not.toContain(HELD_FOR_ITS_TIME_DETAIL);
    // Its ask is the owner's at once, as any ask; no notice of Notify first's.
    await service.settled();
    expect(await notices(server)).toEqual([]);
    expect(await server.f.execution.notificationBlock!.listUnresolvedAsks()).toHaveLength(1);
    // Another case, its booking three days away: kept for "Your day", with that time.
    await server.deliver(email('m-2', 'bea@shop.example', 'pass', Date.now()));
    const far = Date.now() + 3 * 86_400_000;
    service.stepBooking(caseOf('m-2'), { kind: 'booking_made', at: Date.now(), action: 'book', booking: { app: 'calcom', id: 'uid-2', start: far } });
    const kept = await reply(server, 'm-2', 'See you then, Bea.');
    expect(kept.result.detail).toContain(HELD_FOR_ITS_TIME_DETAIL);
    expect(service.notifyItem(kept.decided!.hold_run_id!)).toMatchObject({ state: 'waiting', timing: 'your_day', deadline_at: far });
    await service.settled();
    expect(await notices(server)).toEqual([]);
    expect(await server.f.execution.notificationBlock!.listUnresolvedAsks()).toHaveLength(1);
    expect(server.sent).toEqual([]);
  }, 60_000);

  it('step 2d-3 — with Close the day reaching the owner on Telegram, a reply its cell times for that message is kept for '
    + 'it: nothing is told on its own; the evening notice lists it after its ask, with its notice\'s buttons, it goes an '
    + 'hour after the notice unless stopped, and Stop stops it, nothing sent', async () => {
    const telegram = telegramApi();
    const server = await boot({ floor: false, send: true, auto: true, grid: { ...REPLY_WAITS, notify_first: { timings: { 'routine.4': 'close_the_day' } } } });
    await telegramToo(server);
    const scheduled = server.f.collection.scheduledSituations!;
    scheduled.setCloseDay({ enabled: true });
    expect(await scheduled.closeDayMessageReaches()).toBe(true);
    // With "Your day" off (a new server has it on, carrying Coming up), Close the day still carries it: a message of its
    // own, reaching the owner through the daily stream's channels.
    expect(await scheduled.dayMessageReaches()).toBe(true);
    scheduled.setStream('daily', { enabled: false });
    expect(await scheduled.dayMessageReaches()).toBe(false);
    expect(await scheduled.closeDayMessageReaches()).toBe(true);
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const kept = await reply(server, 'm-1', 'We open 9 to 1 on Saturdays, Ana.');
    expect(kept.result).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    expect(kept.result.detail).toContain(HELD_FOR_ITS_TIME_DETAIL);
    expect(kept.decided).toMatchObject({ decision: 'ask', grid: { cell: N, notify_first: { timing: 'close_the_day' } } });
    const service = server.f.automation!.service;
    await service.settled();
    const block = server.f.execution.notificationBlock!;
    expect(await block.listUnresolvedAsks()).toEqual([]);
    expect(telegram).toEqual([]);
    const owner = { instance_id: 'webclient-1', client_kind: 'webclient' } as WsClient;
    const list = () => makeAiAutomationCaseRpcHandlers(service)!.handlers['ai_automation.waiting.list'](undefined, owner);
    expect((await list()).items).toEqual([expect.objectContaining({ hold_run_id: kept.decided!.hold_run_id, state: 'waiting' })]);
    // Close the day goes: on Telegram, the reply listed after its ask, with its notice's buttons.
    const sentAt = Date.now();
    await scheduled.sendCloseDayNow();
    const evening = telegram.filter((message) => message.text.includes('Waiting to go'));
    expect(evening).toHaveLength(1);
    expect(evening[0]!.text).toMatch(
      /Reply to this with what you did\.\n\nWaiting to go\n1\. Reply to an email · [^\n]+\nIt goes at \d\d:\d\d unless you stop it\./u);
    expect(evening[0]!.buttons.join(' | ')).toMatch(/Stop/u);
    const [notice, ...others] = await notices(server);
    expect(others).toEqual([]);
    const item = (await list()).items[0]!;
    expect(item).toMatchObject({ state: 'waiting', notice_ask_id: notice!.ask_id });
    expect(item.goes_at! - sentAt).toBeGreaterThan(59 * 60_000);
    expect(item.goes_at! - Date.now()).toBeLessThanOrEqual(60 * 60_000);
    expect(await block.submitAnswer({ ask_id: notice!.ask_id, option: 'stop', via: 'telegram',
      origin: { connection_name: 'telegram', connection_enrolled_at: 1, recipient: '4242', sender: '4242' } })).toBe('answered');
    await vi.waitFor(async () => expect(await list()).toEqual({ items: [] }));
    await vi.waitFor(() => expect(service.actionsOf(automationOf(kept.turn), 0).at(-1)!.outcome).toBe('denied'));
    expect(server.sent).toEqual([]);
  }, 60_000);

  it('step 2d-3 — while Close the day is off, a reply its cell times for that message asks at once, as any ask does, '
    + 'and nothing is kept, though "Your day" reaches the owner', async () => {
    telegramApi();
    const server = await boot({ floor: false, send: true, auto: true, grid: { ...REPLY_WAITS, notify_first: { timings: { 'routine.4': 'close_the_day' } } } });
    await telegramToo(server);
    const scheduled = server.f.collection.scheduledSituations!;
    scheduled.setStream('daily', { enabled: true, agenda: false, coming_up: false, suggestions: false, due_today: false });
    expect(await scheduled.dayMessageReaches()).toBe(true);
    expect(await scheduled.closeDayMessageReaches()).toBe(false);
    await server.deliver(email('m-1', 'ana@shop.example', 'pass', Date.now()));
    const asked = await reply(server, 'm-1', 'We open 9 to 1 on Saturdays, Ana.');
    expect(asked.decided).toMatchObject({ grid: { notify_first: { timing: 'close_the_day' } } });
    expect(asked.result).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    expect(asked.result.detail).toContain(HELD_WRITE_CARRIES_ON_DETAIL);
    expect(asked.result.detail).not.toContain(HELD_FOR_ITS_TIME_DETAIL);
    const service = server.f.automation!.service;
    await service.settled();
    expect(await notices(server)).toEqual([]);
    expect(await server.f.execution.notificationBlock!.listUnresolvedAsks()).toHaveLength(1);
    expect(service.notifyItem(asked.decided!.hold_run_id!)).toBeNull();
    expect(server.sent).toEqual([]);
  }, 60_000);

  it('part 4, step 4c-2b — the messages its cells wait for, read over the rpc as the server composes it: each as the gate '
    + 'reads it, turned on, and reaching the owner once Telegram is set up', async () => {
    const server = await boot({ floor: false });
    const owner = { instance_id: 'webclient-1', client_kind: 'webclient' } as WsClient;
    const read = () => makeAiAutomationCaseRpcHandlers(server.f.automation!.service)!
      .handlers['ai_automation.notify_first.messages'](undefined, owner);
    const scheduled = server.f.collection.scheduledSituations!;
    expect(scheduled.streamsActive()).toBe(true);
    // Its daily stream carries the Agenda's settings over at start: off, for a known start.
    scheduled.setStream('daily', { enabled: false });
    const before = await read();
    expect(before.your_day).toMatchObject({ on: false, reaches: false, time: scheduled.streamSettings('daily').time });
    expect(before.close_the_day).toEqual({ on: false, reaches: false, time: '21:00', brings: [] });
    // Turned on (`yours.change` writes these two): still reaching only the app, so what waits for either would ask.
    scheduled.setStream('daily', { enabled: true });
    scheduled.setCloseDay({ enabled: true });
    expect(await read()).toMatchObject({ your_day: { on: true, reaches: false }, close_the_day: { on: true, reaches: false } });
    expect(await scheduled.dayMessageReaches()).toBe(false);
    // With Telegram set up, both reach the owner beyond the app: what waits for either waits for it.
    await telegramToo(server);
    expect(await read()).toMatchObject({ your_day: { on: true, reaches: true }, close_the_day: { on: true, reaches: true } });
    expect(await scheduled.dayMessageReaches()).toBe(true);
    expect(await scheduled.closeDayMessageReaches()).toBe(true);
  }, 60_000);

  it('D-410 §15.5 (2026-12-17; the owner kept D-336, "Name only") — on Telegram, a reply\'s ask says how many more of its '
    + 'kind wait in Approvals, in words: no address, no id, no new button; and it says so with no public address too', async () => {
    vi.stubEnv('RECUED_PUBLIC_BASE_URL', 'https://desk.example');
    const telegram = telegramApi();
    const server = await boot({ floor: false, send: true });
    await telegramToo(server);
    const now = Date.now();
    for (const [id, from, at] of [['m-1', 'ana@shop.example', now], ['m-2', 'bo@shop.example', now + 1], ['m-3', 'cy@shop.example', now + 2]] as const) {
      await server.deliver(email(id, from, 'pass', at));
    }
    const sentFor = async (on: typeof server, sent: typeof telegram, id: string, body: string): Promise<{ text: string; buttons: string[] }> => {
      const before = sent.length;
      expect((await reply(on, id, body, false)).result).toMatchObject({ ok: false, reason: 'awaiting_approval' });
      await vi.waitFor(() => expect(sent.length).toBeGreaterThan(before));
      const [ask, ...more] = sent.slice(before).filter((message) => message.buttons.length > 0);
      expect(more).toEqual([]);
      return ask!;
    };
    const dish = server.f.execution.executeDeps.dishStore!.list().find((each) => each.recipe_id === DESK.recipe_id)!.dish_id;
    /** Nothing that leaves Recued through a messenger points anywhere: no address, no id, no kind's key. */
    const namesOnly = (text: string): void => {
      for (const leak of ['http', '://', 'desk.example', '#approvals', dish, JSON.stringify([dish, 'reply', 'routine'])]) {
        expect(text, leak).not.toContain(leak);
      }
    };
    // Alone of its kind: as it always was.
    const first = await sentFor(server, telegram, 'm-1', 'Hello Ana, we open 9 to 1.');
    expect(first.text).not.toContain('more like this');
    // Its kind is the card's: the automation, the term, the case's rank. Read from the log for the one before; for this
    // one, from its hold's note, since its log entry follows the ask.
    const second = await sentFor(server, telegram, 'm-2', 'Hello Bo, we open 9 to 1.');
    expect(second.text).toContain('\n\n1 more like this waits in Approvals.');
    const third = await sentFor(server, telegram, 'm-3', 'Hello Cy, we open 9 to 1.');
    expect(third.text).toContain('\n\n2 more like this wait in Approvals.');
    for (const ask of [first, second, third]) namesOnly(ask.text);
    // No new button: approving them together is the app's.
    expect(second.buttons).toEqual(first.buttons);
    expect(third.buttons).toEqual(first.buttons);
    // The app's own copies carry no such line: its card offers the selection itself.
    for (const ask of await pendingAsks(server)) expect(ask.text).not.toContain('more like this');

    // It links nothing, so it needs no public address: with none, the line is the same.
    vi.stubEnv('RECUED_PUBLIC_BASE_URL', '');
    const quiet = telegramApi();
    const bare = await boot({ floor: false, send: true });
    await telegramToo(bare);
    await bare.deliver(email('m-4', 'di@shop.example', 'pass', now + 3));
    await bare.deliver(email('m-5', 'ed@shop.example', 'pass', now + 4));
    expect((await sentFor(bare, quiet, 'm-4', 'Hello Di, we open 9 to 1.')).text).not.toContain('more like this');
    const later = await sentFor(bare, quiet, 'm-5', 'Hello Ed, we open 9 to 1.');
    expect(later.text).toContain('\n\n1 more like this waits in Approvals.');
    expect(later.text).not.toContain('http');
  }, 90_000);

  it('2026-12-25 — a notice that names a page of the app reaches Telegram as a link behind the server\'s public address, '
    + 'and with none names no address', async () => {
    vi.stubEnv('RECUED_PUBLIC_BASE_URL', 'https://desk.example');
    const telegram = telegramApi();
    const server = await boot({ floor: false });
    await telegramToo(server);
    const tell = async (): Promise<string> => {
      await server.f.execution.notificationBlock!.notify({ title: 'Backups', text: 'The last one is old.', link_url: '#settings/backup' });
      return telegram.at(-1)!.text;
    };
    expect(await tell()).toContain('https://desk.example/#settings/backup');
    vi.stubEnv('RECUED_PUBLIC_BASE_URL', '');
    const bare = await tell();
    expect(bare).toContain('The last one is old.');
    expect(bare).not.toContain('#settings');
  }, 90_000);

  it('⛔ the server publishes that line by the same function as this test server: it is not a copy', () => {
    // Nothing runs `compose-listeners` with a mail pipeline behind it, so its call is read where it is written: the
    // line is `composeAskKindLine` over the block, the asks' kinds as their cards read them and the held calls' notes,
    // as this test server publishes it.
    const source = readFileSync(fileURLToPath(new URL('../serve/compose-listeners.ts', import.meta.url)), 'utf8');
    expect(source).toMatch(new RegExp([
      String.raw`execution\.publishAskMessengerLine\?\.\(composeAskKindLine\(\{`,
      String.raw`block: execution\.notificationBlock, askDeps: askAiAutomationDeps,`,
      String.raw`heldCallOf: \(hold_run_id\) => aiAutomationService\?\.heldCallOf\(hold_run_id\),`,
      String.raw`\}\)\);`,
    ].join(String.raw`\s*`), 'u'));
    // ...and the chat tells the service of each call it is about to hold, before its ask goes.
    const chat = readFileSync(fileURLToPath(new URL('../composition/bin/wire-chat-orchestrator.ts', import.meta.url)), 'utf8');
    expect(chat).toMatch(/aiAutomationNoteHold: \(entry\) => \{ deps\.getAiAutomation\?\.\(\)\?\.noteHeldCall\(entry\); \}/u);
  });
});

describe('D-410 slice 10, part 3 — a held batch in Approvals: each call\'s case (§17.1)', () => {
  /** A call of a case kept for the hour's batch, through the server's own hold as an automation's past its limits is. */
  const kept = async (server: Awaited<ReturnType<typeof boot>>, id: string, from: string, n: number) => {
    await server.deliver(email(id, from, 'pass', Date.now()));
    const turn = server.turnFor(id)!;
    let member: RoundMember | undefined;
    const outcome = await holdTier1Call(server.f.execution.executeDeps as unknown as RawOpDispatchDeps, {
      tool: 'work.create', args: { kind: 'task', title: `Call back ${String(n)}` }, executionSource: turn.automation_source!,
      sessionId: turn.session_id, turnId: `turn-${String(n)}`,
      deferAsk: (hold) => {
        member = { ...hold, tool_name: 'work.create', call_key: `work.create:${String(n)}` } as RoundMember;
        return true;
      },
    });
    expect(outcome).toMatchObject({ kind: 'held', gathered: true });
    const case_id = (turn.automation_source as ExecutionSource & { ai_automation: { case_id: string } }).ai_automation.case_id;
    return { member: member!, case_id, chat_session_id: turn.session_id };
  };
  /** The calls' gathered ask, as Approvals lists it. */
  const batchOf = async (server: Awaited<ReturnType<typeof boot>>) => {
    const gathered = (await server.f.execution.notificationBlock!.listUnresolvedAsks())
      .filter((ask) => ask.handler_kind === PREFLIGHT_GATHERED_HANDLER_KIND);
    expect(gathered).toHaveLength(1);
    return (await pendingAsks(server)).find((ask) => ask.ask_id === gathered[0]!.ask_id);
  };

  it('lists each call\'s case by its number, with its Chat by name, as the cases stand now', async () => {
    const server = await boot({ floor: false });
    const one = await kept(server, 'm-1', 'ana@shop.example', 1);
    const two = await kept(server, 'm-2', 'ben@bakery.example', 2);
    expect(one.case_id).not.toBe(two.case_id);
    await raiseRoundGather([one.member, two.member], { held: true });
    expect((await batchOf(server))?.options.map((option) => option.id)).toEqual(['release', 'hold']);
    expect((await batchOf(server))?.held_batch).toEqual({ calls: [
      { n: 1, case_id: one.case_id, chat_session_id: one.chat_session_id, case_title: 'Quick question' },
      { n: 2, case_id: two.case_id, chat_session_id: two.chat_session_id, case_title: 'Quick question' },
    ] });
    // A call whose hold is gone is left out; the rest keep their numbers.
    await server.f.execution.executeDeps.checkpointStore!.delete(one.member.checkpoint.checkpoint_id);
    const batch = await batchOf(server);
    expect(batch?.held_batch).toEqual({ calls: [
      { n: 2, case_id: two.case_id, chat_session_id: two.chat_session_id, case_title: 'Quick question' },
    ] });

    // The finder alone. A case's own Chat names it, before the Chat its call was held in; a case with no Chat is
    // named by that one; a case no longer there leaves its call out, and with none left there is no list.
    const [asked] = (await server.f.execution.notificationBlock!.listUnresolvedAsks())
      .filter((ask) => ask.ask_id === batch!.ask_id);
    const deps = askDepsOf(server);
    const withChat = (chat_session_id: string | null) => createHeldBatchCallsFinder({ ...deps, caseOf: (case_id) => {
      const held = deps.caseOf(case_id);
      return held === null ? null : { ...held, chat_session_id };
    } });
    expect(await withChat('chat-elsewhere')(asked!)).toEqual({ calls: [
      { n: 2, case_id: two.case_id, chat_session_id: 'chat-elsewhere' },
    ] });
    expect(await withChat(null)(asked!)).toEqual({ calls: [
      { n: 2, case_id: two.case_id, chat_session_id: two.chat_session_id, case_title: 'Quick question' },
    ] });
    expect(await createHeldBatchCallsFinder({ ...deps, caseOf: () => null })(asked!)).toBeNull();

    // One that cannot be read costs its own list, never the page: the batch is still listed, with no calls.
    const unread = await pendingAsks(server, { findHeldBatchCalls: () => Promise.reject(new Error('checkpoint store closed')) });
    expect(unread.find((ask) => ask.ask_id === batch!.ask_id)).toMatchObject({ options: batch!.options });
    expect(unread.find((ask) => ask.ask_id === batch!.ask_id)).not.toHaveProperty('held_batch');
  }, 60_000);

  it('control: the same calls gathered from a round list none, nor does any other ask', async () => {
    const server = await boot({ floor: false });
    const one = await kept(server, 'm-1', 'ana@shop.example', 1);
    const two = await kept(server, 'm-2', 'ben@bakery.example', 2);
    await raiseRoundGather([one.member, two.member]);
    const round = await batchOf(server);
    expect(round?.options.map((option) => option.id)).toEqual(['approve', 'deny']);
    expect(round).not.toHaveProperty('held_batch');
    expect((await pendingAsks(server)).filter((ask) => ask.held_batch !== undefined)).toEqual([]);
  }, 60_000);
});

describe('D-410 slice 10, part 3 — the calls a Hold leaves waiting, picked in Approvals by their kind (§15.5, §17.1)', () => {
  const automationOf = (turn: ChatTurnInput) =>
    (turn.automation_source as ExecutionSource & { ai_automation: { automation_id: string } }).ai_automation.automation_id;
  /** A call of the case's turn through the chat's own gate, with Auto on: switched on through its review before the
   *  email came (`boot({ auto: true })`). */
  const call = async (
    server: Awaited<ReturnType<typeof boot>>, id: string, tool_name: string, arg_values: Record<string, unknown>,
  ) => {
    const turn = server.turnFor(id)!;
    const turn_id = await server.runCaseTurn(turn);
    return server.f.app.chatDeps!.orchestrator.dispatch.dispatchTool({
      session_id: turn.session_id, turn_id, tool_name, arg_values, picker_target: 'self',
      execution_source: turn.automation_source!,
    } as never);
  };

  it('each call keeps an ask of its kind; the kind\'s approval takes them with the hour\'s first, each sent once and '
    + 'logged as one group; one of another kind is refused with them and waits', async () => {
    const server = await boot({ floor: false, send: true, auto: true, grid: { preset: 'hands_off' }, limits: { per_hour: 1, per_day: 50 } });
    const block = server.f.execution.notificationBlock!;
    const service = server.f.automation!.service;
    // What the automation keeps for its hour's batch, as its turns keep it.
    const keeping = vi.spyOn(service, 'keepPastLimit');
    const now = Date.now();
    for (const [i, from] of ['ana@shop.example', 'bo@mail.example', 'cy@mail.example', 'dee@mail.example', 'ed@mail.example']
      .entries()) {
      await server.deliver(email(`m-${String(i + 1)}`, from, 'pass', now + i * 1000));
    }
    expect(await call(server, 'm-1', 'case.reply', { body: 'We open 9 to 1 on Saturdays.' })).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(server.sent).toHaveLength(1));
    // Past its limit: the first of the hour asks at once, and the rest wait for the hour's one ask.
    for (const id of ['m-2', 'm-3', 'm-4']) {
      expect(await call(server, id, 'case.reply', { body: 'We open 9 to 1 on Saturdays.' }))
        .toMatchObject({ ok: false, reason: 'awaiting_approval' });
    }
    expect(await call(server, 'm-5', 'work.create', { kind: 'task', title: 'Call Ed back' }))
      .toMatchObject({ ok: false, reason: 'awaiting_approval' });
    const kept = keeping.mock.calls.filter((_, i) => keeping.mock.results[i]?.value === true).map(([, member]) => member);
    expect(kept.map((member) => member.tool_name)).toEqual(['case.reply', 'case.reply', 'work.create']);

    // The hour's batch, raised as the automation raises it once its hour is up (`raiseKept`), and held: none goes, and
    // each of its calls waits on an ask of its own. A kind with one call asks as that call would.
    await raiseRoundGather(kept, { held: true });
    const [batch] = (await block.listUnresolvedAsks()).filter((ask) => ask.handler_kind === PREFLIGHT_GATHERED_HANDLER_KIND);
    expect(batch!.options.map((option) => option.id)).toEqual(['release', 'hold']);
    expect(await block.submitAnswer({ ask_id: batch!.ask_id, option: 'hold', via: 'ui' })).toBe('answered');
    expect(server.sent).toHaveLength(1);
    const dish = automationOf(server.turnFor('m-1')!);
    const REPLY = { key: JSON.stringify([dish, 'reply', 'routine']), words: 'Reply, in Routine cases, by Front desk' };
    const TASK = { key: JSON.stringify([dish, 'create_inside', 'routine']), words: 'Create inside, in Routine cases, by Front desk' };
    const asks = await pendingAsks(server);
    expect(asks.map((ask) => ask.ai_automation?.kind?.key).sort()).toEqual([REPLY.key, REPLY.key, REPLY.key, TASK.key].sort());
    expect(asks.map((ask) => ask.ai_automation?.kind)).toEqual(expect.arrayContaining([REPLY, TASK]));
    const ofKind = (key: string): string[] =>
      asks.filter((ask) => ask.ai_automation?.kind?.key === key).map((ask) => ask.ask_id).sort();
    const replies = ofKind(REPLY.key);
    const [task] = ofKind(TASK.key) as [string];

    const approve = makeAiAutomationAsksRpcHandlers(composeAiAutomationAsksApproval({
      block, askDeps: askDepsOf(server), log: service, groupId: () => 'grp-held',
    }))!.handlers['ai_automation.asks.approve'];
    const app = { instance_id: 'webclient-1', client_kind: 'webclient' } as WsClient;
    // With one of another kind among them, none is approved.
    await expect(approve({ ask_ids: [...replies, task] }, app)).rejects.toMatchObject({ code: 'conflict', status: 409 });
    expect((await pendingAsks(server)).map((ask) => ask.ask_id).sort()).toEqual([...replies, task].sort());
    expect(server.sent).toHaveLength(1);

    // The kind's approval: each goes as its own Approve sends it, to its own sender in its own thread, once.
    expect(await approve({ ask_ids: replies }, app)).toEqual({ approved: replies, not_approved: [] });
    await vi.waitFor(() => expect(server.sent).toHaveLength(4));
    expect(server.sent.map((out) => out.threadId).sort()).toEqual(['m-1', 'm-2', 'm-3', 'm-4']);
    // The log keeps them approved, as one group: learning counts it once (§4).
    await vi.waitFor(() => expect(service.actionsOf(dish, 0).filter((action) => action.approved_with !== undefined)
      .map((action) => [action.tool_name, action.outcome, action.approved_with]))
      .toEqual([['case.reply', 'approved', 'grp-held'], ['case.reply', 'approved', 'grp-held'], ['case.reply', 'approved', 'grp-held']]));
    // The task still waits, on its own; approved again, the replies are not there to approve.
    expect((await pendingAsks(server)).map((ask) => ask.ask_id)).toEqual([task]);
    expect(await approve({ ask_ids: replies }, app)).toEqual({ approved: [], not_approved: replies });
    expect(server.sent).toHaveLength(4);
  }, 60_000);
});

describe('D-410 slice 10, part 3, step 3d — the hour\'s batch, through the composed server: its place is Approvals, '
  + 'and nothing links beyond the app (§17.1; D-336)', () => {
  /** A reply of the case's turn through the chat's own gate, with Auto on: switched on through its review before the
   *  email came (`boot({ auto: true })`). */
  const reply = async (server: Awaited<ReturnType<typeof boot>>, id: string) => {
    const turn = server.turnFor(id)!;
    const turn_id = await server.runCaseTurn(turn);
    return server.f.app.chatDeps!.orchestrator.dispatch.dispatchTool({
      session_id: turn.session_id, turn_id, tool_name: 'case.reply', arg_values: { body: 'We open 9 to 1 on Saturdays.' },
      picker_target: 'self', execution_source: turn.automation_source!,
    } as never);
  };

  it('raised by the automation once its hour is up: even with a public address it links nothing, nor does the hour\'s '
    + 'first, which asked on its own; the app lists it with each call\'s case', async () => {
    vi.stubEnv('RECUED_PUBLIC_BASE_URL', 'https://desk.example');
    // The server's clock, which the automation reads: moved on past the hour below, as time would move it.
    const realNow = Date.now;
    let ahead = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => realNow() + ahead);
    const server = await boot({ floor: false, send: true, auto: true, grid: { preset: 'hands_off' }, limits: { per_hour: 1, per_day: 50 } });
    const block = server.f.execution.notificationBlock!;
    const start = Date.now();
    for (const [i, from] of ['ana@shop.example', 'bo@mail.example', 'cy@mail.example', 'dee@mail.example'].entries()) {
      await server.deliver(email(`m-${String(i + 1)}`, from, 'pass', start + i * 1000));
    }
    expect(await reply(server, 'm-1')).toMatchObject({ ok: true });
    // Past its limit: the first of the hour asks at once, and the two after it wait for the hour's one ask.
    for (const id of ['m-2', 'm-3', 'm-4']) expect(await reply(server, id)).toMatchObject({ ok: false, reason: 'awaiting_approval' });
    const batches = async () => (await block.listUnresolvedAsks())
      .filter((ask) => ask.handler_kind === PREFLIGHT_GATHERED_HANDLER_KIND);
    expect(await batches()).toEqual([]);
    // Its hour up, the next email wakes the automation, which asks about its batch.
    ahead = AI_AUTOMATION_PAST_LIMIT_ASK_EVERY_MS + 60_000;
    await server.deliver(email('m-5', 'ed@mail.example', 'pass', Date.now()));
    await vi.waitFor(async () => expect(await batches()).toHaveLength(1), { timeout: 20_000 });
    const [batch] = await batches();
    expect(batch!.options.map((option) => option.id)).toEqual(['release', 'hold']);
    expect(batch!.message.link_url).toBeUndefined();
    const own = (await block.listUnresolvedAsks()).filter((ask) => ask.handler_kind !== PREFLIGHT_GATHERED_HANDLER_KIND);
    expect(own.map((ask) => ask.message.link_url)).toEqual([undefined]);
    const [listed] = (await pendingAsks(server)).filter((ask) => ask.ask_id === batch!.ask_id);
    expect(listed).toMatchObject({ held_batch: { calls: [{ n: 1 }, { n: 2 }] } });
    expect(listed).not.toHaveProperty('link_url');
  }, 90_000);
});
