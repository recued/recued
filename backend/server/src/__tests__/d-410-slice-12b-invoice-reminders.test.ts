/** D-410 slice 12b, the server's part (§7.5; the owner's ruling, 2026-12-12: "go with A") — getting paid at work. A
 *  sweep opens a case on each open invoice its client can be reminded of, under the automation that reminds; each
 *  reminder is Recued's own text, decided once at its case when its time comes, sent or asked as its cells, its learning
 *  and Auto say, from the mailbox the setting names; its own email landing back moves the case to its thread, so the
 *  client's reply lands in it; the case follows its book, and waits while anything holds it.
 *  Through a real database and the automation's own store; the books, the mailboxes and the owner's asks are stand-ins. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AI_AUTOMATION_INVOICE_ASK_KIND, AI_AUTOMATION_INVOICE_ASK_OPTIONS, AI_AUTOMATION_PAYMENT_REMIND, aiAutomationInvoiceCaseKey,
  aiAutomationActionWords, aiAutomationPaymentReminderEmail, aiAutomationPaymentReminderSettles, newGettingPaidCaseLife,
  type AiAutomationInvoiceFacts,
} from '@recued/contracts';
import type { MailSendInput, MailSendResult } from '../collections/mail/mail-collection.js';
import { createAiAutomationStore } from '../ai-automation/ai-automation-store.js';
import { aiAutomationReplyReconciliationId } from '../ai-automation/case-reply.js';
import {
  AI_AUTOMATION_INVOICE_HELD_RECHECK_MS, AI_AUTOMATION_INVOICE_NOTHING_OWED_RECHECK_MS, AI_AUTOMATION_INVOICE_SWEEP_EVERY_MS,
  AI_AUTOMATION_INVOICE_SWEEP_FIRST_MS, createAiAutomationInvoiceReminders, invoiceBookFactsOf, startAiAutomationInvoiceSweeps,
  type InvoiceReminderMail,
} from '../ai-automation/invoice-reminders.js';
import { ensureChatSchema } from '../storage/chat-store.js';
import { mailThreadLinkKey } from '../storage/mail-work-store.js';
import { createPreapprovalCodec } from '../storage/preapproval-codec.js';

const DAY = 86_400_000;
const WEEK = 7 * DAY;
/** 2026-12-15 at 9:00 UTC: the first reminder's time, where the owner is in UTC. */
const DUE = Date.UTC(2026, 11, 15, 9);
const KEY = 'invoice-book:inv_12';
const INVOICE: AiAutomationInvoiceFacts = {
  invoice_key: KEY, ref: 'INV-12', client_name: 'Ana Lima', client_email: 'ana@example.test', currency: 'GBP',
  outstanding: '400.0000', due_on: '2026-12-15', status: 'open',
};
const AI_LINE = 'Written by our AI assistant.';
const body = (reminder: number, facts = INVOICE): string =>
  `${aiAutomationPaymentReminderEmail({ facts, reminder })!.body}\n\n${AI_LINE}`;

const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()!.close(); });

type Settings = Record<string, unknown>;

