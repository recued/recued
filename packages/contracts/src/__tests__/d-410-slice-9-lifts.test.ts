/** D-410 slice 9 — the owner's two lifts, decided purely (§3.4, 9; §3.6; ruling 11): which ops take them, what each opens
 *  for one payout, when a lift holds, and the words the owner confirms. The gate's own reads are tested at the gate. */
import { describe, expect, it } from 'vitest';
import {
  decidePayoutLift, opLiftChecksOf, opLiftTermsHash, opLiftUnavailable, opLiftWords, ownerLiftHolds,
  RECUED_VENDOR_OP_DECLARATIONS,
  type OpTermDeclaration, type PayoutLiftCall, type PayoutLiftFacts,
} from '../index.js';

/** A payout that reads the bill it pays before it acts. */
const PAY_BILL: OpTermDeclaration = {
  term: 'pay_out',
  counterparty: { kind: 'account', from: [{ arg: 'payee' }] },
  measure: { kind: 'money_out', amount: { arg: 'amount' }, currency: { code: 'USD' }, unit: 'minor' },
  settles: {
    record: 'bill', from: { arg: 'bill_id' },
    read: { op: 'bill.get', args: { id: 'bill_id' }, fields: { counterparty: 'payee', due: 'due', state: 'status' },
      due_unit: 'minor', currency_code: 'USD', done: ['paid'] },
  },
};
const STRIPE_TRANSFER = RECUED_VENDOR_OP_DECLARATIONS['recued-core/stripe-connect-platform.stripe_api.post_transfers']!;
const WISE_FUND = RECUED_VENDOR_OP_DECLARATIONS['recued-core/wise-transfers.transfer.transfer_fund']!;
const DEEL_SUBMIT = RECUED_VENDOR_OP_DECLARATIONS['recued-core/deel-global-payroll.on_demand_payroll.submit_on_demand_payroll']!;

const KNOWN: PayoutLiftFacts = {
  approved_at: 1_000, differs_since: false, settings_changed_since: false, settings_changed_by_owner_only: false,
  payee: { day: 0n, month: 30_000n, approved_day: 20_000n, approved_month: 50_000n },
};
const call = (over: Partial<PayoutLiftCall> = {}): PayoutLiftCall => ({
  term: 'pay_out', record: 'bill', amount_minor: 12_500n, currency: 'USD', payee_key: 'acct_ana',
  record_checked: true, record_from_unwatched_run: false, facts: KNOWN, ...over,
});

describe('D-410 slice 9 — which ops take a lift, and how far', () => {
  it('a payout that reads its bill takes both lifts, on evidence or on the owner\'s word', () => {
    expect(opLiftChecksOf([PAY_BILL])).toEqual({ checks: { term: 'pay_out', record: 'bill', namesPayee: true, readsRecord: true } });
    for (const level of ['known', 'vouched'] as const) {
      for (const on of ['evidence', 'owner_word'] as const) expect(opLiftUnavailable([PAY_BILL], level, on)).toBeUndefined();
    }
    // Wise's funding reads the transfer it funds: the same.
    expect(opLiftUnavailable(WISE_FUND, 'vouched', 'evidence')).toBeUndefined();
  });

  it('a payout that reads no record takes only the first lift, and only on the owner\'s word', () => {
    expect(opLiftUnavailable(STRIPE_TRANSFER, 'known', 'owner_word')).toBeUndefined();
    expect(opLiftUnavailable(STRIPE_TRANSFER, 'vouched', 'owner_word')).toMatchObject({ cause: 'nothing_vouches' });
    expect(opLiftUnavailable(STRIPE_TRANSFER, 'known', 'evidence')).toMatchObject({ cause: 'nothing_to_prove' });
  });

  it('a payout whose pack names no payee or amount takes none: nothing about it can be known', () => {
    expect(opLiftUnavailable(DEEL_SUBMIT, 'known', 'owner_word')).toMatchObject({ cause: 'names_no_payee' });
  });

  it('what does not ask every time, Buy, Decide about a person and the terms not built yet are refused, in words', () => {
    const term = (t: OpTermDeclaration['term']): OpTermDeclaration[] => [{ term: t }];
    expect(opLiftUnavailable(term('change_record'), 'known', 'owner_word')).toMatchObject({ cause: 'nothing_asks' });
    expect(opLiftUnavailable(term('buy'), 'known', 'owner_word')).toMatchObject({ cause: 'budget' });
    expect(opLiftUnavailable(term('decide_about_person'), 'known', 'owner_word')).toMatchObject({ cause: 'never_lifted' });
    expect(opLiftUnavailable(term('change_access'), 'known', 'owner_word'))
      .toMatchObject({ cause: 'not_yet', words: 'Change access cannot be lifted yet: it asks every time.' });
    // An op that also asks for a term no lift opens cannot be lifted for its payout alone (§3.4, 4).
    expect(opLiftUnavailable([PAY_BILL, { term: 'change_payment_settings' }], 'known', 'owner_word'))
      .toMatchObject({ cause: 'not_yet' });
  });
});

