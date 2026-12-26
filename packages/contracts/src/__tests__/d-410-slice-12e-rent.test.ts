/** D-410 slice 12e, its fourth part — rent (§7.5, ruling 34: "Yes, asking me first" and "One day you set"): a case per
 *  contract, its schedule from the one day of the month the owner sets (the 1st unless they change it), its reminders 7
 *  and 14 days after it at 9:00 where the owner is, never on the day itself, each passed over when the statement shows
 *  nothing owing; a tenant who says they paid, asks for time, pushes back or writes what could not be read is the
 *  owner's; the reminder in fixed words from the statement, asked of the owner every time; and the setting. */
import { describe, expect, it } from 'vitest';

import {
  AI_AUTOMATION_REPLY_KINDS, aiAutomationRentReminderSettles, aiAutomationReplyTerms, parseDishAiAutomation,
} from '../ai-automation.js';
import { gridAdmission } from '../ai-automation-admission.js';
import {
  AI_AUTOMATION_PLAYBOOKS, AI_AUTOMATION_PLAYBOOK_VARIABLES, RENT_STATES, RENT_STATE_WORDS, RENT_TIMING, RENT_VARIABLES,
  aiAutomationCaseNextTimerAt, newCommentCaseLife, newErrandCaseLife, newGettingPaidCaseLife, newOrderCaseLife, newOutreachCaseLife,
  newRentCaseLife, newStoreOrderCaseLife, newSupportCaseLife, parseAiAutomationCaseLife, rentCaseNextTimerAt,
  rentReminderAt, rentScheduleAt, stepAiAutomationCase, stepRentCase, switchAiAutomationCasePlaybook,
  switchToHiringCase, switchToTenantRequestCase, type AiAutomationCaseEvent, type AiAutomationCaseLife, type AiAutomationPlaybookId,
  type RentCaseLife,
} from '../ai-automation-playbook.js';
import {
  AI_AUTOMATION_RENT_ALWAYS_ASKS, AI_AUTOMATION_RENT_ASK_OPTIONS, AI_AUTOMATION_RENT_DENY_WORDS,
  AI_AUTOMATION_RENT_REMINDER_WORDS, aiAutomationRentAskMessage, aiAutomationRentAskRows, aiAutomationRentCaseKey,
  aiAutomationRentCurrencyOf, aiAutomationRentNotice, aiAutomationRentOwes, aiAutomationRentReminderCall, aiAutomationRentReminderEmail,
  aiAutomationRentTenantOf, isAiAutomationRentCaseKey, parseAiAutomationRentAskPayload, type AiAutomationRentTenancy,
} from '../ai-automation-rent.js';
import { aiAutomationTurnSource } from '../ai-automation.js';
import {
  TENANT_RENT_DUE_DAY_DEFAULT, TENANT_RENT_DUE_DAY_MAX, parseAiAutomationTenantRequestsSetting, tenantRentDueDayOf,
} from '../ai-automation-tenant-request.js';
import { stopListRefusalOf } from '../outreach-stop-list.js';
import type { AdmissionDecision } from '../policy-enforcement.js';

const DAY = 86_400_000;
const CONTRACT = 'rc_01HZY3K8Q2';
/** 9:00 UTC on a day of December 2026, or of another month. */
const at9 = (day: number, month = 11, year = 2026): number => Date.UTC(year, month, day, 9);
/** Opened on 3 December 2026 at noon UTC, its rent falling due on the 1st. */
const OPENED = Date.UTC(2026, 11, 3, 12);
const opened = (due_day = 1, at = OPENED, time_zone?: string): RentCaseLife => newRentCaseLife(CONTRACT, due_day, at, time_zone)!;
const timer = (life: RentCaseLife, at: number) => stepRentCase(life, { kind: 'timer', at });
const sent = (life: RentCaseLife, at: number): RentCaseLife =>
  stepRentCase(life, { kind: 'reply_sent', at, by: 'automation', offers_fix: false, reminder: true }).life;
/** Asked: its first reminder's time came while the statement showed rent owing. */
const asked = (): RentCaseLife => timer(opened(), at9(8)).life;
const says = (life: RentCaseLife, read: Record<string, string | boolean>, extra: Partial<Extract<AiAutomationCaseEvent, { kind: 'message' }>> = {}) =>
  stepRentCase(life, { kind: 'message', at: at9(9), read, authenticated: true, ...extra });

