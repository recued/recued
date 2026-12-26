/** Reception owner UI for an exact form or booking recipe pairing.
 * The browser selects a local recipe. The server derives every binding and
 * permission, and rechecks any reviewed scope at confirmation. */
import type {
  Conn,
  PaidDocumentDirectCheckoutClaimConfiguration,
  ReceptionDoorBindView,
  ReceptionIntakeRecipePairGetResult,
  ReceptionPairPermissions,
  ReceptionIntakeRecipePairView,
  ServerRecipeListEntry,
  ServerRpcRegistry,
} from '@recued/contracts';
import {
  PAID_DOCUMENT_CHECKOUT_MAX_EXPIRY_WINDOW_MS,
  PAID_DOCUMENT_CHECKOUT_MIN_EXPIRY_WINDOW_MS,
  PAID_DOCUMENT_DIRECT_CHECKOUT_SELLER_ASSOCIATION_CONFIGURATION_VERSION,
  isSellerOfferId,
} from '@recued/contracts';
import { createActionDispatcher } from '@recued/ui-shared/action-dispatcher';
import { trackCustomerWorkspaceFocus } from './customer-workspace-focus.js';
import { renderPairSection, paymentFields } from './recipe-pairing-workspace.js';
export { RECEPTION_INTAKE_RECIPE_PAIR_SECTION_STYLES } from './recipe-pairing-styles.js';

import type { BroadcastSubscriber } from '../realtime/subscriber.js';
import { listAllRecipes } from '../shell/paged-lists.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { RECEPTION_ERROR_COPY } from './spine.js';

export type ReceptionIntakeRecipePairSectionConn = Conn<
  Pick<
    ServerRpcRegistry,
    | 'recipe.list'
    | 'reception.intake_recipe_pair.get'
    | 'reception.intake_recipe_pair.bind'
    | 'reception.intake_recipe_pair.configure'
    | 'reception.intake_recipe_pair.clear'
  >
>;

const PAIR_SECTION_ACTIONS = [
  'reception-pair-select',
  'reception-pair-bind',
  'reception-pair-review',
  'reception-pair-config-open',
  'reception-pair-config-discard',
  'reception-pair-config-keep',
  // D-207 slice 1c — the owner accepts (or declines) the door's capability list.
  'reception-pair-consent-confirm',
  'reception-pair-consent-cancel',
  // D-207 follow-on — the owner also grants the confirmed closure standing
  // approval, so these ops stop asking per submission on THIS door.
  'reception-pair-consent-standing',
  'reception-pair-config-connection',
  'reception-pair-config-success-url',
  'reception-pair-config-cancel-url',
  'reception-pair-config-expiry-seconds',
  'reception-pair-config-template-ref',
  'reception-pair-config-seller-offer-id',
  'reception-pair-config-save',
  'reception-pair-refresh',
  'reception-pair-clear-request',
  'reception-pair-clear-confirm',
  'reception-pair-clear-cancel',
] as const;
type PairSectionAction = (typeof PAIR_SECTION_ACTIONS)[number];

const PAIR_SECTION_CHANGE_ACTIONS: ReadonlySet<PairSectionAction> = new Set([
  'reception-pair-select',
  // A checkbox reports through `change`, not `input`.
  'reception-pair-consent-standing',
]);

const PAIR_SECTION_CONFIG_INPUT_ACTIONS: ReadonlySet<PairSectionAction> = new Set([
  'reception-pair-config-connection',
  'reception-pair-config-success-url',
  'reception-pair-config-cancel-url',
  'reception-pair-config-expiry-seconds',
  'reception-pair-config-template-ref',
  'reception-pair-config-seller-offer-id',
]);

export type ClaimConfigurationDraft = {
  readonly stripeConnectionName: string;
  readonly successUrl: string;
  readonly cancelUrl: string;
  readonly expirySeconds: string;
  readonly templateFileRef: string;
  readonly sellerOfferId: string;
};

const EMPTY_CLAIM_CONFIGURATION_DRAFT: ClaimConfigurationDraft = {
  stripeConnectionName: '',
  successUrl: '',
  cancelUrl: '',
  expirySeconds: String(PAID_DOCUMENT_CHECKOUT_MIN_EXPIRY_WINDOW_MS / 1_000),
  templateFileRef: '',
  sellerOfferId: '',
};

