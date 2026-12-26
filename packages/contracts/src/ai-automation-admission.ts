/** D-410 — the one cell decision each gate makes for a call inside an AI automation (§15.2).
 *
 *  A gate first decides as it does today. Inside an AI automation, `gridAdmission` then turns that decision into the
 *  cell's: a refusal or a pause the gate found stays (§5), the gate's reviews and the owner's own "Always ask" make
 *  the cell stricter, and the cell takes the place of the trust ceiling, every standing permission and the learner
 *  (§1.1). An ask it gives carries a lift reason, so no standing permission stands in for it at either gateway. Outside
 *  every AI automation it returns nothing, and the gate's own decision stands: nothing built so far changes.
 *
 *  Slice 1b: the action is ranked by its op's terms (`op-terms.ts`; a kernel op's are derived, `kernel-op-terms.ts`),
 *  or by the owner's own rank for the op, a field of D-211's row (§3.4, 9). A term that asks every time, a term that
 *  leaves out a piece it needs, and the pack's own `approval: always` each make it ask every time.
 *
 *  Slice 2: an op a tripwire flags that declares no Measure ranks 5, and asks every time (§3.5; §3.4, 6).
 *
 *  Spec: D-410 §1.1, §3.1, §3.4 (rules 1, 4, 6, 7 and 9), §3.7, §4, §5, §15.2. */

import { reviewedEachTime } from './op-risk-admission.js';
import { approvalFloorForRisk, type AuthorizationProvenance, type OperationSpec } from './ingredient-catalog.js';
import type { ExecutionSource } from './commits.js';
import type { IngredientManifest, RiskTier } from './ingredient.js';
import type { AdmissionDecision } from './policy-enforcement.js';
import {
  actionRankWithoutTerm, aiAutomationInRehearsal, aiAutomationLookalikeOf, aiAutomationOf, decideInsideAiAutomation, isActionRank,
  type ActionRank, type GridDecision, type GridDecisionInput,
} from './ai-automation-grid.js';
// D-410 part 5d, step 3a — a run on its case's decision.
import { aiAutomationRunDecisionCovers, aiAutomationRunDecisionOf } from './ai-automation-order.js';
import { argumentReachOf, kernelOpTerms } from './kernel-op-terms.js';
import {
  AI_AUTOMATION_PROMISE_TERMS, aiAutomationAmountsWords, aiAutomationMisreadWords, aiAutomationPromiseWords,
  type AiAutomationDraftPriced,
  type AiAutomationDraftReading, type AiAutomationPromiseKind, type AiAutomationPromisePart,
} from './ai-automation-promises.js';
import {
  CHANGED_VALUE_LIFT_REASON, OP_TERMS, opTermsVerdict, recordsOpTerms, recuedRecordsOpDeclaration, termLiftReason,
  type OpTermDeclaration, type OpTermId, type OpTermsVerdict, type TermLiftReason,
} from './op-terms.js';
import { recuedVendorOpDeclaration } from './vendor-op-terms.js';
import { recuedHiringOpDeclaration } from './hiring-op-terms.js';
import { TRIPWIRE_LIFT_REASON, TRIPWIRE_WORDS, tripwireStanding, type TripwireStanding } from './op-tripwires.js';
// D-410 slice 6 — whether the automation's reach is limited, at each send.
import { aiAutomationReachLimited, aiAutomationTurnReachOf } from './ai-automation-reach.js';


/** An action's rank, why, and the term that decided it. */
export interface ActionRanking {
  readonly rank: ActionRank;
  readonly because: string;
  readonly term?: OpTermId;
  readonly verdict?: OpTermsVerdict;
  /** D-410 slice 2 — a standing tripwire raised it to 5. */
  readonly tripwire?: true;
}

/** An action's rank as Recued proposes it (§3.4, 9): from the op's terms, the strictest deciding (rule 4), and at 5 for
 *  an op rated `destructive` whatever its terms say ("an op reaches rank 5 only by what its author wrote, a term or a
 *  `destructive` rating"); for an op without a term, rule 6. `terms` absent: a kernel op's are derived; given (even
 *  empty), they are the op's. */
