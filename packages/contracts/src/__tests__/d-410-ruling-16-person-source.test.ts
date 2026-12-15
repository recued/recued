/** D-410 ruling 16, part 5c — a colleague's yes as a check's source (§3.8): who may approve, each by their whole
 *  address, and how long an action waits; nothing to compare and no id to name, since they see the action whole and
 *  their yes covers it once. Its row reads back as the gate takes it; the warning it is written past, when it stands in
 *  for Recued's own checks, says what opens; the hold the gate raises carries what the host records. */
import { describe, expect, it } from 'vitest';
import {
  OWNER_CHECK_PERSON_HOURS, OWNER_CHECK_PERSON_HOURS_MAX, OWNER_CHECK_PERSON_OPTIONS, PreflightRequiredSignal, isOneOfAddresses,
  isOwnerCheckPersonAskId, ownerCheckOfRow, ownerCheckPersonActionRows, ownerCheckProblems, ownerCheckReadName,
  ownerCheckSourceKey, ownerCheckWarning,
  type OpTermDeclaration, type OwnerCheckInput, type OwnerCheckPersonHold,
} from '../index.js';

const PAY_OUT: OpTermDeclaration = {
  term: 'pay_out',
  counterparty: { kind: 'account', from: [{ arg: 'payee' }] },
  measure: { kind: 'money_out', amount: { arg: 'amount' }, currency: { code: 'USD' }, unit: 'minor' },
  settles: { record: 'bill', from: { arg: 'bill_id' }, read: { op: 'bill.get', args: { id: 'bill_id' },
    fields: { counterparty: 'payee', due: 'due' }, due_unit: 'minor', currency_code: 'USD' } },
};
const BOSS: OwnerCheckInput = { check_id: 'boss', name: 'The boss\'s yes', source: { kind: 'person', from: ['boss@acme.test'] } };

