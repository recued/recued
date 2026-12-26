/** D-410 slice 12e, its sixth part — mail that misses its case. (a) A contractor's answer outside Recued's thread, in an
 *  email they wrote new: read as their answer to the one open repair Recued asked them about, a day it gives marked so,
 *  its notice to the tenant asking the owner every time; one that gives no day or could not be read is not their answer,
 *  so their silence is still told; and with two or more such repairs, the owner's alone, told once. (b) A repair the
 *  tenant reports in reply to a rent reminder (ruling 36): the owner's, handed over, raised when the home cannot go
 *  without it. The store's and the service's side is `d-410-slice-12e-contractor-threads.test.ts`'s and
 *  `ai-automation-service.test.ts`'s. */
import { describe, expect, it } from 'vitest';

import { AI_AUTOMATION_PLAYBOOK_VARIABLES, RENT_STATES, RENT_STATE_WORDS, RENT_VARIABLES, TENANT_REQUEST_TIMING,
  TENANT_REQUEST_VARIABLES, aiAutomationCaseNextTimerAt, aiAutomationReadRows, newRentCaseLife, newSupportCaseLife,
  parseAiAutomationCaseLife, stepRentCase, stepTenantRequestCase, switchToTenantRequestCase, type AiAutomationCaseEvent,
  type RentCaseLife, type TenantRequestCaseLife,
} from '../ai-automation-playbook.js';
import {
  AI_AUTOMATION_TENANT_VISIT_CHECK_WORDS, AI_AUTOMATION_TENANT_VISIT_NEW_EMAIL_WORDS, aiAutomationContractorNotice,
  aiAutomationContractorUnplacedNotice, aiAutomationTenantVisitCall,
} from '../ai-automation-tenant-contractor.js';

const DAY = 86_400_000;
/** Monday 14 December 2026, 10:00 UTC. */
const T0 = Date.UTC(2026, 11, 14, 10);
const CONTRACT = 'rc_01HZY3K8Q2';
const ZONE = 'Europe/London';
const THURSDAY = { visit_date: '2026-12-17', visit_time: '09:00' };

/** A tap reported in full, with the owner; Recued's email asked the contractor an hour later. */
const asked = (): TenantRequestCaseLife => stepTenantRequestCase(stepTenantRequestCase(
  switchToTenantRequestCase(newSupportCaseLife(), CONTRACT)!, {
    kind: 'message', at: T0, authenticated: true,
    read: { repair: 'the kitchen tap leaks', repair_where: 'the kitchen', repair_since: 'Monday', repair_access: 'any weekday morning', repair_kind: 'plumbing' },
  }).life, { kind: 'contractor_asked', at: T0 + 3_600_000 }).life;
/** The contractor's answer in Recued's own thread, their email checked unless said otherwise. */
const answer = (
  life: TenantRequestCaseLife, read: Readonly<Record<string, string | boolean>>, at = T0 + 4 * 3_600_000,
  over: Partial<Extract<AiAutomationCaseEvent, { kind: 'contractor_reply' }>> = {},
) => stepTenantRequestCase(life, { kind: 'contractor_reply', at, read, authenticated: true, ...over }, TENANT_REQUEST_TIMING, ZONE);
/** …and in an email they wrote new, joined to the case by their address alone. */
const fresh = (
  life: TenantRequestCaseLife, read: Readonly<Record<string, string | boolean>>, at = T0 + 4 * 3_600_000,
  over: Partial<Extract<AiAutomationCaseEvent, { kind: 'contractor_reply' }>> = {},
) => answer(life, read, at, { new_email: true, ...over });
/** Booked for Thursday 17 December at 09:00, from Recued's own thread. */
const booked = (): TenantRequestCaseLife => answer(asked(), THURSDAY).life;
const LATE_AT = T0 + 3_600_000 + TENANT_REQUEST_TIMING.contractor_late_ms;

