/** D-410 slice 10 — what the digest counts of one automation, from its log, its cases' ends and its messages (§8, §7):
 *  what went on its own, by column from 2, outside rehearsal, as it ran or as Notify first's call went; the calls its
 *  grid refused; the cases resolved (and how many without the customer's confirmation), escalated, and become leads;
 *  and the emails with nothing to answer. After `from`, up to and with `to`. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { ERRAND_TIMING, aiAutomationErrandKey, type ActionRank, type AiAutomationCaseEvent, type GridDecision } from '@recued/contracts';
import { createAiAutomationStore } from '../ai-automation-store.js';
import { ensureChatSchema } from '../../storage/chat-store.js';
import { createPreapprovalCodec } from '../../storage/preapproval-codec.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOW = Date.parse('2026-12-11T08:00:00Z');
const dbs: Database.Database[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

const decided = (
  action_rank: ActionRank, action: 'run' | 'ask' | 'refuse', more: Partial<GridDecision> = {},
): GridDecision => ({
  automation_id: 'dsh_desk', incident_rank: 'routine', action_rank, term: null, preset: 'hands_off',
  cell: action === 'refuse' ? 'not_allowed' : 'auto', action, pieces: [], ...more,
});

const NONE = { on_its_own: {}, resolved: 0, resolved_unconfirmed: 0, escalated: 0, leads: 0,
  no_answer: 0, follow_up_unsent: 0, errands_paid: 0, errands_kept: 0, errands_cancelled: 0,
  repairs_reported: 0, repairs_contractor_asked: 0, repairs_done: 0, rent_reminded: 0, refused: 0, nothing_to_answer: 0 };

const setup = () => {
  const db = new Database(':memory:');
  dbs.push(db);
  ensureChatSchema(db);
  let clock = NOW;
  const store = createAiAutomationStore(db, createPreapprovalCodec(() => new Uint8Array(32).fill(7)), () => clock);
  const at = (when: number) => { clock = when; };
  const caseOf = async (dish_id: string, sender: string, thread: string) =>
    (await store.claim({ thread_key: `${dish_id}:${thread}`, dish_id, sender, slug: 'work', thread_id: thread })).case;
  let n = 0;
  /** One entry of the automation's log, decided at `when`. */
  const act = (held: { readonly case_id: string; readonly dish_id: string }, when: number, grid: GridDecision) => {
    n += 1;
    at(when);
    const logged = store.logAction({
      case_id: held.case_id, dish_id: held.dish_id, session_id: 's-1', turn_id: `t-${String(n)}`, tool_name: 'case.reply',
      grid: { ...grid, automation_id: held.dish_id }, args_hash: `h-${String(n)}`,
    });
    expect(logged).not.toBeNull();
    at(NOW);
    return logged!;
  };
  /** One event in a case, stepped at its own time. */
  const step = (case_id: string, event: AiAutomationCaseEvent, settings = {}) => {
    at(event.at);
    const stepped = store.step(case_id, event, settings);
    at(NOW);
    expect(stepped).not.toBeNull();
    return stepped!;
  };
  return { db, store, at, caseOf, act, step };
};

