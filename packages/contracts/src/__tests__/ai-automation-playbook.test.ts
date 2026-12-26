/** D-410 slice 4a — the support playbook (`ai-automation-playbook.ts`, §7, §7.1, §7.2). Every rule that moves a case
 *  is paired with a case where it must not, so none can pass by escalating, or closing, everything. */
import { switchToHiringCase } from '../ai-automation-playbook.js';
import { describe, expect, it } from 'vitest';
import {
  AI_AUTOMATION_NO_CAUSES, AI_AUTOMATION_PLAYBOOKS, SUPPORT_TIMING, aiAutomationActionWords, aiAutomationReadRows,
  newErrandCaseLife, newCommentCaseLife, newRentCaseLife, newStoreOrderCaseLife, switchToTenantRequestCase, newGettingPaidCaseLife, newOrderCaseLife, newOutreachCaseLife, newSupportCaseLife, parseAiAutomationCaseLife, raisedIncidentRank, stepAiAutomationCase, stepSupportCase,
  supportCaseNextTimerAt, switchAiAutomationCasePlaybook,
  type AiAutomationCaseAction, type AiAutomationCaseEvent, type AiAutomationCaseLife, type SupportCaseLife,
} from '../ai-automation-playbook.js';
import { AI_AUTOMATION_COMMENT_REPLY_TOOL, AI_AUTOMATION_REPLY_TOOL } from '../ai-automation.js';
import type { GridDecision } from '../ai-automation-grid.js';

const DAY = 24 * 60 * 60_000;
const T0 = 1_800_000_000_000;
const message = (read: Record<string, string | boolean> = {}, at = T0): AiAutomationCaseEvent => ({ kind: 'message', at, read });
const sent = (at: number, fields: { by?: 'automation' | 'owner'; offers_fix?: boolean; reminder?: boolean } = {}): AiAutomationCaseEvent =>
  ({ kind: 'reply_sent', at, by: fields.by ?? 'automation', offers_fix: fields.offers_fix ?? false, ...(fields.reminder ? { reminder: true } : {}) });
const run = (life: SupportCaseLife, ...events: AiAutomationCaseEvent[]) =>
  events.reduce((step, event) => stepSupportCase(step.life, event), { life, effects: [] as readonly string[], because: '' });

describe('a customer message (§7.2)', () => {
  it('keeps an open case going, and a case waiting on the customer goes back to open', () => {
    expect(stepSupportCase(newSupportCaseLife(), message())).toMatchObject({ life: { state: 'open' }, effects: ['keep_going'] });
    const waiting = run(newSupportCaseLife(), sent(T0));
    expect(waiting.life).toMatchObject({ state: 'needs_info', waiting_since: T0 });
    const back = stepSupportCase(waiting.life, message({}, T0 + DAY));
    expect(back).toMatchObject({ life: { state: 'open' }, effects: ['keep_going'] });
    expect(back.life.waiting_since).toBeUndefined();
  });

  it('moves the case toward the owner on the AI\'s reading alone: anger raises, surfaces and hands over', () => {
    const angry = stepSupportCase(newSupportCaseLife(), message({ angry: true }));
    expect(angry).toMatchObject({ life: { state: 'escalated', handed_over: true }, effects: ['raise', 'surface', 'hand_over'] });
    const uncovered = stepSupportCase(newSupportCaseLife(), message({ notes_cover_it: false }));
    expect(uncovered).toMatchObject({ life: { state: 'escalated', handed_over: true }, effects: ['surface', 'hand_over'] });
    // The same readings the other way, or absent, move nothing.
    const calm: ReadonlyArray<Record<string, boolean>> = [{ angry: false }, { notes_cover_it: true }, {}];
    for (const read of calm) {
      expect(stepSupportCase(newSupportCaseLife(), message(read))).toMatchObject({ life: { state: 'open', handed_over: false }, effects: ['keep_going'] });
    }
  });

  it('moves it away only on the playbook\'s condition: a confirmation resolves a case only once a fix went out', () => {
    const noFix = stepSupportCase(newSupportCaseLife(), message({ confirmed_fixed: true }));
    expect(noFix).toMatchObject({ life: { state: 'open', closed: false }, effects: ['keep_going'] });
    const afterFix = run(newSupportCaseLife(), sent(T0, { offers_fix: true }), message({ confirmed_fixed: true }, T0 + DAY));
    expect(afterFix).toMatchObject({ life: { state: 'resolved', closed: true }, effects: ['close'] });
    expect(afterFix.life.resolved_unconfirmed).toBeUndefined();
  });

  it('reads the message\'s own reading, not the case\'s: a calm message after an angry one escalates nothing new', () => {
    const held = run(newSupportCaseLife(), message({ angry: true }), { kind: 'hand_back', at: T0 + 1 });
    expect(held.life).toMatchObject({ handed_over: false, state: 'open' });
    expect(stepSupportCase(held.life, message({ problem: 'still no parcel' }, T0 + 2))).toMatchObject({ effects: ['keep_going'] });
  });

  it('in a case the owner holds, the AI only drafts: no surfacing again, and only the rank may still rise', () => {
    const held = run(newSupportCaseLife(), { kind: 'take_over', at: T0 }).life;
    expect(stepSupportCase(held, message({ notes_cover_it: false }))).toMatchObject({ life: { handed_over: true }, effects: ['keep_going'] });
    expect(stepSupportCase(held, message({ angry: true }))).toMatchObject({ life: { handed_over: true }, effects: ['raise', 'keep_going'] });
  });
});

