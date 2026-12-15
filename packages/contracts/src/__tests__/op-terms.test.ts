/** D-410 slice 1b — the terms and their pieces (`op-terms.ts`): the table §3.3 gives, the lift reason each term that
 *  asks every time carries and every stand-in checks, what an op's terms say about a call, what a pack may declare,
 *  Recued's own Records ops, and the version a pack that declares terms names. Every case that refuses or tightens is
 *  paired with one that must not, so nothing passes by refusing everything. */
import { describe, expect, it } from 'vitest';
import {
  OP_PIECE_IDS, OP_TERM_IDS, OP_TERMS, TERM_LIFT_REASONS, chainMayStandIn, isCheckpoint, isTermLiftReason,
  minRecuedVersionReadsTerms, opTermDeclarationIssues, opTermsVerdict, recordsOpTerms, resolveCatalogOperationPolicy,
  resolveQualityGateDecision, reviewedEachTime, standingClosureAdmits, termLiftReason,
  type OpTermDeclaration, type OperationSpec, type RiskTier,
} from '../index.js';

const PAY_OUT: OpTermDeclaration = {
  term: 'pay_out',
  counterparty: { kind: 'account', from: [{ arg: 'destination' }] },
  measure: { kind: 'money_out', amount: { arg: 'amount' }, currency: { arg: 'currency' }, unit: 'minor' },
  settles: { record: 'bill', from: { arg: 'bill_id' } },
};

describe('the terms, as §3.3 tables them', () => {
  it('holds the seventeen terms at their ranks', () => {
    expect(OP_TERM_IDS).toHaveLength(17);
    expect(Object.fromEntries(OP_TERM_IDS.map((term) => [term, OP_TERMS[term].rank]))).toEqual({
      look_draft: 1, create_inside: 2, change_record: 3, record_payment: 3, send: 4, reply: 4, make_booking: 4,
      pay_out: 5, buy: 5, refund: 5, take_payment: 5, change_owed: 5, delete: 5, change_payment_settings: 5,
      accept_or_sign: 5, change_access: 5, decide_about_person: 5,
    });
  });

  it('asks every time for exactly the seven §3.1 names, and keeps one of them out of Auto for good', () => {
    expect(OP_TERM_IDS.filter((term) => OP_TERMS[term].asks_every_time)).toEqual([
      'pay_out', 'buy', 'refund', 'change_payment_settings', 'accept_or_sign', 'change_access', 'decide_about_person',
    ]);
    expect(OP_TERM_IDS.filter((term) => OP_TERMS[term].never_auto === true)).toEqual(['decide_about_person']);
  });

  it('needs the pieces §3.3 names for each term', () => {
    expect(Object.fromEntries(OP_TERM_IDS.map((term) => [term, OP_TERMS[term].pieces]))).toEqual({
      look_draft: [], create_inside: [], change_record: ['record'],
      record_payment: ['counterparty', 'record', 'measure', 'settles'],
      send: ['counterparty', 'discloses', 'measure', 'promises', 'purpose'],
      reply: ['counterparty', 'discloses', 'measure', 'promises', 'purpose', 'settles'],
      make_booking: ['counterparty', 'record', 'settles', 'undo'],
      pay_out: ['counterparty', 'measure', 'settles'], buy: ['counterparty', 'measure', 'settles'],
      refund: ['counterparty', 'measure', 'settles'], take_payment: ['counterparty', 'measure', 'settles'],
      change_owed: ['counterparty', 'record', 'measure'], delete: ['record'],
      change_payment_settings: ['counterparty', 'changes_later_actions'], accept_or_sign: ['counterparty', 'record'],
      change_access: ['counterparty', 'changes_later_actions'], decide_about_person: ['counterparty', 'record'],
    });
    for (const term of OP_TERM_IDS) {
      for (const piece of [...OP_TERMS[term].pieces, ...OP_TERMS[term].optional]) expect(OP_PIECE_IDS).toContain(piece);
    }
  });
});

