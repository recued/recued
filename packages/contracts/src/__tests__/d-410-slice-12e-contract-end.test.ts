/** D-410 slice 12e, its fourth part (the owner: "do (a)") — a contract's end is Accept or sign (ruling 34), and only a
 *  call that ends the tenancy is: Rental Book changes a contract with one op, its rent and its end alike, and Accept or
 *  sign asks every time everywhere, so declared on the whole op it would ask for every change. A declaration of Recued's
 *  own may name the calls it holds for (`when_any`): the gate decides a call by those that hold for it (`termsForCall`),
 *  a step read before its run by those that may (`termsAStepMayCall`); a pack may declare none. */
import { describe, expect, it } from 'vitest';

import {
  RECUED_BOOKING_OP_DECLARATIONS, RECUED_COMMENT_OP_DECLARATIONS, RECUED_RECORDS_OP_DECLARATIONS,
  RECUED_VENDOR_OP_DECLARATIONS, opTermDeclarationIssues, opTermsVerdict, operationTermsOf,
  resolveCatalogOperationPolicy, termsAStepMayCall, termsForCall, tripwireAnswered, type IngredientManifest,
  type OpTermDeclaration, type OperationSpec,
} from '../index.js';

const KEY = 'rental_contract.update';
const SPEC = { operation_id: `recued-core/rental-book-records.${KEY}`, risk_tier: 'write', approval: 'never' } as OperationSpec;
/** Rental Book's contract update as installed: Recued's Records store, so the gate reads Recued's own declaration. */
const RENTAL_BOOK = {
  slug: 'rental-book-records', operations: { [KEY]: SPEC },
  surfaces: { records: { executes: { [KEY]: { kind: 'core.records', action: 'update', entity: 'rental_contract',
    owner: { publisher: 'recued-core', pack_slug: 'rental-book' } } } } },
} as unknown as IngredientManifest;
const DECLARED = operationTermsOf(RENTAL_BOOK, KEY);

// The calls Rental Book's own recipes make, as the gate has them: `end-tenancy` and `set-contract-rent`.
const ENDS = { id: 'c_1', expected_version: 7, expected_revision: 3, set: { status: 'ended', end_date: '2026-12-31', note: '' } };
const RENT = { id: 'c_1', expected_version: 7, expected_revision: 3, set: { rent: '975.00' } };
const termsOf = (args: unknown): string[] => (termsForCall(DECLARED, args) ?? []).map((declaration) => declaration.term);

describe('D-410 slice 12e, its fourth part — Rental Book\'s contract update, decided by its call', () => {
  it('declares a contract\'s end Accept or sign beside its rent Change what\'s owed, read as the gate reads the op', () => {
    expect(DECLARED).toBe(RECUED_RECORDS_OP_DECLARATIONS['recued-core/rental-book:rental_contract.update']);
    expect(DECLARED?.map((declaration) => declaration.term)).toEqual(['change_owed', 'accept_or_sign']);
  });

  it('a call that ends the tenancy is Accept or sign, which asks every time; one that changes its rent is not', () => {
    expect(termsOf(ENDS)).toEqual(['change_owed', 'accept_or_sign']);
    expect(opTermsVerdict(termsForCall(DECLARED, ENDS))).toMatchObject({ term: 'accept_or_sign', asksEveryTime: 'accept_or_sign' });
    expect(termsOf(RENT)).toEqual(['change_owed']);
    const rent = opTermsVerdict(termsForCall(DECLARED, RENT));
    expect(rent).toMatchObject({ term: 'change_owed', rank: 5 });
    expect(rent?.asksEveryTime).toBeUndefined();
  });

  it('ends it: a status but active, or its end date set, to anything; a note, its rent, or active again do not', () => {
    const ends = (set: Record<string, unknown>): boolean => termsOf({ id: 'c_1', set }).includes('accept_or_sign');
    expect(ends({ status: 'ended' })).toBe(true);
    expect(ends({ status: 'terminated' })).toBe(true);
    // Not Rental Book's word for a live tenancy, so taken at its worst: Rental Book charges only `active`.
    expect(ends({ status: 'Active' })).toBe(true);
    expect(ends({ end_date: '2027-06-30' })).toBe(true);
    expect(ends({ end_date: null })).toBe(true);
    expect(ends({ end_date: '' })).toBe(true);
    expect(ends({ status: 'active' })).toBe(false);
    expect(ends({ note: 'Keys returned' })).toBe(false);
    expect(ends({ rent: '1000.00', note: 'From January' })).toBe(false);
    expect(termsOf({ id: 'c_1' })).toEqual(['change_owed']);
  });

  it('an op that names no condition keeps its own list, and an op with none keeps none', () => {
    const own: OpTermDeclaration[] = [{ term: 'change_record', record: { from: [{ arg: 'id' }] } }];
    expect(termsForCall(own, ENDS)).toBe(own);
    expect(termsAStepMayCall(own, { set: '{{step.changes}}' })).toBe(own);
    expect(termsForCall(undefined, ENDS)).toBeUndefined();
    expect(termsAStepMayCall(undefined, ENDS)).toBeUndefined();
  });
});

