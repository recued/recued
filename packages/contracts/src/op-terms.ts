/** D-410 slice 1b — the terms and their pieces (§3).
 *
 *  Recued moves no money of its own: packs do, through ops it gates. So an op says what it does by declaring TERMS
 *  ("Pay out", "Send", "Change a record"), each a named set of PIECES, and each piece a role an argument or field
 *  fills and a check the engine runs (ruling 5). The engine checks pieces; the owner sees terms. Recued ranks an
 *  action from what its op declares and the arguments it gets, never from the AI's description of it, and that rank is
 *  Recued's proposal, which the owner may move either way (ruling 8).
 *
 *  ⛔ A PIECE DECLARES A LIMIT, NOT A POWER (§3.4, rule 1). What an op leaves out, the engine takes at its worst: a term
 *  with a piece left out is never in pattern, so it asks every time and never learns. Leaving a piece out never
 *  loosens anything. The checks each piece names arrive with later slices (1c's refusals, 7's learning, 8's sums); a
 *  piece is declared here so that the slice that writes its check finds the role already pointed at.
 *
 *  ⛔ RECUED WRITES THE TERMS (§3.4, rule 5). Packs declare them and no pack ships its own: this file is the closed
 *  list. An author points (which argument or field fills each role); Recued compares (§3.4, rule 10).
 *
 *  Spec: D-410 §3.1 to §3.4, §3.7, §11 Q16, §12 (slice 1b), §15.2, §15.7. */

import type { ActionRank } from './ai-automation-grid.js';
import { compareToolVersions } from './cli-tool-version.js';
import type { RiskTier } from './ingredient.js';
import { TRIPWIRE_LIFT_REASON, type TripwireLiftReason } from './op-tripwires.js';

// ════════════════════════════════════════════════════════════════
// The vocabulary
// ════════════════════════════════════════════════════════════════

/** The seventeen terms of the first release (§3.3). */
export const OP_TERM_IDS = [
  'look_draft', 'create_inside', 'change_record', 'record_payment', 'send', 'reply', 'make_booking', 'pay_out', 'buy',
  'refund', 'take_payment', 'change_owed', 'delete', 'change_payment_settings', 'accept_or_sign', 'change_access',
  'decide_about_person',
] as const;
export type OpTermId = typeof OP_TERM_IDS[number];
export const isOpTermId = (value: unknown): value is OpTermId =>
  typeof value === 'string' && (OP_TERM_IDS as readonly string[]).includes(value);

/** The ten pieces (§3.2), and where a payout is read back (§3.6, slice 8). A piece with no check is not added: it would
 *  read as a control while being decoration. */
export const OP_PIECE_IDS = [
  'counterparty', 'record', 'measure', 'settles', 'prepared_elsewhere', 'undo', 'changes_later_actions', 'discloses',
  'promises', 'purpose', 'read_back',
] as const;
export type OpPieceId = typeof OP_PIECE_IDS[number];
const isOpPieceId = (value: string): value is OpPieceId => (OP_PIECE_IDS as readonly string[]).includes(value);

export interface OpTermDefinition {
  /** The term as the owner sees it. */
  readonly words: string;
  readonly rank: ActionRank;
  /** It asks every time, everywhere, the owner's chat included, until the owner lifts it (§3.4, 9; §11 Q16). */
  readonly asks_every_time: boolean;
  /** Never Auto, whatever the owner lifts: Decide about a person (§3.4, 9). */
  readonly never_auto?: true;
  /** The pieces it needs: one left out keeps it from ever being in pattern (§3.4, 1). */
  readonly pieces: readonly OpPieceId[];
  /** The pieces it may carry beside them. */
  readonly optional: readonly OpPieceId[];
}

/** Any write may name the op that reverses it (Undo), and the read that returns the real roles when the call does not
 *  carry them (Prepared elsewhere). */
const WRITE_EXTRAS: readonly OpPieceId[] = ['prepared_elsewhere', 'undo'];
/** D-410 slice 8 — and an op that moves money may say where what it paid is read back (§3.6). */
const MONEY_EXTRAS: readonly OpPieceId[] = [...WRITE_EXTRAS, 'read_back'];

/** §3.3, exactly. Buy's Settles may give way to a budget the owner sets per merchant or kind and month; that budget is
 *  the owner's setting (slice 9), so here Buy needs its Settles like the rest. */
export const OP_TERMS: Readonly<Record<OpTermId, OpTermDefinition>> = {
  look_draft: { words: 'Look, draft', rank: 1, asks_every_time: false, pieces: [], optional: [] },
  create_inside: { words: 'Create inside', rank: 2, asks_every_time: false, pieces: [], optional: ['undo'] },
  change_record: { words: 'Change a record', rank: 3, asks_every_time: false, pieces: ['record'], optional: WRITE_EXTRAS },
  record_payment: {
    words: 'Record a payment', rank: 3, asks_every_time: false,
    pieces: ['counterparty', 'record', 'measure', 'settles'], optional: WRITE_EXTRAS,
  },
  send: {
    words: 'Send', rank: 4, asks_every_time: false,
    pieces: ['counterparty', 'discloses', 'measure', 'promises', 'purpose'], optional: WRITE_EXTRAS,
  },
  reply: {
    words: 'Reply', rank: 4, asks_every_time: false,
    pieces: ['counterparty', 'discloses', 'measure', 'promises', 'purpose', 'settles'], optional: WRITE_EXTRAS,
  },
  make_booking: {
    words: 'Make a booking', rank: 4, asks_every_time: false,
    pieces: ['counterparty', 'record', 'settles', 'undo'], optional: ['prepared_elsewhere'],
  },
  pay_out: {
    words: 'Pay out', rank: 5, asks_every_time: true, pieces: ['counterparty', 'measure', 'settles'], optional: MONEY_EXTRAS,
  },
  buy: { words: 'Buy', rank: 5, asks_every_time: true, pieces: ['counterparty', 'measure', 'settles'], optional: MONEY_EXTRAS },
  refund: {
    words: 'Refund', rank: 5, asks_every_time: true, pieces: ['counterparty', 'measure', 'settles'], optional: MONEY_EXTRAS,
  },
  take_payment: {
    words: 'Take a payment', rank: 5, asks_every_time: false,
    pieces: ['counterparty', 'measure', 'settles'], optional: MONEY_EXTRAS,
  },
  change_owed: {
    words: 'Change what\'s owed', rank: 5, asks_every_time: false,
    pieces: ['counterparty', 'record', 'measure'], optional: WRITE_EXTRAS,
  },
  delete: { words: 'Delete', rank: 5, asks_every_time: false, pieces: ['record'], optional: WRITE_EXTRAS },
  change_payment_settings: {
    words: 'Change payment settings', rank: 5, asks_every_time: true,
    pieces: ['counterparty', 'changes_later_actions'], optional: WRITE_EXTRAS,
  },
  accept_or_sign: {
    words: 'Accept or sign', rank: 5, asks_every_time: true,
    pieces: ['counterparty', 'record'], optional: ['measure', ...WRITE_EXTRAS],
  },
  change_access: {
    words: 'Change access', rank: 5, asks_every_time: true,
    pieces: ['counterparty', 'changes_later_actions'], optional: WRITE_EXTRAS,
  },
  decide_about_person: {
    words: 'Decide about a person', rank: 5, asks_every_time: true, never_auto: true,
    pieces: ['counterparty', 'record'], optional: WRITE_EXTRAS,
  },
};

