/** D-410 slice 12e, its fourth part — rent at work (§7.5, ruling 34: "Yes, asking me first" and "One day you set"). A sweep
 *  opens a case on each contract live in Rental Book whose tenant can be reminded, under the automation that chases rent;
 *  each month, 7 and 14 days after the day rent falls due, its timer reads the tenant's statement and, while it shows rent
 *  owing, asks the owner to send Recued's reminder, every time; a No skips that one alone; a yes reads the statement again
 *  first; the reminder's own email landing back moves the case to its thread; the case follows the book and the setting,
 *  and waits while anything holds it. Through a real database and the automation's own store; Rental Book, the mailboxes
 *  and the owner's asks are stand-ins. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AI_AUTOMATION_RENT_ASK_KIND, AI_AUTOMATION_RENT_ASK_OPTIONS, AI_AUTOMATION_RENT_REMIND, aiAutomationOrderWithdrawnNote,
  aiAutomationRentCaseKey, aiAutomationRentReminderEmail, aiAutomationRentReminderSettles, newRentCaseLife,
} from '@recued/contracts';
import type { MailSendInput, MailSendResult } from '../collections/mail/mail-collection.js';
import { createAiAutomationStore } from '../ai-automation/ai-automation-store.js';
import { aiAutomationReplyReconciliationId } from '../ai-automation/case-reply.js';
import {
  AI_AUTOMATION_RENT_HELD_RECHECK_MS, AI_AUTOMATION_RENT_SWEEP_EVERY_MS, AI_AUTOMATION_RENT_SWEEP_FIRST_MS,
  AI_AUTOMATION_RENT_UNREAD_RECHECK_MS, createAiAutomationRentReminders, startAiAutomationRentSweeps, type RentReminderMail,
} from '../ai-automation/rent-reminders.js';
import type { AiAutomationTenancy } from '../ai-automation/tenant-requests.js';
import type { RentalBookState } from '@recued/contracts';
import { ensureChatSchema } from '../storage/chat-store.js';
import { mailThreadLinkKey } from '../storage/mail-work-store.js';
import { createPreapprovalCodec } from '../storage/preapproval-codec.js';

/** Opened on 3 December 2026 at noon UTC, where the owner is; rent falls due on the 1st. */
const OPENED = Date.UTC(2026, 11, 3, 12);
/** December's reminders, 7 and 14 days after the 1st, at 9:00; then January's first and second. */
const R1 = Date.UTC(2026, 11, 8, 9);
const R2 = Date.UTC(2026, 11, 15, 9);
const J1 = Date.UTC(2027, 0, 8, 9);
const J2 = Date.UTC(2027, 0, 15, 9);
const CONTRACT = 'rc_01HZY3K8Q2';
type Tenancy = { -readonly [K in keyof AiAutomationTenancy]: AiAutomationTenancy[K] };
const TENANCY: AiAutomationTenancy = {
  contract_id: CONTRACT, live: true, tenant_name: 'Ana Lima', unit: 'Flat 2, Harbour House', balance: '950.0000',
  tenant_email: 'ana@example.test',
};
/** 2026-12-24 — Recued words it itself: no AI wrote it. */
const AI_LINE = 'Sent by an AI assistant.';
const SUBJECT = 'Rent reminder: Flat 2, Harbour House';
const body = (reminder: number, due_on = '2026-12-01', tenancy: Partial<AiAutomationTenancy> = {}): string =>
  `${aiAutomationRentReminderEmail({ tenancy: { ...TENANCY, ...tenancy }, currency: 'GBP', due_on, reminder })!.body}\n\n${AI_LINE}`;

const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()!.close(); });

type Settings = Record<string, unknown>;

