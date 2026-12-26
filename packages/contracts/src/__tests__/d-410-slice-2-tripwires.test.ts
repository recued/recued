/** D-410 slice 2 — the tripwires (§3.5; §3.4, 6; §11 Q11): Recued's only guess at an op that may move money, which
 *  only ever raises. A flagged op that declares no Measure asks every time in a run nobody watches, with no standing
 *  permission standing in, until its pack declares what it moves, a catalog review clears it, or the owner moves its
 *  rank; and ranks 5 inside an AI automation. Each tightening is paired with the case it leaves open. */
import { describe, expect, it } from 'vitest';
import {
  RECUED_RECORDS_OP_DECLARATIONS, TRIPWIRE_CLEARED, TRIPWIRE_LIFT_REASON,
  actionRankFor, amountBesideCurrency, CHANGED_VALUE_LIFT_REASON, MESSAGE_GAP_LIFT_REASON, chainMayStandIn, gridAdmission, isCheckpoint, isEveryTimeLiftReason,
  isTermLiftReason, moneyLikeName, operationTermsOf, operationTripwireOf, opTripwires, proposedRankForOperation,
  rankBelowProposalWords, recuedRecordsOpDeclaration, resolveCatalogOperationPolicy, resolveQualityGateDecision,
  reviewedEachTime, runNobodyWatches, standingClosureAdmits, tripwireStanding,
  type AdmissionDecision, type ExecutionSource, type IngredientManifest, type OpTermDeclaration, type OperationSpec,
} from '../index.js';

const AMOUNT_AND_CURRENCY = { type: 'object', properties: { amount: { type: 'integer' }, currency: { type: 'string' } } };
const RECORD_PAYMENT: OpTermDeclaration = {
  term: 'record_payment', counterparty: { kind: 'person' }, record: { from: [{ arg: 'invoice_id' }] },
  measure: { kind: 'money_in', amount: { arg: 'amount' }, currency: { arg: 'currency' }, unit: 'minor' },
  settles: { record: 'invoice', from: { arg: 'invoice_id' } },
};
const CHANGE: OpTermDeclaration = { term: 'change_record', record: { from: [{ arg: 'id' }] } };

const schedule: ExecutionSource = { channel: 'schedule', actor: 'system', cron: '0 9 * * *', source_recipe: 'recued-core/pay-bills' } as ExecutionSource;
const owner: ExecutionSource = { channel: 'user', actor: 'user_self', user_id: 'u1', client_token_id: 't1' };

describe('what the tripwires see (§3.5)', () => {
  it('a money-like name, as §3.5\'s examples have it, and not money without a money name', () => {
    for (const name of ['on_demand_payroll.submit_on_demand_payroll', 'transfer_fund', 'transfer_create', 'payment.create',
      'refund.create', 'charge.create', 'checkout.session.create', 'payouts.create', 'postPayouts', 'workflow.transfer']) {
      expect(moneyLikeName(name), name).toBe(true);
    }
    // §3.5's money without a money name, and a state rather than an action.
    for (const name of ['post_cashouts', 'post_donations', 'subscriptions.create', 'post_people_id_salaries',
      'paid_credit.create', 'payload.update', 'deal.update']) {
      expect(moneyLikeName(name), name).toBe(false);
    }
  });

  it('an amount beside a currency, at any depth, and not an amount and a currency apart', () => {
    expect(amountBesideCurrency(AMOUNT_AND_CURRENCY)).toBe(true);
    // Mollie's `amount: { value, currency }`, Wise's quote, and §3.5's false alarm: a custom field's `value` beside a currency.
    expect(amountBesideCurrency({ type: 'object', properties: { body: { type: 'object', properties: {
      amount: { type: 'object', properties: { value: { type: 'string' }, currency: { type: 'string' } } } } } } })).toBe(true);
    expect(amountBesideCurrency({ properties: { sourceAmount: {}, sourceCurrency: {} } })).toBe(true);
    expect(amountBesideCurrency({ properties: { field: { properties: { value: {}, currency: {} } } } })).toBe(true);
    // Apart: a line item's price, and the invoice's currency a level up.
    expect(amountBesideCurrency({ properties: { currency: {}, lines: { type: 'array', items: { properties: { price: {} } } } } }))
      .toBe(false);
    expect(amountBesideCurrency({ properties: { amount: {} } })).toBe(false);
    expect(amountBesideCurrency(undefined)).toBe(false);
    expect(opTripwires('payment.create', { request_schema: AMOUNT_AND_CURRENCY })).toEqual(['money_name', 'amount_with_currency']);
    expect(opTripwires('quote.quote_create', { request_schema: AMOUNT_AND_CURRENCY })).toEqual(['amount_with_currency']);
    expect(opTripwires('deal.update', {})).toEqual([]);
  });
});