describe('each term that asks every time is a reason the gate carries (§15.2)', () => {
  it('one lift reason per such term, and none for the rest', () => {
    expect(TERM_LIFT_REASONS).toEqual(
      OP_TERM_IDS.filter((term) => OP_TERMS[term].asks_every_time).map((term) => `term_${term}`),
    );
    for (const term of OP_TERM_IDS) {
      expect(termLiftReason(term) !== undefined).toBe(OP_TERMS[term].asks_every_time);
    }
    expect(isTermLiftReason('term_send')).toBe(false);
    expect(isTermLiftReason('ai_automation_cell')).toBe(false);
  });

  it('no stand-in takes it: not a session grant, a chain rule, a door closure or a quality delegation', () => {
    const OPEN = { all_paused: false, quality_paused: false };
    const snapshot = { contract_id: 'ctr_1', standing_closure_operation_ids: ['acme.pay'] };
    const door = { channel: 'webhook', actor: 'anonymous', vendor: 'x', webhook_secret_id: 'w', contract_id: 'ctr_1' } as const;
    for (const lift_reason of TERM_LIFT_REASONS) {
      expect(reviewedEachTime(lift_reason)).toBe(true);
      expect(chainMayStandIn({ slug: 'acme.pay', risk_tier: 'write', provenance: { pre_lift_approval: 'ask', lift_reason }, args: {} }))
        .toBe(false);
      expect(standingClosureAdmits(snapshot as never, door, 'acme.pay', 'write', lift_reason)).toBe(false);
      expect(resolveQualityGateDecision({
        authorization_provenance: { pre_lift_approval: 'never', lift_reason }, qualityDelegationMatches: true, switches: OPEN,
      })).toMatchObject({ verdict: 'review', reason: 'authorization_ask' });
    }
    // The pairs that must stay open: with no lift reason the same closure and quality delegation pass.
    expect(standingClosureAdmits(snapshot as never, door, 'acme.pay', 'write', undefined)).toBe(true);
    expect(resolveQualityGateDecision({
      authorization_provenance: { pre_lift_approval: 'never' }, qualityDelegationMatches: true, switches: OPEN,
    })).toMatchObject({ verdict: 'send' });
  });

  it('a stored hold keeps it; an unknown reason is still refused', () => {
    const base = { checkpoint_id: 'c', run_id: 'r', recipe_id: 'p', gated_step_id: 's', step_state: {}, created_at: 1 };
    const hold = (lift_reason: string) => ({ ...base, preflight_context: { authorization_provenance: { pre_lift_approval: 'ask', lift_reason } } });
    expect(isCheckpoint(hold('term_pay_out'))).toBe(true);
    expect(isCheckpoint(hold('term_send'))).toBe(false);
  });
});

describe('an op that declares a term that asks every time asks everywhere (§11 Q16)', () => {
  const resolve = (spec: Partial<OperationSpec>, extra: Record<string, unknown> = {}) => resolveCatalogOperationPolicy({
    operations: { pay: { operation_id: 'acme/pay.pay', risk_tier: 'write', approval: 'ask', ...spec } },
    operation_id: 'pay',
    profile: { catalog_slug: 'acme-pay', allowed_operations: ['pay'] },
    catalog_slug: 'acme-pay',
    ceiling: 'admin',
    ...extra,
  });

  it('at the owner\'s own ceiling, which admits the same op without the term', () => {
    expect(resolve({})).toMatchObject({ verdict: 'admit' });
    expect(resolve({ terms: [PAY_OUT] })).toMatchObject({
      verdict: 'ask', approval: 'ask', authorization_provenance: { lift_reason: 'term_pay_out' },
    });
  });

  it('in the owner\'s chat too, where an author\'s `never` otherwise runs as authored', () => {
    expect(resolve({ approval: 'never' }, { ceiling: 'read', honor_authored_never: true })).toMatchObject({ verdict: 'admit' });
    expect(resolve({ approval: 'never', terms: [PAY_OUT] }, { ceiling: 'read', honor_authored_never: true }))
      .toMatchObject({ verdict: 'ask', authorization_provenance: { lift_reason: 'term_pay_out' } });
  });

  it('keeps an `always`, leaves a refusal standing, and lifts nothing for a term that does not ask every time', () => {
    expect(resolve({ approval: 'always', terms: [PAY_OUT] })).toMatchObject({ verdict: 'ask', approval: 'always' });
    const refused = resolveCatalogOperationPolicy({
      operations: { pay: { operation_id: 'acme/pay.pay', risk_tier: 'write', terms: [PAY_OUT] } },
      operation_id: 'pay', profile: { catalog_slug: 'acme-pay', allowed_operations: [] }, catalog_slug: 'acme-pay', ceiling: 'admin',
    });
    expect(refused).toMatchObject({ verdict: 'deny', deny_reason: 'operation_not_granted' });
    expect(resolve({ terms: [{ term: 'change_record', record: { from: [{ arg: 'id' }] } }] })).toMatchObject({ verdict: 'admit' });
  });
});