const world = (opts: { autoOn?: boolean; settings?: Settings; tenancies?: AiAutomationTenancy[]; others?: Array<{
  dish_id: string; recipe_id: string; enabled: boolean; ai_automation: Settings }> } = {}) => {
  const clock = { t: OPENED };
  const db = new Database(':memory:');
  dbs.push(db);
  ensureChatSchema(db);
  const store = createAiAutomationStore(db, createPreapprovalCodec(() => new Uint8Array(32).fill(7)), () => clock.t);
  type Dish = { dish_id: string; recipe_id: string; enabled: boolean; ai_automation: Settings };
  const dish: { current: Dish; gone?: boolean } = {
    current: { dish_id: 'dsh_mail', recipe_id: 'answer-mail', enabled: true, ai_automation: {
      switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1',
      tenant_requests: { rent: { from: 'gmail-main', currency: 'GBP' } }, ...opts.settings,
    } },
  };
  const tenancies = new Map<string, Tenancy>((opts.tenancies ?? [TENANCY]).map((tenancy) => [tenancy.contract_id, { ...tenancy }]));
  const book: { broken: boolean; tooMany: boolean; state: RentalBookState; onRead?: () => void } = { broken: false, tooMany: false, state: 'installed' };
  const boxes = new Map([['gmail-main', { send_capable: true, receives: true }]]);
  // Its fifth part — each mailbox's address, as the owner connected it.
  const addresses = new Map([['gmail-main', 'me@business.test']]);
  const reading = { gmail: true };
  const pause: { now?: string } = {};
  const auto = { on: opts.autoOn === true };
  const sent: Array<{ slug: string; input: MailSendInput }> = [];
  const mail: { fails?: string; claim?: string; imap?: boolean } = {};
  const claims = new Map<string, string>();
  const stored = new Map<string, RentReminderMail>();
  const asks: Array<{ ask_id: string; message: { title: string; text: string }; options: readonly unknown[];
    meta: { kind: string; payload: Record<string, unknown> } }> = [];
  const cancelled: Array<{ ask_id: string; note: string }> = [];
  const notices: Array<{ dish_id: string; case_id: string; message: { title: string; text: string } }> = [];
  const logs: Array<{ message: string; detail?: Record<string, unknown> }> = [];
  const timersChanged = vi.fn();
  const approval = { unavailable: false };
  const start = () => createAiAutomationRentReminders({
    store: createAiAutomationStore(db, createPreapprovalCodec(() => new Uint8Array(32).fill(7)), () => clock.t),
    // Its fifth part — automations listed before it chase rent first.
    dishes: () => [...(opts.others ?? []), ...(dish.gone === true ? [] : [dish.current])],
    dishById: (dish_id) => (dish.gone !== true && dish_id === dish.current.dish_id ? dish.current
      : opts.others?.find((other) => other.dish_id === dish_id)),
    book: {
      live: async () => {
        if (book.broken) throw new Error('locked');
        if (book.tooMany) return null;
        return [...tenancies.values()].filter((tenancy) => tenancy.live).map(({ contract_id, tenant_email }) =>
          ({ contract_id, ...(tenant_email !== undefined ? { tenant_email } : {}) }));
      },
      tenancy: async (contract_id) => {
        book.onRead?.();
        if (book.broken) throw new Error('locked');
        const tenancy = tenancies.get(contract_id);
        return tenancy === undefined ? null : { ...tenancy };
      },
      state: () => book.state,
    },
    ownAddresses: () => new Set(['me@business.test']),
    mailbox: (slug) => boxes.get(slug),
    reads: (dish_id, slug) => dish_id === 'dsh_mail' && slug === 'gmail-main' && reading.gmail,
    mailboxList: () => [...boxes.keys()].map((slug) => ({ slug, address: addresses.get(slug) ?? slug })),
    sendMail: async (slug, input): Promise<MailSendResult> => {
      if (mail.fails !== undefined) {
        if (mail.claim !== undefined) claims.set(input.reconciliation_id!, mail.claim);
        throw new Error(mail.fails);
      }
      sent.push({ slug, input });
      claims.set(input.reconciliation_id!, 'sent');
      // An IMAP account that reads its inbox alone: its send names the Message-ID, and the thread its headers give.
      if (mail.imap === true) {
        const message_id = `<r${String(sent.length)}@business.test>`;
        return { source_id: message_id, message_id, sent_at: clock.t, _id: null, _collection: 'data.mail',
          thread_id: (input.references?.[0] ?? input.in_reply_to ?? message_id).replace(/[<>]/gu, '') };
      }
      return { source_id: `src_${String(sent.length)}`, message_id: `gm_${String(sent.length)}`, sent_at: clock.t, _id: null,
        _collection: 'data.mail', thread_id: 'thr_1' };
    },
    readMail: (ref) => stored.get(`${ref.slug}/${ref.record_id}`) ?? null,
    sendClaimStatus: (id) => claims.get(id) ?? null,
    paused: () => pause.now,
    autoOn: () => auto.on,
    ask: async (message, options, meta) => {
      if (approval.unavailable) throw new Error('approval store unavailable');
      const ask_id = `ask_${String(asks.length + 1)}`;
      asks.push({ ask_id, message, options, meta });
      return { ask_id };
    },
    cancelAsk: async (ask_id, { note }) => { cancelled.push({ ask_id, note }); },
    notice: async (notice) => { notices.push(notice); },
    timersChanged,
    now: () => clock.t,
    log: (message, detail) => { logs.push({ message, ...(detail !== undefined ? { detail } : {}) }); },
  });
  let reminders = start();
  const restart = () => { reminders = start(); };
  const anyCaseOf = (contract_id = CONTRACT) => {
    const row = db.prepare(`SELECT case_id FROM ai_automation_cases WHERE json_extract(life,'$.contract_id')=?
      ORDER BY created_at DESC, rowid DESC LIMIT 1`).get(contract_id) as { case_id: string } | undefined;
    return row === undefined ? null : store.caseById(row.case_id);
  };
  const caseOf = (contract_id = CONTRACT) => anyCaseOf(contract_id)!;
  const lifeOf = (contract_id = CONTRACT) => {
    const held = anyCaseOf(contract_id);
    if (held === null || held.life.playbook !== 'rent') throw new Error('no rent case');
    return held.life;
  };
  const actions = (case_id: string) => db.prepare(`SELECT tool_name, decision, outcome FROM ai_automation_actions WHERE case_id=?
    ORDER BY rowid`).all(case_id) as Array<{ tool_name: string; decision: string; outcome: string | null }>;
  const timerAt = (case_id: string) => (db.prepare('SELECT timer_at FROM ai_automation_cases WHERE case_id=?').get(case_id) as
    { timer_at: number | null }).timer_at;
  /** The case's timer at `at`, as the worker runs it. */
  const tick = async (at: number, contract_id = CONTRACT) => {
    clock.t = at;
    return reminders.timer(anyCaseOf(contract_id)!);
  };
  /** The owner's answer to an ask. */
  const answer = (n: number, option: 'yes' | 'no') => reminders.answer(asks[n - 1]!.meta.payload, option);
  /** A reminder's own email landing back in the mailbox: stored, then told to its case. */
  const land = async (n: number, copy: { record_id: string; rfc_message_id: string; in_reply_to?: string }) => {
    stored.set(`gmail-main/${copy.record_id}`, {
      subject: sent[n - 1]!.input.subject, rfc_message_id: copy.rfc_message_id, thread_id: 'thr_1',
      ...(copy.in_reply_to !== undefined ? { in_reply_to: copy.in_reply_to } : {}),
    });
    await reminders.landed({ slug: 'gmail-main', record_id: copy.record_id },
      { thread_id: 'thr_1', reconciliation_id: sent[n - 1]!.input.reconciliation_id! });
  };
  const waits = () => logs.filter((entry) => entry.message === 'ai automation: a rent reminder waits').map((entry) => entry.detail?.why);
  return {
    restart, clock, db, store, dish, tenancies, book, boxes, addresses, reading, pause, auto, sent, mail, claims, stored, asks, cancelled, notices, logs,
    approval, timersChanged, reminders, anyCaseOf, caseOf, lifeOf, actions, timerAt, tick, answer, land, waits,
  };
};

/** A world whose tenancy has its case, opened by the sweep on 3 December. */
const opened = async (opts: Parameters<typeof world>[0] = {}) => {
  const w = world(opts);
  await w.reminders.sweep();
  return w;
};

