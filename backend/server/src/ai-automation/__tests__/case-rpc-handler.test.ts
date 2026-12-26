/** D-410 slice 4a, part 1's sixth step — the owner's controls on an AI automation's case over rpc (ruling 15, §7):
 *  who may use them, what they take, and what a case that is not there answers. The service behind them is
 *  `ai-automation-service.test.ts`'s; here it is a double that records what reached it, so each refusal is shown to
 *  reach nothing. Slice 4b adds the automation's log, read a page at a time, its What it does, and each automation's
 *  line on the Set up page; ruling 17, what a change would let an automation's records start. Slice 7, part 3 adds its
 *  learned rules, read for its page and for Contracts, and End rule. Slice 10, part 4: Auto, its review, its switch and
 *  Turn off Auto; and what its limits follow, for its settings. */
import {
  AI_AUTOMATION_AUTO_NOT_SWITCHED_OVER, AI_AUTOMATION_AUTO_REVIEW_MOVED,
  AI_AUTOMATION_RECORD_START_CHANGES, RpcError, SERVER_RPC_METHODS,
  type AiAutomationAutoReview, type AiAutomationAutoTurnedOff,
  type AiAutomationBookingTypes, type AiAutomationCaseView, type AiAutomationKnowledgeRead, type AiAutomationLearnedList, type AiAutomationLogPage,
  type AiAutomationPresetCounts, type AiAutomationPriceSet,
  type AiAutomationPriceSourceDraft,
  type AiAutomationPriceTry, type AiAutomationRecordStartsPreview, type AiAutomationSetup, type AiAutomationWhatItDoes,
  type AiAutomationWaitingList,
  // Slice 10, part 4 — what its limits follow, and the messages its Notify first cells wait for.
  type AiAutomationLimitsHistory, type AiAutomationDayMessages,
  // Slice 12b, its fourth part — the mailboxes its invoice reminders may go from.
  type AiAutomationReminderMailboxes,
  // Slice 12e, its fifth part — a tenant's request done, and what an automation's tenants' setting offers.
  type AiAutomationTenantRequestDoneResult, type AiAutomationTenantRequestsOffers,
} from '@recued/contracts';
import { describe, expect, it, vi } from 'vitest';

import {
  AI_AUTOMATION_CASE_GONE, AI_AUTOMATION_CASE_NOT_A_REQUEST, AI_AUTOMATION_GONE, makeAiAutomationCaseRpcHandlers,
  type AiAutomationCaseControls,
} from '../case-rpc-handler.js';
import type { WsClient } from '../../ws-server.js';

const OWNER = { instance_id: 'webclient-1', client_kind: 'webclient' } as WsClient;

const VIEW = {
  case_id: 'case_1', automation_id: 'dsh_desk', chat_session_id: 'chat-1', rank: 'normal',
  life: { state: 'open', handed_over: true, closed: false }, variables: {}, actions: [], created_at: 1, updated_at: 2,
} as unknown as AiAutomationCaseView;

/** Slice 4b — a What it does, as the service words it. */
const WHAT: AiAutomationWhatItDoes = {
  automation_id: 'dsh_desk', name: 'Front desk',
  sections: [{ key: 'reads', title: 'What it reads', lines: [{ key: 'source', text: 'It works each new email to shop@example.com as a case.' }] }],
};

/** Slice 4b — the Set up page's lines, as the service makes them. */
const SETUP: AiAutomationSetup = {
  automations: [{
    recipe_id: 'front-desk', automation_id: 'dsh_desk', name: 'Front desk', state: 'done',
    text: '“Front desk” is switched on, in rehearsal.', gaps: [],
  }],
};

/** Ruling 17 — what a change would add, as the service answers it. */
const PREVIEW: AiAutomationRecordStartsPreview = {
  automations: [{
    automation_id: 'dsh_desk', name: 'Front desk', kinds: ['task'], deeper: false,
    recipes: [{ trigger_id: 'trg_1', name: 'Follow up', kinds: ['task'], gained: 'starts', preapprovals: [] }],
  }],
};

/** Slice 7, part 3 — the learned rules, as the service words them. */
const LEARNED: AiAutomationLearnedList = {
  rules: [{
    automation_id: 'dsh_desk', automation_name: 'Front desk', key_hash: 'a'.repeat(64), what: 'Replies to ana@example.com',
    where: 'Reply, in Routine cases', learned_at: 1, lapses_at: 2, rehearsal: true, taught_by: [],
  }],
};

/** Slice 9 — what each preset would have done, as the service counts it. */
const PRESETS: AiAutomationPresetCounts = { read: 3, total: 3, more: false, on_its_own: { balanced: 2, cautious: 0, hands_off: 3 } };
const HISTORY: AiAutomationLimitsHistory = { busiest_hour: 4, busiest_day: 30 };
const MESSAGES: AiAutomationDayMessages = {
  your_day: { on: true, reaches: true, time: '07:30', brings: ['agenda', 'coming_up'] }, close_the_day: null,
};
/** Slice 9, part 3 — what it knows and reads, as the service answers it. */
const KNOWS: AiAutomationKnowledgeRead = {
  notes: [{ memory_id: 'umem_hours', title: 'Opening hours' }], gone: [], others: [],
  lookups: [{ op_id: 'recued-core/shopify.order.search', finds: 'their Shopify orders', app: 'Shopify', installed: true }],
};

/** Slice 10 — what waits to go, as the service lists it. */
const WAITING: AiAutomationWaitingList = {
  items: [{
    hold_run_id: 'run-1', state: 'waiting', goes_at: 3, automation_id: 'dsh_desk', automation_name: 'Front desk',
    case_id: 'case_1', chat_session_id: 'chat-1', case_name: 'Saturday hours', what: 'Reply to an email', notice_ask_id: 'ask-1',
  }],
};

/** Part 5c, step 4a — what a booking app can book, as the service answers it. */
const BOOKS: AiAutomationBookingTypes = { app: 'calcom', types: [{ id: '7', name: 'Cut and colour' }] };

/** Slice 12b, its fourth part — the mailboxes an automation's invoice reminders may go from, as the server reads them. */
const MAILBOXES: AiAutomationReminderMailboxes = {
  mailboxes: [{ slug: 'gmail', address: 'shop@example.com' }, { slug: 'outbox', address: 'outbox@example.com', held: 'cannot_send' }],
};
const DIGEST = 'a'.repeat(64);
const REVIEW: AiAutomationAutoReview = {
  automation_id: 'dsh_desk', switched_over: true, grid: 'balanced',
  rehearsal: { read: 0, total: 0, more: false, on_its_own: 0 }, columns: [], learned: [],
  limits: { per_hour: 10, per_day: 50 }, review_digest: DIGEST,
};
type SwitchOn = { readonly on_at: number } | { readonly refused: 'not_switched_over' | 'moved' | 'unwritable' } | null;

/** Slice 12e, its fifth part — what an automation's tenants' setting offers, as the service answers it. */
const TENANT_OFFERS: AiAutomationTenantRequestsOffers = {
  rental_book: 'installed', mailboxes: [{ slug: 'gmail-main', address: 'me@business.test' }],
};

/** Part 5e — a try, as the service answers it. */
const TRIED: AiAutomationPriceTry = { inputs: { sender: 'ana@shop.example' }, problems: [] };