describe('(a) a contractor\'s answer in a new email of theirs', () => {
  it('a day books the visit as from Recued\'s thread, marked as from a new email; the tenant to be told, the owner asked', () => {
    const step = fresh(asked(), THURSDAY);
    // Its seventh part — and not their answer until the owner says yes: what it replaced is kept, for their no to put back.
    expect(step).toEqual({ life: { ...asked(), state: 'booked', visit: booked().visit, visit_check_at:Date.UTC(2026,11,18,9), visit_new_email: true,
      before_new_email: { state: 'contractor_asked' } }, effects: ['surface'], contractor: 'booked', visit: true,
      because: 'the contractor gave a day, in a new email' });
    // Moved by another new email: marked; by Recued's own thread: not.
    const moved = fresh(booked(), { visit_date: '2026-12-18' });
    expect(moved).toMatchObject({ life: { state: 'booked', visit: { date: '2026-12-18' }, visit_new_email: true, contractor_heard: true,
      before_new_email: { state: 'booked', visit: booked().visit } },
    contractor: 'moved', because: 'the contractor moved the visit, in a new email' });
    const back = answer(moved.life, { visit_date: '2026-12-19' });
    expect(back).toMatchObject({ life: { visit: { date: '2026-12-19' } }, contractor: 'moved', because: 'the contractor moved the visit' });
    expect(back.life).not.toHaveProperty('visit_new_email');
    expect(back.life).not.toHaveProperty('before_new_email');
  });

  it('the same day again in Recued\'s own thread is this repair\'s, so the mark goes; in another new email it stays', () => {
    const marked = fresh(asked(), THURSDAY).life;
    expect(answer(marked, THURSDAY)).toEqual({ life: booked(), effects: [], because: 'the contractor keeps the day' });
    expect(fresh(marked, THURSDAY)).toEqual({ life: marked, effects: [], because: 'the contractor keeps the day' });
    // A day first booked in Recued's thread and given again in a new email stays unmarked.
    expect(fresh(booked(), THURSDAY)).toEqual({ life: booked(), effects: [], because: 'the contractor keeps the day' });
  });

  it('declined: back with the owner, its day and its mark gone', () => {
    const marked = fresh(asked(), THURSDAY).life;
    expect(fresh(marked, { declines: true })).toEqual({ life: { ...asked(), state: 'with_owner', contractor_heard: true, repair_review:'cancelled' },
      effects: ['surface'], contractor: 'declined', because: 'the contractor cancelled the visit: arrange another' });
    expect(answer(marked, { declines: true }).life).not.toHaveProperty('visit_new_email');
  });

  it('no day, or one Recued could not read: told, and not their answer, so their silence about this repair is still told', () => {
    const none = fresh(asked(), { visit_date: '', names_cost: true });
    expect(none).toEqual({ life: asked(), effects: ['surface'], contractor: 'no_day', because: 'the contractor answered with no day' });
    expect(aiAutomationCaseNextTimerAt(none.life)).toBe(LATE_AT);
    const unread = fresh(asked(), {}, undefined, { unread: true });
    expect(unread).toEqual({ life: asked(), effects: ['surface'], contractor: 'unread',
      because: 'Recued could not read the contractor\'s answer: yours to read' });
    expect(aiAutomationCaseNextTimerAt(unread.life)).toBe(LATE_AT);
    // In Recued's own thread, each is theirs: no late notice after it.
    expect(aiAutomationCaseNextTimerAt(answer(asked(), { visit_date: '' }).life)).toBeUndefined();
    expect(aiAutomationCaseNextTimerAt(answer(asked(), {}, undefined, { unread: true }).life)).toBeUndefined();
    // A booked case's mark stays through a new email with no day.
    const marked = fresh(asked(), THURSDAY).life;
    expect(fresh(marked, { visit_date: '' }).life).toEqual(marked);
  });

  it('is looked at in Recued\'s thread\'s order: whose it is, its sender check, which repair, a request done', () => {
    const done = { ...booked(), state: 'done' as const, closed: true };
    expect(fresh(done, {}, undefined, { other_sender: true, authenticated: false, earlier: true, unread: true }).contractor).toBe('other_sender');
    expect(fresh(asked(), THURSDAY, undefined, { authenticated: false })).toMatchObject({ life: asked(), contractor: 'unchecked' });
    expect(fresh(asked(), THURSDAY, undefined, { earlier: true })).toMatchObject({ life: asked(), contractor: 'earlier' });
    expect(fresh(done, THURSDAY)).toMatchObject({ life: done, contractor: 'request_done' });
  });

  it('in a case the owner holds, the day is kept and marked, and Recued tells the tenant nothing', () => {
    const step = fresh({ ...asked(), handed_over: true }, THURSDAY);
    expect(step).toMatchObject({ life: { state: 'booked', visit_new_email: true, handed_over: true }, contractor: 'booked' });
    expect(step).not.toHaveProperty('visit');
  });

  it('kept as stored; a mark with no day is none; a repair asked about afresh drops it with the rest', () => {
    const marked = fresh(asked(), THURSDAY).life;
    expect(parseAiAutomationCaseLife(JSON.parse(JSON.stringify(marked)))).toEqual(marked);
    expect(parseAiAutomationCaseLife({ ...marked, visit: { date: '2026-02-30' } })).not.toHaveProperty('visit_new_email');
    expect(parseAiAutomationCaseLife({ ...marked, visit_new_email: 'yes' })).toEqual({ ...asked(), state: 'booked', visit: booked().visit, visit_check_at:Date.UTC(2026,11,18,9) });
    const done = stepTenantRequestCase(marked, { kind: 'message', at: T0 + DAY, read: { repair_done: true }, authenticated: true }).life;
    const again = stepTenantRequestCase(done, { kind: 'message', at: T0 + 10 * DAY, read: { repair: 'the boiler is off' }, authenticated: true }).life;
    expect(again).toMatchObject({ state: 'reported' });
    expect(again).not.toHaveProperty('visit_new_email');
  });
});