export const actionRankFor = (
  op: string, risk: RiskTier, args?: Readonly<Record<string, unknown>>, terms?: readonly OpTermDeclaration[],
  /** D-410 slice 2 — a pack op's tripwire (`operationTripwireOf`): a flag standing ranks it 5 (§3.4, 6). */
  tripwire?: TripwireStanding,
): ActionRanking => {
  const ranked = actionRankFromDeclaration(op, risk, args, terms);
  // A read is never flagged (`tripwireStanding`).
  if (tripwire?.stands !== true || ranked.rank === 5 || risk === 'read') return ranked;
  return { ...ranked, rank: 5, tripwire: true,
    because: `${tripwireBecause(tripwire)}, so Recued ranks it 5 until its pack declares what it moves` };
};

/** What a standing tripwire saw, in the owner's words. */
export const tripwireBecause = (tripwire: TripwireStanding): string =>
  `Recued flagged it as an op that may move money: ${tripwire.saw.map((seen) => TRIPWIRE_WORDS[seen]).join(' and ')}`;

const actionRankFromDeclaration = (
  op: string, risk: RiskTier, args?: Readonly<Record<string, unknown>>, terms?: readonly OpTermDeclaration[],
): ActionRanking => {
  const declared = terms ?? kernelOpTerms(op, args);
  const verdict = opTermsVerdict(declared);
  if (verdict !== undefined) {
    const words = OP_TERMS[verdict.term].words;
    return risk === 'destructive' && verdict.rank < 5
      ? { rank: 5, because: `${words}, rated destructive`, term: verdict.term, verdict }
      : { rank: verdict.rank, because: words, term: verdict.term, verdict };
  }
  if (risk === 'read') return { rank: 1, because: 'a read' };
  if (risk === 'destructive') return { rank: 5, because: 'a destructive op' };
  if (risk === 'admin') return { rank: 5, because: 'an op that changes settings or who can act' };
  const fromArguments = argumentReachOf(op, args);
  const rank = actionRankWithoutTerm(risk, fromArguments);
  return { rank, because: fromArguments?.because ?? 'a write that declares no term, so it may reach anyone' };
};

/** An installed op's terms: those its pack declares, else Recued's own declaration for it when it holds one (slice 8,
 *  `RECUED_VENDOR_OP_DECLARATIONS`, by the op's id: its vendor packs' payouts and refunds), else, for an op on Recued's
 *  own Records store, Recued's own declaration (slice 2, `RECUED_RECORDS_OP_DECLARATIONS`) or those its binding says
 *  (`recordsOpTerms`); undefined when none says any (rule 6 ranks it). */
export const operationTermsOf = (
  manifest: IngredientManifest | undefined, operationKey: string,
): readonly OpTermDeclaration[] | undefined => {
  const spec = (manifest?.operations as Record<string, OperationSpec> | undefined)?.[operationKey];
  if (spec?.terms !== undefined && spec.terms.length > 0) {
    // Ruling 32 reserves hiring decisions and offers to the owner. A pack can add checks,
    // but its own terms cannot replace that requirement on a known operation.
    const required = recuedHiringOpDeclaration(spec.operation_id);
    return required ? [...required, ...spec.terms] : spec.terms;
  }
  const vendor = recuedVendorOpDeclaration(spec?.operation_id);
  if (vendor !== undefined) return vendor;
  const binding = (manifest?.surfaces as { records?: { executes?: Record<string, unknown> } } | undefined)
    ?.records?.executes?.[operationKey];
  if (binding === null || typeof binding !== 'object') return undefined;
  return recuedRecordsOpDeclaration((binding as { owner?: { publisher?: unknown; pack_slug?: unknown } }).owner, operationKey)
    ?? recordsOpTerms(binding as Parameters<typeof recordsOpTerms>[0]);
};

/** D-410 slice 2 — whether a tripwire flag stands on an installed op (§3.5): read from the op's name and request
 *  schema, answered by its terms as the gate reads them, a catalog review, or the owner's rank below 5. */
