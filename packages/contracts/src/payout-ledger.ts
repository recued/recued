/** D-410 slice 8, part 2 — Recued's own ledger of payouts (§3.6, §8; §3.4, 10-12).
 *
 *  None of the first payout packs can read the bill a payout pays (`vendor-op-terms.ts`), so a second payout of one
 *  record could not be refused against the vendor. Rule 10 lets a check compare the call with "the ledger of what runs
 *  made", so Recued keeps one: each Pay out and Refund the gate lets through, read back from the vendor right after.
 *
 *  ⛔ ONE PAYOUT PER RECORD (§3.6). A Pay out naming a record its vendor cannot show (Stripe's `transfer_group`, Adyen's
 *  `reference`) is refused before any ask when Recued paid that record to that payee already. One the vendor shows
 *  failed, returned, cancelled or reversed paid nothing and leaves the record open (§3.4, 12), so before refusing,
 *  Recued reads each earlier payout again at the vendor: a refusal is fixed at the vendor, never at the call.
 *
 *  ⛔ THE READ-BACK (§3.6). What the vendor says it paid is compared with what Recued checked: the amount, the currency,
 *  the payee (every field the call named, unchanged) and what it settled. A difference means the mapping or the vendor
 *  changed. What that does next (the automation paused, the owner told, the op's proof withdrawn) is a later part; here
 *  it is kept and audited. A read-back never fails the call: the money has moved.
 *
 *  Recued keeps a hash of a payee, never the payee's details (§3.6): the store hashes what `payeeKeyOf` gives it. */
import { canonicalJSONStringifyStrict } from '@recued/crypto/canonical-json';

import { argAtPath, asCurrencyCode, currencyExponent, sameRoleValue, toMinorUnits, valueAtPath } from './op-term-checks.js';
import type { OpReadBack, OpRoleSource, OpTermDeclaration, SettlesRecord } from './op-terms.js';
import type { PayoutLiftFacts } from './op-lift.js';

/** The terms Recued keeps in its ledger of payouts: money sent out of the owner's accounts. */
export const PAYOUT_LEDGER_TERMS = ['pay_out', 'refund'] as const;
export type PayoutLedgerTerm = typeof PAYOUT_LEDGER_TERMS[number];
export const isPayoutLedgerTerm = (term: unknown): term is PayoutLedgerTerm =>
  typeof term === 'string' && (PAYOUT_LEDGER_TERMS as readonly string[]).includes(term);

/** An op's terms that Recued keeps a ledger of. */
export const payoutTermsOf = (terms: readonly OpTermDeclaration[] | undefined): readonly OpTermDeclaration[] =>
  (terms ?? []).filter((declaration) => isPayoutLedgerTerm(declaration.term));

// ════════════════════════════════════════════════════════════════
// What Recued checked, and what the vendor says it paid
// ════════════════════════════════════════════════════════════════

/** A payout as Recued checked it before the call: from the call's arguments and its Prepared elsewhere read. */
export interface PayoutFacts {
  readonly term: PayoutLedgerTerm;
  /** The payee as the call or its read named it: an id, or an object (a bank account). */
  readonly payee?: unknown;
  readonly amount_minor?: bigint;
  /** ISO 4217, upper case. */
  readonly currency?: string;
  readonly settles?: { readonly kind: SettlesRecord; readonly id: string };
}

const present = (value: unknown): boolean => value !== undefined && value !== null && value !== '';
const roleValue = (source: OpRoleSource | undefined, args: unknown, prepared: unknown): unknown =>
  source === undefined ? undefined : 'arg' in source ? argAtPath(args, source.arg) : valueAtPath(prepared, source.read);
const idText = (value: unknown): string | undefined =>
  (typeof value === 'string' && value.trim() !== '') || (typeof value === 'number' && Number.isFinite(value)) ? String(value).trim() : undefined;

/** D-410 slice 9 — whom any term's call reaches, as its Counterparty names it: from the call, or from its Prepared
 *  elsewhere read. Undefined when it names nobody. */
export const counterpartyOf = (declaration: OpTermDeclaration, args: unknown, prepared?: unknown): unknown =>
  (declaration.counterparty?.from ?? []).map((source) => roleValue(source, args, prepared)).find(present);

/** A payout or refund's facts as the call states them, or undefined for a term Recued keeps no ledger of. An amount is
 *  kept only in a currency Recued knows, exactly. */