describe('what an op\'s terms say about a call', () => {
  it('the strictest decides, one that asks every time first', () => {
    expect(opTermsVerdict(undefined)).toBeUndefined();
    expect(opTermsVerdict([])).toBeUndefined();
    // A transfer that also saves a new bank account (§3.4, 4): both rank 5 and ask every time, so the first declared
    // decides between equals.
    expect(opTermsVerdict([PAY_OUT, { term: 'change_payment_settings' }]))
      .toMatchObject({ term: 'pay_out', rank: 5, asksEveryTime: 'pay_out' });
    expect(opTermsVerdict([{ term: 'delete' }, PAY_OUT])).toMatchObject({ term: 'pay_out', asksEveryTime: 'pay_out' });
    expect(opTermsVerdict([{ term: 'change_record' }, { term: 'reply' }])).toMatchObject({ term: 'reply', rank: 4 });
    expect(opTermsVerdict([{ term: 'delete' }, { term: 'accept_or_sign' }])?.term).toBe('accept_or_sign');
  });

  it('names what each term leaves out, and whether it may ever be Auto', () => {
    expect(opTermsVerdict([PAY_OUT])?.incomplete).toEqual([]);
    expect(opTermsVerdict([{ term: 'pay_out', counterparty: PAY_OUT.counterparty }])?.incomplete)
      .toEqual([{ term: 'pay_out', missing: ['measure', 'settles'] }]);
    expect(opTermsVerdict([{ term: 'decide_about_person' }])?.neverAuto).toBe(true);
    expect(opTermsVerdict([PAY_OUT])?.neverAuto).toBe(false);
  });
});

