/** D-410 ruling 16 — the owner's own checks, as contracts hold them (§3.8): what may be written and what the owner is
 *  told, a row read back, the verdict on fresh evidence, and Recued's record checks passed over where the owner turned
 *  them off or put their own in their place. */
import { describe, expect, it } from 'vitest';
import {
  OP_TERM_REFUSAL_CAUSES, causesOfRecuedRecordChecks, checkCallAgainstRecord, checkCallAgainstRecordPast,
  isOpTermRefusal, ownerCheckCannotVerdict, ownerCheckCompares, ownerCheckOfRow, ownerCheckProblems, ownerCheckReadName,
  ownerCheckRefusal, ownerCheckSourceKey, ownerCheckVerdict, ownerCheckWarning,
  readOwnerChecks, recuedRecordChecksOf, recuedRecordChecksOfTerms,
  type OpTermDeclaration, type OwnerCheck, type OwnerCheckInput, type OwnerCheckOpSource,
} from '../index.js';

const PAY_OUT: OpTermDeclaration = {
  term: 'pay_out',
  counterparty: { kind: 'account', from: [{ arg: 'payee' }] },
  measure: { kind: 'money_out', amount: { arg: 'amount' }, currency: { code: 'USD' }, unit: 'minor' },
  settles: {
    record: 'bill', from: { arg: 'bill_id' },
    read: { op: 'bill.get', args: { id: 'bill_id' }, fields: { counterparty: 'payee', due: 'due', state: 'status' },
      due_unit: 'minor', currency_code: 'USD', done: ['paid'],
      conditions: [{ field: 'authorised', is: true, says: 'The bill is not authorised.' }] },
  },
};
/** A payout that names its order but reads none, as Stripe's and Adyen's do. */
const PAY_UNREAD: OpTermDeclaration = { ...PAY_OUT, settles: { record: 'order', from: { arg: 'bill_id' } } };
const CALL = { bill_id: 'b1', payee: 'acct_ana', amount: 12_500 };
const BILL = { payee: 'acct_ana', due: 12_500, status: 'open', authorised: true };

/** Finance's approval, read from the company's own system. */
const APPROVAL: OwnerCheckInput = {
  check_id: 'finance', name: 'Finance\'s approval',
  source: { kind: 'op', ingredient_id: 'acme/erp', operation: 'approval.get', args: { reference: 'bill_id' }, connection: 'erp' },
  matches: [
    { kind: 'same', call: 'payee', source: 'payee_account' },
    { kind: 'at_most', call: 'amount', source: 'approved', call_unit: 'minor', source_unit: 'major', currency: { source: 'currency' } },
    { kind: 'one_of', source: 'state', values: ['approved'] },
    { kind: 'within_days', source: 'approved_at', days: 7 },
  ],
  evidence_id: 'id',
};
const NOW = Date.UTC(2026, 11, 4, 12);
const RECORD = { id: 'ap_9', payee_account: 'acct_ana', approved: '130.00', currency: 'usd', state: 'approved',
  approved_at: '2026-12-02T09:00:00Z' };
const stored = (input: OwnerCheckInput): OwnerCheck => ({ ...input, ingredient_id: 'acme/payouts', operation_id: 'acme/payouts.pay',
  terms_hash: 'h1' });