const claimConfigurationDraftFor = (
  pair: ReceptionIntakeRecipePairView,
): ClaimConfigurationDraft => {
  // D-210 R-2 slice 4 — a claim is a property of an intake form's FIELDS, so only a FORM
  // pair has one. A ready SCHEDULING pair reaches none of this section's claim UI.
  if (pair.status !== 'ready' || pair.pair_subject !== 'form') {
    return EMPTY_CLAIM_CONFIGURATION_DRAFT;
  }
  const configuration = pair.claim_configuration_readiness.configuration;
  if (configuration === null) return EMPTY_CLAIM_CONFIGURATION_DRAFT;
  return {
    stripeConnectionName: configuration.stripe_connection_name,
    successUrl: configuration.success_url,
    cancelUrl: configuration.cancel_url,
    expirySeconds: String(configuration.expiry_window_ms / 1_000),
    templateFileRef: configuration.template_file_ref,
    sellerOfferId: configuration.version
      === PAID_DOCUMENT_DIRECT_CHECKOUT_SELLER_ASSOCIATION_CONFIGURATION_VERSION
      ? configuration.seller_offer_id
      : '',
  };
};

type PaymentField = keyof ClaimConfigurationDraft;

const paymentIssue = (draft: ClaimConfigurationDraft): { field: PaymentField; message: string } | null => {
  if (!/^[a-z0-9][a-z0-9-]{0,47}$/.test(draft.stripeConnectionName)) {
    return { field: 'stripeConnectionName', message: 'Use 1–48 lowercase letters, numbers or hyphens. Start with a letter or number.' };
  }
  if (!/^file:[0-9a-f]{32}$/.test(draft.templateFileRef)) {
    return { field: 'templateFileRef', message: 'Enter file: followed by 32 lowercase hexadecimal characters.' };
  }
  const isHttpsUrl = (value: string): boolean => {
    if (value.length === 0 || value.length > 2_048 || !value.startsWith('https://')) {
      return false;
    }
    try {
      const parsed = new URL(value);
      return parsed.protocol === 'https:'
        && parsed.hostname.length > 0
        && parsed.username === ''
        && parsed.password === '';
    } catch {
      return false;
    }
  };
  for (const field of ['successUrl', 'cancelUrl'] as const) {
    if (!isHttpsUrl(draft[field])) return { field, message: 'Enter an HTTPS address without a username or password.' };
  }
  const seconds = Number(draft.expirySeconds);
  if (!Number.isSafeInteger(seconds)
    || seconds * 1_000 < PAID_DOCUMENT_CHECKOUT_MIN_EXPIRY_WINDOW_MS
    || seconds * 1_000 > PAID_DOCUMENT_CHECKOUT_MAX_EXPIRY_WINDOW_MS) {
    return { field: 'expirySeconds', message: 'Enter a whole number from 1,800 to 86,400 seconds.' };
  }
  if (draft.sellerOfferId && !isSellerOfferId(draft.sellerOfferId)) {
    return { field: 'sellerOfferId', message: 'Use a valid Seller offer ID, or leave this field empty.' };
  }
  return null;
};

const claimConfigurationFromDraft = (
  draft: ClaimConfigurationDraft,
): PaidDocumentDirectCheckoutClaimConfiguration => {
  const common = {
    stripe_connection_name: draft.stripeConnectionName,
    success_url: draft.successUrl,
    cancel_url: draft.cancelUrl,
    expiry_window_ms: Number(draft.expirySeconds) * 1_000,
    template_file_ref: draft.templateFileRef,
  };
  if (draft.sellerOfferId === '') {
    return { version: 1, ...common };
  }
  return {
    version: PAID_DOCUMENT_DIRECT_CHECKOUT_SELLER_ASSOCIATION_CONFIGURATION_VERSION,
    ...common,
    seller_offer_id: draft.sellerOfferId,
  };
};

export interface PairSectionState {
  loading: boolean;
  pairRefreshing: boolean;
  saving: boolean;
  /** True only after a successful server pair read or mutation response.
   *  False blocks writes when the visible pair is retained merely as the
   *  last observation after a failed refresh. */
  authorityCurrent: boolean;
  pair: ReceptionIntakeRecipePairGetResult | null;
  recipes: ReadonlyArray<ServerRecipeListEntry>;
  selectedRecipeId: string;
  configurationDraft: ClaimConfigurationDraft;
  confirmingClear: boolean;
  paymentOpen: boolean;
  paymentIssue: ReturnType<typeof paymentIssue>;
  draftOwner: string | null;
  draftBase: ClaimConfigurationDraft;
  permission: ReceptionPairPermissions | ReceptionDoorBindView | null;
  reviewOpen: boolean;
  standingClosure: boolean;
  error: string | null;
  notice: string | null;
}

