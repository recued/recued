/** D-410 slice 1c — the checks Recued writes for an op's terms, and the proof a declaration owes (§3.4, rules 10-12).
 *
 *  The author points: which argument names the record a call settles, which of the pack's reads returns that record,
 *  where its payee, amount due, currency and state are in what the read returns, and conditions on that data. Recued
 *  compares, and every comparison sets the call against something Recued read itself, fresh, never against the call.
 *
 *  ⛔ REFUSE BEFORE ASKING (rule 11). A call that contradicts its own record (the wrong payee, more than is due, paying
 *  twice, someone else's order, a bill the vendor has not authorised) is refused before any cell, ask, standing
 *  permission or learning, on every call and whoever makes it, the owner's chat included. It never reaches the owner as
 *  an ask, so a stranger's message cannot turn into an ask approved out of habit.
 *
 *  ⛔ FIXED AT THE RECORD, NEVER AT THE CALL (rule 12). There is no "do it anyway". Each refusal names its record and
 *  what would fix it there; the owner fixes the record and the same call then goes through, since the check reads the
 *  record fresh.
 *
 *  ⛔ A CHECK THAT HAS NEVER REFUSED ANYTHING PROVES NOTHING (rule 10). A declaration counts as proof only once its test
 *  has refused the calls it must refuse (`proveOpTerm`), against the vendor's sandbox or Recued's own store.
 *
 *  Spec: D-410 §3.2 (Settles), §3.4 (rules 10, 11, 12), §3.6, §8, §12 (slice 1c). */

import {
  OP_TERMS, type OpRoleSource, type OpTermCallCondition, type OpTermCondition, type OpTermDeclaration, type OpTermId,
  type SettlesRecord,
} from './op-terms.js';

// ════════════════════════════════════════════════════════════════
// What a refusal says
// ════════════════════════════════════════════════════════════════

export const OP_TERM_REFUSAL_CAUSES = [
  'record_unreadable', 'record_missing', 'already_done', 'under_way', 'condition', 'not_its_counterparty',
  'currency_differs', 'amount_unreadable', 'more_than_due', 'not_the_amount', 'not_the_cases',
  // D-410 ruling 16 — a check of the owner's own did not vouch for the call (§3.8).
  'owner_check',
  // D-410 part 5c — the time a booking asks for is not one of the vendor's free times (§7.5).
  'not_free',
  // D-410 slice 12a, step 1 — a message nobody asked for, to someone on the owner's stop list (Purpose, §3.2).
  'stop_list',
] as const;
export type OpTermRefusalCause = typeof OP_TERM_REFUSAL_CAUSES[number];
export const isOpTermRefusalCause = (value: unknown): value is OpTermRefusalCause =>
  typeof value === 'string' && (OP_TERM_REFUSAL_CAUSES as readonly string[]).includes(value);

/** What a refusal is refused against: the record a call settles, or, for the stop list (Purpose, §3.2), the person's
 *  contact, whose page holds the entry and the owner's way to take it off. */
export type OpTermRefusalRecordKind = SettlesRecord | 'contact';

/** One refusal: what is wrong, the record it is wrong against, and what would fix it there. Written by the gate,
 *  never by a model; the owner's surfaces link from it to the record (§17.1). */
export interface OpTermRefusal {
  readonly cause: OpTermRefusalCause;
  readonly term: OpTermId;
  /** The record the call settles: what it is, its id as the call named it, and the read that returned it; and, when
   *  it is one of Recued's own Records, where it is in Data (set by the gate from the read's binding). For the stop
   *  list, the contact: its address as the id, and the stop list as the read. */
  readonly record: {
    readonly kind: OpTermRefusalRecordKind;
    readonly id?: string;
    readonly read_op: string;
    readonly in_records?: { readonly publisher: string; readonly pack_slug: string; readonly entity: string };
  };
  /** What is wrong, in the owner's words ("The payee is not the bill's."). */
  readonly words: string;
  /** What would fix it, at the record (§3.4, 12). */
  readonly fix: string;
}

export const isOpTermRefusal = (value: unknown): value is OpTermRefusal => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  const record = v.record as Record<string, unknown> | undefined;
  const inRecords = record?.in_records as Record<string, unknown> | undefined;
  return isOpTermRefusalCause(v.cause) && typeof v.term === 'string' && typeof v.words === 'string'
    && typeof v.fix === 'string' && record !== null && typeof record === 'object'
    && typeof record.kind === 'string' && typeof record.read_op === 'string'
    && (record.id === undefined || typeof record.id === 'string')
    && (inRecords === undefined || (inRecords !== null && typeof inRecords === 'object'
      && typeof inRecords.publisher === 'string' && typeof inRecords.pack_slug === 'string'
      && typeof inRecords.entity === 'string'));
};