export const operationTripwireOf = (
  manifest: IngredientManifest | undefined, operationKey: string, ownerRank?: ActionRank,
  /** The op's risk as the caller ranks it (the gate: the stricter of declared and effective); absent, its declared. */
  risk?: RiskTier,
): TripwireStanding => {
  const spec = (manifest?.operations as Record<string, OperationSpec> | undefined)?.[operationKey];
  const terms = operationTermsOf(manifest, operationKey);
  return tripwireStanding({
    operation: operationKey,
    ...(spec !== undefined ? { spec } : {}),
    ...(terms !== undefined ? { terms } : {}),
    ...(ownerRank !== undefined ? { ownerRank } : {}),
    ...(risk !== undefined ? { risk } : {}),
  });
};

/** The pack's own `approval: always` on an op, where it asks more than the op's risk floor would (a `write` the author
 *  holds at `always`, as Stripe's payment confirm is) and the owner has not set the op's approval themselves. A
 *  `destructive` op's `always` is its floor, which gives way to a cell the owner opened in Custom (§15.2). */
export const authorAlwaysOf = (
  spec: Pick<OperationSpec, 'approval'> | undefined, effectiveRisk: RiskTier, ownerApproval: unknown,
): boolean => spec?.approval === 'always' && approvalFloorForRisk(effectiveRisk) !== 'always' && ownerApproval === undefined;

/** Recued's proposal for an installed op's rank (§3.4, 9), as the owner's own rank is compared with it: from the op's
 *  declaration, with arguments not known (so a task or a calendar event ranks as one that may reach others). */
export const proposedRankForOperation = (manifest: IngredientManifest, operationId: string): ActionRanking => {
  const operations = manifest.operations as Record<string, OperationSpec> | undefined;
  if (operations === undefined || Object.keys(operations).length === 0) return actionRankFor(manifest.slug, manifest.risk_tier);
  const key = Object.keys(operations).find((name) => operations[name]?.operation_id === operationId) ?? operationId;
  const spec = operations[key];
  return actionRankFor(operationId, spec?.risk_tier ?? 'write', undefined, operationTermsOf(manifest, key) ?? [],
    operationTripwireOf(manifest, key));
};

/** What a rank below Recued's proposal unlocks, in the owner's words, for the confirmation D-211's write asks for (§3.4,
 *  9). A rank is trust, not checks: what asks every time keeps asking, and the words say so. */
export const rankBelowProposalWords = (proposal: ActionRanking, rank: ActionRank): string => {
  const asks = proposal.verdict?.asksEveryTime;
  const incomplete = (proposal.verdict?.incomplete.length ?? 0) > 0;
  return [
    `Recued ranks this op ${proposal.rank}, ${RANK_WORDS[proposal.rank]} (${proposal.because}). At ${rank}, an AI `
      + `automation decides it as it decides ${RANK_WORDS[rank]}, so a cell that runs ${RANK_WORDS[rank]} on its own runs `
      + 'this on its own too.',
    ...(asks !== undefined
      ? [`It still asks every time: ${OP_TERMS[asks].words} asks until you lift it, whatever its rank.`] : []),
    ...(incomplete ? ['It still asks every time while its pack leaves out a piece its term needs.'] : []),
    // D-410 ruling 35 — what reaches the public asks in an AI automation whatever its rank.
    ...(proposal.verdict?.reachesPublic === true
      ? [`In an AI automation it still asks every time: ${PUBLIC_REACH_WORDS}.`] : []),
    // D-410 slice 2 — a rank below a tripwire's 5 is the owner's word that it moves no money (§3.5; §3.4, 6, 9).
    ...(proposal.tripwire === true && rank < 5
      ? ['Below 5 it stops asking every time in runs nobody watches, so a schedule, a rule or a learned rule may run '
        + 'it on its own: if it can move money, a stranger\'s email could have it move some.'] : []),
  ].join(' ');
};