describe('whether a flag stands', () => {
  it('stands until a Measure answers it, a catalog review clears it, or the owner ranks it below 5', () => {
    const op = { operation: 'payment.create', spec: { operation_id: 'acme/pay.payment.create' } };
    expect(tripwireStanding(op)).toEqual({ saw: ['money_name'], stands: true });
    // A term without a Measure does not cover what the tripwire saw.
    expect(tripwireStanding({ ...op, terms: [CHANGE] }).stands).toBe(true);
    expect(tripwireStanding({ ...op, terms: [RECORD_PAYMENT] })).toMatchObject({ stands: false, answeredBy: 'declaration' });
    expect(tripwireStanding({ ...op, ownerRank: 3 })).toMatchObject({ stands: false, answeredBy: 'owner_rank' });
    expect(tripwireStanding({ ...op, ownerRank: 5 }).stands).toBe(true);
    expect(tripwireStanding({ operation: 'workflow.transfer', spec: { operation_id: 'recued-core/n8n.workflow.transfer' } }))
      .toMatchObject({ stands: false, answeredBy: 'catalog_review' });
    expect(tripwireStanding({ operation: 'deal.update' })).toEqual({ saw: [], stands: false });
  });

  it('the review list names only ops whose description says they move no money', () => {
    expect(Object.keys(TRIPWIRE_CLEARED).sort()).toEqual(['recued-core/n8n.credential.transfer', 'recued-core/n8n.workflow.transfer']);
  });

  it('a run nobody watches: a schedule, a rule or an auto-run, a webhook\'s, a form\'s; never the owner\'s, a chat or an app', () => {
    expect(runNobodyWatches(schedule)).toBe(true);
    expect(runNobodyWatches({ channel: 'reactive', actor: 'system', event_kind: 'records.created', source_recipe: 'r' })).toBe(true);
    expect(runNobodyWatches({ channel: 'webhook', actor: 'anonymous', vendor: 'stripe', webhook_secret_id: 'w' })).toBe(true);
    expect(runNobodyWatches({ channel: 'reception', actor: 'anonymous', reception_id: 'form_1' })).toBe(true);
    expect(runNobodyWatches(owner)).toBe(false);
    expect(runNobodyWatches({ channel: 'chat', actor: 'user_self', chat_session_id: 's', user_id: 'u' })).toBe(false);
    expect(runNobodyWatches({ channel: 'mcp', actor: 'contracted_user', agent_id: 'a', tool_call_id: 't', mcp_token_id: 'm', contract_id: 'c' }))
      .toBe(false);
    expect(runNobodyWatches(undefined)).toBe(false);
  });
});