// ════════════════════════════════════════════════════════════════
// A declaration: which argument or field fills each role
// ════════════════════════════════════════════════════════════════

/** Where a role's value is read: an argument of the call, or a field of what the op's Prepared elsewhere read returned
 *  (§3.2). Recued reads it; the author only points (§3.4, 10). An object, so a later slice can add to it. An `arg` may be
 *  a dot path into an argument (`values.customer`, as a Records op nests what it writes), its first segment the
 *  argument's name. */
export type OpRoleSource = { readonly arg: string } | { readonly read: string };

/** Who an op reaches: a person, an account at a vendor, a mailing list, or the public (a review reply, a post). */
export const COUNTERPARTY_KINDS = ['person', 'account', 'list', 'public'] as const;
export type CounterpartyKind = typeof COUNTERPARTY_KINDS[number];
/** How much, and which way: money out, money in, or a count. */
export const MEASURE_KINDS = ['money_out', 'money_in', 'count'] as const;
export type MeasureKind = typeof MEASURE_KINDS[number];
/** A money amount as the vendor sends it: in the currency's smallest unit (cents), or in whole units with decimals. */
export const MONEY_UNITS = ['minor', 'major'] as const;
export type MoneyUnit = typeof MONEY_UNITS[number];
/** The record an action answers (§3.3). */
export const SETTLES_RECORDS = [
  'bill', 'invoice', 'job', 'charge', 'message', 'order', 'quote', 'request', 'payment', 'transfer',
  // D-410 part 5c — a booking moved or cancelled (§7.5).
  'booking',
] as const;
export type SettlesRecord = typeof SETTLES_RECORDS[number];
/** What an action changes for later ones: whose payment details, pay or payout schedule, or who can see or act. */
export const LATER_ACTION_CHANGES = ['payment_details', 'pay', 'payout_schedule', 'access'] as const;
export type LaterActionChange = typeof LATER_ACTION_CHANGES[number];
/** What a message is for: an answer, a notice about something the counterparty has with the owner, or outreach. */
export const MESSAGE_PURPOSES = ['answer', 'notice', 'outreach'] as const;
export type MessagePurpose = typeof MESSAGE_PURPOSES[number];

/** D-410 slice 1c — a condition the author puts on the settled record's own data, as the pack's read returns it (§3.4,
 *  10): "a Xero bill must be authorised, an invoice still open". It only refuses, and never counts as proof. It must
 *  name a field of the record: a condition that reads nothing is refused when the pack is validated. */
export interface OpTermCondition {
  /** A dot path into what the read returns. */
  readonly field: string;
  readonly is?: string | number | boolean;
  readonly in?: readonly (string | number)[];
  readonly not_in?: readonly (string | number)[];
  readonly at_least?: number;
  readonly above?: number;
  /** Why it refuses when the record fails it, in the owner's words ("the bill is not authorised"). */
  readonly says: string;
  /** What would let it through, at the record ("authorise it in Xero"). */
  readonly fix?: string;
}

/** D-410 slice 1c — the pack's own read that returns the record a call settles, which Recued makes, fresh, before every
 *  call and compares the call against (§3.4, 10 and 11). The author points; Recued writes every comparison. */
export interface OpSettlesRead {
  /** One of the pack's reads. */
  readonly op: string;
  /** Its arguments, each from one of the call's (read argument → call argument). */
  readonly args: Readonly<Record<string, string>>;
  /** Where the record is in what the read returns (a Records `get` answers `{ record }`): nothing there is no record.
   *  Absent: the read returns the record itself. The fields below are read from the record. */
  readonly record_at?: string;
  /** Where the record's own values are, in the record (dot paths). */
  readonly fields?: {
    readonly counterparty?: string;
    /** How much is still due on it, or, for a payment recorded, the payment's own amount. */
    readonly due?: string;
    readonly currency?: string;
    readonly state?: string;
  };
  /** The unit `due` is in. Required with `due`. */
  readonly due_unit?: MoneyUnit;
  /** The currency `due` is in when the record names none (ISO 4217). One of this or `fields.currency` goes with `due`. */
  readonly currency_code?: string;
  /** States in which the record is settled already (a bill paid): another action on it is refused. A payout that
   *  failed, was returned or was cancelled settled nothing, so its states are never here (§3.4, 12). */
  readonly done?: readonly string[];
  /** States in which an action on it is under way (a payout pending): another is refused until it ends. */
  readonly under_way?: readonly string[];
  readonly conditions?: readonly OpTermCondition[];
}

/** D-410 slice 8 — an argument of the read a payout is read back with: one of the call's own, or a field of what the
 *  call returned (the payout's id at the vendor, say), inside the executor's `{ status, headers, result }`. */
export type OpReadBackArg = { readonly arg: string } | { readonly result: string };

/** D-410 slice 8 — where what a payout paid is read back (§3.6): one of the pack's reads, made right after the call
 *  and again before another payout of the same record, and where in what it returns the vendor says what was paid. */
export interface OpReadBack {
  readonly op: string;
  readonly args: Readonly<Record<string, OpReadBackArg>>;
  /** Where the payout is in what the read returns (`result`, inside the executor's envelope). */
  readonly record_at?: string;
  readonly fields: {
    readonly counterparty?: string;
    readonly amount?: string;
    readonly currency?: string;
    readonly state?: string;
    /** What it settled, as the vendor kept it: the payment a refund went back to. */
    readonly settles?: string;
  };
  readonly amount_unit?: MoneyUnit;
  /** The states in which it paid nothing: failed, returned, cancelled or reversed (§3.4, 12). */
  readonly failed?: readonly (string | boolean)[];
}

/** D-410 slice 12e, its fourth part — a condition on a call's own arguments (`when_any`): the argument at `arg` (a path,
 *  as `argAtPath` reads a call's) is set, to anything when `not_in` is absent, else to a value outside it. */
export interface OpTermCallCondition {
  readonly arg: string;
  readonly not_in?: readonly (string | number | boolean)[];
}

