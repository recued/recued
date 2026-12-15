/** D-410 slice 12b — the getting-paid case (§7.5): an open Invoice Book invoice reminded on its due date, 7 days after
 *  and 14 after, at 9:00 where the owner is, overdue a week after the last; a date its client promises holds the
 *  reminders; one who says they paid, or disputes it, is the owner's; its book settling it closes it. Its reminder is a
 *  notice (Purpose, §3.2), which the stop list does not hold back; and the setting that turns it on. */
import { describe, expect, it } from 'vitest';

import {
  AI_AUTOMATION_GETTING_PAID_WORDS, aiAutomationPaymentReminderSettles, aiAutomationReplySettlesEmail, aiAutomationReplyTerms,
  parseDishAiAutomation,
} from '../ai-automation.js';
import {
  AI_AUTOMATION_PLAYBOOK_VARIABLES, AI_AUTOMATION_VARIABLE_WORDS, GETTING_PAID_STATE_WORDS, GETTING_PAID_TIMING,
  aiAutomationCaseNextTimerAt, aiAutomationInvoiceKey, aiAutomationInvoiceOf, aiAutomationReadRows, gettingPaidCaseNextTimerAt,
  gettingPaidDayAt, newGettingPaidCaseLife, newSupportCaseLife, parseAiAutomationCaseLife, stepAiAutomationCase,
  stepGettingPaidCase, stepSupportCase, switchAiAutomationCasePlaybook, type GettingPaidCaseLife,
} from '../ai-automation-playbook.js';
import { stopListRefusalOf } from '../outreach-stop-list.js';

const DAY = 86_400_000;
const WEEK = 7 * DAY;
const KEY = 'invoice-book:inv_12';
/** 2026-12-15 at 9:00 UTC, the due date's reminder where the owner is in UTC. */
const DUE = Date.UTC(2026, 11, 15, 9);
const opened = (at = DUE - 10 * DAY, due_on = '2026-12-15', time_zone?: string): GettingPaidCaseLife =>
  newGettingPaidCaseLife(KEY, due_on, at, time_zone)!;
const reminded = (life: GettingPaidCaseLife, at: number): GettingPaidCaseLife =>
  stepGettingPaidCase(life, { kind: 'reply_sent', at, by: 'automation', offers_fix: false, reminder: true }).life;
const message = (read: Record<string, string | boolean>, at: number, authenticated = true) =>
  ({ kind: 'message' as const, at, read, authenticated });