describe('D-410 slice 12e, its fourth part — a step read before its run: what it may call', () => {
  const mayOf = (args: unknown): string[] => (termsAStepMayCall(DECLARED, args) ?? []).map((declaration) => declaration.term);

  it('`end-tenancy`\'s step may end it, `set-contract-rent`\'s cannot, as the recipes write them', () => {
    expect(mayOf({ id: '{{step.id_in}}', set: { status: 'ended', end_date: '{{step.end_date}}', note: '{{step.note}}' } }))
      .toEqual(['change_owed', 'accept_or_sign']);
    expect(mayOf({ id: '{{step.id_in}}', set: { rent: '{{step.rent}}' } })).toEqual(['change_owed']);
    expect(mayOf({ id: 'c_1', set: { status: 'active' } })).toEqual(['change_owed']);
  });

  it('a template on the way to its argument, or in it, may end it, so what is read ahead never asks less than the gate', () => {
    expect(mayOf({ id: 'c_1', set: '{{step.changes}}' })).toContain('accept_or_sign');
    expect(mayOf({ id: 'c_1', set: { status: '{{step.status}}' } })).toContain('accept_or_sign');
    expect(mayOf('{{step.args}}')).toContain('accept_or_sign');
    // Arguments not known: every term.
    expect(mayOf(undefined)).toEqual(['change_owed', 'accept_or_sign']);
  });
});

describe('D-410 slice 12e, its fourth part — where the gate and its predictors meet', () => {
  const resolution = (operation_terms: readonly OpTermDeclaration[] | undefined) => resolveCatalogOperationPolicy({
    operations: { [KEY]: SPEC }, operation_id: KEY,
    profile: { catalog_slug: 'rental-book-records', allowed_operations: [KEY] }, catalog_slug: 'rental-book-records',
    ceiling: 'admin', ...(operation_terms !== undefined ? { operation_terms } : {}),
  });

  it('the resolver asks every time for a call that ends the tenancy, at the owner\'s own ceiling; a rent change as before', () => {
    expect(resolution(termsForCall(DECLARED, ENDS))).toMatchObject({
      verdict: 'ask', authorization_provenance: { lift_reason: 'term_accept_or_sign' } });
    const rent = resolution(termsForCall(DECLARED, RENT));
    expect(rent.authorization_provenance.lift_reason).toBeUndefined();
    expect(rent.verdict).toBe(resolution([DECLARED![0]!]).verdict);
    // Read with every term, as what reads the op without a call does: at its worst.
    expect(resolution(DECLARED).authorization_provenance.lift_reason).toBe('term_accept_or_sign');
  });

  it('a term that holds only for some calls answers no tripwire: a flag stands on the op, not on one call', () => {
    const measure = { kind: 'money_in', amount: { arg: 'amount' }, unit: 'major' } as const;
    expect(tripwireAnswered([{ term: 'change_owed', measure, when_any: [{ arg: 'amount' }] }])).toBe(false);
    expect(tripwireAnswered([{ term: 'change_owed', measure }])).toBe(true);
  });

  it('a pack may not name the calls a term holds for: its terms hold for every call', () => {
    const issues = opTermDeclarationIssues([{
      term: 'accept_or_sign', counterparty: { kind: 'person', from: [{ arg: 'id' }] }, record: { from: [{ arg: 'id' }] },
      when_any: [{ arg: 'set.status', not_in: ['active'] }],
    }], { argKeys: new Set(['id', 'set']), risk: 'write' });
    expect(issues).toEqual([expect.objectContaining({
      severity: 'error', code: 'terms_when_any_not_for_packs', path: 'terms[0].when_any' })]);
  });

  it('every op Recued declares a condition on keeps a term that holds for every call, so no call reads as undeclared', () => {
    const tables = [RECUED_RECORDS_OP_DECLARATIONS, RECUED_VENDOR_OP_DECLARATIONS, RECUED_BOOKING_OP_DECLARATIONS,
      RECUED_COMMENT_OP_DECLARATIONS];
    const conditioned = tables.flatMap((table) => Object.entries(table))
      .filter(([, terms]) => terms.some((declaration) => declaration.when_any !== undefined));
    expect(conditioned.map(([key]) => key)).toEqual(['recued-core/rental-book:rental_contract.update']);
    for (const [key, terms] of conditioned) {
      expect(terms.some((declaration) => declaration.when_any === undefined), key).toBe(true);
      for (const declaration of terms) expect(declaration.when_any?.length ?? 1, key).toBeGreaterThan(0);
    }
  });
});
