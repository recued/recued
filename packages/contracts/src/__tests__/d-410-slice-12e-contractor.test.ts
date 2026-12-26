/** D-410 slice 12e, its third part — asking the contractor (§7.5, ruling 34): once a repair is with the owner, Recued's own
 *  email asks the contractor named for its kind for a day, the owner approving each one; it gives the unit's address,
 *  what is wrong, where, since when, when someone can get in and the tenant's name, never the tenant's phone or email.
 *  The contractor's answer, read by its own pass, books the day they give, which the tenant is told in their case, or is
 *  the owner's: a job declined, an answer with no day, one that could not be read or did not pass its sender check. A
 *  contractor silent for 2 days is told to the owner once. */
import { describe, expect, it } from 'vitest';

import {
  AI_AUTOMATION_CONTRACTOR_REQUEST, AI_AUTOMATION_TENANT_VISIT, aiAutomationContractorRequestSettles,
  aiAutomationReplyTerms, aiAutomationTenantVisitDayOf, aiAutomationTenantVisitRepairKey, aiAutomationTenantVisitSettles,
} from '../ai-automation.js';
import { aiAutomationLearnedWhat } from '../ai-automation-learning.js';
import {
  AI_AUTOMATION_PLAYBOOKS, AI_AUTOMATION_PLAYBOOK_VARIABLES, CONTRACTOR_REPLY_VARIABLES, ERRAND_VARIABLES,
  TENANT_CONTRACTOR_NEWS, TENANT_REQUEST_STATES, TENANT_REQUEST_STATE_WORDS, TENANT_REQUEST_TIMING, TENANT_VISIT_MAX_DAYS,
  aiAutomationActionWords, aiAutomationCaseNextTimerAt, newErrandCaseLife, newGettingPaidCaseLife, newOrderCaseLife,
  newOutreachCaseLife, newCommentCaseLife, newRentCaseLife, newStoreOrderCaseLife, newSupportCaseLife, parseAiAutomationCaseLife, stepAiAutomationCase,
  stepTenantRequestCase, switchAiAutomationCasePlaybook, switchToHiringCase, switchToTenantRequestCase, tenantVisitCheckOf,
  tenantVisitFromRead, type AiAutomationCaseEvent, type AiAutomationCaseLife, type AiAutomationPlaybookId,
  type TenantRequestCaseLife,
} from '../ai-automation-playbook.js';
import {
  AI_AUTOMATION_CONTRACTOR_ALWAYS_ASKS, aiAutomationTenantSendFailedNotice,
  AI_AUTOMATION_CONTRACTOR_ASK_OPTIONS, AI_AUTOMATION_CONTRACTOR_REQUEST_WORDS, AI_AUTOMATION_TENANT_REQUEST_ASK_KIND,
  AI_AUTOMATION_TENANT_VISIT_ASK_OPTIONS, AI_AUTOMATION_TENANT_VISIT_ATOM, AI_AUTOMATION_TENANT_VISIT_CHECK_WORDS,
  AI_AUTOMATION_TENANT_VISIT_SUBJECT, aiAutomationContractorAskMessage, aiAutomationContractorNotice,
  aiAutomationContractorRequestCall, aiAutomationContractorRequestEmail, aiAutomationTenantTextHoldsContact,
  aiAutomationTenantVisitAskMessage, aiAutomationTenantVisitCall, aiAutomationTenantVisitDayWords,
  aiAutomationTenantVisitEmail, aiAutomationTenantVisitWords, parseAiAutomationTenantRequestAskPayload,
} from '../ai-automation-tenant-contractor.js';
import { aiAutomationTenantRepairNotice, tenantVisitTimeOf } from '../ai-automation-tenant-request.js';

const DAY = 86_400_000;
/** Monday 14 December 2026, 10:00 UTC. */
const T0 = Date.UTC(2026, 11, 14, 10);
const CONTRACT = 'rc_01HZY3K8Q2';
const ZONE = 'Europe/London';

/** A tap reported in full: with the owner, reported at T0. */
const withOwner = (): TenantRequestCaseLife => stepTenantRequestCase(switchToTenantRequestCase(newSupportCaseLife(), CONTRACT)!, {
  kind: 'message', at: T0, authenticated: true,
  read: { repair: 'the kitchen tap leaks', repair_where: 'the kitchen', repair_since: 'Monday', repair_access: 'any weekday morning', repair_kind: 'plumbing' },
}).life;
/** …and Recued's email asked the contractor an hour later. */
const asked = (): TenantRequestCaseLife => stepTenantRequestCase(withOwner(), { kind: 'contractor_asked', at: T0 + 3_600_000 }).life;
/** The contractor answers, their email checked unless said otherwise. */
const answer = (
  life: TenantRequestCaseLife, read: Readonly<Record<string, string | boolean>>, at = T0 + 4 * 3_600_000,
  over: Partial<Extract<AiAutomationCaseEvent, { kind: 'contractor_reply' }>> = {},
) => stepTenantRequestCase(life, { kind: 'contractor_reply', at, read, authenticated: true, ...over }, TENANT_REQUEST_TIMING, ZONE);
/** Booked for Thursday 17 December at 09:00. */
const booked = (): TenantRequestCaseLife => answer(asked(), { visit_date: '2026-12-17', visit_time: '09:00' }).life;
/** The tenant writes, their email checked. */
const tenantSays = (life: TenantRequestCaseLife, read: Readonly<Record<string, string | boolean>>, at = T0 + DAY) =>
  stepTenantRequestCase(life, { kind: 'message', at, read, authenticated: true });

