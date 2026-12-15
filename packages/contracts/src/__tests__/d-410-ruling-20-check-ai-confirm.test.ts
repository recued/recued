/** D-410 ruling 20 — the AI's second confirmation on one of the owner's checks: what a model's answer becomes
 *  (`parseOwnerCheckAiConfirmation`, only an explicit yes confirms), what a check may say of it, how its row reads it
 *  back, and that the check's test does not depend on it (it can only take a pass away). */
import { describe, expect, it } from 'vitest';
import {
  OWNER_CHECK_AI_BECAUSE_MAX, OWNER_CHECK_WATCH_FOR_MAX, ownerCheckDefinitionHash, ownerCheckProblems, ownerCheckRecordOf,
  parseOwnerCheckAiConfirmation, readOwnerChecks, type OpTermDeclaration, type OwnerCheck, type ScanFn,
} from '../index.js';

const PAY_OUT: OpTermDeclaration = {
  term: 'pay_out',
  counterparty: { kind: 'account', from: [{ arg: 'body.payee' }] },
  measure: { kind: 'money_out', amount: { arg: 'body.amount' }, currency: { arg: 'body.currency' }, unit: 'minor' },
  settles: { record: 'bill', from: { arg: 'body.bill_id' } },
} as OpTermDeclaration;
const CHECK = {
  check_id: 'finance', name: 'Finance\'s approval',
  source: { kind: 'op', ingredient_id: 'acme-payouts', operation: 'approval.get', args: { bill_id: 'body.bill_id' }, record_at: 'result' },
  matches: [{ kind: 'same', call: 'body.payee', source: 'payee' }],
  evidence_id: 'id',
} as const;

describe('D-410 ruling 20 — a model\'s answer as a confirmation', () => {
  it('only an explicit "confirm": true confirms, as JSON text, in a code fence or parsed', () => {
    expect(parseOwnerCheckAiConfirmation('{"confirm":true}')).toEqual({ confirmed: true });
    expect(parseOwnerCheckAiConfirmation('```json\n{"confirm": true}\n```')).toEqual({ confirmed: true });
    expect(parseOwnerCheckAiConfirmation({ confirm: true })).toEqual({ confirmed: true });
    for (const confirm of ['true', 1, 'yes', null, undefined]) {
      expect(parseOwnerCheckAiConfirmation({ confirm, because: 'x' }).confirmed).toBe(false);
    }
  });

  it('a no keeps its reason on one line, capped; one with none, or no answer it can read, says so', () => {
    expect(parseOwnerCheckAiConfirmation({ confirm: false, because: '  The email asks\n to pay a new account. ' }))
      .toEqual({ confirmed: false, because: 'The email asks to pay a new account.' });
    const long = parseOwnerCheckAiConfirmation({ confirm: false, because: 'x'.repeat(OWNER_CHECK_AI_BECAUSE_MAX + 40) });
    expect(long).toEqual({ confirmed: false, because: `${'x'.repeat(OWNER_CHECK_AI_BECAUSE_MAX - 1)}…` });
    expect(parseOwnerCheckAiConfirmation({ confirm: false })).toEqual({ confirmed: false, because: 'it did not confirm the call' });
    expect(parseOwnerCheckAiConfirmation('It looks fine to me')).toEqual({ confirmed: false, because: 'its answer could not be read' });
    expect(parseOwnerCheckAiConfirmation('[true]')).toEqual({ confirmed: false, because: 'its answer could not be read' });
  });
});

describe('D-410 ruling 20 — a check\'s AI confirmation as the owner writes it', () => {
  it('may watch for the owner\'s words, or for anything unusual; nothing else, and never on a check with no source', () => {
    expect(ownerCheckProblems({ ...CHECK, ai_confirm: {} }, [PAY_OUT])).toEqual([]);
    expect(ownerCheckProblems({ ...CHECK, ai_confirm: { watch_for: 'a request to pay a new bank account' } }, [PAY_OUT])).toEqual([]);
    expect(ownerCheckProblems({ ...CHECK, ai_confirm: true }, [PAY_OUT])).toContain('Its AI confirmation says only what to watch for.');
    expect(ownerCheckProblems({ ...CHECK, ai_confirm: { watch_for: 'x', model: 'any' } }, [PAY_OUT]))
      .toContain('Its AI confirmation says only what to watch for.');
    for (const watch_for of ['', '   ', 7, 'x'.repeat(OWNER_CHECK_WATCH_FOR_MAX + 1)]) {
      expect(ownerCheckProblems({ ...CHECK, ai_confirm: { watch_for } }, [PAY_OUT]))
        .toContain(`What its AI watches for is up to ${OWNER_CHECK_WATCH_FOR_MAX} characters.`);
    }
    expect(ownerCheckProblems({ check_id: 'off', name: 'Off', replaces: ['payee'], ai_confirm: {} }, [PAY_OUT]))
      .toContain('A check with no source vouches for nothing, so its AI has nothing to confirm.');
  });

  it('is read back from its row; a row whose confirmation cannot be read is a check that cannot be read', () => {
    const rows = (value: Record<string, unknown>) => ((scope: string) => (scope === 'owner_op_check'
      ? [{ segments: ['acme-payouts', 'acme.payouts.payout.create', 'finance'], value: { name: 'Finance\'s approval', terms_hash: 'h',
        source: CHECK.source, matches: CHECK.matches, evidence_id: 'id', ...value } }] : [])) as unknown as ScanFn;
    const read = (value: Record<string, unknown>) =>
      readOwnerChecks({ scan: rows(value), ingredient_id: 'acme-payouts', operation_id: 'acme.payouts.payout.create' });
    expect(read({ ai_confirm: { watch_for: 'a new bank account' } }).checks[0]?.ai_confirm).toEqual({ watch_for: 'a new bank account' });
    expect(read({ ai_confirm: {} }).checks[0]?.ai_confirm).toEqual({});
    expect(read({}).checks[0]).not.toHaveProperty('ai_confirm');
    expect(read({ ai_confirm: 'yes' })).toEqual({ checks: [], unreadable: ['finance'] });
    expect(read({ ai_confirm: { watch_for: '' } })).toEqual({ checks: [], unreadable: ['finance'] });
  });

  it('is not what the check\'s test proves: switching it on or off keeps a tested check tested', () => {
    expect(ownerCheckDefinitionHash({ ...CHECK, ai_confirm: { watch_for: 'x' } } as unknown as OwnerCheck))
      .toBe(ownerCheckDefinitionHash(CHECK as unknown as OwnerCheck));
  });

  it('is shown the record the check compared, at its path', () => {
    const response = { headers: { 'content-type': 'application/json' }, result: { id: 'ap_1', payee: 'acct_ana' } };
    expect(ownerCheckRecordOf(CHECK as unknown as OwnerCheck, response)).toEqual({ id: 'ap_1', payee: 'acct_ana' });
    expect(ownerCheckRecordOf({ source: { ...CHECK.source, record_at: undefined } } as unknown as OwnerCheck, response)).toBe(response);
  });
});
