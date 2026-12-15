/** D-410 slice 12c — the errand case (§7.5, ruling 30): a renewal asks the owner Keep it or Cancel it 7 days before it, a
 *  bill still open the day after its due date asks whether they paid it, each at 9:00 where the owner is. Keep it and
 *  Paid settle the commitment, Cancel it sets the turn to the cancellation, and only the company's email confirms one;
 *  its commitment closed elsewhere closes the case. Nothing in it pays or cancels anything. And the setting that turns it
 *  on, and its ask's words. */
import { describe, expect, it } from 'vitest';

import { AI_AUTOMATION_ERRAND_WORDS, AI_AUTOMATION_SEND_RULE_WORDS, aiAutomationSendRule, parseDishAiAutomation } from '../ai-automation.js';
import { decideInsideAiAutomation } from '../ai-automation-grid.js';
import { aiAutomationWhatItDoes, type AiAutomationWhatFacts } from '../ai-automation-what-it-does.js';
import {
  AI_AUTOMATION_ERRAND_ASK_KIND, AI_AUTOMATION_ERRAND_ASK_OPTIONS, aiAutomationErrandAnswerFits, aiAutomationErrandAskMessage,
  aiAutomationErrandCaseKey, aiAutomationErrandNotice, isAiAutomationErrandCaseKey, parseAiAutomationErrandAskPayload,
} from '../ai-automation-errand.js';
import {
  AI_AUTOMATION_ERRAND_ANSWERS, AI_AUTOMATION_PLAYBOOK_VARIABLES, AI_AUTOMATION_VARIABLE_WORDS, ERRAND_STATES,
  ERRAND_STATE_WORDS, ERRAND_TIMING, ERRAND_VARIABLES, aiAutomationCaseNextTimerAt, aiAutomationErrandKey, aiAutomationErrandOf,
  errandCaseNextTimerAt, errandDayAt, newErrandCaseLife, newGettingPaidCaseLife, newSupportCaseLife, parseAiAutomationCaseLife,
  stepAiAutomationCase, stepErrandCase, switchAiAutomationCasePlaybook, type AiAutomationCaseEvent, type ErrandCaseLife,
} from '../ai-automation-playbook.js';

const DAY = 86_400_000;
const WEEK = 7 * DAY;
const KEY = 'commitment:wen_12';
/** A renewal on 20 December 2026: its day at 9:00 UTC, and its ask a week before. */
const RENEWS = Date.UTC(2026, 11, 20, 9);
const RENEWAL_ASK = Date.UTC(2026, 11, 13, 9);
/** A bill due 15 December 2026: its ask the day after, at 9:00 UTC. */
const DUE = Date.UTC(2026, 11, 15, 9);
const BILL_ASK = Date.UTC(2026, 11, 16, 9);

const renewal = (at = RENEWS - 10 * DAY): ErrandCaseLife => newErrandCaseLife('renewal', KEY, '2026-12-20', at)!;
const bill = (at = DUE - 10 * DAY): ErrandCaseLife => newErrandCaseLife('bill', KEY, '2026-12-15', at)!;
const asked = (life: ErrandCaseLife): ErrandCaseLife => stepErrandCase(life, { kind: 'timer', at: life.next_at }).life;
const answer = (life: ErrandCaseLife, value: 'keep' | 'cancel' | 'paid' | 'not_yet', at: number) =>
  stepErrandCase(life, { kind: 'errand_answer', at, answer: value });
const commitment = (fact: 'done' | 'cancelled' | 'expired' | 'deleted' | 'moved', at: number,
  more: { due_on?: string; confirmed?: boolean } = {}): AiAutomationCaseEvent => ({ kind: 'commitment', at, fact, ...more });

