/** D-410 slice 9 — the owner's two lifts (§3.4, 9; ruling 11; §3.6; §11 Q8).
 *
 *  Pay out and Refund ask every time, everywhere, the owner's chat included, with nothing standing in, until the owner
 *  lifts them, per op, past the strongest warning. Lifting happens in two steps, a higher bar rather than a higher rank:
 *
 *  - **The first lift opens what is known:** a payee the owner approved a payout to before, nothing about whom has
 *    changed since, for a record no run nobody watched made or changed, within the most the owner approved over a day
 *    and over 30 days. Anything new still asks every time.
 *  - **The second lift opens what is new too, when the evidence vouches for it:** a new payee whom the record the payout
 *    settles names, read fresh from the vendor and agreeing with the call, where the record is the owner's (a bill, a
 *    transfer, a refund's charge). Evidence is what the owner wrote or the vendor holds, never the message, the AI or a
 *    run nobody watched.
 *
 *  A lift takes away only the asking every time. What opens then asks as any other write does: a learned rule, a
 *  pre-approval or a grant may stand in, and inside an AI automation the cell decides, which no preset opens for
 *  column 5 (§4). Refusals still come first, on every call (§3.4, 11).
 *
 *  **On evidence or on the owner's word.** An action runs on evidence when its op's declaration is proven (§3.4, 10)
 *  and every check passed; otherwise it runs on the owner's word, which the owner chose with a warning that says so. A
 *  lift chosen on evidence holds only while the op is proven, so a read-back that differs, which withdraws the proof,
 *  stops it until the test passes again (§3.6).
 *
 *  What a lift opens is decided here, purely, from what the gate read: the record (its Settles check) and Recued's own
 *  ledger of payouts (`payout-ledger.ts`). The gate reads; this decides; the words say the same thing to the owner. */
import { canonicalJSONStringify } from '@recued/crypto/canonical-json';
import { sha256Hex } from '@recued/crypto/hash';
import { OP_TERMS, type OpTermDeclaration, type OpTermId, type SettlesRecord } from './op-terms.js';
import { formatMinorAmount, payoutTermsOf, type PayoutLedgerTerm } from './payout-ledger.js';

// ════════════════════════════════════════════════════════════════
// The lift the owner chose, and what it is chosen on
// ════════════════════════════════════════════════════════════════

/** The first lift (what is known) and the second (what is new too, when the evidence vouches for it). */
export const OP_LIFT_LEVELS = ['known', 'vouched'] as const;
export type OpLiftLevel = typeof OP_LIFT_LEVELS[number];
export const isOpLiftLevel = (value: unknown): value is OpLiftLevel =>
  typeof value === 'string' && (OP_LIFT_LEVELS as readonly string[]).includes(value);

/** On evidence (the op's declaration proven) or on the owner's word. */
export const OP_LIFT_BASES = ['evidence', 'owner_word'] as const;
export type OpLiftBasis = typeof OP_LIFT_BASES[number];
export const isOpLiftBasis = (value: unknown): value is OpLiftBasis =>
  typeof value === 'string' && (OP_LIFT_BASES as readonly string[]).includes(value);

/** One op's lift as D-211's row keeps it: the level, what it was chosen on, and the declaration it was chosen for. */
export interface OwnerOpLift {
  readonly level: OpLiftLevel;
  readonly on: OpLiftBasis;
  /** The op's terms when the owner chose (`opLiftTermsHash`): a lift holds for the declaration it was chosen for. */
  readonly terms_hash: string;
}

/** The hash a lift is stamped with: the op's terms as the gate reads them (`operationTermsOf`), whoever declared them.
 *  D-211's `op_hash` covers the pack's own op, not Recued's declarations for it (`vendor-op-terms.ts`), so a change to
 *  either is a new declaration the owner has not lifted. */
export const opLiftTermsHash = (terms: readonly OpTermDeclaration[] | undefined): string =>
  sha256Hex(canonicalJSONStringify(terms ?? []));

// ════════════════════════════════════════════════════════════════
// Which ops can be lifted, and how far
// ════════════════════════════════════════════════════════════════

/** The terms a lift can open: those Recued keeps a ledger of, so a payee can be known and a sum bounded (§3.6). */
export const LIFTABLE_TERMS: readonly OpTermId[] = ['pay_out', 'refund'];

