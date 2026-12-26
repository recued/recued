/** D-211 — global owner replacements for pack operation defaults.
 *
 * This control belongs to a PACK, not a contract. Each row shows the
 * pack-authored `{risk, approval}` and lets the owner replace either value for
 * that operation globally. Contract access remains a separate per-contract
 * boolean matrix rendered by `pack-access-controls.ts`.
 */

import {
  ACTION_RANKS,
  OPERATION_APPROVALS,
  RISK_TIERS,
  isActionRank,
  isApprovalBelowRiskFloor,
  isOpLiftBasis,
  isOpLiftLevel,
  madePackTool,
  type ActionRank,
  type BulkPackManifest,
  type OpLiftBasis,
  type OpLiftLevel,
  type OperationApproval,
  type OperationRiskTier,
  type OwnerOperationIngredientView,
  type OwnerOperationLiftView,
  type OwnerOperationPolicyInput,
  type OwnerOperationSpecView,
  type OwnerOperationView,
  type PackListEntry,
  type StatedRecord,
  type StoredOpProof,
} from '@recued/contracts';

import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import { actionName } from './install-names.js';
import { createOwnerChecksPanel, OWNER_CHECK_STYLES, type OwnerChecksRpc } from './owner-check-controls.js';

export const OWNER_OPERATION_ATTR = 'data-recued-owner-operation-defaults';
export const OWNER_OPERATION_ROW_ATTR = 'data-recued-owner-operation-row';
export const OWNER_OPERATION_RISK_ATTR = 'data-recued-owner-operation-risk';
export const OWNER_OPERATION_APPROVAL_ATTR = 'data-recued-owner-operation-approval';
export const OWNER_OPERATION_ERROR_ATTR = 'data-recued-owner-operation-error';
/** The pack declares ingredients but none are in the server's operation
 *  inventory — distinct from a pack that genuinely declares no operations. */
export const OWNER_OPERATION_UNMATCHED_ATTR = 'data-recued-owner-operation-unmatched';
export const OWNER_OPERATION_STALE_ATTR = 'data-recued-owner-operation-stale';
export const OWNER_OPERATION_CONFIRM_ATTR = 'data-recued-owner-operation-confirm';
export const OWNER_OPERATION_CONFIRM_CANCEL_ATTR =
  'data-recued-owner-operation-confirm-cancel';
/** D-410 slice 9 — the owner's rank for the op, which only an AI automation's grid reads (§3.1, §3.4 9). */
export const OWNER_OPERATION_RANK_ATTR = 'data-recued-owner-operation-rank';
/** What a rank below Recued's proposal unlocks, shown before it is written, with Rank it and Cancel. */
export const OWNER_OPERATION_RANK_WORDS_ATTR = 'data-recued-owner-operation-rank-words';
export const OWNER_OPERATION_RANK_CONFIRM_ATTR = 'data-recued-owner-operation-rank-confirm';
/** And after: what the owner was told, for as long as their rank is below Recued's. */
export const OWNER_OPERATION_RANK_TOLD_ATTR = 'data-recued-owner-operation-rank-told';
/** D-410 slice 9, part 3 — an op that asks every time: the owner's lift, chosen past the strongest warning. */
export const OWNER_OPERATION_LIFT_ATTR = 'data-recued-owner-operation-lift';
/** D-410 ruling 19 — the switch for Recued's AI's advice on each ask of the op. */
export const OWNER_OPERATION_ADVICE_ATTR = 'data-recued-owner-operation-advice';
export const OWNER_OPERATION_LIFT_WORDS_ATTR = 'data-recued-owner-operation-lift-words';
export const OWNER_OPERATION_LIFT_CONFIRM_ATTR = 'data-recued-owner-operation-lift-confirm';
/** D-410 slice 9, part 3 — its checks' proof: where it stands, and the test against one record. */
export const OWNER_OPERATION_PROOF_ATTR = 'data-recued-owner-operation-proof';
export const OWNER_OPERATION_PROOF_OPEN_ATTR = 'data-recued-owner-operation-proof-open';
export const OWNER_OPERATION_PROOF_FIELD_ATTR = 'data-recued-owner-operation-proof-field';
/** D-410 slice 9, piece 3 — the line saying how many of an op's actions ran on the owner's word, and its "Prove it". */
export const OWNER_OPERATION_OWNER_WORD_ATTR = 'data-recued-owner-operation-owner-word';
export const OWNER_OPERATION_OWNER_WORD_PROVE_ATTR = 'data-recued-owner-operation-owner-word-prove';
export const OWNER_OPERATION_PROOF_SUBMIT_ATTR = 'data-recued-owner-operation-proof-submit';

export type OwnerOperationListCaller = (
  args?: { ingredient_id?: string },
) => Promise<{ overrides: OwnerOperationView[] }>;

export type OwnerOperationInventoryCaller =
  () => Promise<{ ingredients: ReadonlyArray<OwnerOperationIngredientView> }>;

export type OwnerOperationUpsertCaller = (args: {
  ingredient_id: string;
  operation_id: string;
  policy: OwnerOperationPolicyInput;
}) => Promise<OwnerOperationView>;

export type OwnerOperationDeleteCaller = (args: {
  ingredient_id: string;
  operation_id: string;
}) => Promise<{ deleted: boolean }>;

/** D-410 slice 9, part 3 — test an op's checks against one record (`collection.operation.proveTerms`). */
export type OwnerOperationProveCaller = (args: {
  ingredient_id: string;
  operation_id: string;
  connection: string;
  record: StatedRecord;
}) => Promise<{ proof: StoredOpProof }>;

/** D-410 slice 9, part 3 — each tested op of an ingredient (`collection.operation.listProofs`). */
export type OwnerOperationProofsCaller = (args: { ingredient_id: string }) => Promise<{ proofs: StoredOpProof[] }>;

export interface OwnerOperationControllerOptions {
  document: Document;
  runOperations?: OwnerOperationInventoryCaller;
  runListOverrides?: OwnerOperationListCaller;
  runUpsertOverride?: OwnerOperationUpsertCaller;
  runDeleteOverride?: OwnerOperationDeleteCaller;
  /** D-410 slice 9, part 3 — the proof's test and the proofs kept. Absent: no proof is shown or tested. */
  runProveTerms?: OwnerOperationProveCaller;
  runListProofs?: OwnerOperationProofsCaller;
  /** D-410 ruling 16, part 4 — the owner's own checks: listed, written, removed and tested. Absent: none is shown. */
  runOwnerChecks?: OwnerChecksRpc;
  onChange: () => void;
}