describe('D-410 ruling 16 — Recued\'s record checks, passed over', () => {
  it('names the checks each declaration makes', () => {
    expect(recuedRecordChecksOf(PAY_OUT)).toEqual(['payee', 'amount', 'twice', 'conditions']);
    expect(recuedRecordChecksOf({ ...PAY_OUT, counterparty: { kind: 'person', from: [{ arg: 'payee' }] } }))
      .toEqual(['payee', 'amount', 'twice', 'conditions', 'case']);
    // One that reads no record is checked against Recued's own ledger: one payout per record.
    expect(recuedRecordChecksOf(PAY_UNREAD)).toEqual(['twice']);
    expect(recuedRecordChecksOfTerms([PAY_UNREAD, PAY_OUT])).toEqual(['payee', 'amount', 'twice', 'conditions']);
  });

  it('a check turned off is passed over, saying what it would have refused; the next one still refuses', () => {
    const input = { declaration: PAY_OUT, args: { ...CALL, payee: 'acct_bob', amount: 99_999 },
      settled: { found: true as const, record: BILL } };
    expect(checkCallAgainstRecord(input)?.cause).toBe('not_its_counterparty');
    const past = checkCallAgainstRecordPast(input, causesOfRecuedRecordChecks(['payee']));
    expect(past.passedOver.map((refusal) => refusal.cause)).toEqual(['not_its_counterparty']);
    expect(past.refusal?.cause).toBe('more_than_due');
    const both = checkCallAgainstRecordPast(input, causesOfRecuedRecordChecks(['payee', 'amount']));
    expect(both.refusal).toBeUndefined();
    expect(both.passedOver.map((refusal) => refusal.cause)).toEqual(['not_its_counterparty', 'more_than_due']);
  });

  it('a record that cannot be read or is not there is refused whatever is off', () => {
    const everything = causesOfRecuedRecordChecks(['payee', 'amount', 'twice', 'conditions', 'case']);
    expect(checkCallAgainstRecordPast({ declaration: PAY_OUT, args: CALL, settled: { found: false } }, everything).refusal?.cause)
      .toBe('record_missing');
    expect(checkCallAgainstRecordPast({ declaration: PAY_OUT, args: CALL, settled: { unreadable: 'timeout' } }, everything)
      .refusal?.cause).toBe('record_unreadable');
    // Even when a caller names them as off.
    const named = new Set([...everything, 'record_missing' as const]);
    expect(checkCallAgainstRecordPast({ declaration: PAY_OUT, args: CALL, settled: { found: false } }, named).refusal?.cause)
      .toBe('record_missing');
  });

  it('a bill paid already, or under a condition it fails, is passed over only when that check is off', () => {
    const paid = { declaration: PAY_OUT, args: CALL, settled: { found: true as const, record: { ...BILL, status: 'paid' } } };
    expect(checkCallAgainstRecordPast(paid, causesOfRecuedRecordChecks(['payee'])).refusal?.cause).toBe('already_done');
    expect(checkCallAgainstRecordPast(paid, causesOfRecuedRecordChecks(['twice'])).refusal).toBeUndefined();
    const unauthorised = { declaration: PAY_OUT, args: CALL, settled: { found: true as const, record: { ...BILL, authorised: false } } };
    expect(checkCallAgainstRecordPast(unauthorised, causesOfRecuedRecordChecks(['conditions'])).passedOver[0]?.cause).toBe('condition');
  });
});

