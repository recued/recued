/** D-410 slice 4a — what a case's reply promises its sender (§3.4, 8; ruling 7), as the automation's own pass reads its
 *  draft before the gate. A message ranks as what it promises: "We'll refund you" ranks as a Refund, a discount as
 *  Change what's owed, "your table is booked" as Make a booking. A promise the owner's notes state (the returns window,
 *  a listed price) is in pattern; any other asks every time. An amount or a date that neither the notes nor a record in
 *  reach (the case's emails) holds is a tripwire: it ranks 5 and asks every time. Each only raises the rank (§7.1's
 *  direction rule), at the gate (`gridAdmission`'s `draft`).
 *
 *  ⚠ The reading is the model's: a promise it does not list raises nothing. The tripwire is Recued's own check of what
 *  it lists. Until §5's rules for a send nobody reviews (slice 10), the owner reads every reply on its ask.
 *
 *  Spec: D-410 §3.4 rule 8, §7.2, §12 (slice 4a). */
import type { OpTermId } from './op-terms.js';

/** What a draft may promise: money back, a change to what the sender owes (a discount, a credit, a waived fee), a
 *  booking, a delivery by a time, or anything else. */
export const AI_AUTOMATION_PROMISE_KINDS = ['refund', 'change_owed', 'booking', 'delivery', 'other'] as const;
export type AiAutomationPromiseKind = typeof AI_AUTOMATION_PROMISE_KINDS[number];
export const isAiAutomationPromiseKind = (value: unknown): value is AiAutomationPromiseKind =>
  (AI_AUTOMATION_PROMISE_KINDS as readonly unknown[]).includes(value);

/** The term each kind of promise ranks as (§3.4, 8). A delivery or anything else has none: it ranks as the reply does,
 *  and still asks every time when the owner's notes do not state it. */
export const AI_AUTOMATION_PROMISE_TERMS: Readonly<Record<AiAutomationPromiseKind, OpTermId | undefined>> = {
  refund: 'refund', change_owed: 'change_owed', booking: 'make_booking', delivery: undefined, other: undefined,
};

/** The parts of a promise the tripwire checks. */
export type AiAutomationPromisePart = 'amount' | 'date';

/** One promise in a draft, as the automation's own pass read it. */
export interface AiAutomationPromise {
  readonly kind: AiAutomationPromiseKind;
  /** As the draft states them. */
  readonly amount?: string;
  readonly date?: string;
  /** The pass read the owner's notes as stating it: in pattern, unless a tripwire stands. */
  readonly stated: boolean;
  /** What of it neither the owner's notes nor the case's emails hold: a tripwire when there is any (§3.4, 8). */
  readonly unheld: readonly AiAutomationPromisePart[];
}

/** D-410 part 5e, step 2 — a sales case's reply held to the case's price (§3.9, checkpoint 2): every amount it writes
 *  in figures, found by Recued's own rule, with no model. Each must be a figure the price lists (a negative one as the
 *  reply writes it, "£115.20 off"), its total, or a total within the room it gives (`lowest_total`), in its currency;
 *  a share only where a figure's label lists it. */
export interface AiAutomationDraftPriced {
  /** The amounts the price does not hold, as the reply writes them ("£25", "5%"): a tripwire, which asks every time. */
  readonly unheld: readonly string[];
  /** The totals it agrees to below the price's total, within its room: Change what's owed, on the price's terms. */
  readonly lower: readonly string[];
  /** The case has no price, and why, in the owner's words: every amount the reply writes is unheld. */
  readonly none?: string;
  /** D-410 part 5e, step 3 — the amounts the price holds that the reply gives as something else, by what the figures
   *  call read each as (§3.9, "what each figure is for"): a tripwire, which asks every time. The call only ever takes
   *  the pass away. Absent: none, or the case has no price. */
  readonly misread?: readonly AiAutomationFigureMisread[];
  /** D-410 part 5e, step 4 — in a case whose price carries the owner's own quote, the amounts the reply's own words
   *  state that the price lists as one of its lines: the quote states those, so the reply's own words state no amount
   *  but a total (§3.9). A tripwire, which asks every time. Absent: none, or the price carries no quote. */
  readonly restated?: readonly string[];
  /** …and the reply puts the quote in, which states the price's total: a lower total it agrees to beside it asks every
   *  time, as the customer would read two totals. Absent: the reply does not put the quote in. */
  readonly quoted?: true;
  /** D-410 part 5e, step 5 — …the quote of the price worked out at the one lower total the reply agrees, in place of the
   *  full price's (§3.9, "an agreed lower price"): that total beside it is the quote's own, and asks no more than any
   *  lower total within the room. Absent: the quote is the full price's, or none. */
  readonly agreed?: true;
}

