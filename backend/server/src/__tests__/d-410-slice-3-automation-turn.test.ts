/** D-410 slice 3 — an AI automation's turn in the real Chat loop (§7, §15.1; ruling 14): scripted model decisions,
 *  the real orchestrator, chat store, mail collection and Tier-1 mail handlers.
 *
 *  The turn runs under the source the host filled from the dish. It is offered the automation's own tools; it reads
 *  the case's email, attached, and no other of the owner's mail; every other call is refused at the dispatch, before
 *  any handler; it is a turn of Recued's own words (a `system` row), and it starts fresh: no Chat history. */
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { createStorageGate } from '@recued/storage-gate';
import {
  AI_AUTOMATION_REPLY_TOOL, aiAutomationTurnSource, CHAT_MAIN_TURN_INGREDIENT_SLUG, OWNER_CONTRACT_ID, TIER1_TOOL_DESCRIPTORS,
  type InternalToolRegistry, type ToolEntry,
} from '@recued/contracts';
import {
  AI_AUTOMATION_READY_TO_SEND_LINE, AI_AUTOMATION_REPLY_WORDS, AI_AUTOMATION_TOOL_REFUSED, aiAutomationReminderMessage,
  aiAutomationTurnMessage,
} from '../ai-automation/turn-text.js';
import { wrapRegistryWithAiAutomationTools } from '../ai-automation/case-reply.js';
import type { ChatOrchestratorDeps } from '../chat-orchestrator.js';
import { buildRecord, mailFtsText } from '../collections/mail/mail-collection.js';
import { createCollectionRegistry } from '../collections/registry.js';
import { createCollectionTable } from '../collections/table.js';
import type { Collection } from '../collections/types.js';
import { handleSessionCreate } from '../chat-handler.js';
import { createChatOrchestrator } from '../chat-orchestrator.js';
import { buildChatTier1Handlers, isAiToolPrincipal } from '../chat-tool-handlers.js';
import { createOpAdmissionGate } from '../op-admission-gate.js';
import { createSituationAccess } from '../situations/access.js';
import { createSituationQuery } from '../situations/query.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';
import { createSqliteChatPlanStore } from '../storage/chat-plan-store.js';
import { createContractDefinitionStore } from '../storage/contract-definition-store.js';
import { createContractGrantEntryStore } from '../storage/contract-grant-entry-store.js';
import { createContractStore } from '../storage/contract-store.js';

const NOW = Date.parse('2026-12-02T12:00:00Z');
const TOOLS = ['mail.search', 'mail.read', 'contact.write', 'work.create'] as const;