export interface OwnerOperationController {
  readonly enabled: boolean;
  refresh(): Promise<void>;
  renderForPack(pack: PackListEntry): HTMLElement | null;
  whenLoaded(): Promise<void>;
  dispose(): void;
}

/** D-410 slice 9 — what the owner already said yes to for one write. */
interface Confirmed {
  readonly risk?: boolean;
  readonly rank?: boolean;
  readonly lift?: boolean;
}

interface PendingConfirmation {
  ingredient_id: string;
  operation_id: string;
  policy: OwnerOperationPolicyInput;
  /** D-410 slice 9 — what it confirms: a lower risk, a rank below Recued's proposal, or a lift, with the words the
   *  owner is told. */
  kind?: 'risk' | 'rank' | 'lift';
  words?: string;
  /** The yeses already given for this write. One write can ask for each in turn (a lower risk, then a lift whose
   *  declaration changed), and sending only the last yes would ask for the first again, for ever. */
  confirmed?: Confirmed;
}

type RankProposal = NonNullable<OwnerOperationSpecView['rank_proposal']>;

/** D-410 slice 9 — each rank's name, as §3.1 tables them. */
const RANK_NAMES: Readonly<Record<ActionRank, string>> = {
  1: 'Look, draft', 2: 'Create inside Recued', 3: 'Change records', 4: 'Send outside', 5: 'Pay, delete',
};
const rankLabel = (rank: ActionRank): string => `${rank} ${RANK_NAMES[rank]}`;

/** D-410 slice 9, part 3 — the owner's whole row as a write carries it. A write REPLACES the row, so a facet a change
 *  leaves out is erased: a risk changed here used to drop the op's rank, and would drop its lift. */
const ownerPolicyOf = (owner: OwnerOperationView | undefined): OwnerOperationPolicyInput => ({
  ...(owner?.risk !== undefined ? { risk: owner.risk } : {}),
  ...(owner?.approval !== undefined ? { approval: owner.approval } : {}),
  ...(owner?.rank !== undefined ? { rank: owner.rank } : {}),
  ...(owner?.lift !== undefined && owner.lift_on !== undefined ? { lift: owner.lift, lift_on: owner.lift_on } : {}),
  // D-410 ruling 19 — and the AI's advice on its asks, or a change to anything else would switch it off.
  ...(owner?.ask_advice === true ? { ask_advice: true } : {}),
});

const withoutFacets = (policy: OwnerOperationPolicyInput, facets: readonly (keyof OwnerOperationPolicyInput)[]): OwnerOperationPolicyInput => {
  const copy: Record<string, unknown> = { ...policy };
  for (const facet of facets) delete copy[facet];
  return copy as OwnerOperationPolicyInput;
};

const liftNouns = (term: 'pay_out' | 'refund'): { readonly payees: string; readonly done: string } =>
  term === 'refund' ? { payees: 'customers', done: 'refunded' } : { payees: 'payees', done: 'paid' };
const aOrAn = (noun: string): string => `${/^[aeiou]/.test(noun) ? 'an' : 'a'} ${noun}`;

/** One lift's label on the pack's page, in the owner's words. */
const liftChoiceLabel = (view: Extract<OwnerOperationLiftView, { choices: unknown }>, level: OpLiftLevel, on: OpLiftBasis): string => {
  const n = liftNouns(view.term);
  const what = level === 'known' ? `${n.payees} you ${n.done} before` : `new ${n.payees} too, when ${aOrAn(view.record)} names them`;
  return `Lifted · ${what}, ${on === 'evidence' ? 'while its checks are proven' : 'on your word'}`;
};

const PROOF_FIELDS = ['connection', 'id', 'payee', 'due', 'currency'] as const;
type ProofField = typeof PROOF_FIELDS[number];

/** Where an op's proof stands, in the owner's words. */
const proofStatusWords = (proof: StoredOpProof | undefined, record: string): string => {
  const date = (at: number): string => new Date(at).toLocaleDateString();
  if (proof === undefined) return 'Its checks are not tested yet.';
  if (proof.withdrawn_at !== undefined) {
    return `Its checks are not proven any more: ${proof.withdrawn_because ?? 'it was withdrawn'} (${date(proof.withdrawn_at)}). Test them again.`;
  }
  if (proof.proven) return `Its checks were proven against ${record} ${proof.record_id} at ${proof.connection} on ${date(proof.at)}.`;
  const result = proof.results.find((entry) => entry.cannot !== undefined || entry.disagrees !== undefined
    || entry.proof?.proven !== true || entry.over_due === 'let_through');
  const why = result?.cannot ?? result?.disagrees
    ?? (result?.over_due === 'let_through' ? 'one cent over what is due went through' : undefined)
    ?? (result?.proof?.goodCallRefused !== undefined ? `your own ${record} was refused: ${result.proof.goodCallRefused.words}` : undefined)
    ?? (result?.proof?.cannot !== undefined && result.proof.cannot.length > 0 ? `its declaration cannot try ${result.proof.cannot.join(', ').replaceAll('_', ' ')}` : undefined)
    ?? 'a wrong call went through';
  return `Its last test did not prove its checks: ${why}.`;
};

const riskLabel = (risk: OperationRiskTier): string =>
  risk.charAt(0).toUpperCase() + risk.slice(1);

const approvalLabel = (approval: OperationApproval): string =>
  approval.charAt(0).toUpperCase() + approval.slice(1);

const keyOf = (ingredientId: string, operationId: string): string =>
  `${ingredientId}\u0000${operationId}`;

/** Ingredient ids whose operation defaults belong to this pack. Compositions
 * install a generated catalog ingredient; ingredient refs install a
 * simple/catalog manifest directly. */