describe('D-410 slice 12e, its fourth part — the rent setting: one day of the month and the owner\'s currency', () => {
  it('names the mailbox its reminders go from and the currency; the day is the 1st unless set, 1 to 28', () => {
    expect(parseAiAutomationTenantRequestsSetting({ rent: { from: ' gmail-main ', currency: 'gbp' } }))
      .toEqual({ setting: { rent: { from: 'gmail-main', currency: 'GBP' } } });
    // The 1st is the day when none is set, so it is kept as none.
    expect(parseAiAutomationTenantRequestsSetting({ rent: { from: 'gmail-main', currency: 'GBP', due_day: 1 } }))
      .toEqual({ setting: { rent: { from: 'gmail-main', currency: 'GBP' } } });
    expect(parseAiAutomationTenantRequestsSetting({ rent: { from: 'gmail-main', currency: 'EUR', due_day: 28 } }))
      .toEqual({ setting: { rent: { from: 'gmail-main', currency: 'EUR', due_day: 28 } } });
    expect(TENANT_RENT_DUE_DAY_MAX).toBe(28);
    expect(TENANT_RENT_DUE_DAY_DEFAULT).toBe(1);
    expect(tenantRentDueDayOf({})).toBe(1);
    expect(tenantRentDueDayOf({ due_day: 15 })).toBe(15);
  });

  it('keeps its contractors beside it, and the automation keeps both', () => {
    const contractors = { plumbing: { name: 'Pipe & Co', email: 'jobs@pipe.example' } };
    expect(parseAiAutomationTenantRequestsSetting({ contractors, rent: { from: 'gmail-main', currency: 'GBP' } }))
      .toEqual({ setting: { contractors, rent: { from: 'gmail-main', currency: 'GBP' } } });
    const parsed = parseDishAiAutomation({ switched_over: true, grid: { preset: 'balanced' }, tenant_requests: { rent: { from: 'gmail-main', currency: 'usd', due_day: 5 } } });
    expect(parsed).toMatchObject({ ok: true, value: { tenant_requests: { rent: { from: 'gmail-main', currency: 'USD', due_day: 5 } } } });
  });

  // 2026-12-24 — Rental Book keeps one currency for the whole pack, so an automation need not name one.
  it('its currency left out, or blank, is none of its own', () => {
    for (const currency of [{}, { currency: '' }, { currency: '  ' }]) {
      expect(parseAiAutomationTenantRequestsSetting({ rent: { from: 'gmail-main', ...currency, due_day: 5 } }))
        .toEqual({ setting: { rent: { from: 'gmail-main', due_day: 5 } } });
    }
  });

  it('refuses a day no month always has, a currency that is not a code, no mailbox, or anything more', () => {
    const refused = (rent: unknown): string | undefined => {
      const parsed = parseAiAutomationTenantRequestsSetting({ rent });
      return 'error' in parsed ? parsed.error : undefined;
    };
    for (const due_day of [0, 29, 31, 1.5, '1', -1]) {
      expect(refused({ from: 'gmail-main', currency: 'GBP', due_day })).toBe('tenant_requests.rent.due_day is a day of the month, 1 to 28');
    }
    for (const currency of ['pounds', '£', 'GB', 12, null, ['GBP']]) {
      expect(refused({ from: 'gmail-main', currency })).toBe('tenant_requests.rent.currency is a currency\'s three-letter code, such as GBP');
    }
    expect(refused({ currency: 'GBP' })).toBe('tenant_requests.rent.from must name a mailbox');
    expect(refused({ from: 'gmail-main', currency: 'GBP', amount: '950' })).toBe('tenant_requests.rent does not take amount');
    expect(refused('GBP')).toBe('tenant_requests.rent must be an object: the mailbox its reminders go from');
    expect(parseAiAutomationTenantRequestsSetting({ rents: {} })).toEqual({ error: 'tenant_requests does not take rents' });
  });
});