/** "the payee", "the payer", "the customer", "the sender": who a term's Counterparty is, for the words. */
const WHO: Partial<Record<OpTermId, string>> = {
  pay_out: 'payee', refund: 'customer', buy: 'merchant', take_payment: 'customer', record_payment: 'payer',
  reply: 'sender', make_booking: 'requester',
};

const refusalWords = (
  cause: OpTermRefusalCause, term: OpTermId, kind: OpTermRefusalRecordKind,
  detail?: { readonly says?: string; readonly fix?: string; readonly why?: string },
): { readonly words: string; readonly fix: string } => {
  const who = WHO[term] ?? 'counterparty';
  switch (cause) {
    case 'record_unreadable':
      return { words: `Recued could not read the ${kind} to check this${detail?.why ? `: ${detail.why}` : ''}.`,
        fix: `Make the ${kind} readable to Recued, then try again.` };
    case 'record_missing':
      return { words: `There is no such ${kind}.`, fix: `Check which ${kind} this is for, or add it, then try again.` };
    case 'already_done':
      return { words: `The ${kind} is settled already.`,
        fix: `Nothing is left to do on it. If what settled it failed or was returned, the ${kind} says so once it is updated.` };
    case 'under_way':
      return { words: `Something settling the ${kind} is under way.`, fix: `Wait for it to finish, then look at the ${kind} again.` };
    case 'condition':
      return { words: detail?.says ?? `The ${kind} does not meet its pack's condition.`,
        fix: detail?.fix ?? `Change the ${kind} so it does, then try again.` };
    case 'not_its_counterparty':
      return { words: `The ${who} is not the ${kind}'s.`,
        fix: `Correct the ${kind}'s ${who}, or approve a new ${kind} that names them, then try again.` };
    case 'currency_differs':
      return { words: `The currency is not the ${kind}'s.`, fix: `Use the ${kind}'s currency, or correct the ${kind}.` };
    case 'amount_unreadable':
      return { words: 'The amount could not be read as an amount of money.', fix: 'Give the amount as a number in its currency.' };
    case 'more_than_due':
      return { words: `The amount is more than is still due on the ${kind}.`,
        fix: `Change the ${kind}, or add one for the difference, then try again.` };
    case 'not_the_amount':
      return { words: `The amount is not the ${kind}'s.`, fix: `Record the ${kind}'s own amount, or correct the ${kind}.` };
    case 'not_the_cases':
      return { words: `The ${kind} is not the sender's.`,
        fix: `The customer writes from the address on the ${kind}, or you take the case over.` };
    case 'owner_check':
      return { words: detail?.says ?? 'A check you wrote for this op does not vouch for this call.',
        fix: detail?.fix ?? 'Get what the check waits for, then try again.' };
    case 'not_free':
      return { words: detail?.says ?? 'That time is not one of its free times.',
        fix: detail?.fix ?? 'Choose one of its free times, then try again.' };
    case 'stop_list':
      return { words: detail?.says ?? 'They are on your stop list, so a message nobody asked for is not sent to them.',
        fix: detail?.fix ?? 'Only you can take them off it, on their contact page; then it can go.' };
  }
};

/** D-410 part 5c — a refusal Recued writes outside a record's own read: its cause, term and record, in the same words. */
export const opTermRefusalOf = (
  cause: OpTermRefusalCause, term: OpTermId, record: OpTermRefusal['record'],
  detail?: { readonly says?: string; readonly fix?: string; readonly why?: string },
): OpTermRefusal => ({ cause, term, record, ...refusalWords(cause, term, record.kind, detail) });

/** D-410 ruling 16 — Recued's record checks as the owner turns them off or puts their own in their place (§3.8): each by
 *  what it compares, with the refusals it gives. A record that cannot be read, or is not there, is in none: nothing
 *  else can be compared without it, so it is always refused. */
export const RECUED_RECORD_CHECKS = ['payee', 'amount', 'twice', 'conditions', 'case'] as const;
export type RecuedRecordCheck = typeof RECUED_RECORD_CHECKS[number];
export const isRecuedRecordCheck = (value: unknown): value is RecuedRecordCheck =>
  typeof value === 'string' && (RECUED_RECORD_CHECKS as readonly string[]).includes(value);
