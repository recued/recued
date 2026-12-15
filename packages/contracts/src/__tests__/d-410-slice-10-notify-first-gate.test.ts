/** D-410 slice 10, part 2 — the gate's Notify first (§4.1; ruling 9): each Notify first cell's timing, held by the grid
 *  with the short wait's length; with Auto on, a call its Notify first cell lets go asks so that it is held, and says it
 *  waits for its time; past a limit it waits for the owner as a run does, and a Notify first item still waiting is
 *  counted but told apart as not done. */
import { describe, expect, it } from 'vitest';
import {
  NOTIFY_FIRST_WAIT_MINUTES, NOTIFY_FIRST_WAIT_MINUTES_MAX, aiAutomationPastLimit, aiAutomationReplyTerms,
  decideInsideAiAutomation, gridAdmission, gridCellKey, isAiAutomationGrid, notifyFirstTimingFor, notifyFirstWaitMinutes,
  parseDishAiAutomation,
  type AdmissionDecision, type AiAutomationGrid, type AiAutomationLimitCounts, type AiAutomationSourceContext,
  type ExecutionSource, type GridDecisionInput,
} from '../index.js';

const N = 'notify_first';
const ROW = [N, N, N, N, N] as const;
/** Every cell Notify first. */
const NOTIFY: AiAutomationGrid = { preset: 'custom', cells: { routine: ROW, normal: ROW, important: ROW, critical: ROW } };

describe('a Notify first cell\'s timing, held by the grid (§1.2, §4.1)', () => {
  it('is Recued\'s unless the owner chose one: a send someone waits on after the short wait, anything else in "Your day"', () => {
    expect(notifyFirstTimingFor({ preset: 'hands_off' }, 'normal', 4)).toBe('short_wait');
    for (const action of [1, 2, 3, 5] as const) expect(notifyFirstTimingFor(NOTIFY, 'routine', action)).toBe('your_day');
    const chosen: AiAutomationGrid = { ...NOTIFY, notify_first: { timings: { 'routine.4': 'close_the_day', 'important.2': 'short_wait' } } };
    expect(notifyFirstTimingFor(chosen, 'routine', 4)).toBe('close_the_day');
    expect(notifyFirstTimingFor(chosen, 'important', 2)).toBe('short_wait');
    // Another cell keeps Recued's.
    expect(notifyFirstTimingFor(chosen, 'normal', 4)).toBe('short_wait');
    expect(gridCellKey('critical', 5)).toBe('critical.5');
  });

  it('the short wait is 10 minutes unless the owner set it', () => {
    expect(NOTIFY_FIRST_WAIT_MINUTES).toBe(10);
    expect(notifyFirstWaitMinutes({ preset: 'hands_off' })).toBe(10);
    expect(notifyFirstWaitMinutes({ preset: 'hands_off', notify_first: { wait_minutes: 25 } })).toBe(25);
  });

  it('a grid carries them, on a preset or Custom: whole minutes from 1 to a day, a known timing for each cell it names', () => {
    for (const grid of [
      { preset: 'hands_off', notify_first: {} },
      { preset: 'balanced', notify_first: { wait_minutes: 1 } },
      { preset: 'cautious', notify_first: { wait_minutes: NOTIFY_FIRST_WAIT_MINUTES_MAX } },
      { ...NOTIFY, notify_first: { wait_minutes: 30, timings: { 'normal.4': 'short_wait', 'critical.1': 'your_day' } } },
    ]) expect(isAiAutomationGrid(grid), JSON.stringify(grid)).toBe(true);
    for (const notify_first of [
      null, [], 'short_wait', { wait_minutes: 0 }, { wait_minutes: NOTIFY_FIRST_WAIT_MINUTES_MAX + 1 }, { wait_minutes: 2.5 },
      { wait_minutes: '10' }, { wait: 10 }, { timings: [] }, { timings: { 'normal.4': 'tomorrow' } },
      { timings: { 'normal.6': 'short_wait' } }, { timings: { 'urgent.2': 'short_wait' } }, { timings: { 'normal.04': 'short_wait' } },
      { timings: { normal: 'short_wait' } }, { timings: { 'normal.2.1': 'short_wait' } }, { timings: { 'normal.': 'short_wait' } },
    ]) expect(isAiAutomationGrid({ preset: 'hands_off', notify_first }), JSON.stringify(notify_first)).toBe(false);
  });

  it('the dish\'s settings keep them, and refuse a grid whose timings are not', () => {
    const grid = { preset: 'hands_off', notify_first: { wait_minutes: 5, timings: { 'normal.4': 'close_the_day' } } };
    expect(parseDishAiAutomation({ switched_over: true, grid })).toEqual({ ok: true, value: { switched_over: true, grid } });
    expect(parseDishAiAutomation({ switched_over: true, grid: { ...grid, notify_first: { wait_minutes: 0 } } }))
      .toMatchObject({ ok: false });
  });
});