describe('a rent case\'s schedule: 7 and 14 days after the day rent falls due, at 9:00 where the owner is', () => {
  it('opens on a live contract waiting for the month\'s first reminder, a week after the day it fell due', () => {
    expect(opened()).toEqual({
      playbook: 'rent', state: 'watching', contract_id: CONTRACT, due_day: 1, due_on: '2026-12-01', slot: 0, next_at: at9(8),
      reminders: 0, closed: false, handed_over: false, reopened: 0,
    });
    expect(rentReminderAt('2026-12-01', 1)).toBe(at9(8));
    expect(rentReminderAt('2026-12-01', 2)).toBe(at9(15));
    expect(RENT_TIMING).toEqual({ reminders: 2, first_after_days: 7, every_days: 7, remind_hour: 9, owner_wrote_days: 7 });
    expect(rentCaseNextTimerAt(opened())).toBe(at9(8));
    expect(aiAutomationCaseNextTimerAt(opened())).toBe(at9(8));
  });

  it('a reminder whose time passed before it opened is passed over: switching rent on sends no backlog', () => {
    // Between the month's two reminders: its second, on the 15th.
    expect(opened(1, at9(10))).toMatchObject({ due_on: '2026-12-01', slot: 1, next_at: at9(15) });
    // After both: next month's first.
    expect(opened(1, at9(16))).toMatchObject({ due_on: '2027-01-01', slot: 0, next_at: at9(8, 0, 2027) });
    // At a reminder's very time, it is still to come.
    expect(opened(1, at9(8))).toMatchObject({ due_on: '2026-12-01', slot: 0, next_at: at9(8) });
  });

  it('a day late in the month reminds in the next: due on the 28th, its reminders on the 5th and the 12th', () => {
    expect(opened(28)).toMatchObject({ due_day: 28, due_on: '2026-11-28', slot: 0, next_at: at9(5) });
    expect(rentScheduleAt(28, at9(6))).toEqual({ due_on: '2026-11-28', slot: 1, next_at: at9(12) });
    expect(rentScheduleAt(28, at9(13))).toEqual({ due_on: '2026-12-28', slot: 0, next_at: at9(4, 0, 2027) });
    // February has 28 days: its rent on the 28th is reminded on 7 and 14 March.
    expect(rentReminderAt('2027-02-28', 1)).toBe(at9(7, 2, 2027));
  });

  it('9:00 where the owner is, by their zone', () => {
    // 9:00 in New York (UTC-5 in December) is 14:00 UTC; in Sydney (UTC+11), 22:00 UTC the day before.
    expect(opened(1, OPENED, 'America/New_York').next_at).toBe(Date.UTC(2026, 11, 8, 14));
    expect(opened(1, OPENED, 'Australia/Sydney').next_at).toBe(Date.UTC(2026, 11, 7, 22));
  });

  it('opens on nothing it cannot read: no contract\'s id, or a day rent cannot fall due on', () => {
    for (const due_day of [0, 29, 1.5, Number.NaN]) expect(newRentCaseLife(CONTRACT, due_day, OPENED)).toBeNull();
    expect(newRentCaseLife('', 1, OPENED)).toBeNull();
    expect(newRentCaseLife('rc\n1', 1, OPENED)).toBeNull();
  });
});

describe('its timer: each reminder asked of the owner while the statement shows rent owing', () => {
  it('waits for its time, then asks the month\'s first; sent, the second a week on; then next month\'s', () => {
    expect(timer(opened(), at9(8) - 1)).toMatchObject({ effects: [], because: 'not yet due' });
    const first = timer(opened(), at9(8));
    expect(first).toEqual({
      life: { ...opened(), state: 'reminding', due_on: '2026-12-01', slot: 1, next_at: at9(15), reminded: true },
      effects: ['remind'], because: 'the rent due on 2026-12-01 is owing: its reminder 1',
    });
    const one = sent(first.life, at9(8) + 60_000);
    expect(one).toMatchObject({ reminders: 1, reminded: false, slot: 1, next_at: at9(15) });
    const second = timer(one, at9(15));
    expect(second).toMatchObject({ life: { due_on: '2026-12-01', slot: 2, next_at: at9(8, 0, 2027), reminded: true },
      effects: ['remind'], because: 'the rent due on 2026-12-01 is owing: its reminder 2' });
    const two = sent(second.life, at9(15) + 60_000);
    expect(timer(two, at9(8, 0, 2027))).toMatchObject({ life: { due_on: '2027-01-01', slot: 1, next_at: at9(15, 0, 2027) },
      effects: ['remind'], because: 'the rent due on 2027-01-01 is owing: its reminder 1' });
  });

  it('a timer that came late asks only the latest whose time came, passing over those before it', () => {
    // Down from the 7th to the 16th: the month's second is asked, its first never.
    expect(timer(opened(), at9(16))).toMatchObject({ life: { due_on: '2026-12-01', slot: 2, next_at: at9(8, 0, 2027) },
      effects: ['remind'] });
    // Down for two months: February's second.
    expect(timer(opened(), at9(20, 1, 2027))).toMatchObject({ life: { due_on: '2027-02-01', slot: 2, next_at: at9(8, 2, 2027) } });
  });

  it('one still asked when the next comes is withdrawn: the new one says what is owing now', () => {
    expect(timer(asked(), at9(15)).effects).toEqual(['withdraw', 'remind']);
  });

  it('a case closed, or the owner\'s, has no timer', () => {
    const held = says(asked(), { says_rent_paid: true }).life;
    expect(rentCaseNextTimerAt(held)).toBeUndefined();
    expect(timer(held, at9(15))).toMatchObject({ effects: [], because: 'nothing waits on a timer' });
    const ended = stepRentCase(opened(), { kind: 'rent', at: at9(4), fact: 'ended' }).life;
    expect(rentCaseNextTimerAt(ended)).toBeUndefined();
  });
});