describe('D-410 slice 9 — whether a lift holds', () => {
  const lift = { level: 'known', on: 'owner_word', terms_hash: opLiftTermsHash([PAY_BILL]) } as const;

  it('holds for the declaration it was chosen for; a changed one is a new declaration the owner has not lifted', () => {
    expect(ownerLiftHolds(lift, { terms_hash: opLiftTermsHash([PAY_BILL]), proven: false })).toEqual({ holds: true, on: 'owner_word' });
    const changed = opLiftTermsHash([{ ...PAY_BILL, measure: { ...PAY_BILL.measure!, unit: 'major' } }]);
    expect(changed).not.toBe(lift.terms_hash);
    expect(ownerLiftHolds(lift, { terms_hash: changed, proven: false })).toMatchObject({ holds: false });
  });

  it('a lift chosen on evidence holds only while proven; an action runs on evidence whenever the op is proven', () => {
    const onEvidence = { ...lift, on: 'evidence' } as const;
    expect(ownerLiftHolds(onEvidence, { terms_hash: lift.terms_hash, proven: false })).toMatchObject({ holds: false });
    expect(ownerLiftHolds(onEvidence, { terms_hash: lift.terms_hash, proven: true })).toEqual({ holds: true, on: 'evidence' });
    expect(ownerLiftHolds(lift, { terms_hash: lift.terms_hash, proven: true })).toEqual({ holds: true, on: 'evidence' });
  });
});

