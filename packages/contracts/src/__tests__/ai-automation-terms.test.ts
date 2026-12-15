/** D-410 slice 1b — inside an AI automation, an action is ranked by its op's terms or the owner's own rank, and what
 *  asks every time keeps asking, whatever the cell gives (§3.4, rules 1, 4, 6 and 9; §3.6; §4). Each tightening is
 *  paired with the case it leaves open, so nothing passes by asking for everything. */
import { describe, expect, it } from 'vitest';
import {
  actionRankFor, authorAlwaysOf, gridAdmission, operationTermsOf, proposedRankForOperation, rankBelowProposalWords,
  type AdmissionDecision, type AiAutomationSourceContext, type ExecutionSource, type GridCells, type IngredientManifest,
  type OpTermDeclaration,
} from '../index.js';

const reactive = { channel: 'reactive', actor: 'system', event_kind: 'mail.received', source_recipe: 'recued-core/desk' } as const;
const inside = (over: Partial<AiAutomationSourceContext> = {}): ExecutionSource => ({
  // Auto on: these tests are about the cells (slice 4a's rehearsal asks for every action ranked 2 or more).
  ...reactive, ai_automation: { automation_id: 'dsh_support', incident_rank: 'routine', grid: { preset: 'balanced' }, auto_on: true, ...over },
});
const outside: ExecutionSource = { ...reactive };
const ADMIT: AdmissionDecision = { verdict: 'admit', authorization_provenance: { pre_lift_approval: 'never' } };
const AUTO = 'auto' as const;
/** Custom, with every cell Auto: whatever still asks, something other than the cell made it. */
const ALL_AUTO: GridCells = {
  routine: [AUTO, AUTO, AUTO, AUTO, AUTO], normal: [AUTO, AUTO, AUTO, AUTO, AUTO],
  important: [AUTO, AUTO, AUTO, AUTO, AUTO], critical: [AUTO, AUTO, AUTO, AUTO, AUTO],
};
const custom = inside({ grid: { preset: 'custom', cells: ALL_AUTO } });

const PAY_OUT: OpTermDeclaration = {
  term: 'pay_out',
  counterparty: { kind: 'account', from: [{ arg: 'destination' }] },
  measure: { kind: 'money_out', amount: { arg: 'amount' }, currency: { arg: 'currency' }, unit: 'minor' },
  settles: { record: 'bill', from: { arg: 'bill_id' } },
};
const CHANGE: OpTermDeclaration = { term: 'change_record', record: { from: [{ arg: 'id' }] } };
const DELETE: OpTermDeclaration = { term: 'delete', record: { from: [{ arg: 'id' }] } };

describe('the rank comes from the op\'s terms', () => {
  it('the strictest term decides, and a destructive rating keeps it at 5', () => {
    expect(actionRankFor('acme/crm.deal.update', 'write', {}, [CHANGE])).toMatchObject({ rank: 3, term: 'change_record' });
    expect(actionRankFor('acme/pay.transfer', 'write', {}, [CHANGE, PAY_OUT])).toMatchObject({ rank: 5, term: 'pay_out' });
    expect(actionRankFor('acme/crm.deal.purge', 'destructive', {}, [CHANGE]))
      .toMatchObject({ rank: 5, term: 'change_record', because: 'Change a record, rated destructive' });
  });

  it('an op given no terms falls to rule 6, never to a kernel op of the same name', () => {
    expect(actionRankFor('acme/crm.deal.update', 'write', {}, [])).toMatchObject({ rank: 4 });
    expect(actionRankFor('acme/crm.settings', 'admin', {}, []).rank).toBe(5);
    expect(actionRankFor('shared-write', 'write', {}, [])).toMatchObject({ rank: 4 });
    expect(actionRankFor('shared-write', 'write', {})).toMatchObject({ rank: 3, term: 'change_record' });
  });

  it('a complete term runs where its cell is Auto, and the decision names the term', () => {
    const decision = gridAdmission({ source: inside(), op: 'acme/crm.deal.update', risk: 'write', base: ADMIT, terms: [CHANGE] });
    expect(decision).toMatchObject({ verdict: 'admit', grid: { action_rank: 3, term: 'change_record', cell: 'auto', action: 'run' } });
  });
});

