/** D-219 slice 9c — WHEN the offer is raised, and what becomes of one nobody
 *  answers.
 *
 *  Driven end to end through the real compiler, the real stores and the real
 *  feedback rpc — a stubbed decision would pre-decide the thing under test. The
 *  notification block is the one fake, and it models the contract this depends
 *  on: an ask is durable, `cancelAsk` retires only an OPEN one, and an answer
 *  re-dispatches by handler kind.
 */

import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import type { InternalToolRegistry, ToolEntry, ToolTier } from '@recued/contracts';

import { createExecutionCaseCompiler } from '../execution-case-compiler.js';
import { createExecutionCaseFeedbackRecorder } from '../execution-case-feedback.js';
import { createExecutionCaseLifecycle } from '../chat-execution-case-tools.js';
import {
  createExecutionCaseFinalizerSource,
  EXECUTION_CASE_FINALIZER_MIDDLEWARE_ID,
} from '../chat-execution-case-finalizer.js';
import { createChatStreamMiddlewares } from '../chat-stream-middleware.js';
import { composeExecutionCases } from '../composition/bin/wire-execution-cases.js';
import { handlePendingAsks } from '../history-handler.js';
import {
  createExecutionCaseOfferLifecycle,
  executionCaseOfferEnabled,
  type ExecutionCaseOfferLifecycle,
  type ExecutionCaseOfferNotifier,
} from '../execution-case-offer-lifecycle.js';
import { EXECUTION_CASE_OFFER_ASK_KIND } from '../execution-case-offer.js';
import {
  executionCaseKey,
  requestShapeHash,
  type CaseSourceObservation,
} from '../execution-case-core.js';
import { createCaseInterventionStore } from '../storage/case-intervention-store.js';
import { createExecutionCaseFeedbackStore } from '../storage/execution-case-feedback-store.js';
import { createExecutionCaseStore } from '../storage/execution-case-store.js';
import { createExecutionReportStore } from '../storage/execution-report-store.js';
import { createExecutionSpanAnchorStore } from '../storage/execution-span-anchor-store.js';
import { createExecutionSpanDissectionStore } from '../storage/execution-span-dissection-store.js';
import { createExecutionCaseVerificationStore } from '../storage/execution-case-verification-store.js';
import type { D214KeyProvider } from '../storage/d214-sealed-json.js';
import { createBrowserFlowRecorder, type BrowserFlowRecorder, type BrowserFlowStep } from '../bridges/browser-flow-record.js';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

const keyProvider = (): D214KeyProvider => {
  const key = new Uint8Array(32);
  for (let i = 0; i < key.length; i += 1) key[i] = (i * 7 + 3) & 0xff;
  return () => key;
};

const entries: ToolEntry[] = [
  {
    name: 'file.search', tier: 1, description: 'search files', arg_schema: {},
    topic_tags: ['files'], classification: 'read', risk_tier: 'read',
    concurrency_safe: true,
  },
  {
    name: 'mail.send', tier: 2, description: 'send mail', arg_schema: {},
    topic_tags: ['mail'], classification: 'write', risk_tier: 'write',
    concurrency_safe: false,
  },
  // ⚠ V22 — a fixture needs THREE distinct NON-core rounds to be admissible, and
  // an op the registry does not know has no tier at all, which empties
  // `tool_tiers` and refuses just as firmly.
  {
    name: 'acme/invoice-book', tier: 2, description: 'file an invoice',
    arg_schema: {}, topic_tags: ['billing'], classification: 'write',
    risk_tier: 'write', concurrency_safe: false,
  },
  {
    name: 'acme/ledger-post', tier: 2, description: 'post to the ledger',
    arg_schema: {}, topic_tags: ['billing'], classification: 'write',
    risk_tier: 'write', concurrency_safe: false,
  },
];

const registry = (): InternalToolRegistry => ({
  list: () => [...entries],
  listByTier: (tier: ToolTier) => entries.filter((entry) => entry.tier === tier),
  getByName: (name: string) => entries.find((entry) => entry.name === name) ?? null,
  dispatch: async () => ({ ok: false, reason: 'not_implemented' }),
  subscribeRefresh: () => () => {},
});

const schema = (db: Database.Database): void => {
  db.exec(`
    CREATE TABLE audit_activities (key TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE audit_entries (key TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE chat_plans (
      plan_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, turn_id TEXT NOT NULL,
      retry_of_plan_id TEXT, tool TEXT NOT NULL, classification TEXT NOT NULL,
      status TEXT NOT NULL, created_at INTEGER NOT NULL, resolved_at INTEGER,
      consumed_at INTEGER, execution_status TEXT, execution_turn_id TEXT,
      execution_updated_at INTEGER
    );
    CREATE TABLE correction_events (
      event_id TEXT PRIMARY KEY, source_plan_id TEXT, kind TEXT NOT NULL,
      payload_blob TEXT NOT NULL
    );
  `);
};