export interface OpTermDeclaration {
  readonly term: OpTermId;
  readonly counterparty?: { readonly kind: CounterpartyKind; readonly from?: readonly OpRoleSource[] };
  readonly record?: { readonly from: readonly OpRoleSource[] };
  readonly measure?: {
    readonly kind: MeasureKind;
    readonly amount?: OpRoleSource;
    readonly currency?: OpRoleSource | { readonly code: string };
    readonly unit?: MoneyUnit;
  };
  readonly settles?: { readonly record: SettlesRecord; readonly from: OpRoleSource; readonly read?: OpSettlesRead };
  /** The read that returns the real roles, called with these of the call's own arguments (read arg → call arg). */
  readonly prepared_elsewhere?: { readonly op: string; readonly args: Readonly<Record<string, string>> };
  readonly undo?: { readonly op: string; readonly within_hours?: number };
  readonly changes_later_actions?: { readonly changes: LaterActionChange };
  readonly discloses?: { readonly from: readonly OpRoleSource[] };
  readonly promises?: { readonly from: readonly OpRoleSource[] };
  readonly purpose?: { readonly is: MessagePurpose };
  readonly read_back?: OpReadBack;
  /** D-410 slice 12e, its fourth part (the owner: "do (a)") — the calls this term holds for, by their own arguments: a
   *  call any one of these holds for; every call when absent. The gate decides a call by the terms that hold for it
   *  (`termsForCall`), a step read before its run by those that may (`termsAStepMayCall`); what is stamped with an
   *  op's terms (an owner's check, a lift: `opLiftTermsHash`) and what reads an op without a call (its proposed rank,
   *  its lift) take them all, so none asks less than the gate. Recued's own declarations only: a pack's terms hold for
   *  every call, and the pack validator refuses it there (`terms_when_any_not_for_packs`). ⚠ An op that declares one
   *  keeps a term that holds for every call, so no call of it reads as declaring none. */
  readonly when_any?: readonly OpTermCallCondition[];
}

/** The pieces a declaration's term needs and leaves out. */
export const missingPieces = (declaration: OpTermDeclaration): readonly OpPieceId[] =>
  OP_TERMS[declaration.term].pieces.filter((piece) => declaration[piece] === undefined);

// ════════════════════════════════════════════════════════════════
// What an op's terms say about one call
// ════════════════════════════════════════════════════════════════

export interface OpTermsVerdict {
  /** The strictest term, which decides (§3.4, 4): the highest rank, one that asks every time first. */
  readonly term: OpTermId;
  readonly rank: ActionRank;
  /** The strictest term that asks every time, if any does. */
  readonly asksEveryTime?: OpTermId;
  /** Each term that leaves out a piece it needs, with what it leaves out. */
  readonly incomplete: readonly { readonly term: OpTermId; readonly missing: readonly OpPieceId[] }[];
  readonly neverAuto: boolean;
  /** D-410 ruling 35 — a term reaches the public (a reply under a comment, a post): inside an AI automation it asks
   *  every time and the owner's yes teaches nothing, whatever its cell, its rank and the owner's lift, since what is
   *  said in public cannot be unsaid. Absent when none does. */
  readonly reachesPublic?: true;
}

const strictness = (term: OpTermId): number => OP_TERMS[term].rank * 2 + (OP_TERMS[term].asks_every_time ? 1 : 0);

/** The verdict of an op's terms, or undefined for an op that declares none (rule 6 ranks it, §3.4). */
export const opTermsVerdict = (terms: readonly OpTermDeclaration[] | undefined): OpTermsVerdict | undefined => {
  if (terms === undefined || terms.length === 0) return undefined;
  const ordered = [...terms].sort((a, b) => strictness(b.term) - strictness(a.term));
  const deciding = ordered[0]!.term;
  const asks = ordered.find((declaration) => OP_TERMS[declaration.term].asks_every_time)?.term;
  return {
    term: deciding,
    rank: OP_TERMS[deciding].rank,
    ...(asks !== undefined ? { asksEveryTime: asks } : {}),
    incomplete: terms.flatMap((declaration) => {
      const missing = missingPieces(declaration);
      return missing.length > 0 ? [{ term: declaration.term, missing }] : [];
    }),
    neverAuto: terms.some((declaration) => OP_TERMS[declaration.term].never_auto === true),
    ...(terms.some((declaration) => declaration.counterparty?.kind === 'public') ? { reachesPublic: true as const } : {}),
  };
};

// ════════════════════════════════════════════════════════════════
// "Asks every time" as a reason the gate carries (§15.2)
// ════════════════════════════════════════════════════════════════

/** One lift reason for each term that asks every time. Every standing permission checks it: no session grant, learned
 *  rule, pre-approval, standing closure or quality delegation stands in for it (`reviewedEachTime`,
 *  `resolveQualityGateDecision`, `standingClosureAdmits`), and the two places that re-read a stored provenance accept
 *  it (`isCheckpoint`, `readAuthorizationProvenance`). */
export const TERM_LIFT_REASONS = [
  'term_pay_out', 'term_buy', 'term_refund', 'term_change_payment_settings', 'term_accept_or_sign',
  'term_change_access', 'term_decide_about_person',
] as const;
export type TermLiftReason = typeof TERM_LIFT_REASONS[number];
export const isTermLiftReason = (value: unknown): value is TermLiftReason =>
  typeof value === 'string' && (TERM_LIFT_REASONS as readonly string[]).includes(value);
export const termLiftReason = (term: OpTermId): TermLiftReason | undefined => {
  const reason = `term_${term}`;
  return isTermLiftReason(reason) ? reason : undefined;
};

/** D-410 slice 2 — every reason a declaration makes an op ask each time with nothing standing in: a term's that asks
 *  every time, and a standing tripwire's in a run nobody watches (§3.5; §3.4, 6). Every stand-in and both re-readers of
 *  a stored provenance read this one predicate, so neither reason can be stood in for where the other cannot. */
export type EveryTimeLiftReason = TermLiftReason | TripwireLiftReason | ChangedValueLiftReason | MessageGapLiftReason;
export const isEveryTimeLiftReason = (value: unknown): value is EveryTimeLiftReason =>
  isTermLiftReason(value) || value === TRIPWIRE_LIFT_REASON || value === CHANGED_VALUE_LIFT_REASON || value === MESSAGE_GAP_LIFT_REASON;

/** D-429 §3.2 — an AI left a placeholder in words someone else will receive. Only the owner can send them as they stand. */
export const MESSAGE_GAP_LIFT_REASON = 'message_gap' as const;
export type MessageGapLiftReason = typeof MESSAGE_GAP_LIFT_REASON;