describe('what asks every time keeps asking, whatever the cell', () => {
  it('a term that asks every time, with its own lift reason, even in a cell the owner opened', () => {
    const decision = gridAdmission({ source: custom, op: 'acme/pay.transfer', risk: 'write', base: ADMIT, terms: [PAY_OUT] });
    expect(decision).toMatchObject({
      verdict: 'ask', authorization_provenance: { lift_reason: 'term_pay_out' },
      grid: { action_rank: 5, term: 'pay_out', cell: 'ask_every_time', action: 'ask' },
    });
    expect(decision?.grid?.pieces).toContain('asks every time: Pay out, until you lift it');
  });

  it('but a Not allowed cell still refuses it, and a pause still stops it', () => {
    expect(gridAdmission({ source: inside({ incident_rank: 'critical' }), op: 'acme/pay.transfer', risk: 'write', base: ADMIT, terms: [PAY_OUT] }))
      .toMatchObject({ verdict: 'deny', code: 'ai_automation_not_allowed' });
    expect(gridAdmission({ source: custom, op: 'acme/pay.transfer', risk: 'write', base: ADMIT, terms: [PAY_OUT], paused: 'Pause AI is on' }))
      .toMatchObject({ verdict: 'deny', code: 'ai_automation_paused' });
  });

  it('a term that leaves out a piece is never in pattern (§3.4, 1); declared whole, the same op runs', () => {
    const left = gridAdmission({ source: inside(), op: 'acme/crm.deal.update', risk: 'write', base: ADMIT, terms: [{ term: 'change_record' }] });
    expect(left).toMatchObject({ verdict: 'ask', authorization_provenance: { lift_reason: 'ai_automation_cell' }, grid: { cell: 'ask_every_time' } });
    expect(left?.grid?.pieces).toContain('asks every time: Change a record leaves out record');
    expect(gridAdmission({ source: inside(), op: 'acme/crm.deal.update', risk: 'write', base: ADMIT, terms: [CHANGE] }))
      .toMatchObject({ verdict: 'admit' });
  });

  it('the pack\'s own `always` above the floor; without it the same op runs', () => {
    const held = gridAdmission({ source: custom, op: 'acme/pay.confirm', risk: 'write', base: ADMIT, terms: [CHANGE], authorAlways: true });
    expect(held).toMatchObject({ verdict: 'ask', grid: { cell: 'ask_every_time' } });
    expect(held?.grid?.pieces).toContain('asks every time: its pack asks every time for this op');
    expect(gridAdmission({ source: custom, op: 'acme/pay.confirm', risk: 'write', base: ADMIT, terms: [CHANGE] }))
      .toMatchObject({ verdict: 'admit' });
  });

  it('outside every AI automation none of it is consulted', () => {
    expect(gridAdmission({ source: outside, op: 'acme/pay.transfer', risk: 'write', base: ADMIT, terms: [PAY_OUT] })).toBeUndefined();
  });
});

describe('the pack\'s own `always` is the author\'s only above the risk floor (§3.6; §15.2)', () => {
  it('a write held at always is the author\'s; a destructive op\'s always is its floor; the owner\'s approval replaces it', () => {
    expect(authorAlwaysOf({ approval: 'always' }, 'write', undefined)).toBe(true);
    expect(authorAlwaysOf({ approval: 'always' }, 'destructive', undefined)).toBe(false);
    expect(authorAlwaysOf({ approval: 'always' }, 'write', 'ask')).toBe(false);
    expect(authorAlwaysOf({ approval: 'ask' }, 'write', undefined)).toBe(false);
    expect(authorAlwaysOf(undefined, 'write', undefined)).toBe(false);
  });

  it('so a destructive delete the owner opened in Custom runs, and the same delete stays asked in a preset', () => {
    const del = { op: 'acme/crm.deal.delete', risk: 'destructive' as const, base: ADMIT, terms: [DELETE] };
    expect(gridAdmission({ source: custom, ...del, authorAlways: authorAlwaysOf({ approval: 'always' }, 'destructive', undefined) }))
      .toMatchObject({ verdict: 'admit', grid: { action_rank: 5, term: 'delete' } });
    expect(gridAdmission({ source: inside(), ...del })).toMatchObject({ verdict: 'ask', grid: { cell: 'ask_every_time' } });
  });
});