describe('D-410 slice 12e, its fourth part — the cases a sweep opens', () => {
  it('one on each live contract whose tenant can be reminded, once, under the automation that chases rent', async () => {
    const at = (n: number, over: Partial<AiAutomationTenancy>): AiAutomationTenancy =>
      ({ ...TENANCY, contract_id: `rc_${String(n)}`, ...over });
    const w = world({
      settings: { blocked: ['blocked@example.test'] },
      tenancies: [TENANCY, at(2, { tenant_email: undefined }), at(3, { tenant_email: 'Me@Business.test' }),
        at(4, { tenant_email: 'blocked@example.test' }), at(5, { live: false }), at(6, { balance: '0.0000' })],
    });
    await w.reminders.sweep();
    const open = w.store.openRentCases();
    // A tenancy with nothing owing has its case too: its reminders are passed over while it owes nothing.
    expect(open.map((held) => held.life.playbook === 'rent' ? held.life.contract_id : '').sort()).toEqual([CONTRACT, 'rc_6']);
    const held = w.caseOf();
    expect(held).toMatchObject({ dish_id: 'dsh_mail', thread_key: aiAutomationRentCaseKey(held.case_id), rank: 'routine',
      life: newRentCaseLife(CONTRACT, 1, OPENED)!, timer_at: R1 });
    expect(await w.store.details(held.case_id)).toMatchObject({ sender: 'ana@example.test', slug: 'gmail-main', thread_id: null });
    expect(w.store.rentCaseOf(CONTRACT)?.case_id).toBe(held.case_id);
    expect(w.timersChanged).toHaveBeenCalledTimes(1);
    // Swept again, nothing new: a tenancy whose case is open keeps it.
    await w.reminders.sweep();
    expect(w.store.openRentCases()).toHaveLength(2);
    expect(w.timersChanged).toHaveBeenCalledTimes(1);
  });

  it('opens them on the day of the month the setting gives', async () => {
    const w = await opened({ settings: { tenant_requests: { rent: { from: 'gmail-main', currency: 'GBP', due_day: 28 } } } });
    expect(w.lifeOf()).toMatchObject({ due_day: 28, due_on: '2026-11-28', next_at: Date.UTC(2026, 11, 5, 9) });
  });

  it('none without an automation that chases rent: rent off, no model, its dish off, or not switched over', async () => {
    for (const settings of [{ tenant_requests: {} }, { tenant_requests: undefined }, { model_source_id: undefined },
      { switched_over: false }]) {
      const w = world({ settings });
      await w.reminders.sweep();
      expect(w.store.openRentCases()).toEqual([]);
    }
    const off = world();
    off.dish.current = { ...off.dish.current, enabled: false };
    await off.reminders.sweep();
    expect(off.store.openRentCases()).toEqual([]);
  });

  it('a book that cannot be read, or holds more than is read, opens nothing, and says so', async () => {
    const locked = world();
    locked.book.broken = true;
    await locked.reminders.sweep();
    expect(locked.store.openRentCases()).toEqual([]);
    expect(locked.logs.map((entry) => entry.message)).toContain('ai automation: Rental Book was not read for rent');
    const big = world();
    big.book.tooMany = true;
    await big.reminders.sweep();
    expect(big.store.openRentCases()).toEqual([]);
    expect(big.logs.map((entry) => entry.message)).toContain('ai automation: Rental Book holds more contracts than rent reads');
  });
});

describe('D-410 slice 12e, its fourth part — a reminder, asked of the owner every time', () => {
  it('waits for its time; then asks Send it or Not this one, the reminder as it will go, sending nothing', async () => {
    const w = await opened();
    expect(await w.tick(R1 - 1)).toBe('settled');
    expect(w.asks).toEqual([]);
    expect(await w.tick(R1)).toBe('settled');
    const held = w.caseOf();
    expect(held.life).toMatchObject({ state: 'reminding', due_on: '2026-12-01', slot: 1, next_at: R2, reminded: true, reminders: 0 });
    expect(w.actions(held.case_id)).toEqual([{ tool_name: AI_AUTOMATION_RENT_REMIND, decision: 'ask', outcome: null }]);
    expect(w.sent).toEqual([]);
    expect(w.asks).toHaveLength(1);
    const [ask] = w.asks;
    expect(ask!.message.title).toBe('Send a rent reminder to Ana Lima?');
    expect(ask!.message.text).toContain(`Reminder: ${body(1).slice(0, -AI_LINE.length - 2)}`);
    expect(ask!.message.text).toContain(`Ends with: ${AI_LINE}`);
    expect(ask!.message.text).not.toMatch(/Its grid|rank \d of 5/u);
    expect(ask!.message.text).toContain('To: ana@example.test');
    expect(ask!.message.text).toContain('Which: Reminder 1 of 2 for the rent due on 1 December 2026');
    expect(ask!.message.text).toContain('Your setting: you approve each rent reminder');
    expect(ask!.message.text).toContain('If you deny: this reminder does not go, and the next is asked in its time');
    expect(ask!.options).toEqual(AI_AUTOMATION_RENT_ASK_OPTIONS);
    expect(ask!.meta).toEqual({ kind: AI_AUTOMATION_RENT_ASK_KIND,
      payload: { case_id: held.case_id, action_id: expect.stringMatching(/^act_/), due_on: '2026-12-01', reminder: 1 } });
    // Its time looked at again decides nothing twice.
    await w.tick(R1 + 60_000);
    expect(w.asks).toHaveLength(1);
  });

  it('yes sends it once, from the setting\'s mailbox to the tenant, under its own reconciliation id; the case counts it', async () => {
    const w = await opened();
    await w.tick(R1);
    const held = w.caseOf();
    await w.answer(1, 'yes');
    expect(w.sent).toEqual([{ slug: 'gmail-main', input: {
      to: ['ana@example.test'], subject: SUBJECT, body_text: body(1),
      reconciliation_id: aiAutomationReplyReconciliationId(held.case_id, aiAutomationRentReminderSettles(CONTRACT, '2026-12-01', 1)),
    } }]);
    expect(w.lifeOf()).toMatchObject({ reminders: 1, reminded: false, slot: 1 });
    expect(w.actions(held.case_id)).toEqual([{ tool_name: AI_AUTOMATION_RENT_REMIND, decision: 'ask', outcome: 'approved' }]);
    // A second yes, or a no after it, sends and moves nothing.
    await w.answer(1, 'yes');
    await w.answer(1, 'no');
    expect(w.sent).toHaveLength(1);
    expect(w.lifeOf()).toMatchObject({ reminders: 1, handed_over: false });
  });

  it('Not this one skips that reminder alone: nothing is sent or handed over, and the next is asked in its time', async () => {
    const w = await opened();
    await w.tick(R1);
    await w.answer(1, 'no');
    const case_id = w.caseOf().case_id;
    expect(w.sent).toEqual([]);
    expect(w.lifeOf()).toMatchObject({ handed_over: false, reminded: false, slot: 1, next_at: R2 });
    expect(w.actions(case_id)).toEqual([{ tool_name: AI_AUTOMATION_RENT_REMIND, decision: 'ask', outcome: 'denied' }]);
    expect(w.notices).toEqual([]);
    expect(w.timerAt(case_id)).toBe(R2);
    await w.tick(R2);
    expect(w.asks).toHaveLength(2);
    expect(w.asks[1]!.message.text).toContain('Which: Reminder 2 of 2 for the rent due on 1 December 2026');
    expect(w.asks[1]!.message.text).toContain('still shows £950.00 owing');
  });

  it('never learned: with Auto on and Hands-off, every reminder still asks, however many were approved', async () => {
    const w = await opened({ autoOn: true, settings: { grid: { preset: 'hands_off' } } });
    for (const [n, at] of [[1, R1], [2, R2], [3, J1]] as const) {
      await w.tick(at);
      expect(w.asks).toHaveLength(n);
      await w.answer(n, 'yes');
    }
    await w.tick(J2);
    expect(w.asks).toHaveLength(4);
    expect(w.sent).toHaveLength(3);
    expect(w.sent.every((one) => one.input.automatic === undefined)).toBe(true);
    expect(w.actions(w.caseOf().case_id).map((action) => action.decision)).toEqual(['ask', 'ask', 'ask', 'ask']);
    expect(w.lifeOf()).toMatchObject({ reminders: 3, due_on: '2027-01-01', slot: 2 });
  });

  it('a tenant whose email in Rental Book changed since a reminder went: the next says so', async () => {
    const w = await opened();
    await w.tick(R1);
    await w.answer(1, 'yes');
    w.tenancies.get(CONTRACT)!.tenant_email = 'ana.lima@example.test';
    await w.tick(R2);
    expect(w.asks[1]!.message.text).toContain('Earlier reminders went to: ana@example.test');
    expect(w.asks[1]!.message.text).toContain('To: ana.lima@example.test');
  });
});