describe('D-410 ruling 16 — what the owner may write', () => {
  it('a check with a source, matches that tie the call, and its evidence\'s id', () => {
    expect(ownerCheckProblems(APPROVAL, [PAY_OUT])).toEqual([]);
    expect(ownerCheckProblems({ ...APPROVAL, replaces: ['payee', 'amount'] }, [PAY_OUT])).toEqual([]);
    // Recued's checks turned off, with nothing in their place.
    expect(ownerCheckProblems({ check_id: 'off', name: 'No payee check', replaces: ['payee'] }, [PAY_OUT])).toEqual([]);
  });

  it('refuses a check that would vouch for any call, or once for many, and one this op cannot take', () => {
    const onlyState = { ...APPROVAL, matches: [{ kind: 'one_of', source: 'state', values: ['approved'] }] };
    expect(ownerCheckProblems(onlyState, [PAY_OUT]).join(' ')).toContain('or it would vouch for any call');
    const { evidence_id: _id, ...noId } = APPROVAL;
    expect(ownerCheckProblems(noId, [PAY_OUT]).join(' ')).toContain('so each piece vouches once');
    expect(ownerCheckProblems({ ...noId, each_read: true }, [PAY_OUT])).toEqual([]);
    expect(ownerCheckProblems({ ...APPROVAL, replaces: ['case'] }, [PAY_OUT]).join(' ')).toContain('no Recued check of its case');
    expect(ownerCheckProblems(APPROVAL, []).join(' ')).toContain('declares no term');
    expect(ownerCheckProblems({ check_id: 'off', name: 'x' }, [PAY_OUT]).join(' ')).toContain('names which');
    expect(ownerCheckProblems({ ...APPROVAL, extra: 1 }, [PAY_OUT]).join(' ')).toContain('does not read');
    expect(ownerCheckProblems({ ...APPROVAL, check_id: 'Has Spaces' }, [PAY_OUT]).join(' ')).toContain('Its id');
    expect(ownerCheckProblems({ ...APPROVAL, source: { ...APPROVAL.source!, kind: 'guess' } }, [PAY_OUT]).join(' '))
      .toContain('installed pack\'s reads, a recipe that only reads, a mail fact or a colleague\'s yes');
    expect(ownerCheckProblems({ ...APPROVAL, matches: [{ kind: 'at_most', call: 'amount', source: 'approved', call_unit: 'cents',
      source_unit: 'major', currency: { code: 'usd' } }] }, [PAY_OUT]).join(' ')).toContain('minor or major');
  });

  it('a check that only adds needs no warning; one in place of Recued\'s says what it does not compare', () => {
    expect(ownerCheckWarning({ check: APPROVAL, terms: [PAY_OUT] })).toBeUndefined();
    // It compares the payee and the amount, and vouches once: what is left is the pack's own conditions.
    const replacing = ownerCheckWarning({ check: { ...APPROVAL, replaces: ['payee', 'amount', 'twice', 'conditions'] }, terms: [PAY_OUT] });
    expect(replacing).toContain('Your check "Finance\'s approval" stands in for Recued\'s check of the payee, the amount, paying twice and the pack\'s own conditions.');
    expect(replacing).not.toContain('does not compare the payee');
    expect(replacing).toContain('The pack\'s own conditions no longer apply, such as a bill the vendor has not authorised.');
    expect(replacing).toContain('runs on your word until its test has refused the wrong calls');
    const loose = ownerCheckWarning({ check: { ...APPROVAL, replaces: ['payee'], matches: [APPROVAL.matches![1]!] }, terms: [PAY_OUT] });
    expect(loose).toContain('It does not compare the payee: a stranger\'s email could have it pay a new account.');
  });

  it('turning one of Recued\'s off is told in the strongest words', () => {
    expect(ownerCheckWarning({ check: { check_id: 'off', name: 'off', replaces: ['payee'] }, terms: [PAY_OUT] })).toBe(
      'Recued no longer checks the payee for this op. A call that check would have refused goes on to the op\'s other'
      + ' settings, on your word, so its lift or its cell may let it run without asking. It does not compare the payee: a'
      + ' stranger\'s email could have it pay a new account.');
  });
});

describe('D-410 ruling 16 — a row read back', () => {
  it('reads a written check, and names a row it cannot read', () => {
    const value = { name: APPROVAL.name, source: APPROVAL.source, matches: APPROVAL.matches, evidence_id: 'id', terms_hash: 'h1',
      replaces: ['payee'] };
    expect(ownerCheckOfRow({ segments: ['acme/payouts', 'acme/payouts.pay', 'finance'], value }))
      .toMatchObject({ check_id: 'finance', replaces: ['payee'], terms_hash: 'h1', evidence_id: 'id' });
    const rows = [
      { segments: ['acme/payouts', 'acme/payouts.pay', 'finance'], value },
      { segments: ['acme/payouts', 'acme/payouts.pay', 'broken'], value: { ...value, matches: [{ kind: 'guess' }] } },
      { segments: ['acme/payouts', 'acme/payouts.pay', 'no_id'], value: { ...value, evidence_id: undefined } },
    ];
    expect(readOwnerChecks({ scan: () => rows, ingredient_id: 'acme/payouts', operation_id: 'acme/payouts.pay' }))
      .toMatchObject({ checks: [{ check_id: 'finance' }], unreadable: ['broken', 'no_id'] });
    expect(readOwnerChecks({ ingredient_id: 'acme/payouts', operation_id: 'acme/payouts.pay' })).toEqual({ checks: [], unreadable: [] });
  });
});

