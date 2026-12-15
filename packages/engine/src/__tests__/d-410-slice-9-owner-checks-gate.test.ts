/** D-410 ruling 16 — the owner's own checks, at the catalog gate (§3.8; §3.4, 9 to 12).
 *
 *  A check of the owner's own reads its evidence itself, fresh, through the gate on its source's own pack and
 *  connection, and refuses a call it does not vouch for before anything asks. Each piece of evidence vouches once:
 *  refused before asking when another action used it, and bound to an action only just before it runs, so a call held
 *  for the owner's yes has used nothing. Recued's checks the owner turned off are passed over, and the call runs on the
 *  owner's word, so a lift on evidence does not hold for it; a pack update brings them back. A row that cannot be read
 *  refuses; evidence a run nobody watched made vouches for nothing; with no ledger, a check that vouches once refuses. */
import { describe, expect, it, vi } from 'vitest';
import {
  OWNER_CHECK_SCOPE, opLiftTermsHash,
  type ExecutionSource, type GatewayCallAudit, type IngredientManifest, type LedgerRecordRef, type OpTermDeclaration,
  type OwnerCheckEvidenceHooks, type OwnerCheckInput, type OwnerCheckPiece, type OwnerCheckSourceReader, type PayoutLedgerHooks,
  type PayoutLiftFacts,
} from '@recued/contracts';
import { runCatalogOperation } from '../catalog-gateway.js';
import type { ExecutionContext, IngredientExecutor } from '../types.js';

const SLUG = 'acme/payouts';
const OP_ID = `${SLUG}.pay`;
const ERP = 'acme/erp';
const PAY_OUT: OpTermDeclaration = {
  term: 'pay_out',
  counterparty: { kind: 'account', from: [{ arg: 'payee' }] },
  measure: { kind: 'money_out', amount: { arg: 'amount' }, currency: { code: 'USD' }, unit: 'minor' },
  settles: {
    record: 'bill', from: { arg: 'bill_id' },
    read: { op: 'bill.get', args: { id: 'bill_id' }, fields: { counterparty: 'payee', due: 'due', state: 'status' },
      due_unit: 'minor', currency_code: 'USD', done: ['paid'] },
  },
};
const payouts = (terms: readonly OpTermDeclaration[] = [PAY_OUT]) => ({
  slug: SLUG, name: 'Payouts', description: '', author: 'acme', kind: 'connection', category: 'action', risk_tier: 'read', input: {}, output: {},
  operations: {
    pay: { operation_id: OP_ID, risk_tier: 'write', approval: 'ask', groups: ['pay'], terms },
    'bill.get': { operation_id: `${SLUG}.bill.get`, risk_tier: 'read', approval: 'never', groups: ['bills'] },
  },
  surfaces: { api: { transport: 'rest', default_base_url: 'https://api.example.test', auth: { kind: 'none' }, executes: {
    pay: { kind: 'rest', method: 'POST', path_template: '/payouts' },
    'bill.get': { kind: 'rest', method: 'GET', path_template: '/bills/{{id}}' },
  } } },
} as unknown as IngredientManifest);
/** The company's own system, where Finance approves payouts. */
const erp = {
  slug: ERP, name: 'ERP', description: '', author: 'acme', kind: 'connection', category: 'action', risk_tier: 'read', input: {}, output: {},
  operations: {
    'approval.get': { operation_id: `${ERP}.approval.get`, risk_tier: 'read', approval: 'never', groups: ['approvals'] },
  },
  surfaces: { api: { transport: 'rest', default_base_url: 'https://erp.example.test', auth: { kind: 'none' }, executes: {
    'approval.get': { kind: 'rest', method: 'GET', path_template: '/approvals/{{reference}}' },
  } } },
} as unknown as IngredientManifest;