describe('what a pack may declare', () => {
  const ARGS = new Set(['destination', 'amount', 'currency', 'bill_id', 'transfer_id', 'id']);
  const packOps = new Map<string, { risk: RiskTier; argKeys: ReadonlySet<string> }>([
    ['transfer.get', { risk: 'read', argKeys: new Set(['transfer']) }],
    ['transfer.cancel', { risk: 'write', argKeys: new Set(['transfer']) }],
  ]);
  const issues = (terms: unknown, risk: RiskTier = 'write') =>
    opTermDeclarationIssues(terms, { argKeys: ARGS, risk, packOps }).map((issue) => `${issue.severity} ${issue.code} ${issue.path}`);

  it('a complete declaration passes, and one left incomplete is only a warning', () => {
    expect(issues([PAY_OUT])).toEqual([]);
    expect(issues([{ term: 'pay_out', counterparty: PAY_OUT.counterparty }]))
      .toEqual(['warn terms_incomplete terms[0]']);
  });

  it('refuses what is not a declaration, a term Recued does not have, and the same term twice', () => {
    expect(issues([])).toEqual(['error terms_shape terms']);
    expect(issues({ term: 'pay_out' })).toEqual(['error terms_shape terms']);
    expect(issues(['pay_out'])).toEqual(['error terms_entry_shape terms[0]']);
    expect(issues([{ term: 'wire_money' }])).toEqual(['error terms_term_unknown terms[0].term']);
    expect(issues([PAY_OUT, PAY_OUT])).toEqual(['error terms_term_duplicate terms[1].term']);
  });

  it('refuses a piece Recued does not have, and one the term does not take', () => {
    expect(issues([{ ...PAY_OUT, approval: 'never' }])).toEqual(['error terms_key_unknown terms[0].approval']);
    expect(issues([{ term: 'delete', record: { from: [{ arg: 'id' }] }, purpose: { is: 'answer' } }]))
      .toEqual(['error terms_piece_not_in_term terms[0].purpose']);
  });

  it('refuses a role pointed at nothing: an argument the op lacks, a field with no read, a malformed source', () => {
    expect(issues([{ ...PAY_OUT, settles: { record: 'bill', from: { arg: 'invoice' } } }]))
      .toEqual(['error terms_arg_unknown terms[0].settles.from']);
    expect(issues([{ ...PAY_OUT, counterparty: { kind: 'account', from: [{ read: 'targetAccount' }] } }]))
      .toEqual(['error terms_read_without_prepared terms[0].counterparty.from[0]']);
    expect(issues([{ ...PAY_OUT, counterparty: { kind: 'account', from: [{ arg: 'destination', read: 'x' }] } }]))
      .toEqual(['error terms_source_shape terms[0].counterparty.from[0]']);
    expect(issues([{ ...PAY_OUT, counterparty: { kind: 'account', from: [] } }]))
      .toEqual(['error terms_source_shape terms[0].counterparty.from']);
  });

  it('reads the real roles through one of the pack\'s reads, with the call\'s own arguments', () => {
    const prepared = {
      term: 'pay_out',
      prepared_elsewhere: { op: 'transfer.get', args: { transfer: 'transfer_id' } },
      counterparty: { kind: 'account', from: [{ read: 'targetAccount' }] },
      measure: { kind: 'money_out', amount: { read: 'sourceValue' }, currency: { read: 'sourceCurrency' }, unit: 'major' },
      settles: { record: 'bill', from: { arg: 'bill_id' } },
    };
    expect(issues([prepared])).toEqual([]);
    expect(issues([{ ...prepared, prepared_elsewhere: { op: 'transfer.cancel', args: { transfer: 'transfer_id' } } }]))
      .toEqual(['error terms_prepared_op terms[0].prepared_elsewhere.op']);
    expect(issues([{ ...prepared, prepared_elsewhere: { op: 'transfer.get', args: { id: 'transfer_id' } } }]))
      .toEqual(['error terms_prepared_arg terms[0].prepared_elsewhere.args.id']);
    expect(issues([{ ...prepared, prepared_elsewhere: { op: 'transfer.get', args: { transfer: 'nope' } } }]))
      .toEqual(['error terms_arg_unknown terms[0].prepared_elsewhere.args.transfer']);
  });

  it('checks each piece\'s own shape', () => {
    expect(issues([{ ...PAY_OUT, measure: { kind: 'money_out', amount: { arg: 'amount' }, currency: { arg: 'currency' } } }]))
      .toEqual(['error terms_piece_shape terms[0].measure.unit']);
    expect(issues([{ ...PAY_OUT, measure: { kind: 'money_out', amount: { arg: 'amount' }, currency: { code: 'usd' }, unit: 'minor' } }]))
      .toEqual(['error terms_piece_shape terms[0].measure.currency']);
    expect(issues([{ ...PAY_OUT, measure: { kind: 'money_out', amount: { arg: 'amount' }, currency: { code: 'USD' }, unit: 'minor' } }]))
      .toEqual([]);
    expect(issues([{ ...PAY_OUT, settles: { record: 'vibe', from: { arg: 'bill_id' } } }]))
      .toEqual(['error terms_piece_shape terms[0].settles.record']);
    expect(issues([{ term: 'refund', counterparty: { kind: 'public', from: [{ arg: 'destination' }] } }]))
      .toContain('error terms_piece_shape terms[0].counterparty.from');
    expect(issues([{ term: 'change_access', counterparty: { kind: 'person', from: [{ arg: 'id' }] }, changes_later_actions: { changes: 'everything' } }]))
      .toEqual(['error terms_piece_shape terms[0].changes_later_actions.changes']);
    expect(issues([{ term: 'delete', record: { from: [{ arg: 'id' }] }, undo: { op: 'transfer.get' } }]))
      .toEqual(['error terms_undo_op terms[0].undo.op']);
    expect(issues([{ term: 'delete', record: { from: [{ arg: 'id' }] }, undo: { op: 'transfer.cancel', within_hours: 0 } }]))
      .toEqual(['error terms_piece_shape terms[0].undo.within_hours']);
  });

  it('keeps a read to Look, draft, and Look, draft to reads', () => {
    expect(issues([{ term: 'look_draft' }], 'read')).toEqual([]);
    expect(issues([PAY_OUT], 'read')).toEqual(['error terms_read_op_changes terms[0].term']);
    expect(issues([{ term: 'look_draft' }], 'write')).toEqual(['error terms_look_on_write terms[0].term']);
  });
});