const addActivity = (
  db: Database.Database,
  input: {
    id: string; at: number; session: string; turn: string; tool: string;
    /** V20 — the tool-loop round. V22 admission measures depth in rounds, so a
     *  fixture that omits it carries an EMPTY `round_ordinals`, reads as "cannot
     *  judge", and raises no offer at all. */
    round?: number;
  },
): void => {
  db.prepare('INSERT INTO audit_activities (key, data) VALUES (?, ?)').run(
    input.id,
    JSON.stringify({
      activity_id: input.id,
      timestamp: input.at,
      action: 'chat_tool_call',
      target: `${input.session}:${input.turn}:${input.tool}`,
      detail: JSON.stringify({
        status: 'ok',
        ...(input.round !== undefined ? { round_index: input.round } : {}),
      }),
    }),
  );
};

interface FakeAsk {
  ask_id: string;
  /** D-335 slice W3 — what the owner reads. */
  text: string;
  handler_kind: string;
  handler_payload: Record<string, unknown>;
  options: ReadonlyArray<{ id: string; label: string }>;
  status: 'open' | 'answered' | 'cancelled';
}

/** The notification block's contract, as much of it as this depends on. */
const fakeNotifier = () => {
  const asks = new Map<string, FakeAsk>();
  const handlers = new Map<
    string,
    (
      payload: Record<string, unknown>,
      answer: { option: string; answered_at: number },
    ) => void | Promise<void>
  >();
  let seq = 0;
  const notifier: ExecutionCaseOfferNotifier = {
    ask: async (message, options, handler) => {
      seq += 1;
      const ask_id = `ask-${seq}`;
      asks.set(ask_id, {
        ask_id,
        text: message.text,
        handler_kind: handler.kind,
        handler_payload: handler.payload,
        options: options.map((option) => ({ ...option })),
        status: 'open',
      });
      return { ask_id };
    },
    cancelAsk: async (ask_id) => {
      const row = asks.get(ask_id);
      if (!row || row.status !== 'open') return 'not_open';
      row.status = 'cancelled';
      return 'cancelled';
    },
    listOpenAsks: async () =>
      [...asks.values()].filter((row) => row.status === 'open'),
    registerAskHandler: (kind, handler) => {
      handlers.set(kind, handler);
    },
  };
  return {
    notifier,
    asks,
    open: () => [...asks.values()].filter((row) => row.status === 'open'),
    /** Deliver an answer the way the block would — by handler kind. */
    answer: async (ask_id: string, option: string) => {
      const row = asks.get(ask_id);
      if (!row || row.status !== 'open') return;
      row.status = 'answered';
      await handlers.get(row.handler_kind)?.(
        row.handler_payload,
        { option, answered_at: 5_000 },
      );
    },
  };
};

const caseKeyOf = (observation: CaseSourceObservation): string =>
  executionCaseKey({
    governing_contract_id: observation.governing_contract_id,
    principal_key: observation.principal_key,
    request_shape_hash: requestShapeHash(observation.request_shape),
    policy_fingerprint: observation.policy_fingerprint,
  });

const fixture = (options: { withOfferSwitch?: boolean; browser?: BrowserFlowRecorder } = {}) => {
  const db = new Database(':memory:');
  cleanups.push(() => db.close());
  schema(db);
  const key = keyProvider();
  const anchorStore = createExecutionSpanAnchorStore(db, key);
  const reportStore = createExecutionReportStore(db, key);
  const caseStore = createExecutionCaseStore(db, key);
  const dissectionStore = createExecutionSpanDissectionStore(db, key);
  const interventionStore = createCaseInterventionStore(
    db, key, new TextEncoder().encode('offer-lifecycle-secret'),
  );
  const feedbackStore = createExecutionCaseFeedbackStore(db);
  const verificationStore = createExecutionCaseVerificationStore(db);
  const tools = registry();
  const compiler = createExecutionCaseCompiler({
    db, anchorStore, reportStore, caseStore, dissectionStore,
    feedbackStore, verificationStore, registry: tools,
  });
  let clock = 1_000;
  const lifecycle = createExecutionCaseLifecycle({
    anchorStore, reportStore, caseStore: undefined as never, dissectionStore,
    compiler, registry: tools, interventionStore, now: () => (clock += 1),
  } as Parameters<typeof createExecutionCaseLifecycle>[0]);
  const feedbackRecorder = createExecutionCaseFeedbackRecorder({
    anchorStore, feedbackStore, reportStore, caseStore, interventionStore,
    compiler, now: () => (clock += 1),
  });
  const notifications = fakeNotifier();
  // ⚠ THE SWITCH IS GENUINELY ABSENT unless a test asks for it. Wiring an
  // always-true getter by default would make "absent means ON" assert against a
  // WIRED switch returning true — a different claim, and the one the production
  // fail-toward rule does not rest on.
  let offerEnabled = true;
  // D-335 slice W3 — the flows "That was right" keeps.
  const kept: Array<{ session_id: string; root_request_id: string; kept_at: number; steps: BrowserFlowStep[] }> = [];
  const offers = createExecutionCaseOfferLifecycle({
    notifier: notifications.notifier,
    compiler,
    caseStore,
    feedback: feedbackRecorder,
    caseKeyOf,
    ...(options.withOfferSwitch
      ? { isOfferEnabled: () => offerEnabled }
      : {}),
    ...(options.browser
      ? { browserFlows: options.browser, keepBrowserFlow: async (flow) => { kept.push(flow); } }
      : {}),
  });
  offers.registerAnswerHandler();
  return {
    db, anchorStore, caseStore, compiler, lifecycle, feedbackRecorder,
    notifications, offers, kept,
    /** No-op unless the fixture was built `{ withOfferSwitch: true }`. */
    setOfferEnabled: (value: boolean) => {
      offerEnabled = value;
    },
  };
};