describe('D-410 ruling 16, part 5c — a colleague\'s yes as a source', () => {
  it('is written with who may approve and, if it says so, how long an action waits', () => {
    expect(ownerCheckProblems(BOSS, [PAY_OUT])).toEqual([]);
    expect(ownerCheckProblems({ ...BOSS, source: { kind: 'person', from: ['boss@acme.test', 'cfo@acme.test'], within_hours: 1 } },
      [PAY_OUT])).toEqual([]);
    expect(ownerCheckProblems({ ...BOSS, source: { kind: 'person', from: ['boss@acme.test'], within_hours: OWNER_CHECK_PERSON_HOURS_MAX } },
      [PAY_OUT])).toEqual([]);
    expect(OWNER_CHECK_PERSON_HOURS).toBe(24);
  });

  it('refuses who cannot be asked, and a wait that is not whole hours, up to a week', () => {
    const who = 'Its source names who may approve: 1 to 20 email addresses, each whole, each once.';
    for (const from of [[], ['boss'], ['boss@acme'], ['Boss <boss@acme.test>'], ['boss@acme.test', 'BOSS@acme.test '], 'boss@acme.test']) {
      expect(ownerCheckProblems({ ...BOSS, source: { kind: 'person', from } } as unknown as OwnerCheckInput, [PAY_OUT]), String(from))
        .toContain(who);
    }
    const wait = `It says how long an action waits for their answer: 1 to ${OWNER_CHECK_PERSON_HOURS_MAX} hours.`;
    for (const within_hours of [0, OWNER_CHECK_PERSON_HOURS_MAX + 1, 1.5, '24']) {
      expect(ownerCheckProblems({ ...BOSS, source: { kind: 'person', from: ['boss@acme.test'], within_hours } } as unknown as OwnerCheckInput,
        [PAY_OUT]), String(within_hours)).toContain(wait);
    }
    expect(ownerCheckProblems({ ...BOSS, source: { kind: 'person', from: ['boss@acme.test'], channel: 'slack' } } as unknown as OwnerCheckInput,
      [PAY_OUT])).toContain('Its source says something Recued does not read.');
  });

  it('compares nothing and names no id: their yes covers the whole action, once', () => {
    const once = 'A colleague\'s yes covers the whole action and vouches once: it compares no values and names no id.';
    expect(ownerCheckProblems({ ...BOSS, matches: [{ kind: 'same', call: 'payee', source: 'payee' }] }, [PAY_OUT])).toContain(once);
    expect(ownerCheckProblems({ ...BOSS, evidence_id: 'id' }, [PAY_OUT])).toContain(once);
    expect(ownerCheckProblems({ ...BOSS, each_read: true }, [PAY_OUT])).toContain(once);
    // The rest of what a check says still holds for it.
    expect(ownerCheckProblems({ ...BOSS, extra: 1 } as unknown as OwnerCheckInput, [PAY_OUT])).toContain('It says something Recued does not read.');
    expect(ownerCheckProblems(BOSS, [])).toContain('This op declares no term, and checks of your own come first to ops that do.');
  });

  it('reads back from its row as the gate takes it, and a row that compares or names an id is unreadable', () => {
    const row = (value: Record<string, unknown>) => ({ segments: ['acme/payouts', 'acme/payouts.pay', 'boss'], value });
    expect(ownerCheckOfRow(row({ name: 'The boss\'s yes', terms_hash: 'h', source: { kind: 'person', from: ['boss@acme.test'], within_hours: 8 } })))
      .toEqual({ ingredient_id: 'acme/payouts', operation_id: 'acme/payouts.pay', check_id: 'boss', name: 'The boss\'s yes',
        terms_hash: 'h', source: { kind: 'person', from: ['boss@acme.test'], within_hours: 8 } });
    expect(ownerCheckOfRow(row({ name: 'x', terms_hash: 'h', source: { kind: 'person', from: ['boss@acme.test'] },
      matches: [{ kind: 'same', call: 'payee', source: 'payee' }] }))).toBeUndefined();
    expect(ownerCheckOfRow(row({ name: 'x', terms_hash: 'h', source: { kind: 'person', from: ['boss@acme.test'] }, evidence_id: 'id' })))
      .toBeUndefined();
    expect(ownerCheckOfRow(row({ name: 'x', terms_hash: 'h', source: { kind: 'person', from: ['nobody'] } }))).toBeUndefined();
    expect(ownerCheckOfRow(row({ name: 'x', terms_hash: 'h', source: { kind: 'person', from: ['boss@acme.test'], within_hours: 0 } })))
      .toBeUndefined();
  });

  it('standing in for Recued\'s checks, its warning says that what the colleague approves runs, not that a stranger\'s email could', () => {
    const words = ownerCheckWarning({ check: { ...BOSS, replaces: ['payee', 'amount'] }, terms: [PAY_OUT] });
    expect(words).toBe('Your check "The boss\'s yes" stands in for Recued\'s check of the payee and the amount. Recued no longer'
      + ' compares them itself: what your colleague approves runs, so a colleague who approves a forged bill opens it.'
      + ' What it lets through runs on your word until it is tested.');
    expect(words).not.toContain('stranger');
    // Only adding, it needs no warning.
    expect(ownerCheckWarning({ check: BOSS, terms: [PAY_OUT] })).toBeUndefined();
  });

  it('its evidence is its own ask, named as the person it waited on', () => {
    expect(ownerCheckSourceKey({ kind: 'person', from: ['boss@acme.test'] }, 'acct')).toBe('person');
    expect(ownerCheckReadName({ ingredient_id: 'a', operation_id: 'b', source: { kind: 'person', from: ['boss@acme.test'] } })).toBe('person');
  });

  it('an address is one of the people only whole, without case or surrounding space', () => {
    expect(isOneOfAddresses(' Boss@Acme.test ', ['boss@acme.test'])).toBe(true);
    expect(isOneOfAddresses('boss@acme.test.evil', ['boss@acme.test'])).toBe(false);
    expect(isOneOfAddresses('ss@acme.test', ['boss@acme.test'])).toBe(false);
    expect(isOneOfAddresses('', ['', 'boss@acme.test'])).toBe(false);
  });

  it('the hold the gate raises carries what the host records', () => {
    const hold: OwnerCheckPersonHold = { ingredient_id: 'a', operation_id: 'a.pay', connection_name: 'acct', check_id: 'boss',
      name: 'The boss\'s yes', from: ['boss@acme.test'], within_hours: 24, action: 'run|s|a|pay|h', counterparty: [],
      details: [{ label: 'What', value: 'Pay out: a.pay, in A' }] };
    expect(new PreflightRequiredSignal('waits', { person_approval: hold }).person_approval).toEqual(hold);
    expect(new PreflightRequiredSignal('asks', { tool_slug: 'a.pay' }).person_approval).toBeUndefined();
  });
});