/** 2026-12-25 — an automation's write over a value changed since it last wrote it: the owner's correction, most often
 *  (the server's `changed-since-written.ts`). No declaration makes it ask, the record does; nothing stands in for it
 *  either, or "Always allow" would put a bill's old amount back over the one the owner set. */
export const CHANGED_VALUE_LIFT_REASON = 'changed_value' as const;
export type ChangedValueLiftReason = typeof CHANGED_VALUE_LIFT_REASON;

/** The term this op's declaration makes ask every time, if any: the strictest one. */
export const termThatAsksEveryTime = (terms: readonly OpTermDeclaration[] | undefined): OpTermId | undefined =>
  opTermsVerdict(terms)?.asksEveryTime;

// ════════════════════════════════════════════════════════════════
// Recued's own records packs: terms from the binding (§12, 1b)
// ════════════════════════════════════════════════════════════════

const RECORDS_LOOK_ACTIONS: ReadonlySet<string> = new Set(['get', 'get_many', 'search', 'count', 'aggregate']);

/** The terms of a Records op, from its binding: Recued's own store, whose every action Recued knows. A read looks; a
 *  create or an import creates inside Recued, where only the owner sees it; an update or an upsert changes a record and
 *  a delete deletes one, each naming its record by `id`, which the store keys every row by (all 115 such ops in the
 *  corpus take it, 2026-12-01). A batch takes the strictest action it may contain, and names no single record. An
 *  action Recued does not know yields none, so rule 6 ranks it. An explicit declaration on the op wins over this. */
export const recordsOpTerms = (
  binding: { readonly action?: unknown; readonly allow?: readonly { readonly action?: unknown }[] } | undefined,
): readonly OpTermDeclaration[] | undefined => {
  const action = binding?.action;
  if (typeof action !== 'string') return undefined;
  const byId = { record: { from: [{ arg: 'id' }] } };
  if (RECORDS_LOOK_ACTIONS.has(action)) return [{ term: 'look_draft' }];
  if (action === 'create' || action === 'import') return [{ term: 'create_inside' }];
  if (action === 'update' || action === 'upsert') return [{ term: 'change_record', ...byId }];
  if (action === 'delete') return [{ term: 'delete', ...byId }];
  if (action !== 'batch') return undefined;
  const allowed = new Set((Array.isArray(binding?.allow) ? binding.allow : []).map((pair) => pair?.action));
  // A batch that says nothing of what it may contain is taken at its worst.
  if (allowed.size === 0 || allowed.has('delete')) return [{ term: 'delete' }];
  if (allowed.has('update') || allowed.has('upsert')) return [{ term: 'change_record' }];
  return [{ term: 'create_inside' }];
};

/** D-410 slice 2 — Recued's own declarations for the Records ops of its own packs that move money in the books,
 *  keyed `<publisher>/<pack_slug>:<op>` (§11 Q11, Q13). Held here rather than in the packs: a pack whose ops carry
 *  terms needs a server that reads them, so declaring them in `invoice-book.json` would keep it off every older server
 *  and, until a release names the floor, off every development server too. These are the ops the tripwires flag
 *  (`op-tripwires.ts`), declared first so nothing changes for them (§12, 2): each declares a Measure, which answers its
 *  flag, and none a Settles read, so the record check (slice 1c) refuses none of them and a partial payment still
 *  records. Explicit terms in a pack still win (`operationTermsOf`). Recorded in the books, never moved: Record a payment
 *  is Q13's own example, and Refund, which asks every time, is a payout's term, not a refund's record. */
const RECUED_INVOICE_SETTLES = { record: 'invoice', from: { arg: 'values.invoice_ref' } } as const;
export const RECUED_RECORDS_OP_DECLARATIONS: Readonly<Record<string, readonly OpTermDeclaration[]>> = {
  // A payment the customer made, recorded against their invoice. Who paid is the invoice's client and the currency the
  // invoice's, neither in the call (`invoice_ref` is a typed `invoice/<id>`, which no read of the pack takes), so the
  // Counterparty and the Measure's currency are left out: taken at their worst (§3.4, 1), which only asks more.
  'recued-core/invoice-book:payment.create': [{
    term: 'record_payment', record: { from: [{ arg: 'values.invoice_ref' }] },
    measure: { kind: 'money_in', amount: { arg: 'values.amount' }, unit: 'major' }, settles: RECUED_INVOICE_SETTLES,
  }],
  'recued-core/invoice-book:payment.update': [{
    term: 'record_payment', record: { from: [{ arg: 'id' }] },
    measure: { kind: 'money_in', amount: { arg: 'set.amount' }, unit: 'major' },
    settles: { record: 'invoice', from: { arg: 'set.invoice_ref' } },
  }],
  // Removing a recorded payment raises what the invoice still owes, and deletes the row. The call names only the row.
  'recued-core/invoice-book:payment.delete': [
    { term: 'change_owed', record: { from: [{ arg: 'id' }] }, measure: { kind: 'money_in', unit: 'major' } },
    { term: 'delete', record: { from: [{ arg: 'id' }] } },
  ],
  // A refund made outside Recued, recorded: money out of the books, in the refund's own currency.
  'recued-core/invoice-book:refund.create': [{
    term: 'record_payment', record: { from: [{ arg: 'values.invoice_ref' }] },
    measure: { kind: 'money_out', amount: { arg: 'values.amount' }, currency: { arg: 'values.currency' }, unit: 'major' },
    settles: RECUED_INVOICE_SETTLES,
  }],
  'recued-core/invoice-book:refund_reversal.create': [{
    term: 'record_payment', record: { from: [{ arg: 'values.invoice_ref' }] },
    measure: { kind: 'money_in', amount: { arg: 'values.amount' }, currency: { arg: 'values.currency' }, unit: 'major' },
    settles: RECUED_INVOICE_SETTLES,
  }],
  // A rent charge raised against a contract: what the tenant owes changes, in the contract's currency.
  'recued-core/rental-book:charge.create': [{
    term: 'change_owed', record: { from: [{ arg: 'values.contract_ref' }] },
    measure: { kind: 'money_in', amount: { arg: 'values.amount' }, unit: 'major' },
  }],
  // D-410 slice 12e, its fourth part — declared before any of Rental Book's writes is offered to a turn (ruling 34;
  // none is: `AI_AUTOMATION_TURN_TOOLS`). Neither op is flagged, and only a contract's end asks every time, so the
  // owner's own runs change only there (`end-tenancy`). A payment the tenant made, recorded against their contract:
  // who paid is the contract's tenant and the currency the owner's, neither in the call, so the Counterparty, the
  // Measure's currency and Settles are left out, taken at their worst (§3.4, 1).
  'recued-core/rental-book:receipt.create': [{
    term: 'record_payment', record: { from: [{ arg: 'values.contract_ref' }] },
    measure: { kind: 'money_in', amount: { arg: 'values.amount' }, unit: 'major' },
  }],
  // A contract's rent changed: what the tenant owes from then on (`set-contract-rent`). The one op changes every field
  // of a contract, its end included (`end-tenancy`), so a call that sets no rent leaves the amount out, taken at its
  // worst. Its end is Accept or sign (the owner: "do (a)"), which asks every time everywhere, the owner's own runs
  // included, so it holds only for a call that ends the tenancy: one that sets its status to anything but active, or
  // sets its end date, either of which ends its rent (`raise-period-charges` charges only an active contract whose end
  // date has not passed), as `end-tenancy` sets both. A call that changes only its rent, or its note, asks as it did.
  // Who the tenant is is not in the call, so the Counterparty is left out, taken at its worst.
  'recued-core/rental-book:rental_contract.update': [
    {
      term: 'change_owed', record: { from: [{ arg: 'id' }] },
      measure: { kind: 'money_in', amount: { arg: 'set.rent' }, unit: 'major' },
    },
    {
      term: 'accept_or_sign', record: { from: [{ arg: 'id' }] },
      when_any: [{ arg: 'set.status', not_in: ['active'] }, { arg: 'set.end_date' }],
    },
  ],
};