describe('the states, and what the contractor\'s answer is read for', () => {
  it('has two more states, contractor asked and booked, each in the owner\'s words', () => {
    expect(TENANT_REQUEST_STATES).toEqual(['reported', 'with_owner', 'contractor_asked', 'booked', 'done']);
    expect(TENANT_REQUEST_STATE_WORDS).toEqual({
      reported: 'Reported', with_owner: 'With you', contractor_asked: 'Contractor asked', booked: 'Visit booked', done: 'Done',
    });
  });

  it('reads the day, its time, a refusal, a question and a cost: no playbook\'s, so no case keeps the readings', () => {
    expect(CONTRACTOR_REPLY_VARIABLES.map((variable) => [variable.name, variable.kind])).toEqual([
      ['visit_date', 'text'], ['visit_time', 'text'], ['declines', 'yes_no'], ['asks_something', 'yes_no'], ['names_cost', 'yes_no'],
    ]);
    // A question asked is read in the errand's own measured words.
    expect(CONTRACTOR_REPLY_VARIABLES.find((variable) => variable.name === 'asks_something')!.description)
      .toBe(ERRAND_VARIABLES[0]!.description);
    for (const playbook of AI_AUTOMATION_PLAYBOOKS) {
      for (const variable of CONTRACTOR_REPLY_VARIABLES.filter((one) => one.name !== 'asks_something')) {
        expect(AI_AUTOMATION_PLAYBOOK_VARIABLES[playbook].map((one) => one.name), playbook).not.toContain(variable.name);
      }
    }
  });
});

describe('asking the contractor (ruling 34\'s "Ask me each time")', () => {
  it('Recued\'s email, once approved and sent, makes a repair with the owner contractor asked', () => {
    expect(stepTenantRequestCase(withOwner(), { kind: 'contractor_asked', at: T0 + 3_600_000 })).toEqual({
      life: { ...withOwner(), state: 'contractor_asked', contractor_asked_at: T0 + 3_600_000 }, effects: [],
      because: 'Recued asked the contractor for a day',
    });
    // Only a repair with the owner: one still reported, booked or done moves nothing.
    const reported = switchToTenantRequestCase(newSupportCaseLife(), CONTRACT)!;
    for (const life of [reported, booked(), { ...withOwner(), state: 'done' as const, closed: true }]) {
      expect(stepTenantRequestCase(life, { kind: 'contractor_asked', at: T0 })).toEqual({ life, effects: [], because: 'the repair is not with you' });
    }
  });

  it('a contractor silent for 2 days is told to the owner once; one who answered, or a case the owner holds, is not', () => {
    expect(aiAutomationCaseNextTimerAt(asked())).toBe(T0 + 3_600_000 + 2 * DAY);
    expect(stepAiAutomationCase(asked(), { kind: 'timer', at: T0 + 2 * DAY }).effects).toEqual([]);
    const late = stepAiAutomationCase(asked(), { kind: 'timer', at: T0 + 3_600_000 + 2 * DAY });
    expect(late).toEqual({ life: { ...asked(), contractor_late_told: true }, effects: ['surface'], contractor: 'late',
      because: 'the contractor has not answered in 2 days' });
    expect(aiAutomationCaseNextTimerAt(late.life)).toBeUndefined();
    expect(aiAutomationCaseNextTimerAt(answer(asked(), { visit_date: '' }).life)).toBeUndefined();
    expect(aiAutomationCaseNextTimerAt({ ...asked(), handed_over: true })).toBeUndefined();
    expect(aiAutomationCaseNextTimerAt(booked())).toBe(Date.UTC(2026,11,18,9));
  });
});