const FINANCE: OwnerCheckInput = {
  check_id: 'finance', name: 'Finance\'s approval',
  source: { kind: 'op', ingredient_id: ERP, operation: 'approval.get', args: { reference: 'bill_id' }, connection: 'erp' },
  matches: [
    { kind: 'same', call: 'payee', source: 'payee' },
    { kind: 'at_most', call: 'amount', source: 'approved', call_unit: 'minor', source_unit: 'major', currency: { code: 'USD' } },
    { kind: 'one_of', source: 'state', values: ['approved'] },
  ],
  evidence_id: 'id',
};
const APPROVED = { id: 'ap_1', payee: 'acct_ana', approved: '125.00', state: 'approved' };
const GOOD = { bill_id: 'b1', payee: 'acct_ana', amount: 12_500 };
const BILL = { payee: 'acct_ana', due: 12_500, status: 'open' };
const KNOWN: PayoutLiftFacts = {
  approved_at: 1_000, differs_since: false, settings_changed_since: false, settings_changed_by_owner_only: false,
  payee: { day: 0n, month: 0n, approved_day: 20_000n, approved_month: 50_000n },
};
const schedule = { channel: 'schedule', actor: 'system', schedule_id: 'sch_1' } as unknown as ExecutionSource;

/** An in-memory ledger of the evidence used, as the host keeps it. */
const evidenceLedger = () => {
  const held = new Map<string, string>();
  const hooks: OwnerCheckEvidenceHooks = {
    usedByAnother: ({ source, evidence_id, action }) => {
      const by = held.get(`${source}\u0000${evidence_id}`);
      return by !== undefined && by !== action;
    },
    claim: ({ source, evidence_id, action }) => {
      const key = `${source}\u0000${evidence_id}`;
      const by = held.get(key);
      if (by !== undefined && by !== action) return false;
      held.set(key, action);
      return true;
    },
  };
  return { held, hooks };
};

interface Run {
  readonly checks?: ReadonlyArray<OwnerCheckInput & { readonly terms_hash?: string }>;
  readonly rawRows?: ReadonlyArray<{ readonly segments: readonly string[]; readonly value: Record<string, unknown> }>;
  readonly approval?: unknown;
  readonly bill?: unknown;
  readonly args?: Record<string, unknown>;
  readonly lift?: { readonly level: 'known' | 'vouched'; readonly on: 'evidence' | 'owner_word' };
  readonly proven?: boolean;
  readonly ledger?: ReturnType<typeof evidenceLedger> | null;
  readonly run_id?: string;
  readonly madeByRun?: (record: LedgerRecordRef) => boolean;
  readonly terms?: readonly OpTermDeclaration[];
  /** The ledger's facts for the payee: by default one the owner approved a payout to before. */
  readonly facts?: PayoutLiftFacts;
  /** D-410 ruling 16, part 2 — the host's reader of evidence that is not a pack's read; null: none is wired. */
  readonly reader?: OwnerCheckSourceReader | null;
  /** D-410 ruling 16, part 3 — the checks whose test stands. */
  readonly tested?: readonly string[];
}