/** One complete turn: a request, its governed calls (each a round of its own), finalization. */
const runTurn = async (
  f: ReturnType<typeof fixture>,
  input: { root: string; session?: string; turn: string; prompt?: string; tools?: readonly string[] },
): Promise<void> => {
  const session = input.session ?? 's1';
  await f.anchorStore.openSpan({
    root_request_id: input.root,
    session_id: session,
    surface: 'chat',
    root_request: input.prompt ?? 'send the quarterly report to the customer',
    turn_id: input.turn,
    now: 100,
  });
  // ⚠ V22 — three distinct NON-core rounds, or admission refuses and every test
  // below reads as "the offer never fired" for a reason that has nothing to do
  // with its subject.
  (input.tools ?? ['acme/invoice-book', 'acme/ledger-post', 'mail.send']).forEach((tool, round) =>
    addActivity(f.db, {
      id: `${input.root}-${round}`, at: 101 + round, session, turn: input.turn, tool, round,
    }));
  await f.lifecycle.finalizeTurn({ session_id: session, turn_id: input.turn });
};

describe('D-219 slice 9c — when the offer is raised', () => {
  it('asks about a turn that did real work, and the ask names that turn', async () => {
    const f = fixture();
    await runTurn(f, { root: 'r1', turn: 't1' });
    const raised = await f.offers.offerForTurn({
      session_id: 's1',
      turn_id: 't1',
    });
    expect(raised).not.toBeNull();
    const [ask] = f.notifications.open();
    expect(ask!.handler_kind).toBe(EXECUTION_CASE_OFFER_ASK_KIND);
    expect(ask!.handler_payload).toMatchObject({
      session_id: 's1',
      turn_id: 't1',
      root_request_id: 'r1',
    });
    // Every option is one the substrate would actually file.
    expect(ask!.options.map((option) => option.id))
      .toEqual(['accepted', 'corrected', 'rejected', 'undone']);
  });

  it('asks ONCE per span, however many turns the stream runs', async () => {
    // `update` fires per middleware turn. Nothing calls `requestContinue` on
    // today's chat path, so that is once per user message — but a stream that
    // ever ran several turns must not raise an ask per turn about one request.
    const f = fixture();
    await runTurn(f, { root: 'r1', turn: 't1' });
    const first = await f.offers.offerForTurn({ session_id: 's1', turn_id: 't1' });
    await f.offers.offerForTurn({ session_id: 's1', turn_id: 't1' });
    await f.offers.offerForTurn({ session_id: 's1', turn_id: 't1' });
    // ⚠ Counting OPEN asks is not enough, and a mutation proved it: dropping
    // the dedup makes each call cancel the previous ask and raise a fresh one,
    // which still leaves exactly one open — while delivering the owner three
    // notifications about one unchanged turn. The claim is that nothing was
    // RAISED again, so the count of asks ever minted is what must be asserted.
    expect(f.notifications.asks.size).toBe(1);
    expect(f.notifications.open().map((ask) => ask.ask_id))
      .toEqual([first!.ask_id]);
  });

  it('asks about a job that looked in the files twice, and keeps it when the owner says it was right', async () => {
    // Owner ruling of 2026-08-21: a repeated core read counts once. Until 2026-12-25 only the
    // reason in the diagnostics followed it, and this job was never asked about.
    const f = fixture();
    await runTurn(f, { root: 'r1', turn: 't1',
      tools: ['file.search', 'file.search', 'acme/invoice-book', 'acme/ledger-post', 'mail.send'] });
    const raised = await f.offers.offerForTurn({ session_id: 's1', turn_id: 't1' });
    await f.notifications.answer(raised!.ask_id, 'accepted');
    expect((await f.caseStore.listAll()).map((row) => row.flows[0]!.user_acceptances)).toEqual([1]);
  });

  it('stays quiet about a job that sent the same thing again', async () => {
    const f = fixture();
    await runTurn(f, { root: 'r1', turn: 't1',
      tools: ['file.search', 'mail.send', 'acme/invoice-book', 'acme/ledger-post', 'mail.send'] });
    expect(await f.offers.offerForTurn({ session_id: 's1', turn_id: 't1' })).toBeNull();
  });

  it('does not ask about a turn that did nothing', async () => {
    // No governed work ⇒ 9a records no observation ⇒ nothing to ask about. The
    // owner is never interrupted about a plain conversational turn.
    const f = fixture();
    await f.anchorStore.openSpan({
      root_request_id: 'quiet', session_id: 's1', surface: 'chat',
      root_request: 'what did I ask you yesterday', turn_id: 'tq', now: 100,
    });
    await f.lifecycle.finalizeTurn({ session_id: 's1', turn_id: 'tq' });
    expect(await f.offers.offerForTurn({ session_id: 's1', turn_id: 'tq' }))
      .toBeNull();
    expect(f.notifications.open()).toHaveLength(0);
  });

  it('does not ask again once a case already covers the shape', async () => {
    // The rate limiter, and it is principled rather than a cadence: the owner
    // answering a second time changes nothing.
    const f = fixture();
    await runTurn(f, { root: 'r1', turn: 't1' });
    const first = await f.offers.offerForTurn({ session_id: 's1', turn_id: 't1' });
    await f.notifications.answer(first!.ask_id, 'accepted');
    expect(await f.caseStore.listAll()).toHaveLength(1);

    // A second, identical request — same shape, same flow, new span.
    await runTurn(f, { root: 'r2', turn: 't2' });
    expect(await f.offers.offerForTurn({ session_id: 's1', turn_id: 't2' }))
      .toBeNull();
  });
});