/** Recued's own declaration for one of its Records ops, if it holds one. */
export const recuedRecordsOpDeclaration = (
  owner: { readonly publisher?: unknown; readonly pack_slug?: unknown } | undefined, operation: string,
): readonly OpTermDeclaration[] | undefined =>
  typeof owner?.publisher === 'string' && typeof owner.pack_slug === 'string'
    ? RECUED_RECORDS_OP_DECLARATIONS[`${owner.publisher}/${owner.pack_slug}:${operation}`] : undefined;

// ════════════════════════════════════════════════════════════════
// Validation: what a pack may declare
// ════════════════════════════════════════════════════════════════

export interface OpTermIssue {
  readonly severity: 'error' | 'warn';
  /** Without a prefix: the composition validator adds its own (`composition_operation_`). */
  readonly code: string;
  readonly path: string;
  readonly message: string;
}

export interface OpTermValidationContext {
  /** The op's own argument names. */
  readonly argKeys: ReadonlySet<string>;
  readonly risk: RiskTier;
  /** The pack's ops, by name, with their risk, for Prepared elsewhere and Undo. */
  readonly packOps?: ReadonlyMap<string, { readonly risk: RiskTier; readonly argKeys: ReadonlySet<string> }>;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const oneOf = <T extends string>(list: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (list as readonly string[]).includes(value);

const scalar = (value: unknown): value is string | number | boolean =>
  typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));
const pathOk = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.split('.').every((segment) => segment.length > 0);
const CONDITION_COMPARATORS = ['is', 'in', 'not_in', 'at_least', 'above'] as const;

/** D-410 slice 8 — does a path name one of the op's arguments, as `argAtPath` reads it: an argument itself (`id`, or a
 *  REST op's dotted `body.amount`), or a field inside one (`values.amount`, `body.counterparty.transferInstrumentId`)? */
const argPathKnown = (argKeys: ReadonlySet<string>, path: string): boolean =>
  [...argKeys].some((key) => path === key || path.startsWith(`${key}.`));

/** D-410 slice 1c — the read a Settles piece makes, as authored (§3.4, 10): one of the pack's reads, called with the
 *  call's own arguments; where the record's values are in what it returns; and the author's conditions, each of which
 *  must read a field. Two declarations that would make a check compare the call with itself are refused: a read
 *  chosen by the call's own payee or amount (it returns whatever matches them), and a payee or amount read back from
 *  the very field of the very read it is compared with. */