const run = async (r: Run) => {
  const sent: string[] = [];
  const executor = vi.fn<IngredientExecutor>(async (_slug, input) => {
    const text = JSON.stringify(input);
    if (text.includes('/approvals/')) { sent.push('read the approval'); return r.approval === undefined ? APPROVED : r.approval; }
    if (text.includes('/bills/')) { sent.push('read the bill'); return r.bill ?? BILL; }
    sent.push('paid');
    return { ok: true };
  });
  const audits: GatewayCallAudit[] = [];
  const terms = r.terms ?? [PAY_OUT];
  const rows = [
    ...(r.checks ?? []).map((check) => {
      const { check_id, terms_hash, ...value } = check;
      return { segments: [SLUG, OP_ID, check_id], value: { ...value, terms_hash: terms_hash ?? opLiftTermsHash(terms) } };
    }),
    ...(r.rawRows ?? []),
  ];
  const lift = r.lift === undefined ? undefined : { segments: [SLUG, OP_ID], value: { lift: r.lift.level, lift_on: r.lift.on,
    lift_terms_hash: opLiftTermsHash(terms), op_hash: 'h' } };
  const payoutLedger: PayoutLedgerHooks = {
    forRecord: () => [], record: () => 'pay_1', markFailed: () => undefined, liftFacts: () => r.facts ?? KNOWN,
  };
  const ledger = r.ledger === undefined ? evidenceLedger() : r.ledger;
  const ctx = {
    recipe: { recipe_id: 'r1' }, stores: {}, ingredientExecutor: executor, execution_source: schedule, actor: 'system',
    ...(r.run_id !== undefined ? { run_id: r.run_id } : {}),
    manifestGetter: (slug: string) => (slug === ERP ? erp : null),
    connectionProfileResolver: (name: string) => ({ allowed_operations: name === 'erp' ? ['approval.get'] : ['pay', 'bill.get'] }),
    contractScan: (scope: string, prefix: readonly string[]) => {
      if (scope === OWNER_CHECK_SCOPE && prefix[0] === SLUG && prefix[1] === OP_ID) return rows;
      if (scope === 'owner_operation' && lift !== undefined && prefix[0] === SLUG) return [lift];
      return [];
    },
    payoutLedger,
    recordFromUnwatchedRun: (record: LedgerRecordRef) => r.madeByRun?.(record) ?? false,
    ...(ledger !== null ? { ownerCheckEvidence: ledger.hooks } : {}),
    ...(r.reader !== undefined && r.reader !== null ? { readOwnerCheckSource: r.reader } : {}),
    ...(r.tested !== undefined ? { ownerCheckTested: (ingredient: string, operation: string, check_id: string, hash: string) =>
      ingredient === SLUG && operation === OP_ID && hash.length === 64 && r.tested!.includes(check_id) } : {}),
    ...(r.proven !== undefined ? { opProven: () => r.proven === true } : {}),
    // A trigger's pre-approval, which stands in only for what does not ask every time (as the lift's tests have it).
    triggerPreapprovals: { admit: () => 'pre_1' },
    onGatewayCall: (audit: GatewayCallAudit) => { audits.push(audit); },
  } as unknown as ExecutionContext;
  try {
    await runCatalogOperation(ctx, payouts(terms), SLUG, { operation: 'pay', args: r.args ?? GOOD, connection: 'acct' }, 'acct',
      undefined, undefined, { step_id: 's' } as never);
    return { outcome: 'ran', sent, audits, ledger, refusal: undefined, success: audits.find((a) => a.outcome === 'success' && a.operation_id === OP_ID) };
  } catch (error) {
    const code = (error as { code?: string; name?: string }).code ?? (error as { name?: string }).name ?? 'error';
    return { outcome: code, message: (error as Error).message, sent, audits, ledger, success: undefined,
      refusal: (error as { op_term_refusal?: unknown }).op_term_refusal as { cause: string; words: string; record: Record<string, unknown> } | undefined };
  }
};

const ASKED = /PreflightRequired|PREFLIGHT/;

