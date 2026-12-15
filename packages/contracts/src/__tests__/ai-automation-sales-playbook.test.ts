/** D-410 part 5a — the sales playbook (`ai-automation-playbook.ts`, §7.3, §7.4), and a case's playbook switching. Each
 *  rule that moves a case is paired with a case where it must not, so none can pass by qualifying, escalating or
 *  closing everything. Part 5b — a case reaching its lead asks once, on the listed terms or off them, and the owner's
 *  answer is kept in the case. */
import { describe, expect, it } from 'vitest';
import {
  AI_AUTOMATION_LEAD_ANSWERS, AI_AUTOMATION_NO_CAUSES, AI_AUTOMATION_VARIABLE_WORDS, SALES_TIMING, SALES_VARIABLES,
  SUPPORT_DRAFT_VARIABLES, SUPPORT_VARIABLES, aiAutomationCaseNextTimerAt, aiAutomationReadRows, newSalesCaseLife,
  newSupportCaseLife, parseAiAutomationCaseLife, salesCaseNextTimerAt, stepAiAutomationCase, stepSalesCase,
  switchAiAutomationCasePlaybook, type AiAutomationCaseEvent, type SalesCaseLife,
} from '../ai-automation-playbook.js';
// The lead's variables live with the dish's settings, which name the owner's required ones.
import { SALES_REQUIRED_DEFAULT, type SalesLeadVariable } from '../ai-automation.js';

const DAY = 24 * 60 * 60_000;
const T0 = 1_800_000_000_000;
const REQUIRED: readonly SalesLeadVariable[] = SALES_REQUIRED_DEFAULT;
const mail = (read: Record<string, string | boolean>, at = T0, authenticated = true): AiAutomationCaseEvent =>
  ({ kind: 'message', at, read, authenticated });
const step = (life: SalesCaseLife, event: AiAutomationCaseEvent, required: readonly SalesLeadVariable[] = REQUIRED) =>
  stepSalesCase(life, event, { required });
const run = (life: SalesCaseLife, ...events: AiAutomationCaseEvent[]) =>
  events.reduce((at, event) => step(at.life, event), { life, effects: [] as readonly string[], because: '' });
const LEAD = { need: 'oak desks', scope: '20 units' };

describe('a lead (§7.3): every required reading, from mail that passed its sender check', () => {
  it('qualifies a case once the required readings are in, and surfaces it once', () => {
    const lead = step(newSalesCaseLife(), mail(LEAD));
    expect(lead).toMatchObject({
      life: { state: 'qualified', qualified_at: T0, read_checked: ['need', 'scope'], handed_over: false },
      effects: ['surface', 'keep_going'], lead: true,
    });
    // Already a lead: a later message keeps going, and surfaces nothing again.
    const later = step(lead.life, mail({ budget: 'about $5k' }, T0 + 1));
    expect(later).toMatchObject({
      life: { state: 'qualified', read_checked: ['need', 'scope', 'budget'] }, effects: ['keep_going'],
    });
    expect(later.lead).toBeUndefined();
  });

  it('counts nothing read from mail that did not pass its sender check', () => {
    const unchecked = step(newSalesCaseLife(), mail(LEAD, T0, false));
    expect(unchecked).toMatchObject({ life: { state: 'inquiring' }, effects: ['keep_going'] });
    expect(unchecked.life.read_checked).toBeUndefined();
    // The same readings, once from mail that passed, make the lead.
    expect(step(unchecked.life, mail(LEAD, T0 + 1))).toMatchObject({ life: { state: 'qualified' }, effects: ['surface', 'keep_going'] });
  });

  it('gathers the readings across messages, and an empty reading counts for nothing', () => {
    const first = run(newSalesCaseLife(), mail({ need: 'oak desks', scope: '  ' }));
    expect(first).toMatchObject({ life: { state: 'inquiring', read_checked: ['need'] }, effects: ['keep_going'] });
    expect(step(first.life, mail({ scope: '20 units' }, T0 + DAY))).toMatchObject({
      life: { state: 'qualified', qualified_at: T0 + DAY }, effects: ['surface', 'keep_going'],
    });
  });

  it('asks for what the owner requires, not more and not less', () => {
    // The budget and the timeframe alone are not the default's need and scope.
    expect(step(newSalesCaseLife(), mail({ budget: '$5k', timeframe: 'March' })).life.state).toBe('inquiring');
    // An owner who requires the timeframe: the need and the scope are not enough, the need and the timeframe are.
    const own: readonly SalesLeadVariable[] = ['need', 'timeframe'];
    expect(step(newSalesCaseLife(), mail(LEAD), own).life.state).toBe('inquiring');
    expect(step(newSalesCaseLife(), mail({ need: 'oak desks', timeframe: 'by March' }), own).life.state).toBe('qualified');
    // A list that names nothing qualifies nothing.
    expect(step(newSalesCaseLife(), mail({ ...LEAD, budget: '$5k', timeframe: 'March' }), []).life.state).toBe('inquiring');
  });
});