describe('D-410 slice 12c — when an errand asks the owner', () => {
  it('a renewal asks a week before it, at 9:00 where the owner is, with Keep it and Cancel it', () => {
    const life = renewal();
    expect(life).toEqual({ playbook: 'errand', state: 'noted', kind: 'renewal', commitment_key: KEY, due_at: RENEWS,
      next_at: RENEWAL_ASK, asks: 0, closed: false, handed_over: false, reopened: 0 });
    expect(stepErrandCase(life, { kind: 'timer', at: RENEWAL_ASK - 1 })).toEqual({ life, effects: [],
      because: 'not yet time to ask' });
    expect(stepErrandCase(life, { kind: 'timer', at: RENEWAL_ASK })).toEqual({
      life: { ...life, state: 'asked', asks: 1 }, effects: ['surface'], errand_ask: true,
      because: 'it renews soon: keep it, or cancel it?',
    });
    expect(ERRAND_TIMING).toEqual({ ask_before_days: 7, check_after_days: 1, ask_hour: 9, again_after_ms: WEEK, asks: 3 });
  });

  it('a renewal whose notice came later asks at once; none once its day came', () => {
    const late = RENEWS - 3 * DAY;
    expect(renewal(late)).toMatchObject({ state: 'noted', next_at: late });
    expect(newErrandCaseLife('renewal', KEY, '2026-12-20', RENEWS - 1)).toMatchObject({ next_at: RENEWS - 1 });
    expect(newErrandCaseLife('renewal', KEY, '2026-12-20', RENEWS)).toBeNull();
    expect(newErrandCaseLife('renewal', KEY, '2026-12-20', RENEWS + DAY)).toBeNull();
  });

  it('a bill asks the day after its due date; one whose ask had passed when it opened gets none, so no backlog', () => {
    const life = bill();
    expect(life).toMatchObject({ kind: 'bill', state: 'noted', due_at: DUE, next_at: BILL_ASK, asks: 0 });
    expect(stepErrandCase(life, { kind: 'timer', at: BILL_ASK })).toMatchObject({
      life: { state: 'asked', asks: 1 }, effects: ['surface'], errand_ask: true,
      because: 'its due date passed, and no email said it was paid: did you pay it?',
    });
    // Opened past its due date, before its ask: it still asks, at its time.
    expect(newErrandCaseLife('bill', KEY, '2026-12-15', DUE + DAY / 2)).toMatchObject({ next_at: BILL_ASK });
    expect(newErrandCaseLife('bill', KEY, '2026-12-15', BILL_ASK)).toMatchObject({ next_at: BILL_ASK });
    expect(newErrandCaseLife('bill', KEY, '2026-12-15', BILL_ASK + 1)).toBeNull();
  });

  it('asks at 9:00 where the owner is', () => {
    // New York in December is five hours behind UTC.
    expect(newErrandCaseLife('bill', KEY, '2026-12-15', DUE - 10 * DAY, 'America/New_York'))
      .toMatchObject({ due_at: Date.UTC(2026, 11, 15, 14), next_at: Date.UTC(2026, 11, 16, 14) });
    expect(errandDayAt('2026-12-15', 'Asia/Tokyo')).toBe(Date.UTC(2026, 11, 15, 0));
    expect(errandDayAt('2026-02-30')).toBeNull();
  });

  it('opens on a commitment key and a calendar day alone', () => {
    expect(aiAutomationErrandKey('wen_12')).toBe(KEY);
    expect(aiAutomationErrandOf(KEY)).toBe('wen_12');
    for (const key of ['wen_12', 'commitment:', 'commitment:two words', `commitment:${'x'.repeat(257)}`, 'invoice-book:inv_1', 7]) {
      expect(aiAutomationErrandOf(key)).toBeNull();
    }
    expect(newErrandCaseLife('bill', 'invoice-book:inv_1', '2026-12-15', DUE - DAY)).toBeNull();
    expect(newErrandCaseLife('bill', KEY, '15/12/2026', DUE - DAY)).toBeNull();
  });

  it('one ask at a time: none while it is open, nor while it waits on the company, nor once closed or held', () => {
    const open = asked(renewal());
    expect(stepErrandCase(open, { kind: 'timer', at: RENEWS - DAY })).toEqual({ life: open, effects: [],
      because: 'nothing waits on a timer' });
    expect(errandCaseNextTimerAt(renewal())).toBe(RENEWAL_ASK);
    expect(aiAutomationCaseNextTimerAt(renewal())).toBe(RENEWAL_ASK);
    expect(errandCaseNextTimerAt(open)).toBeUndefined();
    const cancelling = answer(open, 'cancel', RENEWAL_ASK + 1).life;
    expect(errandCaseNextTimerAt(cancelling)).toBeUndefined();
    expect(stepErrandCase(cancelling, { kind: 'timer', at: RENEWS - DAY }).effects).toEqual([]);
    expect(errandCaseNextTimerAt({ ...renewal(), handed_over: true })).toBeUndefined();
    expect(errandCaseNextTimerAt({ ...renewal(), closed: true })).toBeUndefined();
  });
});