export const payoutFactsOf = (declaration: OpTermDeclaration, args: unknown, prepared?: unknown): PayoutFacts | undefined => {
  if (!isPayoutLedgerTerm(declaration.term)) return undefined;
  const payee = (declaration.counterparty?.from ?? []).map((source) => roleValue(source, args, prepared)).find(present);
  const currencySource = declaration.measure?.currency;
  const currency = currencySource === undefined ? undefined
    : 'code' in currencySource ? asCurrencyCode(currencySource.code) : asCurrencyCode(roleValue(currencySource, args, prepared));
  const amount = currency === undefined || declaration.measure?.unit === undefined ? undefined
    : toMinorUnits(roleValue(declaration.measure.amount, args, prepared), declaration.measure.unit, currency);
  const settlesId = declaration.settles === undefined ? undefined : idText(roleValue(declaration.settles.from, args, prepared));
  return {
    term: declaration.term,
    ...(payee !== undefined ? { payee } : {}),
    ...(amount !== undefined ? { amount_minor: amount } : {}),
    ...(currency !== undefined ? { currency } : {}),
    ...(settlesId !== undefined ? { settles: { kind: declaration.settles!.record, id: settlesId } } : {}),
  };
};

/** What the vendor says a payout paid, from its read-back. */
export interface PayoutReadBack {
  readonly payee?: unknown;
  readonly amount_minor?: bigint;
  readonly currency?: string;
  readonly state?: unknown;
  readonly settles?: string;
  /** The vendor shows it paid nothing (§3.4, 12). */
  readonly failed: boolean;
}

/** What a read-back returned, read where its declaration points. */
export const payoutReadBackOf = (readBack: OpReadBack, returned: unknown): PayoutReadBack => {
  const record = readBack.record_at === undefined ? returned : valueAtPath(returned, readBack.record_at);
  const at = (path: string | undefined): unknown => (path === undefined ? undefined : valueAtPath(record, path));
  const currency = asCurrencyCode(at(readBack.fields.currency));
  const amount = currency === undefined || readBack.amount_unit === undefined ? undefined
    : toMinorUnits(at(readBack.fields.amount), readBack.amount_unit, currency);
  const state = at(readBack.fields.state);
  const payee = at(readBack.fields.counterparty);
  const settles = idText(at(readBack.fields.settles));
  return {
    ...(present(payee) ? { payee } : {}),
    ...(amount !== undefined ? { amount_minor: amount } : {}),
    ...(currency !== undefined ? { currency } : {}),
    ...(present(state) ? { state } : {}),
    ...(settles !== undefined ? { settles } : {}),
    failed: present(state) && (readBack.failed ?? []).some((failed) => String(failed) === String(state)),
  };
};

/** The read-back's arguments, from the call's own or from what it returned; undefined when one cannot be found, so the
 *  payout cannot be read back. */
export const payoutReadBackArgs = (
  readBack: OpReadBack, args: unknown, returned: unknown,
): Record<string, unknown> | undefined => {
  const out: Record<string, unknown> = {};
  for (const [readArg, source] of Object.entries(readBack.args)) {
    const value = 'arg' in source ? argAtPath(args, source.arg) : valueAtPath(returned, source.result);
    if (!present(value)) return undefined;
    out[readArg] = value;
  }
  return out;
};

export const PAYOUT_DIFFERENCES = ['amount', 'currency', 'payee', 'settles'] as const;
export type PayoutDifference = typeof PAYOUT_DIFFERENCES[number];

/** Does the vendor's payee keep every field the call named? Extra fields the vendor adds (an account holder's name it
 *  echoes) change nothing; a field it changed, or dropped, does. */
const keepsEveryField = (named: unknown, paid: unknown): boolean => {
  if (named === null || typeof named !== 'object') return sameRoleValue(named, paid);
  if (paid === null || typeof paid !== 'object') return false;
  return Object.entries(named as Record<string, unknown>)
    .every(([key, value]) => keepsEveryField(value, (paid as Record<string, unknown>)[key]));
};

/** How what the vendor paid differs from what Recued checked. A value Recued did not check, or the vendor did not
 *  return, is compared with nothing: a refund that names no amount refunds what is left, which the read-back says. */
export const payoutDifferences = (checked: PayoutFacts, paid: PayoutReadBack): readonly PayoutDifference[] => [
  ...(checked.amount_minor !== undefined && paid.amount_minor !== undefined && checked.amount_minor !== paid.amount_minor
    ? ['amount' as const] : []),
  ...(checked.currency !== undefined && paid.currency !== undefined && checked.currency !== paid.currency ? ['currency' as const] : []),
  ...(checked.payee !== undefined && paid.payee !== undefined && !keepsEveryField(checked.payee, paid.payee) ? ['payee' as const] : []),
  ...(checked.settles !== undefined && paid.settles !== undefined && checked.settles.id !== paid.settles ? ['settles' as const] : []),
];