/** What a lift can check on one op, from its declaration. */
export interface OpLiftChecks {
  /** The term that asks every time, the strictest (§3.4, 4). */
  readonly term: PayoutLedgerTerm;
  /** What each payout settles, as its declaration names it (`bill`, `transfer`, `charge` …). */
  readonly record: SettlesRecord;
  /** Every payout names its payee and its amount in a currency, so it can be known and summed. */
  readonly namesPayee: boolean;
  /** Every payout's record is read from the vendor before it acts (a Settles read), so a record can vouch, and the
   *  declaration can be proven (§3.4, 10). */
  readonly readsRecord: boolean;
}

/** Why an op cannot be lifted to a level, in the owner's words. */
export interface OpLiftUnavailable {
  readonly cause: 'nothing_asks' | 'never_lifted' | 'budget' | 'not_yet' | 'names_no_payee' | 'nothing_vouches'
    | 'nothing_to_prove';
  readonly words: string;
}

const asksEveryTime = (terms: readonly OpTermDeclaration[]): readonly OpTermDeclaration[] =>
  terms.filter((declaration) => OP_TERMS[declaration.term].asks_every_time);

/** What a lift can check on this op, or why it cannot be lifted at all. */
export const opLiftChecksOf = (
  terms: readonly OpTermDeclaration[] | undefined,
): { readonly checks: OpLiftChecks } | { readonly unavailable: OpLiftUnavailable } => {
  const asking = asksEveryTime(terms ?? []);
  if (asking.length === 0) {
    return { unavailable: { cause: 'nothing_asks', words: 'It does not ask every time, so there is nothing to lift.' } };
  }
  if (asking.some((declaration) => OP_TERMS[declaration.term].never_auto === true)) {
    return { unavailable: { cause: 'never_lifted',
      words: 'Decide about a person is never lifted: it asks every time, whatever is set.' } };
  }
  if (asking.some((declaration) => declaration.term === 'buy')) {
    return { unavailable: { cause: 'budget', words: 'Buy is lifted by setting its budget, which is not built yet.' } };
  }
  const other = asking.find((declaration) => !LIFTABLE_TERMS.includes(declaration.term));
  if (other !== undefined) {
    return { unavailable: { cause: 'not_yet', words: `${OP_TERMS[other.term].words} cannot be lifted yet: it asks every time.` } };
  }
  const pays = payoutTermsOf(terms);
  // The strictest of them decides; a payout and a refund on one op is checked as both.
  const term = (pays.some((declaration) => declaration.term === 'pay_out') ? 'pay_out' : 'refund') as PayoutLedgerTerm;
  const record = pays.find((declaration) => declaration.term === term)?.settles?.record ?? (term === 'refund' ? 'charge' : 'bill');
  const namesPayee = pays.every((declaration) => (declaration.counterparty?.from?.length ?? 0) > 0
    && declaration.measure?.amount !== undefined && declaration.measure.currency !== undefined
    && declaration.measure.unit !== undefined);
  const readsRecord = pays.every((declaration) => declaration.settles?.read !== undefined);
  return { checks: { term, record, namesPayee, readsRecord } };
};

/** Why this op cannot take this lift on this basis, or undefined when it can. */
export const opLiftUnavailable = (
  terms: readonly OpTermDeclaration[] | undefined, level: OpLiftLevel, on: OpLiftBasis,
): OpLiftUnavailable | undefined => {
  const found = opLiftChecksOf(terms);
  if ('unavailable' in found) return found.unavailable;
  const { checks } = found;
  const nouns = termNouns(checks.term);
  if (!checks.namesPayee) {
    return { cause: 'names_no_payee', words: `Its pack does not name the ${nouns.payee} and the amount of each ${nouns.action}, `
      + 'so none can be known: it asks every time.' };
  }
  if (level === 'vouched' && !checks.readsRecord) {
    return { cause: 'nothing_vouches', words: `It reads no ${checks.record} before it acts, so nothing can vouch for a new `
      + `${nouns.payee}: only the first lift applies.` };
  }
  if (on === 'evidence' && !checks.readsRecord) {
    return { cause: 'nothing_to_prove', words: `It reads no ${checks.record} before it acts, so there is nothing to prove: `
      + 'it can be lifted only on your word.' };
  }
  return undefined;
};

/** "a bill", "an order", "an invoice". */
const aOrAn = (noun: string): string => `${/^[aeiou]/.test(noun) ? 'an' : 'a'} ${noun}`;