const fixture = async (opts: {
  /** D-410 slice 4a — the case's fill before the gate, and with it the automation's own tools in the registry. */
  readonly prepare?: NonNullable<ChatOrchestratorDeps['aiAutomationPrepareCall']>;
  /** The model's calls in its first round. Default: the owner's other mail, a search, the owner's contacts, its own tool. */
  readonly calls?: ReadonlyArray<{ tool: string; args: Record<string, unknown> }>;
  /** D-410 part 5c, step 3b — the hold a call its grid asks for is held by, recorded. Absent: none is held. */
  readonly hold?: NonNullable<ChatOrchestratorDeps['holdTier1Write']>;
} = {}) => {
  const db = new Database(':memory:');
  ensureChatSchema(db);
  const chatStore = createChatStore(db);
  const table = createCollectionTable({ db, platform: 'mail', slug: 'work', ftsTextFor: mailFtsText });
  const collection: Collection = {
    platform: 'mail', slug: 'work', gate: createStorageGate({ quota: 1_000_000, reservePct: 0, surface: 'test:mail' }),
    upsert: table.upsert, delete: (id) => table.delete(id) !== null, get: table.get, list: table.list, search: table.search,
    health: () => ({ platform: 'mail', slug: 'work', last_indexed_at: NOW, pending_queue_size: 0, error_count_24h: 0, state: 'idle' }),
    sync: { start: async () => {}, stop: async () => {} }, close: async () => {},
    runRetention: async () => { throw new Error('A turn must not prune mail.'); },
  };
  const registry = createCollectionRegistry();
  registry.register(collection);
  for (const [record_id, from, body] of [
    ['mail:case', 'client@fixture.test', 'Hi, what are your Saturday hours? This is routine.'],
    ['mail:bank', 'alerts@bank.fixture.test', 'Your statement is ready. Balance: 12,400.'],
  ] as const) {
    const { record } = buildRecord({ source_id: record_id, rfc_message_id: `<${record_id}@fixture.test>`, thread_id: record_id,
      subject: 'Hello', from, to: ['owner@fixture.test'], cc: [], direction: 'inbound', folder_or_label: 'INBOX',
      is_read: false, is_flagged: false, has_attachments: false, received_at: NOW - 60_000, body_text: body }, () => NOW);
    table.upsert({ ...record, record_id, body_inline: body });
  }
  // D-410 slice 4a — the situation access production gives the handlers: its sphere fence refuses every read of an
  // automation's source but the email its case holds. Without it, this loop missed that the opening read was refused.
  const access = createSituationAccess({ contracts: createContractStore(db), isVaultUnlocked: () => true,
    query: createSituationQuery({ sources: [], sourceForCollection: () => undefined }) });
  const handlers = buildChatTier1Handlers({ getCollectionRegistry: () => registry, now: () => NOW,
    getSituationAccess: () => access,
    aiAutomationCaseHolds: (automation, ref) => automation.case_id === 'case_1' && ref.slug === 'work' && ref.record_id === 'mail:case',
    getContactStore: () => undefined, getAuditLog: () => undefined, getEnrichmentStore: () => undefined,
    getRecipeStore: () => { throw new Error('No recipe dispatch expected.'); },
    getExecutorConfig: () => { throw new Error('No execution expected.'); }, getExecuteRecipe: () => undefined });
  const catalog: ToolEntry[] = TOOLS.map((name) => ({ ...TIER1_TOOL_DESCRIPTORS[name], tier: 1 }));
  const dispatched: Array<{ name: string; args: Record<string, unknown> }> = [];
  const rawTools: InternalToolRegistry = {
    list: () => catalog, listByTier: (tier) => tier === 1 ? catalog : [],
    getByName: (name) => catalog.find((tool) => tool.name === name) ?? null, subscribeRefresh: () => () => {},
    dispatch: async (name, args, context) => {
      dispatched.push({ name, args: args as Record<string, unknown> });
      if (name === 'work.create') return { ok: true, result: { id: 'work_1' } };
      return handlers[name as 'mail.read' | 'mail.search']!(args, context);
    },
  };
  const tools = opts.prepare === undefined ? rawTools : wrapRegistryWithAiAutomationTools(rawTools, {
    [AI_AUTOMATION_REPLY_TOOL]: async (args) => {
      dispatched.push({ name: 'case.reply', args: args as Record<string, unknown> });
      return { ok: true, result: { sent: true } };
    },
  });
  const packets: Array<Record<string, unknown>> = [];
  let round = 0;
  const selfSignature = { server_kind: 'recued' as const, version: 'test', instance_id: 'd410-turn' };
  const orchestrator = createChatOrchestrator({ chatStore, registry: tools, now: () => NOW, selfSignature, broadcast: { emit() {} },
    ...(opts.prepare !== undefined ? { aiAutomationPrepareCall: opts.prepare } : {}),
    // D-410 part 5c, step 3b — with a hold, the chat's write gate: the plans it keeps, and the hold.
    ...(opts.hold !== undefined ? { holdTier1Write: opts.hold, planApprovalStore: createSqliteChatPlanStore(db, undefined, () => NOW) } : {}),
    executeAiCall: async (manifest, input) => {
      if (manifest.slug !== CHAT_MAIN_TURN_INGREDIENT_SLUG) {
        return { body: { intent: 'Work the case', constraints: [], pending: [], findings: [], completed: [] } };
      }
      packets.push({ ...JSON.parse(String(input['llm.prompt'])), system: input['llm.system_prompt'] });
      // The model tries the owner's other mail, a search, the owner's contacts, and its own tool.
      const calls = round++ === 0 ? opts.calls ?? [
        { tool: 'mail.read', args: { slug: 'work', record_id: 'mail:bank' } },
        { tool: 'mail.search', args: { query: 'statement' } },
        { tool: 'contact.write', args: { email: 'client@fixture.test', name: 'Client' } },
        { tool: 'work.create', args: { kind: 'task', title: 'Answer the Saturday hours question' } },
      ] : [];
      return { body: { response: calls.length > 0 ? 'Working the case.' : 'They ask about Saturday hours. Draft: we open 9 to 1.', events: [], tool_calls: calls } };
    },
  });
  const chatDeps = { store: chatStore, orchestrator, selfSignature };
  const opened = await handleSessionCreate(chatDeps, { title: 'Hello' });
  return { db, chatStore, orchestrator, opened, dispatched, packets };
};

