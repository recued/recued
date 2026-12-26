/** D-410 slice 1a — the one cell decision each gate makes inside an AI automation (`ai-automation-admission.ts`), the
 *  host-only source that says a run is inside one, and the stand-ins its ask keeps out. Every case that tightens is
 *  paired with one that must not, and every "inside" case with its "outside" twin, so nothing passes by asking for
 *  everything or by never being reached. */
import { describe, expect, it } from 'vitest';
import {
  aiAutomationOf, aiAutomationTurnSource, argumentReachOf, actionRankFor, chainMayStandIn, gridAdmission, isCheckpoint, isExecutionSource,
  reviewedEachTime, standingClosureAdmits, triggeredRunOf,
  type AdmissionDecision, type AiAutomationSourceContext, type ExecutionSource,
} from '../index.js';

// Auto on: these tests are about the cells. Slice 4a's rehearsal, where every action ranked 2 or more asks, is below.
const context = (over: Partial<AiAutomationSourceContext> = {}): AiAutomationSourceContext => ({
  automation_id: 'dsh_support', incident_rank: 'routine', grid: { preset: 'balanced' }, auto_on: true, ...over,
});
const reactive = { channel: 'reactive', actor: 'system', event_kind: 'mail.received', source_recipe: 'recued-core/desk' } as const;
const inside = (over: Partial<AiAutomationSourceContext> = {}): ExecutionSource => ({ ...reactive, ai_automation: context(over) });
const outside: ExecutionSource = { ...reactive };

const ADMIT: AdmissionDecision = { verdict: 'admit', authorization_provenance: { pre_lift_approval: 'never' } };
const CEILING_ASK: AdmissionDecision = {
  verdict: 'ask', risk_tier: 'write', detail: 'held by the ceiling', authorization_provenance: { pre_lift_approval: 'ask' },
};
const decide = (source: ExecutionSource | undefined, op: string, risk: 'read' | 'write' | 'admin' | 'destructive',
  base: AdmissionDecision,
  extra: { args?: Record<string, unknown>; paused?: string; held?: string; ownerAlwaysAsks?: string; autoOn?: boolean } = {}) =>
  gridAdmission({ source, op, risk, base, ...extra });

describe('the source that says a run is inside an AI automation', () => {
  it('a reactive system source carries it, and it is valid only whole', () => {
    expect(isExecutionSource(inside())).toBe(true);
    expect(aiAutomationOf(inside())).toEqual(context());
    expect(isExecutionSource({ ...reactive, ai_automation: { ...context(), incident_rank: 'urgent' } })).toBe(false);
    expect(isExecutionSource({ ...reactive, ai_automation: { ...context(), automation_id: '' } })).toBe(false);
    expect(isExecutionSource({ ...reactive, ai_automation: { ...context(), grid: { preset: 'balanced', cells: {} } } })).toBe(false);
    const shortRow = { routine: ['auto', 'auto'], normal: [], important: [], critical: [] };
    expect(isExecutionSource({ ...reactive, ai_automation: { ...context(), grid: { preset: 'custom', cells: shortRow } } })).toBe(false);
  });

  it('no other source is inside one, whatever it carries', () => {
    expect(aiAutomationOf(outside)).toBeUndefined();
    expect(aiAutomationOf(undefined)).toBeUndefined();
    const chat = { channel: 'chat', actor: 'user_self', chat_session_id: 's', user_id: 'u', ai_automation: context() };
    expect(aiAutomationOf(chat as unknown as ExecutionSource)).toBeUndefined();
    const human = { ...reactive, actor: 'user_self', ai_automation: context() };
    expect(aiAutomationOf(human as unknown as ExecutionSource)).toBeUndefined();
  });

  it('a run inside one is no trigger\'s to pre-approve; the same run outside is', () => {
    const withTrigger = { ...reactive, trigger_id: 'trg_1' } as const;
    // D-416 — with the event that started it.
    expect(triggeredRunOf(withTrigger)).toEqual({
      trigger: { kind: 'event_trigger', trigger_id: 'trg_1' }, event: withTrigger.event_kind,
    });
    expect(triggeredRunOf({ ...withTrigger, ai_automation: context() })).toBeUndefined();
  });
});