describe('D-410 slice 12e, its fourth part — the statement read fresh', () => {
  it('nothing owing at a reminder\'s time: passed over, never asked; in credit too', async () => {
    const w = await opened();
    w.tenancies.get(CONTRACT)!.balance = '0.0000';
    expect(await w.tick(R1)).toBe('settled');
    expect(w.asks).toEqual([]);
    expect(w.lifeOf()).toMatchObject({ state: 'watching', due_on: '2026-12-01', slot: 1, next_at: R2, reminded: false });
    expect(w.timerAt(w.caseOf().case_id)).toBe(R2);
    w.tenancies.get(CONTRACT)!.balance = '-50.0000';
    await w.tick(R2);
    expect(w.asks).toEqual([]);
    expect(w.lifeOf()).toMatchObject({ slot: 2, next_at: J1 });
  });

  it('a statement that cannot be read waits an hour, saying why once, and asks nothing', async () => {
    const w = await opened();
    delete w.tenancies.get(CONTRACT)!.balance;
    expect(await w.tick(R1)).toBe('held');
    expect(await w.tick(R1 + 60_000)).toBe('held');
    expect(w.asks).toEqual([]);
    expect(w.timerAt(w.caseOf().case_id)).toBe(R1 + 60_000 + AI_AUTOMATION_RENT_UNREAD_RECHECK_MS);
    expect(w.waits()).toEqual(['its statement cannot be read']);
    w.tenancies.get(CONTRACT)!.balance = '950.0000';
    await w.tick(R1 + AI_AUTOMATION_RENT_UNREAD_RECHECK_MS);
    expect(w.asks).toHaveLength(1);
  });

  it('a payment recorded since it asked: the yes sends nothing, and the reminder is asked again as it is now', async () => {
    const w = await opened();
    await w.tick(R1);
    w.tenancies.get(CONTRACT)!.balance = '500.0000';
    await w.answer(1, 'yes');
    expect(w.sent).toEqual([]);
    expect(w.asks).toHaveLength(2);
    expect(w.asks[1]!.message.text).toContain('your statement shows £500.00 owing');
    await w.answer(2, 'yes');
    expect(w.sent[0]!.input.body_text).toBe(body(1, '2026-12-01', { balance: '500.0000' }));
    expect(w.actions(w.caseOf().case_id).map((action) => action.outcome)).toEqual(['withdrawn', 'approved']);
  });

  // 2026-12-24 — Rental Book keeps one currency for the whole pack, so the automation need not name one of its own.
  it('with no currency of its own, a reminder and a notice say Rental Book\'s, as its owner set it last', async () => {
    const own = { settings: { tenant_requests: { rent: { from: 'gmail-main' } } }, tenancies: [{ ...TENANCY, currency: 'GBP' }] };
    const w = await opened(own);
    await w.tick(R1);
    expect(w.asks[0]!.message.text).toContain('your statement shows £950.00 owing');
    // Set to another there since it asked: the yes sends nothing, and the reminder is asked again as it is now.
    w.tenancies.get(CONTRACT)!.currency = 'EUR';
    await w.answer(1, 'yes');
    expect(w.sent).toEqual([]);
    expect(w.asks[1]!.message.text).toContain('your statement shows €950.00 owing');
    await w.answer(2, 'yes');
    expect(w.sent[0]!.input.body_text).toContain('your statement shows €950.00 owing');
    const failed = await opened(own);
    await failed.tick(R1);
    failed.mail.fails = 'refused';
    failed.mail.claim = 'unknown';
    await failed.answer(1, 'yes');
    expect(failed.notices.map((notice) => notice.message.text)).toEqual([expect.stringContaining('(Ana Lima, £950.00 owing) needs you')]);
  });

  it('its own currency goes before Rental Book\'s; with neither, the amount is said with its two decimals and no sign', async () => {
    const own = await opened({ tenancies: [{ ...TENANCY, currency: 'EUR' }] });
    await own.tick(R1);
    expect(own.asks[0]!.message.text).toContain('your statement shows £950.00 owing');
    const neither = await opened({ settings: { tenant_requests: { rent: { from: 'gmail-main' } } } });
    await neither.tick(R1);
    expect(neither.asks[0]!.message.text).toContain('your statement shows 950.00 owing');
  });

  it('paid in full since it asked: the yes sends nothing, and the case watches again', async () => {
    const w = await opened();
    await w.tick(R1);
    w.tenancies.get(CONTRACT)!.balance = '0.0000';
    await w.answer(1, 'yes');
    expect(w.sent).toEqual([]);
    expect(w.asks).toHaveLength(1);
    expect(w.lifeOf()).toMatchObject({ state: 'watching', reminded: false, next_at: R2 });
    expect(w.actions(w.caseOf().case_id)).toEqual([{ tool_name: AI_AUTOMATION_RENT_REMIND, decision: 'ask', outcome: 'withdrawn' }]);
  });

  it('paid while its ask waits: the sweep withdraws the ask, saying why', async () => {
    const w = await opened();
    await w.tick(R1);
    w.tenancies.get(CONTRACT)!.balance = '0.0000';
    await w.reminders.sweep();
    expect(w.cancelled).toEqual([{ ask_id: 'ask_1', note: aiAutomationOrderWithdrawnNote('their statement shows nothing owing') }]);
    expect(w.lifeOf()).toMatchObject({ state: 'watching', reminded: false });
    await w.answer(1, 'yes');
    expect(w.sent).toEqual([]);
  });

  it('paid while its ask waits: taken back as its waiting cases follow their book, without a sweep, which has the rest', async () => {
    const other: AiAutomationTenancy = { ...TENANCY, contract_id: 'rc_other', tenant_name: 'Bo Chen', tenant_email: 'bo@example.test', balance: '0.0000' };
    const w = await opened({ tenancies: [TENANCY, other] });
    await w.tick(R1);
    expect(w.asks).toHaveLength(1);
    await w.reminders.followWaiting();
    expect(w.cancelled).toEqual([]);
    w.tenancies.get(CONTRACT)!.balance = '0.0000';
    w.tenancies.get('rc_other')!.live = false;
    w.tenancies.set('rc_new', { ...other, contract_id: 'rc_new' });
    w.book.broken = true;
    await w.reminders.followWaiting();
    expect(w.cancelled).toEqual([]);
    w.book.broken = false;
    await w.reminders.followWaiting();
    expect(w.cancelled.map((ask) => ask.ask_id)).toEqual(['ask_1']);
    expect(w.lifeOf()).toMatchObject({ state: 'watching', reminded: false });
    // Nothing of these waits for the owner: one tenancy that ended, one that is new.
    expect(w.lifeOf('rc_other')).toMatchObject({ closed: false });
    expect(w.anyCaseOf('rc_new')).toBeNull();
  });

  it('nothing waiting: Rental Book is not read at all', async () => {
    const w = await opened();
    w.book.broken = true;
    const logged = w.logs.length;
    await w.reminders.followWaiting();
    expect(w.logs).toHaveLength(logged);
  });
});