export interface ReceptionIntakeRecipePairSectionOptions {
  host: HTMLElement;
  conn: ReceptionIntakeRecipePairSectionConn;
  endpointId: string;
  /** Optional broadcast seam. Any mutation of this endpoint can change the
   * form snapshot or pair row, so the section re-reads the pair on the
   * endpoint-wide invalidation rather than interpreting the event payload. */
  subscribe?: BroadcastSubscriber['on'];
}

export interface ReceptionIntakeRecipePairSectionMount {
  /** Re-read both the exact pair and the complete durable recipe list. */
  update(): void;
  hasInFlightWork(): boolean;
  hasUnsavedChanges(): boolean;
  /** Detach dispatch/broadcast listeners and clear the host. Idempotent. */
  dispose(): void;
}

const pairErrorCopy = (error: unknown): string | null => {
  const classified = classifyRpcError(error);
  if (classified.suppressible) return null;
  if (classified.code !== null) {
    const receptionCopy = (RECEPTION_ERROR_COPY as Readonly<Record<string, string>>)[
      classified.code
    ];
    if (receptionCopy !== undefined) return receptionCopy;
  }
  if (classified.connectionCaused) return classified.copy;
  // Do not leak method names or store diagnostics from an unexpected server
  // error into owner-facing copy. The connection classifier already gives
  // safe, specific copy for offline / timeout / in-doubt failures.
  return 'Recued could not load or change this pairing. Refresh and try again.';
};

const bindingOf = (
  pair: ReceptionIntakeRecipePairView | null,
): ReceptionIntakeRecipePairView['binding'] => pair?.binding ?? null;

const selectedRecipeFor = (
  pair: ReceptionIntakeRecipePairView,
  recipes: ReadonlyArray<ServerRecipeListEntry>,
): string => {
  const recipeId = pair.binding?.recipe_id;
  return recipeId !== undefined && recipes.some((entry) => entry.recipe_id === recipeId)
    ? recipeId
    : '';
};

const sameSettings = (a: ClaimConfigurationDraft, b: ClaimConfigurationDraft) =>
  paymentFields.every(({ key }) => a[key] === b[key]);