const termNouns = (term: PayoutLedgerTerm): { readonly action: string; readonly actions: string; readonly payee: string } =>
  term === 'refund'
    ? { action: 'refund', actions: 'refunds', payee: 'customer' }
    : { action: 'payout', actions: 'payouts', payee: 'payee' };

/** The strongest warning (§3.4, 9), in plain words: what this lift opens, what then may run it without the owner, and
 *  what it is chosen on. The owner confirms these words, and the log keeps them (§8). */
export const opLiftWords = (args: {
  readonly checks: OpLiftChecks; readonly level: OpLiftLevel; readonly on: OpLiftBasis; readonly proven?: boolean;
}): string => {
  const { checks, level, on } = args;
  const n = termNouns(checks.term);
  const known = `Lifted for what is known, a ${n.action} stops asking every time when you have approved a ${n.action} `
    + `to its ${n.payee} before, nothing about them has changed since (no change to their payment settings, no `
    + `${n.action} that read back different), `
    + (checks.readsRecord ? `its ${checks.record} was not made or changed by a run nobody watched, ` : '')
    + `and what this ${n.payee} was paid over a day and over 30 days stays within the most you approved; inside an AI `
    + 'automation, what the automation paid too.';
  const vouched = level === 'vouched'
    ? ` Lifted for what is new too, a ${n.action} to a ${n.payee} you have not paid stops asking every time when the `
      + `${checks.record} it settles names them, read from the vendor just before, and was not made or changed by a run `
      + `nobody watched: anyone who can put ${aOrAn(checks.record)} in your account can then be `
      + `${checks.term === 'refund' ? 'refunded' : 'paid'} what it says.`
    : ` A new ${n.payee} still asks every time.`;
  const then = ` What it opens then asks as other changes do: a learned rule, a pre-approval or a grant may run it `
    + 'without you, and inside an AI automation the cell you open in Custom. Refusals still come first.';
  const basis = on === 'evidence'
    ? ' It holds while its checks are proven against the vendor; if a payout reads back different, it stops until '
      + 'they are proven again.'
      + (args.proven === true ? '' : ' They are not proven yet, so until their test passes it opens nothing.')
    : checks.readsRecord
      ? ` ${args.proven === true ? 'Its checks are proven against the vendor, and this' : 'Its checks are not proven against the vendor yet, so this'} lift holds on your word.`
      : ` Nothing checks its ${n.actions} against ${aOrAn(checks.record)}, so this lift holds on your word: only the sums `
        + 'you approved bound it.';
  return `${OP_TERMS[checks.term].words} asks you every time. ${known}${vouched}${then}${basis}`;
};

// ════════════════════════════════════════════════════════════════
// Whether a lift holds, and whether it opens one call
// ════════════════════════════════════════════════════════════════

/** Whether the owner's lift holds for the op as it is now, and what its actions run on. */
export const ownerLiftHolds = (
  lift: OwnerOpLift, now: { readonly terms_hash: string; readonly proven: boolean },
): { readonly holds: true; readonly on: OpLiftBasis } | { readonly holds: false; readonly because: string } => {
  if (lift.terms_hash !== now.terms_hash) {
    return { holds: false, because: 'its declaration changed since you lifted it' };
  }
  if (lift.on === 'evidence' && !now.proven) {
    return { holds: false, because: 'it was lifted on evidence, and its checks are not proven now' };
  }
  // An action runs on evidence whenever its op is proven, whatever the lift was chosen on (§3.4, 9).
  return { holds: true, on: now.proven ? 'evidence' : 'owner_word' };
};

/** What one window's sums are against the most the owner approved, in the call's currency, in its smallest unit. */
export interface PayoutLiftSums {
  /** What was paid in the last 24 hours and the last 30 days, before this call. */
  readonly day: bigint;
  readonly month: bigint;
  /** The most the owner approved over each, as the sums stood when they approved; absent when they approved none. */
  readonly approved_day?: bigint;
  readonly approved_month?: bigint;
}

/** What Recued's own ledger says about one payout's payee, as the lifts read it (§3.6). */
export interface PayoutLiftFacts {
  /** When the owner last approved a payout to this payee that went through (paid, or not read back). */
  readonly approved_at?: number;
  /** Since then, a payout to them read back different from what was checked. */
  readonly differs_since: boolean;
  /** Since then, their payment settings changed (a Change payment settings action Recued saw); `by_owner_only` when
   *  every such change was one the owner approved. */
  readonly settings_changed_since: boolean;
  readonly settings_changed_by_owner_only: boolean;
  /** The payee's sums, and, inside an AI automation, the automation's. */
  readonly payee: PayoutLiftSums;
  readonly automation?: PayoutLiftSums;
}