describe('D-410 slice 12e, its fourth part — the next reminders, in the tenancy\'s thread', () => {
  it('its email landing back moves the case to its thread; each next answers the one before there, month after month',
    async () => {
      const w = await opened();
      await w.tick(R1);
      await w.answer(1, 'yes');
      const case_id = w.caseOf().case_id;
      await w.land(1, { record_id: 'rec_1', rfc_message_id: 'r1@mail.example' });
      const threadKey = mailThreadLinkKey({ slug: 'gmail-main', thread_id: 'thr_1', seed_record_id: 'rec_1' });
      expect(w.store.caseByThread(threadKey)?.case_id).toBe(case_id);
      expect(await w.store.details(case_id)).toMatchObject({ thread_id: 'thr_1', reminder_mail: { slug: 'gmail-main', record_id: 'rec_1' } });
      expect(w.store.unthreadedRentCases()).toEqual([]);

      await w.tick(R2);
      await w.answer(2, 'yes');
      expect(w.sent[1]!.input).toEqual({
        to: ['ana@example.test'], subject: SUBJECT, body_text: body(2),
        in_reply_to: '<r1@mail.example>', references: ['<r1@mail.example>'], thread_id: 'thr_1',
        reconciliation_id: aiAutomationReplyReconciliationId(case_id, aiAutomationRentReminderSettles(CONTRACT, '2026-12-01', 2)),
      });
      await w.land(2, { record_id: 'rec_2', rfc_message_id: 'r2@mail.example', in_reply_to: 'r1@mail.example' });
      expect(w.store.caseByThread(threadKey)?.case_id).toBe(case_id);

      // January's first, under the same subject, answering December's second.
      await w.tick(J1);
      expect(w.asks[2]!.message.text).toContain('Which: Reminder 1 of 2 for the rent due on 1 January 2027');
      await w.answer(3, 'yes');
      expect(w.sent[2]!.input).toMatchObject({ subject: SUBJECT, body_text: body(1, '2027-01-01'),
        in_reply_to: '<r2@mail.example>', references: ['<r1@mail.example>', '<r2@mail.example>'] });
      expect(w.lifeOf()).toMatchObject({ reminders: 3, due_on: '2027-01-01', slot: 1 });
    });

  it('though no copy of it ever lands, the thread stays the first one\'s, month after month', async () => {
    const w = await opened();
    w.mail.imap = true;
    for (const [n, at] of [R1, R2, J1, J2].entries()) {
      await w.tick(at);
      await w.answer(n + 1, 'yes');
    }
    expect(w.sent.map(({ input }) => [input.in_reply_to, input.references])).toEqual([
      [undefined, undefined],
      ['<r1@business.test>', ['<r1@business.test>']],
      ['<r2@business.test>', ['<r1@business.test>', '<r2@business.test>']],
      ['<r3@business.test>', ['<r1@business.test>', '<r2@business.test>', '<r3@business.test>']],
    ]);
    const threadKey = mailThreadLinkKey({ slug: 'gmail-main', thread_id: 'r1@business.test', seed_record_id: 'any' });
    expect(w.store.caseByThread(threadKey)?.case_id).toBe(w.caseOf().case_id);
    expect(await w.store.details(w.caseOf().case_id)).toMatchObject({ thread_id: 'r1@business.test' });
  });

  it('its email can land before its send has counted it; another reply\'s, or none of Recued\'s, moves nothing', async () => {
    const w = await opened();
    await w.tick(R1);
    const case_id = w.caseOf().case_id;
    // Asked, not yet sent: already one the landing is looked for in.
    expect(w.store.unthreadedRentCases().map((held) => held.case_id)).toEqual([case_id]);
    const id = aiAutomationReplyReconciliationId(case_id, aiAutomationRentReminderSettles(CONTRACT, '2026-12-01', 1));
    await w.reminders.landed({ slug: 'gmail-main', record_id: 'rec_x' },
      { thread_id: 'thr_x', reconciliation_id: aiAutomationReplyReconciliationId('case_elsewhere', 'reply:x') });
    await w.reminders.landed({ slug: 'gmail-main', record_id: 'rec_y' }, { thread_id: 'thr_y' });
    expect(w.caseOf().thread_key).toBe(aiAutomationRentCaseKey(case_id));
    await w.reminders.landed({ slug: 'gmail-main', record_id: 'rec_9' }, { thread_id: 'thr_9', reconciliation_id: id });
    expect(w.store.caseByThread(mailThreadLinkKey({ slug: 'gmail-main', thread_id: 'thr_9', seed_record_id: 'rec_9' }))?.case_id)
      .toBe(case_id);
  });
});