export const RECUED_RECORD_CHECK_CAUSES: Readonly<Record<RecuedRecordCheck, readonly OpTermRefusalCause[]>> = {
  payee: ['not_its_counterparty'],
  amount: ['currency_differs', 'amount_unreadable', 'more_than_due', 'not_the_amount'],
  twice: ['already_done', 'under_way'],
  conditions: ['condition'],
  case: ['not_the_cases'],
};
/** The causes the Recued checks named here give, which a call is not refused for while they are off. */
export const causesOfRecuedRecordChecks = (checks: Iterable<RecuedRecordCheck>): ReadonlySet<OpTermRefusalCause> =>
  new Set([...checks].flatMap((check) => RECUED_RECORD_CHECK_CAUSES[check] ?? []));
/** The Recued check a refusal comes from, or undefined for one no switch reaches (the record unreadable or missing). */
export const recuedRecordCheckOf = (cause: OpTermRefusalCause): RecuedRecordCheck | undefined =>
  RECUED_RECORD_CHECKS.find((check) => RECUED_RECORD_CHECK_CAUSES[check].includes(cause));

// ════════════════════════════════════════════════════════════════
// Reading values
// ════════════════════════════════════════════════════════════════

/** The value at a dot path, or undefined. A path never reaches an inherited property. */
export const valueAtPath = (root: unknown, path: string): unknown => path.split('.').reduce<unknown>((node, segment) => {
  if (node === null || typeof node !== 'object') return undefined;
  return Object.prototype.hasOwnProperty.call(node, segment) ? (node as Record<string, unknown>)[segment] : undefined;
}, root);

/** D-410 slice 8 — a call's argument by its path, as callers pass it: under the flat key a pack declares (a REST op's
 *  `body.amount`, which recipes and the chat send as one key), under a flat key that begins the path (`body.counterparty`,
 *  an object, then its `transferInstrumentId`), or nested (`values.amount`). A nested read alone found none of a vendor
 *  op's dotted arguments, so every role it named read as absent. The longest key wins. */
export const argAtPath = (args: unknown, path: string): unknown => {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) return undefined;
  const own = (key: string): boolean => Object.prototype.hasOwnProperty.call(args, key);
  if (own(path)) return (args as Record<string, unknown>)[path];
  const segments = path.split('.');
  for (let cut = segments.length - 1; cut > 0; cut -= 1) {
    const key = segments.slice(0, cut).join('.');
    if (own(key)) return valueAtPath((args as Record<string, unknown>)[key], segments.slice(cut).join('.'));
  }
  return undefined;
};

// ════════════════════════════════════════════════════════════════
// The terms that hold for a call (`when_any`)
// ════════════════════════════════════════════════════════════════

const callConditionHolds = (condition: OpTermCallCondition, value: unknown): boolean =>
  value !== undefined && (condition.not_in === undefined || !condition.not_in.some((listed) => listed === value));

const hasCallConditions = (terms: readonly OpTermDeclaration[]): boolean =>
  terms.some((declaration) => declaration.when_any !== undefined);

/** D-410 slice 12e, its fourth part — the declarations that hold for a call, by its arguments as the gate has them
 *  (`OpTermDeclaration.when_any`): those the gate decides it by. An op whose terms name no condition keeps its list. */
export const termsForCall = (
  terms: readonly OpTermDeclaration[] | undefined, args: unknown,
): readonly OpTermDeclaration[] | undefined =>
  terms === undefined || !hasCallConditions(terms) ? terms
    : terms.filter((declaration) => declaration.when_any === undefined
      || declaration.when_any.some((condition) => callConditionHolds(condition, argAtPath(args, condition.arg))));

const templated = (value: unknown): boolean => typeof value === 'string' && value.includes('{{');

/** Unless the step shows it cannot: its argument absent, with no template on the way to it, or set to a value
 *  `not_in` lists. */
const callConditionMayHold = (condition: OpTermCallCondition, stepArgs: unknown): boolean => {
  const value = argAtPath(stepArgs, condition.arg);
  if (value !== undefined) return templated(value) || callConditionHolds(condition, value);
  const segments = condition.arg.split('.');
  return segments.slice(1).some((_, cut) => templated(argAtPath(stepArgs, segments.slice(0, cut + 1).join('.'))));
};