describe('terms the owner\'s notes do not offer (§7.3: control changes hands)', () => {
  it('raise, surface and hand over the case, so the AI only drafts from then on', () => {
    const off = step(newSalesCaseLife(), mail({ off_terms: true }));
    expect(off).toMatchObject({ life: { state: 'escalated', handed_over: true }, effects: ['raise', 'surface', 'hand_over'] });
    for (const read of [{ off_terms: false }, {}] as Array<Record<string, string | boolean>>) {
      expect(step(newSalesCaseLife(), mail(read))).toMatchObject({ life: { state: 'inquiring', handed_over: false }, effects: ['keep_going'] });
    }
  });

  it('part 5b: a message that completes the lead and asks off the terms is handed over, and is a lead that asks once', () => {
    const off = step(newSalesCaseLife(), mail({ ...LEAD, off_terms: true }));
    expect(off).toMatchObject({
      life: { state: 'escalated', handed_over: true, qualified_at: T0 }, effects: ['raise', 'surface', 'hand_over'], lead: true,
    });
    // Off the terms without the lead's readings: handed over, and no lead.
    const bare = step(newSalesCaseLife(), mail({ need: 'oak desks', off_terms: true }));
    expect(bare).toMatchObject({ life: { state: 'escalated', handed_over: true }, effects: ['raise', 'surface', 'hand_over'] });
    expect([bare.lead, bare.life.qualified_at]).toEqual([undefined, undefined]);
    // Its readings complete later, in the case it now holds: the lead asks then, beside the hand-over, and once.
    const later = step(bare.life, mail({ scope: '20 units' }, T0 + DAY));
    expect(later).toMatchObject({
      life: { state: 'escalated', handed_over: true, qualified_at: T0 + DAY }, effects: ['surface', 'keep_going'], lead: true,
    });
    const again = step(later.life, mail({ budget: 'about $5k', off_terms: true }, T0 + 2 * DAY));
    expect(again).toMatchObject({ effects: ['raise', 'keep_going'], life: { qualified_at: T0 + DAY } });
    expect(again.lead).toBeUndefined();
  });

  it('in a case the owner holds, only raise the rank; a lead reached in it still asks, once', () => {
    const held = run(newSalesCaseLife(), { kind: 'take_over', at: T0 }).life;
    expect(step(held, mail({ off_terms: true }))).toMatchObject({ life: { handed_over: true }, effects: ['raise', 'keep_going'] });
    const lead = step(held, mail(LEAD));
    expect(lead).toMatchObject({
      life: { handed_over: true, state: 'qualified', qualified_at: T0 }, effects: ['surface', 'keep_going'], lead: true,
    });
    // Mail that did not pass its sender check makes no lead there either.
    const unchecked = step(held, mail(LEAD, T0, false));
    expect(unchecked).toMatchObject({ life: { handed_over: true, state: 'inquiring' }, effects: ['keep_going'] });
    expect(unchecked.lead).toBeUndefined();
  });
});

