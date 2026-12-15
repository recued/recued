/** D-410 part 5a, step 1 — a case's playbook in the store (`ai-automation-store.ts`, §7.3, §7.4): a case moves to
 *  sales, steps by sales' rules with the owner's required readings, and its timer is sales' own, each kept in the row
 *  and read back by a store opened again over the same database. Real SQLite and the real codec; nothing is stubbed.
 *  Each move is paired with one that must not happen. */
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { SALES_TIMING, SUPPORT_TIMING, newSupportCaseLife } from '@recued/contracts';
import { createAiAutomationStore, type AiAutomationCaseChange } from '../ai-automation/ai-automation-store.js';
import { ensureChatSchema } from '../storage/chat-store.js';
import { createPreapprovalCodec } from '../storage/preapproval-codec.js';

const DAY = 24 * 60 * 60_000;
const T0 = 1_800_000_000_000;
const LEAD = { need: 'oak desks', scope: '20 units' };

const rig = () => {
  const db = new Database(':memory:');
  // A case lives under its Chat's key (D-403), so the chat tables are in the same database, as on a server.
  ensureChatSchema(db);
  let at = T0;
  const changes: AiAutomationCaseChange[] = [];
  const open = () => createAiAutomationStore(db, createPreapprovalCodec(() => new Uint8Array(32).fill(7)), () => at,
    { onCaseChanged: (change) => changes.push(change) });
  const store = open();
  const claim = (thread: string) => store.claimSync({
    thread_key: `thread:${thread}`, dish_id: 'dsh_desk', sender: 'buyer@example.com', slug: 'mail', thread_id: thread,
  }).case.case_id;
  return { db, store, open, claim, changes, clock: (ms: number) => { at = ms; } };
};