describe('D-410 slice 12c — the owner\'s answers', () => {
  it('Keep it settles the renewal\'s commitment and closes the case', () => {
    expect(answer(asked(renewal()), 'keep', RENEWAL_ASK + 1)).toEqual({
      life: { ...asked(renewal()), state: 'kept', closed: true }, effects: ['close'], fulfil: true, because: 'you keep it',
    });
  });

  it('Cancel it sets the turn to the cancellation and waits for the company to confirm it', () => {
    expect(answer(asked(renewal()), 'cancel', RENEWAL_ASK + 1)).toEqual({
      life: { ...asked(renewal()), state: 'cancelling' }, effects: ['keep_going'], cancel: true,
      because: 'you cancel it: how to, and a draft for your yes if they take email',
    });
  });

  it('Paid settles the bill\'s commitment and closes the case', () => {
    expect(answer(asked(bill()), 'paid', BILL_ASK + 1)).toEqual({
      life: { ...asked(bill()), state: 'paid', closed: true }, effects: ['close'], fulfil: true, because: 'you paid it',
    });
  });

  it('Not yet asks again a week later; the third leaves it to the owner, with no more asks', () => {
    let life = asked(bill());
    let step = answer(life, 'not_yet', BILL_ASK + 60_000);
    expect(step).toEqual({ life: { ...life, state: 'unpaid', next_at: BILL_ASK + 60_000 + WEEK }, effects: [],
      because: 'not paid yet: asked again in a week' });
    expect(stepErrandCase(step.life, { kind: 'timer', at: BILL_ASK + WEEK }).effects).toEqual([]);
    expect(stepErrandCase(step.life, { kind: 'timer', at: BILL_ASK + 60_000 + WEEK })).toMatchObject({
      life: { state: 'asked', asks: 2 }, errand_ask: true, because: 'not paid yet, you said: did you pay it now?' });
    life = asked(step.life);
    step = answer(life, 'not_yet', life.next_at + 1);
    life = asked(step.life);
    expect(life.asks).toBe(3);
    step = answer(life, 'not_yet', life.next_at + 1);
    expect(step).toEqual({ life: { ...life, state: 'unpaid', handed_over: true }, effects: ['hand_over'],
      because: 'not paid yet, after 3 asks: yours from here' });
    expect(errandCaseNextTimerAt(step.life)).toBeUndefined();
  });

  it('an answer counts only to the ask that is open, and only from its own kind\'s answers', () => {
    expect(answer(renewal(), 'keep', RENEWAL_ASK - 1)).toEqual({ life: renewal(), effects: [], because: 'no ask of its is open' });
    expect(answer(asked(bill()), 'keep', BILL_ASK + 1)).toEqual({ life: asked(bill()), effects: [],
      because: 'an answer to another kind of errand' });
    expect(answer(asked(renewal()), 'paid', RENEWAL_ASK + 1).effects).toEqual([]);
    const kept = answer(asked(renewal()), 'keep', RENEWAL_ASK + 1).life;
    expect(answer(kept, 'cancel', RENEWAL_ASK + 2)).toEqual({ life: kept, effects: [], because: 'no ask of its is open' });
    const cancelling = answer(asked(renewal()), 'cancel', RENEWAL_ASK + 1).life;
    expect(answer(cancelling, 'keep', RENEWAL_ASK + 2).effects).toEqual([]);
  });
});