describe('D-410 slice 12b — an invoice reminded on its due date, 7 days after and 14 after', () => {
  it('opens before its due date, waiting for it; reminds at 9:00 that day, then each week, 3 in all', () => {
    const life = opened();
    expect(life).toEqual({ playbook: 'getting_paid', state: 'sent', invoice_key: KEY, due_at: DUE, reminders: 0, slot: 0,
      next_at: DUE, closed: false, handed_over: false, reopened: 0 });
    expect(stepGettingPaidCase(life, { kind: 'timer', at: DUE - 1 })).toMatchObject({ effects: [], because: 'not yet due' });
    let step = stepGettingPaidCase(life, { kind: 'timer', at: DUE });
    expect(step).toMatchObject({ life: { state: 'due', slot: 1, reminded: true, next_at: DUE + WEEK }, effects: ['remind'],
      because: 'reminder 1 is due' });
    let now = reminded(step.life, DUE + 60_000);
    expect(now).toMatchObject({ reminders: 1, reminded: false, next_at: DUE + WEEK });
    step = stepGettingPaidCase(now, { kind: 'timer', at: DUE + WEEK });
    expect(step).toMatchObject({ life: { slot: 2, next_at: DUE + 2 * WEEK }, effects: ['remind'], because: 'reminder 2 is due' });
    now = reminded(step.life, DUE + WEEK + 60_000);
    step = stepGettingPaidCase(now, { kind: 'timer', at: DUE + 2 * WEEK });
    expect(step).toMatchObject({ life: { slot: 3, next_at: DUE + 3 * WEEK }, effects: ['remind'], because: 'reminder 3 is due' });
    now = reminded(step.life, DUE + 2 * WEEK + 60_000);
    expect(now.reminders).toBe(3);
    expect(gettingPaidCaseNextTimerAt(now)).toBe(DUE + 3 * WEEK);
    expect(GETTING_PAID_TIMING).toEqual({ reminders: 3, every_ms: WEEK, remind_hour: 9, promise_told_after_ms: 30 * DAY });
  });

  it('still unpaid a week after the last: overdue, told to the owner and handed over, and no timer after', () => {
    let life = opened();
    for (let n = 0; n < 3; n += 1) life = reminded(stepGettingPaidCase(life, { kind: 'timer', at: DUE + n * WEEK }).life, DUE + n * WEEK + 1);
    expect(stepGettingPaidCase(life, { kind: 'timer', at: DUE + 3 * WEEK - 1 }).effects).toEqual([]);
    const overdue = stepGettingPaidCase(life, { kind: 'timer', at: DUE + 3 * WEEK });
    expect(overdue).toMatchObject({ life: { state: 'overdue', slot: 4, handed_over: true }, effects: ['surface', 'hand_over'],
      because: 'still unpaid after its last reminder' });
    expect(gettingPaidCaseNextTimerAt({ ...overdue.life, handed_over: false })).toBeUndefined();
    expect(stepGettingPaidCase({ ...overdue.life, handed_over: false }, { kind: 'timer', at: DUE + 9 * WEEK }).effects).toEqual([]);
  });

  it('a reminder at 9:00 where the owner is, by its zone; a day the calendar does not have is none', () => {
    // 9:00 in Sydney (UTC+11 in December) is 22:00 the day before in UTC; in New York (UTC-5), 14:00.
    expect(gettingPaidDayAt('2026-12-15', 'Australia/Sydney')).toBe(Date.UTC(2026, 11, 14, 22));
    expect(gettingPaidDayAt('2026-12-15', 'America/New_York')).toBe(Date.UTC(2026, 11, 15, 14));
    expect(gettingPaidDayAt('2026-12-15')).toBe(DUE);
    expect(gettingPaidDayAt('2026-12-15', 'Not/AZone')).toBe(DUE);
    for (const day of ['2026-02-30', '2026-13-01', '15/12/2026', '2026-12-15T09:00', '', 20261215]) {
      expect(gettingPaidDayAt(day)).toBeNull();
    }
    expect(opened(DUE - DAY, '2026-12-15', 'America/New_York').due_at).toBe(Date.UTC(2026, 11, 15, 14));
  });

  it('a reminder whose time passed before it opened is passed over, never sent late; with none left, no case', () => {
    // Opened after the due date's 9:00: its first reminder is a week on.
    expect(opened(DUE + 1)).toMatchObject({ state: 'due', slot: 1, next_at: DUE + WEEK, reminders: 0 });
    expect(opened(DUE + 8 * DAY)).toMatchObject({ slot: 2, next_at: DUE + 2 * WEEK });
    // Its last reminder's time is the last a case opens at; after it, the invoice is the owner's already.
    expect(opened(DUE + 2 * WEEK)).toMatchObject({ slot: 2, next_at: DUE + 2 * WEEK });
    expect(newGettingPaidCaseLife(KEY, '2026-12-15', DUE + 2 * WEEK + 1)).toBeNull();
    expect(newGettingPaidCaseLife(KEY, '2026-02-30', DUE)).toBeNull();
    expect(newGettingPaidCaseLife('quickbooks:inv_12', '2026-12-15', DUE)).toBeNull();
  });

  it('a timer that came late asks one reminder, the next a week after it; one still waiting is withdrawn for a new one', () => {
    const late = stepGettingPaidCase(opened(), { kind: 'timer', at: DUE + 10 * DAY });
    expect(late).toMatchObject({ life: { slot: 1, next_at: DUE + 17 * DAY }, effects: ['remind'] });
    // Its reminder never went (it waits for the owner's yes): the next one replaces it, saying how late it is now.
    const again = stepGettingPaidCase(late.life, { kind: 'timer', at: DUE + 17 * DAY });
    expect(again).toMatchObject({ life: { slot: 2, reminded: true, reminders: 0 }, effects: ['withdraw', 'remind'] });
  });
});