/** The gate's reviews, in plain words (§3.4, rule 7). */
const REVIEW_WORDS = new Map<string, string>([
  ['review_commitment', 'a proposed commitment'],
  ['review_quote_signoff', "a quote's release or completion"],
  ['review_approval_workflow', 'a job a customer accepted'],
  ['review_customer_payment', 'a customer payment'],
  // D-410 slice 2 — not a review, a flag; it asks each time as a review does (§3.4, 6).
  [TRIPWIRE_LIFT_REASON, 'Recued flagged it as an op that may move money, until its pack declares what it moves'],
  // 2026-12-25 — read off the record, not the op.
  [CHANGED_VALUE_LIFT_REASON, 'a new value over one changed since it was last written'],
]);

/** D-410 ruling 35 — why an action that reaches the public asks every time inside an AI automation. */
export const PUBLIC_REACH_WORDS = 'it reaches the public, and what is said in public cannot be unsaid';

const RANK_WORDS: Readonly<Record<ActionRank, string>> = {
  1: 'look or draft', 2: 'create inside Recued', 3: 'change records', 4: 'send outside', 5: 'pay or delete',
};

export interface GridAdmissionInput {
  /** The run's source: only a run the host started inside an AI automation carries one. */
  readonly source: ExecutionSource | undefined;
  /** The op as the gate names it: a kernel op's backing slug or id, or a pack op's id. */
  readonly op: string;
  /** The op's effective risk tier, after the owner's own setting replaced the author's. */
  readonly risk: RiskTier;
  readonly args?: Readonly<Record<string, unknown>>;
  /** What the gate decided as it does today. */
  readonly base: AdmissionDecision;
  /** The op's terms. Absent: a kernel op's are derived from its name and arguments; given (even empty), they are the
   *  op's own, as a pack op's are (`operationTermsOf`). */
  readonly terms?: readonly OpTermDeclaration[];
  /** The owner's own rank for the op (D-211's row, §3.4, 9). Absent: read from the base decision's owner ruling. */
  readonly ownerRank?: ActionRank;
  /** D-410 slice 2 — a pack op's tripwire (`operationTripwireOf`, with the owner's rank): a flag standing ranks it 5. */
  readonly tripwire?: TripwireStanding;
  /** The pack holds the op at `approval: always` above its floor (`authorAlwaysOf`). */
  readonly authorAlways?: boolean;
  /** D-410 slice 9 — the owner's lift opened this call (`decidePayoutLift`): its term no longer asks every time, so the
   *  cell decides it (§3.4, 9: "Inside an AI automation its cell must allow it too, in Custom"). */
  readonly termLifted?: boolean;
  /** The owner's own "Always ask" for this op, in words, where the gate read one the base decision does not carry
   *  (the D-166 rows a pack op's gate reads). The kernel gate's D-211 ruling rides on `base.owner_override`. */
  readonly ownerAlwaysAsks?: string;
  /** A pause holding the automation, in words: Pause AI (D-132) or its own (§15.3). */
  readonly paused?: string;
  /** D-410 slice 10, part 4 — whether the automation's Auto is on now, as the server reads it from its dish at this
   *  gate (§1.1). Off holds a turn that started with it on: Turn off Auto puts every cell back to asking at the turn's
   *  next action. On never opens a turn that started in rehearsal, which its source says. Absent: as its source says. */
  readonly autoOn?: boolean;
  /** D-410 slice 4a — the case handed over to the owner, in words (ruling 15, §7.1): only a look or a draft runs in it. */
  readonly held?: string;
  /** D-410 slice 10 — why a send nobody reviews would never go (§5), in words (`aiAutomationSendRule`): it asks every
   *  time, whatever the cell. */
  readonly sendRule?: string;
  /** D-410 slice 10 — why the automation is past one of its limits (`aiAutomationPastLimit`, §4, §5): what its cell lets
   *  go waits for the owner, its ask naming why. Read as the call would go, after anything else it waits on. */
  readonly pastLimit?: string;
  /** D-410 slice 4a — a reply's draft, as the automation's own pass read it (§3.4, 8): the reply ranks as what it
   *  promises, and a promise out of pattern, or a draft that could not be read, asks every time. */
  readonly draft?: AiAutomationDraftReading;
  /** D-410 slice 7 — what the automation has learned of the call, read by its host once the call's rank and term are
   *  decided (ruling 24). Only a gate whose asks the automation's log keeps passes it: a call learned elsewhere would
   *  have nothing that taught it. */
  readonly learning?: GridDecisionInput['learning'];
}