describe('quiet, replies and closing (§7.3: quiet for 30 days, close)', () => {
  it('closes 30 days after either side last wrote, and not before', () => {
    const waiting = run(newSalesCaseLife(), mail({ need: 'oak desks' }), { kind: 'reply_sent', at: T0 + DAY, by: 'automation', offers_fix: false });
    expect(waiting.life.quiet_since).toBe(T0 + DAY);
    expect(salesCaseNextTimerAt(waiting.life)).toBe(T0 + DAY + SALES_TIMING.quiet_close_after_ms);
    expect(step(waiting.life, { kind: 'timer', at: T0 + 30 * DAY })).toMatchObject({ life: { closed: false }, effects: [] });
    const closed = step(waiting.life, { kind: 'timer', at: T0 + 31 * DAY });
    expect(closed).toMatchObject({ life: { closed: true }, effects: ['close'] });
    expect(salesCaseNextTimerAt(closed.life)).toBeUndefined();
  });

  it('a closed case reopens on the next message and keeps what it was: a lead stays a lead', () => {
    const closed = run(newSalesCaseLife(), mail(LEAD), { kind: 'timer', at: T0 + 31 * DAY }).life;
    expect(closed).toMatchObject({ closed: true, state: 'qualified' });
    expect(step(closed, mail({}, T0 + 40 * DAY))).toMatchObject({
      life: { closed: false, reopened: 1, state: 'qualified', quiet_since: T0 + 40 * DAY }, effects: ['keep_going'],
    });
  });

  it('the owner\'s own reply in the thread withdraws what waits; the automation\'s reply only restarts the quiet', () => {
    expect(step(newSalesCaseLife(), { kind: 'reply_sent', at: T0, by: 'owner', offers_fix: false }))
      .toMatchObject({ life: { handed_over: false, quiet_since: T0 }, effects: ['withdraw'] });
    expect(step(newSalesCaseLife(), { kind: 'reply_sent', at: T0, by: 'automation', offers_fix: false }))
      .toMatchObject({ life: { quiet_since: T0 }, effects: [] });
  });

  it('runs no timer while the case is handed over or closed, and none before anyone wrote', () => {
    const held = run(newSalesCaseLife(), mail({}), { kind: 'take_over', at: T0 + 1 }).life;
    expect(salesCaseNextTimerAt(held)).toBeUndefined();
    expect(step(held, { kind: 'timer', at: T0 + 60 * DAY })).toMatchObject({ life: { closed: false }, effects: [] });
    expect(salesCaseNextTimerAt(newSalesCaseLife())).toBeUndefined();
  });
});

describe('after a no, taking over and handing back (ruling 12, ruling 15): as in support', () => {
  it('handles every no as support does', () => {
    for (const cause of AI_AUTOMATION_NO_CAUSES) {
      const sales = step(newSalesCaseLife(), { kind: 'no', at: T0, cause });
      const support = stepAiAutomationCase(newSupportCaseLife(), { kind: 'no', at: T0, cause });
      expect({ cause, effects: sales.effects, because: sales.because, handed_over: sales.life.handed_over })
        .toEqual({ cause, effects: support.effects, because: support.because, handed_over: support.life.handed_over });
    }
  });

  it('handed back, a lead is a lead again; a case escalated before it was one is asking again', () => {
    const lead = run(newSalesCaseLife(), mail(LEAD), { kind: 'no', at: T0 + 1, cause: 'denied' });
    expect(lead.life).toMatchObject({ state: 'escalated', handed_over: true, qualified_at: T0 });
    expect(step(lead.life, { kind: 'hand_back', at: T0 + DAY })).toMatchObject({
      life: { state: 'qualified', handed_over: false, quiet_since: T0 + DAY }, effects: ['work_newest'],
    });
    const asking = run(newSalesCaseLife(), mail({ off_terms: true })).life;
    expect(step(asking, { kind: 'hand_back', at: T0 + DAY })).toMatchObject({ life: { state: 'inquiring', handed_over: false } });
  });

  it('part 5b: handed back, a case the owner said is not a lead is asking again, and one they made a lead is a lead', () => {
    const off = step(newSalesCaseLife(), mail({ ...LEAD, off_terms: true })).life;
    const notLead = step(off, { kind: 'lead_answer', at: T0 + 1, answer: 'not_a_lead' }).life;
    expect(step(notLead, { kind: 'hand_back', at: T0 + DAY }).life).toMatchObject({ state: 'inquiring', lead: 'not_a_lead' });
    const made = step(off, { kind: 'lead_answer', at: T0 + 1, answer: 'created', task_id: 'task-1' }).life;
    expect(step(made, { kind: 'hand_back', at: T0 + DAY }).life).toMatchObject({ state: 'qualified', lead: 'created' });
  });

  it('a closed case handed back waits for the next message; a case not handed over has nothing to hand back', () => {
    const closed = run(newSalesCaseLife(), mail({}), { kind: 'take_over', at: T0 + 1 }, { kind: 'timer', at: T0 + 2 }).life;
    const shut = { ...closed, closed: true };
    expect(step(shut, { kind: 'hand_back', at: T0 + 3 })).toMatchObject({ life: { handed_over: false }, effects: [] });
    expect(step(newSalesCaseLife(), { kind: 'hand_back', at: T0 })).toMatchObject({ life: newSalesCaseLife(), effects: [] });
  });

  it('D-410 slice 10 — a sales case taken over is marked so, where a no only hands it over; handed back, neither', () => {
    const taken = step(newSalesCaseLife(), { kind: 'take_over', at: T0 }).life;
    expect(taken).toMatchObject({ handed_over: true, taken_over: true });
    const escalated = step(newSalesCaseLife(), { kind: 'no', at: T0, cause: 'denied' }).life;
    expect(escalated).not.toHaveProperty('taken_over');
    const back = step(taken, { kind: 'hand_back', at: T0 + 1 }).life;
    expect(back).toMatchObject({ handed_over: false });
    expect(back).not.toHaveProperty('taken_over');
    expect(parseAiAutomationCaseLife(JSON.parse(JSON.stringify(taken)))).toEqual(taken);
    expect(parseAiAutomationCaseLife({ ...newSalesCaseLife(), taken_over: true })).not.toHaveProperty('taken_over');
  });
});