/** D-410 part 5e, step 3 — an amount the case's price holds that the reply gives as something the price does not list
 *  it as (§3.9): as the reply writes it, what the figures call read it as, and what the price lists it as. */
export interface AiAutomationFigureMisread {
  readonly amount: string;
  /** What the figures call read it as: a label of the price as it copied it, or `total`; null for something the price
   *  does not list. Absent: the call did not read it. */
  readonly read_as?: string | null;
  /** The price's labels for that amount, and `total` for its total or a total within its room. */
  readonly listed_as: readonly string[];
}

/** Misread amounts as the owner reads them in a sentence: "£4.95 as "Mug, each", which your price lists as "UK
 *  shipping"". One the figures call did not read: "£930, and Recued could not tell what it is for (…)", as the reply's
 *  other asks name Recued, never a call, as what read it. */
export const aiAutomationMisreadWords = (misread: readonly AiAutomationFigureMisread[]): string => {
  const labelWords = (label: string): string => (label.trim().toLowerCase() === 'total' ? 'the total' : `"${label}"`);
  const listed = (labels: readonly string[]): string => {
    const words = labels.map(labelWords);
    return words.length <= 1 ? words.join('') : `${words.slice(0, -1).join(', ')} or ${words[words.length - 1]!}`;
  };
  return misread.map((each) => each.read_as === undefined
    ? `${each.amount}, and Recued could not tell what it is for (your price lists it as ${listed(each.listed_as)})`
    : each.read_as === null
      ? `${each.amount} as something your price does not list it as (it lists it as ${listed(each.listed_as)})`
      : `${each.amount} as ${labelWords(each.read_as)}, which your price lists as ${listed(each.listed_as)}`).join('; ');
};

/** What the automation's own pass read in a reply's draft: its promises, and the playbook's variables a draft
 *  establishes (support's "the fix offered", §7.2). `read: false` when it could not read the draft: the reply then
 *  ranks 5 and asks every time, since nothing says what it promises. `priced`: a sales case with a price source, its
 *  amounts held to the case's price (part 5e, step 2). */
export type AiAutomationDraftReading =
  | {
    readonly read: true;
    readonly promises: readonly AiAutomationPromise[];
    readonly variables: Readonly<Record<string, string | boolean>>;
    readonly priced?: AiAutomationDraftPriced;
  }
  | { readonly read: false };

/** Amounts as the owner reads them in a sentence: "£25", "£25 and 5%", "£25, 5% and £3". */
export const aiAutomationAmountsWords = (amounts: readonly string[]): string =>
  amounts.length <= 1 ? amounts.join('') : `${amounts.slice(0, -1).join(', ')} and ${amounts[amounts.length - 1]!}`;

const PROMISE_WORDS: Readonly<Record<AiAutomationPromiseKind, string>> = {
  refund: 'a refund',
  change_owed: 'a discount or credit',
  booking: 'a booking',
  delivery: 'a delivery or a job done',
  other: 'something',
};

/** A promise in the owner's words: "a refund of 40 euros (by Friday)". */
export const aiAutomationPromiseWords = (promise: AiAutomationPromise): string =>
  `${PROMISE_WORDS[promise.kind]}${promise.amount !== undefined ? ` of ${promise.amount}` : ''}`
  + `${promise.date !== undefined ? ` (${promise.date})` : ''}`;