describe('Recued\'s own Records ops take their terms from their binding', () => {
  it('a read looks, a create creates inside, an update changes and a delete deletes the row its `id` names', () => {
    for (const action of ['get', 'get_many', 'search', 'count', 'aggregate']) {
      expect(recordsOpTerms({ action })).toEqual([{ term: 'look_draft' }]);
    }
    expect(recordsOpTerms({ action: 'create' })).toEqual([{ term: 'create_inside' }]);
    expect(recordsOpTerms({ action: 'import' })).toEqual([{ term: 'create_inside' }]);
    expect(recordsOpTerms({ action: 'update' })).toEqual([{ term: 'change_record', record: { from: [{ arg: 'id' }] } }]);
    expect(recordsOpTerms({ action: 'upsert' })).toEqual([{ term: 'change_record', record: { from: [{ arg: 'id' }] } }]);
    expect(recordsOpTerms({ action: 'delete' })).toEqual([{ term: 'delete', record: { from: [{ arg: 'id' }] } }]);
  });

  it('a batch takes the strictest action it may contain, and one that says nothing is taken at its worst', () => {
    expect(recordsOpTerms({ action: 'batch', allow: [{ action: 'create' }] })).toEqual([{ term: 'create_inside' }]);
    expect(recordsOpTerms({ action: 'batch', allow: [{ action: 'create' }, { action: 'update' }] }))
      .toEqual([{ term: 'change_record' }]);
    expect(recordsOpTerms({ action: 'batch', allow: [{ action: 'update' }, { action: 'delete' }] })).toEqual([{ term: 'delete' }]);
    expect(recordsOpTerms({ action: 'batch' })).toEqual([{ term: 'delete' }]);
  });

  it('an action Recued does not know, or no binding, yields none', () => {
    expect(recordsOpTerms({ action: 'teleport' })).toBeUndefined();
    expect(recordsOpTerms(undefined)).toBeUndefined();
  });
});

describe('a pack that declares terms names a Recued that reads them (§15.7)', () => {
  it('only a release after the last one without terms', () => {
    expect(minRecuedVersionReadsTerms(undefined)).toBe(false);
    expect(minRecuedVersionReadsTerms('26.11.28')).toBe(false);
    expect(minRecuedVersionReadsTerms('26.11.29')).toBe(false);
    expect(minRecuedVersionReadsTerms('26.11.29.1')).toBe(false);
    expect(minRecuedVersionReadsTerms('26.11.30')).toBe(true);
    expect(minRecuedVersionReadsTerms('26.12.2')).toBe(true);
    expect(minRecuedVersionReadsTerms('27.1.1')).toBe(true);
    expect(minRecuedVersionReadsTerms('next')).toBe(false);
  });
});