describe('the contractor\'s answer', () => {
  it('a day books the visit, the tenant to be told; its time is kept when it is one', () => {
    const step = answer(asked(), { visit_date: '2026-12-17', visit_time: '9:00-11:00' });
    expect(step).toEqual({
      life: { ...asked(), state: 'booked', contractor_heard: true, visit_check_at:Date.UTC(2026,11,18,9), visit: { date: '2026-12-17', time: '09:00-11:00' } },
      effects: ['surface'], contractor: 'booked', visit: true, because: 'the contractor gave a day',
    });
    expect(answer(asked(), { visit_date: '2026-12-17', visit_time: 'after lunch' }).life.visit).toEqual({ date: '2026-12-17' });
  });

  it('the same day again moves nothing; another moves the visit, and the tenant is told again', () => {
    expect(answer(booked(), { visit_date: '2026-12-17', visit_time: '09:00' }, T0 + DAY))
      .toEqual({ life: booked(), effects: [], because: 'the contractor keeps the day' });
    const moved = answer(booked(), { visit_date: '2026-12-18', visit_time: '14:00' }, T0 + DAY);
    expect(moved).toMatchObject({ life: { state: 'booked', visit: { date: '2026-12-18', time: '14:00' } }, contractor: 'moved',
      visit: true, effects: ['surface'], because: 'the contractor moved the visit' });
    // Its time alone changed: another visit too, since the tenant was told a time.
    expect(answer(booked(), { visit_date: '2026-12-17', visit_time: '13:00' }, T0 + DAY).contractor).toBe('moved');
  });

  it('a day is one from the day their email was written where the owner is, to 90 days after it; any other is none', () => {
    // 23:30 in London on the 16th is the 16th there: the 17th is the next day.
    const lateNight = Date.UTC(2026, 11, 16, 23, 30);
    expect(tenantVisitFromRead({ visit_date: '2026-12-17' }, lateNight, ZONE)).toEqual({ date: '2026-12-17' });
    expect(tenantVisitFromRead({ visit_date: '2026-12-16', visit_time: '23:45' }, lateNight, ZONE)).toEqual({ date: '2026-12-16', time: '23:45' });
    // 23:30 on the 16th in New York is 04:30 on the 17th in UTC: the 16th where the owner is, so 23:45 is still to come.
    const newYork = Date.UTC(2026, 11, 17, 4, 30);
    expect(tenantVisitFromRead({ visit_date: '2026-12-16', visit_time: '23:45' }, newYork, 'America/New_York'))
      .toEqual({ date: '2026-12-16', time: '23:45' });
    expect(tenantVisitFromRead({ visit_date: '2026-12-16', visit_time: '23:45' }, newYork)).toBeUndefined();
    const written = Date.UTC(2026, 11, 14, 12);
    expect(tenantVisitFromRead({ visit_date: '2026-12-13' }, written, ZONE)).toBeUndefined();
    const last = new Date(Date.UTC(2026, 11, 14) + TENANT_VISIT_MAX_DAYS * DAY).toISOString().slice(0, 10);
    expect(tenantVisitFromRead({ visit_date: last }, written, ZONE)).toEqual({ date: last });
    expect(tenantVisitFromRead({ visit_date: '2027-03-15' }, written, ZONE)).toBeUndefined();
    for (const day of ['2026-02-30', '17/12/2026', 'Thursday', '', true]) {
      expect(tenantVisitFromRead({ visit_date: day }, written, ZONE), String(day)).toBeUndefined();
    }
    for (const [time, kept] of [['9:00', '09:00'], ['09:00 - 11:30', '09:00-11:30'], ['11:00-09:00', undefined], ['24:00', undefined],
      ['7pm', undefined]] as const) expect(tenantVisitTimeOf(time), time).toBe(kept);
  });

  it('the day the email was written is a visit only with a time still to come then (measured: "I popped round this morning")', () => {
    // Monday 14 December, 12:00 in London.
    const written = Date.UTC(2026, 11, 14, 12);
    // The day they came, or "today" with no time: the owner reads it.
    expect(tenantVisitFromRead({ visit_date: '2026-12-14' }, written, ZONE)).toBeUndefined();
    expect(tenantVisitFromRead({ visit_date: '2026-12-14', visit_time: '11:00' }, written, ZONE)).toBeUndefined();
    expect(tenantVisitFromRead({ visit_date: '2026-12-14', visit_time: '12:00' }, written, ZONE)).toBeUndefined();
    expect(tenantVisitFromRead({ visit_date: '2026-12-14', visit_time: 'later' }, written, ZONE)).toBeUndefined();
    // "Today at 4pm", or a window still open, is a visit.
    expect(tenantVisitFromRead({ visit_date: '2026-12-14', visit_time: '16:00' }, written, ZONE)).toEqual({ date: '2026-12-14', time: '16:00' });
    expect(tenantVisitFromRead({ visit_date: '2026-12-14', visit_time: '11:00-13:00' }, written, ZONE))
      .toEqual({ date: '2026-12-14', time: '11:00-13:00' });
    expect(tenantVisitFromRead({ visit_date: '2026-12-14', visit_time: '09:00-12:00' }, written, ZONE)).toBeUndefined();
    // The owner's clock, not the server's: 12:00 UTC in summer is 13:00 in London.
    const summer = Date.UTC(2026, 6, 14, 12);
    expect(tenantVisitFromRead({ visit_date: '2026-07-14', visit_time: '12:30' }, summer, ZONE)).toBeUndefined();
    expect(tenantVisitFromRead({ visit_date: '2026-07-14', visit_time: '12:30' }, summer)).toEqual({ date: '2026-07-14', time: '12:30' });
    // A zone that cannot be read is UTC's.
    expect(tenantVisitFromRead({ visit_date: '2026-07-14', visit_time: '12:30' }, summer, 'Not/AZone')).toEqual({ date: '2026-07-14', time: '12:30' });
  });

  it('declined: back with the owner, to arrange; no day, or one that is none: the owner reads it, and the late notice is off', () => {
    const declined = answer(booked(), { declines: true, visit_date: '2026-12-20' });
    expect(declined).toEqual({
      life: { ...asked(), state: 'with_owner', contractor_heard: true, repair_review:'cancelled' }, effects: ['surface'], contractor: 'declined',
      because: 'the contractor cancelled the visit: arrange another',
    });
    const none = answer(asked(), { visit_date: '', asks_something: true });
    expect(none).toEqual({ life: { ...asked(), contractor_heard: true }, effects: ['surface'], contractor: 'no_day',
      because: 'the contractor answered with no day' });
    expect(answer(asked(), { visit_date: '2026-11-01' }).contractor).toBe('no_day');
  });

  it('one that could not be read, did not pass its sender check, is about an earlier repair or a done request: told, nothing moves', () => {
    // One that could not be read is theirs: no silence is told after it.
    expect(answer(asked(), {}, undefined, { unread: true })).toEqual({ life: { ...asked(), contractor_heard: true }, effects: ['surface'],
      contractor: 'unread', because: 'Recued could not read the contractor\'s answer: yours to read' });
    expect(answer(asked(), { visit_date: '2026-12-17' }, undefined, { authenticated: false })).toEqual({ life: asked(),
      effects: ['surface'], contractor: 'unchecked',
      because: 'an answer from the contractor\'s address did not pass its sender check: nothing was done with it' });
    expect(answer(asked(), { visit_date: '2026-12-17' }, undefined, { earlier: true })).toMatchObject({ life: asked(), contractor: 'earlier' });
    const done = { ...booked(), state: 'done' as const, closed: true };
    expect(answer(done, { visit_date: '2026-12-18' })).toMatchObject({ life: done, contractor: 'request_done', effects: ['surface'] });
  });

  it('one from another address in the contractor\'s thread is not theirs: told, it moves nothing, and their silence is still told', () => {
    const other = answer(asked(), { visit_date: '2026-12-17', declines: false }, undefined, { other_sender: true });
    expect(other).toEqual({ life: asked(), effects: ['surface'], contractor: 'other_sender',
      because: 'an answer in the contractor\'s thread came from another address: nothing was done with it' });
    expect(aiAutomationCaseNextTimerAt(other.life)).toBe(T0 + 3_600_000 + TENANT_REQUEST_TIMING.contractor_late_ms);
    // Unchecked is not theirs either; unread is.
    expect(aiAutomationCaseNextTimerAt(answer(asked(), {}, undefined, { authenticated: false }).life)).toBeDefined();
    expect(aiAutomationCaseNextTimerAt(answer(asked(), {}, undefined, { unread: true }).life)).toBeUndefined();
  });

  it('is looked at in order: whose it is, its sender check, which repair, a request done, then what it says', () => {
    const done = { ...booked(), state: 'done' as const, closed: true };
    // Another address comes first, whatever else is true of it.
    expect(answer(done, {}, undefined, { other_sender: true, authenticated: false, earlier: true, unread: true }).contractor).toBe('other_sender');
    expect(answer(done, {}, undefined, { authenticated: false, earlier: true, unread: true }).contractor).toBe('unchecked');
    expect(answer(done, {}, undefined, { earlier: true, unread: true }).contractor).toBe('earlier');
    expect(answer(done, {}, undefined, { unread: true }).contractor).toBe('request_done');
    expect(answer(asked(), { declines: true }, undefined, { unread: true }).contractor).toBe('unread');
  });

  it('in a case the owner holds, the day is kept and the tenant is not told by Recued: the owner tells them', () => {
    const held = { ...asked(), handed_over: true };
    const step = answer(held, { visit_date: '2026-12-17' });
    expect(step).toMatchObject({ life: { state: 'booked', visit: { date: '2026-12-17' }, handed_over: true }, contractor: 'booked' });
    expect(step).not.toHaveProperty('visit');
  });

  it('a cost named or a question asked with the day: the tenant\'s notice asks the owner every time', () => {
    expect(tenantVisitCheckOf({ visit_date: '2026-12-17' })).toBeUndefined();
    expect(tenantVisitCheckOf({ names_cost: true })).toBe('cost');
    expect(tenantVisitCheckOf({ asks_something: true })).toBe('asks');
    expect(tenantVisitCheckOf({ names_cost: true, asks_something: true })).toBe('cost_and_asks');
  });
});