describe('(a) what the owner and the tenant are told of it', () => {
  const VISIT = { date: '2026-12-17', time: '09:00' };
  const input = { contract_id: CONTRACT, reported_at: T0, to: 'Sam Lee <Sam.Lee@mail.example>', from: 'gmail-main', tenant: 'Sam Lee',
    contractor: 'Joe\'s Plumbing', visit: VISIT, reply_subject: 'Kitchen tap' };

  it('the tenant\'s notice of a day from a new email asks the owner every time, whatever else the answer said', () => {
    expect(aiAutomationTenantVisitCall({ ...input, new_email: true })).toMatchObject({ ok: true, send_rule: AI_AUTOMATION_TENANT_VISIT_NEW_EMAIL_WORDS });
    expect(aiAutomationTenantVisitCall({ ...input, new_email: true, check: 'cost' })).toMatchObject({ send_rule: AI_AUTOMATION_TENANT_VISIT_NEW_EMAIL_WORDS });
    expect(aiAutomationTenantVisitCall({ ...input, check: 'cost' })).toMatchObject({ send_rule: AI_AUTOMATION_TENANT_VISIT_CHECK_WORDS.cost });
    expect(aiAutomationTenantVisitCall({ ...input, new_email: false })).not.toHaveProperty('send_rule');
    expect(AI_AUTOMATION_TENANT_VISIT_NEW_EMAIL_WORDS).toBe('the contractor gave the day in a new email, not in reply to Recued\'s,'
      + ' so it may be about another job: you read it before the tenant is told the day');
  });

  it('the owner\'s notice says it came in a new email, to be read before it is taken for this repair\'s', () => {
    const at = { title: 'Kitchen tap', contractor: 'Joe\'s Plumbing', unit: 'Flat 2, Harbour House', new_email: true };
    const text = (more: Partial<Parameters<typeof aiAutomationContractorNotice>[0]>) =>
      aiAutomationContractorNotice({ ...at, news: 'booked', ...more }).text;
    const AFTER = ' They wrote it in a new email, not in reply to Recued\'s: read it to be sure it is about this repair.';
    expect(text({ visit: VISIT, told: 'asked' })).toBe('Joe\'s Plumbing can come on Thursday 17 December 2026, at 09:00, for the repair'
      + ` “Kitchen tap” in Flat 2, Harbour House.${AFTER} Recued asks you before it tells the tenant.`);
    expect(text({ news: 'moved', visit: VISIT, told: 'held', check: 'asks' })).toBe('Joe\'s Plumbing moved the visit for the repair'
      + ' “Kitchen tap” in Flat 2, Harbour House to Thursday 17 December 2026, at 09:00. They ask you something: read their email.'
      + `${AFTER} The case is yours: tell the tenant yourself.`);
    expect(text({ news: 'declined' })).toBe(`Joe's Plumbing cannot do the repair “Kitchen tap” in Flat 2, Harbour House: it is yours to arrange.${AFTER}`);
    expect(text({ news: 'no_day', check: 'cost' })).toBe('Joe\'s Plumbing wrote in a new email, not in reply to Recued\'s, giving no day:'
      + ' read it to see whether it is about the repair “Kitchen tap” in Flat 2, Harbour House.');
    expect(aiAutomationContractorNotice({ title: 'Kitchen tap', news: 'unread', new_email: true }).text).toBe('Recued could not read a new'
      + ' email from the contractor, not in reply to Recued\'s: read it in the mailbox to see whether it is about the repair “Kitchen tap”.');
    // What no new email changes: the late notice, and one not theirs.
    expect(text({ news: 'late' })).toBe(aiAutomationContractorNotice({ ...at, news: 'late', new_email: false }).text);
    expect(text({ news: 'other_sender' })).not.toContain('new email');
    // In Recued's own thread, as before.
    expect(aiAutomationContractorNotice({ ...at, news: 'no_day', new_email: false }).text).toBe('Joe\'s Plumbing answered about the repair'
      + ' “Kitchen tap” in Flat 2, Harbour House, giving no day. Read their email.');
  });

  it('one left to the owner names the contractor and each repair Recued asked them about', () => {
    expect(aiAutomationContractorUnplacedNotice({ contractor: 'Joe\'s Plumbing', repairs: [
      { title: 'Kitchen tap', unit: 'Flat 2, Harbour House' }, { title: 'Boiler', unit: ' ' }, { title: 'Shower', unit: 'Flat 4' },
    ] })).toEqual({
      title: 'AI automation: the contractor wrote',
      text: 'Joe\'s Plumbing wrote in a new email, not in reply to Recued\'s, and Recued asked them about 3 of your repairs:'
        + ' “Kitchen tap” in Flat 2, Harbour House, “Boiler” and “Shower” in Flat 4. Recued cannot tell which it is about, so it did'
        + ' nothing with it: read it in the mailbox.',
    });
    expect(aiAutomationContractorUnplacedNotice({ contractor: 'jobs@pipes.example', repairs: [{ title: 'Tap' }, { title: 'Boiler' }] }).text)
      .toMatch(/^jobs@pipes\.example wrote in a new email, .* about 2 of your repairs: “Tap” and “Boiler”\. /u);
    expect(aiAutomationContractorUnplacedNotice({ contractor: ' ', repairs: [{ title: 'Tap' }, { title: 'Boiler' }] }).text)
      .toMatch(/^A contractor wrote in a new email/u);
  });
});