describe('what the statement, the setting and the owner tell it', () => {
  it('nothing owing at a reminder\'s time passes that reminder over, and the case watches on', () => {
    const passed = stepRentCase(opened(), { kind: 'rent', at: at9(8), fact: 'not_owing' });
    expect(passed).toEqual({ life: { ...opened(), slot: 1, next_at: at9(15), state: 'watching', reminded: false }, effects: [],
      because: 'their statement shows nothing owing' });
    expect(stepRentCase(passed.life, { kind: 'rent', at: at9(15), fact: 'not_owing' }).life)
      .toMatchObject({ due_on: '2026-12-01', slot: 2, next_at: at9(8, 0, 2027) });
  });

  it('nothing owing while a reminder is still asked withdraws it, and its schedule stays', () => {
    expect(stepRentCase(asked(), { kind: 'rent', at: at9(10), fact: 'not_owing' })).toEqual({
      life: { ...asked(), state: 'watching', reminded: false }, effects: ['withdraw'], because: 'their statement shows nothing owing',
    });
  });

  it('the day of the month changed moves its reminders, from now, withdrawing one asked under the old day', () => {
    expect(stepRentCase(asked(), { kind: 'rent', at: at9(10), fact: 'due_moved', due_day: 15 })).toEqual({
      life: { ...asked(), due_day: 15, due_on: '2026-12-15', slot: 0, next_at: at9(22), reminded: false }, effects: ['withdraw'],
      because: 'its rent now falls due on day 15 of the month',
    });
    expect(stepRentCase(opened(), { kind: 'rent', at: at9(4), fact: 'due_moved', due_day: 1 }))
      .toMatchObject({ effects: [], because: 'its day of the month is as it was' });
    expect(stepRentCase(opened(), { kind: 'rent', at: at9(4), fact: 'due_moved', due_day: 31 }))
      .toMatchObject({ effects: [], because: 'its day of the month is none rent can fall due on' });
  });

  it('the owner\'s No skips that reminder alone: nothing is handed over, and the next comes in its time', () => {
    const skipped = stepRentCase(asked(), { kind: 'rent', at: at9(9), fact: 'skipped' });
    expect(skipped).toEqual({ life: { ...asked(), reminded: false }, effects: [], because: 'you said not this one' });
    expect(skipped.life.handed_over).toBe(false);
    expect(rentCaseNextTimerAt(skipped.life)).toBe(at9(15));
  });

  it('its tenancy ended, or gone from the book, closes it; a case the owner holds stays theirs', () => {
    expect(stepRentCase(asked(), { kind: 'rent', at: at9(9), fact: 'ended' })).toEqual({
      life: { ...asked(), state: 'ended', closed: true, reminded: false }, effects: ['withdraw', 'close'], because: 'its tenancy ended',
    });
    const held = says(asked(), { asks_for_time: true }).life;
    expect(stepRentCase(held, { kind: 'rent', at: at9(9), fact: 'ended' })).toEqual({ life: held, effects: [],
      because: 'its tenancy ended: the case stays yours until you hand it back' });
  });

  it('the owner writing in its thread withdraws what waits, and no reminder goes within a week of it', () => {
    const wrote = stepRentCase(opened(), { kind: 'reply_sent', at: at9(7), by: 'owner', offers_fix: false });
    expect(wrote).toEqual({ life: { ...opened(), slot: 1, next_at: at9(15), reminded: false }, effects: ['withdraw'],
      because: 'you wrote in the thread' });
  });

  it('a grid\'s refusal, or a send that failed, is the owner\'s: escalated, as in every playbook', () => {
    expect(stepRentCase(asked(), { kind: 'no', at: at9(9), cause: 'not_allowed' })).toMatchObject({
      life: { state: 'escalated', handed_over: true }, effects: ['surface', 'hand_over'],
    });
    expect(stepRentCase(asked(), { kind: 'no', at: at9(9), cause: 'vendor_error' }).effects).toEqual(['surface', 'hand_over']);
  });
});