describe('D-410 slice 12c — its commitment, as its store says', () => {
  it('marked done closes it: a bill as paid; a renewal says no more than that', () => {
    expect(stepErrandCase(asked(bill()), commitment('done', BILL_ASK + 1))).toEqual({
      life: { ...asked(bill()), state: 'paid', closed: true }, effects: ['withdraw', 'close'], because: 'it was marked done' });
    expect(stepErrandCase(renewal(), commitment('done', RENEWS - 8 * DAY)).life).toMatchObject({ state: 'ended', closed: true });
  });

  it('cancelled closes it as cancelled only on the company\'s confirmation: otherwise as closed, even while cancelling', () => {
    const cancelling = answer(asked(renewal()), 'cancel', RENEWAL_ASK + 1).life;
    expect(stepErrandCase(cancelling, commitment('cancelled', RENEWS - DAY, { confirmed: true }))).toEqual({
      life: { ...cancelling, state: 'cancelled', closed: true }, effects: ['withdraw', 'close'],
      because: 'they confirmed it is cancelled' });
    expect(stepErrandCase(cancelling, commitment('cancelled', RENEWS - DAY))).toEqual({
      life: { ...cancelling, state: 'ended', closed: true }, effects: ['withdraw', 'close'],
      because: 'it was closed in your commitments' });
    // A company's confirmation after a no still says it was cancelled: its email is the proof, not the case's state.
    const refused = stepErrandCase(cancelling, { kind: 'no', at: RENEWS - 2 * DAY, cause: 'denied' }).life;
    expect(stepErrandCase(refused, commitment('cancelled', RENEWS - DAY, { confirmed: true })).life.state).toBe('cancelled');
  });

  it('its date came: undecided, it closes; cancelling with no confirmation, the owner is told it may have renewed', () => {
    expect(stepErrandCase(asked(renewal()), commitment('expired', RENEWS))).toEqual({
      life: { ...asked(renewal()), state: 'lapsed', closed: true }, effects: ['withdraw', 'close'],
      because: 'its date came with no decision' });
    const cancelling = answer(asked(renewal()), 'cancel', RENEWAL_ASK + 1).life;
    expect(stepErrandCase(cancelling, commitment('expired', RENEWS))).toEqual({
      life: { ...cancelling, state: 'lapsed', closed: true }, effects: ['withdraw', 'surface', 'close'],
      because: 'its date came with no confirmation that it was cancelled: it may have renewed' });
  });

  it('deleted closes it', () => {
    expect(stepErrandCase(asked(bill()), commitment('deleted', BILL_ASK + 1))).toEqual({
      life: { ...asked(bill()), state: 'ended', closed: true }, effects: ['withdraw', 'close'],
      because: 'it was deleted from your commitments' });
  });

  it('once closed, nothing more moves it: the host marking its own answer done included', () => {
    const kept = answer(asked(renewal()), 'keep', RENEWAL_ASK + 1).life;
    for (const fact of ['done', 'cancelled', 'expired', 'deleted', 'moved'] as const) {
      expect(stepErrandCase(kept, commitment(fact, RENEWAL_ASK + 2, { due_on: '2027-01-20' })).life).toEqual(kept);
    }
  });

  it('its date moved: not asked yet, the ask follows it; asked or unpaid, a later date holds the next ask', () => {
    const moved = stepErrandCase(renewal(), commitment('moved', RENEWS - 9 * DAY, { due_on: '2027-01-10' }));
    expect(moved).toEqual({ life: { ...renewal(), due_at: Date.UTC(2027, 0, 10, 9), next_at: Date.UTC(2027, 0, 3, 9) },
      effects: [], because: 'its date moved' });
    // Moved nearer, past its ask: it asks at once.
    const nearer = stepErrandCase(renewal(), commitment('moved', RENEWS - 9 * DAY, { due_on: '2026-12-14' })).life;
    expect(nearer.next_at).toBe(RENEWS - 9 * DAY);
    const unpaid = answer(asked(bill()), 'not_yet', BILL_ASK + 1).life;
    expect(stepErrandCase(unpaid, commitment('moved', BILL_ASK + 2, { due_on: '2027-01-31' })).life.next_at)
      .toBe(Date.UTC(2027, 1, 1, 9));
    expect(stepErrandCase(unpaid, commitment('moved', BILL_ASK + 2, { due_on: '2026-12-01' })).life.next_at)
      .toBe(unpaid.next_at);
    expect(stepErrandCase(renewal(), commitment('moved', RENEWS - 9 * DAY)).life).toEqual(renewal());
    expect(stepErrandCase(renewal(), commitment('moved', RENEWS - 9 * DAY, { due_on: 'soon' })).life).toEqual(renewal());
  });
});