// ════════════════════════════════════════════════════════════════
// The ledger
// ════════════════════════════════════════════════════════════════

/** A payee's key, which the store hashes: an id as the vendor names it, or an object (a bank account) in canonical form,
 *  so the same payee named twice is one key. */
export const payeeKeyOf = (payee: unknown): string | undefined => {
  const id = idText(payee);
  if (id !== undefined) return `id:${id}`;
  if (payee === null || typeof payee !== 'object') return undefined;
  try { return `object:${canonicalJSONStringifyStrict(payee)}`; } catch { return undefined; }
};

/** What the owner is shown for a payee: an id the vendor names it by. An object (a bank account) is shown by none. */
export const payeeLabelOf = (payee: unknown): string | undefined => idText(payee);

/** 'paid': read back as checked. 'failed': the vendor shows it paid nothing. 'differs': it paid something else than
 *  Recued checked. 'unread': it could not be read back (its pack declares no read-back, or the read failed). */
export const PAYOUT_STATUSES = ['paid', 'failed', 'differs', 'unread'] as const;
export type PayoutStatus = typeof PAYOUT_STATUSES[number];

/** A record a payout settles, at one connection of one catalog, to one payee. */
export interface PayoutRecordRef {
  readonly catalog_slug: string;
  readonly connection: string;
  readonly settles_kind: SettlesRecord;
  readonly settles_id: string;
  /** The payee's key (`payeeKeyOf`); absent, every payout of the record counts. */
  readonly payee_key?: string;
}

/** One payout as the gate keeps it. */
export interface NewPayoutLedgerEntry {
  readonly operation_id: string;
  readonly catalog_slug: string;
  readonly connection: string;
  readonly term: PayoutLedgerTerm;
  readonly payee_key?: string;
  readonly payee_label?: string;
  /** In the currency's smallest unit, as decimal digits. */
  readonly amount_minor?: string;
  readonly currency?: string;
  readonly settles_kind?: SettlesRecord;
  readonly settles_id?: string;
  readonly status: PayoutStatus;
  readonly differs?: readonly PayoutDifference[];
  /** How to read it again: the read and its arguments. */
  readonly read_back_op?: string;
  readonly read_back_args?: Readonly<Record<string, unknown>>;
  readonly run_id?: string;
  readonly automation_id?: string;
  readonly case_id?: string;
  readonly actor: string;
  readonly channel: string;
  /** D-410 slice 9 — the owner approved this very call (an ask they answered): what the first lift knows a payee by,
   *  and whose sums, as they stood with it, are the most the owner approved (§3.6, §4). */
  readonly approved_by_owner?: boolean;
}

/** One payout as the ledger keeps it. */
export interface PayoutLedgerEntry extends Omit<NewPayoutLedgerEntry, 'payee_key'> {
  readonly payout_id: string;
  readonly at: number;
  /** When the vendor was last read for it. */
  readonly read_at?: number;
}

// ════════════════════════════════════════════════════════════════
// The sums (§3.6): per payee, per automation and per case, over a day and over 30 days
// ════════════════════════════════════════════════════════════════

/** The windows the sums are kept over: the last 24 hours and the last 30 days. */
export const PAYOUT_SUM_WINDOWS_MS = { day: 24 * 60 * 60 * 1000, month: 30 * 24 * 60 * 60 * 1000 } as const;

/** Whose sums: one of a payee (its key), an automation, a case, for one term (a payout's sums are not a refund's). */
export type PayoutSumsScope = { readonly term: PayoutLedgerTerm } & (
  | { readonly payee_key: string } | { readonly automation_id: string } | { readonly case_id: string }
);

/** What was paid in each window, per currency (ISO 4217), in the smallest unit as decimal digits. A payout the vendor
 *  shows paid nothing counts for nothing. */
export interface PayoutSums {
  readonly day: Readonly<Record<string, string>>;
  readonly month: Readonly<Record<string, string>>;
}