describe('a case\'s playbook in the store (D-410 part 5a)', () => {
  it('a case opens in support, and moves to sales on sales\' clock: support\'s timer goes, sales\' quiet starts', () => {
    const t = rig();
    const id = t.claim('t1');
    expect(t.store.caseById(id)?.life).toEqual(newSupportCaseLife());
    // Waiting on the customer: support's reminder is due in 2 days.
    t.store.step(id, { kind: 'reply_sent', at: T0, by: 'automation', offers_fix: false });
    expect(t.store.caseById(id)?.timer_at).toBe(T0 + SUPPORT_TIMING.remind_after_ms);
    t.clock(T0 + DAY);
    t.changes.length = 0;
    expect(t.store.switchPlaybook(id, 'sales')).toEqual({
      playbook: 'sales', state: 'inquiring', closed: false, handed_over: false, reopened: 0, quiet_since: T0 + DAY,
    });
    expect(t.store.caseById(id)).toMatchObject({ state: 'open', life: { playbook: 'sales', state: 'inquiring' } });
    expect(t.store.caseById(id)?.timer_at).toBe(T0 + DAY + SALES_TIMING.quiet_close_after_ms);
    // The owner's view is told once.
    expect(t.changes.map((change) => change.case_id)).toEqual([id]);
  });

  it('moves nothing, and tells nobody, for a case already in that playbook, one the owner holds, or one that is gone', () => {
    const t = rig();
    const id = t.claim('t1');
    const held = t.claim('t2');
    t.store.step(held, { kind: 'take_over', at: T0 });
    t.changes.length = 0;
    expect(t.store.switchPlaybook(id, 'support')).toBeNull();
    expect(t.store.switchPlaybook(held, 'sales')).toBeNull();
    expect(t.store.switchPlaybook('case_gone', 'sales')).toBeNull();
    expect(t.store.caseById(held)?.life).toMatchObject({ playbook: 'support', handed_over: true });
    expect(t.changes).toEqual([]);
  });

  it('steps a sales case by the owner\'s required readings, keeps its timer, and reads back from a store opened again', () => {
    const t = rig();
    const id = t.claim('t1');
    t.store.switchPlaybook(id, 'sales');
    // The owner requires the timeframe: the need and the scope are not a lead.
    const asking = t.store.step(id, { kind: 'message', at: T0, read: LEAD, authenticated: true }, { sales_required: ['need', 'timeframe'] });
    expect(asking).toMatchObject({ life: { state: 'inquiring', read_checked: ['need', 'scope'] }, effects: ['keep_going'] });
    // By sales' default, the same case is one.
    const lead = t.store.step(id, { kind: 'message', at: T0 + DAY, read: {}, authenticated: true });
    expect(lead).toMatchObject({ life: { state: 'qualified', qualified_at: T0 + DAY }, effects: ['surface', 'keep_going'] });
    expect(t.store.caseById(id)?.timer_at).toBe(T0 + DAY + SALES_TIMING.quiet_close_after_ms);
    expect(t.store.nextTimerAt()).toBe(T0 + DAY + SALES_TIMING.quiet_close_after_ms);

    const again = t.open();
    expect(again.caseById(id)?.life).toEqual(lead?.life);
    // Not due a day early; due on the day, and the timer closes the case.
    t.clock(T0 + 30 * DAY);
    expect(again.dueTimers(10)).toEqual([]);
    t.clock(T0 + 31 * DAY);
    expect(again.dueTimers(10).map((due) => due.case_id)).toEqual([id]);
    expect(again.step(id, { kind: 'timer', at: T0 + 31 * DAY })).toMatchObject({ life: { closed: true }, effects: ['close'] });
    expect(again.caseById(id)).toMatchObject({ state: 'closed', life: { playbook: 'sales', state: 'qualified', closed: true } });
    expect(again.caseById(id)?.timer_at).toBeUndefined();
    expect(again.openCasesOf('dsh_desk', again.caseById(id)!.sender_key)).toEqual([]);
  });

  it('a closed case moved to sales stays closed: not one of its sender\'s open cases, and reopened by the next message', () => {
    const t = rig();
    const id = t.claim('t1');
    t.store.step(id, { kind: 'reply_sent', at: T0, by: 'automation', offers_fix: false });
    t.store.step(id, { kind: 'timer', at: T0 + 7 * DAY });
    expect(t.store.caseById(id)).toMatchObject({ state: 'closed', life: { closed: true } });
    t.store.switchPlaybook(id, 'sales');
    const sender = t.store.caseById(id)!.sender_key;
    expect(t.store.caseById(id)).toMatchObject({ state: 'closed', life: { playbook: 'sales', closed: true } });
    expect(t.store.openCasesOf('dsh_desk', sender)).toEqual([]);
    t.store.step(id, { kind: 'message', at: T0 + 8 * DAY, read: {}, authenticated: true });
    expect(t.store.openCasesOf('dsh_desk', sender).map((open) => open.case_id)).toEqual([id]);
  });

  it('step 2: a case closed unworked leaves the open cases, its timer goes, and the next message opens it again', () => {
    const t = rig();
    const id = t.claim('t1');
    // A timer the close must take with it: support's reminder, due in 2 days.
    t.store.step(id, { kind: 'reply_sent', at: T0, by: 'automation', offers_fix: false });
    expect(t.store.caseById(id)?.timer_at).toBe(T0 + SUPPORT_TIMING.remind_after_ms);
    const sender = t.store.caseById(id)!.sender_key;
    t.changes.length = 0;
    expect(t.store.closeUnworked(id)).toMatchObject({ playbook: 'support', closed: true, reopened: 0 });
    expect(t.store.caseById(id)).toMatchObject({ state: 'closed', life: { closed: true } });
    expect(t.store.caseById(id)?.timer_at).toBeUndefined();
    expect(t.store.openCasesOf('dsh_desk', sender)).toEqual([]);
    expect(t.changes.map((change) => change.case_id)).toEqual([id]);
    // Read back from a store opened again, and opened by the sender's next message.
    expect(t.open().caseById(id)).toMatchObject({ state: 'closed', life: { closed: true } });
    t.store.step(id, { kind: 'message', at: T0 + DAY, read: {}, authenticated: true });
    expect(t.store.openCasesOf('dsh_desk', sender).map((open) => open.case_id)).toEqual([id]);
  });

  it('step 2: closes nothing, and tells nobody, for a case the owner holds, one closed already, or one that is gone', () => {
    const t = rig();
    const held = t.claim('t1');
    const closed = t.claim('t2');
    t.store.step(held, { kind: 'take_over', at: T0 });
    t.store.closeUnworked(closed);
    t.changes.length = 0;
    expect(t.store.closeUnworked(held)).toBeNull();
    expect(t.store.closeUnworked(closed)).toBeNull();
    expect(t.store.closeUnworked('case_gone')).toBeNull();
    expect(t.store.caseById(held)).toMatchObject({ state: 'open', life: { handed_over: true, closed: false } });
    expect(t.changes).toEqual([]);
  });

  it('a support case in the same store keeps support\'s rules: sales\' readings move nothing in it', () => {
    const t = rig();
    const id = t.claim('t1');
    expect(t.store.step(id, { kind: 'message', at: T0, read: { ...LEAD, off_terms: true }, authenticated: true }))
      .toMatchObject({ life: { playbook: 'support', state: 'open', handed_over: false }, effects: ['keep_going'] });
  });
});