describe('what the digest counts (§8)', () => {
  it('what went on its own in the span, by column from 2: as it ran, or as Notify first\'s call went at its time', async () => {
    const { store, at, caseOf, act } = setup();
    const ana = await caseOf('dsh_desk', 'ana@shop.example', 'th-1');
    act(ana, NOW - HOUR, decided(4, 'run'));
    act(ana, NOW - 3 * HOUR, decided(4, 'run'));
    act(ana, NOW - 2 * HOUR, decided(3, 'run'));
    act(ana, NOW - 5 * HOUR, decided(2, 'run'));
    act(ana, NOW - 6 * HOUR, decided(5, 'run'));
    // Decided before the span, went inside it: counted when it went.
    const held = act(ana, NOW - 30 * HOUR, decided(4, 'ask'));
    at(NOW - 2 * HOUR);
    expect(store.settleAction(held.action_id, 'went')).toBe(true);
    at(NOW);
    // None of these: a draft, rehearsal's, an ask the owner approved, one still waiting, one before the span, and
    // another automation's.
    act(ana, NOW - HOUR, decided(1, 'run'));
    act(ana, NOW - HOUR, decided(4, 'run', { rehearsal: true }));
    // 2026-12-25 — nor one that failed, or became a draft: neither was done.
    for (const outcome of ['failed', 'withdrawn'] as const) {
      const { case_id, turn_id, tool_name, args_hash } = act(ana, NOW - HOUR, decided(4, 'run'));
      expect(store.ranOtherwise({ case_id, turn_id, tool_name, args_hash }, outcome)).toMatchObject({ outcome });
    }
    const approved = act(ana, NOW - HOUR, decided(4, 'ask'));
    expect(store.settleAction(approved.action_id, 'approved')).toBe(true);
    act(ana, NOW - HOUR, decided(4, 'ask'));
    act(ana, NOW - 25 * HOUR, decided(4, 'run'));
    const other = await caseOf('dsh_other', 'ana@shop.example', 'th-9');
    act(other, NOW - HOUR, decided(4, 'run'));
    expect(store.digestCounts('dsh_desk', NOW - DAY, NOW).on_its_own).toEqual({ 2: 1, 3: 1, 4: 3, 5: 1 });
  });

  it('a call that went before the span, decided inside it, is not counted: what counts is when it went', async () => {
    const { store, at, caseOf, act } = setup();
    const ana = await caseOf('dsh_desk', 'ana@shop.example', 'th-1');
    const held = act(ana, NOW - 3 * DAY, decided(4, 'ask'));
    at(NOW - 2 * DAY);
    expect(store.settleAction(held.action_id, 'went')).toBe(true);
    at(NOW);
    expect(store.digestCounts('dsh_desk', NOW - DAY, NOW)).toEqual(NONE);
    expect(store.digestCounts('dsh_desk', NOW - 7 * DAY, NOW).on_its_own).toEqual({ 4: 1 });
  });

  it('after `from`, up to and with `to`', async () => {
    const { store, caseOf, act } = setup();
    const ana = await caseOf('dsh_desk', 'ana@shop.example', 'th-1');
    act(ana, NOW - DAY, decided(4, 'run'));
    act(ana, NOW, decided(3, 'run'));
    act(ana, NOW - DAY, decided(4, 'refuse'));
    act(ana, NOW, decided(3, 'refuse'));
    const counts = store.digestCounts('dsh_desk', NOW - DAY, NOW);
    expect(counts.on_its_own).toEqual({ 3: 1 });
    expect(counts.refused).toBe(1);
  });

  it('the calls its grid refused; a pause, or the owner holding the case, is no refusal', async () => {
    const { store, caseOf, act } = setup();
    const ana = await caseOf('dsh_desk', 'ana@shop.example', 'th-1');
    act(ana, NOW - HOUR, decided(5, 'refuse'));
    act(ana, NOW - 2 * HOUR, decided(4, 'refuse'));
    act(ana, NOW - 2 * HOUR, decided(4, 'refuse', { rehearsal: true }));
    act(ana, NOW - HOUR, decided(4, 'refuse', { paused: true }));
    act(ana, NOW - HOUR, decided(4, 'refuse', { held: true }));
    act(ana, NOW - 2 * DAY, decided(4, 'refuse'));
    expect(store.digestCounts('dsh_desk', NOW - DAY, NOW)).toEqual({ ...NONE, refused: 3 });
  });

  it('its cases\' ends: resolved, with how many without a confirmation; escalated; and leads', async () => {
    const { store, caseOf, step } = setup();
    // Confirmed by the customer after a fix went out.
    const ana = await caseOf('dsh_desk', 'ana@shop.example', 'th-1');
    step(ana.case_id, { kind: 'reply_sent', at: NOW - 5 * HOUR, by: 'automation', offers_fix: true });
    expect(step(ana.case_id, { kind: 'message', at: NOW - 4 * HOUR, read: { confirmed_fixed: true } }).life.state)
      .toBe('resolved');
    // Quiet for 7 days after a fix went out: resolved, without the customer's confirmation.
    const ben = await caseOf('dsh_desk', 'ben@shop.example', 'th-2');
    step(ben.case_id, { kind: 'reply_sent', at: NOW - 8 * DAY, by: 'automation', offers_fix: true });
    expect(step(ben.case_id, { kind: 'timer', at: NOW - 3 * HOUR }).life).toMatchObject({ state: 'resolved', resolved_unconfirmed: true });
    // Angry: handed to the owner.
    const cy = await caseOf('dsh_desk', 'cy@shop.example', 'th-3');
    expect(step(cy.case_id, { kind: 'message', at: NOW - 2 * HOUR, read: { angry: true } }).life.state).toBe('escalated');
    // A sales case that became a lead.
    const di = await caseOf('dsh_desk', 'di@shop.example', 'th-4');
    expect(store.switchPlaybook(di.case_id, 'sales')).not.toBeNull();
    expect(step(di.case_id, { kind: 'message', at: NOW - HOUR, authenticated: true, read: { need: 'chairs', scope: '20' } }).lead)
      .toBe(true);
    // Another automation's, and before the span.
    const other = await caseOf('dsh_other', 'eve@shop.example', 'th-5');
    step(other.case_id, { kind: 'message', at: NOW - HOUR, read: { angry: true } });
    const old = await caseOf('dsh_desk', 'fay@shop.example', 'th-6');
    step(old.case_id, { kind: 'message', at: NOW - 2 * DAY, read: { angry: true } });
    expect(store.digestCounts('dsh_desk', NOW - DAY, NOW))
      .toEqual({ ...NONE, resolved: 2, resolved_unconfirmed: 1, escalated: 1, leads: 1 });
  });

  it('a case that closed without a confirmation and then had one is counted as confirmed, and not again', async () => {
    const { store, caseOf, step } = setup();
    const ben = await caseOf('dsh_desk', 'ben@shop.example', 'th-2');
    step(ben.case_id, { kind: 'reply_sent', at: NOW - 8 * DAY, by: 'automation', offers_fix: true });
    step(ben.case_id, { kind: 'timer', at: NOW - 5 * HOUR });
    expect(store.digestCounts('dsh_desk', NOW - DAY, NOW)).toMatchObject({ resolved: 1, resolved_unconfirmed: 1 });
    expect(step(ben.case_id, { kind: 'message', at: NOW - HOUR, read: { confirmed_fixed: true } }).life)
      .toMatchObject({ state: 'resolved', closed: true });
    expect(store.digestCounts('dsh_desk', NOW - DAY, NOW)).toMatchObject({ resolved: 1, resolved_unconfirmed: 0 });
    // Kept where it was, when it closed: the confirmation is no second resolution.
    expect(store.digestCounts('dsh_desk', NOW - DAY, NOW - 2 * HOUR)).toMatchObject({ resolved: 1, resolved_unconfirmed: 0 });
    expect(store.digestCounts('dsh_desk', NOW - 2 * HOUR, NOW)).toMatchObject({ resolved: 0 });
  });

  it('a case that ends the same way again counts again in the later span, and never twice in one', async () => {
    const { store, caseOf, step } = setup();
    const ana = await caseOf('dsh_desk', 'ana@shop.example', 'th-1');
    step(ana.case_id, { kind: 'reply_sent', at: NOW - 3 * DAY, by: 'automation', offers_fix: true });
    step(ana.case_id, { kind: 'message', at: NOW - 2 * DAY, read: { confirmed_fixed: true } });
    expect(store.digestCounts('dsh_desk', NOW - 3 * DAY, NOW - DAY).resolved).toBe(1);
    // It reopens, and is resolved again.
    expect(step(ana.case_id, { kind: 'message', at: NOW - 5 * HOUR, read: {} }).life).toMatchObject({ state: 'open', closed: false });
    step(ana.case_id, { kind: 'message', at: NOW - 4 * HOUR, read: { confirmed_fixed: true } });
    expect(store.digestCounts('dsh_desk', NOW - DAY, NOW).resolved).toBe(1);
    expect(store.digestCounts('dsh_desk', NOW - 7 * DAY, NOW).resolved).toBe(1);
    // Escalated, handed back, and escalated again.
    const cy = await caseOf('dsh_desk', 'cy@shop.example', 'th-3');
    step(cy.case_id, { kind: 'message', at: NOW - 3 * HOUR, read: { angry: true } });
    expect(step(cy.case_id, { kind: 'hand_back', at: NOW - 2 * HOUR }).life.state).toBe('open');
    step(cy.case_id, { kind: 'message', at: NOW - HOUR, read: { angry: true } });
    expect(store.digestCounts('dsh_desk', NOW - DAY, NOW).escalated).toBe(1);
  });

  it('a resolved case the owner took over, written to again and resolved again, counts again: its state alone stays resolved', async () => {
    const { store, caseOf, step } = setup();
    const ana = await caseOf('dsh_desk', 'ana@shop.example', 'th-1');
    step(ana.case_id, { kind: 'reply_sent', at: NOW - 3 * DAY, by: 'automation', offers_fix: true });
    step(ana.case_id, { kind: 'message', at: NOW - 2 * DAY, read: { confirmed_fixed: true } });
    step(ana.case_id, { kind: 'take_over', at: NOW - 2 * DAY + HOUR });
    expect(step(ana.case_id, { kind: 'message', at: NOW - 5 * HOUR, read: {} }).life)
      .toMatchObject({ state: 'resolved', closed: false, handed_over: true });
    step(ana.case_id, { kind: 'message', at: NOW - 4 * HOUR, read: { confirmed_fixed: true } });
    expect(store.digestCounts('dsh_desk', NOW - DAY, NOW).resolved).toBe(1);
  });

  it('a step that ends nothing new keeps no end: a message in an escalated case, a reply, a timer not yet due', async () => {
    const { db, caseOf, step } = setup();
    const ana = await caseOf('dsh_desk', 'ana@shop.example', 'th-1');
    step(ana.case_id, { kind: 'reply_sent', at: NOW - 5 * HOUR, by: 'automation', offers_fix: false });
    step(ana.case_id, { kind: 'timer', at: NOW - 4 * HOUR });
    step(ana.case_id, { kind: 'message', at: NOW - 3 * HOUR, read: { angry: true } });
    step(ana.case_id, { kind: 'message', at: NOW - 2 * HOUR, read: { angry: true } });
    expect(db.prepare('SELECT end_kind, ended_at FROM ai_automation_case_ends').all())
      .toEqual([{ end_kind: 'escalated', ended_at: NOW - 3 * HOUR }]);
  });

  it('D-410 slice 12e, its eighth part — a case handed over in a playbook with no escalated state: an invoice, an errand, a store\'s order', async () => {
    const { store, step } = setup();
    // An invoice its customer disputes, one whose reply Recued could not read, and one the owner took over.
    const invoice = async (n: number) => (await store.openGettingPaidCase({ dish_id: 'dsh_desk',
      invoice_key: `invoice-book:inv_${String(n)}`, sender: `client${String(n)}@shop.example`, slug: 'work', due_on: '2026-12-20' }))!
      .case.case_id;
    const disputed = await invoice(1);
    expect(step(disputed, { kind: 'message', at: NOW - 3 * HOUR, read: { disputes: true } }).life)
      .toMatchObject({ state: 'disputed', handed_over: true });
    const unread = await invoice(2);
    expect(step(unread, { kind: 'message', at: NOW - 3 * HOUR, read: {}, unread: true }).life).toMatchObject({ handed_over: true });
    const taken = await invoice(3);
    expect(step(taken, { kind: 'take_over', at: NOW - 3 * HOUR }).life).toMatchObject({ handed_over: true });
    // A bill not paid after its last ask.
    const bill = (await store.openErrandCase({ dish_id: 'dsh_desk', kind: 'bill', commitment_key: aiAutomationErrandKey('wen_bill'), due_on: '2026-12-20' }))!
      .case.case_id;
    for (let ask = 1; ask <= ERRAND_TIMING.asks; ask += 1) {
      const next_at = (store.caseById(bill)!.life as { next_at: number }).next_at;
      expect(step(bill, { kind: 'timer', at: next_at }).life).toMatchObject({ state: 'asked', asks: ask });
      step(bill, { kind: 'errand_answer', at: next_at + HOUR, answer: 'not_yet' });
    }
    expect(store.caseById(bill)!.life).toMatchObject({ state: 'unpaid', handed_over: true });
    const handed_at = store.caseById(bill)!.updated_at;
    // A store's order the owner said no to.
    const order = (await store.openStoreOrderCase({ dish_id: 'dsh_desk', connection: 'shopify', read: {
      order_id: 'gid://shopify/Order/1', name: '#1001', paid: true, fulfilled: false, delivered: false, cancelled: false,
      refunded: false, total: { currency: 'GBP', amount: '45.00' } } }))!.case.case_id;
    expect(step(order, { kind: 'no', at: NOW - HOUR, cause: 'stopped' }).life).toMatchObject({ handed_over: true });
    expect(store.digestCounts('dsh_desk', NOW - DAY, NOW).escalated).toBe(3);
    expect(store.digestCounts('dsh_desk', handed_at - 1, handed_at)).toMatchObject({ escalated: 1, errands_paid: 0 });
  });

  it('D-410 slice 12e, its eighth part — a case the owner holds already is handed nothing when it escalates: not counted', async () => {
    const { store, caseOf, step } = setup();
    const ana = await caseOf('dsh_desk', 'ana@shop.example', 'th-1');
    step(ana.case_id, { kind: 'take_over', at: NOW - 3 * HOUR });
    const escalated = step(ana.case_id, { kind: 'no', at: NOW - 2 * HOUR, cause: 'vendor_error' });
    expect(escalated.life).toMatchObject({ state: 'escalated', handed_over: true });
    expect(escalated.effects).not.toContain('hand_over');
    expect(store.digestCounts('dsh_desk', NOW - DAY, NOW).escalated).toBe(0);
    // Handed back, it escalates again: handed to the owner, counted.
    step(ana.case_id, { kind: 'hand_back', at: NOW - HOUR });
    expect(step(ana.case_id, { kind: 'message', at: NOW - HOUR + MINUTE, read: { angry: true } }).effects).toContain('hand_over');
    expect(store.digestCounts('dsh_desk', NOW - DAY, NOW).escalated).toBe(1);
  });

  it('the emails it left with nothing to answer, in the span; a message dropped for another reason is not one', async () => {
    const { store, at, caseOf } = setup();
    const ana = await caseOf('dsh_desk', 'ana@shop.example', 'th-1');
    const drop = (record_id: string, when: number, reason: string) => {
      at(when - MINUTE);
      expect(store.enqueue({ dish_id: 'dsh_desk', slug: 'work', record_id, case_id: ana.case_id })).toBe(true);
      at(when);
      store.settle({ dish_id: 'dsh_desk', slug: 'work', record_id }, 'dropped', { reason });
      at(NOW);
    };
    drop('m-1', NOW - HOUR, 'nothing_to_answer');
    drop('m-2', NOW - 2 * HOUR, 'nothing_to_answer');
    drop('m-3', NOW - HOUR, 'case_closed');
    drop('m-4', NOW - 2 * DAY, 'nothing_to_answer');
    expect(store.digestCounts('dsh_desk', NOW - DAY, NOW)).toEqual({ ...NONE, nothing_to_answer: 2 });
  });

  it('an automation deleted takes its cases\' ends with it (D-403)', async () => {
    const { db, store, caseOf, step } = setup();
    const ana = await caseOf('dsh_desk', 'ana@shop.example', 'th-1');
    step(ana.case_id, { kind: 'message', at: NOW - HOUR, read: { angry: true } });
    const other = await caseOf('dsh_other', 'ben@shop.example', 'th-2');
    step(other.case_id, { kind: 'message', at: NOW - HOUR, read: { angry: true } });
    // By its own delete, not only by the cascade from its cases, which holds only while the connection's foreign keys
    // are on.
    db.pragma('foreign_keys = OFF');
    store.forgetDish('dsh_desk');
    expect(db.prepare('SELECT dish_id FROM ai_automation_case_ends').all()).toEqual([{ dish_id: 'dsh_other' }]);
  });
});