// Hands-off: a Normal Reply in the case is Notify first in column 4, while the reach is limited (§4).
const context = (over: Partial<AiAutomationSourceContext> = {}): AiAutomationSourceContext => ({
  automation_id: 'dsh_desk', case_id: 'case_1', incident_rank: 'normal', grid: { preset: 'hands_off' }, auto_on: true, ...over,
});
const inside = (over: Partial<AiAutomationSourceContext> = {}): ExecutionSource =>
  ({ channel: 'reactive', actor: 'system', event_kind: 'mail.received', source_recipe: 'recued-core/customer-support-reply-desk',
    ai_automation: context(over) });
const BASE: AdmissionDecision = {
  verdict: 'ask', risk_tier: 'write', detail: '', authorization_provenance: { pre_lift_approval: 'ask' },
};
const WHY = 'it has acted on its own 10 times in the last hour, as many as its limit for an hour allows';
const reply = (extra: { pastLimit?: string; source?: ExecutionSource; paused?: string; ownerAlwaysAsks?: string } = {}) =>
  gridAdmission({
    source: extra.source ?? inside(), op: 'case.reply', risk: 'write', base: BASE, terms: aiAutomationReplyTerms('reply'),
    args: { body: 'We open 9 to 1.', to: 'ana@shop.example', answers: { slug: 'gmail', record_id: 'r1' } },
    ...(extra.pastLimit !== undefined ? { pastLimit: extra.pastLimit } : {}),
    ...(extra.paused !== undefined ? { paused: extra.paused } : {}),
    ...(extra.ownerAlwaysAsks !== undefined ? { ownerAlwaysAsks: extra.ownerAlwaysAsks } : {}),
  });
const decide = (over: Partial<GridDecisionInput> = {}) => decideInsideAiAutomation({
  automationId: 'dsh_desk', grid: NOTIFY, incident: 'routine', action: 2, actionBecause: 'a task only you see', ...over,
});

describe('the gate: with Auto on, a Notify first cell lets its call go at its time unless the owner stops it (§4.1)', () => {
  it('asks, so that the call is held, and says it waits for its time, which, and for how long', () => {
    const held = reply()!;
    expect(held).toMatchObject({
      verdict: 'ask', grid: { cell: 'notify_first', action: 'ask', notify_first: { timing: 'short_wait', wait_minutes: 10 } },
    });
    expect(held.grid!.past_limit).toBeUndefined();
    // The grid's own wait, and a cell's own timing.
    expect(reply({ source: inside({ grid: { preset: 'hands_off', notify_first: { wait_minutes: 3 } } }) })!.grid!.notify_first)
      .toEqual({ timing: 'short_wait', wait_minutes: 3 });
    expect(reply({ source: inside({ grid: { preset: 'hands_off', notify_first: { timings: { 'normal.4': 'close_the_day' } } } }) })!
      .grid!.notify_first).toEqual({ timing: 'close_the_day' });
    // A task only the owner sees, in "Your day" by Recued's timing.
    expect(decide()).toMatchObject({ cell: 'notify_first', action: 'ask', notify_first: { timing: 'your_day' } });
  });

  it('in rehearsal it asks as every action does, waiting for nothing', () => {
    const rehearsal = reply({ source: inside({ auto_on: false }) })!;
    expect(rehearsal).toMatchObject({ verdict: 'ask', grid: { cell: 'notify_first', action: 'ask', rehearsal: true } });
    expect(rehearsal.grid!.notify_first).toBeUndefined();
    expect(decide({ rehearsal: true }).notify_first).toBeUndefined();
  });

  it('whatever makes its cell ask, or refuse, leaves it nothing to wait for', () => {
    // The owner's "Always ask" makes it Ask every time.
    const always = reply({ ownerAlwaysAsks: 'Always ask, set for this op' })!;
    expect(always.grid).toMatchObject({ cell: 'ask_every_time', action: 'ask' });
    expect(always.grid!.notify_first).toBeUndefined();
    // Not a Reply: column 4's Notify first is capped to Ask until learned (§4's ⚠).
    const send = gridAdmission({
      source: inside(), op: 'case.reply', risk: 'write', base: BASE, terms: aiAutomationReplyTerms('send'),
      args: { body: 'Hi.', to: 'cy@mail.example' },
    })!;
    expect(send.grid).toMatchObject({ cell: 'ask_until_learned' });
    expect(send.grid!.notify_first).toBeUndefined();
    // A pause, and a case the owner holds, refuse.
    const paused = reply({ paused: 'Pause AI is on' })!;
    expect(paused).toMatchObject({ verdict: 'deny', grid: { action: 'refuse', paused: true } });
    expect(paused.grid!.notify_first).toBeUndefined();
    const held = decide({ tighten: { held: 'you took the case over' } });
    expect(held).toMatchObject({ action: 'refuse', held: true });
    expect(held.notify_first).toBeUndefined();
    // Auto runs, and Not allowed refuses: neither waits.
    expect(decide({ grid: { preset: 'hands_off' } }).notify_first).toBeUndefined();
  });

  it('past one of its limits it waits for the owner, as a run does: its cell still Notify first, and no time of its own', () => {
    const waits = reply({ pastLimit: WHY })!;
    expect(waits).toMatchObject({ verdict: 'ask', grid: { cell: 'notify_first', action: 'ask', past_limit: true } });
    expect(waits.grid!.notify_first).toBeUndefined();
    expect(waits.grid!.pieces.at(-1)).toBe(`waits: ${WHY}`);
    // A look or a draft never waits past a limit: one set to Notify first keeps its time.
    const look = decide({ action: 1, actionBecause: 'a draft', tighten: { pastLimit: WHY } });
    expect(look).toMatchObject({ cell: 'notify_first', notify_first: { timing: 'your_day' } });
    expect(look.past_limit).toBeUndefined();
  });
});