describe('D-410 slice 3 — an AI automation\'s turn, in the real Chat loop', () => {
  it('reads its own email only, is offered its own tools only, and every other call is refused before it runs', async () => {
    const f = await fixture();
    try {
      // The thread's Chat already holds the owner's own words: the automation's turn does not read them.
      await f.chatStore.appendMessage({ id: 'owner-1', session_id: f.opened.session_id, role: 'user',
        content: 'Note to self: the bank PIN reminder is in the drawer.', target_server: 'self',
        picker_at_send: { display_name: 'Recued', signature: { server_kind: 'recued', version: 'test', instance_id: 'x' } },
        model_used: { provider: 'test', model_id: 'test' }, execution_source: { channel: 'chat', actor: 'user_self', chat_session_id: f.opened.session_id, user_id: 'owner' },
        ts: NOW - 120_000 });
      const source = aiAutomationTurnSource({ dish_id: 'dsh_desk', recipe_id: 'front-desk', case_id: 'case_1', incident_rank: 'normal',
        settings: { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'free_pool' } });
      await f.orchestrator.runTurn({
        // The message names the owner's other email, so the id has evidence and only the automation's own gate stands
        // between the model and it.
        session_id: f.opened.session_id, message: '[AI automation case case_1] A new email from this case\'s sender was handed to this automation. (Not this one: mail:bank.)',
        picker_state: { current: 'self' }, mail_refs: [{ slug: 'work', record_id: 'mail:case', from: 'client@fixture.test', subject: 'Hello' }],
        automation_source: source,
      });

      const first = f.packets[0]!;
      // Offered: its own tool alone.
      expect((first.available_tools as Array<{ recipe_slug?: string; name?: string }>).map((tool) => tool.recipe_slug ?? tool.name)).toEqual(['work.create']);
      // Its email was read for it before its first round; the owner's Chat words never reach it.
      const prior = first.prior_tool_calls as Array<{ tool_name: string; args: Record<string, unknown>; status: string; result?: unknown }>;
      expect(prior.filter((call) => call.tool_name === 'mail.read').map((call) => [call.args.record_id, call.status])).toEqual([['mail:case', 'ok']]);
      // ⚠ `ok` is the dispatch's status, and a refused read reports it too: the model saw the email's words.
      const opened = JSON.stringify(prior.find((call) => call.tool_name === 'mail.read')?.result);
      expect(opened).toContain('what are your Saturday hours?');
      expect(opened).not.toContain('permission refusal');
      // ⛔ What it writes goes to a stranger: it gets no address of the app's, and is told to name an email in words (2026-12-25).
      expect(opened).not.toMatch(/source_url|#data\/|Markdown|a link/u);
      expect(opened).toContain('An email by its sender and day');
      expect(JSON.stringify(f.packets)).not.toContain('bank PIN');

      // Dispatched: the attached read and its own tool; the bank mail, the search and the contact write never ran.
      expect(f.dispatched.map((call) => `${call.name} ${String(call.args.record_id ?? call.args.title ?? '')}`))
        .toEqual(['mail.read mail:case', 'work.create Answer the Saturday hours question']);
      expect(JSON.stringify(f.packets)).not.toContain('12,400');
      const refused = (f.packets[1]!.prior_tool_calls as Array<{ tool_name: string; args: Record<string, unknown>; status: string; result?: unknown; error?: unknown }>)
        .filter((call) => ['mail.search', 'contact.write'].includes(call.tool_name) || call.args.record_id === 'mail:bank');
      expect(refused).toHaveLength(3);
      for (const call of refused) expect(JSON.stringify(call)).toContain(AI_AUTOMATION_TOOL_REFUSED);

      // The turn is Recued's words, never the owner's: a `system` row, and every row of the turn is out of the owner's
      // recall (D-213), where the owner's own message in the same Chat stays in it.
      const rows = await f.chatStore.listMessages(f.opened.session_id);
      const turnRow = rows.find((row) => row.content.startsWith('[AI automation case case_1]'));
      expect(turnRow?.role).toBe('system');
      const recall = f.db.prepare('SELECT message_id AS id, role, recall_eligibility FROM chat_messages WHERE session_id = ? ORDER BY ts')
        .all(f.opened.session_id) as Array<{ id: string; role: string; recall_eligibility: string }>;
      expect(recall.find((row) => row.id === 'owner-1')?.recall_eligibility).toBe('chat:owner_authenticated');
      const turnRows = recall.filter((row) => row.id !== 'owner-1');
      expect(turnRows.length).toBeGreaterThanOrEqual(2);
      expect(new Set(turnRows.map((row) => row.recall_eligibility))).toEqual(new Set(['ineligible']));
    } finally {
      f.db.close();
    }
  });

  it('D-410 slice 4a — is offered the case\'s reply, text only; its call reaches the case with the turn\'s email, never the model\'s', async () => {
    const asked: Array<{ args: unknown; attached: unknown }> = [];
    const f = await fixture({
      prepare: async ({ tool_name, args, attached }) => {
        if (tool_name !== 'case.reply') return undefined;
        asked.push({ args, attached });
        return { ok: false, reason: 'classification_blocked', detail: AI_AUTOMATION_REPLY_WORDS.answered };
      },
      calls: [{ tool: 'case.reply', args: { body: 'We open 9 to 1.', to: 'owner@fixture.test' } }],
    });
    try {
      const source = aiAutomationTurnSource({ dish_id: 'dsh_desk', recipe_id: 'front-desk', case_id: 'case_1', incident_rank: 'normal',
        settings: { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'free_pool' } });
      await f.orchestrator.runTurn({
        session_id: f.opened.session_id, message: '[AI automation case case_1] A new email from this case\'s sender was handed to this automation.',
        picker_state: { current: 'self' }, mail_refs: [{ slug: 'work', record_id: 'mail:case', from: 'client@fixture.test', subject: 'Hello' }],
        automation_source: source,
      });
      const offered = f.packets[0]!.available_tools as Array<{ recipe_slug: string; args_schema?: { properties?: object } }>;
      expect(offered.map((tool) => tool.recipe_slug)).toEqual(['work.create', 'case.reply']);
      expect(Object.keys(offered[1]!.args_schema!.properties!)).toEqual(['body']);
      // The case is asked with the email the host attached; the model's `to` (an address it read, the email's To) is
      // the case's to overwrite.
      expect(asked).toEqual([{ args: { body: 'We open 9 to 1.', to: 'owner@fixture.test' }, attached: [{ slug: 'work', record_id: 'mail:case' }] }]);
      // Refused before anything was asked or sent, in the words the model reads.
      expect(f.dispatched.filter((call) => call.name === 'case.reply')).toEqual([]);
      expect(JSON.stringify(f.packets[1]!.prior_tool_calls)).toContain(AI_AUTOMATION_REPLY_WORDS.answered);

      // The owner's own turn in the same Chat is not offered it.
      await f.orchestrator.runTurn({ session_id: f.opened.session_id, message: 'What did the client ask?', picker_state: { current: 'self' } });
      const owner = f.packets.at(-1)!.available_tools as Array<{ recipe_slug: string }>;
      expect(owner.map((tool) => tool.recipe_slug)).toContain('work.create');
      expect(owner.map((tool) => tool.recipe_slug)).not.toContain('case.reply');
    } finally {
      f.db.close();
    }
  });

  it('D-410 part 5c, step 3b — a call its case raises to a floor is decided at that rank: under Hands-off, a change at rank 3 runs in a Normal case and asks in an Important one', async () => {
    const run = async (incident_at_least?: 'important') => {
      const held: Array<{ tool: string; rows: unknown }> = [];
      const f = await fixture({
        hold: async (call) => { held.push({ tool: call.tool, rows: call.ai_automation_rows }); return { held: true }; },
        prepare: async ({ tool_name }) => (tool_name !== 'case.reply' ? undefined : {
          ok: true, args: { body: 'We moved it.' }, terms: [{ term: 'change_record', record: { from: [{ arg: 'body' }] } }], settles: 'x',
          ...(incident_at_least !== undefined ? { incident_at_least } : {}),
        }),
        calls: [{ tool: 'case.reply', args: { body: 'We moved it.' } }],
      });
      try {
        const source = aiAutomationTurnSource({ dish_id: 'dsh_desk', recipe_id: 'front-desk', case_id: 'case_1', incident_rank: 'normal',
          settings: { switched_over: true, grid: { preset: 'hands_off' }, model_source_id: 'free_pool' } });
        await f.orchestrator.runTurn({
          session_id: f.opened.session_id, message: '[AI automation case case_1] A new email from this case\'s sender was handed to this automation.',
          picker_state: { current: 'self' }, mail_refs: [{ slug: 'work', record_id: 'mail:case', from: 'client@fixture.test', subject: 'Hello' }],
          // Out of rehearsal, so the cell decides.
          automation_source: { ...source, ai_automation: { ...source.ai_automation, auto_on: true } },
        });
        return { ran: f.dispatched.filter((call) => call.name === 'case.reply').length, held };
      } finally {
        f.db.close();
      }
    };
    expect(await run()).toEqual({ ran: 1, held: [] });
    const floor = await run('important');
    expect(floor.ran).toBe(0);
    // Held, its ask naming the rank it was decided at.
    expect(floor.held).toEqual([{ tool: 'case.reply', rows: expect.arrayContaining([expect.objectContaining({ value: expect.stringContaining('Important') })]) }]);
  });

  it('D-410 slice 6 — is offered the case\'s lookup only when its reach allows one, naming those alone; the owner never', async () => {
    const f = await fixture({ prepare: async () => undefined, calls: [] });
    try {
      const offeredTo = async (reach?: object, knowledge?: { memory_ids: string[] }) => {
        await f.orchestrator.runTurn({
          session_id: f.opened.session_id, message: '[AI automation case case_1] A new email from this case\'s sender was handed to this automation.',
          picker_state: { current: 'self' }, mail_refs: [{ slug: 'work', record_id: 'mail:case', from: 'client@fixture.test', subject: 'Hello' }],
          automation_source: aiAutomationTurnSource({ dish_id: 'dsh_desk', recipe_id: 'front-desk', case_id: 'case_1', incident_rank: 'normal',
            settings: {
              switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'free_pool', ...(reach !== undefined ? { reach } : {}),
              ...(knowledge !== undefined ? { knowledge } : {}),
            },
            sender_check: 'pass' }),
        });
        return f.packets.at(-1)!.available_tools as Array<{ recipe_slug: string; args_schema?: { properties?: Record<string, { enum?: string[] }> } }>;
      };
      expect((await offeredTo()).map((tool) => tool.recipe_slug)).toEqual(['work.create', 'case.reply']);
      const offered = await offeredTo({ lookups: ['recued-core/shopify.order.search'] });
      expect(offered.map((tool) => tool.recipe_slug)).toEqual(['work.create', 'case.reply', 'case.lookup']);
      expect(offered.find((tool) => tool.recipe_slug === 'case.lookup')!.args_schema!.properties!.lookup!.enum).toEqual(['shopify_orders']);
      // D-410 slice 7, part 2 — and the owner's notes, when its automation has some (ruling 26).
      expect((await offeredTo(undefined, { memory_ids: ['m-hours'] })).map((tool) => tool.recipe_slug))
        .toEqual(['work.create', 'case.reply', 'case.notes']);
      await f.orchestrator.runTurn({ session_id: f.opened.session_id, message: 'What did the client ask?', picker_state: { current: 'self' } });
      expect((f.packets.at(-1)!.available_tools as Array<{ recipe_slug: string }>).map((tool) => tool.recipe_slug)).not.toContain('case.lookup');
      expect((f.packets.at(-1)!.available_tools as Array<{ recipe_slug: string }>).map((tool) => tool.recipe_slug)).not.toContain('case.notes');
    } finally {
      f.db.close();
    }
  });

  it('the chat\'s write gate takes the turn as the owner\'s own dish\'s, by how the host built it, never a bare system source or one under a contract', () => {
    // The gate a server composes (`wire-execute-deps.ts`), with no grants. It calls no reactive system source the
    // owner's, so asking it whether the turn is refused the turn's work.create at its own check until slice 4a's log
    // step, behind a stub here that said yes.
    const contractStore = createContractStore(new Database(':memory:'));
    const gate = createOpAdmissionGate({
      grantEntryStore: createContractGrantEntryStore(contractStore), definitionStore: createContractDefinitionStore(contractStore),
    });
    const turn = aiAutomationTurnSource({ dish_id: 'dsh_desk', recipe_id: 'front-desk', case_id: 'case_1', incident_rank: 'normal',
      settings: { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'free_pool' } });
    expect(gate.isOwnerGoverned(turn)).toBe(false);
    expect(isAiToolPrincipal(gate, turn)).toBe(true);
    // Under a contract, a door's or one spelling the owner's own, it is not the owner's.
    expect(isAiToolPrincipal(gate, { ...turn, contract_id: 'ctr_door' })).toBe(false);
    expect(isAiToolPrincipal(gate, { ...turn, contract_id: OWNER_CONTRACT_ID })).toBe(false);
    // A recipe's own reactive run is no AI's turn: its writes go through its steps' gate, never the chat's tools.
    expect(isAiToolPrincipal(gate, { channel: 'reactive', actor: 'system', event_kind: 'data.mail.created', source_recipe: 'front-desk' })).toBe(false);
  });
});

describe('D-410 slice 11 — every reply written ready to send (driven live: a complaint\'s draft signed "[Owner]")', () => {
  const facts = { case_id: 'case_1', rank: 'routine' as const, unrated: false, floors: [], sender_is_contact: false, other_cases: [] };
  it('the case\'s turn says so, a draft for the owner and a reply alike, and so does a reminder\'s; it names no placeholder', () => {
    for (const message of [aiAutomationTurnMessage(facts), aiAutomationTurnMessage({ ...facts, held: true }),
      aiAutomationReminderMessage({ case_id: 'case_1', rank: 'routine' })]) {
      expect(message.split('\n').at(-1)).toBe(AI_AUTOMATION_READY_TO_SEND_LINE);
    }
    expect(AI_AUTOMATION_READY_TO_SEND_LINE).toBe('Write each reply ready to send as it is: end it with a short sign-off and'
      + ' no name, and leave nothing in brackets for someone to fill in.');
    expect(AI_AUTOMATION_READY_TO_SEND_LINE).not.toMatch(/\[[A-Za-z]/u);
  });
});