describe('D-410 ruling 16 — a check of the owner\'s own at the gate', () => {
  it('with Finance\'s approval, a payout goes on to what its op asks; without one, it is refused before asking', async () => {
    const approved = await run({ checks: [FINANCE] });
    // Pay out asks every time, unlifted: the check refuses, never opens.
    expect(approved.outcome).toMatch(ASKED);
    expect(approved.sent).toEqual(['read the bill', 'read the approval']);
    const none = await run({ checks: [FINANCE], approval: null });
    expect(none.outcome).toBe('REFUSED_BY_RECORD');
    expect(none.refusal).toMatchObject({ cause: 'owner_check', record: { kind: 'bill', id: 'b1', read_op: `${ERP}.approval.get` },
      words: 'Nothing vouches for this call: "Finance\'s approval" found none for it.' });
    expect(none.sent).toEqual(['read the bill', 'read the approval']);
    // Its audit row keeps the refusal and the check that ran.
    expect(none.audits.find((audit) => audit.failure_mode === 'term_refused')).toMatchObject({
      owner_checks: { ran: [{ check_id: 'finance', name: FINANCE.name, kind: 'op', passed: false }] } });
  });

  it('refuses for each match, after Recued\'s own checks', async () => {
    expect((await run({ checks: [FINANCE], approval: { ...APPROVED, state: 'pending' } })).refusal?.words)
      .toBe('"Finance\'s approval" does not vouch for this call: its "state" is not approved.');
    expect((await run({ checks: [FINANCE], approval: { ...APPROVED, approved: '100.00' } })).refusal?.words)
      .toContain('the call\'s "amount" is more than its "approved"');
    // A call its bill refuses never reaches the owner's checks.
    const wrong = await run({ checks: [FINANCE], args: { ...GOOD, payee: 'acct_bob' } });
    expect(wrong.refusal?.cause).toBe('not_its_counterparty');
    expect(wrong.sent).toEqual(['read the bill']);
  });

  it('each piece of evidence vouches once, bound only when an action runs', async () => {
    const ledger = evidenceLedger();
    // Held for the owner's yes: nothing is bound.
    expect((await run({ checks: [FINANCE], ledger })).outcome).toMatch(ASKED);
    expect(ledger.held.size).toBe(0);
    // Lifted, it runs, and the approval is its now.
    const first = await run({ checks: [FINANCE], ledger, lift: { level: 'known', on: 'owner_word' }, run_id: 'run_1' });
    expect(first.outcome).toBe('ran');
    // Bound to its run's step, its op and its arguments.
    expect([...ledger.held.values()]).toEqual([expect.stringMatching(new RegExp(`^run_1\\|s\\|${SLUG}\\|pay\\|.+`))]);
    expect(first.success?.owner_checks).toEqual({ ran: [{ check_id: 'finance', name: FINANCE.name, kind: 'op', passed: true, evidence_id: 'ap_1' }], on_owner_word: true });
    // The same run's step tried again is the same action.
    expect((await run({ checks: [FINANCE], ledger, lift: { level: 'known', on: 'owner_word' }, run_id: 'run_1' })).outcome).toBe('ran');
    // Another action is refused before anything asks.
    const second = await run({ checks: [FINANCE], ledger, run_id: 'run_2' });
    expect(second.outcome).toBe('REFUSED_BY_RECORD');
    expect(second.refusal?.words).toBe('"Finance\'s approval" has vouched for another action already: each piece of it vouches once.');
    expect(second.sent).toEqual(['read the bill', 'read the approval']);
  });

  it('two actions racing for one approval: the one that binds it second is refused, before it runs', async () => {
    // Free when this call was checked; taken by another action before this one runs.
    const racing = { held: new Map<string, string>(), hooks: { usedByAnother: () => false, claim: () => false } as OwnerCheckEvidenceHooks };
    const out = await run({ checks: [FINANCE], ledger: racing, lift: { level: 'known', on: 'owner_word' }, run_id: 'run_3' });
    expect(out.outcome).toBe('REFUSED_BY_RECORD');
    expect(out.refusal?.words).toBe('"Finance\'s approval" has vouched for another action already: each piece of it vouches once.');
    expect(out.sent).toEqual(['read the bill', 'read the approval']);
    expect(out.audits.find((audit) => audit.failure_mode === 'term_refused')).toMatchObject({
      owner_checks: { ran: [{ check_id: 'finance', name: FINANCE.name, kind: 'op', passed: true, evidence_id: 'ap_1' }] } });
  });

  it('evidence a run nobody watched made vouches for nothing, and with no ledger a check that vouches once refuses', async () => {
    const made = await run({ checks: [FINANCE], madeByRun: (record) => record.kind === 'op' && record.catalog_slug === ERP
      && record.resource === 'approval' && record.id === 'ap_1' && record.connection === 'erp' });
    expect(made.refusal?.words).toContain('read a record a run nobody watched made or changed');
    expect((await run({ checks: [FINANCE], ledger: null })).refusal?.words)
      .toContain('so it cannot vouch only once');
    // One that keeps its own count needs no ledger.
    const budget = { ...FINANCE, evidence_id: undefined, each_read: true } as OwnerCheckInput;
    expect((await run({ checks: [budget], ledger: null })).outcome).toMatch(ASKED);
  });

  it('a row that cannot be read as a check refuses every call, saying where to fix it', async () => {
    const out = await run({ rawRows: [{ segments: [SLUG, OP_ID, 'broken'], value: { name: 'x', terms_hash: 'h', matches: [{ kind: 'guess' }] } }] });
    expect(out.refusal).toMatchObject({ cause: 'owner_check', words: 'A check you wrote for this op ("broken") cannot be read, so it vouches for nothing.' });
  });
});