describe('D-410 slice 12b — what its client says', () => {
  it('a date they promise holds the reminders until the day after it; past it, a reminder goes', () => {
    const life = stepGettingPaidCase(opened(), { kind: 'timer', at: DUE }).life;
    // Its day after (20 December, 9:00) comes before the next week's reminder (the 22nd): that reminder keeps its time.
    const promised = stepGettingPaidCase(reminded(life, DUE + 1), message({ promised_date: ' 2026-12-19 ' }, DUE + DAY));
    expect(promised).toMatchObject({ life: { state: 'promised', next_at: DUE + WEEK }, effects: ['keep_going'],
      because: 'they promised to pay by 2026-12-19' });
    // A date past the next reminder holds it until the day after.
    const later = stepGettingPaidCase(reminded(life, DUE + 1), message({ promised_date: '2026-12-31' }, DUE + DAY));
    expect(later.life).toMatchObject({ state: 'promised', next_at: Date.UTC(2027, 0, 1, 9) });
    expect(stepGettingPaidCase(later.life, { kind: 'timer', at: Date.UTC(2027, 0, 1, 9) - 1 }))
      .toMatchObject({ effects: [], because: 'waiting to the date they promised' });
    expect(stepGettingPaidCase(later.life, { kind: 'timer', at: Date.UTC(2027, 0, 1, 9) })).toMatchObject({
      life: { state: 'due', slot: 2, next_at: Date.UTC(2027, 0, 8, 9) }, effects: ['remind'],
      because: 'the date they promised passed: a reminder' });
  });

  it('a promise counts only from an email that passed its sender check, and only for a date still ahead', () => {
    const life = opened();
    expect(stepGettingPaidCase(life, message({ promised_date: '2026-12-31' }, DUE - DAY, false)))
      .toMatchObject({ life: { state: 'sent', next_at: DUE }, effects: ['keep_going'] });
    expect(stepGettingPaidCase(life, message({ promised_date: '2026-12-01' }, DUE - DAY)).life.state).toBe('sent');
    expect(stepGettingPaidCase(life, message({ promised_date: 'next Friday' }, DUE - DAY)).life.state).toBe('sent');
    expect(stepGettingPaidCase(life, message({ promised_date: '' }, DUE - DAY)).life.state).toBe('sent');
  });

  it('a promise more than 30 days ahead is told to the owner; one made while a reminder waited withdraws it', () => {
    const far = stepGettingPaidCase(opened(), message({ promised_date: '2027-03-01' }, DUE - DAY));
    expect(far.effects).toEqual(['surface', 'keep_going']);
    const waiting = stepGettingPaidCase(opened(), { kind: 'timer', at: DUE }).life;
    expect(stepGettingPaidCase(waiting, message({ promised_date: '2026-12-31' }, DUE + DAY)))
      .toMatchObject({ life: { reminded: false }, effects: ['withdraw', 'keep_going'] });
  });

  it('one who says they paid is the owner\'s to check and record; a dispute is the owner\'s at Important', () => {
    const life = opened();
    expect(stepGettingPaidCase(life, message({ says_paid: true, promised_date: '2026-12-31' }, DUE - DAY))).toEqual({
      life: { ...life, state: 'says_paid', handed_over: true }, effects: ['surface', 'hand_over'],
      because: 'they say they paid: yours to check and record' });
    expect(stepGettingPaidCase(life, message({ disputes: true, says_paid: true }, DUE - DAY))).toEqual({
      life: { ...life, state: 'disputed', handed_over: true }, effects: ['raise', 'surface', 'hand_over'],
      because: 'they dispute the invoice' });
    // Even about an invoice its book closed; in a case the owner holds, the AI only drafts and the rank may rise.
    const paid: GettingPaidCaseLife = { ...life, state: 'paid', closed: true };
    expect(stepGettingPaidCase(paid, message({ disputes: true }, DUE)).life).toMatchObject({ state: 'disputed', handed_over: true });
    expect(stepGettingPaidCase(paid, message({ disputes: false }, DUE))).toMatchObject({ life: paid, effects: ['keep_going'] });
    const held: GettingPaidCaseLife = { ...life, handed_over: true };
    expect(stepGettingPaidCase(held, message({ disputes: true }, DUE))).toMatchObject({ life: held, effects: ['raise', 'keep_going'] });
    expect(stepGettingPaidCase(held, message({ says_paid: true }, DUE))).toMatchObject({ life: held, effects: ['keep_going'] });
    expect(stepGettingPaidCase(life, message({ says_paid: false }, DUE - DAY)))
      .toMatchObject({ life, effects: ['keep_going'], because: 'a new message from the client' });
  });
});