/** An amount in the smallest unit, in whole units of its currency (`12500` USD → `125.00 USD`). */
export const formatMinorAmount = (minor: string, currency: string): string | undefined => {
  if (!/^-?\d+$/.test(minor)) return undefined;
  const exponent = currencyExponent(currency);
  const negative = minor.startsWith('-');
  const digits = (negative ? minor.slice(1) : minor).padStart(exponent + 1, '0');
  const whole = exponent === 0 ? digits : `${digits.slice(0, -exponent)}.${digits.slice(-exponent)}`;
  return `${negative ? '-' : ''}${whole} ${currency}`;
};

const inEach = (amounts: Readonly<Record<string, string>>): string | undefined => {
  const listed = Object.entries(amounts).filter(([, minor]) => /^\d+$/.test(minor) && BigInt(minor) > 0n)
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([currency, minor]) => { const text = formatMinorAmount(minor, currency); return text === undefined ? [] : [text]; });
  return listed.length === 0 ? undefined : listed.join(' and ');
};

/** One sum's words: "125.00 USD in the last 24 hours, 1,250.00 USD in the last 30 days", or what was not paid. */
export const payoutSumsWords = (sums: PayoutSums): string => {
  const day = inEach(sums.day);
  const month = inEach(sums.month);
  if (month === undefined) return 'nothing in the last 30 days';
  return `${day ?? 'nothing'} in the last 24 hours, ${month} in the last 30 days`;
};

/** The sums an ask shows (§3.6; §17.2: "the ranks, term, cell and sums on an ask ... go in rows the host writes"):
 *  each a grid piece "<label>: <value>", which becomes a row of the ask. */
export const payoutSumsPieces = (
  term: PayoutLedgerTerm,
  sums: { readonly payee?: PayoutSums; readonly automation?: PayoutSums; readonly case?: PayoutSums },
): string[] => {
  const verb = term === 'refund' ? 'refunded' : 'paid';
  const whom = term === 'refund' ? 'this customer' : 'this payee';
  return [
    ...(sums.payee !== undefined ? [`${verb} to ${whom}: ${payoutSumsWords(sums.payee)}`] : []),
    ...(sums.automation !== undefined ? [`${verb} by this automation: ${payoutSumsWords(sums.automation)}`] : []),
    ...(sums.case !== undefined ? [`${verb} in this case: ${payoutSumsWords(sums.case)}`] : []),
  ];
};

/** The ledger as the gate uses it. Each call is synchronous and never throws into the gate. */
export interface PayoutLedgerHooks {
  /** The payouts Recued made that settle a record, to its payee or to one it does not know, newest first. */
  forRecord(ref: PayoutRecordRef): readonly PayoutLedgerEntry[];
  /** Keep one payout; its id. */
  record(entry: NewPayoutLedgerEntry): string;
  /** A payout read again, which the vendor now shows paid nothing. */
  markFailed(payout_id: string): void;
  /** What was paid to a payee, by an automation or in a case, over the sums' windows ending `now`. Absent: no sums. */
  sums?(scope: PayoutSumsScope, now: number): PayoutSums;
  /** D-410 slice 9 — what the lifts read about one payee (§3.6): the owner's last approved payout to them, what changed
   *  since, and the sums against the most the owner approved, in one currency. Absent: no lift opens anything. */
  liftFacts?(query: PayoutLiftQuery): PayoutLiftFacts;
  /** D-410 slice 9 — a payee's payment settings changed through Recued (a Change payment settings action that went
   *  through), and whether the owner approved that change. */
  payeeChanged?(change: PayeeSettingsChange): void;
}

/** D-410 slice 9 — the payee whose standing a lift reads, at one connection of one catalog, for one term. */
export interface PayoutLiftQuery {
  readonly term: PayoutLedgerTerm;
  readonly catalog_slug: string;
  readonly connection: string;
  readonly payee_key: string;
  /** The call's currency: sums are compared in it alone. */
  readonly currency: string;
  /** Inside an AI automation, its id: the automation's sums count too. */
  readonly automation_id?: string;
  readonly now: number;
}

/** D-410 slice 9 — a Change payment settings action that went through for one payee (§3.6: "payment details changed
 *  since the last approved payout"). Recued keeps that it happened and whether the owner approved it, never the details. */
export interface PayeeSettingsChange {
  readonly catalog_slug: string;
  readonly connection: string;
  readonly payee_key: string;
  readonly operation_id: string;
  readonly by_owner: boolean;
  readonly run_id?: string;
}

/** Does a payout in the ledger still pay its record? All but one the vendor shows paid nothing. */
export const payoutStillPays = (entry: { readonly status: PayoutStatus }): boolean => entry.status !== 'failed';