describe('at the gate (§3.4, 6): asks every time in a run nobody watches, with nothing standing in', () => {
  const resolve = (spec: Partial<OperationSpec>, extra: Record<string, unknown> = {}) => resolveCatalogOperationPolicy({
    operations: { 'payment.create': { operation_id: 'acme/pay.payment.create', risk_tier: 'write', approval: 'never', ...spec } },
    operation_id: 'payment.create',
    profile: { catalog_slug: 'acme-pay', allowed_operations: ['payment.create'] },
    catalog_slug: 'acme-pay', ceiling: 'admin',
    ...extra,
  });

  it('a flagged op asks in a run nobody watches, and is unchanged where someone watches', () => {
    expect(resolve({}, { unwatched: true })).toMatchObject({
      verdict: 'ask', authorization_provenance: { lift_reason: TRIPWIRE_LIFT_REASON },
    });
    expect(resolve({})).toMatchObject({ verdict: 'admit' });
    expect(resolve({}).authorization_provenance.lift_reason).toBeUndefined();
  });

  it('a Measure, the owner\'s rank below 5, or a declaration the gate reads answers it; an unflagged op never asks for it', () => {
    expect(resolve({ terms: [RECORD_PAYMENT] }, { unwatched: true })).toMatchObject({ verdict: 'admit' });
    expect(resolve({}, { unwatched: true, operation_terms: [RECORD_PAYMENT] })).toMatchObject({ verdict: 'admit' });
    expect(resolve({}, { unwatched: true, owner_override: { rank: 3 } })).toMatchObject({ verdict: 'admit' });
    expect(resolveCatalogOperationPolicy({
      operations: { 'deal.update': { operation_id: 'acme/crm.deal.update', risk_tier: 'write', approval: 'never' } },
      operation_id: 'deal.update', profile: { catalog_slug: 'acme-crm', allowed_operations: ['deal.update'] },
      catalog_slug: 'acme-crm', ceiling: 'admin', unwatched: true,
    })).toMatchObject({ verdict: 'admit' });
  });

  it('a read is never flagged, whatever its name and shape; the owner lowering a payment\'s risk does not clear its flag', () => {
    const listed = resolve({ risk_tier: 'read', request_schema: AMOUNT_AND_CURRENCY }, { unwatched: true });
    expect(listed).toMatchObject({ verdict: 'admit' });
    expect(listed.authorization_provenance.lift_reason).toBeUndefined();
    expect(tripwireStanding({ operation: 'transfer.list', spec: { risk_tier: 'read', request_schema: AMOUNT_AND_CURRENCY } }))
      .toEqual({ saw: [], stands: false });
    expect(actionRankFor('acme-pay.payment.list', 'read', undefined, [], { saw: ['money_name'], stands: true }).rank).toBe(1);
    // Only the owner's rank answers a flag: a write the owner re-rated as a read still asks where nobody watches.
    expect(resolve({}, { unwatched: true, owner_override: { risk: 'read' } }))
      .toMatchObject({ verdict: 'ask', authorization_provenance: { lift_reason: TRIPWIRE_LIFT_REASON } });
  });

  it('a term that asks every time keeps its own reason, and a refusal stands', () => {
    const payOut: OpTermDeclaration = { ...RECORD_PAYMENT, term: 'pay_out', measure: undefined } as unknown as OpTermDeclaration;
    expect(resolve({ terms: [payOut] }, { unwatched: true }).authorization_provenance.lift_reason).toBe('term_pay_out');
    expect(resolveCatalogOperationPolicy({
      operations: { 'payment.create': { operation_id: 'acme/pay.payment.create', risk_tier: 'write', approval: 'never' } },
      operation_id: 'payment.create', profile: { catalog_slug: 'acme-pay', allowed_operations: [] },
      catalog_slug: 'acme-pay', unwatched: true,
    })).toMatchObject({ verdict: 'deny' });
  });

  // 2026-12-25 — and a write over a value changed since its automation last wrote it, read off the record.
  it.each([TRIPWIRE_LIFT_REASON, CHANGED_VALUE_LIFT_REASON, MESSAGE_GAP_LIFT_REASON])('no stand-in takes the reason %s, and a stored hold keeps it', (lift_reason) => {
    expect(isEveryTimeLiftReason(lift_reason)).toBe(true);
    expect(isTermLiftReason(lift_reason)).toBe(false);
    expect(isEveryTimeLiftReason('ai_automation_cell')).toBe(false);
    expect(reviewedEachTime(lift_reason)).toBe(true);
    expect(chainMayStandIn({ slug: 'acme.pay', risk_tier: 'write', provenance: { pre_lift_approval: 'ask', lift_reason }, args: {} }))
      .toBe(false);
    const snapshot = { contract_id: 'ctr_1', standing_closure_operation_ids: ['acme.pay'] };
    const door = { channel: 'webhook', actor: 'anonymous', vendor: 'x', webhook_secret_id: 'w', contract_id: 'ctr_1' } as const;
    expect(standingClosureAdmits(snapshot as never, door, 'acme.pay', 'write', lift_reason)).toBe(false);
    expect(standingClosureAdmits(snapshot as never, door, 'acme.pay', 'write', undefined)).toBe(true);
    const OPEN = { all_paused: false, quality_paused: false };
    expect(resolveQualityGateDecision({ authorization_provenance: { pre_lift_approval: 'never', lift_reason },
      qualityDelegationMatches: true, switches: OPEN })).toMatchObject({ verdict: 'review' });
    const hold = { checkpoint_id: 'c', run_id: 'r', recipe_id: 'p', gated_step_id: 's', step_state: {}, created_at: 1,
      preflight_context: { authorization_provenance: { pre_lift_approval: 'ask', lift_reason } } };
    expect(isCheckpoint(hold)).toBe(true);
  });
});