describe('D-410 slice 12e, its fourth part — the case follows the book and the setting', () => {
  it('its tenancy ended while its reminder is asked about: closed, its ask withdrawn saying why; a late yes sends nothing',
    async () => {
      const w = await opened();
      await w.tick(R1);
      w.tenancies.get(CONTRACT)!.live = false;
      await w.reminders.sweep();
      expect(w.lifeOf()).toMatchObject({ state: 'ended', closed: true });
      expect(w.cancelled).toEqual([{ ask_id: 'ask_1', note: aiAutomationOrderWithdrawnNote('its tenancy ended') }]);
      expect(w.store.openRentCases()).toEqual([]);
      await w.answer(1, 'yes');
      expect(w.sent).toEqual([]);
    });

  it('gone from the book: its timer closes it too, without asking', async () => {
    const w = await opened();
    w.tenancies.delete(CONTRACT);
    expect(await w.tick(R1)).toBe('settled');
    expect(w.asks).toEqual([]);
    expect(w.lifeOf()).toMatchObject({ state: 'ended', closed: true });
  });

  it('its day of the month changed: its reminders move, from now, and one asked under the old day is withdrawn', async () => {
    const w = await opened();
    await w.tick(R1);
    w.dish.current.ai_automation = { ...w.dish.current.ai_automation,
      tenant_requests: { rent: { from: 'gmail-main', currency: 'GBP', due_day: 15 } } };
    await w.reminders.sweep();
    expect(w.lifeOf()).toMatchObject({ due_day: 15, due_on: '2026-12-15', slot: 0, next_at: Date.UTC(2026, 11, 22, 9), reminded: false });
    expect(w.cancelled.map((one) => one.ask_id)).toEqual(['ask_1']);
    expect(w.timerAt(w.caseOf().case_id)).toBe(Date.UTC(2026, 11, 22, 9));
    expect(w.timersChanged).toHaveBeenCalledTimes(2);
  });

  it('rent turned off, or its automation gone: closed, and what waits withdrawn, by its sweep or its timer', async () => {
    const w = await opened();
    await w.tick(R1);
    w.dish.current.ai_automation = { ...w.dish.current.ai_automation, tenant_requests: {} };
    await w.reminders.sweep();
    expect(w.lifeOf()).toMatchObject({ closed: true });
    expect(w.cancelled.map((one) => one.ask_id)).toEqual(['ask_1']);
    const gone = await opened();
    gone.dish.gone = true;
    await gone.reminders.sweep();
    expect(gone.lifeOf()).toMatchObject({ closed: true });
    const timed = await opened();
    timed.dish.current.ai_automation = { ...timed.dish.current.ai_automation, tenant_requests: {} };
    expect(await timed.tick(R1)).toBe('settled');
    expect(timed.lifeOf()).toMatchObject({ closed: true });
    expect(timed.asks).toEqual([]);
  });

  it('its tenant\'s email gone from the book: closed, nobody reminded', async () => {
    const w = await opened();
    delete w.tenancies.get(CONTRACT)!.tenant_email;
    await w.tick(R1);
    expect(w.asks).toEqual([]);
    expect(w.lifeOf()).toMatchObject({ closed: true });
  });

  it('a case the owner holds is left to them: its tenancy ending does not close it', async () => {
    const w = await opened();
    await w.tick(R1);
    w.store.step(w.caseOf().case_id, { kind: 'take_over', at: R1 + 1 });
    w.tenancies.get(CONTRACT)!.live = false;
    await w.reminders.sweep();
    expect(w.lifeOf()).toMatchObject({ closed: false, handed_over: true });
  });
});

