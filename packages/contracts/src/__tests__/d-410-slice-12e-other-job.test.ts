/** D-410 slice 12e, its ninth part — a contractor's new email about another job. Joined to a repair by their address alone
 *  (its sixth part), a new email of theirs is read against the repair Recued asked them about (`repair.read`: the home,
 *  and what is wrong and where, as Recued's email gave them) for whether it is about something else
 *  (`CONTRACTOR_NEW_EMAIL_VARIABLES`' `other_job`). One read so is told to the owner and moves nothing: no day it gives
 *  is booked, no job it turns down given back, and their silence about this repair is still told. The service's side is
 *  `ai-automation-service.test.ts`'s, the module's `d-410-slice-12e-tenant-contractors.test.ts`'s. */
import { describe, expect, it } from 'vitest';

import {
  CONTRACTOR_NEW_EMAIL_VARIABLES, CONTRACTOR_REPLY_VARIABLES, TENANT_CONTRACTOR_NEWS, TENANT_REQUEST_TIMING,
  aiAutomationCaseNextTimerAt, newSupportCaseLife, stepTenantRequestCase, switchToTenantRequestCase,
  type AiAutomationCaseEvent, type TenantRequestCaseLife,
} from '../ai-automation-playbook.js';
import { aiAutomationContractorNotice, aiAutomationContractorRepairRead } from '../ai-automation-tenant-contractor.js';

/** Monday 14 December 2026, 10:00 UTC. */
const T0 = Date.UTC(2026, 11, 14, 10);
const CONTRACT = 'rc_01HZY3K8Q2';
const ZONE = 'Europe/London';
const THURSDAY = { visit_date: '2026-12-17', visit_time: '09:00' };
const LATE_AT = T0 + 3_600_000 + TENANT_REQUEST_TIMING.contractor_late_ms;

/** A tap reported in full, with the owner; Recued's email asked the contractor an hour later. */
const asked = (): TenantRequestCaseLife => stepTenantRequestCase(stepTenantRequestCase(
  switchToTenantRequestCase(newSupportCaseLife(), CONTRACT)!, {
    kind: 'message', at: T0, authenticated: true,
    read: { repair: 'the kitchen tap leaks', repair_where: 'the kitchen', repair_since: 'Monday', repair_access: 'any weekday morning', repair_kind: 'plumbing' },
  }).life, { kind: 'contractor_asked', at: T0 + 3_600_000 }).life;
/** The contractor's answer in Recued's own thread, their email checked unless said otherwise. */
const answer = (
  life: TenantRequestCaseLife, read: Readonly<Record<string, string | boolean>>,
  over: Partial<Extract<AiAutomationCaseEvent, { kind: 'contractor_reply' }>> = {},
) => stepTenantRequestCase(life, { kind: 'contractor_reply', at: T0 + 4 * 3_600_000, read, authenticated: true, ...over },
  TENANT_REQUEST_TIMING, ZONE);
/** …and in an email they wrote new, joined to the case by their address alone. */
const fresh = (
  life: TenantRequestCaseLife, read: Readonly<Record<string, string | boolean>>,
  over: Partial<Extract<AiAutomationCaseEvent, { kind: 'contractor_reply' }>> = {},
) => answer(life, read, { new_email: true, ...over });
const OTHER = { effects: ['surface'], contractor: 'other_job',
  because: 'the contractor wrote a new email about another job: nothing was done with it' };

describe('what a new email of theirs is read for', () => {
  it('their answer\'s variables, the very objects, and then whether it is about another job; Recued\'s own thread reads none', () => {
    expect(CONTRACTOR_NEW_EMAIL_VARIABLES.slice(0, -1)).toEqual(CONTRACTOR_REPLY_VARIABLES);
    CONTRACTOR_REPLY_VARIABLES.forEach((variable, n) => expect(CONTRACTOR_NEW_EMAIL_VARIABLES[n]).toBe(variable));
    expect(CONTRACTOR_NEW_EMAIL_VARIABLES.at(-1)).toEqual({
      name: 'other_job', kind: 'yes_no',
      description: 'true only if the email is about something other than the repair in repair.read: a job at another home or'
        + ' address, another repair, or no job at all (a newsletter, their opening hours); false if it is about that repair,'
        + ' or does not say which job it is about',
    });
    expect(CONTRACTOR_REPLY_VARIABLES.map((variable) => variable.name)).not.toContain('other_job');
  });

  it('against the repair as Recued\'s email gave it: its home, what is wrong and where, and nothing more', () => {
    const details = { repair: 'the kitchen tap leaks.', repair_where: 'the kitchen', repair_since: 'Monday', repair_access: 'any weekday morning' };
    expect(aiAutomationContractorRepairRead({ unit: 'Flat 2, Harbour House', address: '1 Quay Street', details }))
      .toEqual({ home: 'Flat 2, Harbour House, 1 Quay Street', what: 'the kitchen tap leaks', where: 'the kitchen' });
    // An address Rental Book no longer holds: the unit alone; no unit, or nothing wrong said, none at all.
    expect(aiAutomationContractorRepairRead({ unit: 'Flat 2, Harbour House', address: ' ', details }))
      .toEqual({ home: 'Flat 2, Harbour House', what: 'the kitchen tap leaks', where: 'the kitchen' });
    expect(aiAutomationContractorRepairRead({ address: '1 Quay Street', details })).toBeUndefined();
    expect(aiAutomationContractorRepairRead({ unit: 'Flat 2', address: '1 Quay Street', details: { ...details, repair: ' ' } })).toBeUndefined();
    // A phone number or an email address, which Recued's email to them leaves out, is left out here too.
    expect(aiAutomationContractorRepairRead({ unit: 'Flat 2', details: { repair: 'the tap leaks, call 07700 900123' } })).toBeUndefined();
    expect(aiAutomationContractorRepairRead({ unit: 'Flat 2', details: { repair: 'the tap leaks', repair_where: 'ask sam@mail.example' } }))
      .toEqual({ home: 'Flat 2', what: 'the tap leaks' });
  });
});