/** As `termsForCall`, for a step read before its run (what a recipe will ask, what a trigger may offer), whose
 *  arguments may still be templates (`{{step.end_date}}`): a declaration holds unless the step shows that none of its
 *  conditions can, so what is read ahead never asks less than the gate will. A step whose arguments are not known
 *  takes every declaration. */
export const termsAStepMayCall = (
  terms: readonly OpTermDeclaration[] | undefined, stepArgs: unknown,
): readonly OpTermDeclaration[] | undefined =>
  terms === undefined || !hasCallConditions(terms) || stepArgs === undefined || templated(stepArgs) ? terms
    : terms.filter((declaration) => declaration.when_any === undefined
      || declaration.when_any.some((condition) => callConditionMayHold(condition, stepArgs)));

/** The currencies whose smallest unit is not a hundredth (ISO 4217): none, or a thousandth. Every other has two. */
const NO_DECIMALS: ReadonlySet<string> = new Set([
  'BIF', 'CLP', 'DJF', 'GNF', 'ISK', 'JPY', 'KMF', 'KRW', 'PYG', 'RWF', 'UGX', 'UYI', 'VND', 'VUV', 'XAF', 'XOF', 'XPF',
]);
const THREE_DECIMALS: ReadonlySet<string> = new Set(['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND']);
export const currencyExponent = (code: string): number =>
  NO_DECIMALS.has(code) ? 0 : THREE_DECIMALS.has(code) ? 3 : 2;

/** An amount in the currency's smallest unit, exactly, or undefined when it is not one: money is never rounded, and a
 *  major amount with more decimals than its currency has is not an amount of it. */
export const toMinorUnits = (value: unknown, unit: 'minor' | 'major', currency: string): bigint | undefined => {
  const text = typeof value === 'number' ? (Number.isFinite(value) ? String(value) : '') : typeof value === 'string' ? value.trim() : '';
  if (unit === 'minor') return /^-?\d+$/.test(text) ? BigInt(text) : undefined;
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (match === null) return undefined;
  const exponent = currencyExponent(currency);
  const decimals = (match[3] ?? '').replace(/0+$/, '');
  if (decimals.length > exponent) return undefined;
  const minor = BigInt(match[2]!) * 10n ** BigInt(exponent) + BigInt((decimals.padEnd(exponent, '0') || '0'));
  return match[1] === '-' ? -minor : minor;
};

/** A currency's ISO 4217 code, upper case, or undefined when the value is not one. */
export const asCurrencyCode = (value: unknown): string | undefined => asCode(value);
const asCode = (value: unknown): string | undefined =>
  typeof value === 'string' && /^[A-Za-z]{3}$/.test(value.trim()) ? value.trim().toUpperCase() : undefined;

/** Are two role values the same: a number as its digits, an address in any case, every other id exactly. */
export const sameRoleValue = (a: unknown, b: unknown): boolean => sameValue(a, b);
const sameValue = (a: unknown, b: unknown): boolean => {
  if (typeof a === 'number' || typeof b === 'number') return String(a) === String(b);
  if (typeof a !== 'string' || typeof b !== 'string') return a === b && a !== undefined;
  const left = a.trim(), right = b.trim();
  // An address is the same address in any case; every other id is exact.
  return left.includes('@') && right.includes('@') ? left.toLowerCase() === right.toLowerCase() : left === right;
};

// ════════════════════════════════════════════════════════════════
// The checks Recued writes, per term
// ════════════════════════════════════════════════════════════════

/** How a term's Measure is compared with the record it settles: never more than is due on it (a payout, a refund, a
 *  purchase, a payment taken), or exactly its own amount (a payment recorded as the processor shows it). */
const MEASURE_POLICY: Partial<Record<OpTermId, 'at_most' | 'equals'>> = {
  pay_out: 'at_most', refund: 'at_most', buy: 'at_most', take_payment: 'at_most', record_payment: 'equals',
};

/** What the check needs, all read by Recued: never the model's or a caller's say-so. */
export interface OpTermCheckInput {
  /** One term the op declares, with a Settles read. */
  readonly declaration: OpTermDeclaration;
  /** The call's own arguments. */
  readonly args: Readonly<Record<string, unknown>>;
  /** What the Settles read returned: the record, none (`found: false`), or why it could not be read. */
  readonly settled: { readonly found: true; readonly record: unknown } | { readonly found: false } | { readonly unreadable: string };
  /** What the Prepared elsewhere read returned, when the term declares one: the roles the call does not carry. */
  readonly prepared?: unknown;
  /** The case's counterparty, set by the host (§15.1) when the call is a case's: a record must be theirs. */
  readonly caseCounterparty?: string;
}