describe('the tenant\'s email in their rent case: their word is the owner\'s, and Recued records no payment', () => {
  it('reads what they say of paying, and (its sixth part, ruling 36) a repair they report, and only that', () => {
    expect(AI_AUTOMATION_PLAYBOOK_VARIABLES.rent).toBe(RENT_VARIABLES);
    expect(RENT_VARIABLES.map((variable) => [variable.name, variable.kind])).toEqual([
      ['says_rent_paid', 'yes_no'], ['asks_for_time', 'yes_no'], ['disputes_rent', 'yes_no'], ['repair', 'text'], ['essential', 'yes_no'],
    ]);
    expect(AI_AUTOMATION_PLAYBOOKS).toContain('rent');
  });

  it('says they paid, asks for time, pushes back or could not be read: withdrawn, told and handed over', () => {
    expect(says(asked(), { says_rent_paid: true })).toEqual({
      life: { ...asked(), state: 'says_paid', handed_over: true, reminded: false }, effects: ['withdraw', 'surface', 'hand_over'],
      because: 'they say they paid: yours to check and record',
    });
    expect(says(asked(), { asks_for_time: true })).toMatchObject({ life: { state: 'asks_time', handed_over: true },
      effects: ['withdraw', 'surface', 'hand_over'], because: 'they ask for time to pay: yours to answer' });
    // Pushing back raises the case's rank too, and wins over asking for time: withholding rent is no request for time.
    expect(says(asked(), { disputes_rent: true, asks_for_time: true })).toMatchObject({ life: { state: 'disputed' },
      effects: ['withdraw', 'raise', 'surface', 'hand_over'], because: 'they dispute the rent' });
    // Saying they paid wins over both: a tenant who says they paid is read as disputing what their statement shows too,
    // and is theirs to check and record, not a dispute (measured live).
    expect(says(asked(), { says_rent_paid: true, disputes_rent: true, asks_for_time: true })).toMatchObject({
      life: { state: 'says_paid' }, effects: ['withdraw', 'surface', 'hand_over'], because: 'they say they paid: yours to check and record' });
    expect(says(asked(), {}, { unread: true })).toMatchObject({ life: { state: 'reminding', handed_over: true },
      effects: ['withdraw', 'surface', 'hand_over'], because: 'they wrote about the rent, and Recued could not read it: yours to read' });
    // With nothing asked, nothing is withdrawn.
    expect(says(opened(), { says_rent_paid: true }).effects).toEqual(['surface', 'hand_over']);
  });

  it('an email that says none of them is answered as any email is; in a case the owner holds, only drafted', () => {
    expect(says(asked(), { says_rent_paid: false, asks_for_time: false, disputes_rent: false }))
      .toEqual({ life: asked(), effects: ['keep_going'], because: 'a new message from the tenant' });
    const held = says(asked(), { says_rent_paid: true }).life;
    expect(says(held, { asks_for_time: true })).toEqual({ life: held, effects: ['keep_going'],
      because: 'a new message in a case you hold: the AI only drafts' });
    expect(says(held, { disputes_rent: true }).effects).toEqual(['raise', 'keep_going']);
  });

  it('an email about a tenancy no longer chased is the owner\'s to read, and its case stays closed', () => {
    const ended = stepRentCase(opened(), { kind: 'rent', at: at9(4), fact: 'ended' }).life;
    expect(says(ended, { says_rent_paid: true })).toEqual({ life: ended, effects: ['surface'],
      because: 'they wrote about a tenancy whose rent Recued no longer chases: yours to read' });
  });

  it('handed back, a reminder whose time came while the owner held it is passed over; it watches again', () => {
    const held = says(asked(), { says_rent_paid: true }).life;
    const back = stepRentCase(held, { kind: 'hand_back', at: at9(20) });
    expect(back).toMatchObject({ life: { state: 'watching', handed_over: false, due_on: '2026-12-01', slot: 2,
      next_at: at9(8, 0, 2027) }, effects: ['work_newest'], because: 'you handed the case back' });
    // Taken over, then handed back before its next reminder: its schedule stays.
    const taken = stepRentCase(opened(), { kind: 'take_over', at: at9(4) });
    expect(taken).toMatchObject({ life: { handed_over: true, taken_over: true }, effects: ['withdraw'] });
    const returned = stepRentCase(taken.life, { kind: 'hand_back', at: at9(5) }).life;
    expect(returned).toEqual(opened());
  });
});

describe('a rent case stays one: kept, parsed, and never moved to or from another playbook', () => {
  it('is stepped through the one dispatcher, with the owner\'s zone', () => {
    const life = opened(1, OPENED, 'America/New_York');
    expect(stepAiAutomationCase(life, { kind: 'timer', at: Date.UTC(2026, 11, 8, 14) }, { time_zone: 'America/New_York' }))
      .toMatchObject({ life: { slot: 1, next_at: Date.UTC(2026, 11, 15, 14) }, effects: ['remind'] });
  });

  it('round-trips as stored; one that is not a rent case\'s is a new support case', () => {
    for (const life of [opened(), asked(), says(asked(), { says_rent_paid: true }).life,
      stepRentCase(opened(), { kind: 'take_over', at: at9(4) }).life]) {
      expect(parseAiAutomationCaseLife(JSON.parse(JSON.stringify(life)))).toEqual(life);
    }
    for (const broken of [{ slot: 3 }, { due_day: 29 }, { due_on: '2026-02-30' }, { state: 'paid' }, { contract_id: '' },
      { reminders: -1 }, { next_at: 'soon' }]) {
      expect(parseAiAutomationCaseLife({ ...opened(), ...broken })).toEqual(newSupportCaseLife());
    }
  });

  it('nothing moves into it or out of it: not by placing, nor by its sender being a tenant', () => {
    expect(switchAiAutomationCasePlaybook(opened(), 'support', OPENED)).toBeNull();
    expect(switchAiAutomationCasePlaybook(newSupportCaseLife(), 'rent', OPENED)).toBeNull();
    expect(switchToTenantRequestCase(opened(), CONTRACT)).toBeNull();
  });

  it('every state in the owner\'s words; every other playbook keeps no rent', () => {
    expect(Object.keys(RENT_STATE_WORDS)).toEqual([...RENT_STATES]);
    expect(RENT_STATE_WORDS.watching).toBe('Watching their statement');
    const lives: Record<Exclude<AiAutomationPlaybookId, 'rent'>, AiAutomationCaseLife> = {
      support: newSupportCaseLife(),
      sales: switchAiAutomationCasePlaybook(newSupportCaseLife(), 'sales', OPENED)!,
      booking: switchAiAutomationCasePlaybook(newSupportCaseLife(), 'booking', OPENED)!,
      order: newOrderCaseLife('ord:off_1:sub_1'),
      outreach: newOutreachCaseLife('watch-1', OPENED),
      getting_paid: newGettingPaidCaseLife('invoice-book:inv_1', '2027-02-01', OPENED)!,
      errand: newErrandCaseLife('renewal', 'commitment:wen_1', '2027-02-01', OPENED)!,
      store_order: newStoreOrderCaseLife('shopify', { order_id: 'gid://shopify/Order/1', name: '#1001', paid: true,
        fulfilled: false, delivered: false, cancelled: false, refunded: false }, OPENED)!,
      tenant_request: switchToTenantRequestCase(newSupportCaseLife(), CONTRACT)!,
      hiring: switchToHiringCase(newSupportCaseLife(), 'greenhouse')!,
      // D-410 slice 12g — a comment's case.
      comment: newCommentCaseLife('ana-channel', { thread_id: 'Ugx1' }, { name: 'Ana' }, OPENED)!,
    };
    expect(Object.keys(lives).sort()).toEqual(AI_AUTOMATION_PLAYBOOKS.filter((id) => id !== 'rent').sort());
    for (const [playbook, life] of Object.entries(lives)) {
      expect(life.playbook).toBe(playbook);
      for (const fact of ['not_owing', 'due_moved', 'skipped', 'ended'] as const) {
        const step = stepAiAutomationCase(life, { kind: 'rent', at: OPENED, fact, due_day: 5 });
        expect(step, `${playbook} ${fact}`).toEqual({ life, effects: [], because: expect.stringMatching(/keeps no rent$/u) });
      }
    }
  });
});