describe('the owner\'s own rank moves which cell decides, never what asks every time (§3.4, 9)', () => {
  it('lowered, a change the preset asks for runs; raised, a change it runs asks', () => {
    const update = { op: 'acme/crm.deal.update', risk: 'write' as const, base: ADMIT, terms: [CHANGE] };
    const normal = inside({ incident_rank: 'normal' });
    expect(gridAdmission({ source: normal, ...update })).toMatchObject({ verdict: 'ask', grid: { action_rank: 3, cell: 'ask_until_learned' } });
    const lowered = gridAdmission({ source: normal, ...update, ownerRank: 2 });
    expect(lowered).toMatchObject({ verdict: 'admit', grid: { action_rank: 2, cell: 'auto' } });
    expect(lowered?.grid?.pieces[1]).toBe(
      'action: 2, create inside Recued (your rank for this op; Recued proposed 3, change records: Change a record)',
    );
    expect(gridAdmission({ source: inside(), ...update, ownerRank: 5 }))
      .toMatchObject({ verdict: 'ask', grid: { action_rank: 5, cell: 'ask_every_time' } });
  });

  it('a payout moved to 3 still asks every time', () => {
    expect(gridAdmission({ source: inside(), op: 'acme/pay.transfer', risk: 'write', base: ADMIT, terms: [PAY_OUT], ownerRank: 3 }))
      .toMatchObject({ verdict: 'ask', authorization_provenance: { lift_reason: 'term_pay_out' }, grid: { action_rank: 3, cell: 'ask_every_time' } });
  });

  it('is read from the gate\'s own ruling when the caller passes none, and a malformed one is ignored', () => {
    const ruled: AdmissionDecision = {
      verdict: 'ask', risk_tier: 'write', detail: '', authorization_provenance: { pre_lift_approval: 'ask' }, owner_override: { rank: 2 },
    };
    expect(gridAdmission({ source: inside({ incident_rank: 'normal' }), op: 'acme/crm.deal.update', risk: 'write', base: ruled, terms: [CHANGE] }))
      .toMatchObject({ verdict: 'admit', grid: { action_rank: 2 } });
    const malformed = { ...ruled, owner_override: { rank: 9 } } as unknown as AdmissionDecision;
    expect(gridAdmission({ source: inside({ incident_rank: 'normal' }), op: 'acme/crm.deal.update', risk: 'write', base: malformed, terms: [CHANGE] }))
      .toMatchObject({ grid: { action_rank: 3 } });
  });
});