describe('D-410 slice 10, the digest\'s third step, its third part — the log as the digest counted it (§17.1)', () => {
  type Logged = ReturnType<ReturnType<typeof setup>['act']>;
  const idsOf = (rows: ReadonlyArray<{ readonly action: { readonly action_id: string } }>): string[] =>
    rows.map((row) => row.action.action_id);
  const ids = (...logged: Logged[]): string[] => logged.map((entry) => entry.action_id);

  it('what went on its own: the entries it counts and no other, newest first by when each was decided, a page at a time',
    async () => {
      const { store, at, caseOf, act } = setup();
      const ana = await caseOf('dsh_desk', 'ana@shop.example', 'th-1');
      const edge = act(ana, NOW, decided(3, 'run'));
      const four = act(ana, NOW - HOUR, decided(4, 'run'));
      const two = act(ana, NOW - 5 * HOUR, decided(2, 'run'));
      // Decided before the span, went inside it: shown where it was decided.
      const held = act(ana, NOW - 30 * HOUR, decided(4, 'ask'));
      at(NOW - 2 * HOUR);
      expect(store.settleAction(held.action_id, 'went')).toBe(true);
      at(NOW);
      // None of these: at `from`, a draft, rehearsal's, an ask the owner approved, one still waiting, one before the span,
      // a refusal, one that went before the span, and another automation's.
      act(ana, NOW - DAY, decided(4, 'run'));
      act(ana, NOW - HOUR, decided(1, 'run'));
      act(ana, NOW - HOUR, decided(4, 'run', { rehearsal: true }));
      const approved = act(ana, NOW - HOUR, decided(4, 'ask'));
      expect(store.settleAction(approved.action_id, 'approved')).toBe(true);
      act(ana, NOW - HOUR, decided(4, 'ask'));
      act(ana, NOW - 25 * HOUR, decided(4, 'run'));
      act(ana, NOW - HOUR, decided(4, 'refuse'));
      const early = act(ana, NOW - 3 * DAY, decided(4, 'ask'));
      at(NOW - 2 * DAY);
      expect(store.settleAction(early.action_id, 'went')).toBe(true);
      at(NOW);
      const other = await caseOf('dsh_other', 'ana@shop.example', 'th-9');
      act(other, NOW - HOUR, decided(4, 'run'));
      const counted = { kind: 'on_its_own', from: NOW - DAY, to: NOW } as const;
      expect(idsOf(store.logOf('dsh_desk', 50, undefined, counted))).toEqual(ids(edge, four, two, held));
      expect(store.digestCounts('dsh_desk', NOW - DAY, NOW).on_its_own).toEqual({ 2: 1, 3: 1, 4: 2 });
      // A page at a time, from where the last ended.
      const first = store.logOf('dsh_desk', 2, undefined, counted);
      expect(idsOf(first)).toEqual(ids(edge, four));
      const last = first.at(-1)!.action;
      expect(idsOf(store.logOf('dsh_desk', 2, { decided_at: last.decided_at, action_id: last.action_id }, counted)))
        .toEqual(ids(two, held));
      // Unfiltered, the log is all twelve of its own.
      expect(store.logOf('dsh_desk', 50)).toHaveLength(12);
    });

  it('what its grid refused: the entries it counts, rehearsal\'s with them, and no pause, no case the owner held', async () => {
    const { store, caseOf, act } = setup();
    const ana = await caseOf('dsh_desk', 'ana@shop.example', 'th-1');
    const five = act(ana, NOW - HOUR, decided(5, 'refuse'));
    const four = act(ana, NOW - 2 * HOUR, decided(4, 'refuse'));
    const rehearsed = act(ana, NOW - 3 * HOUR, decided(4, 'refuse', { rehearsal: true }));
    act(ana, NOW - HOUR, decided(4, 'refuse', { paused: true }));
    act(ana, NOW - HOUR, decided(4, 'refuse', { held: true }));
    const older = act(ana, NOW - 2 * DAY, decided(4, 'refuse'));
    act(ana, NOW - HOUR, decided(4, 'run'));
    act(ana, NOW - HOUR, decided(4, 'ask'));
    expect(idsOf(store.logOf('dsh_desk', 50, undefined, { kind: 'refused', from: NOW - DAY, to: NOW })))
      .toEqual(ids(five, four, rehearsed));
    expect(store.digestCounts('dsh_desk', NOW - DAY, NOW).refused).toBe(3);
    expect(idsOf(store.logOf('dsh_desk', 50, undefined, { kind: 'refused', from: NOW - 7 * DAY, to: NOW })))
      .toEqual(ids(five, four, rehearsed, older));
  });

  it('⛔ each shows as many entries as the digest counted, over every span and end, as both read one condition', async () => {
    const { store, at, caseOf, act } = setup();
    const ana = await caseOf('dsh_desk', 'ana@shop.example', 'th-1');
    const ranks: ActionRank[] = [1, 2, 3, 4, 5];
    const actions = ['run', 'ask', 'refuse'] as const;
    let i = 0;
    for (const hours of [0, 1, 23, 24, 25, 47, 71, 24 * 6, 24 * 7, 24 * 7 + 1, 24 * 9]) {
      for (const rank of ranks) {
        for (const action of actions) {
          i += 1;
          const more: Partial<GridDecision> = i % 7 === 0 ? { rehearsal: true } : i % 11 === 0 ? { paused: true }
            : i % 13 === 0 ? { held: true } : {};
          const logged = act(ana, NOW - hours * HOUR, decided(rank, action, more));
          // Some asks went later, some were approved; the rest still wait.
          if (action === 'ask' && i % 2 === 0) {
            at(NOW - Math.max(0, hours - 3 * (i % 5)) * HOUR);
            expect(store.settleAction(logged.action_id, i % 4 === 0 ? 'went' : 'approved')).toBe(true);
            at(NOW);
          }
        }
      }
    }
    for (const to of [NOW, NOW - HOUR, NOW - DAY, NOW - 3 * DAY]) {
      for (const span of [DAY, 7 * DAY]) {
        const counts = store.digestCounts('dsh_desk', to - span, to);
        const onItsOwn = Object.values(counts.on_its_own).reduce((sum, n) => sum + n, 0);
        expect(store.logOf('dsh_desk', 1_000, undefined, { kind: 'on_its_own', from: to - span, to })).toHaveLength(onItsOwn);
        expect(store.logOf('dsh_desk', 1_000, undefined, { kind: 'refused', from: to - span, to })).toHaveLength(counts.refused);
      }
    }
    // Not vacuous: each span counted some of each.
    const week = store.digestCounts('dsh_desk', NOW - 7 * DAY, NOW);
    expect(Object.values(week.on_its_own).reduce((sum, n) => sum + n, 0)).toBeGreaterThan(5);
    expect(week.refused).toBeGreaterThan(5);
  });
});