const controls = (found = true) => {
  const cases = {
    caseView: vi.fn(async () => (found ? VIEW : null)),
    takeOver: vi.fn(async () => (found ? { case: VIEW, withdrawn: 1, drafts: 1, dropped: 0 } : null)),
    handBack: vi.fn(async () => (found ? { case: VIEW, working_newest: true } : null)),
    casesPage: vi.fn(() => ({ cases: [] })),
    caseHistory: vi.fn(() => null),
    liveCases: vi.fn(),
    explainMail: vi.fn(),
    alternatives: vi.fn(),
    logPage: vi.fn((): AiAutomationLogPage => ({ entries: [] })),
    whatItDoes: vi.fn(async () => (found ? WHAT : null)),
    setup: vi.fn(async (): Promise<AiAutomationSetup> => SETUP),
    recordStartsPreview: vi.fn(async (): Promise<AiAutomationRecordStartsPreview> => PREVIEW),
    // Part 5e — a price source's try, and its keeping.
    tryPriceSource: vi.fn(async (): Promise<AiAutomationPriceTry | null> => (found ? TRIED : null)),
    setPriceSource: vi.fn(async (): Promise<AiAutomationPriceSet | null> => (found ? { kept: false, price_source: null } : null)),
    // Slice 7, part 3 — its learned rules, and End rule.
    learnedRules: vi.fn(async (): Promise<AiAutomationLearnedList> => LEARNED),
    wrongCall: vi.fn(() => found ? { corrected_at: 123, ended: 1 } : null),
    endLearnedRule: vi.fn(() => ({ ended: found })),
    // Slice 9 — what each preset would have done.
    rehearsalPresets: vi.fn((): AiAutomationPresetCounts | null => (found ? PRESETS : null)),
    // Slice 9, part 3 — what it knows and reads.
    knowledgeRead: vi.fn(async (): Promise<AiAutomationKnowledgeRead | null> => (found ? KNOWS : null)),
    // Slice 10 — what waits to go, for Today.
    waitingList: vi.fn(async (): Promise<AiAutomationWaitingList> => WAITING),
    // Part 5c, step 4a — what a booking app can book.
    bookingTypes: vi.fn(async (): Promise<AiAutomationBookingTypes | null> => (found ? BOOKS : null)),
    // Slice 10, part 4 — Auto: its review, its switch, and Turn off Auto.
    autoReview: vi.fn(async (): Promise<AiAutomationAutoReview | null> => (found ? REVIEW : null)),
    switchAutoOn: vi.fn(async (): Promise<SwitchOn> => (found ? { on_at: 5 } : null)),
    turnAutoOff: vi.fn((): AiAutomationAutoTurnedOff | 'unwritable' | null => (found ? { turned_off: true, rules_ended: 2 } : null)),
    // …and what its limits follow.
    limitsHistory: vi.fn((): AiAutomationLimitsHistory | null => (found ? HISTORY : null)),
    // …and the messages its Notify first cells wait for: the owner's, whatever automation asks.
    dayMessages: vi.fn(async (): Promise<AiAutomationDayMessages> => MESSAGES),
    // Slice 12b, its fourth part — the mailboxes its invoice reminders may go from.
    reminderMailboxes: vi.fn((): AiAutomationReminderMailboxes | null | 'unavailable' => (found ? MAILBOXES : null)),
    // Slice 12e, its fifth part — a tenant's request done, and what its tenants' setting offers.
    requestDone: vi.fn(async (): Promise<AiAutomationTenantRequestDoneResult | null | 'not_a_request'> =>
      (found ? { case: VIEW } : null)),
    tenantRequestsOffers: vi.fn((): AiAutomationTenantRequestsOffers | null | 'unavailable' => (found ? TENANT_OFFERS : null)),
  } satisfies AiAutomationCaseControls;
  return { cases, handlers: makeAiAutomationCaseRpcHandlers(cases)!.handlers };
};

const refusal = async (promise: Promise<unknown>): Promise<{ code: string; message: string; status?: number }> => {
  const error = await promise.then(() => undefined, (thrown: unknown) => thrown);
  expect(error).toBeInstanceOf(RpcError);
  const { code, message, status } = error as RpcError;
  return { code, message, ...(status !== undefined ? { status } : {}) };
};

describe('D-410 slice 4a — a case\'s controls over rpc (ruling 15)', () => {
  it('serves the methods the registry names, and none without an AI automation to serve them', () => {
    expect(makeAiAutomationCaseRpcHandlers(undefined)).toBeUndefined();
    const slice = makeAiAutomationCaseRpcHandlers(controls().cases)!;
    expect(slice.methods).toEqual([
      'ai_automation.case.get', 'ai_automation.case.take_over', 'ai_automation.case.hand_back', 'ai_automation.log.list',
      'ai_automation.cases.list', 'ai_automation.case.history',
      'ai_automation.cases.live', 'ai_automation.case.explain_mail', 'ai_automation.case.alternatives',
      'ai_automation.playbook.results',
      'ai_automation.playbooks.list', 'ai_automation.playbooks.save', 'ai_automation.playbook.versions', 'ai_automation.playbook.draft',
      'ai_automation.case.change_reminder',
      'ai_automation.cases.attention', 'ai_automation.case.offer',
      'ai_automation.what_it_does', 'ai_automation.setup', 'ai_automation.record_starts.preview',
      'ai_automation.price_source.try', 'ai_automation.price_source.set',
      'ai_automation.learned.list', 'ai_automation.learned.end', 'ai_automation.action.wrong_call', 'ai_automation.rehearsal.presets',
      'ai_automation.knowledge.read', 'ai_automation.waiting.list', 'ai_automation.booking.types', 'ai_automation.template.suggest',
      'ai_automation.auto.review', 'ai_automation.auto.switch_on', 'ai_automation.auto.turn_off',
      'ai_automation.limits.history', 'ai_automation.notify_first.messages', 'ai_automation.invoice_reminders.mailboxes',
      'ai_automation.case.visit_cancelled', 'ai_automation.case.done', 'ai_automation.tenant_requests.offers',
    ]);
    for (const method of slice.methods) expect(SERVER_RPC_METHODS).toContain(method);
  });

  it('serves only a paired webclient: the Bridge, the CLI and an unpaired client reach nothing', async () => {
    const { cases, handlers } = controls();
    const strangers = [
      { instance_id: 'bridge-1', client_kind: 'bridge' },
      { instance_id: 'cli-1', client_kind: 'cli' },
      { client_kind: 'webclient' },
      {},
    ] as unknown as WsClient[];
    for (const client of strangers) {
      expect((await refusal(handlers['ai_automation.cases.list']({ automation_id: 'desk' }, client))).code).toBe('unauthorized');
      expect((await refusal(handlers['ai_automation.case.history']({ automation_id: 'desk', case_id: 'case_1' }, client))).code).toBe('unauthorized');
      expect(await refusal(handlers['ai_automation.case.get']({ case_id: 'case_1' }, client)))
        .toEqual({ code: 'unauthorized', message: 'A case is worked from a paired webclient.', status: 401 });
      for (const name of ['ai_automation.cases.live', 'ai_automation.case.explain_mail', 'ai_automation.case.alternatives', 'ai_automation.cases.attention', 'ai_automation.playbook.results', 'ai_automation.playbooks.list', 'ai_automation.playbooks.save', 'ai_automation.playbook.versions', 'ai_automation.playbook.draft', 'ai_automation.case.offer','ai_automation.case.change_reminder'] as const) {
        expect((await refusal(handlers[name]({
          automation_id: 'desk', case_id: 'case_1', conflict_id: 'last', slug: 'work', record_id: 'message',
        } as never, client))).code).toBe('unauthorized');
      }
      expect((await refusal(handlers['ai_automation.case.take_over']({ case_id: 'case_1' }, client))).code).toBe('unauthorized');
      expect((await refusal(handlers['ai_automation.case.hand_back']({ case_id: 'case_1' }, client))).code).toBe('unauthorized');
    }
    expect(cases.caseView).not.toHaveBeenCalled();
    expect(cases.takeOver).not.toHaveBeenCalled();
    expect(cases.handBack).not.toHaveBeenCalled();
  });

  it('requires a complete typed cursor before reading more cases or history', async () => {
    const { cases, handlers } = controls();
    const automation_id = 'dsh_desk';
    const case_id = 'case_1';
    expect((await refusal(handlers['ai_automation.cases.list']({ automation_id, cursor: { case_id, updated_at: -1 } }, OWNER))).code)
      .toBe('bad_request');
    expect((await refusal(handlers['ai_automation.case.history']({ automation_id, case_id, cursor: { at: 4, position: 0.5 } }, OWNER))).code)
      .toBe('bad_request');
    expect((await refusal(handlers['ai_automation.cases.live']({ automation_id, cursor: { case_id, updated_at: 5 } }, OWNER))).code)
      .toBe('bad_request');
    expect((await refusal(handlers['ai_automation.case.alternatives']({
      automation_id, case_id, conflict_id: 'last', reviewed: 'x'.repeat(1001),
    }, OWNER))).code).toBe('bad_request');
    expect(cases.liveCases).not.toHaveBeenCalled();
    expect(cases.alternatives).not.toHaveBeenCalled();
    expect(cases.casesPage).not.toHaveBeenCalled();
    expect(cases.caseHistory).not.toHaveBeenCalled();
  });

  it('reads a case by its id or by its Chat, one of the two; a case that is not there reads as null', async () => {
    const { cases, handlers } = controls();
    expect(await handlers['ai_automation.case.get']({ case_id: 'case_1' }, OWNER)).toBe(VIEW);
    expect(await handlers['ai_automation.case.get']({ chat_session_id: 'chat-1' }, OWNER)).toBe(VIEW);
    expect(cases.caseView.mock.calls).toEqual([[{ case_id: 'case_1' }], [{ chat_session_id: 'chat-1' }]]);
    expect(await controls(false).handlers['ai_automation.case.get']({ case_id: 'case_gone' }, OWNER)).toBeNull();
  });

  it('refuses what is not one case named once, by text, with only its own fields; nothing reaches the case', async () => {
    const { cases, handlers } = controls();
    const bad: Array<[unknown, string]> = [
      [null, 'Provide the case.'],
      [[], 'Provide the case.'],
      ['case_1', 'Provide the case.'],
      [{}, 'Name the case by its id or by its Chat, one of the two.'],
      [{ case_id: 'case_1', chat_session_id: 'chat-1' }, 'Name the case by its id or by its Chat, one of the two.'],
      [{ case_id: 7 }, 'Provide the case\'s id.'],
      [{ case_id: '' }, 'Provide the case\'s id.'],
      [{ case_id: 'case_1\n' }, 'Provide the case\'s id.'],
      [{ case_id: 'c'.repeat(257) }, 'Provide the case\'s id.'],
      [{ chat_session_id: '\u007f' }, 'Provide the case\'s Chat.'],
      [{ case_id: 'case_1', dish_id: 'dsh_desk' }, 'Unknown field: dish_id.'],
    ];
    for (const [args, message] of bad) {
      expect(await refusal(handlers['ai_automation.case.get'](args as never, OWNER)))
        .toEqual({ code: 'bad_request', message, status: 400 });
    }
    // Taking over and handing back name the case by its id alone.
    expect((await refusal(handlers['ai_automation.case.take_over']({ chat_session_id: 'chat-1' } as never, OWNER))).message)
      .toBe('Unknown field: chat_session_id.');
    expect((await refusal(handlers['ai_automation.case.hand_back']({} as never, OWNER))).message).toBe('Provide the case\'s id.');
    // The longest id there may be is still one.
    expect(await handlers['ai_automation.case.get']({ case_id: 'c'.repeat(256) }, OWNER)).toBe(VIEW);
    expect(cases.caseView).toHaveBeenCalledTimes(1);
    expect(cases.takeOver).not.toHaveBeenCalled();
    expect(cases.handBack).not.toHaveBeenCalled();
  });

  it('takes a case over and hands it back by its id; one that is not there is not found, in Recued\'s words', async () => {
    const { cases, handlers } = controls();
    expect(await handlers['ai_automation.case.take_over']({ case_id: 'case_1' }, OWNER))
      .toEqual({ case: VIEW, withdrawn: 1, drafts: 1, dropped: 0 });
    expect(await handlers['ai_automation.case.hand_back']({ case_id: 'case_1' }, OWNER)).toEqual({ case: VIEW, working_newest: true });
    expect(cases.takeOver).toHaveBeenCalledWith('case_1');
    expect(cases.handBack).toHaveBeenCalledWith('case_1');
    const gone = controls(false).handlers;
    for (const method of ['ai_automation.case.take_over', 'ai_automation.case.hand_back'] as const) {
      expect(await refusal(gone[method]({ case_id: 'case_gone' }, OWNER)))
        .toEqual({ code: 'not_found', message: AI_AUTOMATION_CASE_GONE, status: 404 });
    }
  });
});