describe('closing and reopening (§7.1, §7.2)', () => {
  const closed = run(newSupportCaseLife(), sent(T0, { offers_fix: true }), { kind: 'timer', at: T0 + 7 * DAY }).life;

  it('a closed case reopens on the next message, and the second reopening escalates it', () => {
    expect(closed).toMatchObject({ state: 'resolved', closed: true, resolved_unconfirmed: true });
    const first = stepSupportCase(closed, message({ problem: 'it broke again' }, T0 + 8 * DAY));
    expect(first).toMatchObject({ life: { closed: false, reopened: 1, state: 'open' }, effects: ['keep_going'] });
    expect(first.life.resolved_unconfirmed).toBeUndefined();
    const closedAgain = run(first.life, sent(T0 + 9 * DAY), { kind: 'timer', at: T0 + 16 * DAY }).life;
    expect(closedAgain.closed).toBe(true);
    const second = stepSupportCase(closedAgain, message({}, T0 + 17 * DAY));
    expect(second).toMatchObject({ life: { reopened: 2, state: 'escalated', handed_over: true }, effects: ['surface', 'hand_over'] });
  });

  it('a confirmation after the case closed on its own settles it as confirmed, without reopening it', () => {
    const thanks = stepSupportCase(closed, message({ confirmed_fixed: true }, T0 + 8 * DAY));
    expect(thanks).toMatchObject({ life: { state: 'resolved', closed: true, reopened: 0 }, effects: [] });
    expect(thanks.life.resolved_unconfirmed).toBeUndefined();
  });

  it('a case that closes and reopens stays handed over (ruling 12)', () => {
    const held = run(newSupportCaseLife(), message({ angry: true }), message({ confirmed_fixed: true }, T0 + 1)).life;
    expect(held.handed_over).toBe(true);
    const reopened = stepSupportCase({ ...held, closed: true }, message({}, T0 + DAY));
    expect(reopened.life).toMatchObject({ closed: false, handed_over: true });
  });
});