const settlesReadIssues = (
  raw: unknown, entry: Readonly<Record<string, unknown>>, context: OpTermValidationContext, at: string,
  add: (severity: OpTermIssue['severity'], code: string, path: string, message: string) => void,
): void => {
  if (!isObject(raw)) {
    add('error', 'terms_piece_shape', at, 'read must be an object naming one of the pack\'s reads');
    return;
  }
  const named = context.packOps === undefined || !nonEmpty(raw.op) ? undefined : context.packOps.get(raw.op);
  // Its arguments are checked against it only when it is a read: a write named here is refused as itself.
  const read = named?.risk === 'read' ? named : undefined;
  if (!nonEmpty(raw.op)) {
    add('error', 'terms_piece_shape', `${at}.op`, 'op must name one of the pack\'s reads');
  } else if (context.packOps !== undefined && read === undefined) {
    add('error', 'terms_settles_read_op', `${at}.op`, `'${raw.op}' is not one of this pack's reads`);
  }
  if (!isObject(raw.args) || Object.keys(raw.args).length === 0) {
    add('error', 'terms_piece_shape', `${at}.args`, 'args must map the read\'s arguments to this call\'s');
  } else {
    for (const [readArg, callArg] of Object.entries(raw.args)) {
      if (!pathOk(callArg) || !argPathKnown(context.argKeys, callArg)) {
        add('error', 'terms_arg_unknown', `${at}.args.${readArg}`, `'${String(callArg)}' is not one of this op's arguments`);
      }
      if (read !== undefined && !read.argKeys.has(readArg)) {
        add('error', 'terms_prepared_arg', `${at}.args.${readArg}`, `'${String(raw.op)}' takes no '${readArg}'`);
      }
    }
  }
  if (raw.record_at !== undefined && !pathOk(raw.record_at)) {
    add('error', 'terms_piece_shape', `${at}.record_at`, 'record_at must be a dot path into what the read returns');
  }
  const fields = raw.fields;
  if (fields !== undefined && !isObject(fields)) {
    add('error', 'terms_piece_shape', `${at}.fields`, 'fields must be an object of paths into what the read returns');
  }
  const field = (name: string): unknown => (isObject(fields) ? fields[name] : undefined);
  if (isObject(fields)) {
    for (const [name, path] of Object.entries(fields)) {
      if (!['counterparty', 'due', 'currency', 'state'].includes(name)) {
        add('error', 'terms_key_unknown', `${at}.fields.${name}`, `'${name}' is not a field Recued compares`);
      } else if (!pathOk(path)) {
        add('error', 'terms_piece_shape', `${at}.fields.${name}`, `${name} must be a dot path into what the read returns`);
      }
    }
  }
  if (field('due') !== undefined) {
    if (!oneOf(MONEY_UNITS, raw.due_unit)) {
      add('error', 'terms_piece_shape', `${at}.due_unit`, 'due_unit must say whether due is in the smallest unit (minor) or whole units (major)');
    }
    const code = raw.currency_code;
    if (field('currency') === undefined && code === undefined) {
      add('error', 'terms_piece_shape', `${at}.currency_code`, 'due needs its currency: fields.currency or currency_code');
    }
    if (code !== undefined && (typeof code !== 'string' || !/^[A-Z]{3}$/.test(code))) {
      add('error', 'terms_piece_shape', `${at}.currency_code`, 'currency_code must be an ISO 4217 code');
    }
  }
  for (const key of ['done', 'under_way'] as const) {
    const states = raw[key];
    if (states === undefined) continue;
    if (!Array.isArray(states) || states.length === 0 || !states.every(nonEmpty)) {
      add('error', 'terms_piece_shape', `${at}.${key}`, `${key} must be a non-empty list of the record's states`);
    } else if (field('state') === undefined) {
      add('error', 'terms_piece_shape', `${at}.${key}`, `${key} needs fields.state, where the record says its state`);
    }
  }
  const conditions = raw.conditions;
  if (conditions !== undefined) {
    if (!Array.isArray(conditions)) {
      add('error', 'terms_piece_shape', `${at}.conditions`, 'conditions must be a list');
    } else {
      conditions.forEach((condition, i) => {
        const where = `${at}.conditions[${i}]`;
        if (!isObject(condition)) { add('error', 'terms_piece_shape', where, 'a condition must be an object'); return; }
        if (!pathOk(condition.field)) {
          add('error', 'terms_condition_reads_nothing', `${where}.field`,
            'a condition must name a field of what the read returns; one that reads nothing proves nothing');
        }
        const comparators = CONDITION_COMPARATORS.filter((name) => condition[name] !== undefined);
        if (comparators.length !== 1) {
          add('error', 'terms_piece_shape', where, `a condition takes exactly one of ${CONDITION_COMPARATORS.join(', ')}`);
        }
        if (condition.is !== undefined && !scalar(condition.is)) {
          add('error', 'terms_piece_shape', `${where}.is`, 'is must be a string, a number or true or false');
        }
        for (const list of ['in', 'not_in'] as const) {
          const values = condition[list];
          if (values !== undefined && (!Array.isArray(values) || values.length === 0
            || !values.every((v) => typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v))))) {
            add('error', 'terms_piece_shape', `${where}.${list}`, `${list} must be a non-empty list of strings or numbers`);
          }
        }
        for (const bound of ['at_least', 'above'] as const) {
          const value = condition[bound];
          if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value))) {
            add('error', 'terms_piece_shape', `${where}.${bound}`, `${bound} must be a number`);
          }
        }
        if (!nonEmpty(condition.says)) {
          add('error', 'terms_piece_shape', `${where}.says`, 'says must say why it refuses, in the owner\'s words');
        }
        if (condition.fix !== undefined && !nonEmpty(condition.fix)) {
          add('error', 'terms_piece_shape', `${where}.fix`, 'fix must say what would let it through');
        }
      });
    }
  }
  // ⛔ A COMPARISON OF THE CALL WITH ITSELF (`payee = payee`). A read the call's own payee or amount chooses returns a
  // record that has them by construction; a payee or amount read back from the field it is compared with is the same
  // value on both sides. Either way the check could never refuse, so the pack is refused.
  const callArgsOf = (piece: unknown, key: 'from' | 'amount'): string[] => {
    if (!isObject(piece)) return [];
    const sources = key === 'from' ? piece.from : piece.amount;
    return (Array.isArray(sources) ? sources : [sources]).flatMap((source) =>
      isObject(source) && nonEmpty(source.arg) ? [source.arg] : []);
  };
  const choosing = isObject(raw.args) ? new Set(Object.values(raw.args).filter(nonEmpty)) : new Set<string>();
  for (const [piece, key, side] of [['counterparty', 'from', 'payee'], ['measure', 'amount', 'amount']] as const) {
    for (const arg of callArgsOf(entry[piece], key)) {
      if (choosing.has(arg)) {
        add('error', 'terms_compares_itself', `${at}.args`,
          `the read is chosen by the call's own ${side} ('${arg}'), so the record it returns always matches it`);
      }
    }
  }
  const prepared = isObject(entry.prepared_elsewhere) ? entry.prepared_elsewhere.op : undefined;
  if (prepared !== undefined && prepared === raw.op) {
    const readBack = (piece: unknown, key: 'from' | 'amount'): string[] => {
      if (!isObject(piece)) return [];
      const sources = key === 'from' ? piece.from : piece.amount;
      return (Array.isArray(sources) ? sources : [sources]).flatMap((source) =>
        isObject(source) && nonEmpty(source.read) ? [source.read] : []);
    };
    for (const [piece, key, own] of [['counterparty', 'from', 'counterparty'], ['measure', 'amount', 'due']] as const) {
      if (readBack(entry[piece], key).includes(field(own) as string)) {
        add('error', 'terms_compares_itself', `${at}.fields.${own}`,
          `the call's ${own === 'due' ? 'amount' : 'payee'} is read from this same field, so the record is compared with itself`);
      }
    }
  }
};

/** The fields a read-back reads (`OpReadBack.fields`). */
const READ_BACK_FIELDS = ['counterparty', 'amount', 'currency', 'state', 'settles'] as const;

/** D-410 slice 8 — the read a payout is read back with (§3.6), as authored: one of the pack's reads, called with the
 *  call's own arguments or with what it returned; where in what it returns the payee, the amount, its currency, its
 *  state and what it settled are; and the states in which it paid nothing. A read-back that reads none of the payee,
 *  the amount or what it settled compares nothing, and one chosen by the call's own payee or amount returns whatever
 *  matches them: either is refused, as a Settles read would be. */