describe('D-219 slice 9c — an offer nobody answers', () => {
  it('is retired by the owner\'s NEXT request, not by a clock', async () => {
    const f = fixture();
    await runTurn(f, { root: 'r1', turn: 't1' });
    const raised = await f.offers.offerForTurn({ session_id: 's1', turn_id: 't1' });
    expect(f.notifications.open()).toHaveLength(1);

    // The next user message opens a fresh root — that, and only that, is what
    // says the owner moved on. §4.2 forbids deriving it from elapsed time.
    await f.anchorStore.openSpan({
      root_request_id: 'r2', session_id: 's1', surface: 'chat',
      root_request: 'now book the follow-up call', turn_id: 't2', now: 200,
    });
    expect(await f.offers.retireSupersededOffers({
      session_id: 's1',
      turn_id: 't2',
    })).toBe(1);
    expect(f.notifications.open()).toHaveLength(0);
    expect(f.notifications.asks.get(raised!.ask_id)!.status).toBe('cancelled');
  });

  it('SURVIVES the turns of its own span — the witness the rule permits', async () => {
    // ⛔ The case that separates "retires what the owner moved past" from
    // "retires everything". A tool-loop turn of the SAME request resolves to
    // the same root, and cancelling there would kill the ask before the owner
    // ever saw the answer it is asking about.
    const f = fixture();
    await runTurn(f, { root: 'r1', turn: 't1' });
    await f.offers.offerForTurn({ session_id: 's1', turn_id: 't1' });
    expect(f.anchorStore.anchorTurn({
      root_request_id: 'r1', session_id: 's1', turn_id: 't1-continued',
      origin_turn_id: 't1', now: 150,
    })).toBe(true);
    expect(await f.offers.retireSupersededOffers({
      session_id: 's1',
      turn_id: 't1-continued',
    })).toBe(0);
    expect(f.notifications.open()).toHaveLength(1);
  });

  it('keeps an offer when the new turn has no resolvable span', async () => {
    // Fail-safe direction: an unresolvable turn says nothing about whether the
    // owner moved on, and a wrongly-cancelled ask loses an answer for good.
    const f = fixture();
    await runTurn(f, { root: 'r1', turn: 't1' });
    await f.offers.offerForTurn({ session_id: 's1', turn_id: 't1' });
    expect(await f.offers.retireSupersededOffers({
      session_id: 's1',
      turn_id: 'never-anchored',
    })).toBe(0);
    expect(f.notifications.open()).toHaveLength(1);
  });

  it('leaves another session\'s offer alone', async () => {
    const f = fixture();
    await runTurn(f, { root: 'r1', turn: 't1' });
    await f.offers.offerForTurn({ session_id: 's1', turn_id: 't1' });
    await runTurn(f, { root: 'r-other', session: 's2', turn: 't-other' });
    expect(await f.offers.retireSupersededOffers({
      session_id: 's2',
      turn_id: 't-other',
    })).toBe(0);
    expect(f.notifications.open()).toHaveLength(1);
  });
});