describe('D-410 slice 12e, its fourth part — held, and a send that failed', () => {
  for (const [what, hold, why] of [
    ['a pause', (w: Awaited<ReturnType<typeof opened>>) => { w.pause.now = 'Pause AI'; }, 'its automation is paused'],
    ['a mailbox that cannot send', (w: Awaited<ReturnType<typeof opened>>) => {
      w.boxes.set('gmail-main', { send_capable: false, receives: true });
    }, 'its mailbox cannot send'],
    ['a mailbox it does not read', (w: Awaited<ReturnType<typeof opened>>) => { w.reading.gmail = false; },
      'it does not read the mailbox its reminders go from'],
  ] as const) {
    it(`by ${what}: its timer waits, saying why once; once it lifts, the reminder is asked`, async () => {
      const w = await opened();
      hold(w);
      expect(await w.tick(R1)).toBe('held');
      expect(await w.tick(R1 + AI_AUTOMATION_RENT_HELD_RECHECK_MS)).toBe('held');
      expect(w.asks).toEqual([]);
      expect(w.timerAt(w.caseOf().case_id)).toBe(R1 + 2 * AI_AUTOMATION_RENT_HELD_RECHECK_MS);
      expect(w.waits()).toEqual([why]);
      const fresh = await opened();
      expect(await fresh.tick(R1)).toBe('settled');
      expect(fresh.asks).toHaveLength(1);
    });
  }

  it('an old yes cannot send a rent reminder after the owner forbids it', async () => {
    const w = await opened();
    await w.tick(R1);
    const shut = ['auto', 'not_allowed', 'not_allowed', 'not_allowed', 'not_allowed'] as const;
    w.dish.current.ai_automation = { ...w.dish.current.ai_automation,
      grid: { preset: 'custom', cells: { routine: shut, normal: shut, important: shut, critical: shut } } };
    await w.answer(1, 'yes');
    expect(w.sent).toEqual([]);
    expect(w.lifeOf().handed_over).toBe(true);
  });

  it('a pause during the statement read retires the rent approval before it can send', async () => {
    const w = await opened();
    await w.tick(R1);
    w.book.onRead = () => { w.pause.now = 'Pause AI'; };
    await w.answer(1, 'yes');
    expect(w.sent).toEqual([]);
    delete w.book.onRead;
    delete w.pause.now;
    await w.tick(R1 + AI_AUTOMATION_RENT_HELD_RECHECK_MS);
    await w.answer(2, 'yes');
    expect(w.sent).toHaveLength(1);
  });

  it('a failed rent approval request retries after restart and only the new approval can send', async () => {
    const w = await opened();
    const id = w.caseOf().case_id;
    await w.tick(R1);
    w.timersChanged.mockClear();
    w.pause.now = 'Pause AI';
    await w.answer(1, 'yes');
    expect(w.timersChanged).toHaveBeenCalledOnce();
    delete w.pause.now;
    w.approval.unavailable = true;
    await w.tick(R1 + AI_AUTOMATION_RENT_HELD_RECHECK_MS);
    expect(w.timerAt(id)).toBe(R1 + 2 * AI_AUTOMATION_RENT_HELD_RECHECK_MS);
    w.restart();
    w.approval.unavailable = false;
    await w.tick(w.timerAt(id)!);
    expect(w.asks).toHaveLength(2);
    await w.answer(1, 'yes');
    expect(w.sent).toEqual([]);
    await w.answer(2, 'yes');
    expect(w.sent).toHaveLength(1);
  });

  it('a yes while held sends nothing; once the hold lifts, the reminder is asked again', async () => {
    const w = await opened();
    await w.tick(R1);
    w.pause.now = 'Pause AI';
    await w.answer(1, 'yes');
    expect(w.sent).toEqual([]);
    expect(w.timerAt(w.caseOf().case_id)).toBe(R1 + AI_AUTOMATION_RENT_HELD_RECHECK_MS);
    w.restart();
    delete w.pause.now;
    await w.tick(R1 + AI_AUTOMATION_RENT_HELD_RECHECK_MS);
    expect(w.asks).toHaveLength(2);
    await w.answer(2, 'yes');
    expect(w.sent).toHaveLength(1);
    expect(w.actions(w.caseOf().case_id).map((action) => action.outcome)).toEqual(['withdrawn', 'approved']);
  });

  it('a send that failed with no claim was not sent: the owner\'s, told so', async () => {
    const w = await opened();
    await w.tick(R1);
    w.mail.fails = 'SMTP refused';
    await w.answer(1, 'yes');
    expect(w.lifeOf()).toMatchObject({ state: 'escalated', handed_over: true });
    expect(w.notices).toEqual([{ dish_id: 'dsh_mail', case_id: w.caseOf().case_id, message: {
      title: 'AI automation: rent needs you',
      text: 'The rent for Flat 2, Harbour House (Ana Lima, £950.00 owing) needs you: its reminder for the rent due on 1 December'
        + ' 2026 was not sent (SMTP refused). The case is yours now: the automation sends no more rent reminders until you hand'
        + ' it back.',
    } }]);
    expect(w.timerAt(w.caseOf().case_id)).toBeNull();
  });

  it('one whose claim says it may have gone is never sent again on its own: the owner looks', async () => {
    const w = await opened();
    await w.tick(R1);
    w.mail.fails = 'timeout';
    w.mail.claim = 'sending';
    await w.answer(1, 'yes');
    expect(w.notices[0]!.message.text).toContain('may have gone, and Recued could not tell: look in the mailbox\'s sent mail');
    expect(w.lifeOf()).toMatchObject({ handed_over: true });
  });

  it('withdrawn by the owner: its ask is closed, saying why', async () => {
    const w = await opened();
    await w.tick(R1);
    await w.reminders.withdraw(w.caseOf().case_id, 'you wrote in the thread', 'owner_answered');
    expect(w.cancelled).toEqual([{ ask_id: 'ask_1', note: aiAutomationOrderWithdrawnNote('you wrote in the thread') }]);
    expect(w.actions(w.caseOf().case_id)).toEqual([{ tool_name: AI_AUTOMATION_RENT_REMIND, decision: 'ask', outcome: 'withdrawn' }]);
    await w.answer(1, 'yes');
    expect(w.sent).toEqual([]);
  });
});

describe('D-410 slice 12e, its eighth part — what the digest counts of rent (§8)', () => {
  const HOUR = 60 * 60_000;
  const DAY = 24 * HOUR;
  const BEN: AiAutomationTenancy = { ...TENANCY, contract_id: 'rc_ben', tenant_name: 'Ben Ode', tenant_email: 'ben@example.test' };

  it('each tenancy reminded once in a digest, as its reminder goes; none the owner said no to, or whose reminder failed', async () => {
    const w = world({ tenancies: [TENANCY, BEN] });
    await w.reminders.sweep();
    const counts = (from: number, to: number) => w.store.digestCounts('dsh_mail', from, to);
    // December's first: Ana's goes; Ben's the owner says no to.
    await w.tick(R1);
    await w.tick(R1, BEN.contract_id);
    await w.answer(1, 'yes');
    await w.answer(2, 'no');
    expect(w.sent).toHaveLength(1);
    expect(counts(R1 - HOUR, R1 + DAY)).toMatchObject({ rent_reminded: 1, escalated: 0 });
    // December's second: Ana's goes again, once in a digest that holds both; Ben's fails to send, and is handed over,
    // once, though both its escalated state and its hand-over say so.
    await w.tick(R2);
    await w.tick(R2, BEN.contract_id);
    await w.answer(3, 'yes');
    w.mail.fails = 'SMTP refused';
    await w.answer(4, 'yes');
    expect(w.lifeOf(BEN.contract_id)).toMatchObject({ state: 'escalated', handed_over: true, reminders: 0 });
    expect(w.lifeOf()).toMatchObject({ reminders: 2 });
    expect(counts(R1 - HOUR, R2 + DAY)).toMatchObject({ rent_reminded: 1, escalated: 1 });
    // January's first, asked and said no to: a digest of its day counts none, though the case reminded before.
    delete w.mail.fails;
    await w.tick(J1);
    await w.answer(5, 'no');
    expect(counts(J1 - HOUR, J1 + DAY)).toMatchObject({ rent_reminded: 0, escalated: 0 });
    // January's second goes, in a digest of its own: counted again.
    await w.tick(J2);
    await w.answer(6, 'yes');
    expect(w.lifeOf()).toMatchObject({ reminders: 3 });
    expect(counts(J2 - HOUR, J2 + DAY)).toMatchObject({ rent_reminded: 1, escalated: 0 });
    // Another automation's digest, none.
    expect(w.store.digestCounts('dsh_other', OPENED, J2 + DAY)).toMatchObject({ rent_reminded: 0, escalated: 0 });
  });

  it('a tenant who says they paid, asks for time, disputes it, reports a repair, or whose email it could not read: handed to you', async () => {
    const tenancies = ['paid', 'time', 'disputes', 'repair', 'unread', 'taken'].map((what, i): AiAutomationTenancy =>
      ({ ...TENANCY, contract_id: `rc_${what}`, tenant_email: `t${String(i)}@example.test` }));
    const w = world({ tenancies });
    await w.reminders.sweep();
    const message = (contract_id: string, read: Record<string, string | boolean>, unread = false) =>
      w.store.step(w.caseOf(contract_id).case_id, { kind: 'message', at: w.clock.t, authenticated: true, read,
        ...(unread ? { unread: true } : {}) });
    w.clock.t = OPENED + HOUR;
    message('rc_paid', { says_rent_paid: true });
    message('rc_time', { asks_for_time: true });
    message('rc_disputes', { disputes_rent: true });
    message('rc_repair', { repair: 'the boiler is out', essential: true });
    message('rc_unread', {}, true);
    w.store.step(w.caseOf('rc_taken').case_id, { kind: 'take_over', at: w.clock.t });
    expect(tenancies.map(({ contract_id }) => w.lifeOf(contract_id).handed_over)).toEqual([true, true, true, true, true, true]);
    expect(tenancies.map(({ contract_id }) => w.lifeOf(contract_id).state))
      .toEqual(['says_paid', 'asks_time', 'disputed', 'repair', 'watching', 'watching']);
    // Five handed over by their playbook; the one the owner took over, not. A repair reported in a rent thread is counted
    // as the case it hands over, never as a tenant's request's repair: its notice is the case's.
    expect(w.store.digestCounts('dsh_mail', OPENED, OPENED + DAY)).toMatchObject({ escalated: 5, repairs_reported: 0 });
    // A case the owner holds hands nothing over again; one handed back and over again is once in a digest.
    message('rc_paid', { disputes_rent: true });
    w.store.step(w.caseOf('rc_time').case_id, { kind: 'hand_back', at: w.clock.t });
    message('rc_time', { asks_for_time: true });
    expect(w.store.digestCounts('dsh_mail', OPENED, OPENED + DAY)).toMatchObject({ escalated: 5 });
    // Its next, in a later digest.
    w.clock.t = OPENED + 2 * DAY;
    w.store.step(w.caseOf('rc_time').case_id, { kind: 'hand_back', at: w.clock.t });
    message('rc_time', { says_rent_paid: true });
    expect(w.store.digestCounts('dsh_mail', OPENED + DAY, OPENED + 3 * DAY)).toMatchObject({ escalated: 1 });
  });
});