describe('2026-12-25 — a case whose sender only looks like someone the owner knows', () => {
  const lookalike = { sender: 'ana@paypa1.com', of: 'paypal.com' };
  it('each decision of its turn carries it, one that asks and one that runs, for the ask to say; the cell decides as before', () => {
    const plain = decide(inside(), 'core.mail.send', 'write', ADMIT);
    const said = decide(inside({ lookalike }), 'core.mail.send', 'write', ADMIT);
    expect(said?.grid?.lookalike).toEqual(lookalike);
    expect(plain?.grid).not.toHaveProperty('lookalike');
    expect({ ...said, grid: { ...said!.grid!, lookalike: undefined } }).toEqual({ ...plain, grid: { ...plain!.grid!, lookalike: undefined } });
    expect(decide(inside({ lookalike }), 'task-create', 'write', CEILING_ASK, { args: { title: 'Call back' } }))
      .toMatchObject({ verdict: 'admit', grid: { action: 'run', lookalike } });
  });

  it('one that is no pair of an address and a domain is as none', () => {
    for (const broken of [null, 'paypa1.com', {}, { sender: 'ana@paypa1.com' }, { sender: '', of: 'paypal.com' }, { sender: 'ana@paypa1.com', of: 7 }]) {
      const got = decide(inside({ lookalike: broken as never }), 'core.mail.send', 'write', ADMIT);
      expect(got?.grid).toBeDefined();
      expect({ broken, carried: 'lookalike' in got!.grid! }).toEqual({ broken, carried: false });
    }
  });

  it('a turn\'s source is made with it', () => {
    const settings = { switched_over: true, grid: { preset: 'balanced' }, new_sender_floor: false } as const;
    const made = (over: object) => aiAutomationTurnSource({ dish_id: 'dsh_1', recipe_id: 'desk', settings, case_id: 'c1', incident_rank: 'important', ...over });
    expect(made({ lookalike }).ai_automation.lookalike).toEqual(lookalike);
    expect(isExecutionSource(made({ lookalike }))).toBe(true);
    expect(made({}).ai_automation).not.toHaveProperty('lookalike');
  });
});