describe('D-410 slice 4b — an AI automation\'s log over rpc (§17.1)', () => {
  it('serves only a paired webclient; the Bridge, the CLI and an unpaired client reach nothing', async () => {
    const { cases, handlers } = controls();
    const strangers = [
      { instance_id: 'bridge-1', client_kind: 'bridge' }, { instance_id: 'cli-1', client_kind: 'cli' }, { client_kind: 'webclient' }, {},
    ] as unknown as WsClient[];
    for (const client of strangers) {
      expect(await refusal(handlers['ai_automation.log.list']({ automation_id: 'dsh_desk' }, client)))
        .toEqual({ code: 'unauthorized', message: 'An AI automation\'s log is read from a paired webclient.', status: 401 });
    }
    expect(cases.logPage).not.toHaveBeenCalled();
  });

  it('reads an automation\'s log by its id, and the next page from where the last ended', async () => {
    const { cases, handlers } = controls();
    expect(await handlers['ai_automation.log.list']({ automation_id: 'dsh_desk' }, OWNER)).toEqual({ entries: [] });
    const cursor = { decided_at: 1_800_000_000_000, action_id: 'act_1' };
    await handlers['ai_automation.log.list']({ automation_id: 'dsh_desk', cursor }, OWNER);
    expect(cases.logPage.mock.calls).toEqual([[{ automation_id: 'dsh_desk' }], [{ automation_id: 'dsh_desk', cursor }]]);
  });

  it('D-410 slice 10 — only what a digest counted of it, when asked, on each page; a count that is not one is refused, and '
    + 'nothing reaches the log', async () => {
    const { cases, handlers } = controls();
    const counted = { kind: 'refused', span: 'week', at: 1_800_000_000_000 } as const;
    const cursor = { decided_at: 1_800_000_000_000, action_id: 'act_1' };
    await handlers['ai_automation.log.list']({ automation_id: 'dsh_desk', counted }, OWNER);
    await handlers['ai_automation.log.list']({ automation_id: 'dsh_desk', counted: { ...counted, kind: 'on_its_own', span: 'day' }, cursor }, OWNER);
    expect(cases.logPage.mock.calls).toEqual([[{ automation_id: 'dsh_desk', counted }],
      [{ automation_id: 'dsh_desk', counted: { kind: 'on_its_own', span: 'day', at: 1_800_000_000_000 }, cursor }]]);
    const message = 'Provide what the digest counted: what went on its own or what its grid refused, its span and when it was read.';
    for (const bad of [
      null, 'refused', [], {}, { ...counted, kind: 'resolved' }, { ...counted, span: 'month' }, { ...counted, at: -1 },
      { ...counted, at: 1.5 }, { ...counted, at: String(counted.at) }, { kind: 'refused', span: 'week' }, { ...counted, case_id: 'case_1' },
    ]) {
      expect(await refusal(handlers['ai_automation.log.list']({ automation_id: 'dsh_desk', counted: bad } as never, OWNER)))
        .toEqual({ code: 'bad_request', message, status: 400 });
    }
    expect(cases.logPage).toHaveBeenCalledTimes(2);
  });

  it('refuses what is not one automation, or a page start that is not one entry; nothing reaches the log', async () => {
    const { cases, handlers } = controls();
    const start = 'Provide where the log\'s page starts.';
    const bad: Array<[unknown, string]> = [
      [null, 'Provide the automation.'],
      ['dsh_desk', 'Provide the automation.'],
      [{}, 'Provide the automation.'],
      [{ automation_id: 7 }, 'Provide the automation.'],
      [{ automation_id: 'dsh_desk\n' }, 'Provide the automation.'],
      [{ automation_id: 'dsh_desk', case_id: 'case_1' }, 'Unknown field: case_id.'],
      [{ automation_id: 'dsh_desk', cursor: 'act_1' }, start],
      [{ automation_id: 'dsh_desk', cursor: {} }, start],
      [{ automation_id: 'dsh_desk', cursor: { decided_at: -1, action_id: 'act_1' } }, start],
      [{ automation_id: 'dsh_desk', cursor: { decided_at: 1.5, action_id: 'act_1' } }, start],
      [{ automation_id: 'dsh_desk', cursor: { decided_at: 1, action_id: '' } }, start],
      [{ automation_id: 'dsh_desk', cursor: { decided_at: 1, action_id: 'act_1', case_id: 'case_1' } }, 'Unknown field: case_id.'],
    ];
    for (const [args, message] of bad) {
      expect(await refusal(handlers['ai_automation.log.list'](args as never, OWNER)))
        .toEqual({ code: 'bad_request', message, status: 400 });
    }
    expect(cases.logPage).not.toHaveBeenCalled();
  });
});