describe('D-410 ruling 16, part 5c-2 — the colleague\'s email, in words', () => {
  const ARGS = { bill_id: 'b1', payee: 'ana@payee.test', amount: 12_500, note: 'internal: pay before the audit' };
  const rows = (terms: readonly OpTermDeclaration[], args: Record<string, unknown> = ARGS) =>
    ownerCheckPersonActionRows({ terms, args, pack: 'Acme payouts', operation: 'acme-payouts.payout.create', connection: 'acme-payouts' });

  it('says what the action does, to whom, how much and for which record, from its terms alone', () => {
    expect(rows([PAY_OUT])).toEqual([
      { label: 'What', value: 'Pay out: acme-payouts.payout.create, in Acme payouts' },
      { label: 'To', value: 'ana@payee.test' },
      { label: 'Amount', value: '125.00 USD' },
      { label: 'For', value: 'bill b1' },
      { label: 'Account', value: 'acme-payouts' },
    ]);
    // An argument its terms do not name is never read into it.
    expect(JSON.stringify(rows([PAY_OUT]))).not.toContain('audit');
  });

  it('reads money exactly in its own unit and currency, and says nothing of an amount it cannot read', () => {
    const major: OpTermDeclaration = { ...PAY_OUT, measure: { kind: 'money_out', amount: { arg: 'amount' }, currency: { arg: 'currency' }, unit: 'major' } };
    expect(rows([major], { ...ARGS, amount: '1250', currency: 'jpy' })).toContainEqual({ label: 'Amount', value: '1250 JPY' });
    // More decimals than its currency has is not an amount of it, and no currency is no amount.
    expect(rows([major], { ...ARGS, amount: '12.345', currency: 'USD' }).map((row) => row.label)).not.toContain('Amount');
    expect(rows([major], { ...ARGS, amount: '12.34' }).map((row) => row.label)).not.toContain('Amount');
  });

  it('with no terms it still says what it is and where; a long value is cut', () => {
    expect(rows([])).toEqual([
      { label: 'What', value: 'An action: acme-payouts.payout.create, in Acme payouts' },
      { label: 'Account', value: 'acme-payouts' },
    ]);
    const long = rows([PAY_OUT], { ...ARGS, payee: 'x'.repeat(500) }).find((row) => row.label === 'To')!.value;
    expect(long).toHaveLength(200);
    expect(long.endsWith('…')).toBe(true);
  });

  it('its ask is told from the owner\'s by its id, and is answered by one of two options', () => {
    expect(isOwnerCheckPersonAskId('ask-person-1f2e')).toBe(true);
    for (const id of ['ask-deploy-42', 'ask-person-', 'person-ask-1f2e', 42]) expect(isOwnerCheckPersonAskId(id)).toBe(false);
    expect(OWNER_CHECK_PERSON_OPTIONS.map((option) => option.label)).toEqual(['Approve', 'Do not approve']);
  });
});