describe('D-410 ruling 16 — does the evidence vouch for the call?', () => {
  const verdict = (record: unknown, args: Record<string, unknown> = CALL, check: OwnerCheckInput = APPROVAL) =>
    ownerCheckVerdict({ check: stored(check), args, read: { found: true, record }, now: NOW });

  it('vouches when every match holds, with its evidence\'s id', () => {
    expect(verdict(RECORD)).toEqual({ passed: true, evidence_id: 'ap_9' });
    // Where the record is in what the read returns.
    expect(ownerCheckVerdict({ check: stored({ ...APPROVAL, source: { ...(APPROVAL.source as OwnerCheckOpSource), record_at: 'data' } }), args: CALL,
      read: { found: true, record: { data: RECORD } }, now: NOW })).toEqual({ passed: true, evidence_id: 'ap_9' });
  });

  it('each match refuses for its own cause, naming fields and never a value', () => {
    const cases: Array<[unknown, Record<string, unknown>, string]> = [
      [{ ...RECORD, payee_account: 'acct_bob' }, CALL, 'its "payee_account" is not the call\'s "payee"'],
      [RECORD, { ...CALL, amount: 13_001 }, 'the call\'s "amount" is more than its "approved"'],
      [{ ...RECORD, state: 'pending' }, CALL, 'its "state" is not approved'],
      [{ ...RECORD, approved_at: '2026-11-20T09:00:00Z' }, CALL, 'its "approved_at" is not within the last 7 days'],
      [{ ...RECORD, approved_at: '2026-12-09T09:00:00Z' }, CALL, 'its "approved_at" is not within the last 7 days'],
      [{ ...RECORD, currency: 'dollars' }, CALL, 'the currency to compare the amounts in cannot be read'],
      [{ ...RECORD, approved: 'lots' }, CALL, 'the call\'s "amount" or its "approved" is not an amount'],
    ];
    for (const [record, args, why] of cases) {
      const out = verdict(record, args);
      expect(out).toMatchObject({ passed: false, why: 'mismatch' });
      const says = (out as { says: string }).says;
      expect(says).toBe(`"Finance's approval" does not vouch for this call: ${why}.`);
      for (const value of ['acct_ana', 'acct_bob', '13001', '130.00', '12500']) expect(says).not.toContain(value);
    }
  });

  it('nothing found, a source that cannot be read, or no id to vouch once with, vouch for nothing', () => {
    expect(ownerCheckVerdict({ check: stored(APPROVAL), args: CALL, read: { found: false }, now: NOW }))
      .toMatchObject({ passed: false, why: 'missing', fix: 'Get "Finance\'s approval" for this call, then try again.' });
    expect(ownerCheckVerdict({ check: stored(APPROVAL), args: CALL, read: { unreadable: 'the ERP timed out' }, now: NOW }))
      .toMatchObject({ passed: false, why: 'unreadable', says: 'Recued could not read what "Finance\'s approval" checks: the ERP timed out.' });
    const { id: _id, ...noId } = RECORD;
    expect(verdict(noId)).toMatchObject({ passed: false, why: 'no_evidence_id' });
    // A source that keeps its own count vouches at every read, with no id.
    expect(verdict(noId, CALL, { ...APPROVAL, evidence_id: undefined, each_read: true } as OwnerCheckInput)).toEqual({ passed: true });
  });

  it('its refusal is one of the gate\'s, on the call\'s record and the read it waited on', () => {
    const out = verdict({ ...RECORD, state: 'pending' });
    if (out.passed) throw new Error('expected a refusal');
    const refusal = ownerCheckRefusal({ check: stored(APPROVAL), verdict: out, terms: [PAY_OUT], record_id: 'b1' });
    expect(refusal).toEqual({ cause: 'owner_check', term: 'pay_out', record: { kind: 'bill', read_op: 'acme/erp.approval.get', id: 'b1' },
      words: out.says, fix: out.fix });
    expect(isOpTermRefusal(refusal)).toBe(true);
    expect(OP_TERM_REFUSAL_CAUSES).toContain('owner_check');
  });
});