describe('D-410 ruling 16 — Recued\'s checks turned off, or one of the owner\'s in their place', () => {
  const PAYEE_OFF: OwnerCheckInput = { check_id: 'no-payee', name: 'Pay anyone', replaces: ['payee'] };

  it('a payee the bill does not name is passed over, on the owner\'s word: it follows the op\'s other settings', async () => {
    const out = await run({ checks: [PAYEE_OFF], args: { ...GOOD, payee: 'acct_bob' } });
    expect(out.outcome).toMatch(ASKED);
    // Lifted on evidence and proven, it would run; past a check, it is on the owner's word, so it asks.
    const evidence = await run({ checks: [PAYEE_OFF], args: { ...GOOD, payee: 'acct_bob' }, lift: { level: 'known', on: 'evidence' }, proven: true });
    expect(evidence.outcome).toMatch(ASKED);
    // A lift on the owner's word holds: a payee paid before, past the turned-off check, runs without asking.
    const word = await run({ checks: [PAYEE_OFF], args: { ...GOOD, payee: 'acct_bob' }, lift: { level: 'known', on: 'owner_word' } });
    expect(word.outcome).toBe('ran');
    expect(word.success?.owner_checks).toEqual({ passed_over: [{ check: 'payee', cause: 'not_its_counterparty' }], on_owner_word: true });
    // A call that needs nothing passed over is on evidence as before.
    const clean = await run({ checks: [PAYEE_OFF], lift: { level: 'known', on: 'evidence' }, proven: true });
    expect(clean.outcome).toBe('ran');
    expect(clean.success?.owner_checks).toBeUndefined();
    expect(clean.success?.lift).toMatchObject({ opened: true, on: 'evidence' });
  });

  it('the second lift does not vouch for a payee whose check was passed over', async () => {
    // A new payee: the owner approved no payout to them before.
    const fresh = { ...KNOWN, approved_at: undefined };
    const out = await run({ checks: [PAYEE_OFF], args: { ...GOOD, payee: 'acct_new' }, lift: { level: 'vouched', on: 'owner_word' }, facts: fresh });
    expect(out.outcome).toMatch(ASKED);
    // Whereas the bill naming them vouches for them, with the payee check on.
    const named = await run({ args: { ...GOOD, payee: 'acct_new' }, bill: { ...BILL, payee: 'acct_new' },
      lift: { level: 'vouched', on: 'owner_word' }, facts: fresh });
    expect(named.outcome).toBe('ran');
  });

  it('the owner\'s check in place of Recued\'s amount: more than is due passes, within what Finance approved', async () => {
    const instead = { ...FINANCE, replaces: ['amount' as const] };
    const lift = { level: 'known' as const, on: 'owner_word' as const };
    const over = await run({ checks: [instead], args: { ...GOOD, amount: 12_600 }, approval: { ...APPROVED, approved: '130.00' }, lift, run_id: 'r9' });
    expect(over.outcome).toBe('ran');
    expect(over.success?.owner_checks).toMatchObject({ passed_over: [{ check: 'amount', cause: 'more_than_due' }],
      ran: [{ check_id: 'finance', name: FINANCE.name, kind: 'op', passed: true }] });
    // Beyond what Finance approved, it is refused.
    const beyond = await run({ checks: [instead], args: { ...GOOD, amount: 13_100 }, approval: { ...APPROVED, approved: '130.00' } });
    expect(beyond.refusal?.cause).toBe('owner_check');
  });

  it('a pack update brings Recued\'s checks back until the owner looks again', async () => {
    const out = await run({ checks: [{ ...PAYEE_OFF, terms_hash: 'written-for-the-old-terms' }], args: { ...GOOD, payee: 'acct_bob' } });
    expect(out.refusal?.cause).toBe('not_its_counterparty');
  });
});