describe('D-410 slice 4b — an AI automation\'s What it does over rpc (§17.3)', () => {
  it('serves only a paired webclient; the Bridge, the CLI and an unpaired client reach nothing', async () => {
    const { cases, handlers } = controls();
    const strangers = [
      { instance_id: 'bridge-1', client_kind: 'bridge' }, { instance_id: 'cli-1', client_kind: 'cli' }, { client_kind: 'webclient' }, {},
    ] as unknown as WsClient[];
    for (const client of strangers) {
      expect(await refusal(handlers['ai_automation.what_it_does']({ automation_id: 'dsh_desk' }, client)))
        .toEqual({ code: 'unauthorized', message: 'What an AI automation does is read from a paired webclient.', status: 401 });
    }
    expect(cases.whatItDoes).not.toHaveBeenCalled();
  });

  it('reads an automation by its id; one that is not there, or keeps no AI automation, is not found in Recued\'s words', async () => {
    const { cases, handlers } = controls();
    expect(await handlers['ai_automation.what_it_does']({ automation_id: 'dsh_desk' }, OWNER)).toEqual(WHAT);
    expect(cases.whatItDoes.mock.calls).toEqual([['dsh_desk']]);
    expect(await refusal(controls(false).handlers['ai_automation.what_it_does']({ automation_id: 'dsh_gone' }, OWNER)))
      .toEqual({ code: 'not_found', message: AI_AUTOMATION_GONE, status: 404 });
  });

  it('refuses what is not one automation, named once, by text; nothing is read', async () => {
    const { cases, handlers } = controls();
    const bad: Array<[unknown, string]> = [
      [null, 'Provide the automation.'],
      ['dsh_desk', 'Provide the automation.'],
      [[], 'Provide the automation.'],
      [{}, 'Provide the automation.'],
      [{ automation_id: 7 }, 'Provide the automation.'],
      [{ automation_id: '' }, 'Provide the automation.'],
      [{ automation_id: 'dsh_desk\u0000' }, 'Provide the automation.'],
      [{ automation_id: 'x'.repeat(257) }, 'Provide the automation.'],
      [{ automation_id: 'dsh_desk', cursor: { decided_at: 1, action_id: 'act_1' } }, 'Unknown field: cursor.'],
    ];
    for (const [args, message] of bad) {
      expect(await refusal(handlers['ai_automation.what_it_does'](args as never, OWNER)))
        .toEqual({ code: 'bad_request', message, status: 400 });
    }
    expect(cases.whatItDoes).not.toHaveBeenCalled();
  });
});

describe('D-410 slice 4b — each AI automation\'s line on the Set up page over rpc (§17.3)', () => {
  it('serves only a paired webclient; the Bridge, the CLI and an unpaired client reach nothing', async () => {
    const { cases, handlers } = controls();
    const strangers = [
      { instance_id: 'bridge-1', client_kind: 'bridge' }, { instance_id: 'cli-1', client_kind: 'cli' }, { client_kind: 'webclient' }, {},
    ] as unknown as WsClient[];
    for (const client of strangers) {
      expect(await refusal(handlers['ai_automation.setup'](undefined, client)))
        .toEqual({ code: 'unauthorized', message: 'The Set up page is read from a paired webclient.', status: 401 });
    }
    expect(cases.setup).not.toHaveBeenCalled();
  });

  it('is asked with nothing, and answers the service\'s lines; anything else is refused, and nothing is read', async () => {
    const { cases, handlers } = controls();
    expect(await handlers['ai_automation.setup'](undefined, OWNER)).toEqual(SETUP);
    expect(await handlers['ai_automation.setup']({} as never, OWNER)).toEqual(SETUP);
    expect(cases.setup).toHaveBeenCalledTimes(2);
    const bad: Array<[unknown, string]> = [
      ['all', 'Ask for the AI automations with nothing.'],
      [[], 'Ask for the AI automations with nothing.'],
      [{ automation_id: 'dsh_desk' }, 'Unknown field: automation_id.'],
    ];
    for (const [args, message] of bad) {
      expect(await refusal(handlers['ai_automation.setup'](args as never, OWNER))).toEqual({ code: 'bad_request', message, status: 400 });
    }
    expect(cases.setup).toHaveBeenCalledTimes(2);
  });

  it('a list the server cannot read fails the read, and is never answered as none', async () => {
    const { cases, handlers } = controls();
    cases.setup.mockRejectedValueOnce(new Error('The vault is locked.'));
    await expect(handlers['ai_automation.setup'](undefined, OWNER)).rejects.toThrow('The vault is locked.');
  });
});

describe('D-410 ruling 17 — what a change would let an automation\'s records start, over rpc (§6.1)', () => {
  const PREVIEWED = 'ai_automation.record_starts.preview';
  it('serves only a paired webclient; the Bridge, the CLI and an unpaired client reach nothing', async () => {
    const { cases, handlers } = controls();
    const strangers = [
      { instance_id: 'bridge-1', client_kind: 'bridge' }, { instance_id: 'cli-1', client_kind: 'cli' }, { client_kind: 'webclient' }, {},
    ] as unknown as WsClient[];
    for (const client of strangers) {
      expect(await refusal(handlers[PREVIEWED]({ method: 'dishes.update', request: { dish_id: 'dsh_1' } }, client)))
        .toEqual({ code: 'unauthorized', message: 'A change is previewed from a paired webclient.', status: 401 });
    }
    expect(cases.recordStartsPreview).not.toHaveBeenCalled();
  });

  it('previews each change the warning stands before, with its own request, and answers the service\'s preview', async () => {
    const { cases, handlers } = controls();
    // Each answer kept, a refusal as its message: one the rpc refused fails the comparison, naming the method.
    const answered: Array<[string, unknown]> = [];
    for (const method of AI_AUTOMATION_RECORD_START_CHANGES) {
      const answer = (async () => handlers[PREVIEWED]({ method, request: { recipe_id: 'follow-up' } }, OWNER))();
      answered.push([method, await answer.catch((error: unknown) => error instanceof Error ? error.message : error)]);
    }
    expect(answered).toEqual(AI_AUTOMATION_RECORD_START_CHANGES.map((method) => [method, PREVIEW]));
    expect(cases.recordStartsPreview.mock.calls).toEqual(
      AI_AUTOMATION_RECORD_START_CHANGES.map((method) => [method, { recipe_id: 'follow-up' }]));
  });

  it('refuses any other rpc, a request that is not an object, or another field; nothing is read', async () => {
    const { cases, handlers } = controls();
    const ONLY = 'Recued previews a change to a dish, a trigger, an Always allow, a recipe or a pack.';
    const bad: Array<[unknown, string]> = [
      [undefined, 'Provide the change.'],
      ['dishes.update', 'Provide the change.'],
      [{ method: 'dishes.delete', request: {} }, ONLY],
      [{ method: 'ai_automation.setup', request: {} }, ONLY],
      [{ request: {} }, ONLY],
      [{ method: 'dishes.update' }, 'Provide the change\'s request.'],
      [{ method: 'dishes.update', request: null }, 'Provide the change\'s request.'],
      [{ method: 'dishes.update', request: ['dsh_1'] }, 'Provide the change\'s request.'],
      [{ method: 'dishes.update', request: {}, automation_id: 'dsh_1' }, 'Unknown field: automation_id.'],
    ];
    for (const [args, message] of bad) {
      expect(await refusal(handlers[PREVIEWED](args as never, OWNER))).toEqual({ code: 'bad_request', message, status: 400 });
    }
    expect(cases.recordStartsPreview).not.toHaveBeenCalled();
  });

  it('a preview the server cannot read fails, and is never answered as nothing to warn of', async () => {
    const { cases, handlers } = controls();
    cases.recordStartsPreview.mockRejectedValueOnce(new Error('The vault is locked.'));
    await expect(handlers[PREVIEWED]({ method: 'dishes.update', request: { dish_id: 'dsh_1' } }, OWNER))
      .rejects.toThrow('The vault is locked.');
  });
});

