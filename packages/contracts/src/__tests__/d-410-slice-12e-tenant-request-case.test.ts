/** D-410 slice 12e, its first part — a tenant's request as an AI automation's case (§7.5, ruling 32): a playbook of its
 *  own, taken by a case whose sender is a tenant on a live contract whatever its triage said, and left by none. It asks
 *  for what is missing of a repair, hands the repair to the owner naming the contractor for its kind (in full, at once
 *  for a home left without what it cannot go without, or 2 days after it was reported), gives the owner any request that
 *  is no repair, and is done when the tenant or the owner says so. And the setting that holds the owner's contractors. */
import { switchToHiringCase } from '../ai-automation-playbook.js';
import { describe, expect, it } from 'vitest';

import { parseDishAiAutomation } from '../ai-automation.js';
import {
  AI_AUTOMATION_PLAYBOOKS, AI_AUTOMATION_PLAYBOOK_VARIABLES, AI_AUTOMATION_VARIABLE_WORDS, TENANT_REQUEST_STATES,
  TENANT_REQUEST_STATE_WORDS, TENANT_REQUEST_TIMING, TENANT_REQUEST_VARIABLES, aiAutomationCaseNextTimerAt,
  aiAutomationReadRows, newErrandCaseLife, newGettingPaidCaseLife, newOrderCaseLife, newOutreachCaseLife, newRentCaseLife,
  newCommentCaseLife, newStoreOrderCaseLife, newSupportCaseLife, parseAiAutomationCaseLife, stepAiAutomationCase, stepTenantRequestCase,
  switchAiAutomationCasePlaybook, switchToTenantRequestCase, type AiAutomationCaseEvent, type AiAutomationCaseLife,
  type AiAutomationPlaybookId, type BookingCaseLife, type TenantRequestCaseLife,
} from '../ai-automation-playbook.js';
import {
  AI_AUTOMATION_TENANT_REPAIR_NOTICE_TITLE, TENANT_REPAIR_DETAILS, TENANT_REPAIR_KINDS, aiAutomationTenantContractorFor,
  aiAutomationTenantRepairAskLead, aiAutomationTenantRepairNotice, parseAiAutomationTenantRequestsSetting, tenantRepairKindOf, tenantRepairMissing,
  tenantRepairReadingsKept,
} from '../ai-automation-tenant-request.js';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 11, 14, 10);
const CONTRACT = 'rc_01HZY3K8Q2';

/** A support case its sender's contract turns into a tenant's request: reported, with nothing read yet. */
const opened = (): TenantRequestCaseLife => switchToTenantRequestCase(newSupportCaseLife(), CONTRACT)!;

/** The tenant writes, their email's sender check passed unless said otherwise. */
const say = (
  life: TenantRequestCaseLife, read: Readonly<Record<string, string | boolean>>, at = T0,
  over: Partial<Extract<AiAutomationCaseEvent, { kind: 'message' }>> = {},
) => stepTenantRequestCase(life, { kind: 'message', at, read, authenticated: true, ...over });

/** A tap reported, its place too: since when and when someone can get in still to ask. */
const halfReported = (): TenantRequestCaseLife =>
  say(opened(), { repair: 'the kitchen tap leaks', repair_where: 'the kitchen', repair_kind: 'plumbing' }).life;

/** The same repair, said in full an hour later: with the owner. */
const withOwner = (): TenantRequestCaseLife =>
  say(halfReported(), { repair_since: 'Monday', repair_access: 'weekdays after 5pm' }, T0 + 3_600_000).life;