/** Opened on 3 December 2026 at noon UTC, its rent due on the 1st; its first reminder asked on the 8th at 9:00. */
const remindedRent = (): RentCaseLife =>
  stepRentCase(newRentCaseLife(CONTRACT, 1, Date.UTC(2026, 11, 3, 12))!, { kind: 'timer', at: Date.UTC(2026, 11, 8, 9) }).life;
const rentSays = (life: RentCaseLife, read: Record<string, string | boolean>, extra: Partial<Extract<AiAutomationCaseEvent, { kind: 'message' }>> = {}) =>
  stepRentCase(life, { kind: 'message', at: Date.UTC(2026, 11, 9, 9), read, authenticated: true, ...extra });
const TAP = { repair: 'the kitchen tap leaks' };
const NO_HEAT = { repair: 'the boiler is off, no heating', essential: true };

describe('(b) a repair reported in reply to a rent reminder (ruling 36)', () => {
  it('is read as a tenant\'s request reads it, under its names and words, and shown once in the case\'s header', () => {
    expect(AI_AUTOMATION_PLAYBOOK_VARIABLES.rent).toBe(RENT_VARIABLES);
    expect(RENT_VARIABLES.map((variable) => variable.name)).toEqual(['says_rent_paid', 'asks_for_time', 'disputes_rent', 'repair', 'essential']);
    for (const name of ['repair', 'essential']) {
      expect(RENT_VARIABLES.find((variable) => variable.name === name)).toBe(TENANT_REQUEST_VARIABLES.find((variable) => variable.name === name));
    }
    expect(aiAutomationReadRows({ repair: 'the tap leaks', essential: false, says_rent_paid: true })).toEqual([
      { label: 'What is wrong', value: 'the tap leaks' }, { label: 'The home cannot go without it', value: 'No' },
      { label: 'Says they paid the rent', value: 'Yes' },
    ]);
  });

  it('is the owner\'s: withdrawn, told and handed over, raised when the home cannot go without it', () => {
    expect(RENT_STATES).toContain('repair');
    expect(RENT_STATE_WORDS.repair).toBe('They report a repair');
    expect(rentSays(remindedRent(), TAP)).toEqual({
      life: { ...remindedRent(), state: 'repair', handed_over: true, reminded: false }, effects: ['withdraw', 'surface', 'hand_over'],
      because: 'they report a repair: yours to arrange',
    });
    expect(rentSays(remindedRent(), NO_HEAT)).toMatchObject({ life: { state: 'repair' },
      effects: ['withdraw', 'raise', 'surface', 'hand_over'] });
    // An empty reading is no repair; "essential" alone is nothing, wherever the case would be raised for a repair.
    expect(rentSays(remindedRent(), { repair: ' ', essential: true })).toEqual({ life: remindedRent(), effects: ['keep_going'],
      because: 'a new message from the tenant' });
    expect(rentSays(remindedRent(), { says_rent_paid: true, essential: true }).effects).toEqual(['withdraw', 'surface', 'hand_over']);
    expect(rentSays(rentSays(remindedRent(), TAP).life, { essential: true }).effects).toEqual(['keep_going']);
  });

  it('before asking for time (one who will not pay until it is done); after saying they paid, or disputing the rent', () => {
    expect(rentSays(remindedRent(), { ...TAP, asks_for_time: true })).toMatchObject({ life: { state: 'repair' },
      because: 'they report a repair, and ask for time to pay: yours to arrange' });
    expect(rentSays(remindedRent(), { ...NO_HEAT, says_rent_paid: true })).toMatchObject({ life: { state: 'says_paid' },
      effects: ['withdraw', 'raise', 'surface', 'hand_over'], because: 'they say they paid, and report a repair: yours to check and record' });
    expect(rentSays(remindedRent(), { ...TAP, disputes_rent: true })).toMatchObject({ life: { state: 'disputed' },
      effects: ['withdraw', 'raise', 'surface', 'hand_over'], because: 'they dispute the rent, and report a repair' });
    // Could not be read: as before.
    expect(rentSays(remindedRent(), TAP, { unread: true })).toMatchObject({ life: { state: 'reminding' } });
  });

  it('in a case the owner holds, only drafted, raised for one the home cannot go without; closed, theirs to read', () => {
    const held = rentSays(remindedRent(), TAP).life;
    expect(rentSays(held, TAP)).toEqual({ life: held, effects: ['keep_going'], because: 'a new message in a case you hold: the AI only drafts' });
    expect(rentSays(held, NO_HEAT).effects).toEqual(['raise', 'keep_going']);
    const ended = stepRentCase(newRentCaseLife(CONTRACT, 1, Date.UTC(2026, 11, 3, 12))!, { kind: 'rent', at: Date.UTC(2026, 11, 4, 9), fact: 'ended' }).life;
    expect(rentSays(ended, NO_HEAT)).toEqual({ life: ended, effects: ['raise', 'surface'],
      because: 'they wrote about a tenancy whose rent Recued no longer chases: yours to read' });
    expect(rentSays(ended, TAP).effects).toEqual(['surface']);
  });

  it('handed back, it watches again; kept as stored', () => {
    const held = rentSays(remindedRent(), TAP).life;
    expect(parseAiAutomationCaseLife(JSON.parse(JSON.stringify(held)))).toEqual(held);
    expect(stepRentCase(held, { kind: 'hand_back', at: Date.UTC(2026, 11, 20, 9) })).toMatchObject({
      life: { state: 'watching', handed_over: false }, effects: ['work_newest'] });
  });
});