const readBackIssues = (
  raw: Readonly<Record<string, unknown>>, entry: Readonly<Record<string, unknown>>, context: OpTermValidationContext, at: string,
  add: (severity: OpTermIssue['severity'], code: string, path: string, message: string) => void,
): void => {
  const named = context.packOps === undefined || !nonEmpty(raw.op) ? undefined : context.packOps.get(raw.op);
  const read = named?.risk === 'read' ? named : undefined;
  if (!nonEmpty(raw.op)) {
    add('error', 'terms_piece_shape', `${at}.op`, 'op must name one of the pack\'s reads');
  } else if (context.packOps !== undefined && read === undefined) {
    add('error', 'terms_read_back_op', `${at}.op`, `'${raw.op}' is not one of this pack's reads`);
  }
  const ownRoleArgs = new Set([
    ...(isObject(entry.counterparty) && Array.isArray(entry.counterparty.from) ? entry.counterparty.from : []),
    ...(isObject(entry.measure) ? [entry.measure.amount] : []),
  ].flatMap((source) => (isObject(source) && nonEmpty(source.arg) ? [source.arg] : [])));
  if (!isObject(raw.args) || Object.keys(raw.args).length === 0) {
    add('error', 'terms_piece_shape', `${at}.args`, 'args must map the read\'s arguments to this call\'s, or to what it returned');
  } else {
    for (const [readArg, source] of Object.entries(raw.args)) {
      const where = `${at}.args.${readArg}`;
      if (!isObject(source) || Object.keys(source).length !== 1 || !(nonEmpty(source.arg) || nonEmpty(source.result))) {
        add('error', 'terms_source_shape', where,
          'a read-back argument is { "arg": "<argument>" } or { "result": "<field of what the call returned>" }');
        continue;
      }
      if (nonEmpty(source.arg) && (!pathOk(source.arg) || !argPathKnown(context.argKeys, source.arg))) {
        add('error', 'terms_arg_unknown', where, `'${source.arg}' is not one of this op's arguments`);
      }
      if (nonEmpty(source.arg) && ownRoleArgs.has(source.arg)) {
        add('error', 'terms_compares_itself', where,
          `the read-back is chosen by the call's own payee or amount ('${source.arg}'), so what it returns always matches it`);
      }
      if (nonEmpty(source.result) && !pathOk(source.result)) {
        add('error', 'terms_piece_shape', where, 'result must be a dot path into what the call returned');
      }
      if (read !== undefined && !read.argKeys.has(readArg)) {
        add('error', 'terms_prepared_arg', where, `'${String(raw.op)}' takes no '${readArg}'`);
      }
    }
  }
  if (raw.record_at !== undefined && !pathOk(raw.record_at)) {
    add('error', 'terms_piece_shape', `${at}.record_at`, 'record_at must be a dot path into what the read returns');
  }
  const fields = raw.fields;
  if (!isObject(fields) || Object.keys(fields).length === 0) {
    add('error', 'terms_piece_shape', `${at}.fields`, 'fields must say where the read returns what was paid');
  } else {
    for (const [name, path] of Object.entries(fields)) {
      if (!(READ_BACK_FIELDS as readonly string[]).includes(name)) {
        add('error', 'terms_key_unknown', `${at}.fields.${name}`, `'${name}' is not a field Recued reads back`);
      } else if (!pathOk(path)) {
        add('error', 'terms_piece_shape', `${at}.fields.${name}`, `${name} must be a dot path into what the read returns`);
      }
    }
    if (fields.counterparty === undefined && fields.amount === undefined && fields.settles === undefined) {
      add('error', 'terms_read_back_reads_nothing', `${at}.fields`,
        'a read-back must read the payee, the amount or what it settled; one that compares nothing proves nothing');
    }
    if (fields.amount !== undefined && !oneOf(MONEY_UNITS, raw.amount_unit)) {
      add('error', 'terms_piece_shape', `${at}.amount_unit`,
        'amount_unit must say whether the amount is in the smallest unit (minor) or whole units (major)');
    }
  }
  const failed = raw.failed;
  if (failed !== undefined) {
    if (!Array.isArray(failed) || failed.length === 0 || !failed.every((state) => nonEmpty(state) || typeof state === 'boolean')) {
      add('error', 'terms_piece_shape', `${at}.failed`, 'failed must be a non-empty list of the states in which it paid nothing');
    } else if (!isObject(fields) || fields.state === undefined) {
      add('error', 'terms_piece_shape', `${at}.failed`, 'failed needs fields.state, where the read says the payout\'s state');
    }
  }
};

/** The issues in an op's `terms`, as authored. Incomplete is a warning (`warn`): leaving a piece out is the author's right, and
 *  costs them only that the op asks every time (§3.4, 1). */