describe('what the tenant writes meanwhile', () => {
  it('with the contractor asked, the automation answers; with a visit booked, the owner is told too', () => {
    expect(tenantSays(asked(), { repair: 'the kitchen tap leaks' })).toEqual({ life: asked(), effects: ['keep_going'],
      because: 'a new message about a repair the contractor was asked about' });
    expect(tenantSays(booked(), {})).toEqual({ life: booked(), effects: ['surface', 'keep_going'],
      because: 'the tenant wrote with the contractor\'s visit booked: if they cannot be in that day, finding another is yours' });
    expect(tenantSays(booked(), { essential: true }).effects).toEqual(['raise', 'surface', 'keep_going']);
  });

  it('done, with a contractor asked or booked: the owner is told to tell them it is no longer needed', () => {
    for (const life of [asked(), booked()]) {
      expect(tenantSays(life, { repair_done: true })).toEqual({ life: { ...life, state: 'done', closed: true },
        effects: ['surface', 'close'], because: 'the tenant says the repair is done: tell the contractor it is no longer needed' });
    }
    expect(tenantSays(withOwner(), { repair_done: true }).effects).toEqual(['close']);
    expect(stepTenantRequestCase(booked(), { kind: 'tenant_request_done', at: T0 + DAY }))
      .toEqual({ life: { ...booked(), state: 'done', closed: true }, effects: ['close'], because: 'you said it is done' });
  });

  it('a new repair after one done is asked about afresh: nothing of the last contractor is kept', () => {
    const done = tenantSays(booked(), { repair_done: true }).life;
    const again = tenantSays(done, { repair: 'the boiler is off' }, T0 + 10 * DAY).life;
    expect(again).toMatchObject({ state: 'reported', closed: false, reopened: 1 });
    for (const field of ['contractor_asked_at', 'contractor_heard', 'contractor_late_told', 'visit']) expect(again).not.toHaveProperty(field);
  });
});