describe('D-410 slice 9 — what a lift opens for one payout', () => {
  it('the first lift opens a payee the owner approved before, unchanged, within the most they approved', () => {
    expect(decidePayoutLift('known', call())).toMatchObject({ opens: true, as: 'known' });
  });

  it('the first lift leaves a new payee asking; the second opens one the bill names, read just now', () => {
    const fresh = call({ facts: { ...KNOWN, approved_at: undefined } });
    expect(decidePayoutLift('known', fresh)).toEqual({ opens: false, because: 'a payee you have not approved a payout to' });
    expect(decidePayoutLift('vouched', fresh)).toMatchObject({ opens: true, as: 'vouched' });
    // Nothing read from the vendor vouches for nobody.
    expect(decidePayoutLift('vouched', { ...fresh, record_checked: false })).toMatchObject({ opens: false });
  });

  it('past the most the owner approved, over a day or over 30 days, the first lift asks and says by how much', () => {
    const day = decidePayoutLift('known', call({ facts: { ...KNOWN, payee: { ...KNOWN.payee, day: 10_000n } } }));
    expect(day).toEqual({ opens: false, because: 'this payee would be paid 225.00 USD over a day and 425.00 USD over 30 days '
      + 'with this, past the most you approved, 200.00 USD and 500.00 USD' });
    const month = decidePayoutLift('known', call({ facts: { ...KNOWN, payee: { ...KNOWN.payee, month: 40_000n } } }));
    expect(month.opens).toBe(false);
    // The second lift lets the bill vouch for its own amount.
    expect(decidePayoutLift('vouched', call({ facts: { ...KNOWN, payee: { ...KNOWN.payee, day: 10_000n } } })))
      .toMatchObject({ opens: true, as: 'vouched' });
  });

  it('inside an AI automation, the automation\'s sums must be within the most the owner approved of it too', () => {
    const automation = { day: 0n, month: 0n, approved_day: 10_000n, approved_month: 10_000n };
    expect(decidePayoutLift('known', call({ facts: { ...KNOWN, automation } })))
      .toMatchObject({ opens: false, because: expect.stringContaining('this automation would pay') });
    // An automation the owner never approved a payout of has no most: it asks.
    expect(decidePayoutLift('known', call({ facts: { ...KNOWN, automation: { day: 0n, month: 0n } } }))).toMatchObject({ opens: false });
    expect(decidePayoutLift('known', call({ facts: { ...KNOWN, automation: { ...automation, approved_day: 20_000n, approved_month: 20_000n } } })))
      .toMatchObject({ opens: true });
  });

  it('a payout that read back different, or payment settings changed, ask again until the owner approves one', () => {
    const differs = call({ facts: { ...KNOWN, differs_since: true } });
    expect(decidePayoutLift('known', differs)).toMatchObject({ opens: false, because: expect.stringContaining('read back different') });
    expect(decidePayoutLift('vouched', differs)).toMatchObject({ opens: false });
    const byOwner = call({ facts: { ...KNOWN, settings_changed_since: true, settings_changed_by_owner_only: true } });
    expect(decidePayoutLift('known', byOwner)).toMatchObject({ opens: false, because: expect.stringContaining('payment settings changed') });
    // Details the owner changed vouch, on the second lift; a change anyone else made does not.
    expect(decidePayoutLift('vouched', byOwner)).toMatchObject({ opens: true, as: 'vouched' });
    expect(decidePayoutLift('vouched', call({ facts: { ...KNOWN, settings_changed_since: true } })))
      .toMatchObject({ opens: false, because: 'this payee\'s payment settings changed, and not by you' });
  });

  it('a record a run nobody watched made or changed vouches for nothing, on either lift', () => {
    for (const level of ['known', 'vouched'] as const) {
      expect(decidePayoutLift(level, call({ record_from_unwatched_run: true })))
        .toEqual({ opens: false, because: 'its bill was made or changed by a run nobody watched' });
    }
  });

  it('opens nothing it cannot read: no payee or amount, or a ledger that did not answer', () => {
    expect(decidePayoutLift('vouched', call({ payee_key: undefined }))).toMatchObject({ opens: false });
    expect(decidePayoutLift('vouched', call({ amount_minor: undefined }))).toMatchObject({ opens: false });
    expect(decidePayoutLift('vouched', call({ facts: undefined })))
      .toEqual({ opens: false, because: 'Recued could not read its own payouts' });
  });

  it('a refund reads as a refund: its customer, its charge', () => {
    const refund = call({ term: 'refund', record: 'charge', facts: { ...KNOWN, approved_at: undefined } });
    expect(decidePayoutLift('known', refund)).toEqual({ opens: false, because: 'a customer you have not approved a refund to' });
    expect(decidePayoutLift('vouched', refund))
      .toEqual({ opens: true, as: 'vouched', because: 'its charge, read from the vendor, names this customer' });
  });
});

describe('D-410 slice 9 — the strongest warning, in words', () => {
  const checks = (terms: readonly OpTermDeclaration[]) => {
    const found = opLiftChecksOf(terms);
    if (!('checks' in found)) throw new Error('no checks');
    return found.checks;
  };

  it('says what the first lift opens, that a new payee still asks, what may then run it, and that it is the owner\'s word', () => {
    const words = opLiftWords({ checks: checks([PAY_BILL]), level: 'known', on: 'owner_word' });
    expect(words).toMatch(/^Pay out asks you every time\. Lifted for what is known, a payout stops asking every time/);
    expect(words).toContain('its bill was not made or changed by a run nobody watched');
    expect(words).toContain('A new payee still asks every time.');
    expect(words).toContain('a learned rule, a pre-approval or a grant may run it without you');
    expect(words).toContain('Its checks are not proven against the vendor yet, so this lift holds on your word.');
  });

  it('the second lift names who can then be paid; one that reads no record says nothing checks it', () => {
    const vouched = opLiftWords({ checks: checks([PAY_BILL]), level: 'vouched', on: 'evidence' });
    expect(vouched).toContain('anyone who can put a bill in your account can then be paid what it says');
    expect(vouched).toContain('if a payout reads back different, it stops until they are proven again');
    const stripe = opLiftWords({ checks: checks(STRIPE_TRANSFER), level: 'known', on: 'owner_word' });
    expect(stripe).toContain('Nothing checks its payouts against an order, so this lift holds on your word');
    expect(stripe).not.toContain('was not made or changed by a run nobody watched');
  });
});
