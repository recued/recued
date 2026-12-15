/** D-410 slice 9, part 2 — an op's proof (§3.4, 10; §3.6; ruling 11).
 *
 *  A declaration counts as proof only once its test has refused the calls it must refuse: the wrong payee, more than is
 *  due, a second payout of one record, someone else's, a record that does not exist. A check that has never refused
 *  anything proves nothing. The test reads one record through the pack's own Settles read, as the gate does; the owner
 *  says what they see at the vendor for it (its payee, what is still due, in what), which is the call it must let
 *  through; and each wrong call is tried against it with the gate's own comparisons (`proveOpTerm`), with one more:
 *  one smallest unit over what the owner says is due. Reading moves no money, so the record may be the vendor's
 *  sandbox or the owner's own account.
 *
 *  An op is proven while its proof stands: kept for the terms it was proven for, and not withdrawn. A payout that reads
 *  back different from what was checked withdraws it (§3.6: "the mapping or the vendor has changed"), until its test
 *  passes again. A lift chosen on evidence holds only while it stands (`ownerLiftHolds`). */
import type { OpTermDeclaration } from './op-terms.js';
import {
  asCurrencyCode, checkCallAgainstRecord, currencyExponent, proveOpTerm, sameRoleValue, toMinorUnits, valueAtPath,
  type OpTermProof, type OpTermProofCase,
} from './op-term-checks.js';
import { payoutTermsOf } from './payout-ledger.js';

/** What the owner read at the vendor, for the one record the test reads: whom it pays and what is still due on it. The
 *  test is only as good as this: a call built from the declaration's own reading of the record would agree with a
 *  mapping pointed at the wrong field, so the call the record allows is the owner's, and the declaration must agree. */
export interface StatedRecord {
  readonly id: string;
  /** The payee as the vendor shows it: an account id, an address. */
  readonly payee: string;
  /** What is still due on it, in whole units of its currency, as the vendor shows it ("125.00"). */
  readonly due: string;
  /** ISO 4217. */
  readonly currency: string;
}

const inCallUnit = (minor: bigint, unit: 'minor' | 'major', currency: string): number | string => {
  if (unit === 'minor') return Number(minor);
  const exponent = currencyExponent(currency);
  const scale = 10n ** BigInt(exponent);
  return `${minor / scale}${exponent > 0 ? `.${(minor % scale).toString().padStart(exponent, '0')}` : ''}`;
};

/** The call a declaration must let through for this record, from what the owner read at the vendor, and the same call
 *  one smallest unit over what is due, which it must refuse. `disagrees` when the declaration reads the record
 *  differently from the owner (its payee, amount or currency); `cannot` when it cannot be tried this way. */