describe('the cell decides only inside an AI automation', () => {
  it('outside, every gate decision stands untouched', () => {
    expect(decide(outside, 'core.mail.send', 'write', ADMIT)).toBeUndefined();
    expect(decide(undefined, 'core.mail.send', 'write', CEILING_ASK)).toBeUndefined();
  });

  it('inside, a refusal or fence the gate found stands, whatever the cell', () => {
    const fenced: AdmissionDecision = { verdict: 'deny', code: 'server_paused', detail: 'paused' };
    expect(decide(inside(), 'core.data.mail.search', 'read', fenced)).toBe(fenced);
  });

  it('the cell replaces the ceiling both ways: a held create runs, an admitted send asks', () => {
    const create = decide(inside(), 'task-create', 'write', CEILING_ASK, { args: { title: 'Call back' } });
    expect(create).toMatchObject({ verdict: 'admit', grid: { action_rank: 2, cell: 'auto', action: 'run' } });
    const send = decide(inside(), 'core.mail.send', 'write', ADMIT);
    // Slice 1b: a send declares Send, which leaves out its purpose (only the call knows it), so it asks every time.
    expect(send).toMatchObject({
      verdict: 'ask', authorization_provenance: { lift_reason: 'ai_automation_cell' },
      grid: { action_rank: 4, term: 'send', cell: 'ask_every_time', action: 'ask' },
    });
    expect(send?.grid?.pieces).toContain('asks every time: Send leaves out purpose');
  });

  it('a Not allowed cell refuses, and a pause refuses as a pause', () => {
    expect(decide(inside({ incident_rank: 'critical' }), 'task-delete', 'destructive', ADMIT))
      .toMatchObject({ verdict: 'deny', code: 'ai_automation_not_allowed' });
    expect(decide(inside({ incident_rank: 'routine' }), 'task-delete', 'destructive', ADMIT))
      .toMatchObject({ verdict: 'ask' });
    expect(decide(inside(), 'core.data.mail.search', 'read', ADMIT, { paused: 'Pause AI is on' }))
      .toMatchObject({ verdict: 'deny', code: 'ai_automation_paused' });
  });

  it('a case the owner holds refuses anything above a look as held, not as a pause; a look or a draft still runs (ruling 15)', () => {
    const create = { args: { title: 'Call back' } };
    expect(decide(inside(), 'task-create', 'write', CEILING_ASK, create)).toMatchObject({ verdict: 'admit' });
    const held = decide(inside(), 'task-create', 'write', CEILING_ASK, { ...create, held: 'the owner holds this case until they hand it back' });
    expect(held).toMatchObject({ verdict: 'deny', code: 'ai_automation_case_held', grid: { action: 'refuse', held: true } });
    expect(held?.verdict === 'deny' ? held.detail : '').toContain('handed over: the owner holds this case until they hand it back');
    expect(decide(inside(), 'core.data.mail.search', 'read', ADMIT, { held: 'h' })).toMatchObject({ verdict: 'admit' });
    // A case's reply prepared as a draft is a look or a draft: it runs in a held case.
    expect(gridAdmission({ source: inside(), op: 'case.reply', risk: 'write', terms: [{ term: 'look_draft' }], base: CEILING_ASK, held: 'h' }))
      .toMatchObject({ verdict: 'admit', grid: { action_rank: 1 } });
    // A pause in a held case is the pause; outside every automation nothing is held.
    expect(decide(inside(), 'task-create', 'write', CEILING_ASK, { ...create, held: 'h', paused: 'Pause AI is on' }))
      .toMatchObject({ verdict: 'deny', code: 'ai_automation_paused' });
    expect(decide(outside, 'task-create', 'write', CEILING_ASK, { ...create, held: 'h' })).toBeUndefined();
  });

  it('a review the gate gives each time still asks, keeping its own lift reason', () => {
    const reviewed: AdmissionDecision = { ...CEILING_ASK, authorization_provenance: { pre_lift_approval: 'ask', lift_reason: 'review_customer_payment' } };
    const decision = decide(inside(), 'task-create', 'write', reviewed, { args: { title: 'Call back' } });
    expect(decision).toMatchObject({ verdict: 'ask', authorization_provenance: { lift_reason: 'review_customer_payment' } });
    expect(decision?.grid?.pieces).toContain('asks each time: a customer payment');
  });

  it('the owner\'s "Always ask" asks inside too, from the ruling or from the gate\'s own reading', () => {
    const ruled: AdmissionDecision = { ...CEILING_ASK, owner_override: { approval: 'always' } };
    const decision = decide(inside(), 'task-create', 'write', ruled, { args: { title: 'Call back' } });
    expect(decision).toMatchObject({ verdict: 'ask', owner_override: { approval: 'always' } });
    expect(decision?.grid?.pieces).toContain('your setting: Always ask, set for this op');
    expect(decide(inside(), 'core.data.mail.search', 'read', ADMIT, { ownerAlwaysAsks: 'Always ask, for You' }))
      .toMatchObject({ verdict: 'ask' });
    expect(decide(inside(), 'core.data.mail.search', 'read', ADMIT)).toMatchObject({ verdict: 'admit' });
  });

  it('a quality lift is not a review: the cell replaces it like the ceiling', () => {
    const quality: AdmissionDecision = { ...CEILING_ASK, authorization_provenance: { pre_lift_approval: 'ask', lift_reason: 'quality' } };
    expect(decide(inside(), 'task-create', 'write', quality, { args: { title: 'Call back' } })).toMatchObject({ verdict: 'admit' });
  });
});