describe('D-410 part 5e — a price source tried and kept over rpc (§3.9)', () => {
  const DRAFT: AiAutomationPriceSourceDraft = { recipe_id: 'quote-shop', config: { email: 'sender', region: { value: 'UK' } }, section: 'Price' };
  const EMAIL = { slug: 'work', record_id: 'mail:1' };

  it('serves only a paired webclient; the Bridge, the CLI and an unpaired client reach nothing', async () => {
    const { cases, handlers } = controls();
    for (const client of [{ instance_id: 'bridge-1', client_kind: 'bridge' }, { client_kind: 'webclient' }] as unknown as WsClient[]) {
      expect(await refusal(handlers['ai_automation.price_source.try']({ automation_id: 'dsh_desk', price_source: DRAFT }, client)))
        .toEqual({ code: 'unauthorized', message: 'A price source is tried from a paired webclient.', status: 401 });
      expect(await refusal(handlers['ai_automation.price_source.set']({ automation_id: 'dsh_desk', price_source: null }, client)))
        .toEqual({ code: 'unauthorized', message: 'A price source is kept from a paired webclient.', status: 401 });
    }
    expect(cases.tryPriceSource).not.toHaveBeenCalled();
    expect(cases.setPriceSource).not.toHaveBeenCalled();
  });

  it('tries a source on an email and the owner\'s inputs; keeps one, or takes the automation\'s away', async () => {
    const { cases, handlers } = controls();
    const asked = { automation_id: 'dsh_desk', price_source: DRAFT, email: EMAIL, inputs: { scope: '10' } };
    expect(await handlers['ai_automation.price_source.try'](asked as never, OWNER)).toEqual(TRIED);
    expect(cases.tryPriceSource).toHaveBeenCalledWith(asked);
    expect(await handlers['ai_automation.price_source.set'](asked as never, OWNER)).toEqual({ kept: false, price_source: null });
    expect(await handlers['ai_automation.price_source.set']({ automation_id: 'dsh_desk', price_source: null } as never, OWNER))
      .toEqual({ kept: false, price_source: null });
    expect(cases.setPriceSource.mock.calls).toEqual([[asked], [{ automation_id: 'dsh_desk', price_source: null }]]);
  });

  it('refuses what is not one source, one email and the case\'s inputs; nothing reaches the service', async () => {
    const { cases, handlers } = controls();
    const tried = (args: unknown) => refusal(handlers['ai_automation.price_source.try'](args as never, OWNER));
    // A try has a source to try: null takes one away, which only keeping does.
    expect((await tried({ automation_id: 'dsh_desk', price_source: null })).message).toMatch(/^Provide the price source: /u);
    // Its stamp is Recued's.
    expect((await tried({ automation_id: 'dsh_desk', price_source: { ...DRAFT, recipe_hash: 'a'.repeat(64) } })).message)
      .toBe('Provide the price source: a price source holds recipe_id, config, section.');
    expect((await tried({ automation_id: 'dsh_desk', price_source: { ...DRAFT, config: { email: 'from' } } })).code).toBe('bad_request');
    expect((await tried({ automation_id: 'dsh_desk', price_source: DRAFT, email: { slug: 'work' } })).message).toBe('Provide the email.');
    expect((await tried({ automation_id: 'dsh_desk', price_source: DRAFT, email: { ...EMAIL, thread: 't' } })).message).toBe('Unknown field: thread.');
    expect((await tried({ automation_id: 'dsh_desk', price_source: DRAFT, inputs: { order_id: '1052' } })).message)
      .toBe('Provide the inputs as text, each one of sender, subject, text, need, scope, timeframe, budget.');
    expect((await tried({ automation_id: 'dsh_desk', price_source: DRAFT, inputs: { scope: 10 } })).code).toBe('bad_request');
    // D-410 part 5e, step 5 — the total agreed is a reply's to give, never one the owner writes on a try.
    expect((await tried({ automation_id: 'dsh_desk', price_source: DRAFT, inputs: { agreed_total: '930.00' } })).message)
      .toBe('Provide the inputs as text, each one of sender, subject, text, need, scope, timeframe, budget.');
    expect((await tried({ automation_id: 'dsh_desk', price_source: DRAFT, extra: 1 })).message).toBe('Unknown field: extra.');
    expect((await tried({ price_source: DRAFT })).message).toBe('Provide the automation.');
    expect(cases.tryPriceSource).not.toHaveBeenCalled();
  });

  it('an automation that is not there is not found, in Recued\'s words', async () => {
    const { handlers } = controls(false);
    expect(await refusal(handlers['ai_automation.price_source.try']({ automation_id: 'dsh_gone', price_source: DRAFT } as never, OWNER)))
      .toEqual({ code: 'not_found', message: AI_AUTOMATION_GONE, status: 404 });
    expect(await refusal(handlers['ai_automation.price_source.set']({ automation_id: 'dsh_gone', price_source: null } as never, OWNER)))
      .toEqual({ code: 'not_found', message: AI_AUTOMATION_GONE, status: 404 });
  });
});

describe('D-410 slice 7, part 3 — an AI automation\'s learned rules over rpc (§17.1; ruling 24)', () => {
  it('only a paired owner can correct a completed action of this automation', async () => {
    const { handlers, cases } = controls();
    const request = { automation_id: 'dsh_desk', action_id: 'act_1' };
    const mark = handlers['ai_automation.action.wrong_call'];
    expect(await refusal(mark(request, { client_kind: 'bridge', instance_id: 'b' } as WsClient))).toMatchObject({ status: 401 });
    expect(cases.wrongCall).not.toHaveBeenCalled();
    expect(await mark(request, OWNER)).toEqual({ corrected_at: 123, ended: 1 });
    expect(cases.wrongCall).toHaveBeenCalledWith('dsh_desk', 'act_1');
    expect(await refusal(controls(false).handlers['ai_automation.action.wrong_call'](request, OWNER))).toMatchObject({ status: 404 });
  });

  const KEY = 'b'.repeat(64);

  it('serves only a paired webclient; the Bridge, the CLI and an unpaired client reach nothing', async () => {
    const { cases, handlers } = controls();
    for (const client of [{ instance_id: 'bridge-1', client_kind: 'bridge' }, { client_kind: 'webclient' }, {}] as unknown as WsClient[]) {
      expect(await refusal(handlers['ai_automation.learned.list']({ automation_id: 'dsh_desk' }, client)))
        .toEqual({ code: 'unauthorized', message: 'An AI automation\'s learned rules are read from a paired webclient.', status: 401 });
      expect(await refusal(handlers['ai_automation.learned.end']({ automation_id: 'dsh_desk', key_hash: KEY }, client)))
        .toEqual({ code: 'unauthorized', message: 'An AI automation\'s rule is ended from a paired webclient.', status: 401 });
    }
    expect(cases.learnedRules).not.toHaveBeenCalled();
    expect(cases.endLearnedRule).not.toHaveBeenCalled();
  });

  it('lists one automation\'s rules, or every automation\'s when asked with none or nothing', async () => {
    const { cases, handlers } = controls();
    expect(await handlers['ai_automation.learned.list']({ automation_id: 'dsh_desk' }, OWNER)).toBe(LEARNED);
    await handlers['ai_automation.learned.list']({}, OWNER);
    await handlers['ai_automation.learned.list'](undefined, OWNER);
    await handlers['ai_automation.learned.list'](null as never, OWNER);
    expect(cases.learnedRules.mock.calls).toEqual([[{ automation_id: 'dsh_desk' }], [{}], [{}], [{}]]);
  });

  it('ends one rule by its automation and its key, answering what the service did', async () => {
    const { cases, handlers } = controls();
    expect(await handlers['ai_automation.learned.end']({ automation_id: 'dsh_desk', key_hash: KEY }, OWNER)).toEqual({ ended: true });
    expect(cases.endLearnedRule).toHaveBeenCalledWith({ automation_id: 'dsh_desk', key_hash: KEY });
    // A rule that had ended or lapsed already is no refusal: nothing was left to end.
    expect(await controls(false).handlers['ai_automation.learned.end']({ automation_id: 'dsh_desk', key_hash: KEY }, OWNER))
      .toEqual({ ended: false });
  });

  it('refuses what is not one automation, or one automation and a rule\'s key; nothing reaches the service', async () => {
    const { cases, handlers } = controls();
    const listed = (args: unknown) => refusal(handlers['ai_automation.learned.list'](args as never, OWNER));
    expect((await listed('dsh_desk')).message).toBe('Name the automation, or nothing for every automation.');
    expect((await listed({ automation_id: 7 })).message).toBe('Provide the automation.');
    expect((await listed({ automation_id: '' })).message).toBe('Provide the automation.');
    expect((await listed({ dish_id: 'dsh_desk' })).message).toBe('Unknown field: dish_id.');
    const ended = (args: unknown) => refusal(handlers['ai_automation.learned.end'](args as never, OWNER));
    expect((await ended(undefined)).message).toBe('Provide the automation and its rule.');
    expect((await ended({ automation_id: 'dsh_desk' })).message).toBe('Provide the rule to end.');
    for (const key_hash of ['b'.repeat(63), 'B'.repeat(64), 'g'.repeat(64), 7]) {
      expect((await ended({ automation_id: 'dsh_desk', key_hash })).message).toBe('Provide the rule to end.');
    }
    expect((await ended({ key_hash: KEY })).message).toBe('Provide the automation.');
    expect((await ended({ automation_id: 'dsh_desk', key_hash: KEY, reason: 'mine' })).message).toBe('Unknown field: reason.');
    expect(cases.learnedRules).not.toHaveBeenCalled();
    expect(cases.endLearnedRule).not.toHaveBeenCalled();
  });
});