const TENANCY: AiAutomationRentTenancy = {
  contract_id: CONTRACT, tenant_name: 'Ana Lima', unit: 'Flat 2, Harbour House', balance: '950.0000', tenant_email: 'Ana@Example.test',
};

describe('the reminder: Recued\'s fixed words from the statement, to the tenant\'s email in Rental Book', () => {
  it('says what the statement shows owing, in the owner\'s currency, and the day the month\'s rent fell due', () => {
    expect(aiAutomationRentReminderEmail({ tenancy: TENANCY, currency: 'GBP', due_on: '2026-12-01', reminder: 1 })).toEqual({
      subject: 'Rent reminder: Flat 2, Harbour House',
      body: 'Hello Ana Lima,\n\nThis is a reminder that the rent for Flat 2, Harbour House was due on 1 December 2026, and your'
        + ' statement shows £950.00 owing.\n\nIf you have already paid it, thank you, and please reply to say so.',
    });
    expect(aiAutomationRentReminderEmail({ tenancy: TENANCY, currency: 'GBP', due_on: '2026-12-01', reminder: 2 })?.body)
      .toBe('Hello Ana Lima,\n\nThis is a reminder that the rent for Flat 2, Harbour House was due on 1 December 2026, and your'
        + ' statement still shows £950.00 owing. Could you reply with the day it will be paid?\n\nIf you have already paid'
        + ' it, thank you, and please reply to say so.');
    // Without a name or a unit, it says neither.
    expect(aiAutomationRentReminderEmail({ tenancy: { balance: '20' }, currency: 'EUR', due_on: '2026-12-01', reminder: 1 }))
      .toMatchObject({ subject: 'Rent reminder', body: expect.stringMatching(/^Hello,\n\nThis is a reminder that your rent was due on/u) });
  });

  // 2026-12-24 — Rental Book's owner says their currency there once, for every page of the pack and for this.
  it('is in the automation\'s own currency, else the one Rental Book keeps; said nowhere, its amount has two decimals and no sign', () => {
    const book = { ...TENANCY, balance: '1950.5000', currency: 'GBP' };
    expect(aiAutomationRentCurrencyOf({ currency: 'EUR' }, book)).toBe('EUR');
    expect(aiAutomationRentCurrencyOf({}, book)).toBe('GBP');
    // Its rent turned off since, or its tenancy not read.
    expect(aiAutomationRentCurrencyOf(undefined, book)).toBe('GBP');
    expect(aiAutomationRentCurrencyOf({ currency: 'EUR' }, undefined)).toBe('EUR');
    expect(aiAutomationRentCurrencyOf({}, TENANCY)).toBeUndefined();
    const said = (currency: string | undefined) =>
      aiAutomationRentReminderEmail({ tenancy: book, currency, due_on: '2026-12-01', reminder: 1 })!.body;
    expect(said('GBP')).toContain('your statement shows £1,950.50 owing.');
    expect(said(undefined)).toContain('your statement shows 1,950.50 owing.');
    expect(aiAutomationRentNotice(book, undefined, 'x', false).text)
      .toBe('The rent for Flat 2, Harbour House (Ana Lima, 1,950.50 owing) needs you: x.');
  });

  it('owing is a balance above nothing; the tenant is their email when an email can go to it', () => {
    expect(['950.0000', '0.01'].map(aiAutomationRentOwes)).toEqual([true, true]);
    expect(['0', '0.0000', '-25.00', '', ' ', 'NaN', 'abc', undefined].map(aiAutomationRentOwes)).toEqual(Array(8).fill(false));
    expect(aiAutomationRentTenantOf(TENANCY)).toBe('ana@example.test');
    expect(aiAutomationRentTenantOf({})).toBeUndefined();
    expect(aiAutomationRentTenantOf({ tenant_email: 'not an email' })).toBeUndefined();
  });

  it('is one call, keyed by its month and its place in it, its rows what the owner reads', () => {
    const call = aiAutomationRentReminderCall({ tenancy: TENANCY, currency: 'GBP', due_on: '2026-12-01', reminder: 2,
      from: 'gmail-main', ai_line: 'Sent by AI for Lima Lettings' });
    if (!call.ok) throw new Error(call.detail);
    expect(call.args).toEqual({ contract_id: CONTRACT, due_on: '2026-12-01', reminder: 2, to: 'ana@example.test', from: 'gmail-main',
      subject: 'Rent reminder: Flat 2, Harbour House', body: expect.stringContaining('still shows £950.00 owing') });
    expect(call.settles).toBe('rent_reminder:rc_01HZY3K8Q2@2026-12-01#2');
    expect(call.settles).toBe(aiAutomationRentReminderSettles(CONTRACT, '2026-12-01', 2));
    expect(call.send_rule).toBeUndefined();
    expect(call.rows?.map((row) => row.label)).toEqual(['Reminder', 'Ends with', 'To', 'Subject', 'Tenancy', 'Which']);
    expect(call.rows?.at(-1)).toEqual({ label: 'Which', value: 'Reminder 2 of 2 for the rent due on 1 December 2026' });
    expect(call.rows?.find((row) => row.label === 'Tenancy')?.value).toBe('Flat 2, Harbour House, Ana Lima');
  });

  it('a tenant whose email changed since their reminders began is asked about by its own rule', () => {
    const call = aiAutomationRentReminderCall({ tenancy: TENANCY, currency: 'GBP', due_on: '2026-12-01', reminder: 1,
      from: 'gmail-main', sent_to: 'old@example.test' });
    expect(call).toMatchObject({ ok: true, send_rule: AI_AUTOMATION_RENT_REMINDER_WORDS.tenant_changed });
    expect(call.ok && call.rows?.find((row) => row.label === 'Earlier reminders went to')?.value).toBe('old@example.test');
    expect(aiAutomationRentReminderCall({ tenancy: TENANCY, currency: 'GBP', due_on: '2026-12-01', reminder: 1, from: 'gmail-main',
      sent_to: 'ANA@example.test' })).not.toHaveProperty('send_rule');
  });

  it('none is prepared with nobody to send it to, nothing owing, or nothing to say', () => {
    const refused = (over: Partial<AiAutomationRentTenancy>, due_on = '2026-12-01', reminder = 1) => {
      const call = aiAutomationRentReminderCall({ tenancy: { ...TENANCY, ...over }, currency: 'GBP', due_on, reminder, from: 'gmail-main' });
      return call.ok ? undefined : call.detail;
    };
    expect(refused({ tenant_email: undefined })).toBe(AI_AUTOMATION_RENT_REMINDER_WORDS.no_tenant);
    expect(refused({ balance: '0.0000' })).toBe(AI_AUTOMATION_RENT_REMINDER_WORDS.nothing_owed);
    expect(refused({ balance: undefined })).toBe(AI_AUTOMATION_RENT_REMINDER_WORDS.nothing_owed);
    expect(refused({}, '2026-02-30')).toBe(AI_AUTOMATION_RENT_REMINDER_WORDS.no_text);
    expect(refused({}, '2026-12-01', 3)).toBe(AI_AUTOMATION_RENT_REMINDER_WORDS.no_text);
    expect(refused({}, '2026-12-01', 0)).toBe(AI_AUTOMATION_RENT_REMINDER_WORDS.no_text);
  });

  it('is a notice about the tenant\'s own rent, which the stop list does not hold back', () => {
    expect(AI_AUTOMATION_REPLY_KINDS).toContain('rent_reminder');
    expect(aiAutomationReplyTerms('rent_reminder')).toEqual([expect.objectContaining({ term: 'send', purpose: { is: 'notice' },
      counterparty: { kind: 'person', from: [{ arg: 'to' }] } })]);
    const listed = () => ({ added_at: 1, added_by: 'automation' as const, dish_id: 'dsh_1' });
    expect(stopListRefusalOf(aiAutomationReplyTerms('rent_reminder'), { to: 'ana@example.test', body: 'Rent' }, listed)).toBeUndefined();
  });
});

