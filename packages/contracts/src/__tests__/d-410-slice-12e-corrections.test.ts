/** D-410 slice 12e, its seventh part — what the owner and the tenant correct. (1) The owner's "Not this one" to telling
 *  the tenant a day from the contractor's new email: that day is not this repair's, so the case goes back to how it was
 *  before it, one day at a time: their silence about the repair is told again, or the day they gave before is kept. The
 *  ask's last row says which. (2) A tenant correcting what they said of the repair: in mail that passed its sender
 *  check, the correction replaces what the case held, and the owner is told once the repair is theirs. The server's
 *  side is `d-410-slice-12e-tenant-contractors.test.ts`'s and `ai-automation-service.test.ts`'s. */
import { describe, expect, it } from 'vitest';

import {
  RENT_VARIABLES, TENANT_REQUEST_TIMING, TENANT_REQUEST_VARIABLES, TENANT_REQUEST_VARIABLE_WORDS, TENANT_VISIT_NEW_EMAIL_DEPTH,
  aiAutomationCaseNextTimerAt, newRentCaseLife, newSupportCaseLife, parseAiAutomationCaseLife, stepAiAutomationCase,
  stepTenantRequestCase, switchToTenantRequestCase, type AiAutomationCaseEvent, type TenantRequestBeforeNewEmail,
  type TenantRequestCaseLife,
} from '../ai-automation-playbook.js';
import type { GridDecision } from '../ai-automation-grid.js';
import {
  AI_AUTOMATION_TENANT_REQUEST_DENY_WORDS, AI_AUTOMATION_TENANT_VISIT_BACK_WORDS, AI_AUTOMATION_TENANT_VISIT_CHECK_WORDS,
  AI_AUTOMATION_TENANT_VISIT_NEW_EMAIL_WORDS, aiAutomationTenantRequestAskRows, aiAutomationTenantVisitCall,
  aiAutomationTenantVisitNotThisWords,
} from '../ai-automation-tenant-contractor.js';
import { tenantRepairReadingsKept, type TenantVisit } from '../ai-automation-tenant-request.js';

const DAY = 86_400_000;
/** Monday 14 December 2026, 10:00 UTC. */
const T0 = Date.UTC(2026, 11, 14, 10);
const CONTRACT = 'rc_01HZY3K8Q2';
const ZONE = 'Europe/London';
const THURSDAY = { visit_date: '2026-12-17', visit_time: '09:00' };
const FULL = {
  repair: 'the kitchen tap leaks', repair_where: 'the kitchen', repair_since: 'Monday', repair_access: 'any weekday morning',
  repair_kind: 'plumbing',
};

/** A tap reported in full: with the owner. */
const withOwner = (): TenantRequestCaseLife => stepTenantRequestCase(switchToTenantRequestCase(newSupportCaseLife(), CONTRACT)!, {
  kind: 'message', at: T0, authenticated: true, read: FULL,
}).life;
/** …and Recued's email asked the contractor an hour later. */
const asked = (): TenantRequestCaseLife => stepTenantRequestCase(withOwner(), { kind: 'contractor_asked', at: T0 + 3_600_000 }).life;
/** The contractor's answer in Recued's own thread. */
const answer = (
  life: TenantRequestCaseLife, read: Readonly<Record<string, string | boolean>>,
  over: Partial<Extract<AiAutomationCaseEvent, { kind: 'contractor_reply' }>> = {},
) => stepTenantRequestCase(life, { kind: 'contractor_reply', at: T0 + 4 * 3_600_000, read, authenticated: true, ...over },
  TENANT_REQUEST_TIMING, ZONE);
/** …and in an email they wrote new, joined to the case by their address alone. */
const fresh = (life: TenantRequestCaseLife, read: Readonly<Record<string, string | boolean>>) => answer(life, read, { new_email: true });
/** Booked for Thursday 17 December at 09:00, from Recued's own thread. */
const booked = (): TenantRequestCaseLife => answer(asked(), THURSDAY).life;
/** The owner's "Not this one" to telling the tenant `visit`: the day the case holds, unless said. */
const notThis = (life: TenantRequestCaseLife, visit: TenantVisit = life.visit!) =>
  stepTenantRequestCase(life, { kind: 'visit_not_this', at: T0 + DAY, visit });
const LATE_AT = T0 + 3_600_000 + TENANT_REQUEST_TIMING.contractor_late_ms;
const BACK = 'you said the day from the contractor\'s new email is not this repair\'s: the case is as it was before it';
const NONE = 'the case keeps no day from a new email of the contractor\'s';
const depth = (before: TenantRequestBeforeNewEmail | undefined): number =>
  before === undefined ? 0 : 1 + depth(before.before_new_email);