export const packOperationIngredientSlugs = (
  manifest: BulkPackManifest,
): string[] => {
  const slugs = new Set<string>();
  for (const content of manifest.contents ?? []) {
    if (content.type === 'composition') {
      const slug = content.composition.slug.trim();
      if (slug !== '') slugs.add(slug);
      for (const ingredient of content.composition.ingredients ?? []) {
        const nested = typeof ingredient?.slug === 'string' ? ingredient.slug.trim() : '';
        if (nested !== '') slugs.add(nested);
      }
      // ⛔ A composition's own slug is NOT necessarily the id of the ingredient
      // it installs. It declares its ingredients explicitly, each with its own
      // slug, and THOSE are what land in the executor registry that
      // `collection.operation.listOperations` enumerates.
      //
      // 798 of the corpus's 825 composition packs happen to name the ingredient
      // after the composition, so the join worked and the feature looked fine.
      // The other 27 — `rental-book` (composition `rental-book`, ingredient
      // `rental-book-records`), every other `*-records` pack, `clamav-pack`
      // (`clamav` → `clamdscan`), `csvkit` (`csvkit` → `csvclean`) — matched
      // nothing and silently lost their whole Permissions tab.
      //
      // The composition slug is KEPT, not replaced: those 798 depend on it, and
      // a composition may register under either name.
      continue;
    }
    if (content.type === 'ingredient') {
      const slug = content.slug?.trim() ?? content.ingredient_id?.trim();
      if (slug !== undefined && slug !== '') slugs.add(slug);
    }
  }
  return [...slugs];
};

const errorCode = (err: unknown): string | undefined =>
  typeof err === 'object' && err !== null && typeof (err as { code?: unknown }).code === 'string'
    ? (err as { code: string }).code
    : undefined;

const errorDetails = (err: unknown): Record<string, unknown> | undefined =>
  typeof err === 'object'
    && err !== null
    && typeof (err as { details?: unknown }).details === 'object'
    && (err as { details?: unknown }).details !== null
    ? (err as { details: Record<string, unknown> }).details
    : undefined;

const ownerOperationErrorMessage = (err: unknown): string => {
  const details = errorDetails(err);
  if (errorCode(err) === 'owner_operation_below_floor') {
    const risk = details?.effective_risk;
    const floor = details?.floor;
    return typeof floor === 'string'
      ? `Asking cannot be set lower than the ${typeof risk === 'string' ? `${risk} ` : ''}`
        + `least this action allows (${floor}).`
      : 'Asking cannot be set lower than this action allows.';
  }
  if (errorCode(err) === 'owner_operation_risk_downgrade_confirm') {
    const before = details?.previous_risk ?? details?.declared_risk;
    const after = details?.new_risk;
    const floorBefore = details?.floor_before;
    const floorAfter = details?.floor_after;
    if (
      typeof before === 'string'
      && typeof after === 'string'
      && typeof floorBefore === 'string'
      && typeof floorAfter === 'string'
    ) {
      return `Confirm ${before} → ${after}: approval floor ${floorBefore} → ${floorAfter}; `
        + `session grants ${details?.session_grantable_after === true ? 'enabled' : 'disabled'}; `
        + `delegation learning ${details?.delegation_learnable_after === true ? 'enabled' : 'disabled'}.`;
    }
    return 'Say you mean to call this less risky, and that it will ask you less often.';
  }
  // D-410 slice 9, part 3 — a lift this op cannot take, in the server's words.
  if (errorCode(err) === 'owner_operation_lift_unavailable' && typeof details?.words === 'string') return details.words;
  return humanizeRpcError(err);
};