describe('D-410 ruling 16, part 2 — an emailed approval as a check\'s evidence', () => {
  const EMAILED: OwnerCheckInput = {
    check_id: 'emailed', name: 'Finance\'s emailed approval',
    source: { kind: 'mail_fact', type: 'bill', from: ['super@ownercompany.example'], identity: { invoice_number: 'bill_id' } },
    matches: [
      { kind: 'same', call: 'payee', source: 'payee' },
      { kind: 'at_most', call: 'amount', source: 'amount_due.amount', call_unit: 'minor', source_unit: 'major',
        currency: { source: 'amount_due.currency' } },
    ],
  };
  const fact = (id: string, extra: Partial<OwnerCheckPiece> = {}, amount = '125.00'): OwnerCheckPiece => ({
    evidence_id: id, record: { invoice_number: 'b1', payee: 'acct_ana', amount_due: { amount, currency: 'USD' } }, ...extra });
  const reading = (pieces: OwnerCheckPiece[]) => {
    const asked: Parameters<OwnerCheckSourceReader>[0][] = [];
    const reader: OwnerCheckSourceReader = async (input) => { asked.push(input); return { pieces }; };
    return { asked, reader };
  };

  it('the host reads it, told whom the call is for and what the check compares; one that matches vouches', async () => {
    const { asked, reader } = reading([fact('f1')]);
    const out = await run({ checks: [EMAILED], reader, lift: { level: 'known', on: 'owner_word' }, run_id: 'run_m' });
    expect(out.outcome).toBe('ran');
    expect(asked).toEqual([{ source: EMAILED.source, args: GOOD, counterparty: ['acct_ana'],
      compares: ['payee', 'amount_due', 'invoice_number'] }]);
    expect(out.success?.owner_checks).toEqual({ ran: [{ check_id: 'emailed', name: EMAILED.name, kind: 'mail_fact', passed: true, evidence_id: 'f1' }], on_owner_word: true });
    expect([...out.ledger!.held.keys()]).toEqual(['mail_fact:bill\u0000f1']);
  });

  it('the newest that can vouch does: past one that cannot, one that does not match, and one another action used', async () => {
    const ledger = evidenceLedger();
    ledger.hooks.claim({ source: 'mail_fact:bill', evidence_id: 'f_used', action: 'someone else', ingredient_id: SLUG,
      operation_id: OP_ID, check_id: 'emailed' });
    const { reader } = reading([
      fact('f_forged', { cannot: 'its email\'s sender did not pass authentication' }),
      fact('f_small', {}, '100.00'),
      fact('f_used'),
      fact('f_good'),
    ]);
    const out = await run({ checks: [EMAILED], reader, ledger, lift: { level: 'known', on: 'owner_word' }, run_id: 'run_n' });
    expect(out.outcome).toBe('ran');
    expect(out.success?.owner_checks?.ran).toEqual([{ check_id: 'emailed', name: EMAILED.name, kind: 'mail_fact', passed: true, evidence_id: 'f_good' }]);
  });

  it('when none can, the first reason met is the refusal; none at all says so; no reader, nothing vouches', async () => {
    const forged = await run({ checks: [EMAILED], reader: reading([fact('f1', { cannot: 'its email\'s sender did not pass authentication' }),
      fact('f2', {}, '1.00')]).reader });
    expect(forged.refusal?.words).toBe('"Finance\'s emailed approval" found one, but its email\'s sender did not pass authentication, so it vouches for nothing.');
    expect((await run({ checks: [EMAILED], reader: reading([]).reader })).refusal?.words)
      .toBe('Nothing vouches for this call: "Finance\'s emailed approval" found none for it.');
    expect((await run({ checks: [EMAILED], reader: null })).refusal?.words).toContain('this server reads no mail facts');
    const thrown = await run({ checks: [EMAILED], reader: async () => { throw new Error('the store is locked'); } });
    expect(thrown.refusal?.words).toContain('the store is locked');
    expect(thrown.refusal?.record).toMatchObject({ read_op: 'mail_fact:bill' });
  });

  it('held for the owner\'s yes, it binds nothing; with no ledger, it cannot vouch once', async () => {
    const ledger = evidenceLedger();
    expect((await run({ checks: [EMAILED], reader: reading([fact('f1')]).reader, ledger })).outcome).toMatch(ASKED);
    expect(ledger.held.size).toBe(0);
    expect((await run({ checks: [EMAILED], reader: reading([fact('f1')]).reader, ledger: null })).refusal?.words)
      .toContain('so it cannot vouch only once');
  });
});