describe('D-410 slice 12b — its book, the owner, and a no', () => {
  it('settled, credited or carried forward in its book: closed, and what waits withdrawn; a later fact moves nothing', () => {
    const life = stepGettingPaidCase(opened(), { kind: 'timer', at: DUE }).life;
    expect(stepGettingPaidCase(life, { kind: 'invoice', at: DUE + DAY, fact: 'settled' })).toEqual({
      life: { ...life, state: 'paid', closed: true }, effects: ['withdraw', 'close'], because: 'its invoice was paid' });
    expect(stepGettingPaidCase(life, { kind: 'invoice', at: DUE + DAY, fact: 'credited' }).life.state).toBe('credited');
    const carried = stepGettingPaidCase(life, { kind: 'invoice', at: DUE + DAY, fact: 'carried_forward' });
    expect(carried).toMatchObject({ life: { state: 'carried_forward', closed: true }, because: 'its invoice was carried to a later one' });
    expect(stepGettingPaidCase(carried.life, { kind: 'invoice', at: DUE + 2 * DAY, fact: 'settled' }))
      .toMatchObject({ life: carried.life, effects: [] });
    expect(gettingPaidCaseNextTimerAt(carried.life)).toBeUndefined();
    // A case the owner held (they said they paid) closes as the book says too.
    const held = stepGettingPaidCase(life, message({ says_paid: true }, DUE + DAY)).life;
    expect(stepGettingPaidCase(held, { kind: 'invoice', at: DUE + 2 * DAY, fact: 'settled' }).life)
      .toMatchObject({ state: 'paid', closed: true });
  });

  it('its due date moved: before its first reminder, that reminder follows; after, only a later date holds what comes next', () => {
    const earlier = Date.UTC(2026, 11, 10, 9);
    expect(stepGettingPaidCase(opened(), { kind: 'invoice', at: DUE - DAY, fact: 'due_moved', due_at: earlier }).life)
      .toMatchObject({ due_at: earlier, next_at: earlier });
    const started = reminded(stepGettingPaidCase(opened(), { kind: 'timer', at: DUE }).life, DUE + 1);
    expect(stepGettingPaidCase(started, { kind: 'invoice', at: DUE + DAY, fact: 'due_moved', due_at: earlier }).life)
      .toMatchObject({ due_at: earlier, next_at: DUE + WEEK });
    const moved = stepGettingPaidCase(started, { kind: 'invoice', at: DUE + DAY, fact: 'due_moved', due_at: DUE + 10 * DAY });
    expect(moved.life).toMatchObject({ next_at: DUE + 10 * DAY });
    expect(stepGettingPaidCase(opened(), { kind: 'invoice', at: DUE, fact: 'due_moved' }).life.next_at).toBe(DUE);
  });

  it('the owner writing in the thread withdraws what waits; the next reminder waits a week from theirs', () => {
    const life = stepGettingPaidCase(opened(), { kind: 'timer', at: DUE }).life;
    expect(stepGettingPaidCase(life, { kind: 'reply_sent', at: DUE + 3 * DAY, by: 'owner', offers_fix: false })).toMatchObject({
      life: { next_at: DUE + 10 * DAY, reminded: false, reminders: 0 }, effects: ['withdraw'], because: 'you wrote in the thread' });
    expect(stepGettingPaidCase(life, { kind: 'reply_sent', at: DUE + DAY, by: 'automation', offers_fix: false }))
      .toMatchObject({ life, effects: [], because: 'a reply went out' });
  });

  it('a no hands it over; taken over, what waits is withdrawn; handed back, a time that came meanwhile starts a week on', () => {
    const life = stepGettingPaidCase(opened(), { kind: 'timer', at: DUE }).life;
    const no = stepGettingPaidCase(life, { kind: 'no', at: DUE + DAY, cause: 'denied' });
    expect(no).toMatchObject({ life: { state: 'escalated', handed_over: true }, effects: ['hand_over'] });
    expect(gettingPaidCaseNextTimerAt(no.life)).toBeUndefined();
    expect(stepGettingPaidCase(no.life, { kind: 'timer', at: DUE + WEEK }).effects).toEqual([]);
    const back = stepGettingPaidCase(no.life, { kind: 'hand_back', at: DUE + 10 * DAY });
    expect(back).toMatchObject({ life: { state: 'due', handed_over: false, next_at: DUE + 17 * DAY }, effects: ['work_newest'] });
    const early = stepGettingPaidCase(no.life, { kind: 'hand_back', at: DUE + 2 * DAY });
    expect(early.life.next_at).toBe(DUE + WEEK);
    // Before any reminder, it is back to waiting for the due date.
    const said = stepGettingPaidCase(opened(), message({ says_paid: true }, DUE - 5 * DAY)).life;
    expect(stepGettingPaidCase(said, { kind: 'hand_back', at: DUE - 4 * DAY }).life).toMatchObject({ state: 'sent', next_at: DUE });
    expect(stepGettingPaidCase(life, { kind: 'take_over', at: DUE + DAY }))
      .toMatchObject({ life: { handed_over: true, taken_over: true }, effects: ['withdraw'] });
    const paid = { ...life, state: 'paid' as const, closed: true };
    expect(stepGettingPaidCase(paid, { kind: 'no', at: DUE + DAY, cause: 'denied' })).toMatchObject({ life: paid, effects: [] });
  });
});