describe('replies and the wait (§7.2: a reminder after 2 days, a close after 7)', () => {
  it('the owner\'s own reply in the thread withdraws what waits, and does not take the case over (ruling 15)', () => {
    const owner = stepSupportCase(newSupportCaseLife(), sent(T0, { by: 'owner' }));
    expect(owner).toMatchObject({ life: { state: 'needs_info', handed_over: false }, effects: ['withdraw'] });
    expect(stepSupportCase(newSupportCaseLife(), sent(T0)).effects).toEqual([]);
  });

  it('reminds once at 2 days, then closes at 7: resolved without a confirmation only when a fix went out', () => {
    const waiting = run(newSupportCaseLife(), sent(T0)).life;
    expect(supportCaseNextTimerAt(waiting)).toBe(T0 + SUPPORT_TIMING.remind_after_ms);
    expect(stepSupportCase(waiting, { kind: 'timer', at: T0 + DAY }).effects).toEqual([]);
    const reminded = stepSupportCase(waiting, { kind: 'timer', at: T0 + 2 * DAY });
    expect(reminded).toMatchObject({ life: { reminded: true }, effects: ['remind'] });
    expect(stepSupportCase(reminded.life, { kind: 'timer', at: T0 + 3 * DAY }).effects).toEqual([]);
    expect(supportCaseNextTimerAt(reminded.life)).toBe(T0 + SUPPORT_TIMING.close_after_ms);
    const closed = stepSupportCase(reminded.life, { kind: 'timer', at: T0 + 7 * DAY });
    expect(closed).toMatchObject({ life: { closed: true, state: 'needs_info' }, effects: ['close'] });
    expect(closed.life.resolved_unconfirmed).toBeUndefined();
    const fixed = run(newSupportCaseLife(), sent(T0, { offers_fix: true }), { kind: 'timer', at: T0 + 7 * DAY });
    expect(fixed.life).toMatchObject({ closed: true, state: 'resolved', resolved_unconfirmed: true });
  });

  it('the reminder\'s own send keeps the wait: it still closes 7 days from when the wait began, and reminds once', () => {
    const reminded = run(newSupportCaseLife(), sent(T0), { kind: 'timer', at: T0 + 2 * DAY }, sent(T0 + 2 * DAY, { reminder: true })).life;
    expect(reminded).toMatchObject({ waiting_since: T0, reminded: true });
    expect(stepSupportCase(reminded, { kind: 'timer', at: T0 + 4 * DAY }).effects).toEqual([]);
    expect(stepSupportCase(reminded, { kind: 'timer', at: T0 + 7 * DAY }).effects).toEqual(['close']);
    // A reply that is not a reminder starts the wait again.
    expect(stepSupportCase(reminded, sent(T0 + 3 * DAY)).life).toMatchObject({ waiting_since: T0 + 3 * DAY, reminded: false });
  });

  it('marks the wait\'s reminder sent, once it goes, and a new wait or a customer\'s message has none yet', () => {
    const due = run(newSupportCaseLife(), sent(T0), { kind: 'timer', at: T0 + 2 * DAY }).life;
    // Due, not sent: the case may still send it.
    expect(due).toMatchObject({ reminded: true });
    expect(due.reminder_sent).toBeUndefined();
    const reminded = stepSupportCase(due, sent(T0 + 2 * DAY, { reminder: true })).life;
    expect(reminded).toMatchObject({ reminded: true, reminder_sent: true });
    expect(parseAiAutomationCaseLife(JSON.parse(JSON.stringify(reminded)))).toEqual(reminded);
    expect(stepSupportCase(reminded, sent(T0 + 3 * DAY)).life.reminder_sent).toBeUndefined();
    expect(stepSupportCase(reminded, message({}, T0 + 3 * DAY)).life.reminder_sent).toBeUndefined();
    const held = run(reminded, { kind: 'take_over', at: T0 + 3 * DAY }, { kind: 'hand_back', at: T0 + 4 * DAY }).life;
    expect(held).toMatchObject({ waiting_since: T0 + 4 * DAY, reminded: false });
    expect(held.reminder_sent).toBeUndefined();
  });

  it('runs no timer while the case is handed over or closed', () => {
    const held = run(newSupportCaseLife(), sent(T0), { kind: 'take_over', at: T0 + 1 }).life;
    expect(supportCaseNextTimerAt(held)).toBeUndefined();
    expect(stepSupportCase(held, { kind: 'timer', at: T0 + 30 * DAY })).toMatchObject({ life: { closed: false }, effects: [] });
    expect(supportCaseNextTimerAt(newSupportCaseLife())).toBeUndefined();
  });
});