describe('D-219 slice 9c — the answer completes the loop', () => {
  it('routes the owner\'s verdict into the EXISTING feedback rpc, and a case forms', async () => {
    // ⛔ THE POINT OF THE WHOLE ARC, asserted end to end. Before 9a this turn
    // recorded nothing; before 9c nothing asked. An owner acceptance is firm
    // evidence, so one answer admits — nothing else in the corpus would.
    const f = fixture();
    await runTurn(f, { root: 'r1', turn: 't1' });
    expect(await f.caseStore.listAll()).toEqual([]);

    const raised = await f.offers.offerForTurn({ session_id: 's1', turn_id: 't1' });
    await f.notifications.answer(raised!.ask_id, 'accepted');

    const cases = await f.caseStore.listAll();
    expect(cases).toHaveLength(1);
    expect(cases[0]!.outcome_strength.evidence_families)
      .toContain('typed_acceptance');
    expect(cases[0]!.flows[0]!.user_acceptances).toBe(1);
  });

  it('records a CORRECTION as a correction, not as an acceptance', async () => {
    const f = fixture();
    await runTurn(f, { root: 'r1', turn: 't1' });
    const raised = await f.offers.offerForTurn({ session_id: 's1', turn_id: 't1' });
    await f.notifications.answer(raised!.ask_id, 'corrected');
    const cases = await f.caseStore.listAll();
    expect(cases).toHaveLength(1);
    expect(cases[0]!.outcome_strength).toMatchObject({
      positive: 0,
      negative: 1,
    });
    expect(cases[0]!.flows[0]!.user_corrections).toBe(1);
  });

  it('records NOTHING for an option outside the feedback vocabulary', async () => {
    // The payload is persisted JSON that outlives the code that wrote it, so
    // the option is re-checked here rather than trusted.
    const f = fixture();
    await runTurn(f, { root: 'r1', turn: 't1' });
    const raised = await f.offers.offerForTurn({ session_id: 's1', turn_id: 't1' });
    await f.notifications.answer(raised!.ask_id, 'dismiss');
    expect(await f.caseStore.listAll()).toEqual([]);
  });
});

describe('D-219 slice 9c — the owner\'s switch', () => {
  it('resolves the roster OFF-ANYWHERE-WINS, and an empty roster is ON', () => {
    // The pref is per-INSTANCE but the ask is raised once for the whole server,
    // so the roster is collapsed in the QUIET direction: a device that declined
    // the question silences it everywhere. Wrongly asking trains away the one
    // signal the arc depends on; wrongly staying quiet costs a case the owner
    // can recreate by doing the work again.
    expect(executionCaseOfferEnabled([])).toBe(true);
    expect(executionCaseOfferEnabled([undefined])).toBe(true);
    expect(executionCaseOfferEnabled([{}])).toBe(true);
    expect(executionCaseOfferEnabled([
      { 'chat.execution_case_offer': true },
      { 'chat.execution_case_offer': true },
    ])).toBe(true);
    // ⛔ One device off ⇒ off, even when every other device wants it.
    expect(executionCaseOfferEnabled([
      { 'chat.execution_case_offer': true },
      { 'chat.execution_case_offer': false },
      { 'chat.execution_case_offer': true },
    ])).toBe(false);
    // A device that has never written the key is not an opt-out.
    expect(executionCaseOfferEnabled([
      {},
      { 'chat.execution_case_offer': true },
    ])).toBe(true);
  });

  it('is ON by default — an unwired switch must not silence the ask', async () => {
    // ⚠ THE FAIL-TOWARD DIRECTION, asserted rather than assumed. A composition
    // that forgets to wire the switch keeps asking; a silenced ask looks exactly
    // like a working one until someone notices the corpus never grew.
    const f = fixture();               // built with no `isOfferEnabled`
    await runTurn(f, { root: 'r1', turn: 't1' });
    expect(await f.offers.offerForTurn({ session_id: 's1', turn_id: 't1' }))
      .not.toBeNull();
  });

  it('OFF stops the raise and leaves the retirement running', async () => {
    // ⛔ THE ASYMMETRY IS THE POINT. An ask raised while the switch was on is
    // still open after it goes off, and the retirement path is the only thing
    // that closes it — gating both would strand it forever.
    const f = fixture({ withOfferSwitch: true });
    await runTurn(f, { root: 'r1', turn: 't1' });
    const raised = await f.offers.offerForTurn({ session_id: 's1', turn_id: 't1' });
    expect(raised).not.toBeNull();

    f.setOfferEnabled(false);

    // A second span, now that the owner has switched the question off.
    await runTurn(f, { root: 'r2', turn: 't2' });
    expect(await f.offers.offerForTurn({ session_id: 's1', turn_id: 't2' }))
      .toBeNull();
    expect(f.notifications.asks.size).toBe(1);
    // …and the one raised BEFORE the switch is still retired by the next turn.
    expect(await f.offers.retireSupersededOffers({
      session_id: 's1',
      turn_id: 't2',
    })).toBe(1);
    expect(f.notifications.open()).toHaveLength(0);
  });

  it('reads the switch LIVE, so a toggle applies to the next turn', async () => {
    const f = fixture({ withOfferSwitch: true });
    f.setOfferEnabled(false);
    await runTurn(f, { root: 'r1', turn: 't1' });
    expect(await f.offers.offerForTurn({ session_id: 's1', turn_id: 't1' }))
      .toBeNull();

    f.setOfferEnabled(true);
    await runTurn(f, { root: 'r2', turn: 't2' });
    expect(await f.offers.offerForTurn({ session_id: 's1', turn_id: 't2' }))
      .not.toBeNull();
  });
});

