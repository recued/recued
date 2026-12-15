/** D-410 slice 10, part 1, step 3 — the limits an automation's actions go on their own within (§4, §5; ruling 11): the
 *  owner's start, raised by its busiest hour and day; why a call waits past them; and the gate holding what its cell
 *  lets go, its cell kept and nothing taught, while an ask stays the same ask and a refusal a refusal. */
import { describe, expect, it } from 'vitest';
import {
  AI_AUTOMATION_PERSON_REPLIES_MAX, AI_AUTOMATION_START_LIMITS, aiAutomationAskRows, aiAutomationLimits,
  aiAutomationPastLimit, aiAutomationReplyTerms, decideInsideAiAutomation, gridAdmission, isAiAutomationLimits,
  parseDishAiAutomation,
  type AdmissionDecision, type AiAutomationLimitCounts, type AiAutomationSourceContext, type ExecutionSource,
  type GridLearning,
} from '../index.js';

const counts = (over: Partial<AiAutomationLimitCounts> = {}): AiAutomationLimitCounts => ({
  hour: 0, day: 0, busiest_hour: 0, busiest_day: 0, person_hour: 0, ...over,
});

describe('the limits it acts within (§4; ruling 11)', () => {
  it('are Recued\'s, or the owner\'s, while its history is quieter', () => {
    expect(aiAutomationLimits({}, counts())).toEqual(AI_AUTOMATION_START_LIMITS);
    expect(aiAutomationLimits({}, counts({ busiest_hour: 6, busiest_day: 33 }))).toEqual({ per_hour: 10, per_day: 50 });
    expect(aiAutomationLimits({ limits: { per_hour: 4, per_day: 20 } }, counts())).toEqual({ per_hour: 4, per_day: 20 });
  });

  it('rise to 1.5 times its busiest hour and day of the last 30, and no further', () => {
    expect(aiAutomationLimits({}, counts({ busiest_hour: 12, busiest_day: 80 }))).toEqual({ per_hour: 18, per_day: 120 });
    // 1.5 times 7 is 10.5: up to it, so 10.
    expect(aiAutomationLimits({ limits: { per_hour: 1, per_day: 1 } }, counts({ busiest_hour: 7, busiest_day: 7 })))
      .toEqual({ per_hour: 10, per_day: 10 });
  });
});

describe('why a call waits past them (§4, §5)', () => {
  const limits = { per_hour: 10, per_day: 50 };

  it('goes while under each', () => {
    expect(aiAutomationPastLimit({ limits, counts: counts({ hour: 9, day: 49, person_hour: 2 }), reply: true })).toBeUndefined();
  });

  it('waits at its limit for an hour, or for a day, saying which', () => {
    expect(aiAutomationPastLimit({ limits, counts: counts({ hour: 10, day: 10 }), reply: false }))
      .toBe('it has acted on its own 10 times in the last hour, as many as its limit for an hour allows');
    expect(aiAutomationPastLimit({ limits, counts: counts({ hour: 3, day: 50 }), reply: false }))
      .toBe('it has acted on its own 50 times in the last 24 hours, as many as its limit for a day allows');
    // A limit of one reads as a word.
    expect(aiAutomationPastLimit({ limits: { per_hour: 1, per_day: 1 }, counts: counts({ hour: 1, day: 1 }), reply: false }))
      .toBe('it has acted on its own once in the last hour, as many as its limit for an hour allows; '
        + 'it has acted on its own once in the last 24 hours, as many as its limit for a day allows');
  });

  it('a reply waits once its person has had three in the last hour, the email door\'s own number; nothing else counts them', () => {
    expect(AI_AUTOMATION_PERSON_REPLIES_MAX).toBe(3);
    expect(aiAutomationPastLimit({ limits, counts: counts({ hour: 3, day: 3, person_hour: 3 }), reply: true }))
      .toBe('it has sent this person 3 replies in the last hour, as many as one person gets in an hour');
    expect(aiAutomationPastLimit({ limits, counts: counts({ hour: 3, day: 3, person_hour: 3 }), reply: false })).toBeUndefined();
  });

  it('gives every reason that holds, in one line, each short enough for a row of an ask', () => {
    const all = aiAutomationPastLimit({ limits, counts: counts({ hour: 10, day: 50, person_hour: 3 }), reply: true })!;
    expect(all.split('; ')).toHaveLength(3);
    expect(`waits: ${all}`.length).toBeLessThan(400);
    for (const one of all.split('; ')) expect(`waits: ${one}`.length).toBeLessThan(200);
  });
});

describe('the owner\'s limits, as a setting', () => {
  it('are whole numbers from 1, the hour\'s no more than the day\'s', () => {
    expect(isAiAutomationLimits({ per_hour: 5, per_day: 40 })).toBe(true);
    expect(isAiAutomationLimits({ per_hour: 5, per_day: 5 })).toBe(true);
    for (const bad of [
      { per_hour: 0, per_day: 40 }, { per_hour: 1.5, per_day: 40 }, { per_hour: 50, per_day: 40 }, { per_hour: 5 },
      { per_hour: 5, per_day: 40, per_week: 100 }, { per_hour: 5, per_day: 100_001 }, { per_hour: '5', per_day: 40 },
      null, 'many',
    ]) expect(isAiAutomationLimits(bad), JSON.stringify(bad)).toBe(false);
  });

  it('are kept by the dish\'s settings, and refused when they are not limits', () => {
    const base = { switched_over: true, grid: { preset: 'hands_off' } };
    expect(parseDishAiAutomation({ ...base, limits: { per_hour: 5, per_day: 40 } }))
      .toEqual({ ok: true, value: { ...base, limits: { per_hour: 5, per_day: 40 } } });
    expect(parseDishAiAutomation({ ...base, limits: { per_hour: 50, per_day: 40 } })).toMatchObject({ ok: false });
  });
});