describe('a new email read as another job\'s', () => {
  it('a day it gives is not booked, nor their answer: told, and their silence about this repair still told', () => {
    const step = fresh(asked(), { ...THURSDAY, other_job: true });
    expect(step).toEqual({ life: asked(), ...OTHER });
    expect(aiAutomationCaseNextTimerAt(step.life)).toBe(LATE_AT);
    // Read as this repair's, or with nothing read of it: booked and marked, as before.
    expect(fresh(asked(), { ...THURSDAY, other_job: false })).toMatchObject({ life: { state: 'booked', visit_new_email: true },
      contractor: 'booked' });
    expect(fresh(asked(), THURSDAY)).toMatchObject({ life: { state: 'booked', visit_new_email: true }, contractor: 'booked' });
  });

  it('a different address leaves the silence timer, a prior visit and the job itself intact', () => {
    const read = { ...THURSDAY, declines: true, check_address: true };
    const waiting = fresh(asked(), read);
    expect(waiting).toMatchObject({ life: asked(), effects: ['surface'], contractor: 'check_address' });
    expect(aiAutomationCaseNextTimerAt(waiting.life)).toBe(LATE_AT);
    const booked = answer(asked(), THURSDAY).life;
    expect(fresh(booked, read).life).toEqual(booked);
    expect(aiAutomationContractorNotice({ title: 'Tap', news: 'check_address' }).text).toContain('more than one job');
  });

  it('a job it turns down is not given back, nor a booked day moved or dropped; a day marked from a new email stays marked', () => {
    expect(fresh(asked(), { declines: true, other_job: true })).toEqual({ life: asked(), ...OTHER });
    const booked = answer(asked(), THURSDAY).life;
    expect(fresh(booked, { declines: true, other_job: true })).toEqual({ life: booked, ...OTHER });
    expect(fresh(booked, { visit_date: '2026-12-18', other_job: true })).toEqual({ life: booked, ...OTHER });
    const marked = fresh(asked(), THURSDAY).life;
    expect(fresh(marked, { visit_date: '2026-12-18', other_job: true })).toEqual({ life: marked, ...OTHER });
    // In a case the owner holds: nothing kept either.
    const held = { ...asked(), handed_over: true };
    expect(fresh(held, { ...THURSDAY, other_job: true })).toEqual({ life: held, ...OTHER });
  });

  it('in Recued\'s own thread it is this repair\'s: read so or not, the day is booked', () => {
    expect(answer(asked(), { ...THURSDAY, other_job: true })).toMatchObject({ life: { state: 'booked', visit: { date: '2026-12-17' } },
      contractor: 'booked' });
    expect(answer(asked(), { declines: true, other_job: true })).toMatchObject({ life: { state: 'with_owner' }, contractor: 'declined' });
  });

  it('is looked at after whose it is, its sender check and which repair; before a request done', () => {
    const read = { ...THURSDAY, other_job: true };
    expect(fresh(asked(), read, { other_sender: true }).contractor).toBe('other_sender');
    expect(fresh(asked(), read, { authenticated: false }).contractor).toBe('unchecked');
    expect(fresh(asked(), read, { earlier: true }).contractor).toBe('earlier');
    const done = { ...answer(asked(), THURSDAY).life, state: 'done' as const, closed: true };
    expect(fresh(done, read)).toEqual({ life: done, ...OTHER });
    expect(fresh(done, THURSDAY).contractor).toBe('request_done');
  });

  it('the owner is told it was read as another job\'s, and to read it in case it is this one\'s', () => {
    expect(TENANT_CONTRACTOR_NEWS).toContain('other_job');
    expect(aiAutomationContractorNotice({ title: 'Kitchen tap', news: 'other_job', contractor: 'Joe\'s Plumbing',
      unit: 'Flat 2, Harbour House', new_email: true })).toEqual({
      title: 'AI automation: an email from the contractor',
      text: 'Joe\'s Plumbing wrote in a new email, not in reply to Recued\'s, about what Recued read as another job, not the repair'
        + ' “Kitchen tap” in Flat 2, Harbour House: nothing was done with it. Read it in case it is about this one.',
    });
    expect(aiAutomationContractorNotice({ title: 'Kitchen tap', news: 'other_job' }).text).toBe('The contractor wrote in a new email,'
      + ' not in reply to Recued\'s, about what Recued read as another job, not the repair “Kitchen tap”: nothing was done with it.'
      + ' Read it in case it is about this one.');
  });
});