describe('D-219 slice 9c — the seams that carry it', () => {
  it('the composer builds nothing until a notification block is published', async () => {
    // ⛔ A CALL SITE IS NOT A WIRED SEAM. The lifecycle and the middleware can
    // both be right while nothing connects them, so the composition is asserted
    // here rather than assumed from the two unit tests above.
    const db = new Database(':memory:');
    cleanups.push(() => db.close());
    schema(db);
    const key = keyProvider();
    const composed = composeExecutionCases({
      db,
      chatKeyProvider: key,
      registry: registry(),
      getSpanAnchorDeps: () => ({
        store: createExecutionSpanAnchorStore(db, key),
        mintRootRequestId: () => 'unused',
      }),
    });
    expect(composed.getExecutionCaseOfferLifecycle()).toBeUndefined();

    const notifications = fakeNotifier();
    const registered: string[] = [];
    composed.publishExecutionCaseOfferNotifier({
      ...notifications.notifier,
      registerAskHandler: (kind, handler) => {
        registered.push(kind);
        notifications.notifier.registerAskHandler(kind, handler);
      },
    });
    expect(composed.getExecutionCaseOfferLifecycle()).toBeDefined();
    // The ANSWER route registers at publish, not at the first live turn: boot
    // recovery re-dispatches answered-but-unhandled asks exactly once, so a
    // verdict given while the server was down would otherwise be dropped.
    expect(registered).toEqual([EXECUTION_CASE_OFFER_ASK_KIND]);

    // Idempotent — a second publish must not register a second handler for the
    // same kind, which would record the owner's one verdict twice.
    composed.publishExecutionCaseOfferNotifier(notifications.notifier);
    expect(registered).toEqual([EXECUTION_CASE_OFFER_ASK_KIND]);
  });

  it('says when the owner asked, in their time zone: with two conversations open, "to answer that" meant neither', async () => {
    const db = new Database(':memory:'); cleanups.push(() => db.close()); schema(db);
    const key = keyProvider(); const anchorStore = createExecutionSpanAnchorStore(db, key); let zone = 'America/New_York';
    const composed = composeExecutionCases({ db, chatKeyProvider: key, registry: registry(), timeZone: () => zone,
      getSpanAnchorDeps: () => ({ store: anchorStore, mintRootRequestId: () => 'unused' }) });
    const notifications = fakeNotifier();
    composed.publishExecutionCaseOfferNotifier(notifications.notifier);
    const turn = async (root: string, session: string, prompt: string) => {
      await runTurn({ db, anchorStore, lifecycle: composed.lifecycle } as unknown as ReturnType<typeof fixture>, { root, session, turn: `t-${root}`, prompt });
      // A turn that carries the request on, an hour later, is not when it was asked.
      await anchorStore.anchorTurn({ session_id: session, turn_id: `t-${root}-2`, root_request_id: root, now: 3_600_100 });
      await composed.getExecutionCaseOfferLifecycle()!.offerForTurn({ session_id: session, turn_id: `t-${root}` });
      return notifications.open().find(ask => ask.handler_payload.session_id === session)!.text;
    };
    // `runTurn` opens the request at the epoch, which is the evening before in New York.
    expect(await turn('r1', 's1', 'send the quarterly report to Wren')).toBe('Recued worked through 3 steps to answer what you asked on Wed 31 Dec at 19:00.'
      + ' Telling it how the result turned out lets it go straight there next time.');
    zone = 'Europe/Berlin';
    expect(await turn('r2', 's2', 'send the yearly report to Wren')).toContain('to answer what you asked on Thu 1 Jan at 01:00.');
  });

  describe('a job done with a pack\'s own actions (D-428 §5.3)', () => {
    // Chat calls them beside its registry, which knows none of them: until 2026-12-25 one such call left the job unjudged.
    const act = (op: string): string => `recued_op_acme.office.document.${op}`;
    const CLASS: Record<string, 'read' | 'write'> = { [act('view')]: 'read', [act('copy')]: 'write', [act('batch')]: 'write' };
    const office = () => {
      const db = new Database(':memory:'); cleanups.push(() => db.close()); schema(db);
      const key = keyProvider(); const anchorStore = createExecutionSpanAnchorStore(db, key); const state = { installed: true };
      const composed = composeExecutionCases({ db, chatKeyProvider: key, registry: registry(),
        packActionOf: (name) => (state.installed && CLASS[name] !== undefined
          ? { name, tier: 2, description: '', arg_schema: {}, topic_tags: [], classification: CLASS[name]!, risk_tier: CLASS[name]!, concurrency_safe: false }
          : null),
        getSpanAnchorDeps: () => ({ store: anchorStore, mintRootRequestId: () => 'unused' }) });
      const notifications = fakeNotifier();
      composed.publishExecutionCaseOfferNotifier(notifications.notifier);
      const ask = async (tools: readonly string[]) => {
        await runTurn({ db, anchorStore, lifecycle: composed.lifecycle } as unknown as ReturnType<typeof fixture>, { root: 'r1', turn: 't1', tools });
        return composed.getExecutionCaseOfferLifecycle()!.offerForTurn({ session_id: 's1', turn_id: 't1' });
      };
      return { state, composed, notifications, ask };
    };

    it.each([
      ['fills a copy of a file from another one', [act('view'), act('view'), act('copy'), act('batch')], true],
      ['and sends it', ['file.search', act('view'), act('batch'), 'mail.send'], true],
      ['only opens files, however many', [act('view'), act('view'), act('view'), act('view')], false],
      ['makes the same change again', [act('view'), act('copy'), act('batch'), act('batch')], false],
      ['calls one that is not installed', [act('view'), act('copy'), act('batch'), act('gone')], false],
    ])('one that %s', async (_what, tools, asked) => {
      expect(await office().ask(tools) !== null).toBe(asked);
    });

    it('is kept, and rests while its pack is not installed', async () => {
      const f = office();
      await f.notifications.answer((await f.ask([act('view'), act('copy'), act('batch')]))!.ask_id, 'accepted');
      const flows = async () => (await f.composed.caseStore.listAll()).flatMap((row) => row.flows.map((flow) => [flow.tools, flow.stale]));
      const tools = [act('view'), act('copy'), act('batch')];
      expect(await flows()).toEqual([[tools, false]]);
      f.state.installed = false; await f.composed.compiler.rebuild();
      expect((await flows()).filter(([, stale]) => stale === false)).toEqual([]);
      f.state.installed = true; await f.composed.compiler.rebuild();
      expect(await flows()).toEqual([[tools, false]]);
    });
  });

  it('the app is told which conversation the ask is about, and no other ask names one', async () => {
    const pending = (ask_id: string, handler_kind: string) => ({ ask_id, message: { text: 'Worth remembering?' }, options: [], handler_kind,
      handler_payload: { session_id: 's1' }, status: 'open', created_at: ask_id === 'offer' ? 2 : 1, fanout_channels: [] });
    const { asks } = await handlePendingAsks({ listOpenAsks: async () => [pending('offer', EXECUTION_CASE_OFFER_ASK_KIND), pending('other', 'peer.ask')] } as never);
    expect(asks.map(ask => [ask.ask_id, ask.chat_session_id])).toEqual([['offer', 's1'], ['other', undefined]]);
  });

  it('the chat stream builds the finalizer WITH its offer halves', async () => {
    // Before 9c the finalizer had no `prompt` hook at all, so its presence is
    // the seam: the retirement half only runs if the stream composed it.
    const retired: string[] = [];
    const middlewares = createChatStreamMiddlewares({
      getExecutionCaseLifecycle: () => ({ finalizeTurn: async () => {} } as never),
      getExecutionCaseOfferLifecycle: (): ExecutionCaseOfferLifecycle => ({
        retireSupersededOffers: async (input) => {
          retired.push(input.turn_id);
          return 0;
        },
        offerForTurn: async () => null,
        registerAnswerHandler: () => {},
      }),
      now: () => 0,
    } as never);
    const finalizer = middlewares.find((middleware) =>
      middleware.id === EXECUTION_CASE_FINALIZER_MIDDLEWARE_ID);
    expect(finalizer?.prompt).toBeDefined();
    await finalizer!.prompt!({
      session_id: 's1',
      turn_id: 't-wired',
      state: new Map(),
    } as never);
    expect(retired).toEqual(['t-wired']);
  });
});