describe('inside an AI automation, and the owner\'s rank', () => {
  const manifest = {
    slug: 'acme-pay', name: 'Acme pay', description: '', author: 'acme', kind: 'connection', category: 'action',
    risk_tier: 'write', input: {}, output: {},
    operations: {
      'payment.create': { operation_id: 'acme-pay.payment.create', risk_tier: 'write', request_schema: AMOUNT_AND_CURRENCY },
      'payment.record': { operation_id: 'acme-pay.payment.record', risk_tier: 'write', terms: [RECORD_PAYMENT] },
      'deal.update': { operation_id: 'acme-pay.deal.update', risk_tier: 'write' },
    },
  } as unknown as IngredientManifest;
  const inside: ExecutionSource = {
    channel: 'reactive', actor: 'system', event_kind: 'mail.received', source_recipe: 'recued-core/desk',
    ai_automation: { automation_id: 'dsh_1', incident_rank: 'routine', grid: { preset: 'balanced' } },
  } as ExecutionSource;
  const ADMIT: AdmissionDecision = { verdict: 'admit', authorization_provenance: { pre_lift_approval: 'never' } };

  it('a standing flag ranks 5, says why, and the cell asks each time with the flag\'s reason', () => {
    const tripwire = operationTripwireOf(manifest, 'payment.create');
    expect(actionRankFor('acme-pay.payment.create', 'write', {}, [], tripwire)).toMatchObject({ rank: 5, tripwire: true });
    const base: AdmissionDecision = { verdict: 'ask', risk_tier: 'write', detail: '',
      authorization_provenance: { pre_lift_approval: 'never', lift_reason: TRIPWIRE_LIFT_REASON } };
    const decision = gridAdmission({ source: inside, op: 'acme-pay.payment.create', risk: 'write', base, terms: [], tripwire });
    expect(decision).toMatchObject({ verdict: 'ask', authorization_provenance: { lift_reason: TRIPWIRE_LIFT_REASON },
      grid: { action_rank: 5, action: 'ask' } });
    expect((decision as { detail: string }).detail)
      .toContain('action: 5, pay or delete (Recued flagged it as an op that may move money: its name is about money');
    // In a cell the owner opened to Auto, the flag still asks each time, and says so.
    const AUTO = 'auto' as const;
    const allAuto = { ...inside, ai_automation: { ...(inside as { ai_automation: object }).ai_automation, grid: { preset: 'custom',
      cells: { routine: [AUTO, AUTO, AUTO, AUTO, AUTO], normal: [AUTO, AUTO, AUTO, AUTO, AUTO],
        important: [AUTO, AUTO, AUTO, AUTO, AUTO], critical: [AUTO, AUTO, AUTO, AUTO, AUTO] } } } } as unknown as ExecutionSource;
    const opened = gridAdmission({ source: allAuto, op: 'acme-pay.payment.create', risk: 'write', base, terms: [], tripwire });
    expect(opened).toMatchObject({ verdict: 'ask', authorization_provenance: { lift_reason: TRIPWIRE_LIFT_REASON } });
    expect((opened as { detail: string }).detail).toContain('asks each time: Recued flagged it as an op that may move money');
    // Answered by its declaration: ranked by its term, and the cell decides.
    expect(gridAdmission({ source: inside, op: 'acme-pay.payment.record', risk: 'write', base: ADMIT, terms: [RECORD_PAYMENT],
      tripwire: operationTripwireOf(manifest, 'payment.record') })).toMatchObject({ grid: { action_rank: 3, term: 'record_payment' } });
  });

  it('Recued proposes 5 for a standing flag, and the owner is told what a lower rank opens', () => {
    expect(proposedRankForOperation(manifest, 'acme-pay.payment.create')).toMatchObject({ rank: 5, tripwire: true });
    expect(proposedRankForOperation(manifest, 'acme-pay.deal.update')).toMatchObject({ rank: 4 });
    const words = rankBelowProposalWords(proposedRankForOperation(manifest, 'acme-pay.payment.create'), 3);
    expect(words).toContain('Recued flagged it as an op that may move money: its name is about money and it takes an amount with a currency');
    expect(words).toContain('Below 5 it stops asking every time in runs nobody watches');
    expect(rankBelowProposalWords(proposedRankForOperation(manifest, 'acme-pay.payment.create'), 5)).not.toContain('Below 5');
  });
});