describe('D-410 ruling 16, part 3 — a tested check vouches as evidence', () => {
  const onEvidence = { level: 'known' as const, on: 'evidence' as const };
  /** A payout that names its order but reads none, as Stripe's and Adyen's do. */
  const PAY_UNREAD: OpTermDeclaration = { ...PAY_OUT, settles: { record: 'order', from: { arg: 'bill_id' } } };

  it('beside a proven op, a tested check that vouched leaves the call on evidence; untested, on the owner\'s word', async () => {
    const tested = await run({ checks: [FINANCE], tested: ['finance'], proven: true, lift: onEvidence, run_id: 'run_t1' });
    expect(tested.outcome).toBe('ran');
    expect(tested.success?.lift).toMatchObject({ opened: true, on: 'evidence' });
    expect(tested.success?.owner_checks).toEqual({ ran: [{ check_id: 'finance', name: FINANCE.name, kind: 'op', passed: true, evidence_id: 'ap_1', tested: true }] });
    const untested = await run({ checks: [FINANCE], tested: [], proven: true, lift: onEvidence });
    expect(untested.outcome).toMatch(ASKED);
  });

  it('an op that reads no record of its own is on evidence through a tested check of the owner\'s alone', async () => {
    const out = await run({ terms: [PAY_UNREAD], checks: [FINANCE], tested: ['finance'], lift: onEvidence, run_id: 'run_t2' });
    expect(out.outcome).toBe('ran');
    expect(out.success?.lift).toMatchObject({ opened: true, on: 'evidence' });
    expect((await run({ terms: [PAY_UNREAD], checks: [FINANCE], tested: [], lift: onEvidence })).outcome).toMatch(ASKED);
  });

  it('every Recued check it reads in the hands of tested checks of the owner\'s: the op\'s own proof is not needed', async () => {
    const instead = { ...FINANCE, replaces: ['payee' as const, 'amount' as const, 'twice' as const] };
    const out = await run({ checks: [instead], tested: ['finance'], lift: onEvidence, run_id: 'run_t3' });
    expect(out.outcome).toBe('ran');
    // One Recued check left to its own proof, which does not stand: on the owner's word.
    const partly = { ...FINANCE, replaces: ['payee' as const] };
    expect((await run({ checks: [partly], tested: ['finance'], lift: onEvidence })).outcome).toMatch(ASKED);
  });

  it('a Recued check passed over counts as checked only with a tested check of the owner\'s in its place', async () => {
    const bob = { ...GOOD, payee: 'acct_bob' };
    const forBob = { ...APPROVED, payee: 'acct_bob' };
    const instead = { ...FINANCE, replaces: ['payee' as const] };
    const covered = await run({ checks: [instead], tested: ['finance'], proven: true, args: bob, approval: forBob, lift: onEvidence, run_id: 'run_t4' });
    expect(covered.outcome).toBe('ran');
    expect(covered.success?.owner_checks).toMatchObject({ passed_over: [{ check: 'payee' }], ran: [{ check_id: 'finance', name: FINANCE.name, kind: 'op', tested: true }] });
    expect(covered.success?.owner_checks).not.toHaveProperty('on_owner_word');
    // Turned off with nothing in its place: on the owner's word, whatever else is tested.
    const off = { check_id: 'no-payee', name: 'Pay anyone', replaces: ['payee' as const] };
    const bare = await run({ checks: [off, FINANCE], tested: ['finance'], proven: true, args: bob, approval: forBob, lift: onEvidence });
    expect(bare.outcome).toMatch(ASKED);
  });
});