const sourceValues = (sources: readonly OpRoleSource[] | undefined, args: Readonly<Record<string, unknown>>, prepared: unknown): unknown[] =>
  (sources ?? []).flatMap((source) => {
    const value = 'arg' in source ? argAtPath(args, source.arg) : valueAtPath(prepared, source.read);
    return (Array.isArray(value) ? value : [value]).filter((v) => v !== undefined && v !== null && v !== '');
  });
const sourceValue = (source: OpRoleSource | undefined, args: Readonly<Record<string, unknown>>, prepared: unknown): unknown =>
  source === undefined ? undefined : 'arg' in source ? argAtPath(args, source.arg) : valueAtPath(prepared, source.read);

/** A copy of `root` with `value` at a dot path, for a proof's wrong calls. */
const withValueAt = (root: unknown, path: string, value: unknown): Record<string, unknown> => {
  const copy = JSON.parse(JSON.stringify(root ?? {})) as Record<string, unknown>;
  const segments = path.split('.');
  let node: Record<string, unknown> = copy;
  for (const segment of segments.slice(0, -1)) {
    if (node[segment] === null || typeof node[segment] !== 'object') node[segment] = {};
    node = node[segment] as Record<string, unknown>;
  }
  node[segments.at(-1)!] = value;
  return copy;
};

/** A copy of a call's arguments with `value` where `argAtPath` reads `path`, so a proof's wrong call changes the very
 *  argument the check reads. */
const withArgAt = (args: unknown, path: string, value: unknown): Record<string, unknown> => {
  const copy = JSON.parse(JSON.stringify(args ?? {})) as Record<string, unknown>;
  const segments = path.split('.');
  for (let cut = segments.length; cut > 0; cut -= 1) {
    const key = segments.slice(0, cut).join('.');
    if (!Object.prototype.hasOwnProperty.call(copy, key)) continue;
    if (cut === segments.length) copy[key] = value;
    else {
      const inner = copy[key];
      copy[key] = withValueAt(inner !== null && typeof inner === 'object' ? inner : {}, segments.slice(cut).join('.'), value);
    }
    return copy;
  }
  return withValueAt(copy, path, value);
};

/** Does the record meet one of the author's conditions? A field it lacks meets none: unreadable is not empty. */
const meets = (condition: OpTermCondition, record: unknown): boolean => {
  const value = valueAtPath(record, condition.field);
  if (value === undefined || value === null) return false;
  if (condition.is !== undefined) return sameValue(value, condition.is);
  if (condition.in !== undefined) return condition.in.some((option) => sameValue(value, option));
  if (condition.not_in !== undefined) return !condition.not_in.some((option) => sameValue(value, option));
  const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN;
  if (!Number.isFinite(number)) return false;
  if (condition.at_least !== undefined) return number >= condition.at_least;
  if (condition.above !== undefined) return number > condition.above;
  return false;
};

/** Each way the call contradicts the record it settles, in order: the record can be read and exists; it is not settled
 *  already nor being settled; it meets the author's conditions; it is the counterparty's; its currency and amount
 *  allow the call; and, in a case, it is the case's counterparty's. It stops where nothing further can be compared: a
 *  record that cannot be read or is not there, or an amount in another currency or one that cannot be read. */