describe('D-410 slice 10, part 4 — the gate reads Auto as it decides, from the automation\'s dish (§1.1)', () => {
  const create = { args: { title: 'Call back' } };
  const rehearsing: ExecutionSource = { ...reactive, ai_automation: { automation_id: 'dsh_support', incident_rank: 'routine',
    grid: { preset: 'balanced' } } };

  it('off now, a call of a turn that started with it on asks, as in rehearsal; on now, it runs on its cell', () => {
    expect(decide(inside(), 'task-create', 'write', CEILING_ASK, { ...create, autoOn: false })).toMatchObject({
      verdict: 'ask', authorization_provenance: { lift_reason: 'ai_automation_cell' },
      grid: { action_rank: 2, cell: 'auto', action: 'ask', rehearsal: true },
    });
    const on = decide(inside(), 'task-create', 'write', CEILING_ASK, { ...create, autoOn: true });
    expect(on).toMatchObject({ verdict: 'admit', grid: { action_rank: 2, cell: 'auto', action: 'run' } });
    expect(on?.grid).not.toHaveProperty('rehearsal');
    // Not read: as its turn's source says.
    expect(decide(inside(), 'task-create', 'write', CEILING_ASK, create)).toMatchObject({ verdict: 'admit' });
  });

  it('on now never opens a turn that started in rehearsal; a look runs either way, a pause still refuses, and outside '
    + 'every automation it is never read', () => {
    expect(decide(rehearsing, 'task-create', 'write', CEILING_ASK, { ...create, autoOn: true }))
      .toMatchObject({ verdict: 'ask', grid: { action: 'ask', rehearsal: true } });
    expect(decide(inside(), 'core.data.mail.search', 'read', ADMIT, { autoOn: false }))
      .toMatchObject({ verdict: 'admit', grid: { action_rank: 1, action: 'run', rehearsal: true } });
    expect(decide(inside(), 'core.data.mail.search', 'read', ADMIT, { autoOn: false, paused: 'Pause AI is on' }))
      .toMatchObject({ verdict: 'deny', code: 'ai_automation_paused' });
    expect(decide(outside, 'task-create', 'write', CEILING_ASK, { ...create, autoOn: false })).toBeUndefined();
  });
});

describe('D-410 slice 4a — until the owner switches Auto on, the gate rehearses (§1.1, §15.5)', () => {
  const rehearsing = (incident_rank: 'routine' | 'critical' = 'routine'): ExecutionSource =>
    ({ ...reactive, ai_automation: { automation_id: 'dsh_support', incident_rank, grid: { preset: 'balanced' } } });

  it('a cell that would run an action ranked 2 or more asks, and the decision keeps each preset\'s cell', () => {
    const create = decide(rehearsing(), 'task-create', 'write', CEILING_ASK, { args: { title: 'Call back' } });
    expect(create).toMatchObject({
      verdict: 'ask', authorization_provenance: { lift_reason: 'ai_automation_cell' },
      grid: { action_rank: 2, cell: 'auto', action: 'ask', rehearsal: true },
    });
    expect(create?.grid?.by_preset?.balanced).toBe('auto');
    expect(Object.keys(create?.grid?.by_preset ?? {}).sort()).toEqual(['balanced', 'cautious', 'hands_off']);
    // Switched on, the same call runs on the same cell.
    expect(decide(inside(), 'task-create', 'write', CEILING_ASK, { args: { title: 'Call back' } }))
      .toMatchObject({ verdict: 'admit', grid: { action_rank: 2, cell: 'auto', action: 'run' } });
  });

  it('a look still runs as its cell says, and a pause or Not allowed still refuses', () => {
    expect(decide(rehearsing(), 'core.data.mail.search', 'read', ADMIT))
      .toMatchObject({ verdict: 'admit', grid: { action_rank: 1, action: 'run', rehearsal: true } });
    const paused = decide(rehearsing(), 'core.data.mail.search', 'read', ADMIT, { paused: 'its own pause is on' });
    expect(paused).toMatchObject({ verdict: 'deny', code: 'ai_automation_paused' });
    expect(paused?.verdict === 'deny' ? paused.detail : '').toContain('its own pause is on');
    expect(decide(rehearsing('critical'), 'task-delete', 'destructive', ADMIT))
      .toMatchObject({ verdict: 'deny', code: 'ai_automation_not_allowed' });
  });
});