export const proofCaseFromStatement = (
  declaration: OpTermDeclaration, record: unknown, stated: StatedRecord,
): { readonly good: OpTermProofCase; readonly over?: Readonly<Record<string, unknown>> } | { readonly cannot: string }
  | { readonly disagrees: string } => {
  const read = declaration.settles?.read;
  if (read === undefined || declaration.settles === undefined) return { cannot: 'it reads no record before it acts' };
  const settlesFrom = declaration.settles.from;
  if (!('arg' in settlesFrom)) return { cannot: 'what it settles is not named by the call' };
  const currency = asCurrencyCode(stated.currency);
  if (currency === undefined) return { cannot: `${stated.currency} is not a currency Recued knows` };
  const due = toMinorUnits(stated.due, 'major', currency);
  if (due === undefined || due <= 0n) return { cannot: `${stated.due} is not an amount still due` };
  // Roles the call does not carry come from its Prepared elsewhere read: tried only when that read is the Settles read
  // itself, so the one record the test read stands for both.
  const prepared = declaration.prepared_elsewhere === undefined ? undefined
    : declaration.prepared_elsewhere.op === read.op ? record : null;
  if (prepared === null) return { cannot: 'it reads its payee or amount from another record than the one it settles' };
  const args: Record<string, unknown> = { [settlesFrom.arg]: stated.id };
  const counterparty = declaration.counterparty?.from?.[0];
  if (counterparty !== undefined) {
    if ('arg' in counterparty) args[counterparty.arg] = stated.payee;
    else if (!sameRoleValue(valueAtPath(prepared, counterparty.read), stated.payee)) {
      return { disagrees: `its pack reads the payee as ${String(valueAtPath(prepared, counterparty.read))}, and you see ${stated.payee}` };
    }
  }
  const measure = declaration.measure;
  let over: Record<string, unknown> | undefined;
  if (measure?.amount !== undefined && measure.unit !== undefined) {
    if ('arg' in measure.amount) {
      args[measure.amount.arg] = inCallUnit(due, measure.unit, currency);
      over = { [measure.amount.arg]: inCallUnit(due + 1n, measure.unit, currency) };
    } else if (toMinorUnits(valueAtPath(prepared, measure.amount.read), measure.unit, currency) !== due) {
      return { disagrees: `its pack reads the amount as ${String(valueAtPath(prepared, measure.amount.read))}, and you see ${stated.due}` };
    }
  }
  const currencySource = measure?.currency;
  if (currencySource !== undefined) {
    const theirs = 'code' in currencySource ? asCurrencyCode(currencySource.code)
      : 'arg' in currencySource ? currency : asCurrencyCode(valueAtPath(prepared, currencySource.read));
    if ('arg' in currencySource) args[currencySource.arg] = currency;
    else if (theirs !== currency) return { disagrees: `its pack reads the currency as ${String(theirs)}, and you see ${currency}` };
  }
  const good: OpTermProofCase = { args, record, ...(prepared !== undefined ? { prepared } : {}) };
  return { good, ...(over !== undefined ? { over: { ...args, ...over } } : {}) };
};

/** One payout term's test, against the record read for it. */
export interface OpTermProofResult {
  readonly term: OpTermDeclaration['term'];
  readonly proof?: OpTermProof;
  /** One smallest unit over what the owner says is due: refused, as it must be, or let through. */
  readonly over_due?: 'refused' | 'let_through';
  /** Why it could not be tried, or where it reads the record differently from the owner. */
  readonly cannot?: string;
  readonly disagrees?: string;
}

/** Try every payout term of an op against the record read for it: proven only when each term is. */
export const proveOpTerms = (
  terms: readonly OpTermDeclaration[] | undefined, readRecord: (declaration: OpTermDeclaration) => unknown, stated: StatedRecord,
): { readonly proven: boolean; readonly results: readonly OpTermProofResult[] } => {
  const results = payoutTermsOf(terms).map((declaration): OpTermProofResult => {
    const record = readRecord(declaration);
    const built = proofCaseFromStatement(declaration, record, stated);
    if ('cannot' in built) return { term: declaration.term, cannot: built.cannot };
    if ('disagrees' in built) return { term: declaration.term, disagrees: built.disagrees };
    const proof = proveOpTerm(declaration, built.good);
    if (built.over === undefined) return { term: declaration.term, proof };
    const over = checkCallAgainstRecord({ declaration, args: built.over, settled: { found: true, record },
      ...(built.good.prepared !== undefined ? { prepared: built.good.prepared } : {}) });
    return { term: declaration.term, proof, over_due: over === undefined ? 'let_through' : 'refused' };
  });
  return {
    proven: results.length > 0
      && results.every((result) => result.proof?.proven === true && result.over_due !== 'let_through'),
    results,
  };
};

/** An op's proof as the host keeps it. */
export interface StoredOpProof {
  readonly ingredient_id: string;
  readonly operation_id: string;
  /** The op's terms it was proven for (`opLiftTermsHash`). */
  readonly terms_hash: string;
  readonly proven: boolean;
  readonly at: number;
  /** The record it was tried against, and where. */
  readonly connection: string;
  readonly record_id: string;
  readonly results: readonly OpTermProofResult[];
  /** Withdrawn: a payout read back different from what was checked. */
  readonly withdrawn_at?: number;
  readonly withdrawn_because?: string;
}

/** Does this proof stand for the op's terms as they are now? */
export const opProofStands = (stored: StoredOpProof | undefined, terms_hash: string): boolean =>
  stored !== undefined && stored.proven && stored.terms_hash === terms_hash && stored.withdrawn_at === undefined;