/** The rank that decides inside an AI automation: the owner's for the op where they set one, else Recued's proposal. */
const decidingRank = (input: GridAdmissionInput): { readonly ranking: ActionRanking; readonly rank: ActionRank; readonly because: string } => {
  const ranking = actionRankFor(input.op, input.risk, input.args, input.terms, input.tripwire);
  const stored = input.ownerRank ?? (input.base.verdict === 'ask' ? input.base.owner_override?.rank : undefined);
  if (stored === undefined || !isActionRank(stored) || stored === ranking.rank) {
    return { ranking, rank: ranking.rank, because: ranking.because };
  }
  return {
    ranking, rank: stored,
    because: `your rank for this op; Recued proposed ${ranking.rank}, ${RANK_WORDS[ranking.rank]}: ${ranking.because}`,
  };
};

/** What a reply's draft promises does to its rank (§3.4, 8): the rank its strictest promise gives, the term that rank
 *  is (none for a delivery or anything else), and why it asks every time, if it does. */
interface DraftPromised {
  readonly rank: ActionRank;
  readonly because: string;
  readonly term?: OpTermId;
  readonly asks?: string;
  readonly lift?: TermLiftReason;
  /** D-410 slice 9 — the kinds of promise the owner's notes do not state, when they are all `asks` holds: a note stating
   *  them would take its asking away (§17.3). */
  readonly unstated?: readonly AiAutomationPromiseKind[];
}

const UNREAD_DRAFT = 'Recued could not read what the reply promises';

type Deciding = { readonly rank: ActionRank; readonly because: string; readonly term?: OpTermId };

/** The stricter of two: the higher rank, or at the same rank a term before none. */
const stricter = (deciding: Deciding | undefined, rank: ActionRank, because: string, term: OpTermId | undefined): Deciding =>
  deciding === undefined || rank > deciding.rank || (rank === deciding.rank && deciding.term === undefined && term !== undefined)
    ? { rank, because, ...(term !== undefined ? { term } : {}) }
    : deciding;

/** D-410 slice 4a — a draft's promises, ranked (§3.4, 8; ruling 7). Each ranks as its term, a tripwire as 5, and the
 *  strictest decides, a term before none at the same rank: a message ranks as what it promises. One the owner's notes
 *  do not state, a tripwire and one whose term asks every time each ask every time, with why; so does a draft the pass
 *  could not read, which ranks 5 since nothing says what it promises. Undefined when the draft promises nothing.
 *
 *  D-410 part 5e, step 2 — and a sales case's amounts held to its price (§3.9, checkpoint 2): one the price does not
 *  hold is a tripwire and asks every time, and a total agreed below the price's, within its room, is Change what's
 *  owed. Step 3 — so is one it holds that the reply gives as something it does not list it as, by the figures call's
 *  account of what each amount is for. Step 4 — and, beside the owner's own quote, an amount of the price's lines the
 *  reply's own words state, or a lower total. Step 5 — but the total beside the quote of the price worked out at it. */
/** Why a promise's parts are not held: by the owner's notes and the case's emails; in a priced sales case, its amount
 *  by the case's price, or that there is none (D-410 part 5e, step 2), and why, unless the reply's other amounts say it. */
const unheldWords = (parts: readonly AiAutomationPromisePart[], priced: AiAutomationDraftPriced | undefined): string => {
  const others = parts.filter((part) => priced === undefined || part !== 'amount');
  const notes = others.length > 0 ? `neither your notes nor the case's emails hold its ${others.join(' or ')}` : undefined;
  if (priced === undefined || !parts.includes('amount')) return notes!;
  const amount = priced.none === undefined
    ? 'the price your recipe worked out does not hold its amount'
    : `this case has no price${priced.unheld.length === 0 ? `: ${priced.none}` : ''}`;
  return notes !== undefined ? `${amount}, and ${notes}` : amount;
};