describe('nothing stands in for the cell\'s ask', () => {
  it('no session grant, door closure, chain rule or quality delegation takes it', () => {
    const ask = decide(inside(), 'core.mail.send', 'write', ADMIT);
    if (ask?.verdict !== 'ask') throw new Error('expected an ask');
    const provenance = ask.authorization_provenance;
    expect(reviewedEachTime(provenance.lift_reason)).toBe(true);
    expect(chainMayStandIn({ slug: 'core.mail.send', risk_tier: 'write', provenance, args: {} })).toBe(false);
    const snapshot = { contract_id: 'ctr_1', standing_closure_operation_ids: ['core.mail.send'] };
    const doorSource = { channel: 'webhook', actor: 'anonymous', vendor: 'x', webhook_secret_id: 'w', contract_id: 'ctr_1' } as const;
    expect(standingClosureAdmits(snapshot as never, doorSource, 'core.mail.send', 'write', undefined)).toBe(true);
    expect(standingClosureAdmits(snapshot as never, doorSource, 'core.mail.send', 'write', provenance.lift_reason)).toBe(false);
  });

  it('a stored hold keeps its provenance with the new lift reason; an unknown one is still refused', () => {
    const base = { checkpoint_id: 'c', run_id: 'r', recipe_id: 'p', gated_step_id: 's', step_state: {}, created_at: 1 };
    expect(isCheckpoint({ ...base, preflight_context: { authorization_provenance: { pre_lift_approval: 'ask', lift_reason: 'ai_automation_cell' } } })).toBe(true);
    expect(isCheckpoint({ ...base, preflight_context: { authorization_provenance: { pre_lift_approval: 'ask', lift_reason: 'made_up' } } })).toBe(false);
  });
});

describe('the action rank reads a create\'s arguments (§3.1)', () => {
  it('a task stays with the owner unless it has an assignee or another Source', () => {
    expect(actionRankFor('task-create', 'write', { title: 't' }).rank).toBe(2);
    expect(actionRankFor('core.work-entity.task.create', 'write', { assigned_contact_id: 'ct_1' }).rank).toBe(4);
    expect(actionRankFor('task-create', 'write', { source_id: 'src_todoist' }).rank).toBe(4);
  });

  it('a calendar event reaches others when a guest is not the owner', () => {
    const self = { email: 'me@example.com', response_status: 'accepted', is_self: true };
    const guest = { email: 'ana@example.com', response_status: 'needs_action' };
    expect(actionRankFor('calendar-create', 'write', { event: { attendees: [self] } }).rank).toBe(2);
    expect(actionRankFor('calendar-create', 'write', { event: { attendees: [self, guest] } }).rank).toBe(4);
    expect(actionRankFor('core.data.calendar.create', 'write', { event: {} }).rank).toBe(2);
  });

  it('an update, any other op, and a name that is a plain object\'s property all rank by risk alone', () => {
    expect(argumentReachOf('task-update', { title: 't' })).toBeUndefined();
    expect(argumentReachOf('toString', {})).toBeUndefined();
    expect(actionRankFor('toString', 'write', {}).rank).toBe(4);
    expect(actionRankFor('vendor-notes.mark', 'read').rank).toBe(1);
    expect(actionRankFor('settings-update', 'admin').rank).toBe(5);
    // Slice 1b: a kernel op is ranked by its derived terms, not by a risk handed in, which only the owner's own field
    // moves (§3.4, 9; §15.2).
    expect(actionRankFor('core.mail.send', 'read').rank).toBe(4);
  });
});

describe('a run predicted before it starts has no arguments yet', () => {
  it('a create ranks by its risk alone then, the side that asks; with arguments it reads them', () => {
    expect(argumentReachOf('task-create', undefined)).toBeUndefined();
    expect(actionRankFor('task-create', 'write').rank).toBe(4);
    expect(actionRankFor('task-create', 'write', {}).rank).toBe(2);
  });
});