export const opTermDeclarationIssues = (raw: unknown, context: OpTermValidationContext, path = 'terms'): OpTermIssue[] => {
  const issues: OpTermIssue[] = [];
  const add = (severity: OpTermIssue['severity'], code: string, at: string, message: string): void => {
    issues.push({ severity, code, path: at, message });
  };
  if (!Array.isArray(raw) || raw.length === 0) {
    add('error', 'terms_shape', path, 'terms must be a non-empty array of term declarations');
    return issues;
  }
  const seen = new Set<string>();
  raw.forEach((entry, index) => {
    const at = `${path}[${index}]`;
    if (!isObject(entry)) {
      add('error', 'terms_entry_shape', at, 'a term declaration must be an object');
      return;
    }
    if (!isOpTermId(entry.term)) {
      add('error', 'terms_term_unknown', `${at}.term`,
        `term must be one of Recued's terms (${OP_TERM_IDS.join(', ')}); got ${JSON.stringify(entry.term)}`);
      return;
    }
    const term = entry.term;
    const definition = OP_TERMS[term];
    if (seen.has(term)) add('error', 'terms_term_duplicate', `${at}.term`, `term '${term}' is declared twice`);
    seen.add(term);
    if (context.risk === 'read' && term !== 'look_draft') {
      add('error', 'terms_read_op_changes', `${at}.term`,
        `a read op only looks; '${definition.words}' changes something, so the op's risk is not read`);
    }
    if (context.risk !== 'read' && term === 'look_draft') {
      add('error', 'terms_look_on_write', `${at}.term`,
        'Look, draft is for reads (and drafts inside a case, which only Recued writes); this op changes something');
    }
    const hasPreparedElsewhere = entry.prepared_elsewhere !== undefined;
    const source = (value: unknown, where: string): void => {
      if (!isObject(value) || Object.keys(value).length !== 1 || !(nonEmpty(value.arg) || nonEmpty(value.read))) {
        add('error', 'terms_source_shape', where, 'a role source is { "arg": "<argument>" } or { "read": "<field>" }');
        return;
      }
      if (nonEmpty(value.arg) && (!pathOk(value.arg) || !argPathKnown(context.argKeys, value.arg))) {
        add('error', 'terms_arg_unknown', where, `'${value.arg}' is not one of this op's arguments`);
      }
      if (nonEmpty(value.read) && !hasPreparedElsewhere) {
        add('error', 'terms_read_without_prepared', where,
          `'${value.read}' names a field of the Prepared elsewhere read, which this term does not declare`);
      }
    };
    const sources = (value: unknown, where: string): void => {
      if (!Array.isArray(value) || value.length === 0) {
        add('error', 'terms_source_shape', where, 'from must be a non-empty array of role sources');
        return;
      }
      value.forEach((item, i) => source(item, `${where}[${i}]`));
    };
    for (const [key, value] of Object.entries(entry)) {
      if (key === 'term') continue;
      const where = `${at}.${key}`;
      // D-410 slice 12e, its fourth part — Recued's own declarations only (`OpTermDeclaration.when_any`).
      if (key === 'when_any') {
        add('error', 'terms_when_any_not_for_packs', where,
          'a pack\'s term holds for every call: only Recued\'s own declarations name the calls a term holds for');
        continue;
      }
      if (!isOpPieceId(key)) {
        add('error', 'terms_key_unknown', where, `'${key}' is not a piece (${OP_PIECE_IDS.join(', ')})`);
        continue;
      }
      if (!definition.pieces.includes(key) && !definition.optional.includes(key)) {
        add('error', 'terms_piece_not_in_term', where, `${definition.words} has no ${key} piece`);
        continue;
      }
      if (!isObject(value)) {
        add('error', 'terms_piece_shape', where, `${key} must be an object`);
        continue;
      }
      switch (key) {
        case 'counterparty':
          if (!oneOf(COUNTERPARTY_KINDS, value.kind)) {
            add('error', 'terms_piece_shape', `${where}.kind`, `kind must be one of ${COUNTERPARTY_KINDS.join(', ')}`);
          } else if (value.kind === 'public') {
            if (value.from !== undefined) add('error', 'terms_piece_shape', `${where}.from`, 'the public is named by no argument');
          } else sources(value.from, `${where}.from`);
          break;
        case 'record':
        case 'discloses':
        case 'promises':
          sources(value.from, `${where}.from`);
          break;
        case 'measure':
          if (!oneOf(MEASURE_KINDS, value.kind)) {
            add('error', 'terms_piece_shape', `${where}.kind`, `kind must be one of ${MEASURE_KINDS.join(', ')}`);
          } else if (value.kind === 'count') {
            if (value.amount !== undefined || value.currency !== undefined || value.unit !== undefined) {
              add('error', 'terms_piece_shape', where, 'a count counts the counterparty, and names no amount');
            }
          } else {
            source(value.amount, `${where}.amount`);
            if (isObject(value.currency) && 'code' in value.currency) {
              if (Object.keys(value.currency).length !== 1 || typeof value.currency.code !== 'string'
                || !/^[A-Z]{3}$/.test(value.currency.code)) {
                add('error', 'terms_piece_shape', `${where}.currency`, 'a fixed currency is { "code": "<ISO 4217>" }');
              }
            } else source(value.currency, `${where}.currency`);
            if (!oneOf(MONEY_UNITS, value.unit)) {
              add('error', 'terms_piece_shape', `${where}.unit`,
                'unit must say whether the amount is in the smallest unit (minor) or whole units (major)');
            }
          }
          break;
        case 'settles':
          if (!oneOf(SETTLES_RECORDS, value.record)) {
            add('error', 'terms_piece_shape', `${where}.record`, `record must be one of ${SETTLES_RECORDS.join(', ')}`);
          }
          source(value.from, `${where}.from`);
          if (value.read !== undefined) settlesReadIssues(value.read, entry, context, `${where}.read`, add);
          break;
        case 'prepared_elsewhere': {
          if (!nonEmpty(value.op)) {
            add('error', 'terms_piece_shape', `${where}.op`, 'op must name one of the pack\'s reads');
          } else if (context.packOps !== undefined) {
            const read = context.packOps.get(value.op);
            if (read === undefined || read.risk !== 'read') {
              add('error', 'terms_prepared_op', `${where}.op`, `'${value.op}' is not one of this pack's reads`);
            } else if (isObject(value.args)) {
              for (const readArg of Object.keys(value.args)) {
                if (!read.argKeys.has(readArg)) {
                  add('error', 'terms_prepared_arg', `${where}.args.${readArg}`, `'${value.op}' takes no '${readArg}'`);
                }
              }
            }
          }
          if (!isObject(value.args) || Object.keys(value.args).length === 0) {
            add('error', 'terms_piece_shape', `${where}.args`, 'args must map the read\'s arguments to this call\'s');
          } else {
            for (const [readArg, callArg] of Object.entries(value.args)) {
              if (!pathOk(callArg) || !argPathKnown(context.argKeys, callArg)) {
                add('error', 'terms_arg_unknown', `${where}.args.${readArg}`, `'${String(callArg)}' is not one of this op's arguments`);
              }
            }
          }
          break;
        }
        case 'undo':
          if (!nonEmpty(value.op)) {
            add('error', 'terms_piece_shape', `${where}.op`, 'op must name the op that reverses this one');
          } else if (context.packOps !== undefined) {
            const reverse = context.packOps.get(value.op);
            if (reverse === undefined || reverse.risk === 'read') {
              add('error', 'terms_undo_op', `${where}.op`, `'${value.op}' is not one of this pack's ops that change something`);
            }
          }
          if (value.within_hours !== undefined
            && (typeof value.within_hours !== 'number' || !Number.isInteger(value.within_hours) || value.within_hours <= 0)) {
            add('error', 'terms_piece_shape', `${where}.within_hours`, 'within_hours must be a whole number of hours above 0');
          }
          break;
        case 'changes_later_actions':
          if (!oneOf(LATER_ACTION_CHANGES, value.changes)) {
            add('error', 'terms_piece_shape', `${where}.changes`, `changes must be one of ${LATER_ACTION_CHANGES.join(', ')}`);
          }
          break;
        case 'purpose':
          if (!oneOf(MESSAGE_PURPOSES, value.is)) {
            add('error', 'terms_piece_shape', `${where}.is`, `is must be one of ${MESSAGE_PURPOSES.join(', ')}`);
          }
          break;
        case 'read_back':
          readBackIssues(value, entry, context, where, add);
          break;
      }
    }
    const missing = definition.pieces.filter((piece) => entry[piece] === undefined);
    if (missing.length > 0) {
      add('warn', 'terms_incomplete', at,
        `${definition.words} leaves out ${missing.join(', ')}, so it asks every time and never learns until declared`);
    }
  });
  return issues;
};

// ════════════════════════════════════════════════════════════════
// Older servers (§15.7)
// ════════════════════════════════════════════════════════════════

/** The last Recued release without terms. A server up to it refuses an op that carries them
 *  (`composition_operation_unknown_key`), so a pack that declares terms names a lowest Recued newer than this one. */
export const LAST_RECUED_WITHOUT_OP_TERMS = '26.11.29';

/** Does a pack's `min_recued_version` keep it off every server that cannot read terms? Compared as a release (`yy.m.d`):
 *  a hotfix of the last release without terms (`26.11.29.1`) cannot read them either. */
export const minRecuedVersionReadsTerms = (minRecuedVersion: unknown): boolean => {
  if (typeof minRecuedVersion !== 'string' || !/^\d+\.\d+\.\d+(?:\.\d+)?$/.test(minRecuedVersion)) return false;
  const release = minRecuedVersion.split('.').slice(0, 3).join('.');
  return compareToolVersions(release, LAST_RECUED_WITHOUT_OP_TERMS) > 0;
};