describe('why a call waits past its limits, with Notify first items still to go (§4, §4.1)', () => {
  const limits = { per_hour: 10, per_day: 50 };
  const counts = (over: Partial<AiAutomationLimitCounts> = {}): AiAutomationLimitCounts => ({
    hour: 0, day: 0, busiest_hour: 0, busiest_day: 0, person_hour: 0, ...over,
  });

  it('counts them, but never says they acted: what went, then what goes unless the owner stops it', () => {
    expect(aiAutomationPastLimit({ limits, counts: counts({ hour: 10, day: 10, waiting: { hour: 3, day: 3, person_hour: 0 } }), reply: false }))
      .toBe('it has acted on its own 7 times in the last hour, and 3 more go unless you stop them, '
        + 'as many as its limit for an hour allows');
    expect(aiAutomationPastLimit({ limits, counts: counts({ hour: 10, day: 10, waiting: { hour: 1, day: 1, person_hour: 0 } }), reply: false }))
      .toBe('it has acted on its own 9 times in the last hour, and 1 more goes unless you stop it, '
        + 'as many as its limit for an hour allows');
    // Nothing went yet.
    expect(aiAutomationPastLimit({ limits, counts: counts({ hour: 10, day: 10, waiting: { hour: 10, day: 10, person_hour: 0 } }), reply: false }))
      .toBe('10 of its actions from the last hour go unless you stop them, as many as its limit for an hour allows');
    expect(aiAutomationPastLimit({ limits: { per_hour: 1, per_day: 50 }, counts: counts({ hour: 1, day: 1, waiting: { hour: 1, day: 1, person_hour: 0 } }), reply: false }))
      .toBe('1 of its actions from the last hour goes unless you stop it, as many as its limit for an hour allows');
    // The day's, and a person's replies.
    expect(aiAutomationPastLimit({ limits, counts: counts({ hour: 2, day: 50, waiting: { hour: 0, day: 2, person_hour: 0 } }), reply: false }))
      .toBe('it has acted on its own 48 times in the last 24 hours, and 2 more go unless you stop them, '
        + 'as many as its limit for a day allows');
    expect(aiAutomationPastLimit({ limits, counts: counts({ hour: 3, day: 3, person_hour: 3, waiting: { hour: 2, day: 2, person_hour: 2 } }), reply: true }))
      .toBe('it has sent this person 1 reply in the last hour, and 2 more go unless you stop them, '
        + 'as many as one person gets in an hour');
    expect(aiAutomationPastLimit({ limits, counts: counts({ hour: 3, day: 3, person_hour: 3, waiting: { hour: 3, day: 3, person_hour: 3 } }), reply: true }))
      .toBe('3 of its replies to this person from the last hour go unless you stop them, as many as one person gets in an hour');
    // Nothing waiting: the words are as they were.
    expect(aiAutomationPastLimit({ limits, counts: counts({ hour: 10, day: 10 }), reply: false })).toBe(WHY);
  });
});
