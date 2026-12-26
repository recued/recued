/** D-410 slice 12e, its third part — asking the contractor (§7.5; ruling 34: "Ask me each time", "Address, problem,
 *  name"). Once a tenant's repair is with the owner, Recued offers to email the contractor the automation's setting names
 *  for its kind, asking the owner every time; the email goes once they say yes, in a thread of its own; the
 *  contractor's answer, as its pass read it, books the day they give, which the tenant is told in their thread (on its
 *  own once learned, asking the owner otherwise, and every time when the answer names a cost or asks something); the
 *  owner is told what the contractor said, and their silence after 2 days.
 *  Through a real database and the automation's own store; Rental Book, the mailboxes and the owner's asks are
 *  stand-ins. The service's part (a contractor's answer handed to its own pass) is `ai-automation-service.test.ts`'s;
 *  the server's wiring, `d-410-slice-12e-contractor-composed.test.ts`'s. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AI_AUTOMATION_CONTRACTOR_ALWAYS_ASKS, AI_AUTOMATION_CONTRACTOR_REQUEST, AI_AUTOMATION_TENANT_REQUEST_ASK_KIND,
  AI_AUTOMATION_TENANT_REQUEST_DENY_WORDS, AI_AUTOMATION_TENANT_VISIT_ASK_OPTIONS, AI_AUTOMATION_TENANT_VISIT_BACK_WORDS,
  AI_AUTOMATION_TENANT_VISIT, AI_AUTOMATION_TENANT_VISIT_CHECK_WORDS, AI_AUTOMATION_TENANT_VISIT_NEW_EMAIL_WORDS, TENANT_REQUEST_TIMING,
  aiAutomationContractorRequestEmail,
  aiAutomationContractorRequestSettles, aiAutomationTenantVisitSettles, type AiAutomationTenantRequestSend,
} from '@recued/contracts';
import type { MailSendInput, MailSendResult } from '../collections/mail/mail-collection.js';
import { createAiAutomationStore } from '../ai-automation/ai-automation-store.js';
import { aiAutomationReplyReconciliationId } from '../ai-automation/case-reply.js';
import {
  AI_AUTOMATION_CONTRACTOR_NOT_OFFERED, AI_AUTOMATION_TENANT_HELD_RECHECK_MS, createAiAutomationTenantContractors,
  type TenantContractorMail,
} from '../ai-automation/tenant-contractors.js';
import type { AiAutomationTenancy } from '../ai-automation/tenant-requests.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';
import { mailThreadLinkKey } from '../storage/mail-work-store.js';
import { createPreapprovalCodec } from '../storage/preapproval-codec.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Monday 14 December 2026, 10:00 in London (UTC in winter). */
const T0 = Date.UTC(2026, 11, 14, 10);
const CONTRACT = 'rec_c1';
const JOE = { name: 'Joe\'s Plumbing', email: 'joe@plumbing.example' };
const TENANCY: AiAutomationTenancy = {
  contract_id: CONTRACT, live: true, start_date: '2026-06-01', rent: '950.50', tenant_name: 'Sam Lee', unit: 'Flat 2, Harbour House',
  address: '1 Quay Street', balance: '0.00',
};
/** All of a repair, as the tenant's pass read it. */
const TAP = {
  repair: 'the kitchen tap leaks', repair_where: 'the kitchen', repair_since: 'Monday', repair_access: 'any weekday morning',
  repair_kind: 'plumbing', essential: false,
};
/** 2026-12-24 — Recued words both emails itself: no AI wrote them. */
const AI_LINE = 'Sent by an AI assistant.';
/** The email the contractor reads, as Recued writes it from the case and Rental Book. */
const REQUEST = aiAutomationContractorRequestEmail({ contractor: JOE, unit: TENANCY.unit, address: TENANCY.address, tenant: 'Sam Lee',
  details: TAP }) as { subject: string; body: string };

const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()!.close(); });

type Settings = Record<string, unknown>;

const world = (opts: { settings?: Settings; autoOn?: boolean } = {}) => {
  const clock = { t: T0 };
  const db = new Database(':memory:');
  dbs.push(db);
  ensureChatSchema(db);
  const chats = createChatStore(db);
  const store = createAiAutomationStore(db, createPreapprovalCodec(() => new Uint8Array(32).fill(7)), () => clock.t);
  const dish = {
    current: { dish_id: 'dsh_desk', recipe_id: 'front-desk', enabled: true, ai_automation: {
      switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1',
      tenant_requests: { contractors: { plumbing: JOE } }, ...opts.settings,
    } as Settings },
  };
  const tenancy: { now: AiAutomationTenancy; broken: boolean; onRead?: () => void } = { now: { ...TENANCY }, broken: false };
  const boxes = new Map([['gmail-main', { send_capable: true, receives: true }]]);
  const reading = { on: true };
  const approval = { unavailable: false };
  const pause: { now?: string } = {};
  const auto = { on: opts.autoOn === true };
  const stop: { listed: Set<string>; broken: boolean } = { listed: new Set(), broken: false };
  const sent: Array<{ slug: string; input: MailSendInput }> = [];
  const mail: { fails?: string; claim?: string } = {};
  const claims = new Map<string, string>();
  const stored = new Map<string, TenantContractorMail>();
  const asks: Array<{ ask_id: string; message: { title: string; text: string }; options: readonly unknown[];
    meta: { kind: string; payload: Record<string, unknown> } }> = [];
  const cancelled: Array<{ ask_id: string; note: string }> = [];
  const notices: Array<{ dish_id: string; case_id: string; message: { title: string; text: string } }> = [];
  const timers: Array<{ ms: number; run: () => void; cancelled: boolean }> = [];
  /** D-410 slice 12e, its seventh part — how often the worker was told a case's timer moved. */
  const woke = { n: 0 };
  const start = () => createAiAutomationTenantContractors({
    store: createAiAutomationStore(db, createPreapprovalCodec(() => new Uint8Array(32).fill(7)), () => clock.t),
    dishById: (dish_id) => (dish_id === dish.current.dish_id ? dish.current : undefined),
    tenancy: async (contract_id) => {
      tenancy.onRead?.();
      return tenancy.broken || contract_id !== CONTRACT ? undefined : tenancy.now;
    },
    ownAddresses: () => new Set(['me@business.test']),
    mailbox: (slug) => boxes.get(slug),
    reads: (dish_id, slug) => dish_id === 'dsh_desk' && slug === 'gmail-main' && reading.on,
    sendMail: async (slug, input): Promise<MailSendResult> => {
      if (mail.fails !== undefined) {
        if (mail.claim !== undefined) claims.set(input.reconciliation_id!, mail.claim);
        throw new Error(mail.fails);
      }
      if (claims.get(input.reconciliation_id!) === 'sent') throw new Error('sent once already');
      sent.push({ slug, input });
      claims.set(input.reconciliation_id!, 'sent');
      return { source_id: `src_${String(sent.length)}`, message_id: `gm_${String(sent.length)}`, sent_at: clock.t, _id: null,
        _collection: 'data.mail', thread_id: `th-out-${String(sent.length)}` };
    },
    readMail: (ref) => stored.get(`${ref.slug}/${ref.record_id}`) ?? null,
    sendClaimStatus: (id) => claims.get(id) ?? null,
    paused: () => pause.now,
    autoOn: () => auto.on,
    stopListed: (email) => {
      if (stop.broken) throw new Error('locked');
      return stop.listed.has(email) ? { at: T0 - DAY, by: 'owner' } as never : undefined;
    },
    ask: async (message, options, meta) => {
      if (approval.unavailable) throw new Error('approval store unavailable');
      const ask_id = `ask_${String(asks.length + 1)}`;
      asks.push({ ask_id, message, options, meta });
      return { ask_id };
    },
    cancelAsk: async (ask_id, { note }) => { cancelled.push({ ask_id, note }); },
    notice: async (notice) => { notices.push(notice); },
    chatTitle: (chat_session_id) => chats.getSession(chat_session_id)?.title,
    ownerTimeZone: () => 'Europe/London',
    now: () => clock.t,
    after: (ms, run) => {
      const timer = { ms, run, cancelled: false };
      timers.push(timer);
      return () => { timer.cancelled = true; };
    },
    timersChanged: () => { woke.n += 1; },
  });
  let contractors = start();
  const restart = () => { contractors.dispose(); contractors = start(); };

  /** A tenant's repair, reported in full: its case in the tenant's playbook, with the owner. `n`: a tenant of their own. */
  const reported = async (n = 1, read: Record<string, string | boolean> = TAP): Promise<string> => {
    const thread_id = `th-tap-${String(n)}`;
    const record_id = `m${String(n)}`;
    const claim = await store.claim({ thread_key: mailThreadLinkKey({ slug: 'gmail-main', thread_id, seed_record_id: record_id }),
      dish_id: 'dsh_desk', sender: `Sam Lee <sam${n === 1 ? '' : String(n)}.lee@mail.example>`, slug: 'gmail-main', thread_id });
    const case_id = claim.case.case_id;
    const chat_session_id = `chat-${thread_id}`;
    chats.createSession({ id: chat_session_id, title: 'Kitchen tap', now: clock.t });
    store.switchToTenantRequest(case_id, CONTRACT);
    await store.rate(case_id, { rank: 'normal', rated: 'normal', forged: false, variables: read, chat_session_id });
    store.enqueue({ dish_id: 'dsh_desk', slug: 'gmail-main', record_id, case_id });
    stored.set(`gmail-main/${record_id}`, { subject: 'Kitchen tap', rfc_message_id: `${record_id}@mail.example`, thread_id });
    const stepped = store.step(case_id, { kind: 'message', at: clock.t, authenticated: true, read });
    expect(stepped?.repair).toBe(true);
    return case_id;
  };
  const lifeOf = (case_id: string) => {
    const held = store.caseById(case_id);
    if (held === null || held.life.playbook !== 'tenant_request') throw new Error('no tenant case');
    return held.life;
  };
  const actions = (case_id: string) => db.prepare(`SELECT tool_name, decision, outcome, settles FROM ai_automation_actions
    WHERE case_id=? ORDER BY rowid`).all(case_id) as Array<{ tool_name: string; decision: string; outcome: string | null; settles: string }>;
  const askOf = (send: AiAutomationTenantRequestSend, nth = 0) =>
    asks.filter((ask) => ask.meta.payload.send === send)[nth];
  const answer = async (send: AiAutomationTenantRequestSend, option: 'yes' | 'no', nth = 0) => {
    const ask = askOf(send, nth);
    expect(ask, `no ${send} ask`).toBeDefined();
    await contractors.answer(ask!.meta.payload, option);
  };
  /** The contractor's email offered and raised, as the service does when a repair is told. */
  const offered = async (case_id: string) => {
    const offer = await contractors.offer(case_id);
    await offer.raise();
    return offer.says;
  };
  /** …said yes to, and its copy landed back in its own thread. */
  const asked = async (case_id: string, nth = 0) => {
    await offered(case_id);
    await answer('contractor', 'yes', nth);
    const out = sent.at(-1)!;
    await contractors.landed({ slug: 'gmail-main', record_id: `copy-${String(sent.length)}` },
      { thread_id: `th-joe-${String(sent.length)}`, reconciliation_id: out.input.reconciliation_id! });
    return out;
  };
  /** The contractor answers, as its pass read it. */
  const replies = (case_id: string, read: Record<string, string | boolean>, over: { authenticated?: boolean; other_sender?: boolean;
    unread?: boolean; repair_at?: number; new_email?: boolean } = {}) => contractors.answered(case_id, {
    at: clock.t, read, authenticated: over.authenticated ?? true,
    ...(over.other_sender === true ? { other_sender: true } : {}), ...(over.unread === true ? { unread: true } : {}),
    // D-410 slice 12e, its sixth part — in a new email of theirs.
    ...(over.new_email === true ? { new_email: true } : {}),
    thread: { repair_at: over.repair_at ?? lifeOf(case_id).reported_at! },
  });
  /** The timers scheduled and not yet run or cancelled, run now; done once each case's work they started is done (a
   *  withdrawal of nothing waits in the case's lane behind it). */
  const runTimers = async (...case_ids: string[]) => {
    for (const timer of timers.splice(0)) if (!timer.cancelled) timer.run();
    for (const case_id of case_ids) await contractors.withdraw(case_id, 'nothing', undefined, []);
  };
  /** What an ask opens with, before the email it would send: its news. */
  const newsOf = (send: AiAutomationTenantRequestSend, nth = 0) => askOf(send, nth)!.message.text.split('\n\n')[0];
  /** The last row of an ask's text: what its No does. */
  const denyRow = (send: AiAutomationTenantRequestSend, nth = 0) => askOf(send, nth)!.message.text.split('\n').at(-1);
  const turnsOf = (case_id: string) => (db.prepare(`SELECT turn_id FROM ai_automation_actions WHERE case_id=? AND tool_name=?
    ORDER BY rowid`).all(case_id, AI_AUTOMATION_TENANT_VISIT) as Array<{ turn_id: string }>).map((row) => row.turn_id);
  return {
    approval, restart, db, store, chats, contractors, clock, dish, tenancy, boxes, reading, pause, auto, stop, sent, mail, claims, stored, asks,
    cancelled, notices, timers, woke, reported, lifeOf, actions, askOf, answer, offered, asked, replies, runTimers, newsOf, denyRow, turnsOf,
  };
};

