/** D-410 ruling 21 — the owner's fallback chains (`ownerCheckChains`, `ownerCheckChainProblems`,
 *  `ownerCheckFallsThrough`): a check that finds nothing tries the next; evidence that does not vouch ends the chain; a
 *  colleague is asked last; a chain Recued cannot read is refused when written and refuses when read. */
import { describe, expect, it } from 'vitest';
import {
  OWNER_CHECK_CHAIN_MAX, ownerCheckChainProblems, ownerCheckChains, ownerCheckFallsThrough, ownerCheckProblems,
  readOwnerChecks, type OpTermDeclaration, type OwnerCheckInput, type OwnerCheckVerdict, type ScanFn,
} from '../index.js';

const op = (check_id: string, extra: Partial<OwnerCheckInput> = {}): OwnerCheckInput => ({
  check_id, name: check_id.toUpperCase(),
  source: { kind: 'op', ingredient_id: 'acme-erp', operation: 'approval.get', args: { bill_id: 'body.bill_id' } },
  matches: [{ kind: 'same', call: 'body.payee', source: 'payee' }], evidence_id: 'id', ...extra,
});
const person = (check_id: string, extra: Partial<OwnerCheckInput> = {}): OwnerCheckInput => ({
  check_id, name: check_id.toUpperCase(), source: { kind: 'person', from: [`${check_id}@acme.test`] }, ...extra,
});
const ids = (chains: readonly OwnerCheckInput[][]): string[][] => chains.map((chain) => chain.map((check) => check.check_id));

describe('D-410 ruling 21 — checks as fallback chains', () => {
  it('each check no other falls back to heads a chain; a colleague is tried last, whatever the order written', () => {
    const { chains, broken } = ownerCheckChains([
      person('cfo', { fallback: 'erp' }), op('erp', { fallback: 'sheet' }), op('sheet'), op('budget'),
    ]);
    expect(broken).toEqual([]);
    expect(ids(chains)).toEqual([['erp', 'sheet', 'cfo'], ['budget']]);
  });

  it('a chain Recued cannot read is broken, every check of it, and the other chains stand', () => {
    const broke = (checks: OwnerCheckInput[]) => ownerCheckChains(checks).broken;
    expect(broke([op('a', { fallback: 'nope' }), op('b')])).toEqual(['a']);
    expect(broke([op('a', { fallback: 'b' }), op('b', { fallback: 'a' }), op('c')])).toEqual(['a', 'b']);
    expect(broke([op('a', { fallback: 'c' }), op('b', { fallback: 'c' }), op('c')])).toEqual(['a', 'b', 'c']);
    expect(broke([person('x', { fallback: 'y' }), person('y')])).toEqual(['x', 'y']);
    expect(broke([op('a', { fallback: 'off' }), { check_id: 'off', name: 'Off', replaces: ['payee'] }])).toEqual(['a', 'off']);
    expect(broke([op('a', { replaces: ['payee'], fallback: 'b' }), op('b')])).toEqual(['a', 'b']);
    const long = Array.from({ length: OWNER_CHECK_CHAIN_MAX + 1 }, (_, i) =>
      op(`c${i}`, i < OWNER_CHECK_CHAIN_MAX ? { fallback: `c${i + 1}` } : {}));
    // Every check of it, the one past the most included.
    expect(broke(long)).toHaveLength(OWNER_CHECK_CHAIN_MAX + 1);
    expect(broke(long.slice(1))).toEqual([]);
    expect(ids(ownerCheckChains([op('a', { fallback: 'nope' }), op('b')]).chains)).toEqual([['b']]);
  });

  it('says, when written, why the chains would not stand', () => {
    expect(ownerCheckChainProblems([op('a', { fallback: 'nope' })])).toEqual(['"A" falls back to a check this action does not have.']);
    expect(ownerCheckChainProblems([op('a', { fallback: 'c' }), op('b', { fallback: 'c' }), op('c')]))
      .toEqual(['"C" can be the fallback of one check only: "A" and "B" both name it.']);
    expect(ownerCheckChainProblems([op('a', { fallback: 'b' }), op('b', { fallback: 'a' })])).toEqual(['Its fallbacks come back around to it.']);
    expect(ownerCheckChainProblems([person('x', { fallback: 'y' }), person('y')]))
      .toEqual(['A chain asks at most one colleague: name several people in that one check instead.']);
    expect(ownerCheckChainProblems([op('a', { fallback: 'off' }), { check_id: 'off', name: 'Off', replaces: ['payee'] }]))
      .toEqual(['"Off" reads nothing, so it can be in no chain.']);
    expect(ownerCheckChainProblems([op('a', { replaces: ['payee'], fallback: 'b' }), op('b')]))
      .toEqual(['Every check in a chain stands in for the same of Recued\'s checks, or one that does not would let through '
        + 'what it does not compare.']);
    const long = Array.from({ length: OWNER_CHECK_CHAIN_MAX + 1 }, (_, i) =>
      op(`c${i}`, i < OWNER_CHECK_CHAIN_MAX ? { fallback: `c${i + 1}` } : {}));
    expect(ownerCheckChainProblems(long)).toEqual([`A chain is at most ${OWNER_CHECK_CHAIN_MAX} checks.`]);
    expect(ownerCheckChainProblems([op('a', { fallback: 'b' }), op('b'), person('cfo')])).toEqual([]);
  });

  it('only nothing found, or nothing read, falls through; evidence there that does not vouch ends the chain', () => {
    const failed = (why: Extract<OwnerCheckVerdict, { passed: false }>['why']): OwnerCheckVerdict =>
      ({ passed: false, why, says: '', fix: '' });
    for (const why of ['missing', 'unreadable', 'no_ledger'] as const) expect(ownerCheckFallsThrough(failed(why))).toBe(true);
    for (const why of ['mismatch', 'used', 'made_by_run', 'cannot', 'no_evidence_id', 'declined', 'expired', 'cannot_ask', 'withdrawn'] as const) {
      expect(ownerCheckFallsThrough(failed(why))).toBe(false);
    }
    expect(ownerCheckFallsThrough({ passed: true })).toBe(false);
  });
});