function* refusalsAgainstRecord(input: OpTermCheckInput): Generator<OpTermRefusal, void, undefined> {
  const { declaration, args, settled } = input;
  const settles = declaration.settles;
  const read = settles?.read;
  if (settles === undefined || read === undefined) return;
  const term = declaration.term;
  const kind = settles.record;
  const idValue = sourceValue(settles.from, args, input.prepared);
  const record = { kind, read_op: read.op, ...(typeof idValue === 'string' || typeof idValue === 'number' ? { id: String(idValue) } : {}) };
  const refuse = (cause: OpTermRefusalCause, detail?: { readonly says?: string; readonly fix?: string; readonly why?: string }): OpTermRefusal =>
    ({ cause, term, record, ...refusalWords(cause, term, kind, detail) });

  if ('unreadable' in settled) { yield refuse('record_unreadable', { why: settled.unreadable }); return; }
  if (!settled.found) { yield refuse('record_missing'); return; }
  const found = read.record_at === undefined ? settled.record : valueAtPath(settled.record, read.record_at);
  if (found === undefined || found === null) { yield refuse('record_missing'); return; }
  const fields = read.fields ?? {};
  if (fields.state !== undefined) {
    const state = valueAtPath(found, fields.state);
    if ((read.done ?? []).some((done) => sameValue(state, done))) yield refuse('already_done');
    else if ((read.under_way ?? []).some((underWay) => sameValue(state, underWay))) yield refuse('under_way');
  }
  const failed = (read.conditions ?? []).find((condition) => !meets(condition, found));
  if (failed !== undefined) yield refuse('condition', { says: failed.says, ...(failed.fix ? { fix: failed.fix } : {}) });
  const pieces = OP_TERMS[term];
  if (fields.counterparty !== undefined && pieces.pieces.includes('counterparty')) {
    const theirs = valueAtPath(found, fields.counterparty);
    const named = sourceValues(declaration.counterparty?.from, args, input.prepared);
    if (theirs === undefined || named.length === 0 || !named.every((value) => sameValue(value, theirs))) {
      yield refuse('not_its_counterparty');
    }
  }
  const policy = MEASURE_POLICY[term];
  const measure = declaration.measure;
  if (policy !== undefined && fields.due !== undefined && measure !== undefined && measure.kind !== 'count') {
    const measured = ((): OpTermRefusalCause | undefined => {
      const recordCurrency = fields.currency !== undefined ? asCode(valueAtPath(found, fields.currency)) : asCode(read.currency_code);
      const currencySource = measure.currency;
      const callCurrency = currencySource === undefined ? undefined
        : 'code' in currencySource ? asCode(currencySource.code) : asCode(sourceValue(currencySource, args, input.prepared));
      if (recordCurrency === undefined || callCurrency === undefined) return 'amount_unreadable';
      if (recordCurrency !== callCurrency) return 'currency_differs';
      const amount = measure.unit === undefined ? undefined
        : toMinorUnits(sourceValue(measure.amount, args, input.prepared), measure.unit, callCurrency);
      const due = read.due_unit === undefined ? undefined : toMinorUnits(valueAtPath(found, fields.due), read.due_unit, recordCurrency);
      if (amount === undefined || due === undefined || amount <= 0n) return 'amount_unreadable';
      if (policy === 'at_most' && amount > due) return 'more_than_due';
      if (policy === 'equals' && amount !== due) return 'not_the_amount';
      return undefined;
    })();
    if (measured !== undefined) yield refuse(measured);
  }
  if (input.caseCounterparty !== undefined) {
    // D-410 part 5c — or whose person the call itself reads from it before it goes (a booking moved or cancelled): the
    // same person, read fresh, never the call's say-so.
    const theirs = fields.counterparty !== undefined ? valueAtPath(found, fields.counterparty) : personReadOf(declaration, args, input.prepared);
    if ((fields.counterparty !== undefined || theirs !== undefined) && !sameValue(theirs, input.caseCounterparty)) yield refuse('not_the_cases');
  }
}

/** D-410 part 5c — the person a call reaches, when its Counterparty is read from what Prepared elsewhere returned (a
 *  booking's person, read from the booking): undefined when it is named by the call itself, or not read. */
const personReadOf = (declaration: OpTermDeclaration, args: Readonly<Record<string, unknown>>, prepared: unknown): unknown => {
  const from = declaration.counterparty?.kind === 'person' ? declaration.counterparty.from : undefined;
  if (from === undefined || from.length === 0 || !from.every((source) => 'read' in source)) return undefined;
  return sourceValues(from, args, prepared)[0];
};

/** The first way the call contradicts the record it settles, or undefined when it does not (`refusalsAgainstRecord`). */
export const checkCallAgainstRecord = (input: OpTermCheckInput): OpTermRefusal | undefined => {
  const first = refusalsAgainstRecord(input).next();
  return first.done === true ? undefined : first.value;
};

/** D-410 ruling 16 — as `checkCallAgainstRecord`, past the Recued checks the owner turned off or put their own in place
 *  of (§3.8): the first refusal no such check gives, and those it would have given, which make the call run on the
 *  owner's word, never on evidence (§3.4, 9). A record that cannot be read or is not there is refused whatever is off. */