export const createOwnerOperationController = (
  opts: OwnerOperationControllerOptions,
): OwnerOperationController => {
  const enabled =
    opts.runOperations !== undefined
    && opts.runListOverrides !== undefined;
  const editable =
    enabled
    && opts.runUpsertOverride !== undefined
    && opts.runDeleteOverride !== undefined;
  let disposed = false;
  let loading = false;
  let error: string | null = null;
  let ingredients: ReadonlyArray<OwnerOperationIngredientView> = [];
  let overrides = new Map<string, OwnerOperationView>();
  let pendingLoad: Promise<void> = Promise.resolve();
  let generation = 0;
  const pending = new Set<string>();
  const rowErrors = new Map<string, string>();
  const confirmations = new Map<string, PendingConfirmation>();
  // D-410 slice 9, part 3 — each op's proof, and the test form the owner has open, kept across renders.
  let proofs = new Map<string, StoredOpProof>();
  const proofForms = new Map<string, { values: Partial<Record<ProofField, string>>; error?: string; busy?: boolean }>();
  // D-410 ruling 16, part 4 — each op's checks of the owner's own, under its row.
  const ownerChecks = opts.runOwnerChecks === undefined ? undefined : createOwnerChecksPanel({
    document: opts.document, rpc: opts.runOwnerChecks, editable,
    onChange: () => { if (!disposed) opts.onChange(); },
  });

  const refresh = (): Promise<void> => {
    if (!enabled || disposed) return Promise.resolve();
    const current = ++generation;
    loading = true;
    error = null;
    pendingLoad = Promise.all([
      (opts.runOperations as OwnerOperationInventoryCaller)(),
      (opts.runListOverrides as OwnerOperationListCaller)(),
    ]).then(async ([catalog, listed]) => {
      if (disposed || current !== generation) return;
      ingredients = catalog.ingredients;
      overrides = new Map(
        listed.overrides.map((row) => [keyOf(row.ingredient_id, row.operation_id), row]),
      );
      // D-410 slice 9, part 3 — the proofs of each ingredient with an op whose checks can be tested. One that cannot
      // be read shows none, never an error over the whole page.
      const tested = new Map<string, StoredOpProof>();
      if (opts.runListProofs !== undefined) {
        for (const ingredient of catalog.ingredients) {
          if (!ingredient.operations.some((operation) => operation.lift !== undefined && 'reads_record' in operation.lift
            && operation.lift.reads_record)) continue;
          try {
            const { proofs: listedProofs } = await opts.runListProofs({ ingredient_id: ingredient.ingredient_id });
            for (const proof of listedProofs) tested.set(keyOf(proof.ingredient_id, proof.operation_id), proof);
          } catch { /* its proofs are shown as untested */ }
        }
      }
      // D-410 ruling 16, part 4 — and the owner's own checks of each ingredient with an op that takes them.
      const showChecks = ownerChecks === undefined ? undefined : await ownerChecks.load(catalog.ingredients);
      if (disposed || current !== generation) return;
      proofs = tested;
      showChecks?.();
    }).catch((err: unknown) => {
      if (!disposed && current === generation) error = humanizeRpcError(err);
    }).finally(() => {
      if (!disposed && current === generation) {
        loading = false;
        opts.onChange();
      }
    });
    return pendingLoad;
  };

  const persist = async (request: PendingConfirmation): Promise<void> => {
    if (!editable || disposed) return;
    const key = keyOf(request.ingredient_id, request.operation_id);
    pending.add(key);
    rowErrors.delete(key);
    confirmations.delete(key);
    opts.onChange();
    try {
      const confirmed = request.confirmed ?? {};
      const policy = {
        ...request.policy,
        ...(confirmed.risk === true ? { confirm_risk_downgrade: true } : {}),
        ...(confirmed.rank === true ? { confirm_rank_below_proposal: true } : {}),
        ...(confirmed.lift === true ? { confirm_lift: true } : {}),
      };
      // Only a row with nothing left of the owner's is deleted: its rank or its lift is the owner's too.
      if (policy.risk === undefined && policy.approval === undefined && policy.rank === undefined && policy.lift === undefined
        && policy.ask_advice !== true) {
        await (opts.runDeleteOverride as OwnerOperationDeleteCaller)({
          ingredient_id: request.ingredient_id,
          operation_id: request.operation_id,
        });
        overrides.delete(key);
      } else {
        const written = await (opts.runUpsertOverride as OwnerOperationUpsertCaller)({
          ingredient_id: request.ingredient_id,
          operation_id: request.operation_id,
          policy,
        });
        overrides.set(key, written);
      }
    } catch (err) {
      const code = errorCode(err);
      const details = errorDetails(err);
      if (code === 'owner_operation_risk_downgrade_confirm') {
        confirmations.set(key, { ...request, kind: 'risk' });
      }
      // D-410 slice 9 — a rank below Recued's proposal asks first, saying what it unlocks; a lift asks first, in the
      // strongest warning's words. The confirmation shows the server's own words, under the choice they are about.
      if (code === 'owner_operation_rank_below_proposal_confirm' && typeof details?.unlocks === 'string') {
        confirmations.set(key, { ...request, kind: 'rank', words: details.unlocks });
      } else if (code === 'owner_operation_lift_confirm' && typeof details?.words === 'string') {
        confirmations.set(key, { ...request, kind: 'lift', words: details.words });
      } else {
        rowErrors.set(key, ownerOperationErrorMessage(err));
      }
    } finally {
      pending.delete(key);
      if (!disposed) opts.onChange();
    }
  };

  /** D-410 slice 9 — the owner's rank for the op, beside Risk and Approval: Recued's proposal, or the owner's own (§3.4,
   *  9). Below the proposal, what it unlocks shows under it: before it is written, with Rank it and Cancel, and after,
   *  as the owner was told, until they move it back. */
  const renderRank = (
    row: HTMLElement, ingredient_id: string, operation_id: string, called: string, proposal: RankProposal,
    owner: OwnerOperationView | undefined, key: string,
  ): void => {
    const select = opts.document.createElement('select');
    select.setAttribute(OWNER_OPERATION_RANK_ATTR, '');
    select.setAttribute('aria-label', `How much “${called}” does, as your AI automations rank it`);
    select.setAttribute('title', `Recued ranks it ${rankLabel(proposal.rank)}: ${proposal.because}`);
    const recued = opts.document.createElement('option');
    recued.setAttribute('value', '');
    recued.textContent = `Recued · ${rankLabel(proposal.rank)}`;
    select.appendChild(recued);
    for (const rank of ACTION_RANKS) {
      const option = opts.document.createElement('option');
      option.setAttribute('value', String(rank));
      option.textContent = `Owner · ${rankLabel(rank)}`;
      select.appendChild(option);
    }
    // While its warning is shown, the select shows the rank the owner picked, not the one still written.
    const confirmation = confirmations.get(key);
    const shown = confirmation?.kind === 'rank' ? confirmation.policy.rank : owner?.rank;
    select.value = shown !== undefined ? String(shown) : '';
    if (!editable || pending.has(key)) select.setAttribute('disabled', '');
    else select.addEventListener('change', () => {
      const rank = Number(select.value);
      void persist({
        ingredient_id, operation_id,
        policy: {
          ...withoutFacets(ownerPolicyOf(owner), ['rank']),
          ...(select.value !== '' && isActionRank(rank) ? { rank } : {}),
        },
      });
    });
    row.appendChild(select);
    if (confirmation?.kind === 'rank') {
      const words = opts.document.createElement('p');
      words.setAttribute(OWNER_OPERATION_RANK_WORDS_ATTR, '');
      words.className = 'owner-operation-warning';
      words.textContent = confirmation.words ?? '';
      row.appendChild(words);
      const actions = opts.document.createElement('span');
      actions.className = 'owner-operation-confirm';
      const confirm = opts.document.createElement('button');
      confirm.setAttribute('type', 'button');
      confirm.setAttribute(OWNER_OPERATION_RANK_CONFIRM_ATTR, '');
      confirm.textContent = confirmation.policy.rank !== undefined ? `Rank it ${confirmation.policy.rank}` : 'Rank it';
      confirm.addEventListener('click', () => void persist({ ...confirmation, confirmed: { ...confirmation.confirmed, rank: true } }));
      actions.appendChild(confirm);
      const cancel = opts.document.createElement('button');
      cancel.setAttribute('type', 'button');
      cancel.setAttribute(OWNER_OPERATION_CONFIRM_CANCEL_ATTR, '');
      cancel.textContent = 'Cancel';
      cancel.addEventListener('click', () => { confirmations.delete(key); opts.onChange(); });
      actions.appendChild(cancel);
      row.appendChild(actions);
      return;
    }
    if (owner?.rank !== undefined && owner.rank < proposal.rank) {
      const told = opts.document.createElement('p');
      told.setAttribute(OWNER_OPERATION_RANK_TOLD_ATTR, '');
      told.className = 'owner-operation-warning';
      told.textContent = owner.rank_words
        ?? `Recued ranks this op ${rankLabel(proposal.rank)} (${proposal.because}); you ranked it ${rankLabel(owner.rank)}.`;
      row.appendChild(told);
    }
  };

  /** D-410 slice 9, part 3 — the lift select, the words of a lift that holds, and the proof block. */
  const renderLift = (
    row: HTMLElement, ingredient_id: string, operation_id: string, called: string, view: OwnerOperationLiftView,
    owner: OwnerOperationView | undefined, key: string,
  ): void => {
    if ('unavailable' in view) {
      const line = opts.document.createElement('p');
      line.className = 'owner-operation-note owner-operation-lift-line';
      line.textContent = `Asks every time. ${view.unavailable}`;
      row.appendChild(line);
      return;
    }
    const select = opts.document.createElement('select');
    select.setAttribute(OWNER_OPERATION_LIFT_ATTR, '');
    select.className = 'owner-operation-lift-line';
    select.setAttribute('aria-label', `Whether “${called}” still asks every time`);
    const none = opts.document.createElement('option');
    none.setAttribute('value', '');
    none.textContent = 'Asks every time';
    select.appendChild(none);
    for (const choice of view.choices) {
      const option = opts.document.createElement('option');
      option.setAttribute('value', `${choice.level}:${choice.on}`);
      option.textContent = liftChoiceLabel(view, choice.level, choice.on);
      select.appendChild(option);
    }
    // While its warning is shown, the select shows the lift the owner picked, not the one still written.
    const pendingLift = confirmations.get(key);
    const shown = pendingLift?.kind === 'lift' ? pendingLift.policy : owner;
    select.value = shown?.lift !== undefined && shown.lift_on !== undefined ? `${shown.lift}:${shown.lift_on}` : '';
    if (!editable || pending.has(key)) select.setAttribute('disabled', '');
    else select.addEventListener('change', () => {
      const [level, on] = select.value.split(':');
      void persist({
        ingredient_id, operation_id,
        policy: {
          ...withoutFacets(ownerPolicyOf(owner), ['lift', 'lift_on']),
          ...(isOpLiftLevel(level) && isOpLiftBasis(on) ? { lift: level, lift_on: on } : {}),
        },
      });
    });
    row.appendChild(select);
    // The strongest warning, right under the choice it is about, before anything is written.
    const confirmation = confirmations.get(key);
    if (confirmation?.kind === 'lift') renderLiftConfirmation(row, key, confirmation);
    if (!view.reads_record || opts.runListProofs === undefined) return;
    // Its checks' proof: where it stands, and the test against one record, which the owner opens.
    const proof = opts.document.createElement('div');
    proof.setAttribute(OWNER_OPERATION_PROOF_ATTR, '');
    proof.className = 'owner-operation-proof';
    const status = opts.document.createElement('p');
    status.className = 'owner-operation-note';
    status.textContent = proofStatusWords(proofs.get(key), view.record);
    proof.appendChild(status);
    const form = proofForms.get(key);
    if (opts.runProveTerms !== undefined && form === undefined) {
      const open = opts.document.createElement('button');
      open.setAttribute('type', 'button');
      open.setAttribute(OWNER_OPERATION_PROOF_OPEN_ATTR, '');
      open.textContent = 'Test its checks';
      open.addEventListener('click', () => { proofForms.set(key, { values: {} }); opts.onChange(); });
      proof.appendChild(open);
    }
    if (opts.runProveTerms !== undefined && form !== undefined) {
      const labels: Record<ProofField, string> = {
        connection: 'Its connection, as Connections names it',
        id: `The ${view.record}'s id at the vendor`,
        payee: `Whom it ${view.term === 'refund' ? 'refunds' : 'pays'}, as the vendor shows it`,
        due: 'What is still due on it, like 125.00',
        currency: 'Its currency, like USD',
      };
      const intro = opts.document.createElement('p');
      intro.className = 'owner-operation-note';
      intro.textContent = `Name one ${view.record} and say what you see for it at the vendor. Recued reads it and tries `
        + 'every wrong call against it. Nothing is paid.';
      proof.appendChild(intro);
      for (const field of PROOF_FIELDS) {
        // A visible label: a placeholder goes as soon as the owner types, and five filled boxes say nothing.
        const label = opts.document.createElement('label');
        label.className = 'owner-operation-proof-field';
        const caption = opts.document.createElement('span');
        caption.textContent = labels[field];
        label.appendChild(caption);
        const input = opts.document.createElement('input');
        input.setAttribute(OWNER_OPERATION_PROOF_FIELD_ATTR, field);
        input.value = form.values[field] ?? '';
        input.addEventListener('input', () => { form.values[field] = input.value; });
        if (form.busy === true) input.setAttribute('disabled', '');
        label.appendChild(input);
        proof.appendChild(label);
      }
      const submit = opts.document.createElement('button');
      submit.setAttribute('type', 'button');
      submit.setAttribute(OWNER_OPERATION_PROOF_SUBMIT_ATTR, '');
      submit.textContent = form.busy === true ? 'Testing…' : 'Test';
      if (form.busy === true) submit.setAttribute('disabled', '');
      else submit.addEventListener('click', () => void (async () => {
        const v = form.values;
        if (PROOF_FIELDS.some((field) => (v[field] ?? '').trim() === '')) {
          form.error = 'Fill in each of them.';
          opts.onChange();
          return;
        }
        form.busy = true;
        delete form.error;
        opts.onChange();
        try {
          const { proof: tested } = await (opts.runProveTerms as OwnerOperationProveCaller)({
            ingredient_id, operation_id, connection: v.connection!.trim(),
            record: { id: v.id!.trim(), payee: v.payee!.trim(), due: v.due!.trim(), currency: v.currency!.trim() },
          });
          proofs.set(key, tested);
          proofForms.delete(key);
        } catch (err) {
          form.busy = false;
          form.error = humanizeRpcError(err);
        } finally {
          if (!disposed) opts.onChange();
        }
      })());
      proof.appendChild(submit);
      if (form.error !== undefined) {
        const line = opts.document.createElement('span');
        line.setAttribute(OWNER_OPERATION_ERROR_ATTR, '');
        line.className = 'owner-operation-error';
        line.textContent = form.error;
        proof.appendChild(line);
      }
    }
    row.appendChild(proof);
  };

  /** D-410 slice 9, part 3 — the strongest warning, shown before a lift is written, with Lift it and Cancel. */
  const renderLiftConfirmation = (row: HTMLElement, key: string, confirmation: PendingConfirmation): void => {
    const words = opts.document.createElement('p');
    words.setAttribute(OWNER_OPERATION_LIFT_WORDS_ATTR, '');
    words.className = 'owner-operation-warning';
    words.textContent = confirmation.words ?? '';
    row.appendChild(words);
    const actions = opts.document.createElement('span');
    actions.className = 'owner-operation-confirm';
    const confirm = opts.document.createElement('button');
    confirm.setAttribute('type', 'button');
    confirm.setAttribute(OWNER_OPERATION_LIFT_CONFIRM_ATTR, '');
    confirm.textContent = 'Lift it';
    confirm.addEventListener('click', () => void persist({ ...confirmation, confirmed: { ...confirmation.confirmed, lift: true } }));
    actions.appendChild(confirm);
    const cancel = opts.document.createElement('button');
    cancel.setAttribute('type', 'button');
    cancel.setAttribute(OWNER_OPERATION_CONFIRM_CANCEL_ATTR, '');
    cancel.textContent = 'Cancel';
    cancel.addEventListener('click', () => { confirmations.delete(key); opts.onChange(); });
    actions.appendChild(cancel);
    row.appendChild(actions);
  };

  /** D-410 slice 9, piece 3 — how many of the op's actions ran on the owner's word in the last 30 days, and the way to
   *  prove them: its checks' test when it reads its record, else a check of the owner's own, tested. Keeping it needs
   *  nothing: the lift stays as the owner chose it. */
  const renderOwnerWord = (row: HTMLElement, key: string, operation: OwnerOperationIngredientView['operations'][number]): void => {
    const counted = operation.owner_word!;
    const line = opts.document.createElement('p');
    line.setAttribute(OWNER_OPERATION_OWNER_WORD_ATTR, String(counted.count));
    line.className = 'owner-operation-warning';
    const times = counted.count === 1 ? 'Once' : `${counted.count} times`;
    const provable = operation.lift !== undefined && 'reads_record' in operation.lift && operation.lift.reads_record
      && opts.runProveTerms !== undefined;
    line.textContent = `${times} in the last 30 days this ran on your word, the last on ${new Date(counted.last_at)
      .toLocaleDateString()}: no proof stood behind it. Prove it, ${provable ? 'by testing its checks' : 'with a check of yours, tested'}`
      + ', or keep it on your word.';
    row.appendChild(line);
    if (provable && !proofForms.has(key)) {
      const prove = opts.document.createElement('button');
      prove.setAttribute('type', 'button');
      prove.setAttribute(OWNER_OPERATION_OWNER_WORD_PROVE_ATTR, '');
      prove.textContent = 'Prove it';
      if (!editable) prove.setAttribute('disabled', '');
      else prove.addEventListener('click', () => { proofForms.set(key, { values: {} }); opts.onChange(); });
      const actions = opts.document.createElement('span');
      actions.className = 'owner-operation-confirm';
      actions.appendChild(prove);
      row.appendChild(actions);
    }
  };

  const renderForPack = (pack: PackListEntry): HTMLElement | null => {
    if (!enabled) return null;
    // Owner-operation overrides only exist for an INSTALLED pack's operations,
    // and `manifest` is present exactly then.
    if (pack.manifest === undefined) return null;
    const membership = new Set(packOperationIngredientSlugs(pack.manifest));
    // ⛔ Prefer the server's OWNERSHIP fact over the slug guess. `pack_slug` comes
    // off `installed_pack.ingredient_ids`, so it is right even when the installed
    // ingredient carries a name no author wrote — which is every Records pack,
    // whose catalog registers as `records-<hash>`. The slug set stays as the
    // fallback for an ingredient with no inventory row (a bundled manifest no
    // pack installed) and for a server too old to send the field.
    const scoped = ingredients.filter((ingredient) => (
      ingredient.pack_slug !== undefined
        ? ingredient.pack_slug === pack.slug
        : membership.has(ingredient.ingredient_id)
    ));
    // ⚠ `[].every(…)` is TRUE, so an empty `scoped` used to read as "this pack's
    // ingredients declare no operations" — the same answer as a pack that really
    // has none. That vacuous truth is what let the slug-join bug above hide: a
    // pack whose ingredients matched NOTHING reported "nothing to customize" and
    // looked deliberate. Keep the two apart, so the next join that breaks says so
    // instead of quietly removing a whole tab.
    const matchedNothing = membership.size > 0 && scoped.length === 0;
    if (!loading && error === null && !matchedNothing
      && scoped.every((ingredient) => ingredient.operations.length === 0)) {
      return null;
    }

    const root = opts.document.createElement('div');
    root.setAttribute(OWNER_OPERATION_ATTR, '');
    root.className = 'owner-operation-defaults';
    const note = opts.document.createElement('p');
    note.className = 'owner-operation-note';
    note.textContent =
      'What the Pack says is the starting point everywhere. What you say replaces it everywhere. Who may use it is a separate thing.';
    root.appendChild(note);

    if (loading) {
      const line = opts.document.createElement('p');
      line.textContent = 'Loading what these normally do…';
      root.appendChild(line);
      return root;
    }
    if (error !== null) {
      const line = opts.document.createElement('p');
      line.setAttribute(OWNER_OPERATION_ERROR_ATTR, '');
      line.className = 'owner-operation-error';
      line.textContent = error;
      root.appendChild(line);
      return root;
    }

    if (matchedNothing) {
      // The pack declares ingredients, but none of them are in the server's
      // operation inventory. For an uninstalled pack that is simply the truth;
      // for an installed one it is a real fault worth seeing rather than an
      // empty tab that reads as "this pack asks for nothing".
      const line = opts.document.createElement('p');
      line.setAttribute(OWNER_OPERATION_UNMATCHED_ATTR, '');
      line.className = 'owner-operation-note';
      line.textContent = pack.installed
        ? 'Your server does not know this Pack’s actions yet. Install the Pack again, or restart the server.'
        : 'Install this Pack to choose what its actions do by default.';
      root.appendChild(line);
      return root;
    }

    for (const ingredient of scoped) {
      if (ingredient.operations.length === 0) continue;
      const group = opts.document.createElement('div');
      group.className = 'owner-operation-group';
      const heading = opts.document.createElement('h4');
      heading.textContent = ingredient.name;
      group.appendChild(heading);

      for (const operation of ingredient.operations) {
        const key = keyOf(ingredient.ingredient_id, operation.operation_id);
        const owner = overrides.get(key);
        const effectiveRisk = owner?.risk ?? operation.risk_tier;
        const packApproval = operation.approval;
        const row = opts.document.createElement('div');
        row.setAttribute(OWNER_OPERATION_ROW_ATTR, '');
        row.setAttribute('data-ingredient-id', ingredient.ingredient_id);
        row.setAttribute('data-operation-id', operation.operation_id);
        row.className = 'owner-operation-row';

        const identity = opts.document.createElement('div');
        identity.className = 'owner-operation-identity';
        const name = opts.document.createElement('span');
        const called = madePackTool(operation.operation_id) ?? actionName(operation.operation_key);
        name.textContent = called;
        identity.appendChild(name);
        const id = opts.document.createElement('code');
        id.textContent = operation.operation_id;
        identity.appendChild(id);
        row.appendChild(identity);

        const risk = opts.document.createElement('select');
        risk.setAttribute(OWNER_OPERATION_RISK_ATTR, '');
        risk.setAttribute('aria-label', `Your risk setting for “${called}”`);
        const packRiskOption = opts.document.createElement('option');
        packRiskOption.setAttribute('value', '');
        packRiskOption.textContent = `Pack · ${riskLabel(operation.risk_tier)}`;
        risk.appendChild(packRiskOption);
        for (const tier of RISK_TIERS) {
          const option = opts.document.createElement('option');
          option.setAttribute('value', tier);
          option.textContent = `Owner · ${riskLabel(tier)}`;
          risk.appendChild(option);
        }
        risk.value = owner?.risk ?? '';
        if (!editable || pending.has(key)) risk.setAttribute('disabled', '');
        else risk.addEventListener('change', () => {
          void persist({
            ingredient_id: ingredient.ingredient_id,
            operation_id: operation.operation_id,
            policy: {
              ...withoutFacets(ownerPolicyOf(owner), ['risk']),
              ...(risk.value !== '' ? { risk: risk.value as OperationRiskTier } : {}),
            },
          });
        });
        row.appendChild(risk);

        const approval = opts.document.createElement('select');
        approval.setAttribute(OWNER_OPERATION_APPROVAL_ATTR, '');
        approval.setAttribute('aria-label', `When you want to be asked about “${called}”`);
        const packApprovalOption = opts.document.createElement('option');
        packApprovalOption.setAttribute('value', '');
        packApprovalOption.textContent = packApproval === undefined
          ? 'Pack · Automatic'
          : `Pack · ${approvalLabel(packApproval)}`;
        approval.appendChild(packApprovalOption);
        for (const posture of OPERATION_APPROVALS) {
          const option = opts.document.createElement('option');
          option.setAttribute('value', posture);
          option.textContent = `Owner · ${approvalLabel(posture)}`;
          if (isApprovalBelowRiskFloor(posture, effectiveRisk)) {
            option.setAttribute('disabled', '');
          }
          approval.appendChild(option);
        }
        approval.value = owner?.approval ?? '';
        if (!editable || pending.has(key)) approval.setAttribute('disabled', '');
        else approval.addEventListener('change', () => {
          void persist({
            ingredient_id: ingredient.ingredient_id,
            operation_id: operation.operation_id,
            policy: {
              ...withoutFacets(ownerPolicyOf(owner), ['approval']),
              ...(approval.value !== ''
                ? { approval: approval.value as OperationApproval }
                : {}),
            },
          });
        });
        row.appendChild(approval);

        // D-410 slice 9 — the owner's rank, beside Risk and Approval (§3.4, 9). A server older than it sends no proposal.
        if (operation.rank_proposal !== undefined) {
          renderRank(row, ingredient.ingredient_id, operation.operation_id, called, operation.rank_proposal, owner, key);
        }

        // D-410 slice 9, part 3 — an op that asks every time: its lift, and its checks' proof (§3.4, 9 and 10).
        if (operation.lift !== undefined) renderLift(row, ingredient.ingredient_id, operation.operation_id, called, operation.lift, owner, key);
        // D-410 slice 9, piece 3 — the actions that ran on the owner's word: prove it, or keep it (§8, §17).
        if (operation.owner_word !== undefined) renderOwnerWord(row, key, operation);
        // D-410 ruling 16, part 4 — an op that declares a term and writes: Recued's checks, and the owner's own (§3.8).
        ownerChecks?.render(row, ingredient.ingredient_id, operation);
        // D-410 ruling 19 — Recued's AI's advice on each of its asks, off until the owner switches it on: for an op that
        // can be held for them (one that writes), or one switched on already.
        if (effectiveRisk !== 'read' || owner?.ask_advice === true) {
          const label = opts.document.createElement('label');
          label.className = 'owner-operation-advice';
          const box = opts.document.createElement('input');
          box.setAttribute('type', 'checkbox');
          box.setAttribute(OWNER_OPERATION_ADVICE_ATTR, '');
          box.checked = owner?.ask_advice === true;
          if (!editable || pending.has(key)) box.setAttribute('disabled', '');
          else box.addEventListener('change', () => {
            void persist({
              ingredient_id: ingredient.ingredient_id,
              operation_id: operation.operation_id,
              policy: { ...withoutFacets(ownerPolicyOf(owner), ['ask_advice']), ...(box.checked ? { ask_advice: true } : {}) },
            });
          });
          label.appendChild(box);
          const words = opts.document.createElement('span');
          words.textContent = 'Recued\'s AI advises on each ask: one model call each time, on your free AI or your own key';
          label.appendChild(words);
          row.appendChild(label);
        }

        if (owner?.stale === true) {
          const stale = opts.document.createElement('span');
          stale.setAttribute(OWNER_OPERATION_STALE_ATTR, '');
          stale.className = 'owner-operation-warning';
          stale.textContent = 'The Pack changed this action after you looked at it.';
          row.appendChild(stale);
        }
        const rowError = rowErrors.get(key);
        if (rowError !== undefined) {
          const line = opts.document.createElement('span');
          line.setAttribute(OWNER_OPERATION_ERROR_ATTR, '');
          line.className = 'owner-operation-error';
          line.textContent = rowError;
          row.appendChild(line);
        }
        const confirmation = confirmations.get(key);
        // A rank's and a lift's warnings are under their choices (`renderRank`, `renderLift`).
        if (confirmation !== undefined && confirmation.kind === 'risk') {
          const actions = opts.document.createElement('span');
          actions.className = 'owner-operation-confirm';
          const confirm = opts.document.createElement('button');
          confirm.setAttribute('type', 'button');
          confirm.setAttribute(OWNER_OPERATION_CONFIRM_ATTR, '');
          confirm.textContent = 'Yes, less risky';
          confirm.addEventListener('click', () => void persist({ ...confirmation, confirmed: { ...confirmation.confirmed, risk: true } }));
          actions.appendChild(confirm);
          const cancel = opts.document.createElement('button');
          cancel.setAttribute('type', 'button');
          cancel.setAttribute(OWNER_OPERATION_CONFIRM_CANCEL_ATTR, '');
          cancel.textContent = 'Cancel';
          cancel.addEventListener('click', () => {
            confirmations.delete(key);
            rowErrors.delete(key);
            opts.onChange();
          });
          actions.appendChild(cancel);
          row.appendChild(actions);
        }
        group.appendChild(row);
      }
      root.appendChild(group);
    }
    return root;
  };

  return {
    enabled,
    refresh,
    renderForPack,
    whenLoaded: () => pendingLoad,
    dispose: () => {
      disposed = true;
      generation += 1;
    },
  };
};