describe('the playbook and what its pass reads', () => {
  it('is a playbook of its own before rent, reading the repair, its kind, the home\'s need and its end', () => {
    const tenant = AI_AUTOMATION_PLAYBOOKS.indexOf('tenant_request');
    expect(AI_AUTOMATION_PLAYBOOKS.slice(tenant, tenant + 2)).toEqual(['tenant_request', 'rent']);
    expect(AI_AUTOMATION_PLAYBOOK_VARIABLES.tenant_request).toBe(TENANT_REQUEST_VARIABLES);
    expect(TENANT_REQUEST_VARIABLES.map((variable) => [variable.name, variable.kind])).toEqual([
      ['repair', 'text'], ['repair_where', 'text'], ['repair_since', 'text'], ['repair_access', 'text'],
      ['repair_kind', 'text'], ['essential', 'yes_no'], ['repair_done', 'yes_no'],
      // Its seventh part — the tenant correcting what they said.
      ['repair_corrects', 'yes_no'],
    ]);
    // The case asks for the first four, in that order.
    expect(TENANT_REQUEST_VARIABLES.slice(0, 4).map((variable) => variable.name)).toEqual([...TENANT_REPAIR_DETAILS]);
    // Its kind is read as one of the kinds the owner names contractors for, each named to the pass.
    const kind = TENANT_REQUEST_VARIABLES.find((variable) => variable.name === 'repair_kind')!;
    for (const each of TENANT_REPAIR_KINDS) expect(kind.description).toContain(each);
    expect(TENANT_REQUEST_VARIABLES.find((variable) => variable.name === 'essential')!.description)
      .toBe('true if the home is left without water, gas, heating, power or a lock that works; false otherwise');
  });

  it('names its variables apart from every other playbook\'s, so the owner\'s words for each are its own', () => {
    const others = new Map(AI_AUTOMATION_PLAYBOOKS.filter((playbook) => playbook !== 'tenant_request')
      .flatMap((playbook) => AI_AUTOMATION_PLAYBOOK_VARIABLES[playbook].map((variable) => [variable.name, variable] as const)));
    // Its sixth part — but a rent case reads a repair as a tenant's request does (ruling 36): the very same variables, so
    // the same words, and no other.
    const shared = TENANT_REQUEST_VARIABLES.filter((variable) => others.has(variable.name));
    expect(shared.map((variable) => variable.name)).toEqual(['repair', 'essential']);
    for (const variable of shared) expect(others.get(variable.name), variable.name).toBe(variable);
    expect(AI_AUTOMATION_VARIABLE_WORDS.repair_access).toBe('when someone can get in');
    // A case's header shows what was read in the owner's words, a yes-or-no as Yes or No.
    expect(aiAutomationReadRows({ repair: 'the tap leaks', repair_where: 'kitchen', essential: true, repair_done: false }))
      .toEqual([
        { label: 'What is wrong', value: 'the tap leaks' }, { label: 'Where', value: 'kitchen' },
        { label: 'The home cannot go without it', value: 'Yes' }, { label: 'They say it is done', value: 'No' },
      ]);
  });

  it('has three states of its own, each in the owner\'s words (its third part\'s two: `d-410-slice-12e-contractor.test.ts`)', () => {
    expect(TENANT_REQUEST_STATES).toEqual(expect.arrayContaining(['reported', 'with_owner', 'done']));
    expect(TENANT_REQUEST_STATE_WORDS).toMatchObject({ reported: 'Reported', with_owner: 'With you', done: 'Done' });
  });
});

describe('taking the playbook (ruling 32\'s "Sender is a tenant")', () => {
  it('a case takes it on its sender\'s contract, reported, keeping what every case keeps', () => {
    expect(opened()).toEqual({
      playbook: 'tenant_request', state: 'reported', contract_id: CONTRACT, closed: false, handed_over: false, reopened: 0,
    });
    // Whatever it was placed as: a sales case, a booking case that keeps no booking, a closed case reopened before.
    const sales = { ...switchAiAutomationCasePlaybook(newSupportCaseLife(), 'sales', T0)!, closed: true, reopened: 1, corrections: 1 };
    expect(switchToTenantRequestCase(sales, CONTRACT)).toEqual({
      playbook: 'tenant_request', state: 'reported', contract_id: CONTRACT, closed: true, handed_over: false, reopened: 1,
      corrections: 1,
    });
    expect(switchToTenantRequestCase(switchAiAutomationCasePlaybook(newSupportCaseLife(), 'booking', T0)!, CONTRACT))
      .toMatchObject({ playbook: 'tenant_request', state: 'reported' });
    // An outreach case moves on its person's reply even while the owner holds it, and stays theirs.
    const held = stepAiAutomationCase(newOutreachCaseLife('watch-1', T0), { kind: 'take_over', at: T0 }).life;
    expect(switchToTenantRequestCase(held, CONTRACT)).toMatchObject({ handed_over: true, taken_over: true });
  });

  it('nothing moves when a playbook keeps the case, the owner holds it, or the id is no contract\'s', () => {
    const kept: AiAutomationCaseLife[] = [
      opened(),
      newOrderCaseLife('ord:off_1:sub_1'),
      newGettingPaidCaseLife('invoice-book:inv_1', '2027-02-01', T0)!,
      newErrandCaseLife('renewal', 'commitment:wen_1', '2027-02-01', T0)!,
      newStoreOrderCaseLife('shopify', { order_id: 'gid://shopify/Order/1', name: '#1001', paid: true, fulfilled: false,
        delivered: false, cancelled: false, refunded: false }, T0)!,
      { ...switchAiAutomationCasePlaybook(newSupportCaseLife(), 'booking', T0) as BookingCaseLife,
        booking: { app: 'calcom', id: 'b-1', start: T0 } },
      { ...newSupportCaseLife(), handed_over: true },
    ];
    for (const life of kept) expect(switchToTenantRequestCase(life, 'rc_other'), life.playbook).toBeNull();
    for (const id of ['', 'rc\u0000x', 'x'.repeat(257)]) expect(switchToTenantRequestCase(newSupportCaseLife(), id)).toBeNull();
  });

  it('a placement never moves a case into one or out of one: switching never lowers its rank, nor loses its contract', () => {
    expect(switchAiAutomationCasePlaybook(newSupportCaseLife(), 'tenant_request', T0)).toBeNull();
    for (const to of ['support', 'sales', 'booking'] as const) expect(switchAiAutomationCasePlaybook(opened(), to, T0)).toBeNull();
  });
});