const draftPromised = (draft: AiAutomationDraftReading | undefined): DraftPromised | undefined => {
  if (draft === undefined) return undefined;
  if (!draft.read) return { rank: 5, because: UNREAD_DRAFT, asks: UNREAD_DRAFT };
  let deciding: Deciding | undefined;
  const asks: string[] = [];
  let lift: TermLiftReason | undefined;
  const unstated = new Set<AiAutomationPromiseKind>();
  let unstatedAsks = 0;
  for (const promise of draft.promises) {
    const term = AI_AUTOMATION_PROMISE_TERMS[promise.kind];
    const what = `the reply promises ${aiAutomationPromiseWords(promise)}`;
    const termRank = term !== undefined ? OP_TERMS[term].rank : undefined;
    // A promise without a term ranks as the reply does, so it raises nothing but a tripwire.
    const rank: ActionRank = promise.unheld.length > 0 ? 5 : termRank ?? 1;
    const because = term !== undefined && rank === termRank ? `${OP_TERMS[term].words}: ${what}` : what;
    deciding = stricter(deciding, rank, because, term);
    const alwaysAsks = term !== undefined && OP_TERMS[term].asks_every_time ? term : undefined;
    if (promise.unheld.length > 0) {
      asks.push(`${what}, and ${unheldWords(promise.unheld, draft.priced)}`);
    } else if (!promise.stated) {
      asks.push(`${what}, which your notes do not state`);
      // A note stating it would take the asking away, unless its term asks every time anyway (a Refund).
      if (alwaysAsks === undefined) {
        unstated.add(promise.kind);
        unstatedAsks += 1;
      }
    } else if (alwaysAsks !== undefined) {
      asks.push(`${what}, and ${OP_TERMS[alwaysAsks].words} always asks`);
    }
    if (alwaysAsks !== undefined) lift ??= termLiftReason(alwaysAsks);
  }
  // After the promises: at the same rank, a promise's term the reading found stays the one the reply ranks as.
  const priced = draft.priced;
  if (priced !== undefined && priced.unheld.length > 0) {
    const what = `the reply states ${aiAutomationAmountsWords(priced.unheld)}`;
    const because = priced.none !== undefined
      ? `${what}, and this case has no price: ${priced.none}`
      : `${what}, which the price your recipe worked out does not list`;
    deciding = stricter(deciding, 5, because, undefined);
    asks.push(because);
  }
  // Part 5e, step 3 — an amount the price holds, given as something it does not list it as, by the figures call's
  // account of what each is for (§3.9): a tripwire as an unheld one is. The call only takes the pass away.
  if (priced !== undefined && priced.misread !== undefined && priced.misread.length > 0) {
    const because = `the reply states ${aiAutomationMisreadWords(priced.misread)}`;
    deciding = stricter(deciding, 5, because, undefined);
    asks.push(because);
  }
  // Part 5e, step 4 — in a case whose price carries the owner's own quote, the reply's own words state no amount but a
  // total, and a lower total never goes beside the quote, which states the price's (§3.9): each a tripwire. Step 5 —
  // but beside the quote of the price worked out at that total, which states it.
  if (priced !== undefined && priced.restated !== undefined && priced.restated.length > 0) {
    const because = `the reply states ${aiAutomationAmountsWords(priced.restated)} in its own words, not in your quote`;
    deciding = stricter(deciding, 5, because, undefined);
    asks.push(because);
  }
  if (priced !== undefined && priced.quoted === true && priced.agreed !== true && priced.lower.length > 0) {
    const because = `the reply agrees to a lower total, ${aiAutomationAmountsWords(priced.lower)}, beside your quote, which`
      + ' states your price\'s total';
    deciding = stricter(deciding, 5, because, undefined);
    asks.push(because);
  }
  if (priced !== undefined && priced.lower.length > 0) {
    const what = `the reply agrees to a lower total, ${aiAutomationAmountsWords(priced.lower)}, within your price's room`
      + (priced.agreed === true ? ', with your quote for that total' : '');
    deciding = stricter(deciding, OP_TERMS.change_owed.rank, `${OP_TERMS.change_owed.words}: ${what}`, 'change_owed');
    if (OP_TERMS.change_owed.asks_every_time) {
      asks.push(`${what}, and ${OP_TERMS.change_owed.words} always asks`);
      lift ??= termLiftReason('change_owed');
    }
  }
  if (deciding === undefined) return undefined;
  return {
    ...deciding, ...(asks.length > 0 ? { asks: asks.join('; ') } : {}), ...(lift !== undefined ? { lift } : {}),
    ...(unstated.size > 0 && unstatedAsks === asks.length ? { unstated: [...unstated] } : {}),
  };
};