describe('D-410 ruling 16, part 5 — a recipe\'s output as a check\'s evidence', () => {
  /** Finance's approval as a recipe of the owner's shows it: one output, named by the check's path into it. */
  const BY_RECIPE: OwnerCheckInput = {
    check_id: 'by-recipe', name: 'Finance\'s approval, by recipe',
    source: { kind: 'recipe', recipe_id: 'approval-of-bill', config: { bill: 'bill_id' }, section: 'Approval', record_at: 'result',
      recipe_hash: 'a'.repeat(64) },
    matches: [
      { kind: 'same', call: 'payee', source: 'payee' },
      { kind: 'at_most', call: 'amount', source: 'approved', call_unit: 'minor', source_unit: 'major', currency: { code: 'USD' } },
    ],
    evidence_id: 'id',
  };
  const output = (id: string, approved = '125.00'): OwnerCheckPiece => ({ record: { result: { id, payee: 'acct_ana', approved } } });
  const showing = (pieces: OwnerCheckPiece[]): OwnerCheckSourceReader => async () => ({ pieces });

  it('the host runs it; the check\'s path into its output names the evidence, which vouches once', async () => {
    const ledger = evidenceLedger();
    const out = await run({ checks: [BY_RECIPE], reader: showing([output('ap_1')]), ledger, lift: { level: 'known', on: 'owner_word' },
      run_id: 'run_r1' });
    expect(out.outcome).toBe('ran');
    expect(out.success?.owner_checks?.ran).toEqual([{ check_id: 'by-recipe', name: BY_RECIPE.name, kind: 'recipe', passed: true, evidence_id: 'ap_1' }]);
    expect([...ledger.held.keys()]).toEqual(['recipe:approval-of-bill#Approval\u0000ap_1']);
    // The same approval for another action is refused, before anything asks.
    const again = await run({ checks: [BY_RECIPE], reader: showing([output('ap_1')]), ledger, lift: { level: 'known', on: 'owner_word' },
      run_id: 'run_r2' });
    expect(again.refusal?.words).toContain('has vouched for another action already');
  });

  it('one that keeps its own count vouches at every read, and binds nothing', async () => {
    const ledger = evidenceLedger();
    const counting = { ...BY_RECIPE, evidence_id: undefined, each_read: true };
    for (const run_id of ['run_r3', 'run_r4']) {
      const out = await run({ checks: [counting], reader: showing([output('ap_1')]), ledger, lift: { level: 'known', on: 'owner_word' },
        run_id });
      expect(out.outcome).toBe('ran');
      expect(out.success?.owner_checks?.ran).toEqual([{ check_id: 'by-recipe', name: BY_RECIPE.name, kind: 'recipe', passed: true }]);
    }
    expect(ledger.held.size).toBe(0);
  });

  it('an output that does not match refuses; one that names no id to vouch once with refuses; no reader, none runs', async () => {
    expect((await run({ checks: [BY_RECIPE], reader: showing([output('ap_1', '100.00')]) })).refusal?.words)
      .toContain('the call\'s "amount" is more than its "approved"');
    expect((await run({ checks: [BY_RECIPE], reader: showing([{ record: { result: { payee: 'acct_ana', approved: '125.00' } } }]) }))
      .refusal?.words).toContain('read nothing it can vouch with only once');
    expect((await run({ checks: [BY_RECIPE], reader: null })).refusal?.words).toContain('this server runs no recipe for a check');
  });
});

describe('D-410 slice 12e, its fourth part — an op whose term holds for only some calls, at the owner\'s checks', () => {
  // Rental Book's contract update is the one op Recued declares so (`when_any`); the same shape on a payout here, which
  // the owner's checks are read for. The call is decided by the terms that hold for it, and a check is read as written
  // for the op's terms when it was written for every one of them, as each is stamped (`opLiftTermsHash`).
  const PAYEE_OFF: OwnerCheckInput = { check_id: 'no-payee', name: 'Pay anyone', replaces: ['payee'] };
  const SIGNED: OpTermDeclaration = { term: 'accept_or_sign', record: { from: [{ arg: 'bill_id' }] }, when_any: [{ arg: 'signature' }] };
  const terms = [PAY_OUT, SIGNED];

  it('a call the condition does not hold for keeps a check written for every term, and not one written for fewer', async () => {
    const kept = await run({ terms, checks: [PAYEE_OFF], args: { ...GOOD, payee: 'acct_bob' } });
    // Its payee check passed over, on the owner's word: it asks, as the payout does.
    expect(kept.refusal).toBeUndefined();
    expect(kept.outcome).toMatch(ASKED);
    const fewer = await run({ terms, checks: [{ ...PAYEE_OFF, terms_hash: opLiftTermsHash([PAY_OUT]) }], args: { ...GOOD, payee: 'acct_bob' } });
    expect(fewer.refusal?.cause).toBe('not_its_counterparty');
  });
});