// Auto on, Hands-off: a Routine Reply in the case is Auto in column 4 (§4).
const context = (over: Partial<AiAutomationSourceContext> = {}): AiAutomationSourceContext => ({
  automation_id: 'dsh_desk', case_id: 'case_1', incident_rank: 'routine', grid: { preset: 'hands_off' }, auto_on: true, ...over,
});
const inside = (over: Partial<AiAutomationSourceContext> = {}): ExecutionSource =>
  ({ channel: 'reactive', actor: 'system', event_kind: 'mail.received', source_recipe: 'recued-core/customer-support-reply-desk',
    ai_automation: context(over) });
const BASE: AdmissionDecision = {
  verdict: 'ask', risk_tier: 'write', detail: '', authorization_provenance: { pre_lift_approval: 'ask' },
};
const WHY = 'it has acted on its own 10 times in the last hour, as many as its limit for an hour allows';
const reply = (extra: { pastLimit?: string; source?: ExecutionSource; learning?: () => GridLearning | undefined } = {}) =>
  gridAdmission({
    source: extra.source ?? inside(), op: 'case.reply', risk: 'write', base: BASE, terms: aiAutomationReplyTerms('reply'),
    args: { body: 'We open 9 to 1.', to: 'ana@shop.example', answers: { slug: 'gmail', record_id: 'r1' } },
    ...(extra.pastLimit !== undefined ? { pastLimit: extra.pastLimit } : {}),
    ...(extra.learning !== undefined ? { learning: extra.learning } : {}),
  });

describe('the gate: past a limit, what its cell lets go waits for the owner', () => {
  it('an Auto Reply asks instead, its cell still Auto, its ask saying why; the same Reply within its limits goes', () => {
    expect(reply()).toMatchObject({ verdict: 'admit', grid: { cell: 'auto', action: 'run' } });
    const held = reply({ pastLimit: WHY });
    expect(held).toMatchObject({ verdict: 'ask', grid: { cell: 'auto', action: 'ask', past_limit: true } });
    expect(held!.grid!.pieces.at(-1)).toBe(`waits: ${WHY}`);
    expect(aiAutomationAskRows(held!.grid!, { inCase: true })).toContainEqual({ label: 'Waits', value: WHY });
  });

  it('a Reply a learned rule lets go waits too, and the owner\'s yes to it teaches nothing', () => {
    const learned: GridLearning = { keys: ['k1'], per: 'address', learned: true, approvals: 3 };
    const balanced = inside({ grid: { preset: 'balanced' } });
    expect(reply({ source: balanced, learning: () => learned })).toMatchObject({
      verdict: 'admit', grid: { cell: 'ask_until_learned', action: 'run', learning: { teaches: true, learned: true } },
    });
    const held = reply({ source: balanced, learning: () => learned, pastLimit: WHY });
    expect(held).toMatchObject({ verdict: 'ask', grid: { cell: 'ask_until_learned', action: 'ask', past_limit: true } });
    expect(held!.grid!.learning).toEqual({ keys: ['k1'] });
  });

  it('an ask stays the same ask, teaching as it did, and a refusal a refusal', () => {
    const learning: GridLearning = { keys: ['k1'], per: 'address', learned: false, approvals: 1 };
    const balanced = inside({ grid: { preset: 'balanced' } });
    expect(reply({ source: balanced, learning: () => learning, pastLimit: WHY }))
      .toEqual(reply({ source: balanced, learning: () => learning }));
    const noReplies = { preset: 'custom', cells: {
      routine: ['auto', 'auto', 'auto', 'not_allowed', 'not_allowed'], normal: ['auto', 'auto', 'auto', 'not_allowed', 'not_allowed'],
      important: ['auto', 'auto', 'auto', 'not_allowed', 'not_allowed'], critical: ['auto', 'auto', 'auto', 'not_allowed', 'not_allowed'],
    } } as const;
    expect(reply({ source: inside({ grid: noReplies }), pastLimit: WHY }))
      .toMatchObject({ verdict: 'deny', code: 'ai_automation_not_allowed' });
  });

  it('a look or a draft never waits, and in rehearsal nothing goes on its own that could', () => {
    const draft = decideInsideAiAutomation({
      automationId: 'dsh_desk', grid: { preset: 'hands_off' }, incident: 'routine', action: 1, actionBecause: 'a draft',
      tighten: { pastLimit: WHY },
    });
    expect(draft).toMatchObject({ cell: 'auto', action: 'run' });
    expect(draft.past_limit).toBeUndefined();
    const rehearsal = reply({ source: inside({ auto_on: false }), pastLimit: WHY })!;
    expect(rehearsal).toMatchObject({ verdict: 'ask', grid: { cell: 'auto', action: 'ask', rehearsal: true } });
    expect(rehearsal.grid!.past_limit).toBeUndefined();
    expect(rehearsal.grid!.pieces.at(-1)).toBe('in rehearsal: every action asks until you switch Auto on');
  });
});