export const mountReceptionIntakeRecipePairSection = (
  opts: ReceptionIntakeRecipePairSectionOptions,
): ReceptionIntakeRecipePairSectionMount => {
  const { host, conn, endpointId } = opts;
  let disposed = false;
  let loadToken = 0;
  let pairRefreshToken = 0;
  let pendingPairRefresh = false;
  let pendingFullLoad = false;
  let state: PairSectionState = {
    loading: true,
    pairRefreshing: false,
    saving: false,
    authorityCurrent: false,
    pair: null,
    recipes: [],
    selectedRecipeId: '',
    configurationDraft: EMPTY_CLAIM_CONFIGURATION_DRAFT,
    confirmingClear: false,
    draftBase: EMPTY_CLAIM_CONFIGURATION_DRAFT,
    draftOwner: null,
    paymentIssue: null,
    paymentOpen: false,
    permission: null,
    reviewOpen: false,
    standingClosure: false,
    error: null,
    notice: null,
  };

  let displacedAction: string | null = null;
  let displacedSelection: readonly [number, number, 'forward' | 'backward' | 'none' | null] | null = null;
  const focusOwner = host.ownerDocument ? trackCustomerWorkspaceFocus(host.ownerDocument) : null;
  let mayFocusResult: (() => boolean) | undefined;
  const hasConfigurationDraft = () => !sameSettings(state.configurationDraft, state.draftBase);
  const savedSettings = () => state.pair ? claimConfigurationDraftFor(state.pair) : EMPTY_CLAIM_CONFIGURATION_DRAFT;
  const draftConflict = () => hasConfigurationDraft() && (
    state.draftOwner !== state.pair?.binding?.recipe_id || state.pair?.status !== 'ready'
    || !sameSettings(state.draftBase, savedSettings())
  );
  const hasUnsavedChanges = () => hasConfigurationDraft()
    || state.selectedRecipeId !== (state.pair ? selectedRecipeFor(state.pair, state.recipes) : '')
    || state.standingClosure;
  const render = (preferredAction?: string): void => {
    if (disposed) return;
    const active = host.ownerDocument?.activeElement as HTMLInputElement | null;
    const inside = active && host.contains(active);
    const action = inside ? active.dataset.action ?? active.dataset.pairFocus ?? displacedAction : null;
    const href = inside ? active.getAttribute('href') : null;
    const selection = inside && typeof active.selectionStart === 'number'
      ? [active.selectionStart, active.selectionEnd!, active.selectionDirection] as const
      : inside && !active.dataset.action ? displacedSelection : null;
    const open = [...host.querySelectorAll?.<HTMLDetailsElement>('details[open]') ?? []].map(node => node.id);
    host.innerHTML = renderPairSection(endpointId, state, savedSettings(), hasConfigurationDraft(), draftConflict());
    for (const node of host.querySelectorAll?.<HTMLDetailsElement>('details') ?? []) {
      if (open.includes(node.id)) node.open = true;
    }
    if (!inside && !preferredAction) return;
    const candidates = [...host.querySelectorAll?.<HTMLInputElement>('[data-action],[data-pair-focus],a[href]') ?? []];
    const next = candidates.find(node => !node.disabled && (preferredAction
      ? (node.dataset.action ?? node.dataset.pairFocus) === preferredAction
      : action ? (node.dataset.action ?? node.dataset.pairFocus) === action : href && node.getAttribute('href') === href));
    const target = next ?? host.querySelector?.<HTMLElement>('.reception-intake-recipe-pair-section');
    if (target) {
      if (!next) target.tabIndex = -1;
      target.focus?.({ preventScroll: true });
      if (next && preferredAction) {
        const field = preferredAction.startsWith('reception-pair-config-');
        const panel = preferredAction === 'review-heading' ? next.closest('.reception-door-consent') : null;
        if (panel) {
          // Keep the link name in view when the whole review already fits.
          // On short screens start at the first permission, above the sticky actions.
          const pane = host.closest('[data-recued-webclient-content]');
          const fits = pane && panel.getBoundingClientRect().height <= pane.clientHeight - 20;
          panel.scrollIntoView({ block: fits ? 'nearest' : 'start' });
        } else {
          next.scrollIntoView?.({ block: field ? 'center' : preferredAction === 'feedback' ? 'start' : 'nearest' });
        }
      }
      if (next && !preferredAction && selection && typeof next.selectionStart === 'number') {
        next.setSelectionRange(selection[0], selection[1], selection[2] ?? undefined);
      }
    }
    displacedAction = next ? null : action ?? null;
    displacedSelection = next ? null : selection;
  };

  // Older hosts validate a closed key set. Fall back only on the explicit
  // unsupported-argument response. Never downgrade a failed confirmation.
  let supportsReview = true;
  const readPair = async (): Promise<ReceptionIntakeRecipePairGetResult> => {
    if (supportsReview) {
      try {
        return await conn('reception.intake_recipe_pair.get', { endpoint_id: endpointId, include_review: true });
      } catch (error) {
        if (classifyRpcError(error).code !== 'intake_recipe_pair_invalid') throw error;
        supportsReview = false;
      }
    }
    return conn('reception.intake_recipe_pair.get', { endpoint_id: endpointId });
  };

  const applyPair = (
    pair: ReceptionIntakeRecipePairGetResult,
    result?: { door?: ReceptionDoorBindView; saved?: boolean },
  ): void => {
    const previous = state.pair;
    const sameBinding = previous?.status === pair.status
      && previous.updated_at === pair.updated_at
      && previous.binding?.pair_revision === pair.binding?.pair_revision
      && previous.binding?.recipe_id === pair.binding?.recipe_id;
    const selectedRecipeId = sameBinding && !result ? state.selectedRecipeId : selectedRecipeFor(pair, state.recipes);
    // Only legacy servers lack the read projection. A response from one can
    // describe the observed row, never a different row or a changed scope.
    const permission = pair.review ? pair.review.permissions ?? null
      : result?.door ?? (sameBinding && !previous?.review ? state.permission : null);
    const sameReview = sameBinding && pair.review?.availability !== 'revoked' && !result && permission?.status === 'needs_consent'
      && state.permission?.status === 'needs_consent'
      && ('review_id' in permission
        ? 'review_id' in state.permission && permission.review_id === state.permission.review_id
        : permission === state.permission);
    // A readiness or availability change is not a change to the draft's
    // source. Keep its original base even across a stale interval so the
    // owner can compare local edits against the next saved configuration.
    const retain = !result?.saved && hasConfigurationDraft();
    const saved = claimConfigurationDraftFor(pair);
    state = {
      ...state, pair, permission, selectedRecipeId,
      pairRefreshing: false, authorityCurrent: true, confirmingClear: false,
      draftBase: retain ? state.draftBase : saved,
      draftOwner: retain ? state.draftOwner : pair.binding?.recipe_id ?? null,
      configurationDraft: retain ? state.configurationDraft : saved,
      paymentIssue: retain ? state.paymentIssue : null,
      paymentOpen: retain || (!result && state.paymentOpen && sameBinding),
      reviewOpen: sameReview && state.reviewOpen,
      standingClosure: sameReview && state.standingClosure,
      error: null,
      notice: sameBinding && !result && previous.review?.availability === pair.review?.availability
        && state.permission?.status === permission?.status
        ? state.notice : null,
    };
  };

  const load = async (): Promise<void> => {
    if (state.saving) {
      pendingFullLoad = true;
      return;
    }
    const token = ++loadToken;
    // A full read supersedes any narrower pair-only read already in flight.
    // Without this cross-invalidation, an older broadcast refresh could land
    // after the full read and overwrite its newer pair/list snapshot.
    pairRefreshToken += 1;
    state = {
      ...state,
      loading: true,
      pairRefreshing: false,
      authorityCurrent: false,
      error: null,
      notice: null,
      confirmingClear: false,
    };
    render();
    try {
      const [pair, listed] = await Promise.all([
        readPair(),
        listAllRecipes((request) => conn('recipe.list', request)),
      ]);
      if (disposed || token !== loadToken) return;
      state = { ...state, loading: false, recipes: listed.recipes };
      applyPair(pair);
      if (!listed.recipes.some(row => row.recipe_id === state.selectedRecipeId)) state = { ...state, selectedRecipeId: '' };
    } catch (error) {
      if (disposed || token !== loadToken) return;
      state = {
        ...state,
        loading: false,
        pairRefreshing: false,
        authorityCurrent: false,
        error: pairErrorCopy(error),
      };
    }
    render();
    if (pendingPairRefresh) {
      pendingPairRefresh = false;
      // A same-endpoint event may have arrived after this load's pair read.
      // Re-read once after `loading` clears so the older snapshot is never
      // the terminal view.
      void refreshPair();
    }
  };

  const refreshPair = async (): Promise<void> => {
    if (state.saving || state.loading || state.pairRefreshing) {
      pendingPairRefresh = true;
      return;
    }
    const token = ++pairRefreshToken;
    state = {
      ...state,
      pairRefreshing: true,
      authorityCurrent: false,
      error: null,
    };
    render();
    try {
      const pair = await readPair();
      if (disposed || token !== pairRefreshToken) return;
      applyPair(pair);
      render();
    } catch (error) {
      if (disposed || token !== pairRefreshToken) return;
      state = {
        ...state,
        pairRefreshing: false,
        authorityCurrent: false,
        error: pairErrorCopy(error),
      };
      render();
    }
    if (pendingPairRefresh) {
      pendingPairRefresh = false;
      void refreshPair();
    }
  };

  const reconcileConflict = async (error: unknown): Promise<void> => {
    const copy = pairErrorCopy(error);
    try {
      const pair = await readPair();
      if (!disposed) applyPair(pair);
    } catch {
      // Preserve the original conflict/error copy. The explicit Refresh
      // action remains available when the reconciliation read also fails.
      if (!disposed) state = { ...state, authorityCurrent: false };
    }
    if (disposed) return;
    state = { ...state, error: copy, notice: null };
  };

  const beginMutation = () => {
    pairRefreshToken++;
    state = { ...state, saving: true, confirmingClear: false, error: null, notice: null };
    render();
    mayFocusResult = focusOwner?.capture();
  };

  const finishMutation = (): void => {
    if (disposed) return;
    state = { ...state, saving: false };
    const target = state.error || state.notice ? 'feedback' : state.reviewOpen ? 'review-heading' : 'decision';
    render(mayFocusResult?.() ? target : undefined);
    if (pendingFullLoad) {
      pendingFullLoad = pendingPairRefresh = false;
      void load();
    } else if (pendingPairRefresh) {
      pendingPairRefresh = false;
      void refreshPair();
    }
  };

  const bindSelected = async (confirm = false): Promise<void> => {
    const observed = state.pair;
    const recipeId = state.selectedRecipeId;
    const permission = state.permission;
    const sameRecipe = observed?.binding?.recipe_id === recipeId;
    if (disposed || state.loading || state.pairRefreshing || state.saving || !state.authorityCurrent
      || !observed || (observed.status === 'stale' && !observed.binding)
      || observed.review?.availability === 'revoked' || !recipeId
      || (hasConfigurationDraft() && !(sameRecipe && observed.status === 'stale'))
      || (confirm && (!sameRecipe || !state.reviewOpen || permission?.status !== 'needs_consent'))) return;
    const standing = confirm && state.standingClosure;
    const expected = confirm && permission && 'review_id' in permission ? permission.review_id : undefined;
    beginMutation();
    try {
      const result = await conn('reception.intake_recipe_pair.bind', {
        endpoint_id: endpointId, recipe_id: recipeId, expected_updated_at: observed.updated_at,
        ...(confirm ? { confirm_capability: true } : {}),
        ...(expected ? { expected_review: expected } : {}),
        ...(standing ? { standing_closure: true } : {}),
      });
      if (disposed) return;
      let pair: ReceptionIntakeRecipePairGetResult = result.pair;
      if (observed.review) {
        // Consume our own notification, including when it arrived before the
        // response. A later notification still queues a fresh authoritative read.
        pendingPairRefresh = false;
        try {
          pair = await readPair();
        } catch {
          if (disposed) return;
          applyPair(result.pair);
          state = { ...state, authorityCurrent: false, error: 'Pairing saved. Refresh to check permissions and link status.' };
          return;
        }
      }
      if (disposed) return;
      applyPair(pair, { door: result.door });
      if (pair.status !== 'ready' || pair.binding.recipe_id !== recipeId
        || pair.binding.pair_revision !== result.pair.binding?.pair_revision) {
        state.error = 'The saved pairing changed. Review the current recipe.';
      } else if (state.permission?.status === 'needs_consent') {
        state.reviewOpen = true;
      } else if (state.permission?.status === 'bound' || state.permission?.status === 'approved') {
        const availability = pair.review ? `This link is ${pair.review.availability}.` : 'Check link status in Endpoints.';
        state.notice = `${confirm ? '' : 'Recipe paired. '}Permissions approved. ${availability}`;
      }
    } catch (error) {
      await reconcileConflict(error);
      state = { ...state, standingClosure: false, reviewOpen: false };
    } finally {
      finishMutation();
    }
  };

  const configureObserved = async (): Promise<void> => {
    const observed = state.pair;
    const issue = paymentIssue(state.configurationDraft);
    if (
      disposed
      || state.loading
      || state.pairRefreshing
      || state.saving
      || !state.authorityCurrent
      || observed === null
      || observed.status !== 'ready'
      || observed.pair_subject !== 'form'
      || observed.claim_configuration_authoring.status !== 'editable'
    ) return;
    if (draftConflict() || observed.review?.availability === 'revoked' || !state.paymentOpen) return;
    if (issue) {
      state = { ...state, paymentIssue: issue, paymentOpen: true, error: null, notice: null };
      render('reception-pair-config-' + paymentFields.find(field => field.key === issue.field)!.action);
      return;
    }
    const configuration = claimConfigurationFromDraft(state.configurationDraft);
    beginMutation();
    try {
      const result = await conn('reception.intake_recipe_pair.configure', {
        endpoint_id: endpointId,
        expected_updated_at: observed.updated_at,
        expected_pair_revision: observed.binding.pair_revision,
        configuration,
      });
      if (disposed) return;
      pendingPairRefresh = false;
      state = { ...state, draftBase: state.configurationDraft, paymentOpen: false };
      const notice = result.outcome === 'updated' ? 'Payment settings saved.' : 'Payment settings are up to date.';
      try {
        const pair = await readPair();
        if (disposed) return;
        applyPair(pair, { saved: true });
        const rejoin = pair.status === 'stale' && pair.binding?.recipe_id === observed.binding.recipe_id;
        state.notice = rejoin ? `${notice} Rejoin the recipe to use them.` : notice;
      } catch {
        if (disposed) return;
        state = {
          ...state,
          authorityCurrent: false,
          error:
            'Recued saved it, but could not show you the new state. Refresh before you change anything else.',
          notice,
        };
      }
    } catch (error) {
      await reconcileConflict(error);
    } finally {
      finishMutation();
    }
  };

  const clearObserved = async (): Promise<void> => {
    const observed = state.pair;
    if (
      disposed
      || state.loading
      || state.pairRefreshing
      || state.saving
      || !state.authorityCurrent
      || observed === null
      || observed.status === 'unpaired'
    ) return;
    if (!state.confirmingClear || hasConfigurationDraft()) return;
    beginMutation();
    try {
      const result = await conn('reception.intake_recipe_pair.clear', {
        endpoint_id: endpointId,
        expected_status: observed.status,
        expected_updated_at: observed.updated_at,
        expected_pair_revision: bindingOf(observed)?.pair_revision ?? null,
      });
      if (disposed) return;
      // `clear` is compare-and-delete over the exact observation above. Re-read
      // anyway so the rendered state is server authority, including the
      // idempotent `removed:false` path.
      pendingPairRefresh = false;
      const notice = result.removed
        ? 'Recipe removed. Link settings are unchanged.'
        : 'No recipe was paired.';
      try {
        const pair = await readPair();
        if (disposed) return;
        applyPair(pair);
        state = { ...state, notice };
      } catch {
        if (disposed) return;
        // The mutation itself returned successfully; do not mislabel a
        // follow-up read failure as a failed/unknown clear. Retain the old
        // observed pair and require a refresh before another decision.
        state = {
          ...state,
          authorityCurrent: false,
          confirmingClear: false,
          error:
            'Recipe removed. Refresh to check the current pairing.',
          notice,
        };
      }
    } catch (error) {
      await reconcileConflict(error);
    } finally {
      finishMutation();
    }
  };

  const updateConfigurationDraft = (
    field: keyof ClaimConfigurationDraft,
    event: Event,
    element: HTMLElement,
  ): void => {
    if ((event.type !== 'input' && event.type !== 'change')
      || !state.authorityCurrent
      || state.saving
      || state.pair?.status !== 'ready'
      || state.pair.pair_subject !== 'form'
      || state.pair.claim_configuration_authoring.status !== 'editable') return;
    const value = (element as HTMLInputElement).value;
    if (typeof value !== 'string') return;
    if (draftConflict() || state.pair.review?.availability === 'revoked') return;
    const redraw = state.error || state.notice || state.paymentIssue?.field === field;
    const dirty = hasConfigurationDraft();
    state = {
      ...state,
      paymentOpen: true,
      paymentIssue: state.paymentIssue?.field === field ? null : state.paymentIssue,
      configurationDraft: {
        ...state.configurationDraft,
        [field]: value,
      },
      error: null,
      notice: null,
      confirmingClear: false,
    };
    if (redraw || dirty !== hasConfigurationDraft()) render();
  };

  const handlers = {
    'reception-pair-select': (_d: DOMStringMap, event: Event, element: HTMLElement) => {
      if (event.type !== 'change' || !state.authorityCurrent || state.saving || hasConfigurationDraft()) return;
      const value = (element as HTMLSelectElement).value;
      if (typeof value !== 'string') return;
      state = {
        ...state,
        selectedRecipeId: value,
        reviewOpen: false,
        standingClosure: false,
        error: null,
        notice: null,
        confirmingClear: false,
      };
      // Removing the old review above the picker can move the focused
      // control offscreen on phones.
      render('reception-pair-select');
    },
    'reception-pair-bind': () => void bindSelected(),
    'reception-pair-review': () => {
      if (state.permission?.status !== 'needs_consent' || hasConfigurationDraft() || state.selectedRecipeId !== state.pair?.binding?.recipe_id
        || state.saving || !state.authorityCurrent) return;
      state = { ...state, reviewOpen: true, standingClosure: false, error: null, notice: null };
      render('review-heading');
    },
    'reception-pair-config-open': () => {
      if (state.saving || !state.authorityCurrent || state.pair?.status !== 'ready'
        || state.pair.pair_subject !== 'form' || state.pair.claim_configuration_authoring.status !== 'editable') return;
      state = { ...state, paymentOpen: true, reviewOpen: false, standingClosure: false, notice: null };
      render('reception-pair-config-connection');
    },
    'reception-pair-config-discard': () => {
      if (state.saving || !state.authorityCurrent) return;
      const saved = savedSettings();
      state = {
        ...state, paymentOpen: false, paymentIssue: null, configurationDraft: saved, draftBase: saved,
        draftOwner: state.pair?.binding?.recipe_id ?? null, error: null,
      };
      render('reception-pair-config-open');
    },
    'reception-pair-config-keep': () => {
      if (!draftConflict() || state.saving || !state.authorityCurrent || state.pair?.status !== 'ready'
        || state.pair.binding.recipe_id !== state.draftOwner || state.pair.pair_subject !== 'form'
        || state.pair.claim_configuration_authoring.status !== 'editable') return;
      const saved = savedSettings();
      const merged = { ...saved };
      for (const { key } of paymentFields) {
        if (state.configurationDraft[key] !== state.draftBase[key]) merged[key] = state.configurationDraft[key];
      }
      state = { ...state, draftBase: saved, configurationDraft: merged, paymentIssue: null };
      render('reception-pair-config-connection');
    },
    'reception-pair-config-connection': (_d: DOMStringMap, event: Event, element: HTMLElement) =>
      updateConfigurationDraft('stripeConnectionName', event, element),
    'reception-pair-config-success-url': (_d: DOMStringMap, event: Event, element: HTMLElement) =>
      updateConfigurationDraft('successUrl', event, element),
    'reception-pair-config-cancel-url': (_d: DOMStringMap, event: Event, element: HTMLElement) =>
      updateConfigurationDraft('cancelUrl', event, element),
    'reception-pair-config-expiry-seconds': (_d: DOMStringMap, event: Event, element: HTMLElement) =>
      updateConfigurationDraft('expirySeconds', event, element),
    'reception-pair-config-template-ref': (_d: DOMStringMap, event: Event, element: HTMLElement) =>
      updateConfigurationDraft('templateFileRef', event, element),
    'reception-pair-config-seller-offer-id': (
      _d: DOMStringMap,
      event: Event,
      element: HTMLElement,
    ) => updateConfigurationDraft('sellerOfferId', event, element),
    'reception-pair-config-save': () => void configureObserved(),
    'reception-pair-refresh': () => void load(),
    'reception-pair-clear-request': () => {
      if (
        !state.saving
        && !state.pairRefreshing
        && state.authorityCurrent
        && state.pair !== null
        && !hasConfigurationDraft()
        && state.pair.status !== 'unpaired'
      ) {
        state = { ...state, confirmingClear: true, reviewOpen: false, standingClosure: false, error: null, notice: null };
        render('reception-pair-clear-confirm');
      }
    },
    'reception-pair-clear-confirm': () => void clearObserved(),
    'reception-pair-clear-cancel': () => {
      state = { ...state, confirmingClear: false };
      render('reception-pair-clear-request');
    },
    // D-207 slice 1c — re-bind with consent. The server re-derives the closure from the
    // saved recipe; this flag only tells it the owner has SEEN the list.
    'reception-pair-consent-confirm': () => void bindSelected(true),
    'reception-pair-consent-standing': (_d: DOMStringMap, event: Event) => {
      if (!state.reviewOpen || state.saving || !state.authorityCurrent) return;
      const checked = (event.target as HTMLInputElement | null)?.checked === true;
      state = { ...state, standingClosure: checked };
      render();
    },
    'reception-pair-consent-cancel': () => {
      state = { ...state, reviewOpen: false, standingClosure: false, notice: null };
      render('reception-pair-review');
    },
  } satisfies Record<PairSectionAction, (
    dataset: DOMStringMap,
    event: Event,
    element: HTMLElement,
  ) => void>;

  const detachDispatcher = createActionDispatcher<PairSectionAction>({
    root: host,
    handlers,
    events: ['click', 'change', 'input'],
    shouldDispatch: (target, event) => {
      const action = target.dataset.action as PairSectionAction | undefined;
      if (action === undefined) return false;
      if (PAIR_SECTION_CHANGE_ACTIONS.has(action)) return event.type === 'change';
      if (PAIR_SECTION_CONFIG_INPUT_ACTIONS.has(action)) {
        return event.type === 'input' || event.type === 'change';
      }
      return event.type === 'click';
    },
  });
  const unsubscribe = opts.subscribe?.(
    'reception.endpoint_changed',
    (event): void => {
      if (event.endpoint_id !== endpointId) return;
      if (state.saving) {
        pendingPairRefresh = true;
        return;
      }
      void refreshPair();
    },
  ) ?? (() => {});

  render();
  void load();

  return {
    update: () => void load(),
    hasInFlightWork: () => state.saving,
    hasUnsavedChanges,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      loadToken += 1;
      pairRefreshToken += 1;
      unsubscribe();
      focusOwner?.dispose();
      detachDispatcher();
      host.innerHTML = '';
    },
  };
};