describe('a repair, asked about and handed to the owner (ruling 32\'s "Tell the owner")', () => {
  it('asks for what is missing, counting each detail once, from when it was first reported', () => {
    const step = say(opened(), { repair: 'the kitchen tap leaks', repair_where: 'the kitchen', repair_kind: 'plumbing' });
    expect(step).toEqual({
      life: { ...opened(), details_read: ['repair', 'repair_where'], reported_at: T0 },
      effects: ['keep_going'], because: 'a repair reported; not said yet: since when, when someone can get in',
    });
    // An answer saying only since when: still asking, the report's time kept.
    const next = say(step.life, { repair_since: 'Monday', repair: '   ' }, T0 + 60_000);
    expect(next.life).toMatchObject({ state: 'reported', details_read: ['repair', 'repair_where', 'repair_since'], reported_at: T0 });
    expect(next.because).toBe('a repair reported; not said yet: when someone can get in');
    expect(tenantRepairMissing(next.life.details_read)).toEqual(['repair_access']);
    expect(tenantRepairMissing(undefined)).toEqual([...TENANT_REPAIR_DETAILS]);
  });

  it('D-410 slice 12e, its fifth part — a detail the request holds keeps its first reading; a later email fills only what '
    + 'is missing, and its other readings are the newest', () => {
    const held = { repair: 'tap will not turn off properly and drips', repair_where: 'bathroom', repair_kind: 'plumbing', essential: false };
    // Driven live: a follow-up saying since when and how to get in, read as the repair again in fewer words.
    expect(tenantRepairReadingsKept({
      repair: 'tap', repair_where: 'Bathroom', repair_since: 'about a week ago', repair_access: 'afternoons',
      repair_kind: 'appliances', essential: true, repair_done: false,
    }, held, true)).toEqual({
      repair_since: 'about a week ago', repair_access: 'afternoons', repair_kind: 'appliances', essential: true, repair_done: false,
    });
    // A detail held as nothing but spaces was never read: a later email's reading fills it.
    expect(tenantRepairReadingsKept({ repair: 'the boiler bangs' }, { repair: '   ' }, true)).toEqual({ repair: 'the boiler bangs' });
    // Nothing held, as on a request's first email: every reading is its own.
    expect(tenantRepairReadingsKept(held, {}, true)).toEqual(held);
  });

  it('once said in full, goes to the owner once, the case not handed over: the automation keeps answering', () => {
    const step = say(halfReported(), { repair_since: 'Monday', repair_access: 'weekdays after 5pm' }, T0 + 3_600_000);
    expect(step).toEqual({
      life: { ...halfReported(), state: 'with_owner', details_read: [...TENANT_REPAIR_DETAILS] },
      effects: ['surface', 'keep_going'], repair: true, because: 'the tenant said all of the repair',
    });
    // Later emails about it keep going, and are not told again; one saying the home is without what it cannot go
    // without still raises it.
    expect(say(withOwner(), { repair_access: 'any time' }, T0 + DAY))
      .toEqual({ life: withOwner(), effects: ['keep_going'], because: 'a new message about a repair you have' });
    expect(say(withOwner(), { essential: true }, T0 + DAY).effects).toEqual(['raise', 'keep_going']);
  });

  it('a home left without what it cannot go without goes to the owner at once, raised, whatever is missing', () => {
    const step = say(opened(), { repair: 'no heating at all', essential: true });
    expect(step).toEqual({
      life: { ...opened(), state: 'with_owner', details_read: ['repair'], reported_at: T0 },
      effects: ['raise', 'surface', 'keep_going'], repair: true, because: 'the home cannot go without it',
    });
  });

  it('a repair still reported goes to the owner 2 days after it was, with what is known', () => {
    const life = halfReported();
    expect(aiAutomationCaseNextTimerAt(life)).toBe(T0 + TENANT_REQUEST_TIMING.owner_after_ms);
    expect(TENANT_REQUEST_TIMING.owner_after_ms).toBe(2 * DAY);
    expect(stepAiAutomationCase(life, { kind: 'timer', at: T0 + 2 * DAY - 1 }))
      .toEqual({ life, effects: [], because: 'not yet due' });
    expect(stepAiAutomationCase(life, { kind: 'timer', at: T0 + 2 * DAY })).toEqual({
      life: { ...life, state: 'with_owner' }, effects: ['surface'], repair: true,
      because: 'the tenant has not said all of the repair in 2 days',
    });
    // No timer before a repair is reported, once it is with the owner, while the owner holds the case, or once done.
    expect(aiAutomationCaseNextTimerAt(opened())).toBeUndefined();
    expect(aiAutomationCaseNextTimerAt(withOwner())).toBeUndefined();
    expect(aiAutomationCaseNextTimerAt({ ...life, handed_over: true })).toBeUndefined();
    expect(aiAutomationCaseNextTimerAt({ ...life, state: 'done', closed: true })).toBeUndefined();
    expect(stepAiAutomationCase(withOwner(), { kind: 'timer', at: T0 + 9 * DAY }))
      .toEqual({ life: withOwner(), effects: [], because: 'nothing waits on a timer' });
  });

  it('only mail that passed its sender check counts toward the repair, or says it is done', () => {
    // An unchecked word adds no detail and ends nothing: the case keeps going on what was checked.
    const step = say(halfReported(), { repair_since: 'Monday', repair_access: 'any time', repair_done: true }, T0 + 60_000,
      { authenticated: false });
    expect(step).toMatchObject({ life: halfReported(), effects: ['keep_going'] });
    // In a case with no repair yet, it is the owner's to read.
    expect(say(opened(), { repair: 'the boiler is out' }, T0, { authenticated: false })).toEqual({
      life: { ...opened(), state: 'with_owner', handed_over: true }, effects: ['surface', 'hand_over'],
      because: 'an email that did not pass its sender check: yours to read',
    });
  });
});