describe('(1) "Not this one" to a day from the contractor\'s new email', () => {
  it('with the contractor asked: back to waiting for their answer, so their silence is told when it comes due', () => {
    const marked = fresh(asked(), THURSDAY).life;
    // While the case holds that day, it tells no silence: it is booked.
    expect(aiAutomationCaseNextTimerAt(marked)).toBe(Date.UTC(2026,11,18,9));
    const step = notThis(marked);
    expect(step).toEqual({ life: asked(), effects: [], because: BACK });
    expect(aiAutomationCaseNextTimerAt(step.life)).toBe(LATE_AT);
    // Told already that they had not answered: not told again.
    const late: TenantRequestCaseLife = { ...asked(), contractor_late_told: true };
    const again = notThis(fresh(late, THURSDAY).life).life;
    expect(again).toEqual(late);
    expect(aiAutomationCaseNextTimerAt(again)).toBeUndefined();
  });

  it('with a day they gave in Recued\'s own thread: back to that day, still their answer', () => {
    const moved = fresh(booked(), { visit_date: '2026-12-18' }).life;
    expect(moved).toMatchObject({ visit: { date: '2026-12-18' }, contractor_heard: true });
    expect(notThis(moved)).toEqual({ life: booked(), effects: [], because: BACK });
  });

  it('with the job declined before: the owner\'s to arrange again', () => {
    const declined = answer(asked(), { declines: true }).life;
    expect(declined).toMatchObject({ state: 'with_owner' });
    expect(notThis(fresh(declined, THURSDAY).life).life).toEqual(declined);
  });

  it('each no goes back one day: a day from a new email after another', () => {
    const first = fresh(asked(), THURSDAY).life;
    const second = fresh(first, { visit_date: '2026-12-18' }).life;
    expect(second.before_new_email).toEqual({ state: 'booked', visit: first.visit, visit_new_email: true,
      before_new_email: { state: 'contractor_asked' } });
    const one = notThis(second);
    expect(one.life).toEqual(first);
    expect(notThis(one.life).life).toEqual(asked());
  });

  it('does nothing to any other day: an earlier one, one from Recued\'s thread, one kept with nothing behind it, a request done', () => {
    const marked = fresh(asked(), THURSDAY).life;
    // An earlier day's notice, withdrawn when the day moved.
    expect(notThis(marked, { date: '2026-12-18' })).toEqual({ life: marked, effects: [], because: NONE });
    expect(notThis(marked, { date: '2026-12-17' })).toEqual({ life: marked, effects: [], because: NONE });
    // A day from Recued's own thread is theirs.
    expect(notThis(booked())).toEqual({ life: booked(), effects: [], because: NONE });
    // Kept before its seventh part, with nothing to go back to.
    const bare = { ...marked };
    delete (bare as { before_new_email?: unknown }).before_new_email;
    expect(notThis(bare)).toEqual({ life: bare, effects: [], because: NONE });
    const done = stepTenantRequestCase(marked, { kind: 'message', at: T0 + DAY, read: { repair_done: true }, authenticated: true }).life;
    expect(done.closed).toBe(true);
    expect(notThis(done)).toEqual({ life: done, effects: [], because: NONE });
    // Their answer in Recued's own thread takes the place of what a new email left: nothing to go back to after it.
    const answered = answer(marked, { visit_date: '2026-12-19' }).life;
    expect(answered).not.toHaveProperty('before_new_email');
    expect(notThis(answered).life).toEqual(answered);
    // Nor is the same day again in Recued's thread anything but theirs.
    expect(answer(marked, THURSDAY).life).toEqual(booked());
  });

  it('every other playbook leaves it alone', () => {
    const event = { kind: 'visit_not_this', at: T0, visit: { date: '2026-12-17' } } as const;
    const support = newSupportCaseLife();
    expect(stepAiAutomationCase(support, event, {})).toMatchObject({ life: support, effects: [] });
    const rent = newRentCaseLife(CONTRACT, 1, Date.UTC(2026, 11, 3, 12))!;
    expect(stepAiAutomationCase(rent, event, {})).toMatchObject({ life: rent, effects: [] });
  });

  it('kept as stored, at most its depth of days behind the one it holds; anything else is none', () => {
    let life = asked();
    for (let n = 0; n < TENANT_VISIT_NEW_EMAIL_DEPTH + 3; n += 1) life = fresh(life, { visit_date: `2026-12-${String(15 + n)}` }).life;
    expect(depth(life.before_new_email)).toBe(TENANT_VISIT_NEW_EMAIL_DEPTH);
    expect(parseAiAutomationCaseLife(JSON.parse(JSON.stringify(life)))).toEqual(life);
    // Stored deeper: read to its depth.
    const marked = fresh(asked(), THURSDAY).life;
    let raw: Record<string, unknown> = { state: 'contractor_asked' };
    for (let n = 0; n < 12; n += 1) {
      raw = { state: 'booked', visit: { date: `2027-01-${String(10 + n)}` }, visit_new_email: true, before_new_email: raw };
    }
    const parsed = parseAiAutomationCaseLife({ ...marked, before_new_email: raw }) as TenantRequestCaseLife;
    expect(depth(parsed.before_new_email)).toBe(TENANT_VISIT_NEW_EMAIL_DEPTH);
    // A state that is none or done, a day booked with no day, not an object: none.
    for (const before of [{ state: 'gone' }, { state: 'done' }, { state: 'booked' }, { state: 'booked', visit: { date: '2026-02-30' } },
      'contractor_asked', null]) {
      expect(parseAiAutomationCaseLife({ ...marked, before_new_email: before })).not.toHaveProperty('before_new_email');
    }
    // A mark, or a day before it, only with the day they belong to.
    expect((parseAiAutomationCaseLife({ ...marked, before_new_email: { state: 'contractor_asked', visit_new_email: true,
      before_new_email: { state: 'with_owner' } } }) as TenantRequestCaseLife).before_new_email).toEqual({ state: 'contractor_asked' });
    // Only with the case's own mark.
    expect(parseAiAutomationCaseLife({ ...marked, visit_new_email: false })).not.toHaveProperty('before_new_email');
    // A repair asked about afresh drops it with the rest.
    const done = stepTenantRequestCase(marked, { kind: 'message', at: T0 + DAY, read: { repair_done: true }, authenticated: true }).life;
    const reported = stepTenantRequestCase(done, { kind: 'message', at: T0 + 10 * DAY, read: { repair: 'the boiler is off' },
      authenticated: true }).life;
    expect(reported).toMatchObject({ state: 'reported' });
    expect(reported).not.toHaveProperty('before_new_email');
  });
});