describe('D-410 slice 12b — its playbook, kept and shown', () => {
  it('is stepped and timed as its playbook, with the owner\'s zone; nothing moves into it or out of it', () => {
    const life = opened();
    expect(stepAiAutomationCase(life, { kind: 'timer', at: DUE }).effects).toEqual(['remind']);
    const promised = stepAiAutomationCase(life, message({ promised_date: '2026-12-31' }, DUE - DAY), { time_zone: 'Australia/Sydney' });
    expect(promised.life).toMatchObject({ next_at: Date.UTC(2026, 11, 31, 22) });
    expect(aiAutomationCaseNextTimerAt(life)).toBe(DUE);
    expect(switchAiAutomationCasePlaybook(newSupportCaseLife(), 'getting_paid', DUE)).toBeNull();
    expect(switchAiAutomationCasePlaybook(life, 'support', DUE)).toBeNull();
    expect(switchAiAutomationCasePlaybook(life, 'sales', DUE)).toBeNull();
    // Every other playbook steps over an invoice's fact.
    expect(stepSupportCase(newSupportCaseLife(), { kind: 'invoice', at: DUE, fact: 'settled' }))
      .toMatchObject({ effects: [], because: 'a support case is about no invoice' });
  });

  it('is read back as kept, and one not of its shape is read as a fresh support case', () => {
    const life: GettingPaidCaseLife = { ...stepGettingPaidCase(opened(), { kind: 'timer', at: DUE }).life, corrections: 1 };
    expect(parseAiAutomationCaseLife(JSON.parse(JSON.stringify(life)))).toEqual(life);
    for (const broken of [{ ...life, invoice_key: 'inv_12' }, { ...life, invoice_key: 'invoice-book:' },
      { ...life, slot: -1 }, { ...life, reminders: 1.5 }, { ...life, state: 'open' }, { ...life, next_at: undefined }]) {
      expect(parseAiAutomationCaseLife(JSON.parse(JSON.stringify(broken)))).toEqual(newSupportCaseLife());
    }
  });

  it('its invoice\'s key names its book and its id there', () => {
    expect(aiAutomationInvoiceKey('invoice-book', 'inv_12')).toBe(KEY);
    expect(aiAutomationInvoiceOf(KEY)).toEqual({ book: 'invoice-book', id: 'inv_12' });
    expect(aiAutomationInvoiceOf('invoice-book:a:b')).toEqual({ book: 'invoice-book', id: 'a:b' });
    for (const key of ['quickbooks:inv_12', ':inv_12', 'invoice-book:', 'invoice-book:inv 12', `invoice-book:${'x'.repeat(257)}`, 12]) {
      expect(aiAutomationInvoiceOf(key)).toBeNull();
    }
  });

  it('reads three things of a client\'s email, in the owner\'s words too, and says each state', () => {
    expect(AI_AUTOMATION_PLAYBOOK_VARIABLES.getting_paid.map((variable) => variable.name))
      .toEqual(['promised_date', 'says_paid', 'disputes']);
    expect(AI_AUTOMATION_VARIABLE_WORDS.promised_date).toBe('promised to pay by');
    expect(aiAutomationReadRows({ promised_date: '2026-12-31', says_paid: false, disputes: true })).toEqual([
      { label: 'Promised to pay by', value: '2026-12-31' }, { label: 'Says they paid', value: 'No' },
      { label: 'Disputes the invoice', value: 'Yes' },
    ]);
    expect(Object.keys(GETTING_PAID_STATE_WORDS).sort()).toEqual(['carried_forward', 'credited', 'disputed', 'due',
      'escalated', 'overdue', 'paid', 'promised', 'says_paid', 'sent']);
  });
});