describe('what else the tenant writes', () => {
  it('a request that is no repair is the owner\'s, handed over', () => {
    expect(say(opened(), { essential: false })).toEqual({
      life: { ...opened(), state: 'with_owner', handed_over: true }, effects: ['surface', 'hand_over'],
      because: 'the tenant asks for something that is no repair: yours to answer',
    });
  });

  it('an email its pass could not read is the owner\'s to read, whatever the case holds', () => {
    const unread = { unread: true } as const;
    expect(say(opened(), {}, T0, unread)).toEqual({
      life: { ...opened(), state: 'with_owner', handed_over: true }, effects: ['surface', 'hand_over'],
      because: 'the tenant wrote, and Recued could not read it: yours to read',
    });
    // A repair being asked about keeps its state: the owner holds it now.
    expect(say(halfReported(), {}, T0 + 60_000, unread).life).toEqual({ ...halfReported(), handed_over: true });
  });

  it('in a case the owner holds, the AI only drafts, and the rank may still rise', () => {
    const held = { ...halfReported(), handed_over: true };
    expect(say(held, { repair_access: 'any time' }, T0 + 60_000)).toMatchObject({
      life: { details_read: ['repair', 'repair_where', 'repair_access'] }, effects: ['keep_going'],
      because: 'a new message in a case you hold: the AI only drafts',
    });
    expect(say(held, { essential: true }, T0 + 60_000).effects).toEqual(['raise', 'keep_going']);
  });
});