describe('(1) what the owner is asked', () => {
  const VISIT = { date: '2026-12-17', time: '09:00' };
  const input = { contract_id: CONTRACT, reported_at: T0, to: 'Sam Lee <Sam.Lee@mail.example>', from: 'gmail-main', tenant: 'Sam Lee',
    contractor: 'Joe\'s Plumbing', visit: VISIT };
  const GRID: GridDecision = { automation_id: 'dsh_desk', incident_rank: 'normal', action_rank: 3, term: null, preset: 'balanced',
    cell: 'ask_every_time', action: 'ask', pieces: [] };

  it('its last row says what the No does: back to the day before, to waiting for the contractor, or to the owner', () => {
    expect(aiAutomationTenantVisitNotThisWords({ state: 'booked', visit: VISIT }, false)).toBe('Recued does not tell the tenant this'
      + ' day, and the visit goes back to Thursday 17 December 2026, at 09:00, the day the contractor gave before');
    expect(aiAutomationTenantVisitNotThisWords({ state: 'contractor_asked' }, false)).toBe('Recued does not tell the tenant the day,'
      + ' and waits for the contractor\'s answer about this repair again, telling you if they have not answered 2 days after'
      + ' Recued\'s email');
    expect(aiAutomationTenantVisitNotThisWords({ state: 'contractor_asked' }, true)).toBe('Recued does not tell the tenant the day,'
      + ' and waits for the contractor\'s answer about this repair again');
    expect(aiAutomationTenantVisitNotThisWords({ state: 'with_owner' }, false)).toBe('Recued does not tell the tenant the day, and'
      + ' the repair is yours to arrange, as it was');
    expect(aiAutomationTenantRequestAskRows(GRID, 'visit').at(-1))
      .toEqual({ label: 'If you deny', value: AI_AUTOMATION_TENANT_REQUEST_DENY_WORDS.visit });
    expect(aiAutomationTenantRequestAskRows(GRID, 'visit', 'the words').at(-1)).toEqual({ label: 'If you deny', value: 'the words' });
  });

  it('a day the case went back to asks every time, saying why: a new email\'s reason first, a check\'s after it', () => {
    const plain = aiAutomationTenantVisitCall(input);
    const back = aiAutomationTenantVisitCall({ ...input, back: true });
    expect(plain).not.toHaveProperty('send_rule');
    expect(back).toMatchObject({ ok: true, send_rule: AI_AUTOMATION_TENANT_VISIT_BACK_WORDS });
    expect(aiAutomationTenantVisitCall({ ...input, back: true, new_email: true }))
      .toMatchObject({ send_rule: AI_AUTOMATION_TENANT_VISIT_NEW_EMAIL_WORDS });
    expect(aiAutomationTenantVisitCall({ ...input, back: true, check: 'cost' })).toMatchObject({ send_rule: AI_AUTOMATION_TENANT_VISIT_BACK_WORDS });
    expect(aiAutomationTenantVisitCall({ ...input, check: 'cost' })).toMatchObject({ send_rule: AI_AUTOMATION_TENANT_VISIT_CHECK_WORDS.cost });
    // The notice itself is the same: a yes to it is a yes to what was asked.
    expect(plain.ok && back.ok && back.args).toEqual(plain.ok && plain.args);
  });
});