describe('the contractor\'s email: asked every time ("Ask me each time")', () => {
  it('is offered once the repair is with the owner, and asked: Recued\'s own email, from the tenant\'s mailbox, every detail shown', async () => {
    const w = world();
    const case_id = await w.reported();
    const offer = await w.contractors.offer(case_id);
    expect(offer.says).toBe('asked');
    // Raised when the caller says so (a Critical repair's notice goes first): nothing is asked before.
    expect(w.asks).toEqual([]);
    expect(await offer.raise()).toBe(true);
    expect(w.asks).toHaveLength(1);
    const ask = w.asks[0]!;
    expect(ask.meta).toEqual({ kind: AI_AUTOMATION_TENANT_REQUEST_ASK_KIND, payload: { case_id, action_id: expect.any(String), send: 'contractor' } });
    expect(ask.message.title).toBe('Email Joe\'s Plumbing about a repair?');
    // 2026-12-24 — it opens with the repair, which a notice of its own told beside it.
    expect(w.newsOf('contractor')).toBe('“Kitchen tap” is a repair to arrange, for Sam Lee in Flat 2, Harbour House: the kitchen tap'
      + ' leaks.\nThe automation keeps answering the tenant.');
    expect(ask.message.text).toContain(`Email: ${REQUEST.body}`);
    expect(ask.message.text).toContain('To: Joe\'s Plumbing, joe@plumbing.example');
    expect(ask.message.text).toContain(AI_AUTOMATION_CONTRACTOR_ALWAYS_ASKS);
    // A No hands nothing over: the ask says what it does, never the grid's "the case becomes yours".
    expect(ask.message.text).toContain(`If you deny: ${AI_AUTOMATION_TENANT_REQUEST_DENY_WORDS.contractor}`);
    expect(ask.message.text).not.toContain('the case becomes yours');
    // The tenant's name, never their address.
    expect(REQUEST.body).toContain('The tenant: Sam Lee');
    expect(ask.message.text).not.toContain('sam.lee@mail.example');
    expect(w.actions(case_id)).toEqual([{ tool_name: AI_AUTOMATION_CONTRACTOR_REQUEST, decision: 'ask', outcome: null,
      settles: aiAutomationContractorRequestSettles(CONTRACT, T0) }]);
    // Decided once: offered again, nothing more is asked.
    expect((await w.contractors.offer(case_id)).says).toBeUndefined();
  });

  it('asks even with Auto on: no cell lets it go on its own', async () => {
    const w = world({ autoOn: true, settings: { grid: { preset: 'hands_off' } } });
    const case_id = await w.reported();
    expect(await w.offered(case_id)).toBe('asked');
    expect(w.sent).toEqual([]);
  });

  it('yes: it goes, its thread kept before it goes; the case asks the contractor, and their silence is looked at in 2 days', async () => {
    const w = world();
    const case_id = await w.reported();
    await w.offered(case_id);
    w.clock.t += HOUR;
    await w.answer('contractor', 'yes');
    expect(w.sent).toEqual([{ slug: 'gmail-main', input: {
      to: [JOE.email], subject: REQUEST.subject, body_text: `${REQUEST.body}\n\n${AI_LINE}`,
      reconciliation_id: aiAutomationReplyReconciliationId(case_id, aiAutomationContractorRequestSettles(CONTRACT, T0)),
    } }]);
    expect(w.lifeOf(case_id)).toMatchObject({ state: 'contractor_asked', contractor_asked_at: T0 + HOUR, handed_over: false });
    expect(w.store.caseById(case_id)!.timer_at).toBe(T0 + HOUR + TENANT_REQUEST_TIMING.contractor_late_ms);
    // Its seventh part — the worker, asleep until a timer it knew of, is told to look again.
    expect(w.woke.n).toBe(1);
    expect(w.store.contractorEmailed(case_id, T0, 'JOE@Plumbing.Example')).toBe(true);
    expect(w.store.contractorEmailed(case_id, T0 - DAY, JOE.email)).toBe(false);
    expect(w.actions(case_id).map((action) => action.outcome)).toEqual(['approved']);
    // Its thread is the case's as it goes, for the contractor's answer: its copy may never land. One that does says the same.
    const key = mailThreadLinkKey({ slug: 'gmail-main', thread_id: 'th-out-1', seed_record_id: 'copy-1' });
    expect(w.store.contractorThreadOf(key)).toMatchObject({ case_id, repair_at: T0 });
    await w.contractors.landed({ slug: 'gmail-main', record_id: 'copy-1' },
      { thread_id: 'th-out-1', reconciliation_id: w.sent[0]!.input.reconciliation_id! });
    expect(w.store.contractorThreadOf(key)).toMatchObject({ case_id, repair_at: T0 });
  });

  it('no: nothing goes, and the owner arranges it; the case is not handed over', async () => {
    const w = world();
    const case_id = await w.reported();
    await w.offered(case_id);
    await w.answer('contractor', 'no');
    expect(w.sent).toEqual([]);
    expect(w.lifeOf(case_id)).toMatchObject({ state: 'with_owner', handed_over: false });
    expect(w.actions(case_id).map((action) => action.outcome)).toEqual(['denied']);
  });

  it('is not offered, saying why, when it cannot go; one with no email address is not offered at all', async () => {
    const reasons: Array<[string, (w: ReturnType<typeof world>) => void, string]> = [
      ['Rental Book unreadable', (w) => { w.tenancy.broken = true; }, AI_AUTOMATION_CONTRACTOR_NOT_OFFERED.no_tenancy],
      ['no address', (w) => { w.tenancy.now = { ...TENANCY, address: undefined } as never; }, 'Rental Book holds no address for Harbour House'],
      ['cannot send', (w) => { w.boxes.set('gmail-main', { send_capable: false, receives: true }); }, AI_AUTOMATION_CONTRACTOR_NOT_OFFERED.cannot_send],
      ['not read', (w) => { w.reading.on = false; }, AI_AUTOMATION_CONTRACTOR_NOT_OFFERED.not_read],
      ['paused', (w) => { w.pause.now = 'Pause AI'; }, AI_AUTOMATION_CONTRACTOR_NOT_OFFERED.paused],
      ['own address', (w) => { w.dish.current.ai_automation = { ...w.dish.current.ai_automation,
        tenant_requests: { contractors: { plumbing: { name: 'Me', email: 'me@business.test' } } } }; }, AI_AUTOMATION_CONTRACTOR_NOT_OFFERED.own_address],
      ['stop listed', (w) => { w.stop.listed.add(JOE.email); }, AI_AUTOMATION_CONTRACTOR_NOT_OFFERED.stop_listed],
      ['stop list unread', (w) => { w.stop.broken = true; }, AI_AUTOMATION_CONTRACTOR_NOT_OFFERED.stop_list_unread],
    ];
    for (const [what, set, why] of reasons) {
      const w = world();
      const case_id = await w.reported();
      set(w);
      expect(await w.offered(case_id), what).toEqual({ not_offered: why });
      expect(w.asks, what).toEqual([]);
    }
    const held = world();
    const case_id = await held.reported();
    held.store.step(case_id, { kind: 'take_over', at: T0 });
    expect(await held.offered(case_id)).toEqual({ not_offered: AI_AUTOMATION_CONTRACTOR_NOT_OFFERED.held });
    const phoneOnly = world({ settings: { tenant_requests: { contractors: { plumbing: { name: 'Joe', phone: '020 7946 0000' } } } } });
    expect(await phoneOnly.offered(await phoneOnly.reported())).toBeUndefined();
  });

  it('a pause during the tenancy read stops an approved contractor email and an approved visit notice', async () => {
    const w = world();
    const id = await w.reported();
    await w.offered(id);
    const pause = () => { w.pause.now = 'Pause AI'; };
    w.tenancy.onRead = pause;
    await w.answer('contractor', 'yes');
    expect(w.sent).toEqual([]);
    delete w.tenancy.onRead;
    w.pause.now = undefined;
    await w.runTimers(id);
    await w.answer('contractor', 'yes', 1);
    await w.replies(id, { visit_date: '2026-12-18', names_cost: true });
    w.tenancy.onRead = pause;
    await w.answer('visit', 'yes');
    expect(w.sent).toHaveLength(1);
    delete w.tenancy.onRead;
    w.pause.now = undefined;
    await w.runTimers(id);
    await w.answer('visit', 'yes', 1);
    expect(w.sent).toHaveLength(2);
  });

  it('a yes given while it is held is asked again once the hold lifts, and looked at again while it holds', async () => {
    const w = world();
    const case_id = await w.reported();
    await w.offered(case_id);
    w.pause.now = 'Pause AI';
    await w.answer('contractor', 'yes');
    expect(w.sent).toEqual([]);
    expect(w.actions(case_id).map((action) => action.outcome)).toEqual(['withdrawn']);
    expect(w.timers.map((timer) => timer.ms)).toEqual([AI_AUTOMATION_TENANT_HELD_RECHECK_MS]);
    w.restart();
    // Still paused: looked at again.
    await w.runTimers(case_id);
    expect(w.asks).toHaveLength(1);
    expect(w.timers).toHaveLength(1);
    // Lifted: asked again, as it is now.
    w.pause.now = undefined;
    await w.runTimers(case_id);
    expect(w.asks).toHaveLength(2);
    expect(w.timers).toHaveLength(0);
    await w.answer('contractor', 'yes', 1);
    expect(w.sent).toHaveLength(1);
    expect(w.lifeOf(case_id).state).toBe('contractor_asked');
  });

  it('a yes to words that changed since is asked again as it is now; one that cannot go now is told, never dropped', async () => {
    const w = world();
    const case_id = await w.reported();
    await w.offered(case_id);
    w.tenancy.now = { ...TENANCY, address: '2 Quay Street' };
    await w.answer('contractor', 'yes');
    expect(w.sent).toEqual([]);
    expect(w.asks).toHaveLength(2);
    expect(w.asks[1]!.message.text).toContain('Flat 2, Harbour House, 2 Quay Street?');
    // Stop-listed before the owner said yes: not sent, and they are told why.
    w.stop.listed.add(JOE.email);
    await w.answer('contractor', 'yes', 1);
    expect(w.sent).toEqual([]);
    expect(w.notices.at(-1)!.message).toEqual({ title: 'AI automation: an email was not sent',
      text: 'Recued\'s email asking Joe\'s Plumbing for a day for the repair “Kitchen tap” in Flat 2, Harbour House was not sent'
        + ` (${AI_AUTOMATION_CONTRACTOR_NOT_OFFERED.stop_listed}): email them yourself.` });
  });

  it('a yes in a case the owner took over since still goes: it is theirs to give', async () => {
    const w = world();
    const case_id = await w.reported();
    await w.offered(case_id);
    w.store.step(case_id, { kind: 'take_over', at: T0 });
    await w.answer('contractor', 'yes');
    expect(w.sent).toHaveLength(1);
    expect(w.lifeOf(case_id)).toMatchObject({ state: 'contractor_asked', handed_over: true });
  });

  it('a send that failed: not sent only on proof, with why; otherwise it may have gone. The case does not move', async () => {
    const refused = world();
    const one = await refused.reported();
    await refused.offered(one);
    refused.mail.fails = 'the mailbox refused it';
    refused.mail.claim = 'not_sent';
    await refused.answer('contractor', 'yes');
    expect(refused.notices.at(-1)!.message.title).toBe('AI automation: an email was not sent');
    expect(refused.notices.at(-1)!.message.text).toContain('was not sent (the mailbox refused it): email them yourself.');
    expect(refused.lifeOf(one).state).toBe('with_owner');
    const unknown = world();
    const two = await unknown.reported();
    await unknown.offered(two);
    unknown.mail.fails = 'the connection dropped';
    unknown.mail.claim = 'unknown';
    await unknown.answer('contractor', 'yes');
    expect(unknown.notices.at(-1)!.message.title).toBe('AI automation: an email may have gone');
    // Its thread was kept before it went: an answer to an email that did go still finds its case.
    expect(unknown.store.contractorEmailed(two, T0, JOE.email)).toBe(true);
  });
});