describe('done, when the tenant or the owner says so', () => {
  it('the tenant saying so closes it, even in a case the owner holds', () => {
    expect(say(withOwner(), { repair_done: true }, T0 + 5 * DAY)).toEqual({
      life: { ...withOwner(), state: 'done', closed: true }, effects: ['close'], because: 'the tenant says the repair is done',
    });
    const held = stepAiAutomationCase(withOwner(), { kind: 'take_over', at: T0 + DAY }).life as TenantRequestCaseLife;
    expect(say(held, { repair_done: true }, T0 + 5 * DAY).life).toMatchObject({ state: 'done', closed: true, handed_over: true });
    // A request with no repair is not done on their word: the owner holds it.
    const noRepair = say(opened(), {}).life;
    expect(say(noRepair, { repair_done: true }, T0 + 60_000).life).toMatchObject({ state: 'with_owner', closed: false });
  });

  it('the owner saying so closes it; said again, or of a done one, nothing moves', () => {
    const done = stepAiAutomationCase(halfReported(), { kind: 'tenant_request_done', at: T0 + DAY });
    expect(done).toEqual({ life: { ...halfReported(), state: 'done', closed: true }, effects: ['close'], because: 'you said it is done' });
    expect(stepAiAutomationCase(done.life, { kind: 'tenant_request_done', at: T0 + 2 * DAY }))
      .toEqual({ life: done.life, effects: [], because: 'the request is done' });
  });

  it('after it is done, their thanks is no new report; any other email is one, read afresh', () => {
    const done = say(withOwner(), { repair_done: true }, T0 + 5 * DAY).life;
    expect(say(done, { repair_done: true }, T0 + 6 * DAY)).toEqual({ life: done, effects: [], because: 'the tenant says the repair is done' });
    const again = say(done, { repair: 'the tap leaks again' }, T0 + 9 * DAY);
    expect(again).toEqual({
      life: { ...withOwner(), state: 'reported', reopened: 1, details_read: ['repair'], reported_at: T0 + 9 * DAY },
      effects: ['keep_going'], because: 'a repair reported; not said yet: where, since when, when someone can get in',
    });
  });
});