describe('as every case', () => {
  it('a stored case reads back as written; a visit that is no day is dropped, a time that is none too', () => {
    for (const life of [asked(), booked(), answer(asked(), { declines: true }).life,
      stepAiAutomationCase(asked(), { kind: 'timer', at: T0 + 3 * DAY }).life]) {
      expect(parseAiAutomationCaseLife(JSON.parse(JSON.stringify(life)))).toEqual(life);
    }
    const { visit: _visit, visit_check_at: _check, ...rest } = booked();
    expect(parseAiAutomationCaseLife({ ...booked(), visit: { date: '2026-02-30' } })).toEqual(rest);
    expect(parseAiAutomationCaseLife({ ...booked(), visit: { date: '2026-12-17', time: '9am' } }))
      .toEqual({ ...booked(), visit: { date: '2026-12-17' } });
    expect(parseAiAutomationCaseLife({ ...asked(), contractor_asked_at: 'yesterday', contractor_heard: 'yes' }))
      .toEqual({ ...withOwner(), state: 'contractor_asked' });
  });

  it('every other playbook leaves the contractor\'s events be', () => {
    const lives: Record<Exclude<AiAutomationPlaybookId, 'tenant_request'>, AiAutomationCaseLife> = {
      support: newSupportCaseLife(),
      sales: switchAiAutomationCasePlaybook(newSupportCaseLife(), 'sales', T0)!,
      booking: switchAiAutomationCasePlaybook(newSupportCaseLife(), 'booking', T0)!,
      order: newOrderCaseLife('ord:off_1:sub_1'),
      outreach: newOutreachCaseLife('watch-1', T0),
      getting_paid: newGettingPaidCaseLife('invoice-book:inv_1', '2027-02-01', T0)!,
      errand: newErrandCaseLife('renewal', 'commitment:wen_1', '2027-02-01', T0)!,
      store_order: newStoreOrderCaseLife('shopify', { order_id: 'gid://shopify/Order/1', name: '#1001', paid: true,
        fulfilled: false, delivered: false, cancelled: false, refunded: false }, T0)!,
      // D-410 slice 12e, its fourth part — a rent case.
      rent: newRentCaseLife('rc_1', 1, T0)!,
      hiring: switchToHiringCase(newSupportCaseLife(), 'greenhouse')!,
      // D-410 slice 12g — a comment's case, opened by a read of its channel (ruling 35).
      comment: newCommentCaseLife('ana-channel', { thread_id: 'Ugx1' }, { name: 'Ana' }, T0)!,
    };
    expect(Object.keys(lives).sort()).toEqual(AI_AUTOMATION_PLAYBOOKS.filter((id) => id !== 'tenant_request').sort());
    const events: AiAutomationCaseEvent[] = [
      { kind: 'contractor_asked', at: T0 },
      { kind: 'contractor_reply', at: T0, read: { visit_date: '2026-12-17' }, authenticated: true },
    ];
    for (const [playbook, life] of Object.entries(lives)) {
      for (const event of events) {
        const step = stepAiAutomationCase(life, event);
        expect(step, `${playbook} ${event.kind}`).toEqual({ life, effects: [], because: expect.stringMatching(/is no tenant's request$/u) });
      }
    }
  });

  it('names each send in the case\'s log; one withdrawn with no why kept was withdrawn by the automation', () => {
    expect(aiAutomationActionWords({ tool_name: AI_AUTOMATION_CONTRACTOR_REQUEST, decision: 'ask', outcome: 'withdrawn' }))
      .toEqual({ what: 'An email asking the contractor for a day', became: 'Withdrawn by the automation' });
    expect(aiAutomationActionWords({ tool_name: AI_AUTOMATION_TENANT_VISIT, decision: 'run', outcome: 'approved' }).what)
      .toBe('The contractor\'s day told to the tenant');
  });
});

describe('the contractor\'s email (ruling 34\'s "Address, problem, name")', () => {
  const READ = { repair: 'the kitchen tap leaks.', repair_where: 'the kitchen', repair_since: 'Monday', repair_access: 'any weekday morning',
    repair_kind: 'plumbing', essential: false };
  const INPUT = {
    contractor: { name: 'Joe\'s Plumbing', phone: '020 7946 0000', email: 'Joe@Plumbing.Example' },
    unit: 'Flat 2, Harbour House', address: '1 Quay Street', tenant: 'Sam Lee', details: READ,
  };

  it('gives the unit\'s address, what is wrong, where, since when, when someone can get in, and the tenant\'s name', () => {
    expect(aiAutomationContractorRequestEmail(INPUT)).toEqual({
      subject: 'Repair needed at Flat 2, Harbour House',
      body: 'Hello Joe\'s Plumbing,\n\nCould you come to see to a repair at Flat 2, Harbour House, 1 Quay Street?\n\n'
        + 'What is wrong: the kitchen tap leaks\nWhere: the kitchen\nSince when: Monday\nWhen someone can get in: any weekday morning\n'
        + 'The tenant: Sam Lee\n\nPlease reply with the day you can come, and the time.',
      left_out: [],
    });
  });

  it('never the tenant\'s phone or email: a detail holding either is left out, and said in its ask; a repair holding one is no email', () => {
    const email = aiAutomationContractorRequestEmail({ ...INPUT, details: { ...READ, repair_access: 'ring 07700 900123 first' } });
    expect(email).toMatchObject({ left_out: ['repair_access'] });
    expect('body' in email && email.body).not.toContain('07700');
    expect(aiAutomationContractorRequestEmail({ ...INPUT, details: { ...READ, repair_where: 'ask sam@mail.example' } }))
      .toMatchObject({ left_out: ['repair_where'] });
    expect(aiAutomationContractorRequestEmail({ ...INPUT, details: { ...READ, repair: 'leak, call +44 7700 900123' } }))
      .toEqual({ not: AI_AUTOMATION_CONTRACTOR_REQUEST_WORDS.repair_holds_contact });
    for (const text of ['ring me on 07700 900123', '(020) 7946-0000', 'sam@mail.example']) expect(aiAutomationTenantTextHoldsContact(text), text).toBe(true);
    for (const text of ['since 17.12.2026', 'Flat 12, 3rd floor', 'after 5pm, code 1234']) expect(aiAutomationTenantTextHoldsContact(text), text).toBe(false);
  });

  it('leaves out a detail not read; none with no home, no address, or nothing wrong said', () => {
    const { repair_since: _since, ...fewer } = READ;
    const email = aiAutomationContractorRequestEmail({ ...INPUT, tenant: undefined, details: fewer });
    expect('body' in email && email.body).not.toMatch(/Since when|The tenant/u);
    expect(aiAutomationContractorRequestEmail({ ...INPUT, unit: undefined })).toEqual({ not: AI_AUTOMATION_CONTRACTOR_REQUEST_WORDS.no_unit });
    expect(aiAutomationContractorRequestEmail({ ...INPUT, address: ' ' })).toEqual({ not: 'Rental Book holds no address for Harbour House' });
    expect(aiAutomationContractorRequestEmail({ ...INPUT, details: { repair_where: 'the kitchen' } }))
      .toEqual({ not: AI_AUTOMATION_CONTRACTOR_REQUEST_WORDS.no_repair });
  });

  it('as a call: outreach to the contractor, from the case\'s mailbox, settling its repair once; its ask shows it whole', () => {
    const call = aiAutomationContractorRequestCall({ ...INPUT, contract_id: CONTRACT, reported_at: T0, from: 'gmail-main', ai_line: 'Sent by Recued' });
    const email = aiAutomationContractorRequestEmail(INPUT) as { subject: string; body: string };
    expect(call).toEqual({
      ok: true,
      args: { contract_id: CONTRACT, reported_at: T0, to: 'joe@plumbing.example', from: 'gmail-main', subject: email.subject, body: email.body },
      terms: aiAutomationReplyTerms('contractor_request'),
      settles: aiAutomationContractorRequestSettles(CONTRACT, T0),
      rows: [
        { label: 'Email', value: email.body }, { label: 'Ends with', value: 'Sent by Recued' },
        { label: 'To', value: 'Joe\'s Plumbing, joe@plumbing.example' }, { label: 'Subject', value: email.subject },
      ],
    });
    expect(aiAutomationReplyTerms('contractor_request')).toEqual([expect.objectContaining({
      term: 'send', purpose: { is: 'outreach' }, counterparty: { kind: 'person', from: [{ arg: 'to' }] },
    })]);
    expect(aiAutomationContractorRequestCall({ ...INPUT, contract_id: CONTRACT, reported_at: T0, from: 'gmail-main',
      details: { ...READ, repair_access: 'ring 07700 900123' } })).toMatchObject({ ok: true, rows: expect.arrayContaining([{
      label: 'Left out', value: 'when someone can get in: the tenant wrote a phone number or an email address there, which Recued never gives a contractor',
    }]) });
    expect(aiAutomationContractorRequestCall({ ...INPUT, contractor: { name: 'Joe' }, contract_id: CONTRACT, reported_at: T0, from: 'gmail-main' }))
      .toEqual({ ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_CONTRACTOR_REQUEST_WORDS.no_email });
  });

  it('is asked every time: Send it, or the owner arranges it; its payload names which send', () => {
    expect(AI_AUTOMATION_TENANT_REQUEST_ASK_KIND).toBe('ai_automation.tenant_request');
    expect(AI_AUTOMATION_CONTRACTOR_ASK_OPTIONS).toEqual([{ id: 'yes', label: 'Send it' }, { id: 'no', label: 'No, I will arrange it' }]);
    expect(aiAutomationContractorAskMessage({ name: ' Joe\'s Plumbing ' }, [{ label: 'To', value: 'joe@plumbing.example' }],
      [{ label: 'Why', value: 'it asks every time' }])).toEqual({
      title: 'Email Joe\'s Plumbing about a repair?', text: 'To: joe@plumbing.example\nWhy: it asks every time',
    });
    expect(parseAiAutomationTenantRequestAskPayload({ case_id: 'case_1', action_id: 'act_1', send: 'visit' }))
      .toEqual({ case_id: 'case_1', action_id: 'act_1', send: 'visit' });
    for (const bad of [null, { case_id: 'case_1', action_id: 'act_1', send: 'tenant' }, { case_id: '', action_id: 'act_1', send: 'visit' }]) {
      expect(parseAiAutomationTenantRequestAskPayload(bad)).toBeNull();
    }
  });
});

describe('the day, told to the tenant', () => {
  const VISIT = { date: '2026-12-17', time: '09:00' };

  it('says who comes and when, in Recued\'s words alone, and that another day is the owner\'s to arrange', () => {
    expect(aiAutomationTenantVisitDayWords('2026-12-17')).toBe('Thursday 17 December 2026');
    expect(aiAutomationTenantVisitWords({ date: '2026-12-17', time: '09:00-11:00' })).toBe('Thursday 17 December 2026, between 09:00 and 11:00');
    expect(aiAutomationTenantVisitEmail({ tenant: 'Sam Lee', contractor: 'Joe\'s Plumbing', visit: VISIT, reply_subject: 'Kitchen tap' })).toEqual({
      subject: 'Re: Kitchen tap',
      body: 'Hello Sam Lee,\n\nJoe\'s Plumbing will come on Thursday 17 December 2026, at 09:00, to see to the repair you reported.\n\n'
        + 'If no one can be in then, please reply to say so, and another day will be arranged.',
    });
    const own = aiAutomationTenantVisitEmail({ contractor: 'Joe', visit: { date: '2026-12-17' }, reply_subject: 'RE: tap' })!;
    expect(own.subject).toBe('RE: tap');
    expect(own.body).toBe('Hello,\n\nJoe will come on Thursday 17 December 2026, to see to the repair you reported.\n\n'
      + 'If no one can be in then, please reply to say so, and another day will be arranged.');
    expect(aiAutomationTenantVisitEmail({ contractor: 'Joe', visit: VISIT })!.subject).toBe(AI_AUTOMATION_TENANT_VISIT_SUBJECT);
  });

  it('as a call: a notice to the tenant, settling that day; a cost or a question in the answer asks every time', () => {
    const input = { contract_id: CONTRACT, reported_at: T0, to: 'Sam Lee <Sam.Lee@mail.example>', from: 'gmail-main', tenant: 'Sam Lee',
      contractor: 'Joe\'s Plumbing', visit: VISIT, reply_subject: 'Kitchen tap' };
    const call = aiAutomationTenantVisitCall(input);
    expect(call).toMatchObject({
      ok: true,
      args: { contract_id: CONTRACT, reported_at: T0, date: '2026-12-17', time: '09:00', to: 'sam.lee@mail.example', from: 'gmail-main',
        subject: 'Re: Kitchen tap' },
      terms: aiAutomationReplyTerms('visit_notice'),
      settles: aiAutomationTenantVisitSettles(CONTRACT, T0, VISIT),
    });
    expect(call).not.toHaveProperty('send_rule');
    expect(aiAutomationReplyTerms('visit_notice')).toEqual([expect.objectContaining({ term: 'send', purpose: { is: 'notice' } })]);
    expect(aiAutomationTenantVisitCall({ ...input, check: 'cost' })).toMatchObject({ send_rule: AI_AUTOMATION_TENANT_VISIT_CHECK_WORDS.cost });
    // A day or a time moved is another notice; the same is the same.
    expect(aiAutomationTenantVisitSettles(CONTRACT, T0, VISIT)).not.toBe(aiAutomationTenantVisitSettles(CONTRACT, T0, { date: '2026-12-17' }));
    expect(aiAutomationTenantVisitSettles(CONTRACT, T0, VISIT)).toBe(aiAutomationTenantVisitSettles(CONTRACT, T0, { ...VISIT }));
    expect(aiAutomationTenantVisitCall({ ...input, to: '' })).toMatchObject({ ok: false });
    // A day moved away and back is told again under a key of its own: a send's reconciliation id goes once.
    expect(aiAutomationTenantVisitSettles(CONTRACT, T0, VISIT, 2)).toBe(`${aiAutomationTenantVisitSettles(CONTRACT, T0, VISIT)}#2`);
    expect(aiAutomationTenantVisitCall({ ...input, round: 2 })).toMatchObject({ settles: aiAutomationTenantVisitSettles(CONTRACT, T0, VISIT, 2) });
    expect(aiAutomationTenantVisitDayOf(aiAutomationTenantVisitSettles(CONTRACT, T0, VISIT, 2))).toBe(aiAutomationTenantVisitSettles(CONTRACT, T0, VISIT));
    expect(aiAutomationTenantVisitSettles(CONTRACT, T0, VISIT, 2).startsWith(aiAutomationTenantVisitRepairKey(CONTRACT, T0))).toBe(true);
    expect(aiAutomationTenantVisitSettles(CONTRACT, T0 + 1, VISIT).startsWith(aiAutomationTenantVisitRepairKey(CONTRACT, T0))).toBe(false);
  });

  it('is learned as the notice, never its tenant; its ask and its rule say so', () => {
    expect(AI_AUTOMATION_TENANT_VISIT_ATOM).toEqual({ op: AI_AUTOMATION_TENANT_VISIT });
    expect(aiAutomationLearnedWhat(AI_AUTOMATION_TENANT_VISIT_ATOM, { note: () => undefined })).toBe('Telling your tenants the day a contractor comes');
    expect(AI_AUTOMATION_TENANT_VISIT_ASK_OPTIONS).toEqual([{ id: 'yes', label: 'Send it' }, { id: 'no', label: 'Not this one' }]);
    expect(aiAutomationTenantVisitAskMessage([], []).title).toBe('Tell the tenant the day the contractor comes?');
  });
});

describe('the owner\'s notices', () => {
  const at = { title: 'Kitchen tap', contractor: 'Joe\'s Plumbing', unit: 'Flat 2, Harbour House' };

  it('say what the contractor said, about which repair, and what Recued did with it', () => {
    const text = (input: Parameters<typeof aiAutomationContractorNotice>[0]) => aiAutomationContractorNotice(input).text;
    const visit = { date: '2026-12-17', time: '09:00' };
    expect(aiAutomationContractorNotice({ ...at, news: 'booked', visit, told: 'asked' })).toEqual({
      title: 'AI automation: the contractor answered',
      text: 'Joe\'s Plumbing can come on Thursday 17 December 2026, at 09:00, for the repair “Kitchen tap” in Flat 2, Harbour House.'
        + ' Recued asks you before it tells the tenant.',
    });
    expect(text({ ...at, news: 'booked', visit, told: 'sent', check: 'cost' })).toBe('Joe\'s Plumbing can come on Thursday 17 December 2026,'
      + ' at 09:00, for the repair “Kitchen tap” in Flat 2, Harbour House. They name a cost: read their email. Recued told the tenant.');
    expect(text({ ...at, news: 'moved', visit, told: 'held' })).toBe('Joe\'s Plumbing moved the visit for the repair “Kitchen tap” in Flat 2,'
      + ' Harbour House to Thursday 17 December 2026, at 09:00. The case is yours: tell the tenant yourself.');
    expect(text({ ...at, news: 'booked', visit, told: { not: 'the mailbox cannot send' } })).toMatch(/Recued did not tell the tenant: the mailbox cannot send\.$/u);
    expect(text({ ...at, news: 'declined' })).toBe('Joe\'s Plumbing cannot do the repair “Kitchen tap” in Flat 2, Harbour House: it is yours to arrange.');
    expect(text({ ...at, news: 'no_day' })).toBe('Joe\'s Plumbing answered about the repair “Kitchen tap” in Flat 2, Harbour House, giving no day. Read their email.');
    expect(text({ ...at, news: 'no_day', check: 'asks' })).toMatch(/giving no day\. They ask you something: read their email\.$/u);
    expect(text({ title: 'Kitchen tap', news: 'unread' })).toBe('Recued could not read the contractor\'s answer about the repair “Kitchen tap”: read it in the mailbox.');
    expect(text({ ...at, news: 'unchecked' })).toMatch(/^An answer from Joe's Plumbing's address .* did not pass its sender check, so it may not be theirs/u);
    expect(text({ ...at, news: 'earlier' })).toBe('Joe\'s Plumbing answered about an earlier repair in “Kitchen tap”: read it in the mailbox.');
    expect(text({ ...at, news: 'other_sender' })).toBe('An answer about the repair “Kitchen tap” in Flat 2, Harbour House came from an'
      + ' address that is not Joe\'s Plumbing\'s: read it in the mailbox. Nothing was done with it.');
    expect(text({ title: 'Kitchen tap', news: 'other_sender' })).toContain('an address that is not the contractor\'s');
    expect(text({ ...at, news: 'booked', visit, told: 'maybe_sent' })).toMatch(/\. Recued's email telling the tenant may have gone, and Recued could not tell: look in the mailbox's sent mail before you tell them yourself\.$/u);
    expect(text({ ...at, news: 'request_done' })).toMatch(/which is done: read it, and tell them if it is no longer needed\.$/u);
    expect(aiAutomationContractorNotice({ ...at, news: 'late' })).toEqual({ title: 'AI automation: no answer from the contractor',
      text: 'Joe\'s Plumbing has not answered about the repair “Kitchen tap” in Flat 2, Harbour House in 2 days: call them, or ask someone else.' });
    // Every news has its words.
    for (const news of TENANT_CONTRACTOR_NEWS) expect(text({ ...at, news, visit }).length, news).toBeGreaterThan(20);
  });

  it('an email of Recued\'s that failed: not sent only on proof, with why; otherwise it may have gone', () => {
    const at2 = { title: 'Kitchen tap', contractor: 'Joe\'s Plumbing', unit: 'Flat 2' };
    expect(aiAutomationTenantSendFailedNotice({ ...at2, send: 'contractor', not_sent: 'the provider refused it' })).toEqual({
      title: 'AI automation: an email was not sent',
      text: 'Recued\'s email asking Joe\'s Plumbing for a day for the repair “Kitchen tap” in Flat 2 was not sent (the provider refused it):'
        + ' email them yourself.',
    });
    expect(aiAutomationTenantSendFailedNotice({ ...at2, send: 'contractor' })).toEqual({
      title: 'AI automation: an email may have gone',
      text: 'Recued\'s email asking Joe\'s Plumbing for a day for the repair “Kitchen tap” in Flat 2 may have gone, and Recued could not'
        + ' tell: look in the mailbox\'s sent mail before you email them yourself.',
    });
    expect(aiAutomationTenantSendFailedNotice({ title: 'Kitchen tap', send: 'visit', not_sent: 'they are on your stop list' })).toEqual({
      title: 'AI automation: an email was not sent',
      text: 'Recued\'s email telling the tenant the day the contractor comes for the repair “Kitchen tap” was not sent (they are on your'
        + ' stop list): tell them yourself.',
    });
    expect(aiAutomationTenantSendFailedNotice({ ...at2, send: 'visit' }).text).toBe('Recued\'s email telling the tenant the day Joe\'s'
      + ' Plumbing comes for the repair “Kitchen tap” in Flat 2 may have gone, and Recued could not tell: look in the mailbox\'s sent mail'
      + ' before you tell them yourself.');
    // An empty why says none.
    expect(aiAutomationTenantSendFailedNotice({ ...at2, send: 'contractor', not_sent: ' ' }).text).toContain('was not sent: email them yourself.');
  });

  it('the contractor\'s email asks every time, in the owner\'s words', () => {
    expect(AI_AUTOMATION_CONTRACTOR_ALWAYS_ASKS).toBe('you approve each email to a contractor');
  });

  it('the repair\'s notice says Recued asks before it emails the contractor, or why it did not offer to', () => {
    const notice = (contractor_email?: Parameters<typeof aiAutomationTenantRepairNotice>[0]['contractor_email']) => aiAutomationTenantRepairNotice({
      title: 'Tap', variables: { repair: 'the tap leaks', repair_kind: 'plumbing' }, unit: 'Flat 2',
      setting: { contractors: { plumbing: { name: 'Joe', email: 'joe@plumbing.example' } } }, ...(contractor_email !== undefined ? { contractor_email } : {}),
    }).text;
    expect(notice('asked')).toContain('Your contractor for plumbing: Joe, joe@plumbing.example.\nRecued asks you before it emails them for a day.');
    expect(notice({ not_offered: 'Rental Book holds no address for Harbour House' }))
      .toContain('\nRecued did not offer to email them: Rental Book holds no address for Harbour House.');
    expect(notice()).not.toContain('Recued');
  });
});