/** The deciding rank, raised to what a reply's draft promises: never lowered (§7.1's direction rule). At the same rank
 *  a promise's term decides ("your table is booked" is a Make a booking, not a Reply), so a reply that promises one is
 *  not a Reply the grid lets go on its own. */
const withDraftPromises = (
  decided: { readonly ranking: ActionRanking; readonly rank: ActionRank; readonly because: string },
  draft: AiAutomationDraftReading | undefined,
): { readonly ranking: ActionRanking; readonly rank: ActionRank; readonly because: string; readonly promised?: DraftPromised } => {
  const promised = draftPromised(draft);
  if (promised === undefined) return decided;
  const raises = promised.rank > decided.rank || (promised.rank === decided.rank && promised.term !== undefined);
  if (!raises) return { ...decided, promised };
  return {
    ranking: { ...decided.ranking, ...(promised.term !== undefined ? { term: promised.term } : {}) },
    rank: promised.rank,
    because: promised.because,
    promised,
  };
};

/** The cell's decision for a call inside an AI automation, as the gate's own decision type; undefined outside every
 *  AI automation, where the gate's decision stands. */
export const gridAdmission = (input: GridAdmissionInput): AdmissionDecision | undefined => {
  const automation = aiAutomationOf(input.source);
  if (automation === undefined) return undefined;
  const { base } = input;
  // A refusal, a fence or the server pause the gate found stands: a cell never admits past one (§5).
  if (base.verdict === 'deny') return base;
  const lift = base.verdict === 'ask' ? base.authorization_provenance.lift_reason : undefined;
  const review = lift !== undefined && reviewedEachTime(lift) && REVIEW_WORDS.has(lift) ? REVIEW_WORDS.get(lift) : undefined;
  const ownerAlwaysAsks = input.ownerAlwaysAsks
    ?? (base.verdict === 'ask' && base.owner_override?.approval === 'always' ? 'Always ask, set for this op' : undefined);
  // D-410 slice 4a — a reply ranks as what its draft promises (§3.4, 8), only ever raised.
  const { ranking, rank, because, promised } = withDraftPromises(decidingRank(input), input.draft);
  const verdict = ranking.verdict;
  // A rank is trust, not checks (§3.4, 9): the owner's rank moves which cell decides, never what asks every time. Only
  // the owner's lift, for a call it opened, does (D-410 slice 9).
  const termAsks = input.termLifted === true ? undefined : verdict?.asksEveryTime;
  const incomplete = verdict?.incomplete
    .map((entry) => `${OP_TERMS[entry.term].words} leaves out ${entry.missing.join(', ').replaceAll('_', ' ')}`)
    .join('; ');
  const lookalike = aiAutomationLookalikeOf(automation);
  const decision = decideInsideAiAutomation({
    automationId: automation.automation_id,
    grid: automation.grid,
    incident: automation.incident_rank,
    action: rank,
    actionBecause: because,
    ...(ranking.term !== undefined ? { term: ranking.term } : {}),
    // D-410 slice 6 — a Reply goes out on its own only while the automation reads no more than its limited reach (§6),
    // as its turn's source says at this send.
    send: { isReply: ranking.term === 'reply', reachLimited: aiAutomationReachLimited(aiAutomationTurnReachOf(input.source)?.reach) },
    // D-410 slice 4a — until the owner switches Auto on, the automation rehearses: a cell that would run an action
    // ranked 2 or more asks instead, and the decision keeps what each preset would have done (§1.1, §15.5). Slice 10,
    // part 4 — and Auto is read as the call is decided: turned off, a turn that started with it on rehearses too.
    rehearsal: aiAutomationInRehearsal(automation) || input.autoOn === false,
    ...(input.learning !== undefined ? { learning: input.learning } : {}),
    tighten: {
      ...(input.paused !== undefined ? { paused: input.paused } : {}),
      ...(input.held !== undefined ? { held: input.held } : {}),
      ...(review !== undefined ? { review } : {}),
      ...(ownerAlwaysAsks !== undefined ? { ownerAlwaysAsks } : {}),
      ...(termAsks !== undefined ? { termAsksEveryTime: `${OP_TERMS[termAsks].words}, until you lift it` } : {}),
      ...(incomplete ? { incomplete } : {}),
      // D-410 ruling 35 — never dropped by the owner's lift: a lift opens a term, not the public.
      ...(verdict?.reachesPublic === true ? { publicReach: PUBLIC_REACH_WORDS } : {}),
      ...(input.authorAlways === true ? { authorAlways: 'its pack asks every time for this op' } : {}),
      ...(promised?.asks !== undefined ? { promise: promised.asks } : {}),
      ...(promised?.unstated !== undefined ? { unstated: promised.unstated } : {}),
      ...(input.sendRule !== undefined ? { sendRule: input.sendRule } : {}),
      ...(input.pastLimit !== undefined ? { pastLimit: input.pastLimit } : {}),
    },
  });
  const grid: GridDecision = lookalike === undefined ? decision : { ...decision, lookalike };
  const detail = `In an AI automation: ${grid.pieces.join('; ')}.`;
  // D-410 part 5d, step 3a — a write of a run its automation decided at its case (§7.6: decided once, at the case): the
  // case's decision answers its cell, its terms, its rehearsal and its limits, which the case weighed already. What
  // only this op or this moment carries still stands: a pause, a case the owner holds, the owner's own "ask every
  // time" for the op, a review its lift needs, its pack's own "ask every time", and a standing tripwire.
  const decided = aiAutomationRunDecisionOf(input.source);
  if (decided !== undefined && aiAutomationRunDecisionCovers(decided, input.op, input.args)
    && !(grid.action === 'refuse' && (grid.paused === true || grid.held === true))
    && review === undefined && ownerAlwaysAsks === undefined && input.authorAlways !== true && input.tripwire?.stands !== true) {
    return {
      verdict: 'admit', grid: { ...grid, action: 'run', pieces: [...grid.pieces, `decided at its case: ${decided.action}`] },
      ...(base.authorization_provenance !== undefined ? { authorization_provenance: base.authorization_provenance } : {}),
    };
  }
  if (grid.action === 'refuse') {
    return {
      verdict: 'deny',
      code: grid.paused ? 'ai_automation_paused' : grid.held ? 'ai_automation_case_held' : 'ai_automation_not_allowed',
      detail, grid,
    };
  }
  if (grid.action === 'run') {
    return {
      verdict: 'admit', grid,
      ...(base.authorization_provenance !== undefined ? { authorization_provenance: base.authorization_provenance } : {}),
    };
  }
  // An ask: keep a review's own lift reason, the more specific one; then a term's that asks every time; any other ask
  // is the cell's. Either way no standing permission stands in for it (§15.2).
  const termLift = termAsks !== undefined ? termLiftReason(termAsks) : promised?.lift;
  const authorization_provenance: AuthorizationProvenance = {
    pre_lift_approval: base.authorization_provenance?.pre_lift_approval ?? 'ask',
    lift_reason: lift !== undefined && reviewedEachTime(lift) && lift !== 'ai_automation_cell'
      ? lift : termLift ?? 'ai_automation_cell',
  };
  return {
    verdict: 'ask', risk_tier: input.risk, detail, authorization_provenance, grid,
    ...(base.verdict === 'ask' && base.owner_override !== undefined ? { owner_override: base.owner_override } : {}),
  };
};