describe('D-410 slice 12c — a company\'s email, and the owner holding the case', () => {
  const message = (read: Record<string, string | boolean>, unread = false): AiAutomationCaseEvent =>
    ({ kind: 'message', at: RENEWS - 5 * DAY, read, ...(unread ? { unread: true } : {}) });

  it('one that asks something is answered by a draft for the owner\'s yes; one that asks nothing is not', () => {
    expect(stepErrandCase(renewal(), message({ asks_something: true }))).toEqual({ life: renewal(), effects: ['keep_going'],
      because: 'the company asks you something: a reply in your voice, for your yes' });
    expect(stepErrandCase(renewal(), message({ asks_something: false }))).toEqual({ life: renewal(), effects: [],
      because: 'the company wrote, asking nothing' });
    expect(stepErrandCase(renewal(), message({}, true))).toEqual({ life: renewal(), effects: ['surface'],
      because: 'the company wrote, and Recued could not read it: yours to read' });
    const held = { ...renewal(), handed_over: true };
    expect(stepErrandCase(held, message({ asks_something: false })).effects).toEqual(['keep_going']);
    expect(ERRAND_VARIABLES.map((variable) => variable.name)).toEqual(['asks_something']);
    expect(AI_AUTOMATION_PLAYBOOK_VARIABLES.errand).toBe(ERRAND_VARIABLES);
    expect(AI_AUTOMATION_VARIABLE_WORDS.asks_something).toBe('asks you something');
  });

  it('a no hands it over; taken over, what it asked is withdrawn, and handed back it asks again', () => {
    const open = asked(renewal());
    expect(stepErrandCase(open, { kind: 'no', at: RENEWAL_ASK + 1, cause: 'denied' }).life)
      .toMatchObject({ state: 'escalated', handed_over: true });
    const kept = answer(open, 'keep', RENEWAL_ASK + 1).life;
    expect(stepErrandCase(kept, { kind: 'no', at: RENEWAL_ASK + 2, cause: 'denied' })).toEqual({ life: kept, effects: [],
      because: 'its errand is closed' });
    const taken = stepErrandCase(open, { kind: 'take_over', at: RENEWAL_ASK + 1 });
    expect(taken).toEqual({ life: { ...open, handed_over: true, taken_over: true }, effects: ['withdraw'],
      because: 'you took the case over' });
    const back = stepErrandCase(taken.life, { kind: 'hand_back', at: RENEWAL_ASK + 2 * DAY });
    expect(back).toEqual({ life: { ...open, state: 'noted', next_at: RENEWAL_ASK + 2 * DAY }, effects: ['work_newest'],
      because: 'you handed the case back' });
    expect(errandCaseNextTimerAt(back.life)).toBe(RENEWAL_ASK + 2 * DAY);
    // A bill already asked comes back as not paid yet, its next ask where it was when still ahead.
    const unpaidAsked = asked(answer(asked(bill()), 'not_yet', BILL_ASK + 1).life);
    const heldBill = stepErrandCase(unpaidAsked, { kind: 'take_over', at: BILL_ASK + 2 }).life;
    expect(stepErrandCase(heldBill, { kind: 'hand_back', at: BILL_ASK + 3 }).life)
      .toMatchObject({ state: 'unpaid', next_at: unpaidAsked.next_at, handed_over: false });
    expect(stepErrandCase(open, { kind: 'hand_back', at: RENEWAL_ASK + 1 })).toEqual({ life: open, effects: [],
      because: 'the case is not handed over' });
  });

  it('nothing moves into an errand\'s case, nor out of one', () => {
    expect(switchAiAutomationCasePlaybook(newSupportCaseLife(), 'errand', RENEWS)).toBeNull();
    expect(switchAiAutomationCasePlaybook(renewal(), 'support', RENEWS)).toBeNull();
    expect(switchAiAutomationCasePlaybook(renewal(), 'sales', RENEWS)).toBeNull();
  });

  it('every other playbook is about no errand: a commitment or an answer moves none of them', () => {
    const support = newSupportCaseLife();
    const invoice = newGettingPaidCaseLife('invoice-book:inv_1', '2026-12-15', DUE - 10 * DAY)!;
    for (const life of [support, invoice]) {
      for (const event of [commitment('done', DUE), { kind: 'errand_answer', at: DUE, answer: 'paid' } as const]) {
        expect(stepAiAutomationCase(life, event)).toMatchObject({ life, effects: [] });
      }
    }
    expect(stepAiAutomationCase(asked(bill()), { kind: 'errand_answer', at: BILL_ASK + 1, answer: 'paid' }))
      .toMatchObject({ life: { state: 'paid' }, fulfil: true });
  });
});