describe('D-219 slice 9c — the middleware that runs it', () => {
  const turnCtx = (session_id: string, turn_id: string) =>
    ({ session_id, turn_id, state: new Map<string, unknown>() });

  it('retires before the turn and offers after it', async () => {
    const calls: string[] = [];
    const offers = {
      retireSupersededOffers: async () => {
        calls.push('retire');
        return 0;
      },
      offerForTurn: async () => {
        calls.push('offer');
        return null;
      },
      registerAnswerHandler: () => {},
    } satisfies ExecutionCaseOfferLifecycle;
    const middleware = createExecutionCaseFinalizerSource(
      () => ({
        finalizeTurn: async () => {
          calls.push('finalize');
        },
      } as never),
      () => offers,
    );
    await middleware.prompt?.(turnCtx('s1', 't1') as never);
    await middleware.update?.(turnCtx('s1', 't1') as never);
    // ⛔ The offer is decided from the observation finalization just recorded,
    // so the order is load-bearing, not incidental.
    expect(calls).toEqual(['retire', 'finalize', 'offer']);
  });

  it('is a faithful no-op when no offer lifecycle is wired', async () => {
    let finalized = 0;
    const middleware = createExecutionCaseFinalizerSource(() => ({
      finalizeTurn: async () => {
        finalized += 1;
      },
    } as never));
    await middleware.prompt?.(turnCtx('s1', 't1') as never);
    await middleware.update?.(turnCtx('s1', 't1') as never);
    expect(finalized).toBe(1);
  });

  it('never lets a failing offer cost the turn', async () => {
    // Advisory end to end (#13/#23): a notification failure must not surface as
    // a chat failure. Finalization still ran.
    let finalized = 0;
    const middleware = createExecutionCaseFinalizerSource(
      () => ({
        finalizeTurn: async () => {
          finalized += 1;
        },
      } as never),
      () => ({
        retireSupersededOffers: async () => {
          throw new Error('notification channel down');
        },
        offerForTurn: async () => {
          throw new Error('notification channel down');
        },
        registerAnswerHandler: () => {},
      }),
    );
    await expect(middleware.prompt?.(turnCtx('s1', 't1') as never))
      .resolves.toBeUndefined();
    await expect(middleware.update?.(turnCtx('s1', 't1') as never))
      .resolves.toBeUndefined();
    expect(finalized).toBe(1);
  });
});