const ASK: AdmissionDecision = {
  verdict: 'ask', risk_tier: 'write', detail: '', authorization_provenance: { pre_lift_approval: 'ask' },
};

describe('the owner\'s ask: every reminder, whatever the automation\'s grid, and a No hands nothing over', () => {
  it('asks under the most open grid with Auto on, saying why; never lets one go on its own', () => {
    const call = aiAutomationRentReminderCall({ tenancy: TENANCY, currency: 'GBP', due_on: '2026-12-01', reminder: 1, from: 'gmail-main' });
    if (!call.ok) throw new Error(call.detail);
    for (const preset of ['hands_off', 'balanced', 'cautious'] as const) {
      const source = aiAutomationTurnSource({ dish_id: 'dsh_rent', recipe_id: 'recued-core/desk', case_id: 'case_1',
        incident_rank: 'routine', playbook: 'rent',
        settings: { switched_over: true, model_source_id: 'byok:slot_1' as never, grid: { preset }, auto: { on_at: 1 } } });
      expect(source.ai_automation.auto_on).toBe(true);
      const decision = gridAdmission({ source, op: 'rent.remind', risk: 'write', args: call.args, terms: call.terms, base: ASK,
        ownerAlwaysAsks: AI_AUTOMATION_RENT_ALWAYS_ASKS });
      expect(decision?.grid?.action).toBe('ask');
      const rows = aiAutomationRentAskRows(decision!.grid!);
      expect(rows.at(-1)).toEqual({ label: 'If you deny', value: AI_AUTOMATION_RENT_DENY_WORDS });
      expect(rows.filter((row) => row.label === 'If you deny')).toHaveLength(1);
      // Asked because the owner's setting says so, whatever its cell: never learned, never let go on its own.
      expect(decision?.grid?.pieces).toContain(`your setting: ${AI_AUTOMATION_RENT_ALWAYS_ASKS}`);
      expect(rows).toContainEqual({ label: 'Your setting', value: AI_AUTOMATION_RENT_ALWAYS_ASKS });
    }
  });

  it('its message names the tenant; its answers are Send it or Not this one', () => {
    expect(AI_AUTOMATION_RENT_ASK_OPTIONS).toEqual([{ id: 'yes', label: 'Send it' }, { id: 'no', label: 'Not this one' }]);
    expect(aiAutomationRentAskMessage(TENANCY, [{ label: 'To', value: 'ana@example.test' }], [{ label: 'Why', value: 'asks' }]))
      .toEqual({ title: 'Send a rent reminder to Ana Lima?', text: 'To: ana@example.test\nWhy: asks' });
    expect(aiAutomationRentAskMessage({ unit: 'Flat 2' }, [], []).title).toBe('Send a rent reminder for Flat 2?');
    expect(aiAutomationRentAskMessage({}, [], []).title).toBe('Send a rent reminder?');
  });

  it('carries back its case, its action, its month and which reminder; anything else is no answer', () => {
    const payload = { case_id: 'case_1', action_id: 'act_1', due_on: '2026-12-01', reminder: 2 };
    expect(parseAiAutomationRentAskPayload(payload)).toEqual(payload);
    for (const broken of [{ reminder: 3 }, { reminder: 0 }, { reminder: '1' }, { due_on: '2026-13-01' }, { case_id: '' },
      { action_id: undefined }]) {
      expect(parseAiAutomationRentAskPayload({ ...payload, ...broken })).toBeNull();
    }
    expect(parseAiAutomationRentAskPayload([payload])).toBeNull();
  });

  it('its notice names the tenancy and what is owing; handed over, that the case is the owner\'s now', () => {
    expect(aiAutomationRentNotice(TENANCY, 'GBP', 'they say they paid: yours to check and record', true)).toEqual({
      title: 'AI automation: rent needs you',
      text: 'The rent for Flat 2, Harbour House (Ana Lima, £950.00 owing) needs you: they say they paid: yours to check and'
        + ' record. The case is yours now: the automation sends no more rent reminders until you hand it back.',
    });
    expect(aiAutomationRentNotice(undefined, undefined, 'its reminder was not sent', false).text)
      .toBe('A tenant\'s rent needs you: its reminder was not sent.');
    expect(aiAutomationRentNotice({ ...TENANCY, balance: '0' }, 'GBP', 'x', false).text).toBe('The rent for Flat 2, Harbour House (Ana Lima) needs you: x.');
  });

  it('keys its case by itself until its first reminder\'s email lands', () => {
    expect(aiAutomationRentCaseKey('case_1')).toBe('rent:case_1');
    expect(isAiAutomationRentCaseKey('rent:case_1')).toBe(true);
    expect(isAiAutomationRentCaseKey('invoice:case_1')).toBe(false);
  });
});