describe('D-410 ruling 16, part 2 — a mail fact as a check\'s evidence', () => {
  /** Finance's approval by email: a bill fact about the call's invoice, from Finance only. */
  const EMAILED: OwnerCheckInput = {
    check_id: 'emailed', name: 'Finance\'s emailed approval',
    source: { kind: 'mail_fact', type: 'bill', from: ['super@ownercompany.example'],
      identity: { issuer: { value: 'Acme Supplies' }, invoice_number: 'bill_id' } },
    matches: [
      { kind: 'same', call: 'bill_id', source: 'invoice_number' },
      { kind: 'at_most', call: 'amount', source: 'amount_due.amount', call_unit: 'minor', source_unit: 'major',
        currency: { source: 'amount_due.currency' } },
    ],
  };

  it('may be written: who may vouch, and the thing found by the call\'s own values; it vouches once by its fact', () => {
    expect(ownerCheckProblems(EMAILED, [PAY_OUT])).toEqual([]);
    const problems = (patch: Record<string, unknown>) => ownerCheckProblems({ ...EMAILED, source: { ...EMAILED.source!, ...patch } }, [PAY_OUT]).join(' ');
    expect(problems({ from: [] })).toContain('names who may vouch');
    expect(problems({ from: ['not an address'] })).toContain('names who may vouch');
    expect(problems({ from: ['a@x.example', 'A@X.example'] })).toContain('each once');
    expect(problems({ identity: { issuer: { value: 'Acme Supplies' } } })).toContain('by at least one of the call\'s values');
    expect(problems({ identity: {} })).toContain('which thing the call is about');
    expect(problems({ extra: 1 })).toContain('does not read');
    expect(ownerCheckProblems({ ...EMAILED, evidence_id: 'id' }, [PAY_OUT]).join(' ')).toContain('An email vouches once');
    expect(ownerCheckProblems({ ...EMAILED, each_read: true }, [PAY_OUT]).join(' ')).toContain('An email vouches once');
  });

  it('is read back from its row, and named by its type', () => {
    const value = { name: EMAILED.name, source: EMAILED.source, matches: EMAILED.matches, terms_hash: 'h1' };
    const check = ownerCheckOfRow({ segments: ['acme/payouts', 'acme/payouts.pay', 'emailed'], value });
    expect(check?.source).toEqual(EMAILED.source);
    expect(ownerCheckSourceKey(EMAILED.source!, 'ignored')).toBe('mail_fact:bill');
    expect(ownerCheckReadName(check!)).toBe('mail_fact:bill');
    // What it compares, and the thing's own identity: a value the AI read in any of them never vouches.
    expect(ownerCheckCompares(check!)).toEqual(['invoice_number', 'amount_due', 'issuer']);
  });

  it('a piece vouches by its own id, and money compares as money', () => {
    const fact = { issuer: 'Acme Supplies', invoice_number: 'b1', amount_due: { amount: '130.00', currency: 'USD' } };
    expect(ownerCheckVerdict({ check: stored(EMAILED), args: CALL, read: { found: true, record: fact }, now: NOW, evidence_id: 'fact_9' }))
      .toEqual({ passed: true, evidence_id: 'fact_9' });
    expect(ownerCheckVerdict({ check: stored(EMAILED), args: { ...CALL, amount: 13_001 }, read: { found: true, record: fact },
      now: NOW, evidence_id: 'fact_9' })).toMatchObject({ passed: false, why: 'mismatch' });
    expect(ownerCheckCannotVerdict(stored(EMAILED), 'its email\'s sender did not pass authentication')).toMatchObject({
      why: 'cannot', says: '"Finance\'s emailed approval" found one, but its email\'s sender did not pass authentication, so it vouches for nothing.' });
  });
});