describe('after a no (ruling 12, §7)', () => {
  it('a Deny or a Stop hands the case over without surfacing it: the owner has just answered', () => {
    for (const cause of ['denied', 'stopped'] as const) {
      expect(stepSupportCase(newSupportCaseLife(), { kind: 'no', at: T0, cause }))
        .toMatchObject({ life: { state: 'escalated', handed_over: true }, effects: ['hand_over'] });
    }
  });

  it('an ask nobody answered, Not allowed, a refusal of who or any other, and a vendor error surface and hand over', () => {
    for (const cause of ['expired', 'not_allowed', 'refused_who', 'refused_other', 'vendor_error'] as const) {
      expect(stepSupportCase(newSupportCaseLife(), { kind: 'no', at: T0, cause }))
        .toMatchObject({ life: { state: 'escalated', handed_over: true }, effects: ['surface', 'hand_over'] });
    }
  });

  it('a refusal of how much is corrected once, at the raised rank; the second surfaces and hands over', () => {
    const first = stepSupportCase(newSupportCaseLife(), { kind: 'no', at: T0, cause: 'refused_how_much' });
    expect(first).toMatchObject({ life: { corrections: 1, handed_over: false }, effects: ['raise', 'correct'] });
    expect(stepSupportCase(first.life, { kind: 'no', at: T0 + 1, cause: 'refused_how_much' }))
      .toMatchObject({ life: { state: 'escalated', handed_over: true }, effects: ['surface', 'hand_over'] });
  });

  it('every cause is handled, and none hands over twice', () => {
    const held = run(newSupportCaseLife(), { kind: 'take_over', at: T0 }).life;
    for (const cause of AI_AUTOMATION_NO_CAUSES) {
      expect(stepSupportCase(held, { kind: 'no', at: T0, cause }).effects).not.toContain('hand_over');
    }
  });
});