describe('D-410 slice 12b — the reminder is a notice, which the stop list does not hold back', () => {
  it('declares a notice to the client it goes to; one on the stop list still gets it', () => {
    const listed = () => ({ added_at: 1, added_by: 'automation' as const, dish_id: 'dsh_1' });
    expect(aiAutomationReplyTerms('payment_reminder')).toEqual([expect.objectContaining({ term: 'send', purpose: { is: 'notice' },
      counterparty: { kind: 'person', from: [{ arg: 'to' }] }, promises: { from: [{ arg: 'body' }] } })]);
    expect(stopListRefusalOf(aiAutomationReplyTerms('payment_reminder'), { to: 'ana@example.test', body: 'Invoice 12 is due' },
      listed)).toBeUndefined();
  });

  it('settles its place in the invoice\'s reminders, one each, and names no email', () => {
    const key = aiAutomationPaymentReminderSettles(KEY, 0);
    expect(key).toBe('payment_reminder:invoice-book:inv_12#0');
    expect(aiAutomationPaymentReminderSettles(KEY, 1)).not.toBe(key);
    expect(aiAutomationReplySettlesEmail(key)).toBeNull();
  });
});

describe('D-410 slice 12b — the setting', () => {
  const base = { switched_over: true, grid: { preset: 'balanced' } };
  it('names the mailbox its reminders go from, and is refused as anything else', () => {
    expect(parseDishAiAutomation({ ...base, reminds_invoices: { from: ' gmail-main ' } }))
      .toMatchObject({ ok: true, value: { reminds_invoices: { from: 'gmail-main' } } });
    expect((parseDishAiAutomation(base) as { value?: Record<string, unknown> }).value?.reminds_invoices).toBeUndefined();
    // The server's part (the owner's ruling, 2026-12-12) made it name its mailbox: a bare yes names none.
    expect(parseDishAiAutomation({ ...base, reminds_invoices: true }))
      .toEqual({ ok: false, reason: 'ai_automation.reminds_invoices must be an object naming the mailbox they go from' });
    expect(parseDishAiAutomation({ ...base, reminds_invoices: { from: 'gmail-main', every_days: 7 } }))
      .toEqual({ ok: false, reason: 'ai_automation.reminds_invoices does not take every_days' });
    for (const from of [undefined, '', 'two words', 'a/b', 7]) {
      expect(parseDishAiAutomation({ ...base, reminds_invoices: { from } }))
        .toEqual({ ok: false, reason: 'ai_automation.reminds_invoices.from must name a mailbox' });
    }
    expect(AI_AUTOMATION_GETTING_PAID_WORDS.setting).toBe('Remind clients about unpaid invoices');
    expect(AI_AUTOMATION_GETTING_PAID_WORDS.from).toBe('Send them from');
  });
});