describe('D-410 ruling 16, part 5 — a recipe that only reads, its output compared', () => {
  /** A budget the company keeps in its own system, read by a recipe of the owner's: what is left this month. */
  const BUDGET: OwnerCheckInput = {
    check_id: 'budget', name: 'The month\'s budget',
    source: { kind: 'recipe', recipe_id: 'budget-left', config: { team: 'team', month: { value: '2026-12' } }, section: 'Budget',
      record_at: 'row' },
    matches: [{ kind: 'at_most', call: 'amount', source: 'left', call_unit: 'minor', source_unit: 'major', currency: { code: 'USD' } }],
    each_read: true,
  };

  it('may be written: its recipe, its settings from the call or written, the output it compares, and how it vouches', () => {
    expect(ownerCheckProblems(BUDGET, [PAY_OUT])).toEqual([]);
    expect(ownerCheckProblems({ ...BUDGET, each_read: undefined, evidence_id: 'id' }, [PAY_OUT])).toEqual([]);
    const problems = (patch: Record<string, unknown>, rest: Partial<OwnerCheckInput> = {}) =>
      ownerCheckProblems({ ...BUDGET, ...rest, source: { ...BUDGET.source!, ...patch } as never }, [PAY_OUT]).join(' ');
    expect(problems({ recipe_id: ' ' })).toContain('names the recipe it runs');
    expect(problems({ config: { team: 7 } })).toContain('settings each take one of the call\'s values');
    expect(problems({ config: { team: { value: 'x', extra: 1 } } })).toContain('settings each take one of the call\'s values');
    expect(problems({ section: '' })).toContain('names the recipe\'s output that is the evidence');
    expect(problems({ record_at: 5 })).toContain('Where its record is, is a path.');
    expect(problems({ recipe_hash: 9 })).toContain('Its recipe\'s stamp is Recued\'s.');
    expect(problems({ extra: 1 })).toContain('does not read');
    // Each piece vouches once by the id the owner points at, unless it keeps its own count.
    expect(problems({}, { each_read: undefined })).toContain('names where its evidence\'s id is');
  });

  it('is read back from its row with its stamp, and named by its recipe and output', () => {
    const source = { ...BUDGET.source!, recipe_hash: 'a'.repeat(64) };
    const value = { name: BUDGET.name, source, matches: BUDGET.matches, each_read: true, terms_hash: 'h1' };
    const check = ownerCheckOfRow({ segments: ['acme/payouts', 'acme/payouts.pay', 'budget'], value });
    expect(check?.source).toEqual(source);
    expect(ownerCheckSourceKey(source, 'ignored')).toBe('recipe:budget-left#Budget');
    expect(ownerCheckReadName(check!)).toBe('recipe:budget-left');
    // A row whose recipe source is malformed is unreadable, never read as some other kind.
    expect(ownerCheckOfRow({ segments: ['acme/payouts', 'acme/payouts.pay', 'budget'],
      value: { ...value, source: { ...source, config: 'all' } } })).toBeUndefined();
  });

  it('its record is where the check says in the output, and a count it keeps vouches at every read', () => {
    const output = { row: { left: '150.00' } };
    expect(ownerCheckVerdict({ check: stored(BUDGET), args: CALL, read: { found: true, record: output }, now: NOW }))
      .toEqual({ passed: true });
    expect(ownerCheckVerdict({ check: stored(BUDGET), args: { ...CALL, amount: 15_001 }, read: { found: true, record: output }, now: NOW }))
      .toMatchObject({ passed: false, why: 'mismatch' });
    const once = stored({ ...BUDGET, each_read: undefined, evidence_id: 'id' });
    expect(ownerCheckVerdict({ check: once, args: CALL, read: { found: true, record: { row: { id: 'm12', left: '150.00' } } }, now: NOW }))
      .toEqual({ passed: true, evidence_id: 'm12' });
  });
});