describe('taking over and handing back (ruling 15)', () => {
  it('taking over withdraws what waits, even in a case an escalation already handed over', () => {
    expect(stepSupportCase(newSupportCaseLife(), { kind: 'take_over', at: T0 })).toMatchObject({ life: { handed_over: true }, effects: ['withdraw'] });
    const escalated = stepSupportCase(newSupportCaseLife(), message({ angry: true })).life;
    expect(stepSupportCase(escalated, { kind: 'take_over', at: T0 }).effects).toEqual(['withdraw']);
  });

  it('handed back, the automation works the newest message, and a wait starts again from the hand-back', () => {
    const held = run(newSupportCaseLife(), message({ angry: true }), sent(T0 + 1, { by: 'owner' })).life;
    expect(held).toMatchObject({ state: 'escalated', handed_over: true, waiting_since: T0 + 1 });
    const back = stepSupportCase(held, { kind: 'hand_back', at: T0 + 10 * DAY });
    expect(back).toMatchObject({ life: { handed_over: false, state: 'open', waiting_since: T0 + 10 * DAY, reminded: false }, effects: ['work_newest'] });
    // Its timers run again, from the hand-back: nothing closes the case the moment it comes back.
    expect(stepSupportCase(back.life, { kind: 'timer', at: T0 + 10 * DAY + 1 }).effects).toEqual([]);
  });

  it('a closed case handed back waits for the next message; a case not handed over has nothing to hand back', () => {
    const closedHeld: AiAutomationCaseLife = { ...newSupportCaseLife(), handed_over: true, closed: true };
    expect(stepSupportCase(closedHeld, { kind: 'hand_back', at: T0 })).toMatchObject({ life: { handed_over: false }, effects: [] });
    expect(stepSupportCase(newSupportCaseLife(), { kind: 'hand_back', at: T0 })).toMatchObject({ life: newSupportCaseLife(), effects: [] });
  });

  it('D-410 slice 10 — taking a case over marks it taken over, where a no only hands it over; handed back, neither', () => {
    const taken = stepSupportCase(newSupportCaseLife(), { kind: 'take_over', at: T0 }).life;
    expect(taken).toMatchObject({ handed_over: true, taken_over: true });
    const escalated = stepSupportCase(newSupportCaseLife(), { kind: 'no', at: T0, cause: 'denied' }).life;
    expect(escalated).toMatchObject({ handed_over: true });
    expect(escalated).not.toHaveProperty('taken_over');
    // A case a no handed over, taken over, is; a no in a case taken over leaves it so.
    expect(stepSupportCase(escalated, { kind: 'take_over', at: T0 + 1 }).life).toMatchObject({ taken_over: true });
    expect(stepSupportCase(taken, { kind: 'no', at: T0 + 1, cause: 'denied' }).life).toMatchObject({ taken_over: true });
    const back = stepSupportCase(taken, { kind: 'hand_back', at: T0 + 2 }).life;
    expect(back).toMatchObject({ handed_over: false });
    expect(back).not.toHaveProperty('taken_over');
    // Read back as written; a mark on a case not handed over, or anything but `true`, is not read.
    expect(parseAiAutomationCaseLife(JSON.parse(JSON.stringify(taken)))).toEqual(taken);
    expect(parseAiAutomationCaseLife({ ...newSupportCaseLife(), taken_over: true })).not.toHaveProperty('taken_over');
    expect(parseAiAutomationCaseLife({ ...taken, taken_over: 'yes' })).not.toHaveProperty('taken_over');
  });

  // Each playbook hands back by its own step and is read back by its own branch, so the mark is checked in every one,
  // a playbook added later included: booking came in beside this step without either.
  it.each(AI_AUTOMATION_PLAYBOOKS)('D-410 slice 10 — a %s case taken over is marked so, read back so, and handed back without it', (playbook) => {
    // D-410 part 5d — an order's case is opened by its payment alone: nothing switches into one.
    const life = playbook === 'support' ? newSupportCaseLife()
      : playbook === 'order' ? newOrderCaseLife('ord:off_1:sub_1')
        // D-410 slice 12a — nor into an outreach case: it is opened on the owner's watch alone (ruling 29).
        : playbook === 'outreach' ? newOutreachCaseLife('watch-1', T0)
          // D-410 slice 12b — nor into an invoice's case: it is opened on its invoice alone.
          : playbook === 'getting_paid' ? newGettingPaidCaseLife('invoice-book:inv_1', '2027-02-01', T0)!
            // D-410 slice 12c — nor into an errand's case: it is opened on its commitment alone.
            : playbook === 'errand' ? newErrandCaseLife('renewal', 'commitment:wen_1', '2027-02-01', T0)!
              // D-410 slice 12d — nor into a store order's case: it is opened by a read of its store alone (ruling 31).
              : playbook === 'store_order' ? newStoreOrderCaseLife('shopify', { order_id: 'gid://shopify/Order/1', name: '#1001',
                paid: true, fulfilled: false, delivered: false, cancelled: false, refunded: false }, T0)!
                // D-410 slice 12e — a tenant's request is taken on its sender's contract alone (ruling 32).
                : playbook === 'hiring' ? switchToHiringCase(newSupportCaseLife(), 'personio')!
                : playbook === 'tenant_request' ? switchToTenantRequestCase(newSupportCaseLife(), 'rc_1')!
                  // D-410 slice 12g — nor into a comment's case: it is opened by a read of its channel alone (ruling 35).
                  : playbook === 'comment' ? newCommentCaseLife('ana-channel', { thread_id: 'Ugx1' }, { name: 'Ana' }, T0)!
                    // D-410 slice 12e, its fourth part — nor into a rent case: it is opened on its live contract alone (ruling 34).
                    : playbook === 'rent' ? newRentCaseLife('rc_1', 1, T0)!
                      : switchAiAutomationCasePlaybook(newSupportCaseLife(), playbook, T0)!;
    expect(life.playbook).toBe(playbook);
    const taken = stepAiAutomationCase(life, { kind: 'take_over', at: T0 + 1 }).life;
    expect(taken).toMatchObject({ playbook, handed_over: true, taken_over: true });
    expect(parseAiAutomationCaseLife(JSON.parse(JSON.stringify(taken)))).toEqual(taken);
    const back = stepAiAutomationCase(taken, { kind: 'hand_back', at: T0 + 2 }).life;
    expect(back).toMatchObject({ playbook, handed_over: false });
    expect(back).not.toHaveProperty('taken_over');
    // A no after the hand back hands the case over again, and only that: the mark did not outlive the hand back.
    const escalated = stepAiAutomationCase(back, { kind: 'no', at: T0 + 3, cause: 'denied' }).life;
    expect(escalated).toMatchObject({ playbook, handed_over: true });
    expect(escalated).not.toHaveProperty('taken_over');
  });
});