describe('D-410 ruling 21 — a check\'s fallback as the owner writes it, and as its row reads it', () => {
  const PAY_OUT = { term: 'pay_out', counterparty: { kind: 'account', from: [{ arg: 'body.payee' }] } } as unknown as OpTermDeclaration;
  it('names another check by its id; never itself, and never from a check that reads nothing', () => {
    expect(ownerCheckProblems(op('a', { fallback: 'b' }), [PAY_OUT])).toEqual([]);
    expect(ownerCheckProblems(op('a', { fallback: 'B!' }), [PAY_OUT])).toContain('Its fallback names a check by its id.');
    expect(ownerCheckProblems(op('a', { fallback: 'a' }), [PAY_OUT])).toContain('It cannot fall back to itself.');
    expect(ownerCheckProblems({ check_id: 'off', name: 'Off', replaces: ['payee'], fallback: 'b' }, [PAY_OUT]))
      .toContain('A check with no source reads nothing, so it falls back to nothing.');
  });

  it('is read back from its row; one that is no check\'s id makes the check unreadable', () => {
    const rows = (fallback: unknown) => ((scope: string) => (scope === 'owner_op_check'
      ? [{ segments: ['acme', 'acme.pay', 'a'], value: { name: 'A', terms_hash: 'h', source: op('a').source, matches: op('a').matches,
        evidence_id: 'id', ...(fallback !== undefined ? { fallback } : {}) } }] : [])) as unknown as ScanFn;
    const read = (fallback: unknown) => readOwnerChecks({ scan: rows(fallback), ingredient_id: 'acme', operation_id: 'acme.pay' });
    expect(read('b').checks[0]?.fallback).toBe('b');
    expect(read(undefined).checks[0]).not.toHaveProperty('fallback');
    expect(read('a')).toEqual({ checks: [], unreadable: ['a'] });
    expect(read(7)).toEqual({ checks: [], unreadable: ['a'] });
  });
});