describe('D-410 slice 12c — kept, and read back', () => {
  it('is read back as written, and anything malformed is a new support case', () => {
    const life = answer(asked(bill()), 'not_yet', BILL_ASK + 1).life;
    expect(parseAiAutomationCaseLife(JSON.parse(JSON.stringify(life)))).toEqual(life);
    const held = stepErrandCase(asked(renewal()), { kind: 'take_over', at: RENEWAL_ASK + 1 }).life;
    expect(parseAiAutomationCaseLife(JSON.parse(JSON.stringify(held)))).toEqual(held);
    for (const broken of [{ kind: 'invoice' }, { commitment_key: 'wen_12' }, { asks: -1 }, { state: 'waiting' }, { next_at: 'soon' }]) {
      expect(parseAiAutomationCaseLife({ ...life, ...broken })).toEqual(newSupportCaseLife());
    }
  });

  it('says each state in the owner\'s words', () => {
    expect(Object.keys(ERRAND_STATE_WORDS)).toEqual([...ERRAND_STATES]);
    expect(ERRAND_STATE_WORDS.asked).toBe('Asked you');
    expect(ERRAND_STATE_WORDS.cancelled).toBe('Cancelled');
    expect(ERRAND_STATE_WORDS.ended).toBe('Closed in your commitments');
  });
});

describe('D-410 slice 12c — the ask, its words, and the setting', () => {
  it('offers each kind its own two answers', () => {
    expect(AI_AUTOMATION_ERRAND_ASK_KIND).toBe('ai_automation.errand');
    expect(AI_AUTOMATION_ERRAND_ASK_OPTIONS).toEqual({
      renewal: [{ id: 'keep', label: 'Keep it' }, { id: 'cancel', label: 'Cancel it' }],
      bill: [{ id: 'paid', label: 'Paid' }, { id: 'not_yet', label: 'Not yet' }],
    });
    for (const kind of ['renewal', 'bill'] as const) {
      expect(AI_AUTOMATION_ERRAND_ASK_OPTIONS[kind].map((option) => option.id)).toEqual([...AI_AUTOMATION_ERRAND_ANSWERS[kind]]);
    }
    expect(aiAutomationErrandAnswerFits('renewal', 'keep')).toBe(true);
    expect(aiAutomationErrandAnswerFits('renewal', 'paid')).toBe(false);
    expect(aiAutomationErrandAnswerFits('bill', 'yes')).toBe(false);
  });

  it('carries its case, its errand and which ask it was back to its handler', () => {
    const payload = { case_id: 'case-1', commitment_key: KEY, kind: 'bill', asked: 2 };
    expect(parseAiAutomationErrandAskPayload(payload)).toEqual(payload);
    for (const broken of [{ case_id: ' ' }, { commitment_key: 'wen_12' }, { kind: 'invoice' }, { asked: 0 }, { asked: 1.5 },
      { asked: '1' }]) {
      expect(parseAiAutomationErrandAskPayload({ ...payload, ...broken })).toBeNull();
    }
    expect(parseAiAutomationErrandAskPayload([payload])).toBeNull();
    // Its case is keyed by itself, never as a thread, an invoice's case or an order's, until it takes its email's thread.
    expect(aiAutomationErrandCaseKey('case_1')).toBe('errand:case_1');
    expect(isAiAutomationErrandCaseKey('errand:case_1')).toBe(true);
    expect(isAiAutomationErrandCaseKey('invoice:case_1')).toBe(false);
    expect(isAiAutomationErrandCaseKey('superseded:case_1')).toBe(false);
  });

  it('asks in the commitment\'s own words, with its date', () => {
    expect(aiAutomationErrandAskMessage({ kind: 'renewal', due_on: '2026-12-20',
      statement: 'Decide whether to keep Netflix Premium (15.99 GBP) before it renews' })).toEqual({
      title: 'Keep it, or cancel it?',
      text: 'Decide whether to keep Netflix Premium (15.99 GBP) before it renews on 20 December 2026.' });
    expect(aiAutomationErrandAskMessage({ kind: 'bill', due_on: '2026-12-15',
      statement: 'Pay Thames Water invoice 4471 (84.20 GBP). ' })).toEqual({
      title: 'Did you pay this bill?', text: 'Pay Thames Water invoice 4471 (84.20 GBP): it was due 15 December 2026.' });
    expect(aiAutomationErrandAskMessage({ kind: 'bill', due_on: 'soon', statement: 'Pay Acme' }).text).toBe('Pay Acme.');
  });

  it('tells the owner when it needs them, and that a case handed over is theirs', () => {
    expect(aiAutomationErrandNotice({ statement: 'Decide whether to keep Netflix before it renews' },
      'its date came with no confirmation that it was cancelled: it may have renewed', false)).toEqual({
      title: 'AI automation: an errand needs you',
      text: '"Decide whether to keep Netflix before it renews" needs you: its date came with no confirmation that it was'
        + ' cancelled: it may have renewed.' });
    expect(aiAutomationErrandNotice(undefined, 'not paid yet, after 3 asks: yours from here', true).text).toBe(
      'An errand needs you: not paid yet, after 3 asks: yours from here. The case is yours now: the automation asks you'
        + ' nothing more about it until you hand it back.');
  });

  it('is turned on on the mailbox\'s automation, as yes or left out', () => {
    const base = { switched_over: true, grid: { preset: 'balanced' } };
    expect(parseDishAiAutomation({ ...base, handles_errands: true })).toMatchObject({ ok: true, value: { handles_errands: true } });
    expect((parseDishAiAutomation(base) as { value?: Record<string, unknown> }).value?.handles_errands).toBeUndefined();
    for (const value of [false, 'yes', {}]) {
      expect(parseDishAiAutomation({ ...base, handles_errands: value }))
        .toEqual({ ok: false, reason: 'ai_automation.handles_errands is true, or left out' });
    }
    expect(AI_AUTOMATION_ERRAND_WORDS.setting).toBe('Handle bills and renewals');
    expect(AI_AUTOMATION_ERRAND_WORDS.does).toContain('it never pays or cancels anything itself');
    // Its note on its page names both states.
    expect(AI_AUTOMATION_ERRAND_WORDS.setting_note).toMatch(/^On, it asks you about each bill and renewal/u);
    expect(AI_AUTOMATION_ERRAND_WORDS.setting_note).toContain(' Off, they stay in your commitments, with their reminders.');
  });
});