describe('the contractor\'s answer, and the day told to the tenant', () => {
  // 2026-12-24 — a question that cannot be raised now tells nobody anything: its news goes in the notice, as when nothing asks.
  it('a repair, and a day, whose question could not be raised are told in a notice', async () => {
    const w = world();
    const case_id = await w.reported();
    // A reply to the tenant waits for the owner too: its question says nothing of the repair.
    w.store.logAction({ case_id, dish_id: 'dsh_desk', session_id: 's', turn_id: 'turn-1', tool_name: 'case.reply', args_hash: 'h',
      grid: { automation_id: 'dsh_desk', incident_rank: 'normal', action_rank: 4, term: null, preset: 'balanced',
        cell: 'ask_every_time', action: 'ask', pieces: [] } });
    w.approval.unavailable = true;
    const offer = await w.contractors.offer(case_id);
    expect(offer.says).toBe('asked');
    expect(await offer.raise()).toBe(false);
    w.approval.unavailable = false;
    const second = await w.reported(2);
    await w.asked(second);
    w.approval.unavailable = true;
    await w.replies(second, { visit_date: '2026-12-17' });
    expect(w.askOf('visit')).toBeUndefined();
    expect(w.notices.map((notice) => notice.message)).toEqual([{ title: 'AI automation: the contractor answered',
      text: 'Joe\'s Plumbing can come on Thursday 17 December 2026, for the repair “Kitchen tap” in Flat 2, Harbour House.'
        + ' Recued asks you before it tells the tenant.' }]);
  });

  it('a day: booked, and the tenant\'s notice asked until learned, the question saying what they said', async () => {
    const w = world();
    const case_id = await w.reported();
    await w.asked(case_id);
    w.clock.t = T0 + 4 * HOUR;
    await w.replies(case_id, { visit_date: '2026-12-17', visit_time: '09:00' });
    expect(w.lifeOf(case_id)).toMatchObject({ state: 'booked', visit: { date: '2026-12-17', time: '09:00' }, contractor_heard: true });
    const ask = w.askOf('visit')!;
    expect(ask.message.title).toBe('Tell the tenant the day the contractor comes?');
    expect(ask.message.text).toContain('Joe\'s Plumbing will come on Thursday 17 December 2026, at 09:00, to see to the repair you reported.');
    expect(ask.message.text).toContain(`If you deny: ${AI_AUTOMATION_TENANT_REQUEST_DENY_WORDS.visit}`);
    expect(ask.message.text).not.toContain('the case becomes yours');
    // 2026-12-24 — the question opens with what they said, so no notice says it beside it.
    expect(w.newsOf('visit')).toBe('Joe\'s Plumbing can come on Thursday 17 December 2026, at 09:00, for the repair “Kitchen tap”'
      + ' in Flat 2, Harbour House.');
    expect(w.notices).toEqual([]);
    await w.answer('visit', 'yes');
    const told = w.sent.at(-1)!;
    expect(told.input).toMatchObject({
      to: ['sam.lee@mail.example'], subject: 'Re: Kitchen tap', in_reply_to: '<m1@mail.example>', thread_id: 'th-tap-1',
      reconciliation_id: aiAutomationReplyReconciliationId(case_id, aiAutomationTenantVisitSettles(CONTRACT, T0, { date: '2026-12-17', time: '09:00' })),
    });
    expect(told.input).not.toHaveProperty('automatic');
    expect(told.input.body_text).toContain('Hello Sam Lee,');
    expect(told.input.body_text.endsWith(AI_LINE)).toBe(true);
  });

  it('once learned it tells the tenant on its own, marked automatic; a cost named or a question asked asks every time', async () => {
    const w = world({ autoOn: true });
    // Three approved, whoever they went to, teach it.
    for (const n of [1, 2, 3]) {
      const case_id = await w.reported(n);
      await w.asked(case_id, n - 1);
      await w.replies(case_id, { visit_date: '2026-12-17', visit_time: '09:00' });
      await w.answer('visit', 'yes', n - 1);
    }
    const fourth = await w.reported(4);
    await w.asked(fourth, 3);
    await w.replies(fourth, { visit_date: '2026-12-18' });
    expect(w.asks.filter((ask) => ask.meta.payload.send === 'visit')).toHaveLength(3);
    expect(w.sent.at(-1)!.input).toMatchObject({ to: ['sam4.lee@mail.example'], automatic: true });
    expect(w.notices.at(-1)!.message.text).toMatch(/ Recued told the tenant\.$/u);
    const notices = w.notices.length;
    const fifth = await w.reported(5);
    await w.asked(fifth, 4);
    await w.replies(fifth, { visit_date: '2026-12-18', names_cost: true });
    expect(w.asks.filter((ask) => ask.meta.payload.send === 'visit')).toHaveLength(4);
    expect(w.askOf('visit', 3)!.message.text).toContain(AI_AUTOMATION_TENANT_VISIT_CHECK_WORDS.cost);
    expect(w.newsOf('visit', 3)).toMatch(/^Joe's Plumbing can come on Friday 18 December 2026, for the repair “Kitchen tap” in /u);
    expect(w.notices).toHaveLength(notices);
  });

  it.each(['contractor', 'visit'] as const)('checks the current grid before honoring a %s yes', async (send) => {
    const w = world();
    const id = await w.reported();
    if (send === 'visit') {
      await w.asked(id);
      await w.replies(id, { visit_date: '2026-12-17' });
    } else await w.offered(id);
    const sent = w.sent.length;
    const shut = ['auto', 'not_allowed', 'not_allowed', 'not_allowed', 'not_allowed'] as const;
    w.dish.current.ai_automation = { ...w.dish.current.ai_automation,
      grid: { preset: 'custom', cells: { routine: shut, normal: shut, important: shut, critical: shut } } };
    await w.answer(send, 'yes');
    expect(w.sent).toHaveLength(sent);
    expect(w.actions(id).at(-1)?.outcome).toBe('withdrawn');
    expect(w.notices.at(-1)?.message.text).toContain(AI_AUTOMATION_CONTRACTOR_NOT_OFFERED.refused);
  });

  it.each(['contractor', 'visit'] as const)('an unavailable %s approval retries after restart without using the old yes', async send => {
    const w = world();
    const id = await w.reported();
    if (send === 'visit') {
      await w.asked(id);
      await w.replies(id, { visit_date: '2026-12-17' });
    } else await w.offered(id);
    const sent = w.sent.length;
    w.pause.now = 'Pause AI';
    await w.answer(send, 'yes');
    delete w.pause.now;
    w.approval.unavailable = true;
    await w.runTimers(id);
    w.restart();
    w.approval.unavailable = false;
    await w.runTimers(id);
    expect(w.askOf(send, 1)).toBeDefined();
    expect(w.sent).toHaveLength(sent);
    w.restart();
    await w.runTimers(id);
    expect(w.askOf(send, 2)).toBeUndefined();
    await w.answer(send, 'yes', 1);
    expect(w.sent).toHaveLength(sent + 1);
  });

  it('the tenant notice changes after a contractor names a cost: Auto still needs a fresh yes', async () => {
    const w = world({ autoOn: true });
    for (const n of [1, 2, 3]) {
      const previous = await w.reported(n);
      await w.asked(previous, n - 1);
      await w.replies(previous, { visit_date: '2026-12-17' });
      await w.answer('visit', 'yes', n - 1);
    }
    const id = await w.reported(4);
    await w.asked(id, 3);
    await w.replies(id, { visit_date: '2026-12-18', names_cost: true });
    expect(w.askOf('visit', 3)!.message.text).toContain(AI_AUTOMATION_TENANT_VISIT_CHECK_WORDS.cost);
    w.tenancy.now = { ...TENANCY, tenant_name: 'Robin Lee' };
    await w.answer('visit', 'yes', 3);
    expect(w.sent).toHaveLength(7);
    expect(w.askOf('visit', 4)!.message.text).toContain('Robin');
    await w.answer('visit', 'yes', 4);
    expect(w.sent).toHaveLength(8);
  });

  it('asks again after restart even if an automatic visit would now be allowed', async () => {
    const w = world({ settings: { grid: { preset: 'hands_off' } } });
    const id = await w.reported();
    await w.asked(id);
    await w.replies(id, { visit_date: '2026-12-18', names_cost: true });
    w.pause.now = 'Pause AI';
    await w.answer('visit', 'yes');
    w.restart();
    w.auto.on = true;
    w.pause.now = undefined;
    await w.runTimers(id);
    expect(w.askOf('visit', 1)).toBeDefined();
    expect(w.sent).toHaveLength(1);
    w.restart();
    await w.runTimers(id);
    expect(w.askOf('visit', 2)).toBeUndefined();
    await w.answer('visit', 'yes', 1);
    expect(w.sent).toHaveLength(2);
  });

  it('a day moved: the notice of the day before, still waiting, is withdrawn, and the new one asked', async () => {
    const w = world();
    const case_id = await w.reported();
    await w.asked(case_id);
    await w.replies(case_id, { visit_date: '2026-12-17' });
    await w.replies(case_id, { visit_date: '2026-12-18', visit_time: '14:00' });
    expect(w.cancelled).toEqual([{ ask_id: w.askOf('visit')!.ask_id, note: expect.stringContaining('the contractor moved the visit') }]);
    expect(w.askOf('visit', 1)!.message.text).toContain('Friday 18 December 2026, at 14:00');
    expect(w.newsOf('visit', 1)).toBe('Joe\'s Plumbing moved the visit for the repair “Kitchen tap” in Flat 2, Harbour House to Friday 18'
      + ' December 2026, at 14:00.');
    expect(w.notices).toEqual([]);
  });

  it('a day moved away and back is told again, under a key of its own: a send\'s reconciliation id goes once', async () => {
    const w = world();
    const case_id = await w.reported();
    await w.asked(case_id);
    const A = { visit_date: '2026-12-17' };
    await w.replies(case_id, A);
    await w.answer('visit', 'yes', 0);
    await w.replies(case_id, { visit_date: '2026-12-18' });
    await w.answer('visit', 'yes', 1);
    await w.replies(case_id, A);
    await w.answer('visit', 'yes', 2);
    const visits = w.sent.filter((out) => out.input.to[0] === 'sam.lee@mail.example');
    expect(visits.map((out) => out.input.body_text.match(/come on (\w+ \d+ \w+ \d+)/u)?.[1])).toEqual([
      'Thursday 17 December 2026', 'Friday 18 December 2026', 'Thursday 17 December 2026',
    ]);
    expect(new Set(visits.map((out) => out.input.reconciliation_id)).size).toBe(3);
    expect(visits[2]!.input.reconciliation_id).toBe(aiAutomationReplyReconciliationId(case_id,
      aiAutomationTenantVisitSettles(CONTRACT, T0, { date: '2026-12-17' }, 2)));
    // The same day said again is told once.
    await w.replies(case_id, A);
    expect(w.asks.filter((ask) => ask.meta.payload.send === 'visit')).toHaveLength(3);
  });

  it('a day moved back before the tenant was told the new one: that notice is withdrawn, and the day they know is not told again', async () => {
    const w = world();
    const case_id = await w.reported();
    await w.asked(case_id);
    await w.replies(case_id, { visit_date: '2026-12-17' });
    await w.answer('visit', 'yes', 0);
    await w.replies(case_id, { visit_date: '2026-12-18' });
    expect(w.askOf('visit', 1)).toBeDefined();
    await w.replies(case_id, { visit_date: '2026-12-17' });
    expect(w.cancelled).toEqual([{ ask_id: w.askOf('visit', 1)!.ask_id, note: expect.stringContaining('the contractor moved the visit') }]);
    expect(w.askOf('visit', 2)).toBeUndefined();
    expect(w.sent.filter((out) => out.input.to[0] === 'sam.lee@mail.example')).toHaveLength(1);
    expect(w.lifeOf(case_id).visit).toEqual({ date: '2026-12-17' });
  });

  it('declined: the job is the owner\'s again, and a day still waiting to be told is withdrawn', async () => {
    const w = world();
    const case_id = await w.reported();
    await w.asked(case_id);
    await w.replies(case_id, { visit_date: '2026-12-17' });
    await w.replies(case_id, { declines: true });
    expect(w.lifeOf(case_id)).toMatchObject({ state: 'with_owner' });
    expect(w.lifeOf(case_id)).not.toHaveProperty('visit');
    expect(w.cancelled.map((one) => one.note)).toEqual([expect.stringContaining('the contractor cannot do it')]);
    expect(w.notices.at(-1)!.message.text).toBe('Joe\'s Plumbing cannot do the repair “Kitchen tap” in Flat 2, Harbour House: it is yours to arrange.');
  });

  it('in a case the owner holds, the day is kept and the owner tells the tenant', async () => {
    const w = world();
    const case_id = await w.reported();
    await w.asked(case_id);
    w.store.step(case_id, { kind: 'take_over', at: T0 + HOUR });
    await w.replies(case_id, { visit_date: '2026-12-17' });
    expect(w.lifeOf(case_id)).toMatchObject({ state: 'booked', handed_over: true });
    expect(w.askOf('visit')).toBeUndefined();
    expect(w.notices.at(-1)!.message.text).toMatch(/ The case is yours: tell the tenant yourself\.$/u);
  });

  it('one from another address, unchecked, unread, about an earlier repair: told, and nothing is done with it', async () => {
    const w = world();
    const case_id = await w.reported();
    await w.asked(case_id);
    await w.replies(case_id, { visit_date: '2026-12-17' }, { other_sender: true });
    expect(w.notices.at(-1)!.message.text).toBe('An answer about the repair “Kitchen tap” in Flat 2, Harbour House came from an address'
      + ' that is not Joe\'s Plumbing\'s: read it in the mailbox. Nothing was done with it.');
    await w.replies(case_id, { visit_date: '2026-12-17' }, { authenticated: false });
    expect(w.notices.at(-1)!.message.text).toMatch(/did not pass its sender check, so it may not be theirs/u);
    await w.replies(case_id, { visit_date: '2026-12-17' }, { repair_at: T0 - 30 * DAY });
    expect(w.notices.at(-1)!.message.text).toBe('The contractor answered about an earlier repair in “Kitchen tap”: read it in the mailbox.');
    // Named when Recued emailed them about that repair.
    w.store.noteContractorThread({ reconciliation_id: 'aiar_earlier', case_id, repair_at: T0 - 30 * DAY, to: JOE.email });
    await w.replies(case_id, { visit_date: '2026-12-17' }, { repair_at: T0 - 30 * DAY });
    expect(w.notices.at(-1)!.message.text).toBe('Joe\'s Plumbing answered about an earlier repair in “Kitchen tap”: read it in the mailbox.');
    expect(w.lifeOf(case_id).state).toBe('contractor_asked');
    expect(w.lifeOf(case_id)).not.toHaveProperty('contractor_heard');
    await w.replies(case_id, {}, { unread: true });
    expect(w.notices.at(-1)!.message.text).toMatch(/^Recued could not read Joe's Plumbing's answer/u);
    expect(w.lifeOf(case_id)).toMatchObject({ state: 'contractor_asked', contractor_heard: true });
    expect(w.askOf('visit')).toBeUndefined();
  });

  it('names the contractor only when theirs is the address Recued emailed: a setting changed since says "the contractor"', async () => {
    const w = world();
    const case_id = await w.reported();
    await w.asked(case_id);
    w.dish.current.ai_automation = { ...w.dish.current.ai_automation,
      tenant_requests: { contractors: { plumbing: { name: 'Ann\'s Pipes', email: 'ann@pipes.example' } } } };
    await w.replies(case_id, { visit_date: '2026-12-17' });
    expect(w.newsOf('visit')).toMatch(/^The contractor can come on Thursday 17 December 2026/u);
    expect(w.askOf('visit')!.message.text).toContain('The contractor will come on Thursday 17 December 2026');
    // The owner's yes sends what it showed.
    await w.answer('visit', 'yes');
    expect(w.sent.at(-1)!.input.body_text).toContain('The contractor will come on Thursday 17 December 2026');
  });

  it('their silence for 2 days is told once', async () => {
    const w = world();
    const case_id = await w.reported();
    await w.asked(case_id);
    await w.contractors.late(case_id);
    expect(w.notices.at(-1)!.message).toEqual({ title: 'AI automation: no answer from the contractor',
      text: 'Joe\'s Plumbing has not answered about the repair “Kitchen tap” in Flat 2, Harbour House in 2 days: call them, or ask someone else.' });
  });

  it('its sixth part — a day from a new email of theirs: its notice asks every time, learned or not; the owner is told it is new', async () => {
    const w = world({ autoOn: true });
    // Three approved teach it, as in Recued's own thread.
    for (const n of [1, 2, 3]) {
      const case_id = await w.reported(n);
      await w.asked(case_id, n - 1);
      await w.replies(case_id, { visit_date: '2026-12-17', visit_time: '09:00' });
      await w.answer('visit', 'yes', n - 1);
    }
    const fourth = await w.reported(4);
    await w.asked(fourth, 3);
    const sent = w.sent.length;
    await w.replies(fourth, { visit_date: '2026-12-18' }, { new_email: true });
    expect(w.lifeOf(fourth)).toMatchObject({ state: 'booked', visit: { date: '2026-12-18' }, visit_new_email: true });
    expect(w.sent).toHaveLength(sent);
    expect(w.asks.filter((ask) => ask.meta.payload.send === 'visit')).toHaveLength(4);
    expect(w.askOf('visit', 3)!.message.text).toContain(AI_AUTOMATION_TENANT_VISIT_NEW_EMAIL_WORDS);
    expect(w.newsOf('visit', 3)).toBe('Joe\'s Plumbing can come on Friday 18 December 2026, for the repair “Kitchen tap” in'
      + ' Flat 2, Harbour House. They wrote it in a new email, not in reply to Recued\'s: read it to be sure it is about this repair.');
    // The same day in Recued's own thread is this repair's: the mark goes, and the ask waiting is still the owner's.
    await w.replies(fourth, { visit_date: '2026-12-18' });
    expect(w.lifeOf(fourth)).not.toHaveProperty('visit_new_email');
    await w.answer('visit', 'yes', 3);
    expect(w.sent.at(-1)!.input).toMatchObject({ to: ['sam4.lee@mail.example'] });
    expect(w.sent.at(-1)!.input).not.toHaveProperty('automatic');
  });

  it('its sixth part — a new email with no day: told as maybe another job\'s, and their silence about this repair still told', async () => {
    const w = world();
    const case_id = await w.reported();
    await w.asked(case_id);
    const timer_at = w.store.caseById(case_id)!.timer_at;
    await w.replies(case_id, { visit_date: '', names_cost: true }, { new_email: true });
    expect(w.lifeOf(case_id)).toMatchObject({ state: 'contractor_asked' });
    expect(w.lifeOf(case_id)).not.toHaveProperty('contractor_heard');
    expect(w.store.caseById(case_id)!.timer_at).toBe(timer_at);
    expect(w.notices.at(-1)!.message).toEqual({ title: 'AI automation: the contractor answered',
      text: 'Joe\'s Plumbing wrote in a new email, not in reply to Recued\'s, giving no day: read it to see whether it is about the'
        + ' repair “Kitchen tap” in Flat 2, Harbour House.' });
  });

  it('its ninth part — a new email read as another job\'s: told, nothing booked, given back, asked or withdrawn; their silence still told', async () => {
    const w = world();
    const case_id = await w.reported();
    await w.asked(case_id);
    const timer_at = w.store.caseById(case_id)!.timer_at;
    const [asks, sent] = [w.asks.length, w.sent.length];
    await w.replies(case_id, { visit_date: '2026-12-17', visit_time: '09:00', other_job: true }, { new_email: true });
    await w.replies(case_id, { declines: true, other_job: true }, { new_email: true });
    expect(w.lifeOf(case_id)).toMatchObject({ state: 'contractor_asked' });
    for (const field of ['visit', 'visit_new_email', 'contractor_heard']) expect(w.lifeOf(case_id)).not.toHaveProperty(field);
    expect(w.store.caseById(case_id)!.timer_at).toBe(timer_at);
    expect([w.asks.length, w.sent.length]).toEqual([asks, sent]);
    const OTHER = { title: 'AI automation: an email from the contractor', text: 'Joe\'s Plumbing wrote in a new email, not in reply to'
      + ' Recued\'s, about what Recued read as another job, not the repair “Kitchen tap” in Flat 2, Harbour House: nothing was done'
      + ' with it. Read it in case it is about this one.' };
    expect(w.notices.slice(-2).map((notice) => notice.message)).toEqual([OTHER, OTHER]);
    // Booked from Recued's own thread, its notice to the tenant waiting: another job's day or no moves neither.
    await w.replies(case_id, { visit_date: '2026-12-18' });
    const waiting = w.askOf('visit')!;
    await w.replies(case_id, { visit_date: '2026-12-21', other_job: true }, { new_email: true });
    await w.replies(case_id, { declines: true, other_job: true }, { new_email: true });
    expect(w.lifeOf(case_id)).toMatchObject({ state: 'booked', visit: { date: '2026-12-18' }, contractor_heard: true });
    expect(w.lifeOf(case_id)).not.toHaveProperty('visit_new_email');
    expect(w.cancelled).toEqual([]);
    expect(w.asks.filter((ask) => ask.meta.payload.send === 'visit')).toEqual([waiting]);
    expect(w.notices.at(-1)!.message).toEqual(OTHER);
  });

  it('its sixth part — a new email left to the owner: told naming each repair, and the contractor as the setting names them', async () => {
    const w = world();
    const one = await w.reported(1);
    await w.asked(one, 0);
    const two = await w.reported(2);
    await w.asked(two, 1);
    await w.contractors.unplaced({ dish_id: 'dsh_desk', sender: JOE.email, case_ids: [one, two] });
    expect(w.notices.at(-1)).toEqual({ dish_id: 'dsh_desk', case_id: one, message: { title: 'AI automation: the contractor wrote',
      text: 'Joe\'s Plumbing wrote in a new email, not in reply to Recued\'s, and Recued asked them about 2 of your repairs: “Kitchen'
        + ' tap” in Flat 2, Harbour House and “Kitchen tap” in Flat 2, Harbour House. Recued cannot tell which it is about, so it did'
        + ' nothing with it: read it in the mailbox.' } });
    // A setting changed since names them by their address; a case gone since is left out.
    w.dish.current.ai_automation = { ...w.dish.current.ai_automation,
      tenant_requests: { contractors: { plumbing: { name: 'Ann\'s Pipes', email: 'ann@pipes.example' } } } };
    await w.contractors.unplaced({ dish_id: 'dsh_desk', sender: JOE.email, case_ids: [one, 'case_gone', two] });
    expect(w.notices.at(-1)!.message.text).toMatch(/^joe@plumbing\.example wrote in a new email, .* about 2 of your repairs: /u);
    // None left: nothing is told.
    const told = w.notices.length;
    await w.contractors.unplaced({ dish_id: 'dsh_desk', sender: JOE.email, case_ids: ['case_gone'] });
    expect(w.notices).toHaveLength(told);
  });
});

describe('its seventh part — "Not this one" to a day from the contractor\'s new email', () => {
  it('with the contractor asked: nothing goes, the case waits for their answer again, and the worker looks at its timers', async () => {
    const w = world();
    const case_id = await w.reported();
    await w.asked(case_id);
    const asked_at = w.lifeOf(case_id).contractor_asked_at!;
    w.clock.t += HOUR;
    await w.replies(case_id, { visit_date: '2026-12-18' }, { new_email: true });
    expect(w.lifeOf(case_id)).toMatchObject({ state: 'booked', visit: { date: '2026-12-18' }, visit_new_email: true });
    expect(w.store.caseById(case_id)!.timer_at).toBe(Date.UTC(2026,11,19,9));
    expect(w.askOf('visit')!.options).toEqual(AI_AUTOMATION_TENANT_VISIT_ASK_OPTIONS);
    expect(w.denyRow('visit')).toBe('If you deny: Recued does not tell the tenant the day, and waits for the contractor\'s answer'
      + ' about this repair again, telling you if they have not answered 2 days after Recued\'s email');
    expect(w.turnsOf(case_id)).toEqual(['visit_new_email:2026-12-18']);
    const [sent, woke] = [w.sent.length, w.woke.n];
    await w.answer('visit', 'no');
    const life = w.lifeOf(case_id);
    expect(life).toMatchObject({ state: 'contractor_asked', contractor_asked_at: asked_at });
    for (const field of ['visit', 'visit_new_email', 'before_new_email', 'contractor_heard']) expect(life).not.toHaveProperty(field);
    // Their silence about this repair is told when it comes due: the worker, asleep until a timer it knew of, looks again.
    expect(w.store.caseById(case_id)!.timer_at).toBe(asked_at + TENANT_REQUEST_TIMING.contractor_late_ms);
    expect(w.woke.n).toBe(woke + 1);
    expect(w.sent).toHaveLength(sent);
    expect(w.actions(case_id).filter((action) => action.tool_name === AI_AUTOMATION_TENANT_VISIT).map((action) => action.outcome))
      .toEqual(['denied']);
    // Told already, a late no does nothing more.
    await w.answer('visit', 'no');
    expect(w.woke.n).toBe(woke + 1);
  });

  it('with a day they gave before, told the tenant: back to it, nothing asked again; their next day is asked about', async () => {
    const w = world();
    const case_id = await w.reported();
    await w.asked(case_id);
    await w.replies(case_id, { visit_date: '2026-12-17', visit_time: '09:00' });
    await w.answer('visit', 'yes');
    const sent = w.sent.length;
    await w.replies(case_id, { visit_date: '2026-12-18' }, { new_email: true });
    expect(w.denyRow('visit', 1)).toBe('If you deny: Recued does not tell the tenant this day, and the visit goes back to Thursday'
      + ' 17 December 2026, at 09:00, the day the contractor gave before');
    await w.answer('visit', 'no', 1);
    expect(w.lifeOf(case_id)).toMatchObject({ state: 'booked', visit: { date: '2026-12-17', time: '09:00' }, contractor_heard: true });
    expect(w.lifeOf(case_id)).not.toHaveProperty('visit_new_email');
    // The tenant knows that day: it is not asked about again.
    expect(w.asks.filter((ask) => ask.meta.payload.send === 'visit')).toHaveLength(2);
    expect(w.sent).toHaveLength(sent);
    // The day the owner said was not this repair's, given in Recued's own thread, is: the tenant was never told it.
    await w.replies(case_id, { visit_date: '2026-12-18' });
    expect(w.lifeOf(case_id)).toMatchObject({ state: 'booked', visit: { date: '2026-12-18' } });
    expect(w.askOf('visit', 2)!.message.text).not.toContain(AI_AUTOMATION_TENANT_VISIT_NEW_EMAIL_WORDS);
    expect(w.denyRow('visit', 2)).toBe(`If you deny: ${AI_AUTOMATION_TENANT_REQUEST_DENY_WORDS.visit}`);
    expect(w.turnsOf(case_id)).toEqual(['visit:2026-12-17T09:00', 'visit_new_email:2026-12-18', 'visit:2026-12-18']);
  });

  it('with a day they gave before still waiting for the owner: that day asked about again, every time', async () => {
    const w = world();
    const case_id = await w.reported();
    await w.asked(case_id);
    // A day with a cost named, its notice waiting; a new email's day after it withdraws that notice.
    await w.replies(case_id, { visit_date: '2026-12-17', visit_time: '09:00', names_cost: true });
    await w.replies(case_id, { visit_date: '2026-12-18' }, { new_email: true });
    expect(w.actions(case_id).filter((action) => action.tool_name === AI_AUTOMATION_TENANT_VISIT).map((action) => action.outcome))
      .toEqual(['withdrawn', null]);
    const sent = w.sent.length;
    await w.answer('visit', 'no', 1);
    expect(w.lifeOf(case_id)).toMatchObject({ state: 'booked', visit: { date: '2026-12-17', time: '09:00' } });
    // Asked, not sent: what the contractor said of that day was weighed when it came, and the owner looks again.
    expect(w.sent).toHaveLength(sent);
    const again = w.askOf('visit', 2)!;
    expect(again.message.text).toContain(AI_AUTOMATION_TENANT_VISIT_BACK_WORDS);
    expect(again.message.text).toContain('Thursday 17 December 2026, at 09:00');
    expect(w.denyRow('visit', 2)).toBe(`If you deny: ${AI_AUTOMATION_TENANT_REQUEST_DENY_WORDS.visit}`);
    await w.answer('visit', 'yes', 2);
    expect(w.sent).toHaveLength(sent + 1);
    expect(w.sent.at(-1)!.input).toMatchObject({ to: ['sam.lee@mail.example'] });
    expect(w.sent.at(-1)!.input.body_text).toContain('Thursday 17 December 2026');
  });

  it('told already that the contractor had not answered: the No says only that the case waits for them again', async () => {
    const w = world();
    const case_id = await w.reported();
    await w.asked(case_id);
    const asked_at = w.lifeOf(case_id).contractor_asked_at!;
    w.store.step(case_id, { kind: 'timer', at: asked_at + TENANT_REQUEST_TIMING.contractor_late_ms });
    expect(w.lifeOf(case_id)).toMatchObject({ contractor_late_told: true });
    await w.replies(case_id, { visit_date: '2026-12-18' }, { new_email: true });
    expect(w.denyRow('visit')).toBe('If you deny: Recued does not tell the tenant the day, and waits for the contractor\'s answer'
      + ' about this repair again');
    await w.answer('visit', 'no');
    expect(w.lifeOf(case_id)).toMatchObject({ state: 'contractor_asked', contractor_late_told: true });
    expect(w.store.caseById(case_id)!.timer_at ?? null).toBeNull();
  });

  it('a No to the notice of a day the case no longer holds puts nothing back', async () => {
    const w = world();
    const case_id = await w.reported();
    await w.asked(case_id);
    await w.replies(case_id, { visit_date: '2026-12-18' }, { new_email: true });
    // A notice of another day, still waiting: none is, as a day moved withdraws its notice, but its No must not count.
    const life = w.lifeOf(case_id);
    const grid = { automation_id: 'dsh_desk', incident_rank: 'normal', action_rank: 3, term: null, preset: 'balanced',
      cell: 'ask_every_time', action: 'ask', pieces: [] } as const;
    const other = w.store.logAction({ case_id, dish_id: 'dsh_desk', session_id: 's', turn_id: 'visit_new_email:2026-12-20', grid,
      tool_name: AI_AUTOMATION_TENANT_VISIT, args_hash: 'h', settles: aiAutomationTenantVisitSettles(CONTRACT, life.reported_at!,
        { date: '2026-12-20' }) })!;
    const woke = w.woke.n;
    await w.contractors.answer({ case_id, action_id: other.action_id, send: 'visit' }, 'no');
    expect(w.lifeOf(case_id)).toEqual(life);
    expect(w.woke.n).toBe(woke);
  });

  it('a No to a day from Recued\'s own thread puts nothing back: the owner tells the tenant, as before', async () => {
    const w = world();
    const case_id = await w.reported();
    await w.asked(case_id);
    await w.replies(case_id, { visit_date: '2026-12-17', visit_time: '09:00' });
    expect(w.denyRow('visit')).toBe(`If you deny: ${AI_AUTOMATION_TENANT_REQUEST_DENY_WORDS.visit}`);
    const woke = w.woke.n;
    await w.answer('visit', 'no');
    expect(w.lifeOf(case_id)).toMatchObject({ state: 'booked', visit: { date: '2026-12-17', time: '09:00' }, contractor_heard: true });
    expect(w.woke.n).toBe(woke);
  });

  it('the tenant writes while the contractor\'s email waits for the owner\'s yes: one it changed is asked again as it is now; '
    + 'the same email stays as asked', async () => {
    const w = world();
    const case_id = await w.reported();
    await w.offered(case_id);
    expect(await w.contractors.changed(case_id, true)).toBe(false);
    expect([w.asks.length, w.cancelled.length]).toEqual([1, 0]);
    expect(w.asks[0]!.message.text).not.toContain('asks you again');
    // A correction: what is wrong, as the case holds it now, and why it is asked again.
    await w.store.rate(case_id, { rank: 'normal', rated: 'normal', forged: false, variables: { repair: 'the bathroom tap leaks' } });
    expect(await w.contractors.changed(case_id, true)).toBe(true);
    expect(w.asks[1]!.message.text.split('\n')[0])
      .toBe('Sam Lee corrected what they said. The email below has changed, so Recued asks you again.');
    expect(w.cancelled).toEqual([{ ask_id: w.asks[0]!.ask_id, note: expect.stringContaining('the tenant wrote since') }]);
    expect(w.asks).toHaveLength(2);
    expect(w.asks[1]!.message.text).toContain('What is wrong: the bathroom tap leaks');
    expect(w.actions(case_id).map((action) => action.outcome)).toEqual(['withdrawn', null]);
    // Its yes sends it as it is now.
    await w.answer('contractor', 'yes', 1);
    expect(w.sent).toHaveLength(1);
    expect(w.sent[0]!.input.body_text).toContain('What is wrong: the bathroom tap leaks');
    // Sent, nothing is asked again.
    await w.store.rate(case_id, { rank: 'normal', rated: 'normal', forged: false, variables: { repair: 'the bath tap leaks' } });
    expect(await w.contractors.changed(case_id, true)).toBe(false);
    expect([w.asks.length, w.cancelled.length]).toEqual([2, 1]);
  });

  it('…saying the tenant wrote again where they corrected nothing; a question that cannot be raised says nothing for them', async () => {
    const w = world();
    const case_id = await w.reported();
    await w.offered(case_id);
    await w.store.rate(case_id, { rank: 'normal', rated: 'normal', forged: false, variables: { repair: 'the bathroom tap leaks' } });
    expect(await w.contractors.changed(case_id)).toBe(true);
    expect(w.asks[1]!.message.text.split('\n')[0])
      .toBe('Sam Lee wrote again. The email below has changed, so Recued asks you again.');
    w.approval.unavailable = true;
    await w.store.rate(case_id, { rank: 'normal', rated: 'normal', forged: false, variables: { repair: 'the bath tap leaks' } });
    expect(await w.contractors.changed(case_id, true)).toBe(false);
  });

  it('…held back, refused or not to be made now, it stays as asked, its yes saying why it cannot go; in a case the owner took '
    + 'over since, it is asked again as it was before', async () => {
    const w = world();
    const case_id = await w.reported();
    await w.offered(case_id);
    await w.store.rate(case_id, { rank: 'normal', rated: 'normal', forged: false, variables: { repair: 'the bathroom tap leaks' } });
    w.pause.now = 'Pause AI';
    await w.contractors.changed(case_id);
    delete w.pause.now;
    w.stop.listed.add(JOE.email);
    await w.contractors.changed(case_id);
    w.stop.listed.clear();
    // What is wrong, with a phone number in it: an email that cannot be made.
    await w.store.rate(case_id, { rank: 'normal', rated: 'normal', forged: false, variables: { repair: 'the tap leaks, call 07700 900123' } });
    await w.contractors.changed(case_id);
    // …and one the owner's grid no longer lets it ask about.
    await w.store.rate(case_id, { rank: 'normal', rated: 'normal', forged: false, variables: { repair: 'the bathroom tap leaks' } });
    const grid = w.dish.current.ai_automation.grid;
    const shut = ['auto', 'not_allowed', 'not_allowed', 'not_allowed', 'not_allowed'] as const;
    w.dish.current.ai_automation = { ...w.dish.current.ai_automation,
      grid: { preset: 'custom', cells: { routine: shut, normal: shut, important: shut, critical: shut } } };
    await w.contractors.changed(case_id);
    w.dish.current.ai_automation = { ...w.dish.current.ai_automation, grid };
    expect([w.asks.length, w.cancelled.length]).toEqual([1, 0]);
    expect(w.actions(case_id).map((action) => action.outcome)).toEqual([null]);
    await w.store.rate(case_id, { rank: 'normal', rated: 'normal', forged: false, variables: { repair: 'the tap leaks, call 07700 900123' } });
    await w.answer('contractor', 'yes');
    expect(w.sent).toEqual([]);
    expect(w.notices.at(-1)!.message.title).toBe('AI automation: an email was not sent');
    const two = world();
    const held = await two.reported();
    await two.offered(held);
    two.store.step(held, { kind: 'take_over', at: T0 });
    await two.store.rate(held, { rank: 'normal', rated: 'normal', forged: false, variables: { repair: 'the bathroom tap leaks' } });
    await two.contractors.changed(held);
    expect([two.asks.length, two.cancelled.length]).toEqual([2, 1]);
    expect(two.asks[1]!.message.text).toContain('What is wrong: the bathroom tap leaks');
  });
});

describe('its eighth part — what the digest counts of tenants\' repairs (§8)', () => {
  const counts = (w: ReturnType<typeof world>, from = T0 - 1, to = T0 + DAY) => w.store.digestCounts('dsh_desk', from, to);

  it('reported to the owner, sent to its contractor, done: each as it happened, never on a No or an email that did not go', async () => {
    const w = world();
    // Sam's: reported, and its contractor emailed on the owner's yes.
    const sam = await w.reported(1);
    await w.asked(sam);
    // Ann's: reported, and the owner says no to its contractor's email.
    const ann = await w.reported(2);
    await w.offered(ann);
    await w.answer('contractor', 'no', 1);
    // Kit's: reported, the owner says yes, and its email fails to send.
    const kit = await w.reported(3);
    await w.offered(kit);
    w.mail.fails = 'SMTP refused';
    await w.answer('contractor', 'yes', 2);
    delete w.mail.fails;
    expect([w.lifeOf(sam).state, w.lifeOf(ann).state, w.lifeOf(kit).state]).toEqual(['contractor_asked', 'with_owner', 'with_owner']);
    expect(w.sent).toHaveLength(1);
    expect(counts(w)).toMatchObject({ repairs_reported: 3, repairs_contractor_asked: 1, repairs_done: 0, escalated: 0 });
    // Done: Sam's as the tenant says, Ann's as the owner does.
    w.clock.t += HOUR;
    w.store.step(sam, { kind: 'message', at: w.clock.t, authenticated: true, read: { repair_done: true } });
    w.store.step(ann, { kind: 'tenant_request_done', at: w.clock.t });
    expect([w.lifeOf(sam).state, w.lifeOf(ann).state]).toEqual(['done', 'done']);
    expect(counts(w)).toMatchObject({ repairs_reported: 3, repairs_contractor_asked: 1, repairs_done: 2 });
    // The tenant's thank-you the next day counts nothing more, in that day's digest or this one's.
    w.clock.t = T0 + DAY + HOUR;
    w.store.step(sam, { kind: 'message', at: w.clock.t, authenticated: true, read: { repair_done: true } });
    expect(counts(w, T0 + DAY, T0 + 2 * DAY)).toMatchObject({ repairs_reported: 0, repairs_contractor_asked: 0, repairs_done: 0 });
    expect(counts(w)).toMatchObject({ repairs_reported: 3, repairs_contractor_asked: 1, repairs_done: 2 });
    // Another automation's digest, none.
    expect(w.store.digestCounts('dsh_other', T0 - 1, T0 + DAY)).toMatchObject({ repairs_reported: 0, repairs_done: 0 });
  });

  it('a day the contractor gave, and the owner\'s "Not this one" to it, are not an ask: the email asked once is counted once', async () => {
    const w = world();
    const sam = await w.reported(1);
    await w.asked(sam);
    // The next day, in a new email of theirs.
    w.clock.t = T0 + DAY + HOUR;
    await w.replies(sam, { visit_date: '2026-12-17' }, { new_email: true });
    expect(w.lifeOf(sam)).toMatchObject({ state: 'booked', visit_new_email: true });
    w.store.step(sam, { kind: 'visit_not_this', at: w.clock.t, visit: w.lifeOf(sam).visit! });
    expect(w.lifeOf(sam)).toMatchObject({ state: 'contractor_asked', contractor_asked_at: T0 });
    expect(counts(w)).toMatchObject({ repairs_reported: 1, repairs_contractor_asked: 1, repairs_done: 0 });
    expect(counts(w, T0 + DAY, T0 + 2 * DAY)).toMatchObject({ repairs_reported: 0, repairs_contractor_asked: 0 });
  });

  it('a repair done and reported again is counted again in a later digest, never twice in one', async () => {
    const w = world();
    const sam = await w.reported(1);
    await w.asked(sam);
    w.store.step(sam, { kind: 'tenant_request_done', at: w.clock.t });
    w.clock.t = T0 + DAY;
    w.store.step(sam, { kind: 'message', at: w.clock.t, authenticated: true, read: { ...TAP, repair: 'the bathroom tap leaks' } });
    expect(w.lifeOf(sam)).toMatchObject({ state: 'with_owner', reopened: 1 });
    await w.offered(sam);
    await w.answer('contractor', 'yes', 1);
    expect(w.sent).toHaveLength(2);
    expect(counts(w, T0 + DAY - 1, T0 + 2 * DAY)).toMatchObject({ repairs_reported: 1, repairs_contractor_asked: 1, repairs_done: 0 });
    expect(counts(w, T0 - 1, T0 + 2 * DAY)).toMatchObject({ repairs_reported: 1, repairs_contractor_asked: 1, repairs_done: 1 });
  });

  it('handed to the owner by its playbook: their No, an email it could not read, a request that is no repair; never taken over', async () => {
    const w = world();
    const sam = await w.reported(1);
    w.store.step(sam, { kind: 'no', at: w.clock.t, cause: 'denied' });
    const ann = await w.reported(2);
    w.store.step(ann, { kind: 'message', at: w.clock.t, authenticated: true, read: {}, unread: true });
    // A request that is no repair.
    const claim = await w.store.claim({ thread_key: mailThreadLinkKey({ slug: 'gmail-main', thread_id: 'th-lee', seed_record_id: 'm9' }),
      dish_id: 'dsh_desk', sender: 'Lee Park <lee@mail.example>', slug: 'gmail-main', thread_id: 'th-lee' });
    w.store.switchToTenantRequest(claim.case.case_id, CONTRACT);
    w.store.step(claim.case.case_id, { kind: 'message', at: w.clock.t, authenticated: true, read: { essential: false } });
    // Taken over, then a No: the owner holds it already.
    const kit = await w.reported(3);
    w.store.step(kit, { kind: 'take_over', at: w.clock.t });
    w.store.step(kit, { kind: 'no', at: w.clock.t, cause: 'denied' });
    expect([sam, ann, claim.case.case_id, kit].map((case_id) => w.lifeOf(case_id).handed_over)).toEqual([true, true, true, true]);
    expect(counts(w)).toMatchObject({ escalated: 3, repairs_reported: 3 });
  });
});

describe('what waits, withdrawn', () => {
  it('the owner writing to the tenant, or taking the case over, withdraws the day\'s notice; the case closing withdraws both', async () => {
    const w = world();
    const case_id = await w.reported();
    await w.asked(case_id);
    await w.replies(case_id, { visit_date: '2026-12-17' });
    await w.contractors.withdraw(case_id, 'the owner replied in the thread', 'owner_answered', ['visit']);
    expect(w.cancelled).toHaveLength(1);
    expect(w.actions(case_id).filter((action) => action.tool_name === AI_AUTOMATION_TENANT_VISIT).map((action) => action.outcome))
      .toEqual(['withdrawn']);
    const two = world();
    const other = await two.reported();
    await two.offered(other);
    await two.contractors.withdraw(other, 'the tenant says the repair is done');
    expect(two.cancelled.map((one) => one.note)).toEqual([expect.stringContaining('the tenant says the repair is done')]);
    // Withdrawn, a late yes does nothing.
    await two.answer('contractor', 'yes');
    expect(two.sent).toEqual([]);
  });

  it('a visit asked again after a hold is dropped when the owner takes the case over; dispose stops every look again', async () => {
    const w = world();
    const case_id = await w.reported();
    await w.asked(case_id);
    await w.replies(case_id, { visit_date: '2026-12-17' });
    w.pause.now = 'Pause AI';
    await w.answer('visit', 'yes');
    expect(w.timers).toHaveLength(1);
    await w.contractors.withdraw(case_id, 'taken over', 'taken_over', ['visit']);
    w.pause.now = undefined;
    await w.runTimers(case_id);
    expect(w.askOf('visit', 1)).toBeUndefined();
    // Disposed, nothing is looked at again.
    const two = world();
    const other = await two.reported();
    await two.offered(other);
    two.pause.now = 'Pause AI';
    await two.answer('contractor', 'yes');
    two.contractors.dispose();
    expect(two.timers.every((timer) => timer.cancelled)).toBe(true);
  });
});