describe('D-410 slice 9 — what each preset would have done, over rpc (ruling 27)', () => {
  it('answers the paired owner for one automation; the Bridge and an unpaired client reach nothing', async () => {
    const { cases, handlers } = controls();
    for (const client of [{ instance_id: 'bridge-1', client_kind: 'bridge' }, { client_kind: 'webclient' }] as unknown as WsClient[]) {
      expect(await refusal(handlers['ai_automation.rehearsal.presets']({ automation_id: 'dsh_desk' }, client)))
        .toEqual({ code: 'unauthorized', message: 'An AI automation\'s rehearsal is read from a paired webclient.', status: 401 });
    }
    expect(cases.rehearsalPresets).not.toHaveBeenCalled();
    expect(await handlers['ai_automation.rehearsal.presets']({ automation_id: 'dsh_desk' }, OWNER)).toBe(PRESETS);
    expect(cases.rehearsalPresets).toHaveBeenCalledWith('dsh_desk');
  });

  it('refuses what names no automation; one that is gone is not found, in Recued\'s words', async () => {
    const { cases, handlers } = controls();
    const asked = (args: unknown) => refusal(handlers['ai_automation.rehearsal.presets'](args as never, OWNER));
    expect((await asked(undefined)).message).toBe('Provide the automation.');
    expect((await asked({ automation_id: '' })).message).toBe('Provide the automation.');
    expect((await asked({ automation_id: 'dsh_desk', preset: 'balanced' })).message).toBe('Unknown field: preset.');
    expect(cases.rehearsalPresets).not.toHaveBeenCalled();
    expect(await refusal(controls(false).handlers['ai_automation.rehearsal.presets']({ automation_id: 'dsh_gone' }, OWNER)))
      .toEqual({ code: 'not_found', message: AI_AUTOMATION_GONE, status: 404 });
  });
});

describe('D-410 slice 9, part 3 — what an automation knows and reads, over rpc (§6; ruling 27)', () => {
  it('answers the paired owner for one automation; the Bridge and an unpaired client reach nothing', async () => {
    const { cases, handlers } = controls();
    for (const client of [{ instance_id: 'bridge-1', client_kind: 'bridge' }, { client_kind: 'webclient' }] as unknown as WsClient[]) {
      expect(await refusal(handlers['ai_automation.knowledge.read']({ automation_id: 'dsh_desk' }, client)))
        .toEqual({ code: 'unauthorized', message: 'What an AI automation knows is read from a paired webclient.', status: 401 });
    }
    expect(cases.knowledgeRead).not.toHaveBeenCalled();
    expect(await handlers['ai_automation.knowledge.read']({ automation_id: 'dsh_desk' }, OWNER)).toBe(KNOWS);
    expect(cases.knowledgeRead).toHaveBeenCalledWith('dsh_desk');
    expect(await handlers['ai_automation.knowledge.read']({ for_setup: true }, OWNER)).toBe(KNOWS);
    expect(cases.knowledgeRead).toHaveBeenCalledWith(null);
  });

  it('refuses what names no automation; one that is gone is not found, in Recued\'s words', async () => {
    const { cases, handlers } = controls();
    const asked = (args: unknown) => refusal(handlers['ai_automation.knowledge.read'](args as never, OWNER));
    expect((await asked(undefined)).message).toBe('Provide the automation.');
    expect((await asked({ automation_id: '' })).message).toBe('Provide the automation.');
    expect((await asked({ automation_id: 'dsh_desk', for_setup: true })).code).toBe('bad_request');
    expect((await asked({ automation_id: 'dsh_desk', notes: [] })).message).toBe('Unknown field: notes.');
    expect(cases.knowledgeRead).not.toHaveBeenCalled();
    expect(await refusal(controls(false).handlers['ai_automation.knowledge.read']({ automation_id: 'dsh_gone' }, OWNER)))
      .toEqual({ code: 'not_found', message: AI_AUTOMATION_GONE, status: 404 });
  });
});

describe('D-410 slice 10 — what waits to go, over rpc, for Today (§4.1, §17.1)', () => {
  it('answers the paired owner, asked with nothing; the Bridge, the CLI and an unpaired client reach nothing', async () => {
    const { cases, handlers } = controls();
    const strangers = [
      { instance_id: 'bridge-1', client_kind: 'bridge' }, { instance_id: 'cli-1', client_kind: 'cli' }, { client_kind: 'webclient' },
    ] as unknown as WsClient[];
    for (const client of strangers) {
      expect(await refusal(handlers['ai_automation.waiting.list'](undefined, client)))
        .toEqual({ code: 'unauthorized', message: 'What waits to go is read from a paired webclient.', status: 401 });
    }
    expect(cases.waitingList).not.toHaveBeenCalled();
    expect(await handlers['ai_automation.waiting.list'](undefined, OWNER)).toBe(WAITING);
    expect(await handlers['ai_automation.waiting.list'](null as never, OWNER)).toBe(WAITING);
    expect(await handlers['ai_automation.waiting.list']({} as never, OWNER)).toBe(WAITING);
    expect(cases.waitingList).toHaveBeenCalledTimes(3);
  });

  it('refuses anything asked with it; nothing reaches the service', async () => {
    const { cases, handlers } = controls();
    const asked = (args: unknown) => refusal(handlers['ai_automation.waiting.list'](args as never, OWNER));
    expect(await asked({ automation_id: 'dsh_desk' })).toEqual({ code: 'bad_request', message: 'Unknown field: automation_id.', status: 400 });
    expect((await asked('all')).message).toBe('Ask for what waits to go with nothing.');
    expect((await asked(['dsh_desk'])).message).toBe('Ask for what waits to go with nothing.');
    expect(cases.waitingList).not.toHaveBeenCalled();
  });
});

describe('D-410 part 5c, step 4a — what a booking app can book, over rpc (§7.5)', () => {
  it('answers the paired owner, for one automation and a booking app it names; the Bridge and an unpaired client reach nothing', async () => {
    const { cases, handlers } = controls();
    for (const client of [{ instance_id: 'bridge-1', client_kind: 'bridge' }, { client_kind: 'webclient' }] as unknown as WsClient[]) {
      expect(await refusal(handlers['ai_automation.booking.types']({ automation_id: 'dsh_desk', app: 'calcom' }, client)))
        .toEqual({ code: 'unauthorized', message: 'Where an AI automation books is chosen from a paired webclient.', status: 401 });
    }
    expect(cases.bookingTypes).not.toHaveBeenCalled();
    expect(await handlers['ai_automation.booking.types']({ automation_id: 'dsh_desk', app: 'calcom' }, OWNER)).toBe(BOOKS);
    expect(cases.bookingTypes).toHaveBeenCalledWith({ automation_id: 'dsh_desk', app: 'calcom' });
    expect(await handlers['ai_automation.booking.types']({ for_setup: true, app: 'calcom' }, OWNER)).toBe(BOOKS);
    expect(cases.bookingTypes).toHaveBeenCalledWith({ for_setup: true, app: 'calcom' });
  });

  it('refuses no app, one it does not know, or another field; one that is gone is not found', async () => {
    const { cases, handlers } = controls();
    const asked = (args: unknown) => refusal(handlers['ai_automation.booking.types'](args as never, OWNER));
    expect((await asked({ automation_id: 'dsh_desk' })).message).toBe('Name a booking app: calcom, acuity or calendly.');
    expect((await asked({ automation_id: 'dsh_desk', app: 'zoom' })).message).toBe('Name a booking app: calcom, acuity or calendly.');
    expect((await asked({ automation_id: 'dsh_desk', app: 'calcom', event_type: '7' })).message).toBe('Unknown field: event_type.');
    expect((await asked({ app: 'calcom' })).message).toBe('Provide the automation.');
    expect(cases.bookingTypes).not.toHaveBeenCalled();
    expect(await refusal(controls(false).handlers['ai_automation.booking.types']({ automation_id: 'dsh_gone', app: 'calcom' }, OWNER)))
      .toEqual({ code: 'not_found', message: AI_AUTOMATION_GONE, status: 404 });
  });
});