describe('D-410 slice 12c, its third part — an errand\'s reply asks the owner every time (ruling 30)', () => {
  it('speaks in the owner\'s own name to a company: whatever its cell, the owner reads it first', () => {
    const clean = { reads: 'unmarked', from: 'billing@thameswater.example', sender_check: 'pass', alias_left: false } as const;
    expect(aiAutomationSendRule(clean)).toBeUndefined();
    expect(aiAutomationSendRule({ ...clean, errand: true })).toBe(AI_AUTOMATION_SEND_RULE_WORDS.errand);
    expect(AI_AUTOMATION_SEND_RULE_WORDS.errand).toBe('it is written in your own name, to a company you are a customer of');
    // With another reason beside it, both are said.
    expect(aiAutomationSendRule({ ...clean, errand: true, sender_check: 'unknown' }))
      .toBe(`${AI_AUTOMATION_SEND_RULE_WORDS.sender_unknown}; ${AI_AUTOMATION_SEND_RULE_WORDS.errand}`);
    const decided = decideInsideAiAutomation({
      automationId: 'dsh_desk', grid: { preset: 'hands_off' }, incident: 'routine', action: 4, actionBecause: 'Reply',
      term: 'reply', send: { isReply: true, reachLimited: true },
      tighten: { sendRule: aiAutomationSendRule({ ...clean, errand: true })! },
    });
    expect(decided).toMatchObject({ cell: 'ask_every_time', action: 'ask' });
  });
});

describe('D-410 slice 12c, its fourth part — What it does', () => {
  const facts = (on?: true): AiAutomationWhatFacts => ({
    automation_id: 'dsh_desk', name: 'Support desk',
    settings: { switched_over: true, grid: { preset: 'balanced' }, ...(on ? { handles_errands: true } : {}) },
    dish_on: true, sources: 'unreadable', knowledge: 'unreadable', lookups: [], data_apps: [], model_set_up: undefined,
    calls: 'unreadable', ask_channels: ['ui'], paused_all: { ai: false, server: false }, others: [], starts: 'unreadable',
    now: Date.UTC(2026, 11, 12, 9), time_zone: 'UTC',
  });
  const line = (on?: true) => aiAutomationWhatItDoes(facts(on)).sections
    .flatMap((section) => section.lines).find((each) => each.key === 'handles_errands');

  it('says it asks about the owner\'s bills and renewals, only while that is on, and where to change it', () => {
    expect(line(true)).toMatchObject({ text: AI_AUTOMATION_ERRAND_WORDS.does, where: { kind: 'automation_line' } });
    expect(line()).toBeUndefined();
  });
});