const world = (opts: { autoOn?: boolean; settings?: Settings; invoices?: AiAutomationInvoiceFacts[] } = {}) => {
  const clock = { t: DUE - 10 * DAY };
  const db = new Database(':memory:');
  dbs.push(db);
  ensureChatSchema(db);
  const store = createAiAutomationStore(db, createPreapprovalCodec(() => new Uint8Array(32).fill(7)), () => clock.t);
  type Dish = { dish_id: string; recipe_id: string; enabled: boolean; ai_automation: Settings };
  /** `before`: automations listed before it, which remind first when they do. */
  const dish: { current: Dish; gone?: boolean; before: Dish[] } = {
    before: [],
    current: { dish_id: 'dsh_mail', recipe_id: 'answer-mail', enabled: true, ai_automation: {
      switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1', reminds_invoices: { from: 'gmail-main' },
      ...opts.settings,
    } },
  };
  const invoices = new Map((opts.invoices ?? [INVOICE]).map((facts) => [facts.invoice_key, { ...facts }]));
  const book: { broken: boolean; onRead?: () => void } = { broken: false };
  /** The invoices a payment follow-up of the owner's in Customer jobs owns, by their id in Invoice Book. */
  const followed = { ids: new Set<string>(), broken: false };
  const boxes = new Map([['gmail-main', { send_capable: true, receives: true }]]);
  /** Whether it reads gmail-main, and which other mailboxes it reads. */
  const reading = { gmail: true, others: new Set<string>() };
  const pause: { now?: string } = {};
  const auto = { on: opts.autoOn === true };
  const sent: Array<{ slug: string; input: MailSendInput }> = [];
  const mail: { fails?: string; claim?: string } = {};
  const claims = new Map<string, string>();
  const stored = new Map<string, InvoiceReminderMail>();
  const asks: Array<{ ask_id: string; message: { title: string; text: string }; options: readonly unknown[];
    meta: { kind: string; payload: Record<string, unknown> } }> = [];
  const cancelled: Array<{ ask_id: string; note: string }> = [];
  const notices: Array<{ dish_id: string; case_id: string; message: { title: string; text: string } }> = [];
  const logs: Array<{ message: string; detail?: Record<string, unknown> }> = [];
  const timersChanged = vi.fn();
  const approval: { unavailable: boolean; onCancel?: () => void } = { unavailable: false };
  const start = () => createAiAutomationInvoiceReminders({
    store: createAiAutomationStore(db, createPreapprovalCodec(() => new Uint8Array(32).fill(7)), () => clock.t),
    dishes: () => (dish.gone === true ? [] : [...dish.before, dish.current]),
    dishById: (dish_id) => (dish.gone !== true && dish_id === dish.current.dish_id ? dish.current
      : dish.before.find((other) => other.dish_id === dish_id)),
    books: {
      open: async () => {
        if (book.broken) throw new Error('locked');
        return [...invoices.values()].filter((facts) => facts.status === 'open');
      },
      get: async (key) => {
        book.onRead?.();
        if (book.broken) throw new Error('locked');
        return invoices.get(key) ?? null;
      },
    },
    ownAddresses: () => new Set(['me@business.test']),
    customerJobsFollowsUp: (invoice_id) => {
      if (followed.broken) throw new Error('locked');
      return followed.ids.has(invoice_id);
    },
    mailbox: (slug) => boxes.get(slug),
    reads: (dish_id, slug) => dish_id === 'dsh_mail' && (slug === 'gmail-main' ? reading.gmail : reading.others.has(slug)),
    mailboxList: () => [...boxes.keys()].map((slug) => ({ slug, address: slug === 'gmail-main' ? 'me@business.test' : `${slug}@business.test` })),
    sendMail: async (slug, input): Promise<MailSendResult> => {
      if (mail.fails !== undefined) {
        if (mail.claim !== undefined) claims.set(input.reconciliation_id!, mail.claim);
        throw new Error(mail.fails);
      }
      sent.push({ slug, input });
      claims.set(input.reconciliation_id!, 'sent');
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
    cancelAsk: async (ask_id, { note }) => { approval.onCancel?.(); cancelled.push({ ask_id, note }); },
    notice: async (notice) => { notices.push(notice); },
    timersChanged,
    now: () => clock.t,
    log: (message, detail) => { logs.push({ message, ...(detail !== undefined ? { detail } : {}) }); },
  });
  let reminders = start();
  const restart = () => { reminders = start(); };
  const caseOf = (key = KEY) => store.gettingPaidCaseOf(key) ?? store.openGettingPaidCases().find((held) =>
    held.life.playbook === 'getting_paid' && held.life.invoice_key === key)!;
  const anyCaseOf = (key = KEY) => {
    const row = db.prepare(`SELECT case_id FROM ai_automation_cases WHERE json_extract(life,'$.invoice_key')=?
      ORDER BY created_at DESC, rowid DESC LIMIT 1`).get(key) as { case_id: string } | undefined;
    return row === undefined ? null : store.caseById(row.case_id);
  };
  const lifeOf = (key = KEY) => {
    const held = anyCaseOf(key);
    if (held === null || held.life.playbook !== 'getting_paid') throw new Error('no getting-paid case');
    return held.life;
  };
  const actions = (case_id: string) => db.prepare(`SELECT tool_name, decision, outcome FROM ai_automation_actions WHERE case_id=?
    ORDER BY rowid`).all(case_id) as Array<{ tool_name: string; decision: string; outcome: string | null }>;
  const timerAt = (case_id: string) => (db.prepare('SELECT timer_at FROM ai_automation_cases WHERE case_id=?').get(case_id) as
    { timer_at: number | null }).timer_at;
  /** The case's timer at `at`, as the worker runs it. */
  const tick = async (at: number, key = KEY) => {
    clock.t = at;
    return reminders.timer(anyCaseOf(key)!);
  };
  /** The owner's answer to an ask. */
  const answer = (n: number, option: 'yes' | 'no') => reminders.answer(asks[n - 1]!.meta.payload, option);
  /** A reminder's own email landing back in the mailbox: stored, then told to its case. */
  const land = async (n: number, copy: { record_id: string; rfc_message_id: string; in_reply_to?: string; thread_id?: string | null }) => {
    const thread_id = copy.thread_id === undefined ? 'thr_1' : copy.thread_id;
    stored.set(`gmail-main/${copy.record_id}`, {
      subject: sent[n - 1]!.input.subject, rfc_message_id: copy.rfc_message_id, thread_id,
      ...(copy.in_reply_to !== undefined ? { in_reply_to: copy.in_reply_to } : {}),
    });
    await reminders.landed({ slug: 'gmail-main', record_id: copy.record_id },
      { thread_id, reconciliation_id: sent[n - 1]!.input.reconciliation_id! });
  };
  return {
    restart, clock, db, store, dish, invoices, book, followed, boxes, reading, pause, auto, sent, mail, claims, stored, asks, cancelled,
    notices, logs,
    approval, timersChanged, reminders, caseOf, anyCaseOf, lifeOf, actions, timerAt, tick, answer, land,
  };
};

/** A world whose invoice has its case, opened by the sweep ten days before it is due. */
const opened = async (opts: Parameters<typeof world>[0] = {}) => {
  const w = world(opts);
  await w.reminders.sweep();
  return w;
};

describe('D-410 slice 12b — the cases a sweep opens', () => {
  it('one on each open invoice its client can be reminded of, once, under the automation that reminds', async () => {
    const at = (n: number, facts: Partial<AiAutomationInvoiceFacts>): AiAutomationInvoiceFacts =>
      ({ ...INVOICE, invoice_key: `invoice-book:inv_${String(n)}`, ref: `INV-${String(n)}`, ...facts });
    const w = world({
      settings: { blocked: ['blocked@example.test'] },
      invoices: [INVOICE, at(13, { client_email: undefined }), at(14, { client_email: 'Me@Business.test' }),
        at(15, { client_email: 'blocked@example.test' }), at(16, { outstanding: '0.0000' }), at(17, { due_on: undefined }),
        at(18, { status: 'settled' })],
    });
    await w.reminders.sweep();
    const open = w.store.openGettingPaidCases();
    expect(open).toHaveLength(1);
    const [held] = open;
    expect(held).toMatchObject({ dish_id: 'dsh_mail', thread_key: aiAutomationInvoiceCaseKey(held!.case_id), rank: 'routine',
      life: newGettingPaidCaseLife(KEY, '2026-12-15', DUE - 10 * DAY)!, timer_at: DUE });
    expect(await w.store.details(held!.case_id)).toMatchObject({ sender: 'ana@example.test', slug: 'gmail-main', thread_id: null });
    expect(w.timersChanged).toHaveBeenCalledTimes(1);
    // Swept again, nothing new: an invoice whose case is open keeps it.
    await w.reminders.sweep();
    expect(w.store.openGettingPaidCases()).toHaveLength(1);
    expect(w.timersChanged).toHaveBeenCalledTimes(1);
  });

  it('none without an automation that reminds: its reminders off, no model, its dish off, or not switched over', async () => {
    for (const settings of [{ reminds_invoices: undefined }, { model_source_id: undefined }, { switched_over: false }]) {
      const w = world({ settings });
      await w.reminders.sweep();
      expect(w.store.openGettingPaidCases()).toEqual([]);
    }
    const off = world();
    off.dish.current = { ...off.dish.current, enabled: false };
    await off.reminders.sweep();
    expect(off.store.openGettingPaidCases()).toEqual([]);
  });

  it('none for an invoice whose reminders have all passed; a book that cannot be read opens nothing, and says so', async () => {
    const late = world({ invoices: [{ ...INVOICE, due_on: '2026-11-01' }] });
    await late.reminders.sweep();
    expect(late.store.openGettingPaidCases()).toEqual([]);
    const locked = world();
    locked.book.broken = true;
    await locked.reminders.sweep();
    expect(locked.store.openGettingPaidCases()).toEqual([]);
    expect(locked.logs.map((entry) => entry.message)).toContain('ai automation: open invoices were not read');
  });
});

describe('D-410 slice 12b — a reminder, decided once at its case', () => {
  it('waits for its time; then, in rehearsal, asks Send it or Not this one, the reminder as it will go, sending nothing', async () => {
    const w = await opened();
    expect(await w.tick(DUE - 1)).toBe('settled');
    expect(w.asks).toEqual([]);
    expect(await w.tick(DUE)).toBe('settled');
    const held = w.caseOf();
    expect(held.life).toMatchObject({ state: 'due', slot: 1, reminded: true, reminders: 0 });
    expect(w.actions(held.case_id)).toEqual([{ tool_name: AI_AUTOMATION_PAYMENT_REMIND, decision: 'ask', outcome: null }]);
    expect(w.sent).toEqual([]);
    expect(w.asks).toHaveLength(1);
    const [ask] = w.asks;
    expect(ask!.message.title).toBe('Send a payment reminder for invoice INV-12?');
    expect(ask!.message.text).toContain(`Reminder: ${aiAutomationPaymentReminderEmail({ facts: INVOICE, reminder: 1 })!.body}`);
    expect(ask!.message.text).toContain(`AI line: ${AI_LINE}`);
    expect(ask!.message.text).toContain('To: ana@example.test');
    expect(ask!.message.text).toContain('Which: Reminder 1 of 3');
    expect(ask!.options).toEqual(AI_AUTOMATION_INVOICE_ASK_OPTIONS);
    expect(ask!.meta).toEqual({ kind: AI_AUTOMATION_INVOICE_ASK_KIND,
      payload: { case_id: held.case_id, action_id: expect.stringMatching(/^act_/), reminder: 1 } });
    // Its time looked at again decides nothing twice.
    await w.tick(DUE + 60_000);
    expect(w.asks).toHaveLength(1);
  });

  it('yes sends it once, from the setting\'s mailbox to the client, under its own reconciliation id; the case counts it', async () => {
    const w = await opened();
    await w.tick(DUE);
    const held = w.caseOf();
    await w.answer(1, 'yes');
    expect(w.sent).toEqual([{ slug: 'gmail-main', input: {
      to: ['ana@example.test'], subject: 'Payment reminder: invoice INV-12', body_text: body(1),
      reconciliation_id: aiAutomationReplyReconciliationId(held.case_id, aiAutomationPaymentReminderSettles(KEY, 1)),
    } }]);
    expect(w.lifeOf()).toMatchObject({ reminders: 1, reminded: false, slot: 1 });
    expect(w.actions(held.case_id)).toEqual([{ tool_name: AI_AUTOMATION_PAYMENT_REMIND, decision: 'ask', outcome: 'approved' }]);
    // A second yes, or a no after it, sends and moves nothing.
    await w.answer(1, 'yes');
    await w.answer(1, 'no');
    expect(w.sent).toHaveLength(1);
    expect(w.lifeOf()).toMatchObject({ reminders: 1, handed_over: false });
  });

  it('Not this one hands the case to the owner, and nothing is sent', async () => {
    const w = await opened();
    await w.tick(DUE);
    await w.answer(1, 'no');
    expect(w.sent).toEqual([]);
    expect(w.lifeOf()).toMatchObject({ state: 'escalated', handed_over: true });
    expect(w.actions(w.anyCaseOf()!.case_id)).toEqual([{ tool_name: AI_AUTOMATION_PAYMENT_REMIND, decision: 'ask', outcome: 'denied' }]);
    // A no hands it over without a surfacing of its own (ruling 12): the owner answered, so they know.
    expect(w.notices).toEqual([]);
    // Handed over, its timers stop.
    expect(w.timerAt(w.anyCaseOf()!.case_id)).toBeNull();
  });

  it('with Auto on it asks until three approvals teach it; then a reminder goes on its own, marked automatic', async () => {
    const invoices = [1, 2, 3, 4].map((n) => ({ ...INVOICE, invoice_key: `invoice-book:inv_${String(n)}`, ref: `INV-${String(n)}` }));
    const w = await opened({ autoOn: true, invoices });
    for (const n of [1, 2, 3]) {
      await w.tick(DUE, `invoice-book:inv_${String(n)}`);
      expect(w.asks[n - 1]!.message.text).toContain(`${String(n - 1)} of 3 approvals`);
      await w.answer(n, 'yes');
    }
    expect(w.asks[2]!.message.text).toContain('approving this one teaches it');
    // Even a learned reminder must wait if the owner pauses during the book read.
    w.book.onRead = () => { w.pause.now = 'Pause AI'; };
    await w.tick(DUE, 'invoice-book:inv_4');
    expect(w.sent).toHaveLength(3);
    expect(w.asks).toHaveLength(3);
    delete w.book.onRead;
    w.pause.now = undefined;
    await w.tick(DUE + AI_AUTOMATION_INVOICE_HELD_RECHECK_MS, 'invoice-book:inv_4');
    expect(w.asks).toHaveLength(3);
    expect(w.sent).toHaveLength(4);
    expect(w.sent[3]!.input).toMatchObject({ to: ['ana@example.test'], subject: 'Payment reminder: invoice INV-4', automatic: true });
    expect(w.actions(w.caseOf('invoice-book:inv_4').case_id))
      .toEqual([{ tool_name: AI_AUTOMATION_PAYMENT_REMIND, decision: 'run', outcome: 'auto' }]);
    expect(w.lifeOf('invoice-book:inv_4')).toMatchObject({ reminders: 1, reminded: false });
  });

  it('learned, it still asks once its limits are reached, or once its client\'s email changed since a reminder went', async () => {
    const invoices = [1, 2, 3, 4, 5].map((n) => ({ ...INVOICE, invoice_key: `invoice-book:inv_${String(n)}`, ref: `INV-${String(n)}` }));
    const w = await opened({ autoOn: true, invoices, settings: { limits: { per_hour: 1, per_day: 50 } } });
    for (const n of [1, 2, 3]) {
      await w.tick(DUE, `invoice-book:inv_${String(n)}`);
      await w.answer(n, 'yes');
    }
    // The fourth goes on its own, the one its limit for an hour allows; the fifth, in the same hour, asks.
    await w.tick(DUE, 'invoice-book:inv_4');
    expect(w.sent).toHaveLength(4);
    await w.tick(DUE + 60_000, 'invoice-book:inv_5');
    expect(w.sent).toHaveLength(4);
    expect(w.asks).toHaveLength(4);
    expect(w.asks[3]!.message.text).toContain('as many as its limit for an hour allows');
    // A week on, the first invoice's client has another email in the book: its second reminder asks, saying so.
    w.invoices.get('invoice-book:inv_1')!.client_email = 'accounts@example.test';
    await w.tick(DUE + WEEK, 'invoice-book:inv_1');
    expect(w.asks).toHaveLength(5);
    expect(w.asks[4]!.message.text).toContain('Earlier reminders went to: ana@example.test');
    expect(w.asks[4]!.message.text).toContain('To: accounts@example.test');
  });
});

describe('D-410 slice 12b — the next reminders, in the invoice\'s thread', () => {
  it('its email landing back moves the case to its thread; the next answers it there, a week apart, then it is the owner\'s',
    async () => {
      const w = await opened();
      await w.tick(DUE);
      await w.answer(1, 'yes');
      const case_id = w.caseOf().case_id;
      await w.land(1, { record_id: 'rec_1', rfc_message_id: 'r1@mail.example' });
      const threadKey = mailThreadLinkKey({ slug: 'gmail-main', thread_id: 'thr_1', seed_record_id: 'rec_1' });
      expect(w.store.caseByThread(threadKey)?.case_id).toBe(case_id);
      expect(await w.store.details(case_id)).toMatchObject({ thread_id: 'thr_1', reminder_mail: { slug: 'gmail-main', record_id: 'rec_1' } });

      await w.tick(DUE + WEEK);
      expect(w.asks[1]!.message.text).toContain('Which: Reminder 2 of 3');
      await w.answer(2, 'yes');
      expect(w.sent[1]!.input).toEqual({
        to: ['ana@example.test'], subject: 'Payment reminder: invoice INV-12', body_text: body(2),
        in_reply_to: '<r1@mail.example>', references: ['<r1@mail.example>'], thread_id: 'thr_1',
        reconciliation_id: aiAutomationReplyReconciliationId(case_id, aiAutomationPaymentReminderSettles(KEY, 2)),
      });
      // Stored as the mailbox stores it: Message-IDs bare (`mailReplyParentId`).
      await w.land(2, { record_id: 'rec_2', rfc_message_id: 'r2@mail.example', in_reply_to: 'r1@mail.example' });
      expect(w.store.caseByThread(threadKey)?.case_id).toBe(case_id);

      await w.tick(DUE + 2 * WEEK);
      await w.answer(3, 'yes');
      expect(w.sent[2]!.input).toMatchObject({ in_reply_to: '<r2@mail.example>', references: ['<r1@mail.example>', '<r2@mail.example>'],
        body_text: body(3) });
      expect(w.lifeOf()).toMatchObject({ reminders: 3, slot: 3 });

      // A week after the third, still unpaid: overdue, the owner's, told once.
      await w.tick(DUE + 3 * WEEK);
      expect(w.lifeOf()).toMatchObject({ state: 'overdue', handed_over: true });
      expect(w.notices).toEqual([{ dish_id: 'dsh_mail', case_id, message: {
        title: 'AI automation: an invoice needs you',
        text: 'Invoice INV-12 (Ana Lima, £400.00) needs you: still unpaid after its last reminder. The case is yours now: the'
          + ' automation sends it no more reminders until you hand it back.',
      } }]);
      expect(w.sent).toHaveLength(3);
    });

  it('its email can land before its send has counted it; one with no thread, or a thread another case holds, leaves it', async () => {
    const w = await opened();
    const case_id = w.caseOf().case_id;
    const id = aiAutomationReplyReconciliationId(case_id, aiAutomationPaymentReminderSettles(KEY, 1));
    // Landed while its case has counted nothing yet: still its own.
    w.stored.set('gmail-main/rec_0', { subject: 'Payment reminder: invoice INV-12', rfc_message_id: 'r0@mail.example', thread_id: null });
    await w.reminders.landed({ slug: 'gmail-main', record_id: 'rec_0' }, { thread_id: null, reconciliation_id: id });
    expect(w.caseOf().thread_key).toBe(aiAutomationInvoiceCaseKey(case_id));
    expect(await w.store.details(case_id)).toMatchObject({ reminder_mail: { slug: 'gmail-main', record_id: 'rec_0' } });
    await w.reminders.landed({ slug: 'gmail-main', record_id: 'rec_1' }, { thread_id: 'thr_9', reconciliation_id: id });
    expect(w.store.caseByThread(mailThreadLinkKey({ slug: 'gmail-main', thread_id: 'thr_9', seed_record_id: 'rec_1' }))?.case_id).toBe(case_id);
    // Another automation reply's email, or none of Recued's, moves nothing.
    const other = await opened({ invoices: [{ ...INVOICE, invoice_key: 'invoice-book:inv_2' }] });
    await other.reminders.landed({ slug: 'gmail-main', record_id: 'rec_x' },
      { thread_id: 'thr_x', reconciliation_id: aiAutomationReplyReconciliationId('case_elsewhere', 'reply:x') });
    await other.reminders.landed({ slug: 'gmail-main', record_id: 'rec_y' }, { thread_id: 'thr_y' });
    expect(other.caseOf('invoice-book:inv_2').thread_key).toMatch(/^invoice:/u);
  });
});

describe('D-410 slice 12b — the case follows its book', () => {
  it('settled while its reminder is asked about: closed, and its ask withdrawn saying why; a late yes sends nothing', async () => {
    const w = await opened();
    await w.tick(DUE);
    w.invoices.get(KEY)!.status = 'settled';
    await w.reminders.sweep();
    expect(w.lifeOf()).toMatchObject({ state: 'paid', closed: true });
    expect(w.cancelled).toHaveLength(1);
    expect(w.cancelled[0]!.ask_id).toBe('ask_1');
    await w.answer(1, 'yes');
    expect(w.sent).toEqual([]);
  });

  it('its due date moved before its first reminder: that reminder follows; gone from its book, the case closes', async () => {
    const w = await opened();
    w.invoices.get(KEY)!.due_on = '2026-12-22';
    await w.reminders.sweep();
    expect(w.timerAt(w.caseOf().case_id)).toBe(DUE + WEEK);
    expect(w.timersChanged).toHaveBeenCalledTimes(2);
    expect(await w.tick(DUE)).toBe('settled');
    expect(w.asks).toEqual([]);
    w.invoices.delete(KEY);
    await w.reminders.sweep();
    expect(w.lifeOf()).toMatchObject({ closed: true });
    expect(w.store.openGettingPaidCases()).toEqual([]);
  });

  it('a new due date in the future withdraws the waiting reminder and keeps its place for the new date', async () => {
    const w = await opened();
    await w.tick(DUE);
    w.invoices.get(KEY)!.due_on = '2026-12-18';
    await w.reminders.sweep();
    expect(w.cancelled.map(ask => ask.ask_id)).toEqual(['ask_1']);
    await w.answer(1, 'yes');
    expect(w.sent).toEqual([]);
    expect(w.asks).toHaveLength(1);
    expect(w.timerAt(w.caseOf().case_id)).toBe(DUE + 3 * DAY);
    await w.tick(DUE + 3 * DAY);
    expect(w.asks[1]!.meta.payload.reminder).toBe(1);
    expect(w.asks[1]!.message.text).toContain('is due on 18 December');
  });

  it('an old yes cannot send a payment reminder after the owner forbids it', async () => {
    const w = await opened();
    await w.tick(DUE);
    const shut = ['auto', 'not_allowed', 'not_allowed', 'not_allowed', 'not_allowed'] as const;
    w.dish.current.ai_automation = { ...w.dish.current.ai_automation,
      grid: { preset: 'custom', cells: { routine: shut, normal: shut, important: shut, critical: shut } } };
    await w.answer(1, 'yes');
    expect(w.sent).toEqual([]);
    expect(w.lifeOf().handed_over).toBe(true);
  });

  it('a changed invoice needs a fresh yes even if other approvals taught the rule meanwhile', async () => {
    const invoices = [INVOICE, ...[1, 2, 3].map(n => ({ ...INVOICE, invoice_key: `invoice-book:other_${n}`, ref: `INV-${n}` }))];
    const w = await opened({ autoOn: true, invoices });
    await w.tick(DUE);
    for (const n of [1, 2, 3]) {
      await w.tick(DUE, `invoice-book:other_${n}`);
      await w.answer(n + 1, 'yes');
    }
    w.invoices.get(KEY)!.outstanding = '150.0000';
    await w.answer(1, 'yes');
    expect(w.sent).toHaveLength(3);
    expect(w.asks[4]!.message.text).toContain('£150.00');
    await w.answer(5, 'yes');
    expect(w.sent[3]!.input.body_text).toBe(body(1, { ...INVOICE, outstanding: '150.0000' }));
  });

  it('an unreadable invoice at approval wakes the worker and keeps its retry through an unrelated email', async () => {
    const w = await opened();
    const id = w.caseOf().case_id;
    await w.tick(DUE);
    w.timersChanged.mockClear();
    w.book.broken = true;
    await w.answer(1, 'yes');
    expect(w.timersChanged).toHaveBeenCalledOnce();
    w.store.step(id, { kind: 'message', at: DUE + 1, authenticated: true, read: {} });
    expect(w.timerAt(id)).toBe(DUE + AI_AUTOMATION_INVOICE_HELD_RECHECK_MS);
    w.book.broken = false;
    w.restart();
    await w.tick(w.timerAt(id)!);
    expect(w.asks).toHaveLength(2);
    expect(w.sent).toEqual([]);
    expect(w.timerAt(id)).toBe(DUE + WEEK);
  });

  it('a failed approval request leaves no phantom ask and retries the same reminder until the request reaches the owner', async () => {
    const w = await opened();
    const id = w.caseOf().case_id;
    w.approval.unavailable = true;
    await w.tick(DUE);
    expect(w.store.waitingAsks(id)).toHaveLength(0);
    expect(w.timerAt(id)).toBe(DUE + AI_AUTOMATION_INVOICE_HELD_RECHECK_MS);
    await w.tick(w.timerAt(id)!);
    expect(w.timerAt(id)).toBe(DUE + 2 * AI_AUTOMATION_INVOICE_HELD_RECHECK_MS);
    w.restart();
    w.approval.unavailable = false;
    await w.tick(w.timerAt(id)!);
    expect(w.asks).toHaveLength(1);
    expect(w.asks[0]!.meta.payload.reminder).toBe(1);
    expect(w.store.waitingAsks(id)).toHaveLength(1);
    expect(w.timerAt(id)).toBe(DUE + WEEK);
    expect(w.sent).toEqual([]);
  });

  it('what is owed read fresh: a payment that leaves less is asked about as it is; one that leaves nothing waits', async () => {
    const w = await opened();
    await w.tick(DUE);
    w.invoices.get(KEY)!.outstanding = '150.0000';
    await w.answer(1, 'yes');
    // The yes was for £400.00: nothing went, and the reminder is asked about again as it is now.
    expect(w.sent).toEqual([]);
    expect(w.asks).toHaveLength(2);
    expect(w.asks[1]!.message.text).toContain('for £150.00 is due on 15 December 2026');
    await w.answer(2, 'yes');
    expect(w.sent[0]!.input.body_text).toBe(body(1, { ...INVOICE, outstanding: '150.0000' }));
    w.invoices.get(KEY)!.outstanding = '0.0000';
    expect(await w.tick(DUE + WEEK)).toBe('held');
    expect(w.timerAt(w.caseOf().case_id)).toBe(DUE + WEEK + AI_AUTOMATION_INVOICE_NOTHING_OWED_RECHECK_MS);
  });

  it('its client\'s email removed, or put on the blocked list: closed, nobody reminded', async () => {
    const w = await opened();
    w.invoices.get(KEY)!.client_email = undefined;
    await w.tick(DUE);
    expect(w.lifeOf()).toMatchObject({ closed: true });
    const blocked = await opened();
    blocked.dish.current.ai_automation = { ...blocked.dish.current.ai_automation, blocked: ['ana@example.test'] };
    await blocked.tick(DUE);
    expect(blocked.lifeOf()).toMatchObject({ closed: true });
    expect([...w.sent, ...blocked.sent, ...w.asks, ...blocked.asks]).toEqual([]);
  });

  it('its client put on the blocked list after its reminder was asked about: a yes sends nothing', async () => {
    const w = await opened();
    await w.tick(DUE);
    w.dish.current.ai_automation = { ...w.dish.current.ai_automation, blocked: ['ana@example.test'] };
    await w.answer(1, 'yes');
    expect(w.sent).toEqual([]);
    expect(w.actions(w.caseOf().case_id)).toEqual([{ tool_name: AI_AUTOMATION_PAYMENT_REMIND, decision: 'ask', outcome: 'withdrawn' }]);
  });

  it('its reminders turned off, or its automation gone: closed, and what waits withdrawn, by its sweep or its timer', async () => {
    const swept = await opened();
    await swept.tick(DUE);
    swept.dish.current.ai_automation = { ...swept.dish.current.ai_automation, reminds_invoices: undefined };
    await swept.reminders.sweep();
    expect(swept.lifeOf()).toMatchObject({ closed: true });
    expect(swept.cancelled).toEqual([{ ask_id: 'ask_1', note: 'Withdrawn: its reminders are off. Answering it does nothing now.' }]);

    const timed = await opened();
    await timed.tick(DUE);
    timed.dish.current.ai_automation = { ...timed.dish.current.ai_automation, reminds_invoices: undefined };
    expect(await timed.tick(DUE + DAY)).toBe('settled');
    expect(timed.lifeOf()).toMatchObject({ closed: true });
    expect(timed.cancelled).toEqual([{ ask_id: 'ask_1',
      note: 'Withdrawn: you turned its reminders off. Answering it does nothing now.' }]);
    expect(timed.timerAt(timed.anyCaseOf()!.case_id)).toBeNull();

    // Its automation deleted: its timer waits, as for an automation off, and its sweep closes it.
    const gone = await opened();
    await gone.tick(DUE);
    gone.dish.gone = true;
    expect(await gone.tick(DUE + DAY)).toBe('held');
    await gone.reminders.sweep();
    expect(gone.lifeOf()).toMatchObject({ closed: true });
    expect(gone.cancelled.map((entry) => entry.ask_id)).toEqual(['ask_1']);
  });
});

describe('D-410 slice 12b — an invoice Customer jobs follows up (the owner, 2026-12-12: that follow-up\'s)', () => {
  const NOTE = 'Withdrawn: its invoice has a payment follow-up in Customer jobs. Answering it does nothing now.';

  it('its sweep opens no case on one; nor while that cannot be told, and opens it once it can, followed by nobody', async () => {
    const w = world();
    w.followed.ids.add('inv_12');
    await w.reminders.sweep();
    expect(w.anyCaseOf()).toBeNull();
    w.followed.ids.clear();
    w.followed.broken = true;
    await w.reminders.sweep();
    expect(w.anyCaseOf()).toBeNull();
    w.followed.broken = false;
    await w.reminders.sweep();
    expect(w.store.openGettingPaidCases()).toHaveLength(1);
  });

  it('followed up there once its reminder is asked about: its sweep closes the case, the ask withdrawn saying why', async () => {
    const w = await opened();
    await w.tick(DUE);
    w.followed.ids.add('inv_12');
    await w.reminders.sweep();
    expect(w.lifeOf()).toMatchObject({ closed: true });
    expect(w.cancelled).toEqual([{ ask_id: 'ask_1', note: NOTE }]);
    expect(w.logs.map((entry) => entry.message)).toContain('ai automation: an invoice\'s case closed: it is followed up in Customer jobs');
    // A late yes sends nothing, and the next sweep opens no other case on it.
    await w.answer(1, 'yes');
    await w.reminders.sweep();
    expect(w.sent).toEqual([]);
    expect(w.store.openGettingPaidCases()).toEqual([]);
    // A case the owner holds stays theirs.
    const held = await opened();
    await held.tick(DUE);
    await held.answer(1, 'no');
    held.followed.ids.add('inv_12');
    await held.reminders.sweep();
    expect(held.lifeOf()).toMatchObject({ handed_over: true, closed: false });
  });

  it('at its reminder\'s time: closed without asking; while that cannot be told it waits, saying why once', async () => {
    const w = await opened();
    w.followed.ids.add('inv_12');
    expect(await w.tick(DUE)).toBe('settled');
    expect(w.lifeOf()).toMatchObject({ closed: true });
    expect([...w.asks, ...w.sent]).toEqual([]);
    expect(w.timerAt(w.anyCaseOf()!.case_id)).toBeNull();

    const unsure = await opened();
    unsure.followed.broken = true;
    expect(await unsure.tick(DUE)).toBe('held');
    expect(await unsure.tick(DUE + AI_AUTOMATION_INVOICE_HELD_RECHECK_MS)).toBe('held');
    const case_id = unsure.caseOf().case_id;
    expect(unsure.timerAt(case_id)).toBe(DUE + 2 * AI_AUTOMATION_INVOICE_HELD_RECHECK_MS);
    expect(unsure.logs.filter((entry) => entry.message === 'ai automation: a payment reminder waits')).toEqual([
      { message: 'ai automation: a payment reminder waits', detail: { case_id, why: 'its follow-ups in Customer jobs cannot be read' } },
    ]);
    expect(unsure.asks).toEqual([]);
    unsure.followed.broken = false;
    await unsure.tick(DUE + 2 * AI_AUTOMATION_INVOICE_HELD_RECHECK_MS);
    expect(unsure.asks).toHaveLength(1);
  });

  it('a yes once it is followed up there sends nothing and closes the case; one while that cannot be told is asked again',
    async () => {
      const w = await opened();
      await w.tick(DUE);
      w.followed.ids.add('inv_12');
      await w.answer(1, 'yes');
      expect(w.sent).toEqual([]);
      expect(w.lifeOf()).toMatchObject({ closed: true });
      expect(w.actions(w.anyCaseOf()!.case_id)).toEqual([{ tool_name: AI_AUTOMATION_PAYMENT_REMIND, decision: 'ask', outcome: 'withdrawn' }]);

      const unsure = await opened();
      await unsure.tick(DUE);
      unsure.followed.broken = true;
      await unsure.answer(1, 'yes');
      expect(unsure.sent).toEqual([]);
      const case_id = unsure.caseOf().case_id;
      expect(unsure.timerAt(case_id)).toBe(DUE + AI_AUTOMATION_INVOICE_HELD_RECHECK_MS);
      unsure.followed.broken = false;
      await unsure.tick(DUE + AI_AUTOMATION_INVOICE_HELD_RECHECK_MS);
      expect(unsure.asks).toHaveLength(2);
      await unsure.answer(2, 'yes');
      expect(unsure.sent).toHaveLength(1);
    });

  it('settled in its book as well: its case closes as paid, by its sweep or its timer', async () => {
    const swept = await opened();
    swept.invoices.get(KEY)!.status = 'settled';
    swept.followed.ids.add('inv_12');
    await swept.reminders.sweep();
    expect(swept.lifeOf()).toMatchObject({ state: 'paid', closed: true });
    const timed = await opened();
    timed.invoices.get(KEY)!.status = 'settled';
    timed.followed.ids.add('inv_12');
    await timed.tick(DUE);
    expect(timed.lifeOf()).toMatchObject({ state: 'paid', closed: true });
  });
});

describe('D-410 slice 12b — held, it decides nothing', () => {
  type World = ReturnType<typeof world>;
  const settings = (w: World, change: Settings) => { w.dish.current.ai_automation = { ...w.dish.current.ai_automation, ...change }; };
  const heldBy: Array<[string, string, (w: World) => void, (w: World) => void]> = [
    ['a pause', 'its automation is paused', (w) => { w.pause.now = 'Pause AI is on'; }, (w) => { w.pause.now = undefined; }],
    ['its own pause', 'its automation is paused', (w) => settings(w, { paused: true }), (w) => settings(w, { paused: undefined })],
    ['no model', 'its automation has no model', (w) => settings(w, { model_source_id: undefined }),
      (w) => settings(w, { model_source_id: 'slot_1' })],
    ['its dish off', 'its automation is off', (w) => { w.dish.current = { ...w.dish.current, enabled: false }; },
      (w) => { w.dish.current = { ...w.dish.current, enabled: true }; }],
    ['a mailbox that cannot send', 'its mailbox cannot send',
      (w) => { w.boxes.set('gmail-main', { send_capable: false, receives: true }); },
      (w) => { w.boxes.set('gmail-main', { send_capable: true, receives: true }); }],
    ['a mailbox that is gone', 'its mailbox cannot send', (w) => { w.boxes.delete('gmail-main'); },
      (w) => { w.boxes.set('gmail-main', { send_capable: true, receives: true }); }],
    ['a send-only account', 'it does not read the mailbox its reminders go from',
      (w) => { w.boxes.set('gmail-main', { send_capable: true, receives: false }); },
      (w) => { w.boxes.set('gmail-main', { send_capable: true, receives: true }); }],
    ['a mailbox it does not read', 'it does not read the mailbox its reminders go from', (w) => { w.reading.gmail = false; },
      (w) => { w.reading.gmail = true; }],
    ['a book that cannot be read', 'its book cannot be read', (w) => { w.book.broken = true; }, (w) => { w.book.broken = false; }],
  ];
  for (const [what, why, hold, lift] of heldBy) {
    it(`by ${what}: its timer waits, saying why once, and is looked at again; once it lifts, the reminder is decided`, async () => {
      const w = await opened();
      hold(w);
      expect(await w.tick(DUE)).toBe('held');
      const case_id = w.caseOf().case_id;
      expect(w.timerAt(case_id)).toBe(DUE + AI_AUTOMATION_INVOICE_HELD_RECHECK_MS);
      // Its timer was not stepped: no reminder is due in it yet.
      expect(w.lifeOf()).toMatchObject({ state: 'sent', slot: 0 });
      expect(w.lifeOf()).not.toHaveProperty('reminded');
      expect([...w.asks, ...w.sent]).toEqual([]);
      await w.tick(DUE + AI_AUTOMATION_INVOICE_HELD_RECHECK_MS);
      expect(w.logs.filter((entry) => entry.message === 'ai automation: a payment reminder waits'))
        .toEqual([{ message: 'ai automation: a payment reminder waits', detail: { case_id, why } }]);
      lift(w);
      expect(await w.tick(DUE + 2 * AI_AUTOMATION_INVOICE_HELD_RECHECK_MS)).toBe('settled');
      expect(w.lifeOf()).toMatchObject({ state: 'due', slot: 1, reminded: true });
      expect(w.asks).toHaveLength(1);
      expect(w.asks[0]!.message.text).toContain('Which: Reminder 1 of 3');
      expect(w.timerAt(case_id)).toBe(DUE + WEEK);
    });
  }

  it('a hold that outlasts a reminder\'s week asks one reminder once it lifts, and the next a full week after', async () => {
    const w = await opened();
    w.pause.now = 'Pause AI is on';
    expect(await w.tick(DUE)).toBe('held');
    w.pause.now = undefined;
    const lifted = DUE + WEEK + 3 * DAY;
    await w.tick(lifted);
    expect(w.asks).toHaveLength(1);
    expect(w.asks[0]!.message.text).toContain('Which: Reminder 1 of 3');
    expect(w.timerAt(w.caseOf().case_id)).toBe(lifted + WEEK);
  });

  it('pausing during withdrawal of the first reminder preserves the second for review after restart', async () => {
    const w = await opened();
    await w.tick(DUE);
    w.approval.onCancel = () => { w.pause.now = 'Pause AI'; };
    expect(await w.tick(DUE + WEEK)).toBe('held');
    expect(w.asks).toHaveLength(1);
    expect(w.sent).toEqual([]);
    w.restart();
    w.pause.now = undefined;
    const retry = w.timerAt(w.caseOf().case_id);
    expect(retry).toBe(DUE + WEEK + AI_AUTOMATION_INVOICE_HELD_RECHECK_MS);
    await w.tick(retry!);
    expect(w.asks[1]!.message.text).toContain('Which: Reminder 2 of 3');
    await w.answer(1, 'yes');
    expect(w.sent).toEqual([]);
    await w.answer(2, 'yes');
    expect(w.sent).toHaveLength(1);
  });

  it('pausing while Invoice Book opens stops an approval in progress', async () => {
    const w = await opened();
    await w.tick(DUE);
    w.book.onRead = () => { w.pause.now = 'Pause AI'; };
    await w.answer(1, 'yes');
    expect(w.sent).toEqual([]);
    expect(w.actions(w.caseOf().case_id).map(action => action.outcome)).toEqual(['withdrawn']);
    delete w.book.onRead;
    w.pause.now = undefined;
    await w.tick(DUE + AI_AUTOMATION_INVOICE_HELD_RECHECK_MS);
    await w.answer(2, 'yes');
    expect(w.sent).toHaveLength(1);
  });

  it('a yes while a pause holds it sends nothing: withdrawn, and asked about again once the pause ends', async () => {
    const w = await opened();
    await w.tick(DUE);
    w.pause.now = 'Pause AI is on';
    await w.answer(1, 'yes');
    expect(w.sent).toEqual([]);
    const case_id = w.caseOf().case_id;
    expect(w.actions(case_id)).toEqual([{ tool_name: AI_AUTOMATION_PAYMENT_REMIND, decision: 'ask', outcome: 'withdrawn' }]);
    expect(w.timerAt(case_id)).toBe(DUE + AI_AUTOMATION_INVOICE_HELD_RECHECK_MS);
    expect(await w.tick(DUE + AI_AUTOMATION_INVOICE_HELD_RECHECK_MS)).toBe('held');
    w.restart();
    w.pause.now = undefined;
    await w.tick(DUE + 2 * AI_AUTOMATION_INVOICE_HELD_RECHECK_MS);
    expect(w.asks).toHaveLength(2);
    expect(w.asks[1]!.message.text).toContain('Which: Reminder 1 of 3');
    // Its timer is the next reminder's again.
    expect(w.timerAt(case_id)).toBe(DUE + WEEK);
    await w.answer(2, 'yes');
    expect(w.sent).toHaveLength(1);
  });

  it('the owner taking it over, or writing in its thread, withdraws what waits; asked again it is not', async () => {
    const w = await opened();
    await w.tick(DUE);
    w.pause.now = 'Pause AI is on';
    await w.answer(1, 'yes');
    w.pause.now = undefined;
    // Before the pause's yes is asked again, the owner wrote: it is theirs, and not asked again.
    await w.reminders.withdraw(w.caseOf().case_id, 'you wrote in the thread', 'owner_answered');
    await w.tick(DUE + AI_AUTOMATION_INVOICE_HELD_RECHECK_MS);
    expect(w.asks).toHaveLength(1);
    const asked = await opened({ invoices: [{ ...INVOICE, invoice_key: 'invoice-book:inv_2' }] });
    await asked.tick(DUE, 'invoice-book:inv_2');
    await asked.reminders.withdraw(asked.caseOf('invoice-book:inv_2').case_id, 'you took the case over', 'taken_over');
    expect(asked.cancelled).toEqual([{ ask_id: 'ask_1', note: expect.stringContaining('you took the case over') }]);
    await asked.answer(1, 'yes');
    expect(asked.sent).toEqual([]);
  });

  it('its log says who withdrew a reminder: the owner writing in its thread, or taking the case over, else the automation',
    async () => {
      const wrote = await opened();
      await wrote.tick(DUE);
      await wrote.reminders.withdraw(wrote.caseOf().case_id, 'you wrote in the thread', 'owner_answered');
      const took = await opened();
      await took.tick(DUE);
      await took.reminders.withdraw(took.caseOf().case_id, 'you took the case over', 'taken_over');
      // Paid while asked about: the automation withdrew it, never the owner answering or taking the case over.
      const paid = await opened();
      await paid.tick(DUE);
      paid.invoices.get(KEY)!.status = 'settled';
      await paid.reminders.sweep();
      // As the case's log reads its entries: the store's own read, in the log's words.
      const log = (v: Awaited<ReturnType<typeof opened>>) =>
        v.store.actionsOfCase(v.anyCaseOf()!.case_id, 10).map((entry) => aiAutomationActionWords(entry));
      const what = 'A payment reminder to the client';
      expect(log(wrote)).toEqual([{ what, became: 'Withdrawn: you answered in the thread' }]);
      expect(log(took)).toEqual([{ what, became: 'Withdrawn: you took the case over' }]);
      expect(log(paid)).toEqual([{ what, became: 'Withdrawn by the automation' }]);
    });

  it('a timer whose work throws is looked at again later, never at once', async () => {
    const w = await opened();
    w.dish.current = new Proxy(w.dish.current, { get: (target, name) => {
      if (name === 'ai_automation') throw new Error('settings unreadable');
      return Reflect.get(target, name);
    } });
    expect(await w.tick(DUE)).toBe('held');
    expect(w.timerAt(w.caseOf().case_id)).toBe(DUE + AI_AUTOMATION_INVOICE_HELD_RECHECK_MS);
    expect(w.logs.map((entry) => entry.message)).toContain('ai automation: an invoice\'s case was not worked');
  });
});

describe('D-410 slice 12b — a send that fails', () => {
  it('is the owner\'s: handed over and told what failed; a send that may have gone says to look before sending again', async () => {
    const w = await opened();
    await w.tick(DUE);
    w.mail.fails = 'Gmail refused the message';
    await w.answer(1, 'yes');
    expect(w.lifeOf()).toMatchObject({ state: 'escalated', handed_over: true, reminders: 0 });
    expect(w.notices[0]!.message.text).toBe('Invoice INV-12 (Ana Lima, £400.00) needs you: its reminder 1 was not sent (Gmail'
      + ' refused the message). The case is yours now: the automation sends it no more reminders until you hand it back.');
    const unsure = await opened();
    await unsure.tick(DUE);
    unsure.mail.fails = 'socket hang up';
    unsure.mail.claim = 'claimed';
    await unsure.answer(1, 'yes');
    expect(unsure.notices[0]!.message.text).toContain('its reminder 1 may have gone, and Recued could not tell: look in the'
      + ' mailbox\'s sent mail before you send it again');
  });
});

describe('D-410 slice 12b — the sweep, as `recued serve` runs it', () => {
  it('soon after boot, then every five minutes, never two at once; stopped, it runs no more', async () => {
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
      const stop = startAiAutomationInvoiceSweeps({ sweep });
      await vi.advanceTimersByTimeAsync(AI_AUTOMATION_INVOICE_SWEEP_FIRST_MS - 1);
      expect(sweep).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(sweep).toHaveBeenCalledTimes(1);
      // Still sweeping when the next comes due: that one does not start.
      await vi.advanceTimersByTimeAsync(AI_AUTOMATION_INVOICE_SWEEP_EVERY_MS);
      expect(sweep).toHaveBeenCalledTimes(1);
      release!();
      await vi.advanceTimersByTimeAsync(AI_AUTOMATION_INVOICE_SWEEP_EVERY_MS);
      expect(sweep).toHaveBeenCalledTimes(2);
      release!();
      stop();
      await vi.advanceTimersByTimeAsync(3 * AI_AUTOMATION_INVOICE_SWEEP_EVERY_MS);
      expect(sweep).toHaveBeenCalledTimes(2);
      expect(most).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('D-410 slice 12b — Invoice Book\'s invoice, as a case reads it', () => {
  const record = { id: 'inv_12', ref: 'INV-12', client_name: 'Ana Lima', client_contact: 'ana@example.test', currency: 'GBP',
    status: 'open', outstanding: '400.0000', due_on: '2026-12-15', total: '400.0000' };

  it('reads its number, client, currency, what is owed, its due date and its state', () => {
    expect(invoiceBookFactsOf(record)).toEqual(INVOICE);
    expect(invoiceBookFactsOf({ ...record, client_contact: undefined, due_on: null })).toEqual({
      invoice_key: KEY, ref: 'INV-12', client_name: 'Ana Lima', currency: 'GBP', outstanding: '400.0000', status: 'open' });
    for (const status of ['settled', 'credited', 'carried_forward']) {
      expect(invoiceBookFactsOf({ ...record, status })?.status).toBe(status);
    }
    expect(invoiceBookFactsOf({ ...record, status: 'void' })?.status).toBe('other');
    expect(invoiceBookFactsOf({ ...record, due_on: '15/12/2026' })).not.toHaveProperty('due_on');
  });

  it('is no invoice it can read without an id, a number, a currency or an amount', () => {
    for (const broken of [{ id: '' }, { ref: undefined }, { currency: ' ' }, { outstanding: 'lots' }, { outstanding: 400 }]) {
      expect(invoiceBookFactsOf({ ...record, ...broken })).toBeNull();
    }
  });
});

describe('D-410 slice 12b, its fourth part — the mailboxes its setting offers', () => {
  it('each it reads, held by the check each reminder makes; then the one it names, when it reads it no longer', () => {
    const w = world();
    w.boxes.set('smtp-out', { send_capable: true, receives: false });
    w.boxes.set('archive', { send_capable: false, receives: true });
    w.boxes.set('shop', { send_capable: true, receives: true });
    w.reading.others = new Set(['smtp-out', 'archive']);
    // A send-only account receives nothing, so a reply to it would go unread; the shop's it does not read is not offered.
    expect(w.reminders.mailboxes('dsh_mail')).toEqual({ mailboxes: [
      { slug: 'gmail-main', address: 'me@business.test' },
      { slug: 'smtp-out', address: 'smtp-out@business.test', held: 'not_read' },
      { slug: 'archive', address: 'archive@business.test', held: 'cannot_send' },
    ] });
    // The one its setting names, read no longer: offered last, held as its reminders are. Gone: by its slug.
    w.reading.gmail = false;
    expect(w.reminders.mailboxes('dsh_mail')!.mailboxes.at(-1)).toEqual({ slug: 'gmail-main', address: 'me@business.test', held: 'not_read' });
    w.boxes.delete('gmail-main');
    expect(w.reminders.mailboxes('dsh_mail')!.mailboxes.at(-1)).toEqual({ slug: 'gmail-main', address: 'gmail-main', held: 'cannot_send' });
    // Not named, it is not offered.
    w.dish.current.ai_automation = { ...w.dish.current.ai_automation, reminds_invoices: undefined };
    expect(w.reminders.mailboxes('dsh_mail')!.mailboxes.map((box) => box.slug)).toEqual(['smtp-out', 'archive']);
    expect(w.reminders.mailboxes('dsh_gone')).toBeNull();
  });

  it('names the automation that reminds when it is another: the first switched on with a model', () => {
    const w = world();
    const first = { dish_id: 'dsh_first', recipe_id: 'answer-mail', enabled: true, ai_automation: {
      switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1', reminds_invoices: { from: 'gmail-main' },
    } as Settings };
    w.dish.before.push(first);
    expect(w.reminders.mailboxes('dsh_mail')).toMatchObject({ reminded_by: 'dsh_first' });
    expect(w.reminders.mailboxes('dsh_first')).not.toHaveProperty('reminded_by');
    // Without a model, or switched off, it reminds nobody: this one does.
    first.ai_automation = { ...first.ai_automation, model_source_id: undefined };
    expect(w.reminders.mailboxes('dsh_mail')).not.toHaveProperty('reminded_by');
    first.ai_automation = { ...first.ai_automation, model_source_id: 'slot_1' };
    first.enabled = false;
    expect(w.reminders.mailboxes('dsh_mail')).not.toHaveProperty('reminded_by');
  });
});