export const OWNER_OPERATION_STYLES = `
[${OWNER_OPERATION_ATTR}] {
  display: grid;
  gap: 12px;
  container: owner-operations / inline-size;
}
[${OWNER_OPERATION_ATTR}] .owner-operation-note {
  margin: 0;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.5;
}
[${OWNER_OPERATION_ATTR}] .owner-operation-group {
  display: grid;
  gap: 6px;
}
[${OWNER_OPERATION_ATTR}] .owner-operation-group h4 {
  margin: 0;
  font-size: 12px;
  color: var(--muted);
}
[${OWNER_OPERATION_ROW_ATTR}] {
  display: grid;
  grid-template-columns: minmax(200px, 1fr) minmax(130px, 170px) minmax(130px, 170px) minmax(160px, 230px);
  gap: 8px;
  align-items: center;
  padding: 7px 0;
  border-bottom: 1px solid color-mix(in srgb, var(--border) 65%, transparent);
}
[${OWNER_OPERATION_ROW_ATTR}] .owner-operation-identity {
  display: grid;
  gap: 2px;
  min-width: 0;
}
[${OWNER_OPERATION_ROW_ATTR}] .owner-operation-identity code {
  color: var(--muted);
  font-size: 10px;
  overflow-wrap: anywhere;
}
[${OWNER_OPERATION_ROW_ATTR}] select {
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--surface);
  color: var(--fg);
  padding: 6px 8px;
}
[${OWNER_OPERATION_ROW_ATTR}] .owner-operation-error,
[${OWNER_OPERATION_ROW_ATTR}] .owner-operation-warning,
[${OWNER_OPERATION_ROW_ATTR}] .owner-operation-confirm {
  grid-column: 1 / -1;
  font-size: 11px;
}
[${OWNER_OPERATION_ROW_ATTR}] .owner-operation-lift-line,
[${OWNER_OPERATION_ROW_ATTR}] .owner-operation-proof {
  grid-column: 1 / -1;
  min-width: 0;
}
[${OWNER_OPERATION_ROW_ATTR}] .owner-operation-advice {
  grid-column: 1 / -1;
  display: flex;
  gap: 8px;
  align-items: flex-start;
  min-width: 0;
  font-size: 13px;
  overflow-wrap: anywhere;
}
[${OWNER_OPERATION_ROW_ATTR}] .owner-operation-proof {
  display: grid;
  gap: 6px;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr));
}
[${OWNER_OPERATION_ROW_ATTR}] .owner-operation-proof p { grid-column: 1 / -1; }
[${OWNER_OPERATION_ROW_ATTR}] .owner-operation-proof button { justify-self: start; }
[${OWNER_OPERATION_ROW_ATTR}] .owner-operation-proof-field {
  display: grid;
  gap: 2px;
  min-width: 0;
  font-size: 11px;
  color: var(--muted);
}
[${OWNER_OPERATION_ROW_ATTR}] .owner-operation-proof input {
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--surface);
  color: var(--fg);
  padding: 6px 8px;
}
[${OWNER_OPERATION_ATTR}] .owner-operation-error { color: var(--danger, #b3261e); }
[${OWNER_OPERATION_ATTR}] .owner-operation-warning { color: var(--warn, #8a5a00); }
[${OWNER_OPERATION_ROW_ATTR}] p.owner-operation-warning { margin: 0; line-height: 1.5; }
[${OWNER_OPERATION_ATTR}] .owner-operation-confirm {
  display: flex;
  gap: 8px;
}
@media (max-width: 720px) {
  [${OWNER_OPERATION_ROW_ATTR}] { grid-template-columns: 1fr; }
}
/* D-410 slice 9 — four across need about 650px of the page, wherever it sits: narrower, the op's name goes above its
   three choices, then one to a line. After the media query, so where both hold the page's own width decides. */
@container owner-operations (max-width: 700px) {
  [${OWNER_OPERATION_ROW_ATTR}] { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  [${OWNER_OPERATION_ROW_ATTR}] .owner-operation-identity { grid-column: 1 / -1; }
}
@container owner-operations (max-width: 480px) {
  [${OWNER_OPERATION_ROW_ATTR}] { grid-template-columns: minmax(0, 1fr); }
}
${OWNER_CHECK_STYLES}`;