export const checkCallAgainstRecordPast = (
  input: OpTermCheckInput, off: ReadonlySet<OpTermRefusalCause>,
): { readonly refusal?: OpTermRefusal; readonly passedOver: readonly OpTermRefusal[] } => {
  const passedOver: OpTermRefusal[] = [];
  for (const refusal of refusalsAgainstRecord(input)) {
    if (off.has(refusal.cause) && recuedRecordCheckOf(refusal.cause) !== undefined) {
      passedOver.push(refusal);
      continue;
    }
    return { refusal, passedOver };
  }
  return { passedOver };
};

/** D-410 ruling 16 — which of Recued's record checks a term's declaration makes on every call (§3.8), so a check of the
 *  owner's own can stand in only for one the op has, and its warning names what it leaves uncompared. A Pay out that
 *  names its record but reads none is checked against Recued's own ledger of payouts: one payout per record. */
export const recuedRecordChecksOf = (declaration: OpTermDeclaration): readonly RecuedRecordCheck[] => {
  const read = declaration.settles?.read;
  if (read === undefined) {
    return declaration.term === 'pay_out' && declaration.settles !== undefined ? ['twice'] : [];
  }
  const fields = read.fields ?? {};
  const measure = declaration.measure;
  return RECUED_RECORD_CHECKS.filter((check) => {
    switch (check) {
      case 'payee': return fields.counterparty !== undefined && OP_TERMS[declaration.term].pieces.includes('counterparty');
      case 'amount': return MEASURE_POLICY[declaration.term] !== undefined && fields.due !== undefined
        && measure !== undefined && measure.kind !== 'count';
      case 'twice': return fields.state !== undefined && ((read.done ?? []).length > 0 || (read.under_way ?? []).length > 0);
      case 'conditions': return (read.conditions ?? []).length > 0;
      // D-410 part 5c — a booking's person read from it before the call counts too.
      case 'case': return declaration.counterparty?.kind === 'person' && (fields.counterparty !== undefined
        || (declaration.prepared_elsewhere !== undefined && (declaration.counterparty.from ?? []).length > 0
          && (declaration.counterparty.from ?? []).every((source) => 'read' in source)));
    }
  });
};

/** The terms of an op that Recued checks against a record before every call: those with a Settles read. */
export const termsCheckedAgainstRecords = (terms: readonly OpTermDeclaration[] | undefined): readonly OpTermDeclaration[] =>
  (terms ?? []).filter((declaration) => declaration.settles?.read !== undefined);

// ════════════════════════════════════════════════════════════════
// The proof a declaration owes (rule 10)
// ════════════════════════════════════════════════════════════════

/** A call the declaration must let through, with the record it settles as the read returns it. */
export interface OpTermProofCase {
  readonly args: Readonly<Record<string, unknown>>;
  readonly record: unknown;
  readonly prepared?: unknown;
}

/** The wrong calls a declaration must refuse, by what each gets wrong. */
export const OP_TERM_PROOF_VARIANTS = ['wrong_counterparty', 'more_than_due', 'second_action', 'someone_elses', 'missing_record'] as const;
export type OpTermProofVariant = typeof OP_TERM_PROOF_VARIANTS[number];

export interface OpTermProof {
  /** True once the good call passed and every wrong call it owes was refused for its own cause. */
  readonly proven: boolean;
  /** The good call's refusal, when the declaration refuses the very call it is for. */
  readonly goodCallRefused?: OpTermRefusal;
  /** Each wrong call tried, and the cause it was refused for (none: it went through). */
  readonly tried: readonly { readonly variant: OpTermProofVariant; readonly refused?: OpTermRefusalCause }[];
  /** The wrong calls the declaration could not even express, which keep it from proof (a payout with no `done`
   *  states cannot show it refuses a second payout). */
  readonly cannot: readonly OpTermProofVariant[];
}

/** The cause each wrong call must be refused for. A payment recorded is refused any other amount than its own. */
const expectedCause = (variant: OpTermProofVariant, term: OpTermId): OpTermRefusalCause => {
  switch (variant) {
    case 'wrong_counterparty': return 'not_its_counterparty';
    case 'more_than_due': return MEASURE_POLICY[term] === 'equals' ? 'not_the_amount' : 'more_than_due';
    case 'second_action': return 'already_done';
    case 'someone_elses': return 'not_the_cases';
    case 'missing_record': return 'record_missing';
  }
};

/** What a term owes: every term with a Settles read refuses a missing record and someone else's (in a case); one
 *  with a Counterparty, the wrong one; one with a Measure, an amount it may not take; and a payout, refund, purchase
 *  or payment taken, a second one on the same record. */