describe('Recued\'s own Records ops, declared first so nothing changes for them (§11 Q11, Q13)', () => {
  const recordsManifest = (pack: string, op: string, action: string, entity: string) => ({
    slug: 'records-abc', operations: { [op]: { operation_id: `recued-core/${pack}.${op}`, risk_tier: 'write' } },
    surfaces: { records: { executes: { [op]: { kind: 'core.records', action, entity, owner: { publisher: 'recued-core', pack_slug: pack } } } } },
  }) as unknown as IngredientManifest;

  it('the gate reads Recued\'s declaration for its own op, which answers the flag; another pack\'s op of the same name stays flagged', () => {
    const own = recordsManifest('invoice-book', 'payment.create', 'create', 'payment');
    expect(operationTermsOf(own, 'payment.create')).toEqual(RECUED_RECORDS_OP_DECLARATIONS['recued-core/invoice-book:payment.create']);
    expect(operationTripwireOf(own, 'payment.create')).toMatchObject({ stands: false, answeredBy: 'declaration' });
    const other = recordsManifest('my-ledger', 'payment.create', 'create', 'payment');
    expect(operationTermsOf(other, 'payment.create')).toEqual([{ term: 'create_inside' }]);
    expect(operationTripwireOf(other, 'payment.create').stands).toBe(true);
  });

  it('each declaration declares a Measure, and none asks every time or settles against a read', () => {
    for (const [key, terms] of Object.entries(RECUED_RECORDS_OP_DECLARATIONS)) {
      expect(terms.some((term) => term.measure !== undefined), key).toBe(true);
      for (const term of terms) expect(term.settles?.read, key).toBeUndefined();
      expect(['pay_out', 'buy', 'refund'].some((asks) => terms.some((term) => term.term === asks)), key).toBe(false);
    }
    expect(recuedRecordsOpDeclaration({ publisher: 'recued-core', pack_slug: 'rental-book' }, 'charge.create')?.[0]?.term).toBe('change_owed');
    expect(recuedRecordsOpDeclaration(undefined, 'charge.create')).toBeUndefined();
  });
});