describe('what the host keeps', () => {
  it('raise lifts a rank to at least Important, and never lowers Critical', () => {
    expect(raisedIncidentRank('routine')).toBe('important');
    expect(raisedIncidentRank('important')).toBe('important');
    expect(raisedIncidentRank('critical')).toBe('critical');
  });

  it('a stored life reads back as it was, and anything malformed reads as a new open case', () => {
    const life = run(newSupportCaseLife(), sent(T0, { offers_fix: true }), { kind: 'no', at: T0 + 1, cause: 'refused_how_much' }).life;
    expect(parseAiAutomationCaseLife(JSON.parse(JSON.stringify(life)))).toEqual(life);
    for (const bad of [null, 'open', [], { playbook: 'sales' }, { ...life, state: 'lost' }, { ...life, reopened: 1.5 }]) {
      expect(parseAiAutomationCaseLife(bad)).toEqual(newSupportCaseLife());
    }
  });
});

describe('D-410 slice 4b — a case\'s header and its items, in the owner\'s words (§7.1, §17.1)', () => {
  it('what it read: each variable the playbook reads, in its order, a yes or a no as Yes or No', () => {
    expect(aiAutomationReadRows({
      fix_offered: 'A refund of the shipping', angry: true, about: 'Order 1042', problem: 'The parcel is late',
      notes_cover_it: false, confirmed_fixed: false, tried: '   ', mood: 'cross',
    })).toEqual([
      { label: 'The problem', value: 'The parcel is late' },
      { label: 'About', value: 'Order 1042' },
      { label: 'They say it is fixed', value: 'No' },
      { label: 'Angry', value: 'Yes' },
      { label: 'Your notes cover it', value: 'No' },
      { label: 'The fix offered', value: 'A refund of the shipping' },
    ]);
    // A value of the wrong kind is no reading: a "yes" in a yes-or-no slot, or a yes in a text one.
    expect(aiAutomationReadRows({ angry: 'yes', problem: true })).toEqual([]);
    expect(aiAutomationReadRows({})).toEqual([]);
  });

  const action = (over: Partial<AiAutomationCaseAction> = {}): AiAutomationCaseAction => ({
    action_id: 'act_1', tool_name: AI_AUTOMATION_REPLY_TOOL, turn_id: 'turn_1', decision: 'ask', decided_at: 1, ...over,
  });
  const grid = (flags: { paused?: true; held?: true }): GridDecision => flags as unknown as GridDecision;

  it('what each item was, and what became of it: every answer to an ask', () => {
    const became = (outcome?: AiAutomationCaseAction['outcome']) =>
      aiAutomationActionWords(action(outcome !== undefined ? { outcome } : {})).became;
    expect(aiAutomationActionWords(action())).toEqual({ what: 'A reply to the customer', became: 'Waiting for your answer' });
    expect([became('approved'), became('edited'), became('denied'), became('expired'), became('withdrawn'), became('failed')])
      .toEqual([
        'You approved it', 'You changed it, then approved it', 'You denied it', 'Nobody answered it in time',
        'Withdrawn: you answered in the thread or took the case over', 'You approved it, and it failed',
      ]);
    // D-410 slice 10 — a withdrawal says why, once that is kept; one whose why this app does not know is the
    // automation's, never one of the owner's own.
    const withdrawn = (withdrawn_because: string) =>
      aiAutomationActionWords(action({ outcome: 'withdrawn', withdrawn_because: withdrawn_because as never })).became;
    expect([withdrawn('owner_answered'), withdrawn('taken_over'), withdrawn('a_reason_from_a_newer_server')]).toEqual([
      'Withdrawn: you answered in the thread', 'Withdrawn: you took the case over', 'Withdrawn by the automation',
    ]);
    expect(withdrawn('newer_message')).toBe('Withdrawn: the customer wrote again');
  });

  it('a call it made on its own, and one refused: why it was not done, a pause and the owner\'s hold told apart', () => {
    expect(aiAutomationActionWords(action({ tool_name: 'work.create', decision: 'run', outcome: 'auto' })))
      .toEqual({ what: 'A task for you', became: 'Done on its own' });
    expect(aiAutomationActionWords(action({ decision: 'run', outcome: 'failed' })).became).toBe('Tried on its own, and it failed');
    // 2026-12-25 — one that may have reached the customer is never said to have failed, whoever let it go.
    expect(aiAutomationActionWords(action({ decision: 'run', outcome: 'failed', unconfirmed: true })).became)
      .toBe('Tried on its own, and Recued could not tell whether it went');
    expect(aiAutomationActionWords(action({ outcome: 'failed', unconfirmed: true })).became)
      .toBe('You approved it, and Recued could not tell whether it went');
    // A send that became a draft, the case being the owner's by then.
    expect(aiAutomationActionWords(action({ decision: 'run', outcome: 'withdrawn' })).became)
      .toBe('Withdrawn: you answered in the thread or took the case over');
    expect(aiAutomationActionWords(action({ decision: 'refuse', outcome: 'refused', grid: grid({ paused: true }) })).became)
      .toBe('Not done: the automation was paused');
    expect(aiAutomationActionWords(action({ decision: 'refuse', grid: grid({ held: true }) })).became)
      .toBe('Not done: the case was yours');
    expect(aiAutomationActionWords(action({ decision: 'refuse', grid: grid({}) })).became)
      .toBe('Not done: its grid does not allow it');
    // A tool this app has no words for is named, never shown blank.
    expect(aiAutomationActionWords(action({ tool_name: 'case.unknown' })).what).toBe('A call of case.unknown');
  });

  it('a reply it only drafted says so, and that nothing went: it never reads as one the customer received', () => {
    const words = (tool_name: string, action_rank: number, over: Partial<AiAutomationCaseAction> = {}) =>
      aiAutomationActionWords(action({
        tool_name, decision: 'run', outcome: 'auto', grid: { action_rank } as unknown as GridDecision, ...over,
      }));
    expect(words(AI_AUTOMATION_REPLY_TOOL, 1)).toEqual({ what: 'A draft reply for you', became: 'Nothing was sent' });
    expect(words(AI_AUTOMATION_COMMENT_REPLY_TOOL, 1)).toEqual({ what: 'A draft reply for you', became: 'Nothing was posted' });
    expect(words(AI_AUTOMATION_REPLY_TOOL, 4)).toEqual({ what: 'A reply to the customer', became: 'Done on its own' });
    expect(words(AI_AUTOMATION_COMMENT_REPLY_TOOL, 4)).toEqual({ what: 'A public reply', became: 'Done on its own' });
    // A grid of the owner's own can ask before a draft too: what they approved was a draft.
    expect(words(AI_AUTOMATION_REPLY_TOOL, 1, { decision: 'ask', outcome: 'approved' }))
      .toEqual({ what: 'A draft reply for you', became: 'You approved it' });
  });
});