describe('D-410 slice 12b, its fourth part — the mailboxes its invoice reminders may go from, over rpc (§7.5)', () => {
  const asked = (args: unknown, client: WsClient = OWNER) =>
    makeAiAutomationCaseRpcHandlers(controls().cases)!.handlers['ai_automation.invoice_reminders.mailboxes'](args as never, client);

  it('answers the paired owner, for one automation; the Bridge, the CLI and an unpaired client reach nothing', async () => {
    const { cases, handlers } = controls();
    for (const client of [{ instance_id: 'bridge-1', client_kind: 'bridge' }, { instance_id: 'cli-1', client_kind: 'cli' },
      { client_kind: 'webclient' }] as unknown as WsClient[]) {
      expect(await refusal(handlers['ai_automation.invoice_reminders.mailboxes']({ automation_id: 'dsh_desk' }, client)))
        .toEqual({ code: 'unauthorized', message: 'Where an AI automation\'s reminders go from is chosen from a paired webclient.', status: 401 });
    }
    expect(cases.reminderMailboxes).not.toHaveBeenCalled();
    expect(await handlers['ai_automation.invoice_reminders.mailboxes']({ automation_id: 'dsh_desk' }, OWNER)).toBe(MAILBOXES);
    expect(cases.reminderMailboxes).toHaveBeenCalledWith('dsh_desk');
  });

  it('refuses no automation, one that is not an id, or another field; one that is gone is not found, and a server that '
    + 'reminds nobody says so', async () => {
    expect((await refusal(asked({}))).message).toBe('Provide the automation.');
    expect((await refusal(asked(undefined))).message).toBe('Provide the automation.');
    expect(await refusal(asked({ automation_id: 7 }))).toMatchObject({ code: 'bad_request', status: 400 });
    expect((await refusal(asked({ automation_id: 'dsh_desk', from: 'gmail' }))).message).toBe('Unknown field: from.');
    expect(await refusal(controls(false).handlers['ai_automation.invoice_reminders.mailboxes']({ automation_id: 'dsh_gone' }, OWNER)))
      .toEqual({ code: 'not_found', message: AI_AUTOMATION_GONE, status: 404 });
    const none = controls();
    none.cases.reminderMailboxes.mockReturnValue('unavailable');
    expect(await refusal(none.handlers['ai_automation.invoice_reminders.mailboxes']({ automation_id: 'dsh_desk' }, OWNER)))
      .toEqual({ code: 'unavailable', message: 'This server cannot remind clients about invoices.', status: 503 });
  });
});

describe('D-410 slice 12e, its fifth part — the owner\'s Done on a tenant\'s request, over rpc (ruling 32)', () => {
  it('answers the paired owner alone, with the case as it is now; the Bridge, the CLI and an unpaired client reach nothing',
    async () => {
      const { cases, handlers } = controls();
      for (const client of [{ instance_id: 'bridge-1', client_kind: 'bridge' }, { instance_id: 'cli-1', client_kind: 'cli' },
        { client_kind: 'webclient' }] as unknown as WsClient[]) {
        expect(await refusal(handlers['ai_automation.case.done']({ case_id: 'case_1' }, client)))
          .toEqual({ code: 'unauthorized', message: 'A case is worked from a paired webclient.', status: 401 });
      }
      expect(cases.requestDone).not.toHaveBeenCalled();
      expect(await handlers['ai_automation.case.done']({ case_id: 'case_1' }, OWNER)).toEqual({ case: VIEW });
      expect(cases.requestDone).toHaveBeenCalledWith('case_1');
    });

  it('refuses a case that is not a tenant\'s request, one that is gone, and anything but its id', async () => {
    const { cases, handlers } = controls();
    cases.requestDone.mockResolvedValueOnce('not_a_request');
    expect(await refusal(handlers['ai_automation.case.done']({ case_id: 'case_1' }, OWNER)))
      .toEqual({ code: 'bad_request', message: AI_AUTOMATION_CASE_NOT_A_REQUEST, status: 400 });
    expect(await refusal(controls(false).handlers['ai_automation.case.done']({ case_id: 'case_gone' }, OWNER)))
      .toEqual({ code: 'not_found', message: AI_AUTOMATION_CASE_GONE, status: 404 });
    expect(await refusal(handlers['ai_automation.case.done']({ case_id: 'case_1', by: 'tenant' } as never, OWNER)))
      .toMatchObject({ code: 'bad_request', status: 400 });
    expect(await refusal(handlers['ai_automation.case.done']({ case_id: 7 } as never, OWNER)))
      .toMatchObject({ code: 'bad_request', status: 400 });
    expect(cases.requestDone).toHaveBeenCalledTimes(1);
  });
});

describe('D-410 slice 12e, its fifth part — what an automation\'s tenants\' setting offers, over rpc (rulings 32 and 34)', () => {
  const asked = (args: unknown, client: WsClient = OWNER) =>
    makeAiAutomationCaseRpcHandlers(controls().cases)!.handlers['ai_automation.tenant_requests.offers'](args as never, client);

  it('answers the paired owner, for one automation; the Bridge, the CLI and an unpaired client reach nothing', async () => {
    const { cases, handlers } = controls();
    for (const client of [{ instance_id: 'bridge-1', client_kind: 'bridge' }, { instance_id: 'cli-1', client_kind: 'cli' },
      { client_kind: 'webclient' }] as unknown as WsClient[]) {
      expect(await refusal(handlers['ai_automation.tenant_requests.offers']({ automation_id: 'dsh_desk' }, client)))
        .toEqual({ code: 'unauthorized', message: 'An AI automation\'s tenants\' setting is chosen from a paired webclient.', status: 401 });
    }
    expect(cases.tenantRequestsOffers).not.toHaveBeenCalled();
    expect(await handlers['ai_automation.tenant_requests.offers']({ automation_id: 'dsh_desk' }, OWNER)).toBe(TENANT_OFFERS);
    expect(cases.tenantRequestsOffers).toHaveBeenCalledWith('dsh_desk');
  });

  it('refuses no automation, one that is not an id, or another field; one that is gone is not found, and a server that '
    + 'chases no rent says so', async () => {
    expect((await refusal(asked({}))).message).toBe('Provide the automation.');
    expect(await refusal(asked({ automation_id: 7 }))).toMatchObject({ code: 'bad_request', status: 400 });
    expect((await refusal(asked({ automation_id: 'dsh_desk', from: 'gmail' }))).message).toBe('Unknown field: from.');
    expect(await refusal(controls(false).handlers['ai_automation.tenant_requests.offers']({ automation_id: 'dsh_gone' }, OWNER)))
      .toEqual({ code: 'not_found', message: AI_AUTOMATION_GONE, status: 404 });
    const none = controls();
    none.cases.tenantRequestsOffers.mockReturnValue('unavailable');
    expect(await refusal(none.handlers['ai_automation.tenant_requests.offers']({ automation_id: 'dsh_desk' }, OWNER)))
      .toEqual({ code: 'unavailable', message: 'This server cannot chase rent.', status: 503 });
  });
});