describe('part 5b: the owner\'s answer to the lead\'s ask (§7.3)', () => {
  it('has two answers; Take over sits beside them, and is not one', () => {
    expect(AI_AUTOMATION_LEAD_ANSWERS).toEqual(['created', 'not_a_lead']);
  });

  it('"Create the lead" keeps the task the lead is, and the case goes on as it was', () => {
    for (const life of [run(newSalesCaseLife(), mail(LEAD)).life, step(newSalesCaseLife(), mail({ ...LEAD, off_terms: true })).life]) {
      const made = step(life, { kind: 'lead_answer', at: T0 + 1, answer: 'created', task_id: 'task-idempotent-1' });
      expect(made).toEqual({
        life: { ...life, lead: 'created', lead_task_id: 'task-idempotent-1' }, effects: [], because: 'you made it a lead',
      });
    }
  });

  it('"Not a lead" takes a case qualified on the terms back to asking, and asks no more in it', () => {
    const lead = run(newSalesCaseLife(), mail(LEAD)).life;
    const not = step(lead, { kind: 'lead_answer', at: T0 + 1, answer: 'not_a_lead' });
    expect(not).toEqual({
      life: { ...lead, state: 'inquiring', lead: 'not_a_lead' }, effects: [], because: 'you said it is not a lead',
    });
    // Every reading is still in, and more come: the case is not asked about again.
    const later = step(not.life, mail({ budget: 'about $5k' }, T0 + DAY));
    expect(later).toMatchObject({ life: { state: 'inquiring', lead: 'not_a_lead' }, effects: ['keep_going'] });
    expect(later.lead).toBeUndefined();
    // One off the terms stays the owner's.
    const off = step(newSalesCaseLife(), mail({ ...LEAD, off_terms: true })).life;
    expect(step(off, { kind: 'lead_answer', at: T0 + 1, answer: 'not_a_lead' }).life)
      .toMatchObject({ state: 'escalated', handed_over: true, lead: 'not_a_lead' });
  });

  it('a case moved into support since its ask moves on no answer', () => {
    const support = newSupportCaseLife();
    for (const answer of AI_AUTOMATION_LEAD_ANSWERS) {
      expect(stepAiAutomationCase(support, { kind: 'lead_answer', at: T0, answer, task_id: 'task-1' }))
        .toEqual({ life: support, effects: [], because: 'a support case is no lead' });
    }
  });
});