describe('D-410 slice 12e, its fourth part — the sweep, as recued serve runs it', () => {
  it('soon after boot, then every five minutes, never two at once; stopped, no more', async () => {
    vi.useFakeTimers();
    try {
      let running = 0;
      let most = 0;
      let release: (() => void) | undefined;
      const sweep = vi.fn(() => new Promise<void>((resolve) => {
        running += 1;
        most = Math.max(most, running);
        release = () => { running -= 1; resolve(); };
      }));
      const stop = startAiAutomationRentSweeps({ sweep });
      await vi.advanceTimersByTimeAsync(AI_AUTOMATION_RENT_SWEEP_FIRST_MS - 1);
      expect(sweep).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(sweep).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(AI_AUTOMATION_RENT_SWEEP_EVERY_MS);
      expect(sweep).toHaveBeenCalledTimes(1);
      release!();
      await vi.advanceTimersByTimeAsync(AI_AUTOMATION_RENT_SWEEP_EVERY_MS);
      expect(sweep).toHaveBeenCalledTimes(2);
      release!();
      stop();
      await vi.advanceTimersByTimeAsync(3 * AI_AUTOMATION_RENT_SWEEP_EVERY_MS);
      expect(sweep).toHaveBeenCalledTimes(2);
      expect(most).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('D-410 slice 12e, its fifth part — what its setting offers', () => {
  it('each mailbox it reads, by its address; Rental Book as it is; nobody else chasing rent', () => {
    const w = world();
    // One the owner connected that it does not read is not offered.
    w.boxes.set('other-box', { send_capable: true, receives: true });
    w.addresses.set('other-box', 'other@business.test');
    expect(w.reminders.offers('dsh_mail')).toEqual({ rental_book: 'installed', mailboxes: [{ slug: 'gmail-main', address: 'me@business.test' }] });
    w.book.state = 'not_installed';
    expect(w.reminders.offers('dsh_mail')?.rental_book).toBe('not_installed');
    w.book.state = 'not_ready';
    expect(w.reminders.offers('dsh_mail')?.rental_book).toBe('not_ready');
  });

  it('a mailbox held by the check a reminder makes says why: it cannot send, or a reply to it goes unread', () => {
    const w = world();
    w.boxes.set('gmail-main', { send_capable: false, receives: true });
    expect(w.reminders.offers('dsh_mail')?.mailboxes).toEqual([{ slug: 'gmail-main', address: 'me@business.test', held: 'cannot_send' }]);
    w.boxes.set('gmail-main', { send_capable: true, receives: false });
    expect(w.reminders.offers('dsh_mail')?.mailboxes).toEqual([{ slug: 'gmail-main', address: 'me@business.test', held: 'not_read' }]);
  });

  it('the mailbox its setting names, when it no longer reads it or it is gone, still offered, held', () => {
    const w = world();
    w.reading.gmail = false;
    expect(w.reminders.offers('dsh_mail')?.mailboxes).toEqual([{ slug: 'gmail-main', address: 'me@business.test', held: 'not_read' }]);
    w.dish.current = { ...w.dish.current, ai_automation: { ...w.dish.current.ai_automation,
      tenant_requests: { rent: { from: 'gone-box', currency: 'GBP' } } } };
    w.reading.gmail = true;
    expect(w.reminders.offers('dsh_mail')?.mailboxes).toEqual([
      { slug: 'gmail-main', address: 'me@business.test' }, { slug: 'gone-box', address: 'gone-box', held: 'cannot_send' },
    ]);
  });

  it('another automation that chases rent first is named; one with no model, or switched off, chases none', () => {
    const other = { dish_id: 'dsh_other', recipe_id: 'answer-mail', enabled: true, ai_automation: {
      switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1',
      tenant_requests: { rent: { from: 'gmail-main', currency: 'GBP' } } } as Settings };
    expect(world({ others: [other] }).reminders.offers('dsh_mail')?.rent_chased_by).toBe('dsh_other');
    // …and the one that chases it is told nobody else does.
    expect(world({ others: [other] }).reminders.offers('dsh_other')).not.toHaveProperty('rent_chased_by');
    const { model_source_id: _none, ...modelless } = other.ai_automation;
    expect(world({ others: [{ ...other, ai_automation: modelless }] }).reminders.offers('dsh_mail')).not.toHaveProperty('rent_chased_by');
    expect(world({ others: [{ ...other, enabled: false }] }).reminders.offers('dsh_mail')).not.toHaveProperty('rent_chased_by');
  });

  it('an automation it does not know, or a dish that keeps none: nothing', () => {
    const w = world();
    expect(w.reminders.offers('dsh_nobody')).toBeNull();
    w.dish.current = { ...w.dish.current, ai_automation: undefined as unknown as Settings };
    expect(w.reminders.offers('dsh_mail')).toBeNull();
  });
});