describe('(2) a tenant correcting what they said of the repair', () => {
  /** The tenant writes, their email's sender check passed unless said. */
  const say = (life: TenantRequestCaseLife, read: Readonly<Record<string, string | boolean>>, authenticated = true) =>
    stepTenantRequestCase(life, { kind: 'message', at: T0 + DAY, read, authenticated });
  const CORRECTS = { repair_where: 'the bathroom, not the kitchen', repair_corrects: true };

  it('is read by the tenant\'s pass alone, a yes or no of its own', () => {
    expect(TENANT_REQUEST_VARIABLES.find((variable) => variable.name === 'repair_corrects')).toEqual({ name: 'repair_corrects',
      kind: 'yes_no', description: 'true only if the sender says something they said before about the problem was wrong, and'
        + ' says what is right; false for an email that only adds to it or says it again' });
    expect(TENANT_REQUEST_VARIABLE_WORDS.repair_corrects).toBe('they correct what they said');
    expect(RENT_VARIABLES.map((variable) => variable.name)).not.toContain('repair_corrects');
  });

  it('replaces each detail it reads, in mail that passed its sender check; otherwise a detail held keeps its first reading', () => {
    const held = { repair: 'tap will not turn off properly and drips', repair_where: 'kitchen', repair_access: 'afternoons',
      repair_kind: 'plumbing' };
    const read = { repair: 'bathroom tap drips', repair_where: 'bathroom', repair_corrects: true, repair_kind: 'plumbing' };
    expect(tenantRepairReadingsKept(read, held, true)).toEqual(read);
    // Mail that may not be theirs corrects nothing: it fills only what is missing.
    expect(tenantRepairReadingsKept({ ...read, repair_since: 'Monday' }, held, false))
      .toEqual({ repair_corrects: true, repair_kind: 'plumbing', repair_since: 'Monday' });
    // An email that is no correction keeps each as first read.
    expect(tenantRepairReadingsKept({ ...read, repair_corrects: false }, held, true)).toEqual({ repair_corrects: false, repair_kind: 'plumbing' });
  });

  it('told to the owner once the repair is theirs, however it stands; raised as well when the home cannot go without it', () => {
    expect(say(withOwner(), CORRECTS)).toEqual({ life: withOwner(), effects: ['surface', 'keep_going'],
      because: 'the tenant corrected what they said of the repair you have' });
    expect(say(asked(), CORRECTS)).toEqual({ life: asked(), effects: ['surface', 'keep_going'],
      because: 'the tenant corrected what they said of the repair after the contractor was asked: tell the contractor if it matters' });
    expect(say(booked(), CORRECTS)).toEqual({ life: booked(), effects: ['surface', 'keep_going'],
      because: 'the tenant corrected what they said of the repair, with the contractor\'s visit booked: tell the contractor if it'
        + ' matters' });
    expect(say(withOwner(), { ...CORRECTS, essential: true }).effects).toEqual(['raise', 'surface', 'keep_going']);
    expect(say(asked(), { ...CORRECTS, essential: true }).effects).toEqual(['raise', 'surface', 'keep_going']);
  });

  it('is not told from mail that may not be theirs, nor before the owner has the repair: the case asks on', () => {
    expect(say(withOwner(), CORRECTS, false)).toEqual({ life: withOwner(), effects: ['keep_going'],
      because: 'a new message about a repair you have' });
    expect(say(asked(), CORRECTS, false).effects).toEqual(['keep_going']);
    const half = stepTenantRequestCase(switchToTenantRequestCase(newSupportCaseLife(), CONTRACT)!, {
      kind: 'message', at: T0, authenticated: true, read: { repair: 'the kitchen tap leaks', repair_where: 'the kitchen' },
    }).life;
    expect(half).toMatchObject({ state: 'reported' });
    const said = { repair_where: 'the bathroom, not the kitchen', repair_since: 'Monday' };
    expect(say(half, { ...said, repair_corrects: true })).toEqual(say(half, said));
  });
});