describe('as every case: replies, a no, taking it over, handing it back', () => {
  it('the owner replying withdraws what waits; the automation\'s reply moves nothing; nor any reply once done', () => {
    expect(stepAiAutomationCase(halfReported(), { kind: 'reply_sent', at: T0, by: 'owner', offers_fix: false }))
      .toEqual({ life: halfReported(), effects: ['withdraw'], because: 'the owner replied in the thread' });
    expect(stepAiAutomationCase(halfReported(), { kind: 'reply_sent', at: T0, by: 'automation', offers_fix: false }))
      .toEqual({ life: halfReported(), effects: [], because: 'a reply went out' });
    const done = { ...halfReported(), state: 'done' as const, closed: true };
    expect(stepAiAutomationCase(done, { kind: 'reply_sent', at: T0, by: 'owner', offers_fix: false }).effects).toEqual([]);
  });

  it('a no hands it over and leaves its state; how much may be corrected once; a done one stays as it is', () => {
    const life = halfReported();
    expect(stepAiAutomationCase(life, { kind: 'no', at: T0, cause: 'denied' }))
      .toEqual({ life: { ...life, handed_over: true }, effects: ['hand_over'], because: 'you said no' });
    expect(stepAiAutomationCase(life, { kind: 'no', at: T0, cause: 'expired' }))
      .toEqual({ life: { ...life, handed_over: true }, effects: ['surface', 'hand_over'], because: 'nobody answered its ask' });
    const corrected = stepAiAutomationCase(life, { kind: 'no', at: T0, cause: 'refused_how_much' });
    expect(corrected).toEqual({ life: { ...life, corrections: 1 }, effects: ['raise', 'correct'],
      because: 'refused for how much: the turn may correct it once' });
    expect(stepAiAutomationCase(corrected.life, { kind: 'no', at: T0, cause: 'refused_how_much' })).toEqual({
      life: { ...life, corrections: 1, handed_over: true }, effects: ['surface', 'hand_over'],
      because: 'refused for how much a second time',
    });
    // One handed over already is surfaced, not handed over again.
    expect(stepAiAutomationCase({ ...life, handed_over: true }, { kind: 'no', at: T0, cause: 'vendor_error' }).effects)
      .toEqual(['surface']);
    const done = { ...life, state: 'done' as const, closed: true };
    expect(stepAiAutomationCase(done, { kind: 'no', at: T0, cause: 'expired' })).toEqual({ life: done, effects: [], because: 'the request is done' });
  });

  it('taken over, then handed back: a repair still being asked about starts its 2 days again', () => {
    const taken = stepAiAutomationCase(halfReported(), { kind: 'take_over', at: T0 + DAY });
    expect(taken).toEqual({ life: { ...halfReported(), handed_over: true, taken_over: true }, effects: ['withdraw'],
      because: 'you took the case over' });
    const back = stepAiAutomationCase(taken.life, { kind: 'hand_back', at: T0 + 3 * DAY });
    expect(back).toEqual({ life: { ...halfReported(), reported_at: T0 + 3 * DAY }, effects: ['work_newest'],
      because: 'you handed the case back' });
    expect(aiAutomationCaseNextTimerAt(back.life)).toBe(T0 + 5 * DAY);
    // One with the owner keeps when it was reported; a done one is handed back with nothing to work.
    const held = { ...withOwner(), handed_over: true };
    expect(stepAiAutomationCase(held, { kind: 'hand_back', at: T0 + 3 * DAY }).life).toEqual(withOwner());
    const doneHeld = { ...withOwner(), state: 'done' as const, closed: true, handed_over: true };
    expect(stepAiAutomationCase(doneHeld, { kind: 'hand_back', at: T0 + 3 * DAY }).effects).toEqual([]);
    expect(stepAiAutomationCase(halfReported(), { kind: 'hand_back', at: T0 }))
      .toEqual({ life: halfReported(), effects: [], because: 'the case is not handed over' });
  });

  it('leaves every other playbook\'s events be, and every other playbook leaves the owner\'s "done" be', () => {
    const others = [
      { kind: 'lead_answer', at: T0, answer: 'created' },
      { kind: 'lead_made', at: T0, run_id: 'run-1', id: 'deal-1' },
      { kind: 'booking_ended', at: T0, run_id: 'run-1' },
      { kind: 'order', at: T0, fact: 'delivered' },
      { kind: 'invoice', at: T0, fact: 'settled' },
      { kind: 'errand_answer', at: T0, answer: 'keep' },
      { kind: 'store_order', at: T0, read: { order_id: 'o-1', name: '#1', paid: true, fulfilled: false, delivered: false,
        cancelled: false, refunded: false }, late: false },
      { kind: 'rent', at: T0, fact: 'ended' },
    ] as AiAutomationCaseEvent[];
    for (const event of others) {
      expect(stepTenantRequestCase(halfReported(), event), event.kind).toMatchObject({ life: halfReported(), effects: [] });
    }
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
    expect(Object.keys(lives).length).toBe(AI_AUTOMATION_PLAYBOOKS.length - 1);
    for (const [playbook, life] of Object.entries(lives)) {
      expect(life.playbook).toBe(playbook);
      const step = stepAiAutomationCase(life, { kind: 'tenant_request_done', at: T0 });
      expect(step, playbook).toMatchObject({ life, effects: [] });
      expect(step.because, playbook).toMatch(/is no tenant's request$/u);
      expect(step, playbook).not.toHaveProperty('repair');
    }
  });

  it('a stored case reads back as written; a malformed one is a new support case\'s, as any', () => {
    for (const life of [opened(), halfReported(), withOwner(), say(withOwner(), { repair_done: true }, T0 + DAY).life,
      stepAiAutomationCase(halfReported(), { kind: 'take_over', at: T0 }).life]) {
      expect(parseAiAutomationCaseLife(JSON.parse(JSON.stringify(life)))).toEqual(life);
    }
    expect(parseAiAutomationCaseLife({ ...halfReported(), state: 'escalated' })).toEqual(newSupportCaseLife());
    expect(parseAiAutomationCaseLife({ ...halfReported(), contract_id: '' })).toEqual(newSupportCaseLife());
    // What it read is kept in the details' order, each once, and nothing else; a time that is not one is dropped.
    expect(parseAiAutomationCaseLife({ ...halfReported(), details_read: ['repair_access', 'bogus', 'repair', 'repair'],
      reported_at: 'yesterday' })).toEqual({ ...opened(), details_read: ['repair', 'repair_access'] });
  });
});

describe('the owner\'s contractors (ruling 32\'s "Automation settings")', () => {
  const base = { switched_over: true, grid: { preset: 'balanced' } };

  it('reads a contractor per kind, trimmed, in the kinds\' order; the setting alone, with none, takes requests', () => {
    const parsed = parseAiAutomationTenantRequestsSetting({ contractors: {
      locks: { name: ' Keys and Co ', phone: ' +44 20 7946 0000 ' },
      plumbing: { name: 'Joe\'s Plumbing', email: ' Joe@Example.com ' },
    } });
    expect(parsed).toEqual({ setting: { contractors: {
      plumbing: { name: 'Joe\'s Plumbing', email: 'joe@example.com' },
      locks: { name: 'Keys and Co', phone: '+44 20 7946 0000' },
    } } });
    expect(Object.keys((parsed as { setting: { contractors: object } }).setting.contractors)).toEqual(['plumbing', 'locks']);
    expect(parseAiAutomationTenantRequestsSetting({})).toEqual({ setting: {} });
    expect(parseAiAutomationTenantRequestsSetting({ contractors: {} })).toEqual({ setting: {} });
    expect(parseDishAiAutomation({ ...base, tenant_requests: {} })).toMatchObject({ ok: true, value: { tenant_requests: {} } });
    expect(parseDishAiAutomation({ ...base, tenant_requests: { contractors: { gas: { name: 'Gas Safe Sam' } } } }))
      .toMatchObject({ ok: true, value: { tenant_requests: { contractors: { gas: { name: 'Gas Safe Sam' } } } } });
    expect((parseDishAiAutomation(base) as { value: object }).value).not.toHaveProperty('tenant_requests');
  });

  it('refuses what it does not take, each refusal saying what it takes', () => {
    const refusals: Array<[unknown, string]> = [
      ['plumber', 'tenant_requests must be an object'],
      [{ notify: true }, 'tenant_requests does not take notify'],
      [{ contractors: [] }, 'tenant_requests.contractors must be an object: a contractor for each kind of repair'],
      [{ contractors: { roofing: { name: 'Roofs Ltd' } } },
        `tenant_requests.contractors takes a contractor for ${TENANT_REPAIR_KINDS.join(', ')}`],
      [{ contractors: { gas: 'Sam' } }, 'tenant_requests.contractors.gas must be an object'],
      [{ contractors: { gas: { name: 'Sam', fax: '1' } } }, 'tenant_requests.contractors.gas does not take fax'],
      [{ contractors: { gas: { name: '  ' } } }, 'tenant_requests.contractors.gas.name is the contractor\'s name, 1 to 80 characters'],
      [{ contractors: { gas: { name: 'S'.repeat(81) } } }, 'tenant_requests.contractors.gas.name is the contractor\'s name, 1 to 80 characters'],
      [{ contractors: { gas: { name: 'Sam\nSmith' } } }, 'tenant_requests.contractors.gas.name is the contractor\'s name, 1 to 80 characters'],
      [{ contractors: { gas: { name: 'Sam', phone: 'call me' } } },
        'tenant_requests.contractors.gas.phone is a phone number: digits, spaces and + ( ) - ., at most 40 characters'],
      [{ contractors: { gas: { name: 'Sam', phone: '12' } } },
        'tenant_requests.contractors.gas.phone is a phone number: digits, spaces and + ( ) - ., at most 40 characters'],
      [{ contractors: { gas: { name: 'Sam', email: 'sam' } } }, 'tenant_requests.contractors.gas.email is one email address'],
      [{ contractors: { gas: { name: 'Sam', email: 'sam@localhost' } } }, 'tenant_requests.contractors.gas.email is one email address'],
      [{ contractors: { gas: { name: 'Sam', email: 'a@b.com, c@d.com' } } }, 'tenant_requests.contractors.gas.email is one email address'],
    ];
    for (const [value, error] of refusals) {
      expect(parseAiAutomationTenantRequestsSetting(value), JSON.stringify(value)).toEqual({ error });
    }
    expect(parseDishAiAutomation({ ...base, tenant_requests: { notify: true } }))
      .toEqual({ ok: false, reason: 'ai_automation.tenant_requests does not take notify' });
  });

  it('names the contractor for the kind its pass read: one named otherwise is another repair\'s; none read, none', () => {
    const setting = { contractors: { plumbing: { name: 'Joe' }, other: { name: 'Handy Andy' } } };
    expect(tenantRepairKindOf(' Plumbing ')).toBe('plumbing');
    expect(tenantRepairKindOf('roof')).toBe('other');
    expect(tenantRepairKindOf('')).toBeUndefined();
    expect(tenantRepairKindOf(true)).toBeUndefined();
    expect(aiAutomationTenantContractorFor(setting, 'plumbing')).toEqual({ kind: 'plumbing', contractor: { name: 'Joe' } });
    expect(aiAutomationTenantContractorFor(setting, 'roof')).toEqual({ kind: 'other', contractor: { name: 'Handy Andy' } });
    expect(aiAutomationTenantContractorFor(setting, 'gas')).toBeUndefined();
    expect(aiAutomationTenantContractorFor(setting, undefined)).toBeUndefined();
    expect(aiAutomationTenantContractorFor(undefined, 'plumbing')).toBeUndefined();
  });
});

describe('the repair\'s notice', () => {
  const contractors = { contractors: {
    plumbing: { name: 'Joe\'s Plumbing', phone: '020 7946 0000', email: 'joe@example.com' },
  } };

  it('says what is wrong and for whom, each detail, and the contractor for its kind', () => {
    expect(aiAutomationTenantRepairNotice({
      title: 'Kitchen tap', setting: contractors, tenant: 'Sam Lee', unit: 'Flat 2',
      variables: { repair: 'the kitchen tap leaks.', repair_where: 'the kitchen', repair_since: 'Monday',
        repair_access: 'weekdays after 5pm', repair_kind: 'Plumbing', essential: false },
    })).toEqual({
      title: AI_AUTOMATION_TENANT_REPAIR_NOTICE_TITLE,
      text: [
        '“Kitchen tap” is a repair to arrange, for Sam Lee in Flat 2: the kitchen tap leaks.',
        'Where: the kitchen. Since when: Monday. When someone can get in: weekdays after 5pm.',
        'Your contractor for plumbing: Joe\'s Plumbing, 020 7946 0000, joe@example.com.',
        'The automation keeps answering the tenant from your notes; take the case over to answer it yourself.',
      ].join('\n'),
    });
    expect(AI_AUTOMATION_TENANT_REPAIR_NOTICE_TITLE).toBe('AI automation: a repair to arrange');
  });

  it('says what the tenant has not said yet, and a home that cannot go without it; names nobody it was not given', () => {
    expect(aiAutomationTenantRepairNotice({
      title: 'No heating', setting: contractors, unit: 'Flat 2',
      variables: { repair: 'no heating', repair_kind: 'heating', essential: true },
    }).text).toBe([
      '“No heating” is a repair to arrange, in Flat 2: no heating.',
      'Not said yet: where, since when and when someone can get in.',
      'The home cannot go without it.',
      'The automation keeps answering the tenant from your notes; take the case over to answer it yourself.',
    ].join('\n'));
    expect(aiAutomationTenantRepairNotice({
      title: 'Door', tenant: 'Sam Lee', setting: { contractors: { other: { name: 'Handy Andy' } } },
      variables: { repair: 'the door sticks', repair_where: 'front door', repair_since: 'today', repair_access: 'now',
        repair_kind: 'carpentry' },
    }).text.split('\n')).toEqual([
      '“Door” is a repair to arrange, for Sam Lee: the door sticks.',
      'Where: front door. Since when: today. When someone can get in: now.',
      'Your contractor for other repairs: Handy Andy.',
      'The automation keeps answering the tenant from your notes; take the case over to answer it yourself.',
    ]);
    // 2026-12-24 — the question about the contractor's email opens with the repair, so it is told once. The email under it
    // holds where, since when and when someone can get in; a phone is there for an owner who would rather call.
    const asked = { title: 'Kitchen tap', setting: contractors, tenant: 'Sam Lee', unit: 'Flat 2' };
    expect(aiAutomationTenantRepairAskLead({ ...asked,
      variables: { repair: 'the kitchen tap leaks.', repair_where: 'the kitchen', repair_kind: 'plumbing', essential: true } }).split('\n')).toEqual([
      '“Kitchen tap” is a repair to arrange, for Sam Lee in Flat 2: the kitchen tap leaks.',
      'Not said yet: since when and when someone can get in.', 'The home cannot go without it.',
      'Your contractor for plumbing: Joe\'s Plumbing, 020 7946 0000.', 'The automation keeps answering the tenant.',
    ]);
    expect(aiAutomationTenantRepairAskLead({ ...asked, setting: { contractors: { plumbing: { name: 'Joe', email: 'joe@example.com' } } },
      variables: { repair: 'a leak', repair_where: 'hall', repair_since: 'today', repair_access: 'now', repair_kind: 'plumbing' } })
      .split('\n')).toEqual(['“Kitchen tap” is a repair to arrange, for Sam Lee in Flat 2: a leak.', 'The automation keeps answering the tenant.']);
    expect(aiAutomationTenantRepairNotice({ title: 'Leak', variables: {} }).text.split('\n').slice(0, 2)).toEqual([
      '“Leak” is a repair to arrange.', 'Not said yet: what is wrong, where, since when and when someone can get in.',
    ]);
  });
});