// D-335 slice W3 — a turn that worked in the owner's browser: the ask says how many steps, and "That
// was right" keeps them as a flow to make a recipe of.
describe('D-335 slice W3 — the browser steps of a request, kept by the owner\'s answer', () => {
  const step = (label: string, value?: string): Omit<BrowserFlowStep, 'at'> => ({ do: value === undefined ? 'click' : 'type',
    url: 'https://github.com/new', title: 'New repository', element: { role: value === undefined ? 'button' : 'text box', label,
      selector: `#${label.toLowerCase().replace(/\s+/g, '-')}` }, ...(value !== undefined ? { value } : {}) });
  const browsed = async () => {
    const recorder = createBrowserFlowRecorder({ now: () => 1_000 });
    const f = fixture({ browser: recorder });
    // The request's turn ran two browser steps; another request's turn in the session ran one.
    recorder.bindRun('run-1', { session_id: 's1', turn_id: 't1' });
    recorder.record('run-1', step('Repository name', 'recued-notes'));
    recorder.record('run-1', step('Create repository'));
    await runTurn(f, { root: 'r0', turn: 't0', prompt: 'file the monthly invoice for acme' });
    recorder.bindRun('run-0', { session_id: 's1', turn_id: 't0' });
    recorder.record('run-0', step('Search'));
    await runTurn(f, { root: 'r1', turn: 't1' });
    await f.offers.offerForTurn({ session_id: 's1', turn_id: 't1' });
    const ask = f.notifications.open().find((open) => open.handler_payload.root_request_id === 'r1')!;
    return { recorder, f, ask };
  };

  it('the ask names how many steps the request did, never where or what was typed', async () => {
    const { ask } = await browsed();
    expect(ask.text).toBe('Recued worked through 3 steps to answer that. Telling it how the result turned out lets it go straight '
      + 'there next time. It also did 2 steps in your browser: saying it was right keeps them in Settings → Learning, to make a '
      + 'recipe of.');
    expect(ask.handler_payload).toMatchObject({ root_request_id: 'r1', browser_steps: 2 });
    expect(JSON.stringify(ask.handler_payload)).not.toContain('recued-notes');
  });

  it('"That was right" keeps the request\'s steps as a flow, and they leave memory', async () => {
    const { recorder, f, ask } = await browsed();
    await f.notifications.answer(ask.ask_id, 'accepted');
    expect(f.kept).toEqual([{ session_id: 's1', root_request_id: 'r1', kept_at: 5_000, steps: [
      { ...step('Repository name', 'recued-notes'), at: 1_000 }, { ...step('Create repository'), at: 1_000 }] }]);
    expect(recorder.stepsFor('s1', (turn) => turn === 't1')).toEqual([]);
    // The other request's step is not this request's to keep or drop.
    expect(recorder.stepsFor('s1', (turn) => turn === 't0')).toHaveLength(1);
  });

  it('any other answer keeps nothing, and the steps leave memory too', async () => {
    const { recorder, f, ask } = await browsed();
    await f.notifications.answer(ask.ask_id, 'rejected');
    expect(f.kept).toEqual([]);
    expect(recorder.stepsFor('s1', (turn) => turn === 't1')).toEqual([]);
  });

  it('a request that did nothing in the browser asks as before', async () => {
    const f = fixture({ browser: createBrowserFlowRecorder() });
    await runTurn(f, { root: 'r1', turn: 't1' });
    await f.offers.offerForTurn({ session_id: 's1', turn_id: 't1' });
    const [ask] = f.notifications.open();
    expect(ask!.text).not.toContain('browser');
    expect(ask!.handler_payload).not.toHaveProperty('browser_steps');
  });
});