describe('D-410 slice 10, part 4 — Auto: its review, its switch and Turn off Auto, over rpc (§1.1; the owner, 2026-12-11)', () => {
  const STRANGERS = [{ instance_id: 'bridge-1', client_kind: 'bridge' }, { instance_id: 'cli-1', client_kind: 'cli' },
    { client_kind: 'webclient' }] as unknown as WsClient[];

  it('answers the paired owner alone: the Bridge, the CLI and an unpaired client reach nothing', async () => {
    const { cases, handlers } = controls();
    for (const client of STRANGERS) {
      expect(await refusal(handlers['ai_automation.auto.review']({ automation_id: 'dsh_desk' }, client)))
        .toEqual({ code: 'unauthorized', message: 'An AI automation\'s Auto is reviewed from a paired webclient.', status: 401 });
      expect(await refusal(handlers['ai_automation.auto.switch_on']({ automation_id: 'dsh_desk', review_digest: DIGEST }, client)))
        .toEqual({ code: 'unauthorized', message: 'An AI automation\'s Auto is switched on from a paired webclient.', status: 401 });
      expect(await refusal(handlers['ai_automation.auto.turn_off']({ automation_id: 'dsh_desk' }, client)))
        .toEqual({ code: 'unauthorized', message: 'An AI automation\'s Auto is turned off from a paired webclient.', status: 401 });
    }
    expect(cases.autoReview).not.toHaveBeenCalled();
    expect(cases.switchAutoOn).not.toHaveBeenCalled();
    expect(cases.turnAutoOff).not.toHaveBeenCalled();
    expect(await handlers['ai_automation.auto.review']({ automation_id: 'dsh_desk' }, OWNER)).toBe(REVIEW);
    expect(await handlers['ai_automation.auto.switch_on']({ automation_id: 'dsh_desk', review_digest: DIGEST }, OWNER))
      .toEqual({ on_at: 5 });
    expect(cases.switchAutoOn).toHaveBeenCalledWith({ automation_id: 'dsh_desk', review_digest: DIGEST });
    expect(await handlers['ai_automation.auto.turn_off']({ automation_id: 'dsh_desk' }, OWNER))
      .toEqual({ turned_off: true, rules_ended: 2 });
    expect(cases.turnAutoOff).toHaveBeenCalledWith('dsh_desk');
  });

  it('a switch names its automation and the review it read, and nothing else; nothing reaches the service', async () => {
    const { cases, handlers } = controls();
    const asked = (args: unknown) => refusal(handlers['ai_automation.auto.switch_on'](args as never, OWNER));
    for (const review_digest of [undefined, '', 'abc', 'A'.repeat(64), 7]) {
      expect((await asked({ automation_id: 'dsh_desk', ...(review_digest !== undefined ? { review_digest } : {}) })).message)
        .toBe('Provide the review you read (its review_digest).');
    }
    expect((await asked({ automation_id: 'dsh_desk', review_digest: DIGEST, auto: true })).message).toBe('Unknown field: auto.');
    expect((await asked({ review_digest: DIGEST })).message).toBe('Provide the automation.');
    expect((await refusal(handlers['ai_automation.auto.turn_off']({ automation_id: 'dsh_desk', rules: 'keep' } as never, OWNER))).message)
      .toBe('Unknown field: rules.');
    expect((await refusal(handlers['ai_automation.auto.review'](null as never, OWNER))).message).toBe('Provide the automation.');
    expect(cases.switchAutoOn).not.toHaveBeenCalled();
    expect(cases.turnAutoOff).not.toHaveBeenCalled();
    expect(cases.autoReview).not.toHaveBeenCalled();
  });

  it('a refused switch says why: today\'s rules, a review that moved, or a dish not written; one gone is not found', async () => {
    const { cases, handlers } = controls();
    const switched = (refused: 'not_switched_over' | 'moved' | 'unwritable') => {
      cases.switchAutoOn.mockResolvedValueOnce({ refused });
      return refusal(handlers['ai_automation.auto.switch_on']({ automation_id: 'dsh_desk', review_digest: DIGEST }, OWNER));
    };
    expect(await switched('not_switched_over')).toEqual({ code: 'conflict', message: AI_AUTOMATION_AUTO_NOT_SWITCHED_OVER, status: 409 });
    expect(await switched('moved')).toEqual({ code: 'conflict', message: AI_AUTOMATION_AUTO_REVIEW_MOVED, status: 409 });
    expect(await switched('unwritable'))
      .toEqual({ code: 'unavailable', message: 'Recued could not keep Auto on its settings. Nothing changed.', status: 503 });
    cases.turnAutoOff.mockReturnValueOnce('unwritable');
    expect(await refusal(handlers['ai_automation.auto.turn_off']({ automation_id: 'dsh_desk' }, OWNER)))
      .toEqual({ code: 'unavailable', message: 'Recued could not turn Auto off on its settings. Nothing changed.', status: 503 });
    const gone = controls(false).handlers;
    for (const [method, args] of [
      ['ai_automation.auto.review', { automation_id: 'dsh_gone' }],
      ['ai_automation.auto.switch_on', { automation_id: 'dsh_gone', review_digest: DIGEST }],
      ['ai_automation.auto.turn_off', { automation_id: 'dsh_gone' }],
    ] as const) {
      expect(await refusal((gone[method] as (raw: unknown, client: WsClient) => Promise<unknown>)(args, OWNER)))
        .toEqual({ code: 'not_found', message: AI_AUTOMATION_GONE, status: 404 });
    }
  });
});

describe('D-410 slice 10, part 4 — what an automation\'s limits follow, over rpc (§4; ruling 11)', () => {
  it('answers the paired owner for one automation; the Bridge and an unpaired client reach nothing', async () => {
    const { cases, handlers } = controls();
    for (const client of [{ instance_id: 'bridge-1', client_kind: 'bridge' }, { client_kind: 'webclient' }] as unknown as WsClient[]) {
      expect(await refusal(handlers['ai_automation.limits.history']({ automation_id: 'dsh_desk' }, client)))
        .toEqual({ code: 'unauthorized', message: 'An AI automation\'s limits are read from a paired webclient.', status: 401 });
    }
    expect(cases.limitsHistory).not.toHaveBeenCalled();
    expect(await handlers['ai_automation.limits.history']({ automation_id: 'dsh_desk' }, OWNER)).toBe(HISTORY);
    expect(cases.limitsHistory).toHaveBeenCalledWith('dsh_desk');
  });

  it('refuses what names no automation; one that is gone is not found, in Recued\'s words', async () => {
    const { cases, handlers } = controls();
    const asked = (args: unknown) => refusal(handlers['ai_automation.limits.history'](args as never, OWNER));
    expect((await asked(undefined)).message).toBe('Provide the automation.');
    expect((await asked({ automation_id: '' })).message).toBe('Provide the automation.');
    expect((await asked({ automation_id: 'dsh_desk', per_hour: 10 })).message).toBe('Unknown field: per_hour.');
    expect(cases.limitsHistory).not.toHaveBeenCalled();
    expect(await refusal(controls(false).handlers['ai_automation.limits.history']({ automation_id: 'dsh_gone' }, OWNER)))
      .toEqual({ code: 'not_found', message: AI_AUTOMATION_GONE, status: 404 });
  });
});

describe('D-410 slice 10, part 4 — the messages Notify first\'s cells wait for, over rpc (§4.1)', () => {
  it('answers the paired owner, asked with nothing; the Bridge and an unpaired client reach nothing', async () => {
    const { cases, handlers } = controls();
    for (const client of [{ instance_id: 'bridge-1', client_kind: 'bridge' }, { client_kind: 'webclient' }] as unknown as WsClient[]) {
      expect(await refusal(handlers['ai_automation.notify_first.messages'](undefined, client))).toEqual({
        code: 'unauthorized', message: 'The messages Notify first waits for are read from a paired webclient.', status: 401,
      });
    }
    expect(cases.dayMessages).not.toHaveBeenCalled();
    expect(await handlers['ai_automation.notify_first.messages'](undefined, OWNER)).toBe(MESSAGES);
    expect(await handlers['ai_automation.notify_first.messages'](null as never, OWNER)).toBe(MESSAGES);
    expect(await handlers['ai_automation.notify_first.messages']({} as never, OWNER)).toBe(MESSAGES);
    expect(cases.dayMessages).toHaveBeenCalledTimes(3);
  });

  it('refuses anything asked with it', async () => {
    const { cases, handlers } = controls();
    const asked = (args: unknown) => refusal(handlers['ai_automation.notify_first.messages'](args as never, OWNER));
    expect(await asked({ automation_id: 'dsh_desk' })).toEqual({ code: 'bad_request', message: 'Unknown field: automation_id.', status: 400 });
    expect((await asked('your_day')).message).toBe('Ask for the messages with nothing.');
    expect((await asked([])).message).toBe('Ask for the messages with nothing.');
    expect(cases.dayMessages).not.toHaveBeenCalled();
  });
});