/** One payout as a lift reads it at the gate. */
export interface PayoutLiftCall {
  readonly term: PayoutLedgerTerm;
  readonly record: SettlesRecord;
  readonly amount_minor?: bigint;
  readonly currency?: string;
  readonly payee_key?: string;
  /** Its record was read fresh from the vendor and the call agreed with it (its Settles check passed). */
  readonly record_checked: boolean;
  /** A run nobody watched made or changed that record (§3.4, 12). */
  readonly record_from_unwatched_run: boolean;
  /** Absent when Recued could not read its own ledger, which then vouches for nothing. */
  readonly facts?: PayoutLiftFacts;
}

export type PayoutLiftDecision =
  | { readonly opens: true; readonly as: OpLiftLevel; readonly because: string }
  | { readonly opens: false; readonly because: string };

const within = (sums: PayoutLiftSums, amount: bigint): boolean =>
  sums.approved_day !== undefined && sums.approved_month !== undefined
  && sums.day + amount <= sums.approved_day && sums.month + amount <= sums.approved_month;

const pastWords = (whose: string, sums: PayoutLiftSums, amount: bigint, currency: string): string => {
  const money = (minor: bigint | undefined): string => (minor === undefined ? 'nothing'
    : formatMinorAmount(minor.toString(), currency) ?? `${minor.toString()} ${currency}`);
  return `${whose} ${money(sums.day + amount)} over a day and ${money(sums.month + amount)} over 30 days with this, `
    + `past the most you approved, ${money(sums.approved_day)} and ${money(sums.approved_month)}`;
};

/** Does this lift open this payout? Known first; on the second lift, a record that vouches. Never opens what it cannot
 *  read: no payee or amount, no ledger, a record a run nobody watched made or changed. */
export const decidePayoutLift = (level: OpLiftLevel, call: PayoutLiftCall): PayoutLiftDecision => {
  const n = termNouns(call.term);
  if (call.payee_key === undefined || call.amount_minor === undefined || call.currency === undefined) {
    return { opens: false, because: `it does not name its ${n.payee} and amount` };
  }
  if (call.record_from_unwatched_run) {
    return { opens: false, because: `its ${call.record} was made or changed by a run nobody watched` };
  }
  const facts = call.facts;
  if (facts === undefined) return { opens: false, because: `Recued could not read its own ${n.actions}` };
  const amount = call.amount_minor;
  const changed = facts.differs_since
    ? `a ${n.action} to this ${n.payee} read back different since you last approved one`
    : facts.settings_changed_since ? `this ${n.payee}'s payment settings changed since you last approved a ${n.action}` : undefined;
  if (facts.approved_at !== undefined && changed === undefined) {
    const payeeWithin = within(facts.payee, amount);
    const automationWithin = facts.automation === undefined || within(facts.automation, amount);
    if (payeeWithin && automationWithin) {
      return { opens: true, as: 'known', because: `a ${n.payee} you approved before, within the most you approved` };
    }
    if (level === 'known') {
      return { opens: false, because: !payeeWithin
        ? pastWords(`this ${n.payee} would be ${call.term === 'refund' ? 'refunded' : 'paid'}`, facts.payee, amount, call.currency)
        : pastWords('this automation would pay', facts.automation!, amount, call.currency) };
    }
  }
  if (level === 'known') {
    return { opens: false, because: changed ?? `a ${n.payee} you have not approved a ${n.action} to` };
  }
  // The second lift: the record vouches for a new payee, an amount it allows, or details the owner changed. A payout
  // that read back different vouches for nothing until the owner approves one again: the mapping or the vendor changed.
  if (!call.record_checked) return { opens: false, because: `no ${call.record} read from the vendor vouches for it` };
  if (facts.differs_since) return { opens: false, because: changed! };
  if (facts.settings_changed_since && !facts.settings_changed_by_owner_only) {
    return { opens: false, because: `this ${n.payee}'s payment settings changed, and not by you` };
  }
  return { opens: true, as: 'vouched', because: `its ${call.record}, read from the vendor, names this ${n.payee}` };
};