describe('a Reply is the one send column 4 may open, once reach is limited (§4 ⚠)', () => {
  const reply: OpTermDeclaration = {
    term: 'reply',
    counterparty: { kind: 'person', from: [{ arg: 'to' }] }, discloses: { from: [{ arg: 'body' }] }, measure: { kind: 'count' },
    promises: { from: [{ arg: 'body' }] }, purpose: { is: 'answer' }, settles: { record: 'message', from: { arg: 'in_reply_to' } },
  };
  it('a complete Reply in Hands-off\'s Auto cell is capped once the reach holds data, a Send for not being a Reply', () => {
    // D-410 slice 6 — data granted by name makes the reach more than limited (§6): the Reply is capped.
    const handsOff = inside({ grid: { preset: 'hands_off' }, reach: { data: ['acme/shop.order.list'] } });
    const replied = gridAdmission({ source: handsOff, op: 'acme/mail.reply', risk: 'write', base: ADMIT, terms: [reply] });
    expect(replied).toMatchObject({ verdict: 'ask', grid: { term: 'reply', cell: 'ask_until_learned' } });
    expect(replied?.grid?.pieces).toContain('Ask until learned instead: a Reply goes out on its own only while the automation reads no more than its reach');
    // With a limited reach (the case, its knowledge set and the sender's own records), the same Reply's cell decides.
    for (const limited of [inside({ grid: { preset: 'hands_off' } }),
      inside({ grid: { preset: 'hands_off' }, reach: { lookups: ['recued-core/shopify.order.search'] } })]) {
      expect(gridAdmission({ source: limited, op: 'acme/mail.reply', risk: 'write', base: ADMIT, terms: [reply] }))
        .toMatchObject({ verdict: 'admit', grid: { term: 'reply', cell: 'auto' } });
    }
    const sent = gridAdmission({ source: handsOff, op: 'acme/mail.send', risk: 'write', base: ADMIT, terms: [{ ...reply, term: 'send', settles: undefined }] });
    expect(sent?.grid?.pieces).toContain('Ask until learned instead: only a Reply in the case goes out on its own, and this is not one');
  });
});

describe('an installed op\'s terms, and Recued\'s proposal for it', () => {
  const manifest = {
    slug: 'acme-pay', name: 'Acme Pay', risk_tier: 'write', kind: 'connection',
    operations: {
      transfer: { operation_id: 'acme-pay.transfer', risk_tier: 'write', terms: [PAY_OUT] },
      note: { operation_id: 'acme-pay.note', risk_tier: 'write' },
      'invoice.update': { operation_id: 'acme-pay.invoice.update', risk_tier: 'write' },
      'invoice.delete': { operation_id: 'acme-pay.invoice.delete', risk_tier: 'destructive' },
    },
    surfaces: { records: { executes: { 'invoice.update': { kind: 'core.records', action: 'update', entity: 'invoice' } } } },
  } as unknown as IngredientManifest;

  it('declared terms win; a Records op\'s come from its binding; an op with neither has none', () => {
    expect(operationTermsOf(manifest, 'transfer')).toEqual([PAY_OUT]);
    expect(operationTermsOf(manifest, 'invoice.update')).toEqual([CHANGE]);
    expect(operationTermsOf(manifest, 'note')).toBeUndefined();
    expect(operationTermsOf(undefined, 'note')).toBeUndefined();
  });

  it('proposes from the declaration, by operation id, and a simple ingredient by its own name', () => {
    expect(proposedRankForOperation(manifest, 'acme-pay.transfer')).toMatchObject({ rank: 5, term: 'pay_out' });
    expect(proposedRankForOperation(manifest, 'acme-pay.invoice.update')).toMatchObject({ rank: 3, term: 'change_record' });
    expect(proposedRankForOperation(manifest, 'acme-pay.note')).toMatchObject({ rank: 4 });
    expect(proposedRankForOperation(manifest, 'acme-pay.invoice.delete')).toMatchObject({ rank: 5 });
    const simple = { slug: 'shared-write', name: 'Write', risk_tier: 'write', kind: 'storage' } as unknown as IngredientManifest;
    expect(proposedRankForOperation(simple, 'shared-write')).toMatchObject({ rank: 3, term: 'change_record' });
  });

  it('says what a lower rank unlocks, and what it does not', () => {
    const words = rankBelowProposalWords(proposedRankForOperation(manifest, 'acme-pay.transfer'), 3);
    expect(words).toContain('Recued ranks this op 5, pay or delete (Pay out). At 3, an AI automation decides it as it decides change records');
    expect(words).toContain('It still asks every time: Pay out asks until you lift it, whatever its rank.');
    expect(rankBelowProposalWords(proposedRankForOperation(manifest, 'acme-pay.invoice.update'), 2)).not.toContain('still asks');
  });
});