describe('a case\'s playbook (§7.4)', () => {
  it('moves a support case into sales at sales\' first state, keeping what every case keeps, quiet from the move', () => {
    const support = { ...newSupportCaseLife(), state: 'needs_info' as const, reopened: 1, corrections: 1, closed: true, fix_sent: true, waiting_since: T0 };
    const sales = switchAiAutomationCasePlaybook(support, 'sales', T0 + DAY);
    expect(sales).toEqual({
      playbook: 'sales', state: 'inquiring', closed: true, handed_over: false, reopened: 1, corrections: 1, quiet_since: T0 + DAY,
    });
    // The support wait is left behind: the case closes 30 quiet days after the move, not on support's clock.
    const open = switchAiAutomationCasePlaybook({ ...support, closed: false }, 'sales', T0 + DAY)!;
    expect(aiAutomationCaseNextTimerAt(open)).toBe(T0 + DAY + SALES_TIMING.quiet_close_after_ms);
    expect(switchAiAutomationCasePlaybook(newSalesCaseLife(), 'support', T0)).toEqual(newSupportCaseLife());
  });

  it('moves nothing when the case is in that playbook already, or the owner holds it', () => {
    expect(switchAiAutomationCasePlaybook(newSupportCaseLife(), 'support', T0)).toBeNull();
    const held = stepAiAutomationCase(newSupportCaseLife(), { kind: 'take_over', at: T0 }).life;
    expect(switchAiAutomationCasePlaybook(held, 'sales', T0)).toBeNull();
  });

  it('steps each case by its own playbook, with the owner\'s required readings', () => {
    expect(stepAiAutomationCase(newSalesCaseLife(), mail({ need: 'desks', timeframe: 'March' }), { sales_required: ['need', 'timeframe'] }).life)
      .toMatchObject({ playbook: 'sales', state: 'qualified' });
    expect(stepAiAutomationCase(newSalesCaseLife(), mail({ need: 'desks', timeframe: 'March' })).life.state).toBe('inquiring');
    // A support case reads none of it: the same message keeps it open.
    expect(stepAiAutomationCase(newSupportCaseLife(), mail({ ...LEAD, off_terms: true })).life).toMatchObject({ playbook: 'support', state: 'open' });
    const waiting = run(newSalesCaseLife(), mail({})).life;
    expect(aiAutomationCaseNextTimerAt(waiting)).toBe(T0 + SALES_TIMING.quiet_close_after_ms);
  });
});

describe('what the host keeps, and what the owner reads', () => {
  it('a stored sales case reads back as it was; a malformed one reads as a new support case', () => {
    const life = run(newSalesCaseLife(), mail(LEAD), { kind: 'no', at: T0 + 1, cause: 'refused_how_much' }).life;
    expect(parseAiAutomationCaseLife(JSON.parse(JSON.stringify(life)))).toEqual(life);
    // What was read keeps the lead's order, and a name that is not one of the lead's is dropped.
    expect(parseAiAutomationCaseLife({ ...newSalesCaseLife(), read_checked: ['scope', 'shoe_size', 'need'] }))
      .toEqual({ ...newSalesCaseLife(), read_checked: ['need', 'scope'] });
    for (const bad of [{ ...newSalesCaseLife(), state: 'open' }, { ...newSalesCaseLife(), closed: 'no' }]) {
      expect(parseAiAutomationCaseLife(bad)).toEqual(newSupportCaseLife());
    }
    // Part 5b — the owner's answer and its task read back; an answer that is not one, or an empty task, is dropped.
    const made = { ...run(newSalesCaseLife(), mail(LEAD)).life, lead: 'created' as const, lead_task_id: 'task-idempotent-1' };
    expect(parseAiAutomationCaseLife(JSON.parse(JSON.stringify(made)))).toEqual(made);
    expect(parseAiAutomationCaseLife({ ...newSalesCaseLife(), lead: 'maybe', lead_task_id: '' })).toEqual(newSalesCaseLife());
  });

  it('every playbook\'s variable has the owner\'s words, and a case\'s header shows sales\' readings in them', () => {
    for (const variable of [...SUPPORT_VARIABLES, ...SUPPORT_DRAFT_VARIABLES, ...SALES_VARIABLES]) {
      expect(AI_AUTOMATION_VARIABLE_WORDS[variable.name], variable.name).toMatch(/\S/);
    }
    expect(aiAutomationReadRows({ need: 'oak desks', scope: '20 units', off_terms: false, problem: 'a late parcel' })).toEqual([
      { label: 'The problem', value: 'a late parcel' },
      { label: 'What they want', value: 'oak desks' },
      { label: 'How many or how much', value: '20 units' },
      { label: 'Asks for terms your notes do not offer', value: 'No' },
    ]);
  });
});