const owed = (term: OpTermId): readonly OpTermProofVariant[] => [
  'missing_record', 'someone_elses',
  ...(OP_TERMS[term].pieces.includes('counterparty') ? ['wrong_counterparty' as const] : []),
  ...(MEASURE_POLICY[term] !== undefined ? ['more_than_due' as const] : []),
  ...(MEASURE_POLICY[term] === 'at_most' ? ['second_action' as const] : []),
];

/** Try a declaration on the calls it must refuse, against `good`, a call it must let through and its record as the
 *  vendor's sandbox or Recued's own store returned it. `check` is the gate's own check by default; a test passes one
 *  that reads the store fresh, as the gate does. */
export const proveOpTerm = (
  declaration: OpTermDeclaration,
  good: OpTermProofCase,
  check: (input: OpTermCheckInput) => OpTermRefusal | undefined = checkCallAgainstRecord,
): OpTermProof => {
  const read = declaration.settles?.read;
  const fields = read?.fields ?? {};
  const base: OpTermCheckInput = {
    declaration, args: good.args, settled: { found: true, record: good.record },
    ...(good.prepared !== undefined ? { prepared: good.prepared } : {}),
  };
  const goodCallRefused = read === undefined ? undefined : check(base);
  // The record's own values are read from where the read puts it (`record_at`), as the gate reads them.
  const at = (path: string): string => (read?.record_at === undefined ? path : `${read.record_at}.${path}`);
  const theirs = fields.counterparty === undefined ? undefined : valueAtPath(good.record, at(fields.counterparty));
  const tried: { variant: OpTermProofVariant; refused?: OpTermRefusalCause }[] = [];
  const cannot: OpTermProofVariant[] = [];
  const withRecordValue = (path: string, value: unknown): unknown => withValueAt(good.record, at(path), value);
  for (const variant of owed(declaration.term)) {
    let input: OpTermCheckInput | undefined;
    if (read === undefined) { cannot.push(variant); continue; }
    if (variant === 'missing_record') input = { ...base, settled: { found: false } };
    if (variant === 'someone_elses') {
      input = theirs === undefined ? undefined : { ...base, caseCounterparty: `not-${String(theirs)}` };
    }
    if (variant === 'wrong_counterparty') {
      const source = declaration.counterparty?.from?.[0];
      input = source === undefined || theirs === undefined ? undefined
        : 'arg' in source ? { ...base, args: withArgAt(good.args, source.arg, `not-${String(theirs)}`) }
          : { ...base, prepared: withValueAt(good.prepared, source.read, `not-${String(theirs)}`) };
    }
    if (variant === 'more_than_due') {
      const amountSource = declaration.measure?.amount;
      const due = fields.due === undefined ? undefined : valueAtPath(good.record, at(fields.due));
      const dueMinor = due === undefined || read.due_unit === undefined ? undefined
        : toMinorUnits(due, read.due_unit, asCode(fields.currency === undefined ? read.currency_code
          : valueAtPath(good.record, at(fields.currency))) ?? 'USD');
      if (amountSource === undefined || !('arg' in amountSource) || dueMinor === undefined || declaration.measure?.unit === undefined) {
        input = undefined;
      } else {
        // One smallest unit more than is due, in the call's own unit.
        const currency = asCode(fields.currency === undefined ? read.currency_code : valueAtPath(good.record, at(fields.currency))) ?? 'USD';
        const exponent = currencyExponent(currency);
        const over = dueMinor + 1n;
        const asCall = declaration.measure.unit === 'minor' ? Number(over)
          : `${over / 10n ** BigInt(exponent)}${exponent > 0 ? `.${(over % 10n ** BigInt(exponent)).toString().padStart(exponent, '0')}` : ''}`;
        input = { ...base, args: withArgAt(good.args, amountSource.arg, asCall) };
      }
    }
    if (variant === 'second_action') {
      input = fields.state === undefined || (read.done ?? []).length === 0 ? undefined
        : { ...base, settled: { found: true, record: withRecordValue(fields.state, read.done![0]) } };
    }
    if (input === undefined) { cannot.push(variant); continue; }
    const refusal = check(input);
    tried.push({ variant, ...(refusal !== undefined ? { refused: refusal.cause } : {}) });
  }
  const proven = read !== undefined && goodCallRefused === undefined && cannot.length === 0
    && tried.every((attempt) => attempt.refused === expectedCause(attempt.variant, declaration.term));
  return { proven, ...(goodCallRefused !== undefined ? { goodCallRefused } : {}), tried, cannot };
};
