/** D-196 + D-200 - core-owned Settings -> Seller consolidator.
 *
 *  Core owns this fixed menu/UI and its durable schema. Recipes compose against
 *  core Seller operations; installed pack identity is not an offer gate.
 */

import {
  LLM_GATEWAY_PAID_ACK_VERSION,
  isReceptionLinkButtonUrl,
  RECEPTION_LINK_BUTTON_URL_MAX,
  SELLER_CUSTOMER_CLOSE_REASONS,
  SELLER_OFFER_STATE_TRANSITIONS,
  SELLER_ORDER_BUCKETS,
  sellerOrderBucket,
  type SellerAcknowledgeLlmGatewayPaidRequest,
  type SellerAcknowledgeLlmGatewayPaidResponse,
  type SellerCustomerCloseReason,
  type SellerManualCustomerCloseRequest,
  type SellerManualCustomerCloseResponse,
  type SellerManualCustomerExtendRequest,
  type SellerManualCustomerExtendResponse,
  type SellerManualCustomerIssueRequest,
  type SellerManualCustomerIssueResponse,
  type SellerManualCustomerReissueTokenRequest,
  type SellerManualCustomerReissueTokenResponse,
  type SellerManualCustomerSwapTierRequest,
  type SellerManualCustomerSwapTierResponse,
  type SellerManualTierReapplyCustomer,
  type SellerManualTierReapplyRequest,
  type SellerManualTierReapplyResponse,
  type SellerReapplyWho,
  type SellerManualTierUpsertRequest,
  type SellerTierUsagePolicyRequest,
  type SellerTierUsagePolicyResponse,
  SELLER_USAGE_KINDS,
  resolveSellerCustomerUsagePolicy,
  setSellerUsageLimits,
  type SellerCustomerUsagePolicy,
  type SellerUsageKind,
  type SellerManualTierUpsertResponse,
  type SellerCreatePassTierRequest,
  type SellerCreatePassTierResponse,
  type SellerOfferStateTransitionRequest,
  type SellerOfferStateTransitionResponse,
  type SellerOfferCheckoutUrlUpdateRequest,
  type SellerOfferCheckoutUrlUpdateResponse,
  type SellerSettingsUpdateRequest,
  type SellerSettingsUpdateResponse,
  type SellerStripeSynchronizeRequest,
  type SellerStripeSynchronizeResponse,
  type SellerProviderTierSynchronizeRequest,
  type SellerProviderTierSynchronizeResponse,
  type SellerProviderSource,
  SELLER_DEFAULT_DOOR_ID,
  SELLER_PROVIDERS,
  sellerProviderFor,
  type SellerCustomer,
  type SellerOverview,
  type SellerOffer,
  type SellerOverviewReadinessItem,
  type SellerListOrdersRequest,
  type SellerListOrdersResponse,
  type SellerOrder,
  type SellerOrderBucket,
  type SellerTier,
} from '@recued/contracts';
import {
  REFERENCE_PROVENANCE_STYLES,
  createReferenceElement,
  formatClientDateTime,
} from '@recued/ui-shared';

import { createCustomerDelivery } from './seller-customer-delivery.js';
import { TierEditor, type TierDraft } from './seller-tier-editor.js';
import {
  sellerUsageRecords, usageBalance, usageCount, usageKindLabel, usageMeasurements, type UsageRecord,
} from './seller-usage.js';
import { SELLER_USAGE_STYLES } from './seller-usage-styles.js';
import { SELLER_TIER_STYLES } from './seller-tier-styles.js';
import { mountProviderImport, type ProviderDraft, type SellerProviderImportCaller } from './seller-provider-import.js';
import { SELLER_PROVIDER_IMPORT_STYLES } from './seller-provider-styles.js';
export type { SellerProviderImportCaller } from './seller-provider-import.js';
import { bindDefaultsEditor, type DefaultsDraft } from './seller-defaults-editor.js';
import { SELLER_DEFAULTS_STYLES } from './seller-defaults-styles.js';
import { OfferEditor, type OfferDraft } from './seller-offer-editor.js';
import { SELLER_OFFER_STYLES } from './seller-offer-styles.js';
import { SELLER_ORDER_STYLES } from './seller-order-styles.js';
import { SELLER_CUSTOMER_STYLES } from './seller-customer-styles.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { serializeShellRoute } from '../shell/route.js';
import {
  LIST_PREVIEW_STYLES,
  type ListPreviewFact,
  focusListTarget,
  mountListPreview,
  readListContinuity,
  readListScroll,
  restoreListScroll,
  updateListContinuity,
} from '../shell/list-preview-continuity.js';
import {
  SELLER_SETUP_SECTIONS,
  SELLER_SUBPAGES,
  isSellerCollectionSubpage,
  isSellerCreateSubpage,
  isSellerSubpage,
  sellerAddressSelection,
  sellerCreateAddress,
  sellerDetailAddress,
  sellerDirectoryAddress,
  sellerListAddress,
  sellerSetupAddress,
  type SellerAddress,
  type SellerCollectionSubpage,
  type SellerCreateSubpage,
  type SellerCreateVariant,
  type SellerSetupSection,
  type SellerSubpage,
  type SellerTierDetailTab,
} from './seller-navigation.js';

export {
  SELLER_SETUP_SECTIONS,
  SELLER_SUBPAGES,
  isSellerSubpage,
  sellerCreateAddress,
  sellerDetailAddress,
  sellerListAddress,
  sellerSetupAddress,
} from './seller-navigation.js';
export type {
  SellerCreateVariant,
  SellerSetupSection,
  SellerSubpage,
  SellerTierDetailTab,
} from './seller-navigation.js';

export type SellerOverviewCaller = () => Promise<SellerOverview>;
/** D-196 1d — the shared `execute` rpc caller, narrowed to what this page needs.
 *  Deliberately shaped as "run a recipe by id with config", NOT as a per-action
 *  seller method: the point is that a new owner action costs a recipe, not a new
 *  rpc on every UI. */
export type SellerRecipeRunCaller = (args: {
  recipe_id: string;
  config?: Record<string, unknown>;
}) => Promise<{
  success?: boolean;
  errors?: readonly unknown[];
  awaiting_approval?: boolean;
  awaiting_peer?: boolean;
}>;
export type SellerOfferStateTransitionCaller = (
  request: SellerOfferStateTransitionRequest,
) => Promise<SellerOfferStateTransitionResponse>;
export type SellerOfferCheckoutUrlCaller = (
  request: SellerOfferCheckoutUrlUpdateRequest,
) => Promise<SellerOfferCheckoutUrlUpdateResponse>;
export interface SellerMailInstanceOption {
  readonly slug: string;
  readonly send_capable: boolean;
  readonly account_email: string;
}
export type SellerMailListCaller = () => Promise<{
  readonly instances: ReadonlyArray<SellerMailInstanceOption>;
}>;
export type SellerSettingsUpdateCaller = (
  request: SellerSettingsUpdateRequest,
) => Promise<SellerSettingsUpdateResponse>;
export type SellerTierUsagePolicyCaller = (
  request: SellerTierUsagePolicyRequest,
) => Promise<SellerTierUsagePolicyResponse>;

export type SellerManualTierUpsertCaller = (
  request: SellerManualTierUpsertRequest,
) => Promise<SellerManualTierUpsertResponse>;
export type SellerCreatePassTierCaller = (
  request: SellerCreatePassTierRequest,
) => Promise<SellerCreatePassTierResponse>;
export type SellerManualCustomerIssueCaller = (
  request: SellerManualCustomerIssueRequest,
) => Promise<SellerManualCustomerIssueResponse>;
export type SellerManualCustomerExtendCaller = (
  request: SellerManualCustomerExtendRequest,
) => Promise<SellerManualCustomerExtendResponse>;
export type SellerManualCustomerSwapTierCaller = (
  request: SellerManualCustomerSwapTierRequest,
) => Promise<SellerManualCustomerSwapTierResponse>;
export type SellerManualCustomerCloseCaller = (
  request: SellerManualCustomerCloseRequest,
) => Promise<SellerManualCustomerCloseResponse>;
export type SellerManualCustomerReissueTokenCaller = (
  request: SellerManualCustomerReissueTokenRequest,
) => Promise<SellerManualCustomerReissueTokenResponse>;
/** D-309 — re-apply a manual package to its customers (see `server.seller.reapplyManualTier`). */
export type SellerManualTierReapplyCaller = (
  request: SellerManualTierReapplyRequest,
) => Promise<SellerManualTierReapplyResponse>;
export type SellerStripeSynchronizeCaller = (
  request: SellerStripeSynchronizeRequest,
) => Promise<SellerStripeSynchronizeResponse>;
/** D-196 consolidation — the ONE tier seed for every provider. */
export type SellerProviderTierSynchronizeCaller = (
  request: SellerProviderTierSynchronizeRequest,
) => Promise<SellerProviderTierSynchronizeResponse>;
export type SellerAcknowledgeLlmGatewayPaidCaller = (
  request: SellerAcknowledgeLlmGatewayPaidRequest,
) => Promise<SellerAcknowledgeLlmGatewayPaidResponse>;
export type SellerListOrdersCaller = (
  request: SellerListOrdersRequest,
) => Promise<SellerListOrdersResponse>;

export type SellerPagePhase = 'loading' | 'ready' | 'error';

const SELLER_SUBPAGE_META: Readonly<Record<
  SellerSubpage,
  { readonly label: string; readonly description: string }
>> = {
  overview: {
    label: 'Overview',
    description: 'A quick look at your offers, your customers, and how your shop is set up.',
  },
  offers: {
    label: 'Offers',
    description: 'Publish and manage the outcomes customers can buy.',
  },
  orders: {
    label: 'Orders',
    description: 'Follow each sale from payment to delivery, and sort out the ones that need you.',
  },
  tiers: {
    label: 'Tiers',
    description: 'Set up the packages people can buy, what each one allows, and the contract behind it.',
  },
  customers: {
    label: 'Customers',
    description: 'Give people access, and look after their contracts.',
  },
  usage: {
    label: 'Usage',
    description: 'Check customer activity, remaining allowances and reported tokens.',
  },
  setup: {
    label: 'Setup',
    description: 'Your normal settings, who takes the payments, and paid AI access. Each has its own page.',
  },
};

/** The three setup screens, each its own address (`#settings/seller/setup/<section>`). */
const SELLER_SETUP_SECTION_META: Readonly<Record<
  SellerSetupSection,
  { readonly label: string; readonly description: string }
>> = {
  defaults: {
    label: 'Defaults',
    description: 'Set the grace period and choose a mailbox for customer emails.',
  },
  providers: {
    label: 'Providers',
    description: 'Review packages from Stripe, Paddle or Lemon Squeezy before importing.',
  },
  gateway: {
    label: 'Paid AI access',
    description: 'The AI access customers can buy, and the one-off note they see when they pay.',
  },
};

/** The create screens (`#settings/seller/<collection>/new[/<variant>]`). */
const SELLER_CREATE_META: Readonly<Record<
  SellerCreateSubpage,
  Readonly<Record<string, { readonly label: string; readonly description: string }>>
>> = {
  tiers: {
    manual: {
      label: 'New package',
      description: 'Create a manual package from a contract template.',
    },
    pass: {
      label: 'New timed pass',
      description: 'Make a pass that runs out, with its own contract.',
    },
  },
  customers: {
    manual: {
      label: 'Give someone access',
      description: 'Put someone on a package you run yourself, and give them their one-off link.',
    },
  },
};

/** A tier record's screens beyond the record itself. */
const SELLER_TIER_TAB_META: Readonly<Record<
  SellerTierDetailTab,
  { readonly label: string; readonly description: string }
>> = {
  edit: {
    label: 'Edit',
    description: 'Change this package\'s name, contract, limits and status.',
  },
  // Not "Customers": the Seller sections above it have a "Customers" too, and the
  // two sat on screen together (2026-09-24). The address keeps `customers`.
  customers: {
    label: 'Re-apply',
    description: 'Re-apply this package to the people on it: its permissions, its length, or both.',
  },
};

const SELLER_DEFAULT_PAGE_SIZE = 25;
const SELLER_MAX_PAGE_SIZE = 100;

const positiveWholeNumber = (value: unknown, fallback: number): number => {
  const parsed = typeof value === 'number'
    ? value
    : typeof value === 'string' && value.trim().length > 0
      ? Number(value)
      : Number.NaN;
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
};

export interface SellerPageState {
  readonly phase: SellerPagePhase;
  /** `null` is the Seller feature directory (`#settings/seller`). */
  readonly subpage: SellerSubpage | null;
  readonly selectedItemId: string | null;
  readonly page: number;
  /** The deeper levels only an address names. */
  readonly tab: SellerTierDetailTab | null;
  readonly create: SellerCreateVariant | null;
  readonly setupSection: SellerSetupSection | null;
  readonly setupProvider: SellerProviderSource | null;
  readonly overview: SellerOverview | null;
  readonly error: string | null;
}

type SellerFormMessage = {
  readonly kind: 'success' | 'error';
  readonly text: string;
};

type SellerManualCustomerLifecycleResponse =
  | SellerManualCustomerExtendResponse
  | SellerManualCustomerSwapTierResponse
  | SellerManualCustomerCloseResponse
  | SellerManualCustomerReissueTokenResponse
  | SellerManualTierReapplyResponse;

export interface MountSellerPageOptions {
  host: HTMLElement;
  document?: Document;
  /** Shell-owned scrolling element used for collection return continuity. */
  scrollRoot?: HTMLElement;
  /** Navigate to a Seller address after preview. Production delegates this to
   *  the shell router; an embedded mount falls back to `location.hash`. */
  onNavigate?: (hash: string, mode: 'push' | 'replace') => void;
  /** Canonical parsed Seller address. Production passes this single typed
   * selection; the legacy initial* fields remain as narrow mount/test seams. */
  initialAddress?: SellerAddress;
  /** Initial `#settings/seller/<subpage>` selection. Unknown values fail safely
   * to the Seller directory so a stale bookmark never produces an empty view. */
  initialSubpage?: string | null;
  /** Collection item selected by
   * `#settings/seller/<subpage>/detail/<item-id>`. */
  initialItemId?: string | null;
  /** One-based list page selected by `#settings/seller/<subpage>/page/<n>`. */
  initialPage?: string | number | null;
  /** Test/layout seam. Production defaults to 25 rows per collection page. */
  pageSize?: number;
  runGetOverview: SellerOverviewCaller;
  /** D-200 Slice 6e — owner-only state controls. Narrowed hosts may omit this
   *  caller and keep outcome offers read-only. */
  runTransitionOfferState?: SellerOfferStateTransitionCaller;
  /** D-207 ruling (C) — owner-only checkout link: where an offer's buyers pay.
   *  Narrowed hosts may omit this caller and keep the link read-only. */
  runSetOfferCheckoutUrl?: SellerOfferCheckoutUrlCaller;
  /** D-196 §4.7 — live `collection.mail.list` source for the explicit
   *  send-capable sender chooser. Optional for older paired servers. */
  runListMailInstances?: SellerMailListCaller;
  runUpdateSellerSettings?: SellerSettingsUpdateCaller;
  runUpsertManualTier?: SellerManualTierUpsertCaller;
  /** D-250 § D — set usage limits on ANY tier. Optional so an older paired
   *  server simply renders the limits read-only instead of erroring. */
  runSetTierUsagePolicy?: SellerTierUsagePolicyCaller;
  runCreatePassTier?: SellerCreatePassTierCaller;
  runIssueManualCustomer?: SellerManualCustomerIssueCaller;
  runExtendManualCustomer?: SellerManualCustomerExtendCaller;
  runSwapManualCustomerTier?: SellerManualCustomerSwapTierCaller;
  runCloseManualCustomer?: SellerManualCustomerCloseCaller;
  runReissueManualCustomerToken?: SellerManualCustomerReissueTokenCaller;
  runReapplyManualTier?: SellerManualTierReapplyCaller;
  /** The shipped Stripe-only seed rpc — kept as the fallback the unified form
   *  uses against a paired server that predates `runSynchronizeProviderTiers`. */
  runSynchronizeStripeEntitlements?: SellerStripeSynchronizeCaller;
  /** D-196 consolidation — the ONE tier seed for every provider. */
  runSynchronizeProviderTiers?: SellerProviderTierSynchronizeCaller;
  runProviderImport?: SellerProviderImportCaller;
  /** D-196 §4.9 / I-7 — records the one-time paid-`llm_gateway` route-rights
   *  acknowledgment. When unwired (older paired servers / test hosts), the
   *  acknowledgment control is hidden and the read-only ack state still renders. */
  runAcknowledgeLlmGatewayPaid?: SellerAcknowledgeLlmGatewayPaidCaller;
  /** D-207 order-is-the-lifecycle — the owner Orders view read caller. When the
   *  caller is not wired (narrowed / test hosts), the Orders section is hidden
   *  entirely; a wired caller that fails at runtime shows an error in-section. */
  runListOrders?: SellerListOrdersCaller;
  /** D-196 1d — the GENERIC recipe runner (`execute` rpc), not a per-action
   *  seller rpc. An order advances through its own operations; this view only
   *  launches one, so recovering a stranded order needed no new backend surface.
   *  Omit it and the Close action simply does not render. */
  runRecipe?: SellerRecipeRunCaller;
}

export interface SellerPageMount {
  hasInFlightWork(): boolean;
  unsavedChangesPrompt(): string | null;
  getState(): SellerPageState;
  refresh(): Promise<void>;
  whenLoaded(): Promise<void>;
  dispose(): void;
}

export const SELLER_PAGE_ATTR = 'data-recued-seller-page';
export const SELLER_PAGE_STATE_ATTR = 'data-recued-seller-page-state';
export const SELLER_PAGE_SUBPAGE_ATTR = 'data-recued-seller-subpage';
export const SELLER_DIRECTORY_ATTR = 'data-recued-seller-directory';
export const SELLER_DIRECTORY_ROW_ATTR = 'data-recued-seller-directory-row';
export const SELLER_SUBPAGE_HEADER_ATTR = 'data-recued-seller-subpage-header';
export const SELLER_BACK_ATTR = 'data-recued-seller-back';
export const SELLER_BREADCRUMB_ATTR = 'data-recued-seller-breadcrumb';
export const SELLER_BREADCRUMB_LINK_ATTR = 'data-recued-seller-breadcrumb-link';
export const SELLER_SUBNAV_ATTR = 'data-recued-seller-subnav';
export const SELLER_SUBNAV_LINK_ATTR = 'data-recued-seller-subnav-link';
export const SELLER_LIST_TOOLBAR_ATTR = 'data-recued-seller-list-toolbar';
export const SELLER_CREATE_LINK_ATTR = 'data-recued-seller-create-link';
export const SELLER_CREATE_PAGE_ATTR = 'data-recued-seller-create-page';
export const SELLER_DETAIL_TABS_ATTR = 'data-recued-seller-detail-tabs';
export const SELLER_DETAIL_TAB_ATTR = 'data-recued-seller-detail-tab';
export const SELLER_SETUP_DIRECTORY_ATTR = 'data-recued-seller-setup-directory';
export const SELLER_SETUP_ROW_ATTR = 'data-recued-seller-setup-row';
export const SELLER_SETUP_SECTION_ATTR = 'data-recued-seller-setup-section';
export const SELLER_READINESS_SETUP_LINK_ATTR = 'data-recued-seller-readiness-setup-link';
export const SELLER_COLLECTION_LIST_ATTR = 'data-recued-seller-collection-list';
export const SELLER_COLLECTION_ITEM_LINK_ATTR =
  'data-recued-seller-collection-item-link';
export const SELLER_COLLECTION_DETAIL_ATTR =
  'data-recued-seller-collection-detail';
export const SELLER_PAGER_ATTR = 'data-recued-seller-pager';
export const SELLER_PAGE_STATUS_ATTR = 'data-recued-seller-page-status';
export const SELLER_PAGE_PREVIOUS_ATTR = 'data-recued-seller-page-previous';
export const SELLER_PAGE_NEXT_ATTR = 'data-recued-seller-page-next';
export const SELLER_REFRESH_ATTR = 'data-recued-seller-refresh';
export const SELLER_SUMMARY_ATTR = 'data-recued-seller-summary';
export const SELLER_SUMMARY_LINK_ATTR = 'data-recued-seller-summary-link';
export const SELLER_READINESS_ROW_ATTR = 'data-recued-seller-readiness-row';
export const SELLER_TIER_ROW_ATTR = 'data-recued-seller-tier-row';
export const SELLER_CUSTOMER_ROW_ATTR = 'data-recued-seller-customer-row';
export const SELLER_USAGE_ROW_ATTR = 'data-recued-seller-usage-row';
export const SELLER_OFFERS_ATTR = 'data-recued-seller-offers';
export const SELLER_OFFER_ROW_ATTR = 'data-recued-seller-offer-row';
export const SELLER_ORDERS_ATTR = 'data-recued-seller-orders';
export const SELLER_ORDERS_STATUS_ATTR = 'data-recued-seller-orders-status';
export const SELLER_ORDER_BUCKET_GROUP_ATTR = 'data-recued-seller-order-bucket';
export const SELLER_ORDER_ROW_ATTR = 'data-recued-seller-order-row';
export const SELLER_ORDER_CLOSE_ACTION_ATTR = 'data-recued-seller-order-close';
/** D-196 micro-call — the swap-re-stamps-customization warning. */
export const SELLER_SWAP_RESTAMP_HINT_ATTR = 'data-recued-seller-swap-restamp-hint';

/** D-196 1d — the recipe the Close action runs. Named here rather than typed at
 *  the call site so the id the UI invokes and the id shipped in
 *  `community/recipes/` are one string. */
export const SELLER_ORDER_CLOSE_RECIPE_ID = 'close-resolved-access-order';
export const SELLER_OFFER_DEFINITION_LINK_ATTR =
  'data-recued-seller-offer-definition-link';
export const SELLER_OFFER_FULFILLMENT_LINK_ATTR =
  'data-recued-seller-offer-fulfillment-link';
export const SELLER_OFFER_STATE_ACTION_ATTR =
  'data-recued-seller-offer-state-action';
export const SELLER_OFFER_STATE_STATUS_ATTR =
  'data-recued-seller-offer-state-status';
export const SELLER_OFFER_CHECKOUT_ATTR = 'data-recued-seller-offer-checkout';
export const SELLER_OFFER_CHECKOUT_INPUT_ATTR =
  'data-recued-seller-offer-checkout-input';
export const SELLER_OFFER_CHECKOUT_ACTION_ATTR =
  'data-recued-seller-offer-checkout-action';
export const SELLER_OFFER_CHECKOUT_STATUS_ATTR =
  'data-recued-seller-offer-checkout-status';
export const SELLER_ACCESS_OFFERS_ATTR = 'data-recued-seller-access-offers';
export const SELLER_CONTRACT_LINK_ATTR = 'data-recued-seller-contract-link';
export const SELLER_SETTINGS_ATTR = 'data-recued-seller-settings';
export const SELLER_SETTINGS_FORM_ATTR = 'data-recued-seller-settings-form';
export const SELLER_SETTINGS_FORM_FIELD_ATTR =
  'data-recued-seller-settings-form-field';
export const SELLER_SETTINGS_FORM_SUBMIT_ATTR =
  'data-recued-seller-settings-form-submit';
export const SELLER_SETTINGS_FORM_STATUS_ATTR =
  'data-recued-seller-settings-form-status';
export const SELLER_MAIL_CHOOSER_STATUS_ATTR =
  'data-recued-seller-mail-chooser-status';
export const SELLER_LLM_GATEWAY_ATTR = 'data-recued-seller-llm-gateway';
export const SELLER_LLM_GATEWAY_ACK_FORM_ATTR =
  'data-recued-seller-llm-gateway-ack-form';
export const SELLER_LLM_GATEWAY_ACK_SUBMIT_ATTR =
  'data-recued-seller-llm-gateway-ack-submit';
export const SELLER_LLM_GATEWAY_ACK_STATUS_ATTR =
  'data-recued-seller-llm-gateway-ack-status';
export const SELLER_ERROR_ATTR = 'data-recued-seller-error';
/** D-250 § D — the per-tier usage-limit form. Distinct from the manual-tier
 *  form because it reaches EVERY tier, including Stripe-minted ones that
 *  `upsertManualTier` refuses. */
export const SELLER_TIER_USAGE_FORM_ATTR = 'data-recued-seller-tier-usage-form';
export const SELLER_TIER_USAGE_FIELD_ATTR = 'data-recued-seller-tier-usage-field';
export const SELLER_TIER_USAGE_SUBMIT_ATTR = 'data-recued-seller-tier-usage-submit';
export const SELLER_TIER_USAGE_STATUS_ATTR = 'data-recued-seller-tier-usage-status';

export const SELLER_TIER_FORM_ATTR = 'data-recued-seller-tier-form';
export const SELLER_TIER_FORM_FIELD_ATTR = 'data-recued-seller-tier-form-field';
export const SELLER_TIER_FORM_SUBMIT_ATTR = 'data-recued-seller-tier-form-submit';
export const SELLER_TIER_FORM_STATUS_ATTR = 'data-recued-seller-tier-form-status';
export const SELLER_PASS_TIER_FORM_ATTR = 'data-recued-seller-pass-tier-form';
export const SELLER_PASS_TIER_FORM_FIELD_ATTR =
  'data-recued-seller-pass-tier-form-field';
export const SELLER_PASS_TIER_FORM_SUBMIT_ATTR =
  'data-recued-seller-pass-tier-form-submit';
export const SELLER_PASS_TIER_FORM_STATUS_ATTR =
  'data-recued-seller-pass-tier-form-status';
export const SELLER_CUSTOMER_FORM_ATTR = 'data-recued-seller-customer-form';
export const SELLER_CUSTOMER_FORM_FIELD_ATTR = 'data-recued-seller-customer-form-field';
export const SELLER_CUSTOMER_FORM_SUBMIT_ATTR = 'data-recued-seller-customer-form-submit';
export const SELLER_CUSTOMER_FORM_STATUS_ATTR = 'data-recued-seller-customer-form-status';
export const SELLER_CUSTOMER_LIFECYCLE_FORM_ATTR =
  'data-recued-seller-customer-lifecycle-form';
export const SELLER_CUSTOMER_LIFECYCLE_FIELD_ATTR =
  'data-recued-seller-customer-lifecycle-field';
export const SELLER_CUSTOMER_LIFECYCLE_SUBMIT_ATTR =
  'data-recued-seller-customer-lifecycle-submit';
export const SELLER_CUSTOMER_LIFECYCLE_STATUS_ATTR =
  'data-recued-seller-customer-lifecycle-status';
export const SELLER_MESSAGE_MODAL_ATTR = 'data-recued-seller-message-modal';
export const SELLER_MESSAGE_MODAL_CONFIRM_ATTR =
  'data-recued-seller-message-modal-confirm';
export const SELLER_MESSAGE_MODAL_CANCEL_ATTR =
  'data-recued-seller-message-modal-cancel';
export const SELLER_TIER_REAPPLY_FORM_ATTR = 'data-recued-seller-tier-reapply-form';
export const SELLER_TIER_REAPPLY_FIELD_ATTR = 'data-recued-seller-tier-reapply-field';
export const SELLER_TIER_REAPPLY_PREVIEW_ATTR = 'data-recued-seller-tier-reapply-preview';
export const SELLER_TIER_REAPPLY_SUBMIT_ATTR = 'data-recued-seller-tier-reapply-submit';
export const SELLER_TIER_REAPPLY_STATUS_ATTR = 'data-recued-seller-tier-reapply-status';
/** On each preview row; the value is the customer id. */
export const SELLER_TIER_REAPPLY_ROW_ATTR = 'data-recued-seller-tier-reapply-row';
/** On each "pick" box when re-applying to the ones picked; the value is the customer id. */
export const SELLER_TIER_REAPPLY_PICK_ATTR = 'data-recued-seller-tier-reapply-pick';
/** The one-customer re-apply's preview line. */
export const SELLER_CUSTOMER_REAPPLY_PREVIEW_ATTR = 'data-recued-seller-customer-reapply-preview';
export {
  SELLER_PROVIDER_TIER_SYNC_FORM_ATTR,
  SELLER_PROVIDER_TIER_SYNC_FIELD_ATTR,
  SELLER_PROVIDER_TIER_SYNC_SUBMIT_ATTR,
  SELLER_PROVIDER_TIER_SYNC_STATUS_ATTR,
} from './seller-provider-import.js';

const clearChildren = (el: HTMLElement): void => {
  while (el.firstChild) el.removeChild(el.firstChild);
};

const append = <K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  parent: HTMLElement,
  tag: K,
  className?: string,
): HTMLElementTagNameMap[K] => {
  const child = doc.createElement(tag);
  if (className !== undefined) child.className = className;
  parent.appendChild(child);
  return child;
};

const appendText = (
  doc: Document,
  parent: HTMLElement,
  tag: keyof HTMLElementTagNameMap,
  text: string,
  className?: string,
): HTMLElement => {
  const el = doc.createElement(tag);
  if (className !== undefined) el.className = className;
  el.textContent = text;
  parent.appendChild(el);
  return el;
};

const appendButton = (
  doc: Document,
  parent: HTMLElement,
  label: string,
  onClick: () => void,
  attrs: ReadonlyArray<readonly [string, string]> = [],
): HTMLButtonElement => {
  const btn = doc.createElement('button');
  btn.type = 'button';
  btn.textContent = label;
  for (const [key, value] of attrs) btn.setAttribute(key, value);
  btn.addEventListener('click', () => onClick());
  parent.appendChild(btn);
  return btn;
};

const withAccessibleName = <T extends HTMLElement>(
  element: T,
  name: string,
): T => {
  element.setAttribute('aria-label', name);
  return element;
};

const formatTimestamp = (value: number | null): string =>
  typeof value === 'number' && Number.isFinite(value)
    ? formatClientDateTime(value, { invalidText: 'Not set' })
    : 'Not set';

const formatOptional = (value: string | null): string =>
  typeof value === 'string' && value.length > 0 ? value : 'Not set';

const formatBool = (value: boolean): string => (value ? 'On' : 'Off');

const formatDuration = (seconds: number | null): string => {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return 'Open';
  if (seconds === 0) return '0 seconds';
  const day = 24 * 60 * 60;
  const hour = 60 * 60;
  if (seconds % day === 0) return `${seconds / day}d`;
  if (seconds % hour === 0) return `${seconds / hour}h`;
  return `${seconds}s`;
};

/** Minor units -> a localized currency string. Shared by the offer price and the
 *  order amount so the locale + fraction-digit handling lives in one place. */
const formatMinorCurrency = (amountMinor: number, currency: string): string => {
  try {
    const formatter = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
    });
    const fractionDigits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
    return formatter.format(amountMinor / (10 ** fractionDigits));
  } catch {
    return `${currency} ${amountMinor} in the smallest coins`;
  }
};

const titleCase = (value: string): string =>
  value
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');

/** D-250 § D — render a tier's usage policy as limits, naming the unlimited
 *  case out loud.
 *
 *  ⛔ `shortJson({})` RENDERED "None", AND THAT IS THE BUG THIS REPLACES. A
 *  Stripe-minted tier ships `usage_policy_json: {}`, an absent policy means
 *  UNLIMITED, and "None" reads far more naturally as "no access allowed" than
 *  as "no ceiling" — so the single riskiest state on the page was described by
 *  a word that suggests its opposite. */
const formatUsagePolicy = (usage_policy_json: SellerTier['usage_policy_json']): string =>
  SELLER_USAGE_KINDS.map(kind => {
    const result = resolveSellerCustomerUsagePolicy({ usage_policy_json }, kind);
    return `${usageKindLabel(kind)}: ${result.ok ? limitText(result.policy) : 'invalid policy'}`;
  }).join(' · ');

const shortJson = (value: unknown): string => {
  if (value === null || value === undefined) return 'Not set';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    const text = JSON.stringify(value);
    if (text === '{}' || text === '[]') return 'None';
    return text.length > 96 ? `${text.slice(0, 93)}...` : text;
  } catch {
    return 'Unrenderable';
  }
};

const readinessStateLabel = (
  state: SellerOverviewReadinessItem['state'],
): string => {
  switch (state) {
    case 'ready':
      return 'Ready';
    case 'needs_setup':
      return 'Needs setup';
    case 'not_wired':
      return 'Not set up';
  }
};

const appendKeyValue = (
  doc: Document,
  parent: HTMLElement,
  label: string,
  value: string,
): void => {
  const item = append(doc, parent, 'div', 'seller-kv-item');
  appendText(doc, item, 'dt', label);
  appendText(doc, item, 'dd', value);
};

const appendTableCell = (
  doc: Document,
  parent: HTMLElement,
  text: string,
): void => {
  const td = doc.createElement('td');
  td.textContent = text;
  parent.appendChild(td);
};

type SellerTableColumn<T> =
  | {
      readonly label: string;
      readonly value: (row: T) => string;
    }
  | {
      readonly label: string;
      readonly render: (row: T, td: HTMLElement) => void;
    };

const appendTable = <T>(
  doc: Document,
  parent: HTMLElement,
  opts: {
    className: string;
    empty: string;
    rows: readonly T[];
    columns: ReadonlyArray<SellerTableColumn<T>>;
    markRow?: (row: T, tr: HTMLElement) => void;
  },
): void => {
  if (opts.rows.length === 0) {
    appendText(doc, parent, 'p', opts.empty, 'seller-empty');
    return;
  }
  const wrap = append(doc, parent, 'div', 'seller-table-wrap');
  wrap.setAttribute('data-recued-scroll-rail', '');
  const table = append(doc, wrap, 'table', opts.className);
  const thead = doc.createElement('thead');
  const headRow = doc.createElement('tr');
  for (const column of opts.columns) {
    const th = doc.createElement('th');
    th.textContent = column.label;
    headRow.appendChild(th);
  }
  thead.appendChild(headRow);
  table.appendChild(thead);
  const tbody = doc.createElement('tbody');
  for (const row of opts.rows) {
    const tr = doc.createElement('tr');
    opts.markRow?.(row, tr);
    for (const column of opts.columns) {
      if ('render' in column) {
        const td = doc.createElement('td');
        column.render(row, td);
        tr.appendChild(td);
      } else {
        appendTableCell(doc, tr, column.value(row));
      }
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
};

const appendContractLink = (
  doc: Document,
  parent: HTMLElement,
  contractId: string,
): void => {
  const link = createReferenceElement(doc, {
    label: contractId,
    referenceId: contractId,
    href: serializeShellRoute('contracts', contractId),
    className: 'seller-contract-link',
    attributes: { [SELLER_CONTRACT_LINK_ATTR]: contractId },
  });
  parent.appendChild(link);
};

const appendContractId = (
  doc: Document,
  parent: HTMLElement,
  contractId: string,
): void => {
  const value = createReferenceElement(doc, {
    label: contractId,
    referenceId: contractId,
    className: 'seller-contract-id',
  });
  parent.appendChild(value);
};

/** `door_id` on the wire, "Category" to the owner (2026-09-03). It is the
 *  owner's namespace for tiers and their customers — nothing resolves it —
 *  so every form defaults it to {@link SELLER_DEFAULT_DOOR_ID} and keeps it
 *  behind Advanced; only a seller with two products whose tier keys clash
 *  ever changes it. */
const CATEGORY_LABEL = 'Category';
const CATEGORY_HELP = 'Keeps packages and their customers together. Leave this as it is unless you '
  + 'sell separate things whose names would clash. You cannot change it once '
  + 'a package exists.';

const appendFieldHelp = (doc: Document, wrap: HTMLElement, text: string): void => {
  const help = append(doc, wrap, 'span', 'seller-form-help');
  help.textContent = text;
};

const appendField = (
  doc: Document,
  parent: HTMLElement,
  label: string,
  field: keyof SellerManualTierUpsertRequest,
  opts: { type?: string; value?: string; help?: string } = {},
): HTMLInputElement => {
  const wrap = append(doc, parent, 'label', 'seller-form-field');
  appendText(doc, wrap, 'span', label);
  const input = doc.createElement('input');
  input.type = opts.type ?? 'text';
  input.value = opts.value ?? '';
  input.setAttribute(SELLER_TIER_FORM_FIELD_ATTR, String(field));
  wrap.appendChild(input);
  if (opts.help !== undefined) appendFieldHelp(doc, wrap, opts.help);
  return input;
};

const appendCheckboxField = (
  doc: Document,
  parent: HTMLElement,
  label: string,
  field: 'customer_status_enabled_default' | 'active',
  checked: boolean,
): HTMLInputElement => {
  const wrap = append(doc, parent, 'label', 'seller-form-check');
  const input = doc.createElement('input');
  input.type = 'checkbox';
  input.checked = checked;
  input.setAttribute(SELLER_TIER_FORM_FIELD_ATTR, field);
  wrap.appendChild(input);
  appendText(doc, wrap, 'span', label);
  return input;
};

const appendJsonField = (
  doc: Document,
  parent: HTMLElement,
  label: string,
  field: 'usage_policy_json',
): HTMLTextAreaElement => {
  const wrap = append(doc, parent, 'label', 'seller-form-field seller-form-field-wide');
  appendText(doc, wrap, 'span', label);
  const textarea = doc.createElement('textarea');
  textarea.value = '{}';
  textarea.rows = 4;
  textarea.setAttribute(SELLER_TIER_FORM_FIELD_ATTR, field);
  wrap.appendChild(textarea);
  return textarea;
};

const appendSettingsMailChooser = (
  doc: Document,
  parent: HTMLElement,
  current: string | null,
  instances: readonly SellerMailInstanceOption[] | null,
  state: {
    readonly callerAvailable: boolean;
    readonly loading: boolean;
    readonly error: string | null;
  },
): HTMLSelectElement => {
  const wrap = append(doc, parent, 'label', 'seller-form-field');
  appendText(doc, wrap, 'span', 'Sender for customer emails');
  const select = doc.createElement('select');
  select.setAttribute(SELLER_SETTINGS_FORM_FIELD_ATTR, 'sender_mail_instance_id');
  select.setAttribute('aria-label', 'Sender for customer emails');
  select.setAttribute('aria-describedby', 'seller-sender-guidance');

  const none = doc.createElement('option');
  none.value = '';
  none.textContent = 'No sender';
  select.appendChild(none);

  for (const instance of instances ?? []) {
    const option = doc.createElement('option');
    option.value = instance.slug;
    option.textContent = instance.account_email.length > 0
      ? `${instance.account_email} (${instance.slug})`
      : instance.slug;
    select.appendChild(option);
  }

  const currentSlug = current?.trim() ?? '';
  const currentAvailable =
    currentSlug.length === 0
    || instances?.some((instance) => instance.slug === currentSlug) === true;
  if (currentSlug.length > 0 && !currentAvailable) {
    const stale = doc.createElement('option');
    stale.value = currentSlug;
    stale.textContent = instances === null
      ? `${currentSlug} (not verified)`
      : `${currentSlug} (unavailable)`;
    // A successfully loaded list is authoritative for chooser membership. Keep
    // the persisted value visible but make it impossible to re-select.
    stale.disabled = instances !== null;
    select.appendChild(stale);
  }
  select.value = currentSlug;
  wrap.appendChild(select);

  const guidance = append(doc, wrap, 'span', 'seller-form-help');
  guidance.setAttribute(SELLER_MAIL_CHOOSER_STATUS_ATTR, '');
  guidance.id = 'seller-sender-guidance';
  if (!state.callerAvailable) {
    guidance.textContent =
      'This server cannot list your mailboxes. Keep the one you saved, or choose No sender.';
  } else if (state.loading && instances === null) {
    guidance.textContent = 'Loading the mailboxes that can send.';
  } else if (state.error !== null && instances === null) {
    guidance.textContent =
      'Recued could not load your mailboxes, so it cannot check the one you saved.';
  } else if (state.error !== null) {
    guidance.textContent =
      'Recued could not load your mailboxes. These are the ones it knew about last.';
  } else if (instances !== null && !currentAvailable) {
    guidance.textContent =
      'The saved mailbox is unavailable. Choose another sender or No sender.';
  } else if (instances !== null && instances.length === 0) {
    guidance.textContent =
      'You have no mailbox that can send. Set one up under Mail, or choose No sender.';
  } else {
    guidance.textContent = currentSlug
      ? 'Only mailboxes that can send are shown.'
      : 'Choose a sender to email customer access links.';
  }
  return select;
};

const normalizeSellerMailInstances = (
  instances: ReadonlyArray<SellerMailInstanceOption>,
): readonly SellerMailInstanceOption[] => {
  const bySlug = new Map<string, SellerMailInstanceOption>();
  for (const instance of instances) {
    const slug = instance.slug.trim();
    if (!instance.send_capable || slug.length === 0) continue;
    bySlug.set(slug, {
      slug,
      send_capable: true,
      account_email: instance.account_email.trim(),
    });
  }
  return [...bySlug.values()].sort((a, b) => a.slug.localeCompare(b.slug));
};

const appendSettingsJsonField = (
  doc: Document,
  parent: HTMLElement,
  label: string,
  field: 'status_policy_json' | 'email_policy_json',
  value: Readonly<Record<string, unknown>>,
): HTMLTextAreaElement => {
  const wrap = append(doc, parent, 'label', 'seller-form-field seller-form-field-wide');
  appendText(doc, wrap, 'span', label);
  const textarea = doc.createElement('textarea');
  textarea.value = JSON.stringify(value, null, 2);
  textarea.rows = 4;
  textarea.setAttribute(SELLER_SETTINGS_FORM_FIELD_ATTR, field);
  wrap.appendChild(textarea);
  return textarea;
};

const appendCustomerField = (
  doc: Document,
  parent: HTMLElement,
  label: string,
  field: keyof SellerManualCustomerIssueRequest,
  opts: { type?: string; value?: string; help?: string } = {},
): HTMLInputElement => {
  const wrap = append(doc, parent, 'label', 'seller-form-field');
  appendText(doc, wrap, 'span', label);
  const input = doc.createElement('input');
  input.type = opts.type ?? 'text';
  input.value = opts.value ?? '';
  input.setAttribute(SELLER_CUSTOMER_FORM_FIELD_ATTR, String(field));
  wrap.appendChild(input);
  if (opts.help !== undefined) appendFieldHelp(doc, wrap, opts.help);
  return input;
};

const appendCustomerCheckboxField = (
  doc: Document,
  parent: HTMLElement,
  label: string,
  field: 'send_claim_email',
  checked: boolean,
): HTMLInputElement => {
  const wrap = append(doc, parent, 'label', 'seller-form-check');
  const input = doc.createElement('input');
  input.type = 'checkbox';
  input.checked = checked;
  input.setAttribute(SELLER_CUSTOMER_FORM_FIELD_ATTR, field);
  wrap.appendChild(input);
  appendText(doc, wrap, 'span', label);
  return input;
};

const appendLifecycleField = (
  doc: Document,
  parent: HTMLElement,
  label: string,
  field: string,
  opts: { type?: string; value?: string } = {},
): HTMLInputElement => {
  const wrap = append(doc, parent, 'label', 'seller-form-field');
  appendText(doc, wrap, 'span', label);
  const input = doc.createElement('input');
  input.type = opts.type ?? 'text';
  input.value = opts.value ?? '';
  input.setAttribute(SELLER_CUSTOMER_LIFECYCLE_FIELD_ATTR, field);
  wrap.appendChild(input);
  return input;
};

const appendOption = (
  doc: Document,
  parent: HTMLSelectElement,
  value: string,
  label: string,
): void => {
  const option = doc.createElement('option');
  option.value = value;
  option.textContent = label;
  parent.appendChild(option);
};

const appendLifecycleSelect = (
  doc: Document,
  parent: HTMLElement,
  label: string,
  field: string,
  options: ReadonlyArray<readonly [string, string]>,
): HTMLSelectElement => {
  const wrap = append(doc, parent, 'label', 'seller-form-field');
  appendText(doc, wrap, 'span', label);
  const select = doc.createElement('select');
  select.setAttribute(SELLER_CUSTOMER_LIFECYCLE_FIELD_ATTR, field);
  for (const [value, optionLabel] of options) {
    appendOption(doc, select, value, optionLabel);
  }
  select.value = options[0]?.[0] ?? '';
  wrap.appendChild(select);
  return select;
};

const requiredFieldValue = (
  input: HTMLInputElement | HTMLSelectElement,
  label: string,
): string => {
  const value = input.value.trim();
  if (value.length === 0) throw new Error(`${label} is required.`);
  return value;
};

const parseUsagePolicy = (textarea: HTMLTextAreaElement): Readonly<Record<string, unknown>> => {
  const raw = textarea.value.trim();
  if (raw.length === 0) return {};
  const parsed = JSON.parse(raw) as unknown;
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('The usage rules have to be a JSON object.');
  }
  return parsed as Record<string, unknown>;
};

const optionalInputValue = (
  input: HTMLInputElement | HTMLSelectElement,
): string | undefined => {
  const value = input.value.trim();
  return value.length === 0 ? undefined : value;
};

const parseOptionalWholeNumber = (
  input: HTMLInputElement,
  label: string,
): number | undefined => {
  const raw = input.value.trim();
  if (raw.length === 0) return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${label} has to be a whole number, 0 or more.`);
  }
  return value;
};

const parseCustomerIds = (
  textarea: HTMLTextAreaElement,
): readonly string[] => {
  const values = textarea.value
    .split(/[\n,]/u)
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
  if (values.length === 0) {
    throw new Error('You need to give at least one customer id.');
  }
  if (new Set(values).size !== values.length) {
    throw new Error('Each customer id can only appear once.');
  }
  return values;
};

const renderSummary = (
  doc: Document,
  parent: HTMLElement,
  overview: SellerOverview,
): void => {
  const section = append(doc, parent, 'section', 'seller-section');
  section.setAttribute(SELLER_SUMMARY_ATTR, '');
  appendText(doc, section, 'h4', 'How your shop is doing');
  const grid = append(doc, section, 'dl', 'seller-stat-grid');
  const stats: ReadonlyArray<readonly [string, string, SellerSubpage]> = [
    ['Things you sell', `${overview.offers?.length ?? 0}`, 'offers'],
    ['Tiers', `${overview.counts.tiers}`, 'tiers'],
    ['Packages in use', `${overview.counts.active_tiers}`, 'tiers'],
    ['Customers', `${overview.counts.customers}`, 'customers'],
    ['Active', `${overview.counts.active_customers}`, 'customers'],
    ['Grace', `${overview.counts.grace_customers}`, 'customers'],
    ['Closed', `${overview.counts.closed_customers}`, 'customers'],
  ] as const;
  for (const [label, value, destination] of stats) {
    const item = append(doc, grid, 'div', 'seller-stat');
    appendText(doc, item, 'dt', label);
    const dd = append(doc, item, 'dd');
    const link = doc.createElement('a');
    const href = sellerListAddress(destination).hash;
    link.href = href;
    link.setAttribute('href', href);
    link.setAttribute(SELLER_SUMMARY_LINK_ATTR, destination);
    link.setAttribute('aria-label', `${label}: ${value}`);
    link.textContent = value;
    dd.appendChild(link);
  }
};

// ── Orders (D-207 order-is-the-lifecycle) ──────────────────────────────────
// The owner's durable window into fulfilment. Grouped by lifecycle bucket via
// the SHARED `sellerOrderBucket` — the view never re-derives the phase→bucket
// table. `SELLER_ORDER_BUCKET_LABEL` is keyed on `SellerOrderBucket`, so a new
// bucket in contracts forces both a label here AND a place in the display order.
const SELLER_ORDER_BUCKET_LABEL: Record<SellerOrderBucket, string> = {
  active: 'Active',
  needs_owner: 'Needs you',
  timed_out: 'Timed out',
  closed: 'Closed',
};

// Display priority: what demands the owner's attention first. Derived from
// `SELLER_ORDER_BUCKETS` — priority buckets lead, then any remaining bucket — so
// a bucket added to contracts still renders instead of silently vanishing from
// the grouped view.
const SELLER_ORDER_BUCKET_PRIORITY: readonly SellerOrderBucket[] = [
  'needs_owner',
  'active',
  'timed_out',
  'closed',
];
const SELLER_ORDER_BUCKET_DISPLAY_ORDER: readonly SellerOrderBucket[] = [
  ...SELLER_ORDER_BUCKET_PRIORITY,
  ...SELLER_ORDER_BUCKETS.filter(
    (bucket) => !SELLER_ORDER_BUCKET_PRIORITY.includes(bucket),
  ),
];

const formatOrderAmount = (
  amountMinor: number | null,
  currency: string | null,
): string =>
  amountMinor === null || currency === null
    ? 'Not priced'
    : formatMinorCurrency(amountMinor, currency);

const formatOrderArtifact = (hash: string | null): string =>
  hash === null || hash.length === 0 ? 'None' : `Pinned · ${hash.slice(0, 10)}…`;

const formatOrderCustomer = (customerId: string | null): string =>
  !customerId ? 'None' : customerId.length > 16 ? `${customerId.slice(0, 14)}…` : customerId;

// Keep the query out of summaries. The record and preview show the full saved link.
const formatCheckoutLinkCell = (url: string): string => {
  let shown = url;
  try {
    const parsed = new URL(url);
    shown = parsed.host + (parsed.pathname === '/' ? '' : parsed.pathname);
  } catch {
    // A stored link that does not parse shows as stored, cut like any other.
  }
  return shown.length > 44 ? `${shown.slice(0, 43)}…` : shown;
};

const formatOrderOrigin = (order: SellerOrder): string => {
  const ref = order.origin_ref.length > 24
    ? `${order.origin_ref.slice(0, 24)}…`
    : order.origin_ref;
  return `${titleCase(order.origin_kind)} · ${ref}`;
};

/** D-196 1d — is this the stranded shape the Close action recovers? Mirrors the
 *  recipe's own fences (`needs_owner` + a linked customer) so the row never
 *  offers an action that is certain to be refused.
 *
 *  ⚠ This is CONVENIENCE, not enforcement. The real fences live in
 *  `close-resolved-access-order` and run whatever the UI shows — an order with no
 *  linked customer is refused there because the access never issued, and that
 *  refusal is what protects the record, not this predicate. */
const isCloseableStrandedOrder = (order: SellerOrder): boolean =>
  order.phase === 'needs_owner'
  && order.customer_id !== null
  && order.customer_id.length > 0;

const orderOffer = (order: SellerOrder, overview: SellerOverview): string =>
  overview.offers?.find(offer => offer.offer_id === order.offer_id)?.display_name || order.offer_id;

const orderCustomer = (order: SellerOrder, overview: SellerOverview): SellerCustomer | undefined =>
  order.customer_id ? overview.customers.find(c => c.customer_id === order.customer_id) : undefined;

const orderCustomerLabel = (order: SellerOrder, customer?: SellerCustomer): string =>
  customer?.email || customer?.source_customer_id || formatOrderCustomer(order.customer_id);

// The pass recipe records this marker BEFORE sending. A missing confirmation
// cannot tell us whether the email arrived.
const orderStatus = (order: SellerOrder): string => {
  if (order.phase === 'needs_owner' && order.error_code === 'claim_mail_undelivered') {
    return 'Delivery unconfirmed';
  }
  switch (order.phase) {
    case 'pricing': return 'Quote requested';
    case 'needs_owner': return 'Needs review';
    case 'ambiguous': return 'Outcome uncertain';
    case 'awaiting_payment': return 'Awaiting payment';
    case 'fulfilling': return 'In progress';
    case 'expired': return 'Checkout expired';
    default: return titleCase(order.phase);
  }
};

const orderGuidance = (order: SellerOrder): string | null => {
  if (order.phase === 'needs_owner' && order.error_code === 'claim_mail_undelivered') {
    return 'Check sent mail and confirm the customer has access before closing this order. '
      + 'To send a new link, open the customer and choose Message customer.';
  }
  switch (order.phase) {
    case 'pricing': return 'Review the request before quoting a price.';
    case 'needs_owner': return order.customer_id
      ? 'Confirm the customer has access before closing this order.'
      : 'Review the order details. No customer is linked to this order.';
    case 'failed': return 'Check the error and the last completed step before trying again.';
    case 'ambiguous': return 'Check what was delivered before trying again.';
    default: return null;
  }
};

const orderReference = (order: SellerOrder): string =>
  order.order_handle.length > 16 ? `…${order.order_handle.slice(-8)}` : order.order_handle;

const renderOrderList = (
  doc: Document,
  section: HTMLElement,
  overview: SellerOverview,
  orders: readonly SellerOrder[],
  page: number,
  truncated: boolean,
): void => {
  if (!orders.length) {
    appendText(doc, section, 'p', page === 1 ? 'No orders yet.' : 'No orders on this page.', 'seller-empty');
    return;
  }
  const grouped = new Map<SellerOrderBucket, SellerOrder[]>();
  for (const bucket of SELLER_ORDER_BUCKETS) grouped.set(bucket, []);
  for (const order of orders) grouped.get(sellerOrderBucket(order.phase))!.push(order);

  const strip = append(doc, section, 'div', 'order-counts');
  appendText(doc, strip, 'span', 'On this page', 'order-meta');
  const counts = append(doc, strip, 'dl');
  for (const bucket of SELLER_ORDER_BUCKET_DISPLAY_ORDER) {
    const item = append(doc, counts, 'div');
    item.setAttribute('data-bucket', bucket);
    appendText(doc, item, 'dt', SELLER_ORDER_BUCKET_LABEL[bucket]);
    appendText(doc, item, 'dd', String(grouped.get(bucket)!.length));
  }
  if (truncated) appendText(doc, strip, 'span', 'More orders on the next page.', 'order-meta');

  for (const bucket of SELLER_ORDER_BUCKET_DISPLAY_ORDER) {
    const rows = grouped.get(bucket)!;
    if (!rows.length) continue;
    const group = append(doc, section, 'section', 'order-group');
    group.setAttribute(SELLER_ORDER_BUCKET_GROUP_ATTR, bucket);
    appendText(doc, group, 'h3', SELLER_ORDER_BUCKET_LABEL[bucket]);
    const list = append(doc, group, 'ul');
    for (const order of rows) {
      const row = append(doc, list, 'li');
      row.setAttribute(SELLER_ORDER_ROW_ATTR, order.order_key);
      const offer = orderOffer(order, overview);
      const customer = orderCustomer(order, overview);
      const buyer = order.customer_id ? orderCustomerLabel(order, customer) : formatOrderOrigin(order);
      const amount = formatOrderAmount(order.amount_minor, order.currency);
      const status = orderStatus(order);
      const link = append(doc, row, 'a', 'order-link');
      link.setAttribute('href', sellerDetailAddress('orders', order.order_key).hash);
      link.setAttribute(SELLER_COLLECTION_ITEM_LINK_ATTR, order.order_key);
      link.setAttribute('aria-label', `Preview order ${offer} for ${buyer}, ${amount}, ${status}, ${orderReference(order)}. Press Enter to open.`);
      appendText(doc, link, 'strong', offer, 'order-offer');
      appendText(doc, link, 'span', amount, 'order-amount');
      const identity = appendText(doc, link, 'span', buyer, 'order-buyer');
      identity.setAttribute('title', order.customer_id || order.origin_ref);
      appendText(doc, link, 'span', status, 'order-status');
      const meta = append(doc, link, 'span', 'order-meta');
      const ref = appendText(doc, meta, 'span', orderReference(order));
      ref.setAttribute('title', order.order_handle);
      const origin = appendText(doc, meta, 'span', [
        order.provider ? titleCase(order.provider) : null,
        order.artifact_hash ? 'Pinned artifact' : null,
        formatTimestamp(order.updated_at),
      ].filter(Boolean).join(' · '));
      origin.setAttribute('title', order.origin_ref);
    }
  }
};

type OrderCloseState =
  | 'pending' | 'approval' | 'waiting' | 'accepted' | 'refused'
  | 'uncertain' | 'checked' | 'complete' | 'missing';
interface OrderClose {
  readonly handle: string;
  readonly customerId: string | null;
  state: OrderCloseState;
}

const renderOrderDetail = (
  doc: Document,
  section: HTMLElement,
  overview: SellerOverview,
  order: SellerOrder,
  onClose: (() => void) | null,
  showGuidance: boolean,
): void => {
  const customer = orderCustomer(order, overview);
  const buyer = orderCustomerLabel(order, customer);
  const identity = customer?.email || order.customer_id || '';
  const record = append(doc, section, 'article', 'order-record');
  record.setAttribute(SELLER_ORDER_ROW_ATTR, order.order_key);
  const heading = append(doc, record, 'div', 'order-line');
  appendText(doc, heading, 'h3', orderStatus(order), 'order-status');
  appendText(doc, heading, 'strong', formatOrderAmount(order.amount_minor, order.currency), 'order-amount');
  appendText(doc, record, 'p', [
    order.provider ? titleCase(order.provider) : null,
    order.paid_at !== null ? `Paid ${formatTimestamp(order.paid_at)}` : null,
    order.phase === 'awaiting_payment' && order.expires_at !== null
      ? `Expires ${formatTimestamp(order.expires_at)}` : null,
  ].filter(Boolean).join(' · '), 'order-meta');
  if (order.customer_id) {
    const person = append(doc, record, 'div', 'order-person');
    const name = append(doc, person, 'div');
    appendText(doc, name, 'span', 'Customer', 'order-meta');
    appendText(doc, name, 'strong', customer ? buyer : order.customer_id);
    if (customer) {
      const link = append(doc, person, 'a');
      link.setAttribute('href', sellerDetailAddress('customers', customer.customer_id).hash);
      link.textContent = 'View customer';
      link.setAttribute('aria-label', `View customer ${identity}`);
    } else {
      appendText(doc, person, 'span', 'Customer record unavailable', 'order-meta');
    }
  }
  const next = orderGuidance(order);
  if (showGuidance && next) appendText(doc, record, 'p', next, 'order-advice');
  if (onClose) {
    const button = appendButton(doc, record, 'Close order…', () => {
      appendConfirmModal(doc, section, {
        title: 'Close this order?',
        body: `Mark ${orderOffer(order, overview)} (${orderReference(order)}) complete for ${identity}? `
          + 'You are confirming that the customer has access. Recued cannot check delivery for you. '
          + 'Closing this order sends no email.',
        confirmLabel: 'Confirm & close',
        returnFocus: button,
        onConfirm: onClose,
      });
    }, [[SELLER_ORDER_CLOSE_ACTION_ATTR, order.order_key]]);
  }
  appendText(doc, record, 'p', `${orderReference(order)} · Updated ${formatTimestamp(order.updated_at)}`, 'order-meta');
  const details = append(doc, section, 'details', 'order-references');
  appendText(doc, details, 'summary', 'Order details');
  const facts = append(doc, details, 'dl');
  const fact = (label: string, value: string | null): void => {
    if (!value) return;
    appendText(doc, facts, 'dt', label);
    appendText(doc, facts, 'dd', value);
  };
  fact('Order handle', order.order_handle);
  fact('Offer ID', order.offer_id);
  fact('Customer ID', order.customer_id);
  fact('Entitlement', order.entitlement_key);
  fact('Origin', `${titleCase(order.origin_kind)} · ${order.origin_ref}`);
  fact('Created', formatTimestamp(order.created_at));
  fact('Phase', order.phase);
  fact('Error code', order.error_code);
  fact('Pinned artifact', order.artifact_hash);
};

const formatSellerOfferPrice = (offer: SellerOffer): string =>
  offer.pricing_kind !== 'fixed'
    || offer.amount_minor === null
    || offer.currency === null
    ? 'Not specified'
    : formatMinorCurrency(offer.amount_minor, offer.currency);

const checkoutHint = (offer: SellerOffer): string => {
  if (offer.state === 'archived') return 'Archived permanently. Public forms cannot open new orders.';
  if (offer.state !== 'active') return offer.checkout_url
    ? 'Public forms cannot open new orders while this offer is inactive.'
    : 'Public forms need an active offer and a checkout link.';
  return offer.checkout_url ? 'Public forms use this link for new orders.' : 'Public forms need a checkout link.';
};

const renderOfferRecipes = (doc: Document, parent: HTMLElement, offer: SellerOffer): void => {
  const more = append(doc, parent, 'details', 'offer-recipes');
  appendText(doc, more, 'summary', 'Recipes');
  const panel = append(doc, more, 'div');
  appendText(doc, panel, 'p', 'Change the price and delivery in the Recipe behind this offer.');
  for (const [id, label, attr, missing] of [
    [offer.created_by_recipe_id, 'Open the Recipe that made it', SELLER_OFFER_DEFINITION_LINK_ATTR, 'No creation recipe recorded.'],
    [offer.fulfillment_recipe_id, 'Open the Recipe that delivers it', SELLER_OFFER_FULFILLMENT_LINK_ATTR, 'No delivery recipe linked.'],
  ] as const) {
    if (id === null) appendText(doc, panel, 'span', missing);
    else panel.appendChild(createReferenceElement(doc, {
      label, referenceId: id, href: serializeShellRoute('recipes', id), attributes: { [attr]: id },
    }));
  }
};

const renderOfferIdentity = (
  doc: Document, parent: HTMLElement, offer: SellerOffer, list: boolean,
): void => {
  const info = append(doc, parent, 'div', 'offer-identity');
  if (list) appendText(doc, info, 'strong', offer.display_name, 'offer-name');
  appendText(doc, info, 'strong', formatSellerOfferPrice(offer), 'offer-price');
  const state = appendText(doc, info, 'span', offer.state, 'offer-state');
  state.setAttribute('data-state', offer.state);
  if (offer.description) appendText(doc, info, 'span', offer.description, 'offer-description');
  appendText(doc, info, 'span', `Offer ID: ${offer.offer_id}`, 'offer-id');
};

const renderOfferDestination = (doc: Document, parent: HTMLElement, offer: SellerOffer): void => {
  const link = offer.checkout_url;
  const destination = appendText(doc, parent, 'span',
    link ? formatCheckoutLinkCell(link) : 'No checkout link', 'offer-destination');
  if (link) destination.setAttribute('title', link);
  else if (offer.state === 'active') destination.className += ' offer-warning';
};

const renderOfferList = (
  doc: Document, parent: HTMLElement, rows: readonly SellerOffer[], editable: boolean,
  remember: (itemId: string) => void,
): void => {
  const section = append(doc, parent, 'div', 'offer-rows');
  section.setAttribute(SELLER_OFFERS_ATTR, '');
  if (!rows.length) {
    appendText(doc, section, 'p', 'No one-off offers yet. Run the recipe Create an offer to make one.', 'seller-empty');
    return;
  }
  for (const offer of rows) {
    const row = append(doc, section, 'article', 'offer-row');
    row.setAttribute(SELLER_OFFER_ROW_ATTR, offer.offer_id);
    const href = sellerDetailAddress('offers', offer.offer_id).hash;
    const link = append(doc, row, 'a', 'offer-preview');
    link.setAttribute('href', href);
    link.setAttribute(SELLER_COLLECTION_ITEM_LINK_ATTR, offer.offer_id);
    link.setAttribute('aria-label', `Preview offer ${offer.offer_id} (${offer.display_name}); press Enter to open`);
    renderOfferIdentity(doc, link, offer, true);
    renderOfferDestination(doc, link, offer);
    const actions = append(doc, row, 'div', 'offer-row-links');
    renderOfferRecipes(doc, actions, offer);
    const label = editable && !offer.checkout_url && offer.state !== 'archived' ? 'Add link' : 'Open offer';
    const open = append(doc, actions, 'a', 'offer-open');
    open.setAttribute('href', href);
    open.textContent = label;
    open.setAttribute('aria-label', `${label} for ${offer.display_name}, ${formatSellerOfferPrice(offer)}, ${offer.offer_id}`);
    open.addEventListener('click', () => remember(offer.offer_id));
  }
};

const offerStatus = (
  doc: Document, parent: HTMLElement, attr: string, message: SellerFormMessage | null,
): HTMLElement => {
  const status = append(doc, parent, 'p', 'offer-status');
  status.setAttribute(attr, '');
  status.tabIndex = -1;
  status.setAttribute('aria-live', 'polite');
  if (message) {
    status.textContent = message.text;
    status.setAttribute('data-kind', message.kind);
  }
  return status;
};

const offerSummary = (offer: SellerOffer): string =>
  `${offer.display_name} (${offer.offer_id}) · ${formatSellerOfferPrice(offer)}`;

const renderOfferState = (
  doc: Document, parent: HTMLElement, offer: SellerOffer, editor: OfferEditor,
  run: SellerOfferStateTransitionCaller, message: SellerFormMessage | null,
): HTMLElement => {
  const section = append(doc, parent, 'section', 'offer-lifecycle');
  const status = offerStatus(doc, section, SELLER_OFFER_STATE_STATUS_ATTR, message);
  if (offer.state === 'archived') return status;
  const actions = append(doc, section, 'div', 'seller-offer-actions');
  for (const state of SELLER_OFFER_STATE_TRANSITIONS[offer.state]) {
    const label = state === 'active' ? offer.state === 'paused' ? 'Reactivate' : 'Activate'
      : state === 'paused' ? 'Pause' : 'Archive';
    const apply = (): void => {
      void editor.submit({ kind: 'state', state }, status, () => run({
        offer_id: offer.offer_id,
        expected_state: offer.state,
        expected_updated_at: offer.updated_at,
        next_state: state,
      }));
    };
    const button = editor.track(appendButton(doc, actions, state === 'active' ? label : `${label}…`, () => {
      if (button.disabled) return;
      if (state === 'active') return apply();
      const archive = state === 'archived';
      const consequence = archive
        ? 'Archiving is permanent. You cannot reactivate this offer or change its link.'
        : 'Public forms will stop opening new orders for this offer. You can reactivate it later.';
      const draft = editor.draft() ? archive ? ' Your unsaved link will be lost.' : ' Your draft will stay here.' : '';
      appendConfirmModal(doc, section, {
        title: `${label} this offer?`,
        body: `${offerSummary(offer)}. ${consequence} Existing orders continue.${draft}`,
        confirmLabel: archive ? 'Archive permanently' : 'Pause offer', returnFocus: button, onConfirm: apply,
      });
    }, [[SELLER_OFFER_STATE_ACTION_ATTR, state]]));
    button.setAttribute('aria-label', `${label} ${offer.display_name}`);
  }
  appendText(doc, section, 'p', 'Pausing or archiving stops new orders. Existing orders continue.', 'offer-hint');
  return status;
};

const renderOfferCheckout = (
  doc: Document, parent: HTMLElement, offer: SellerOffer, editor: OfferEditor,
  run: SellerOfferCheckoutUrlCaller, message: SellerFormMessage | null,
): HTMLElement => {
  const section = append(doc, parent, 'section', 'offer-checkout');
  section.setAttribute(SELLER_OFFER_CHECKOUT_ATTR, offer.offer_id);
  const saved = offer.checkout_url;
  const status = offerStatus(doc, section, SELLER_OFFER_CHECKOUT_STATUS_ATTR, message);
  if (offer.state === 'archived') {
    appendText(doc, section, 'p', 'The checkout link cannot change on an archived offer.');
    if (saved) appendText(doc, section, 'p', saved, 'offer-hint');
    const unsaved = editor.draft();
    if (unsaved) appendText(doc, section, 'p', `Unsaved link: ${unsaved.value}`);
    return status;
  }

  const wrap = append(doc, section, 'label', 'seller-form-field');
  appendText(doc, wrap, 'span', 'Checkout link');
  const input = append(doc, wrap, 'input');
  input.type = 'url';
  input.placeholder = 'https://';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute(SELLER_OFFER_CHECKOUT_INPUT_ATTR, '');
  editor.bind(input);
  const comparison = append(doc, section, 'div', 'offer-comparison');
  const warning = appendText(doc, comparison, 'strong', 'This offer changed. Choose which link to keep.');
  warning.setAttribute('role', 'alert');
  appendText(doc, comparison, 'p', saved ? `Saved link: ${saved}` : 'No link saved.');
  const choices = append(doc, comparison, 'div', 'seller-offer-actions');
  const resolve = (useSaved: boolean): void => {
    editor.resolve(useSaved);
    update();
    input.focus?.();
  };
  const keep = appendButton(doc, choices, 'Keep my draft', () => resolve(false));
  const reset = appendButton(doc, choices, saved ? 'Use saved link' : 'Clear draft', () => resolve(true));
  editor.bindChoices(keep, reset);

  const actions = append(doc, section, 'div', 'seller-offer-actions');
  const submit = (link: string | null): void => {
    void editor.submit({ kind: 'link', link }, status, () => run({
      offer_id: offer.offer_id, expected_updated_at: offer.updated_at, checkout_url: link,
    }));
  };
  const save = editor.track(appendButton(doc, actions, 'Save link', () => {
    if (save.disabled) return;
    const value = input.value.trim();
    const tooLong = value.length > RECEPTION_LINK_BUTTON_URL_MAX;
    if (!isReceptionLinkButtonUrl(value)) {
      status.setAttribute('role', 'alert');
      status.setAttribute('data-kind', 'error');
      status.textContent = tooLong
        ? 'That link is too long. Use the short link your payment company gives you.'
        : 'Paste a full payment link that starts with https://.';
      input.focus?.();
      return;
    }
    submit(value);
  }, [[SELLER_OFFER_CHECKOUT_ACTION_ATTR, 'save']]));
  save.setAttribute('aria-label', `Save the checkout link for ${offer.display_name}`);
  if (saved) {
    const remove = editor.track(appendButton(doc, actions, 'Remove link…', () => {
      if (remove.disabled) return;
      appendConfirmModal(doc, section, {
        title: 'Remove checkout link?',
        body: `${offerSummary(offer)}. Remove ${saved} from this offer? Public forms cannot open new orders without a link. Existing orders continue.`
          + (editor.draft()?.value.trim() ? ' Your unsaved replacement will stay here.' : ''),
        confirmLabel: 'Remove link', returnFocus: remove, onConfirm: () => submit(null),
      });
    }, [[SELLER_OFFER_CHECKOUT_ACTION_ATTR, 'remove']]));
    remove.setAttribute('aria-label', `Remove the checkout link for ${offer.display_name}`);
  }
  appendText(doc, section, 'p', offer.pricing_kind === 'fixed'
    ? `Check that your payment provider charges ${formatSellerOfferPrice(offer)}.`
    : 'Check the price with your payment provider.', 'offer-hint');

  function update(): void {
    if (editor.pending) return;
    showDraft();
    editor.syncControls();
    if (!editor.requiresRefresh && status.textContent) {
      status.textContent = '';
      status.removeAttribute('data-kind');
      status.removeAttribute('role');
    }
  }
  input.addEventListener('input', update);
  function showDraft(): void {
    comparison.hidden = !editor.draft();
    warning.hidden = keep.hidden = !editor.conflict;
  }
  showDraft();
  return status;
};

const renderAccessOffersIntro = (
  doc: Document,
  parent: HTMLElement,
): void => {
  const section = append(doc, parent, 'section', 'seller-section');
  section.setAttribute(SELLER_ACCESS_OFFERS_ATTR, '');
  appendText(doc, section, 'h4', 'Ongoing access');
  appendText(
    doc,
    section,
    'p',
    'Access that carries on, or runs out after a while, lives under Packages and Customers. '
      + 'That is separate from one-off things you sell.',
    'seller-section-copy',
  );
  const links = append(doc, section, 'div', 'seller-related-links');
  for (const [id, label] of [
    ['tiers', 'Manage packages'],
    ['customers', 'Manage customers'],
  ] as const) {
    const link = doc.createElement('a');
    const href = sellerListAddress(id).hash;
    link.href = href;
    link.setAttribute('href', href);
    link.textContent = label;
    links.appendChild(link);
  }
};

const renderReadiness = (
  doc: Document,
  parent: HTMLElement,
  overview: SellerOverview,
): void => {
  const section = append(doc, parent, 'section', 'seller-section');
  appendText(doc, section, 'h4', 'How your setup looks');
  const list = append(doc, section, 'div', 'seller-readiness-list');
  if (overview.readiness.length === 0) {
    appendText(doc, list, 'p', 'Recued has nothing to report.', 'seller-empty');
    return;
  }
  for (const item of overview.readiness) {
    const row = append(doc, list, 'div', 'seller-readiness-row');
    row.setAttribute(SELLER_READINESS_ROW_ATTR, item.key);
    row.setAttribute('data-state', item.state);
    const main = append(doc, row, 'div', 'seller-readiness-main');
    appendText(doc, main, 'strong', item.label);
    appendText(doc, main, 'span', item.detail);
    const meta = append(doc, row, 'div', 'seller-readiness-meta');
    appendText(doc, meta, 'span', readinessStateLabel(item.state), 'seller-chip');
    if (item.href !== null) {
      const link = doc.createElement('a');
      link.href = item.href;
      link.setAttribute('href', item.href);
      link.textContent = 'Configure';
      meta.appendChild(link);
    }
    // The Seller screen that acts on this row, as its own address: a provider
    // row opens the tier seed with that provider chosen.
    const setupHash = readinessSetupHash(item.key);
    if (setupHash !== null) {
      const link = doc.createElement('a');
      link.href = setupHash;
      link.setAttribute('href', setupHash);
      link.setAttribute(SELLER_READINESS_SETUP_LINK_ATTR, item.key);
      link.textContent = 'Open setup';
      meta.appendChild(link);
    }
  }
};

/** Which setup screen a readiness row belongs to, if any. */
const readinessSetupHash = (key: string): string | null => {
  const provider = SELLER_PROVIDERS.find((spec) => spec.readiness_key === key);
  if (provider !== undefined) return sellerSetupAddress('providers', provider.source).hash;
  if (key === 'mail_sender') return sellerSetupAddress('defaults').hash;
  if (key === 'llm_gateway') return sellerSetupAddress('gateway').hash;
  return null;
};

const renderSettings = (
  doc: Document,
  parent: HTMLElement,
  overview: SellerOverview,
): void => {
  const section = append(doc, parent, 'section', 'seller-section');
  section.setAttribute(SELLER_SETTINGS_ATTR, '');
  appendText(doc, section, 'h3', 'Saved defaults');
  const dl = append(doc, section, 'dl', 'seller-kv-grid');
  appendKeyValue(
    doc,
    dl,
    'Grace period',
    `${overview.settings.default_grace_hours}h`,
  );
  appendKeyValue(
    doc,
    dl,
    'Sender for customer emails',
    formatOptional(overview.settings.sender_mail_instance_id),
  );
};

const renderSettingsForm = (
  doc: Document,
  parent: HTMLElement,
  overview: SellerOverview,
  mailInstances: readonly SellerMailInstanceOption[] | null,
  mailListState: {
    readonly callerAvailable: boolean;
    readonly loading: boolean;
    readonly error: string | null;
  },
  runUpdateSellerSettings: SellerSettingsUpdateCaller,
  draft: DefaultsDraft | null,
  refresh: HTMLButtonElement,
  read: SellerOverviewCaller,
  formMessage: string | null,
  render: (overview: SellerOverview, draft: DefaultsDraft | null, message: string) => void,
): ReturnType<typeof bindDefaultsEditor> => {
  const section = append(doc, parent, 'section', 'seller-defaults');
  section.setAttribute(SELLER_SETTINGS_ATTR, '');
  section.setAttribute(SELLER_SETTINGS_FORM_ATTR, '');
  const choices = append(doc, section, 'div', 'defaults-conflicts');
  const fields = append(doc, section, 'div', 'seller-settings-form-grid');
  const graceField = append(doc, fields, 'label', 'seller-form-field');
  appendText(doc, graceField, 'span', 'Grace period (hours)');
  const defaultGrace = append(doc, graceField, 'input');
  defaultGrace.type = 'number';
  defaultGrace.value = String(overview.settings.default_grace_hours);
  defaultGrace.setAttribute(SELLER_SETTINGS_FORM_FIELD_ATTR, 'default_grace_hours');
  defaultGrace.setAttribute('aria-label', 'Grace period (hours)');
  defaultGrace.setAttribute('aria-describedby', 'seller-grace-guidance');
  const graceHelp = appendText(doc, graceField, 'span',
    'Extra time after a customer’s period ends.', 'seller-form-help');
  graceHelp.id = 'seller-grace-guidance';
  defaultGrace.min = '0';
  defaultGrace.step = '1';
  defaultGrace.inputMode = 'numeric';
  const senderMail = appendSettingsMailChooser(
    doc,
    fields,
    overview.settings.sender_mail_instance_id,
    mailInstances,
    mailListState,
  );
  const advanced = append(doc, section, 'details', 'seller-advanced-settings');
  appendText(doc, advanced, 'summary', 'Advanced policy JSON');
  appendText(
    doc,
    advanced,
    'p',
    'Each policy is a JSON object. Saving a blank policy clears its rules.',
    'seller-form-intro',
  );
  const advancedFields = append(
    doc,
    advanced,
    'div',
    'seller-settings-form-grid',
  );
  const statusPolicy = appendSettingsJsonField(
    doc,
    advancedFields,
    'Status policy JSON',
    'status_policy_json',
    overview.settings.status_policy_json,
  );
  const emailPolicy = appendSettingsJsonField(
    doc,
    advancedFields,
    'Email policy JSON',
    'email_policy_json',
    overview.settings.email_policy_json,
  );
  const summary = append(doc, section, 'div', 'defaults-summary');
  summary.setAttribute('aria-live', 'polite');
  const footer = append(doc, section, 'div', 'seller-form-footer');
  const status = append(doc, footer, 'div', 'seller-form-status');
  status.setAttribute(SELLER_SETTINGS_FORM_STATUS_ATTR, '');
  status.setAttribute('role', 'status');
  status.tabIndex = -1;
  const save = append(doc, footer, 'button');
  save.type = 'button';
  save.setAttribute(SELLER_SETTINGS_FORM_SUBMIT_ATTR, '');
  const editor = bindDefaultsEditor({
    doc, overview, draft, refresh, save, advanced, summary, choices, status,
    mailboxes: mailInstances, read, write: runUpdateSellerSettings, render,
    controls: {
      default_grace_hours: defaultGrace, sender_mail_instance_id: senderMail,
      status_policy_json: statusPolicy, email_policy_json: emailPolicy,
    },
  });
  if (formMessage) {
    status.textContent = formMessage;
    if (!draft) status.setAttribute('data-kind', 'success');
    status.focus?.();
  }
  return editor;
};

const renderLlmGateway = (
  doc: Document,
  parent: HTMLElement,
  overview: SellerOverview,
): void => {
  const section = append(doc, parent, 'section', 'seller-section');
  section.setAttribute(SELLER_LLM_GATEWAY_ATTR, '');
  appendText(doc, section, 'h4', 'Paid AI access');
  const dl = append(doc, section, 'dl', 'seller-kv-grid');
  appendKeyValue(
    doc,
    dl,
    'Route',
    overview.llm_gateway.configured
      ? formatOptional(overview.llm_gateway.default_route)
      : 'Not set up',
  );
  appendKeyValue(
    doc,
    dl,
    'What customers call the AI',
    formatOptional(overview.llm_gateway.model_alias),
  );
  appendKeyValue(
    doc,
    dl,
    'Configuration',
    overview.llm_gateway.config_readable ? 'Available' : 'Unavailable',
  );
  // D-196 §4.9 / I-7 — the paid route-rights acknowledgment state. Read-only
  // here; the acknowledgment CONTROL is `renderLlmGatewayAckForm`, shown only
  // when a paid door still needs it.
  appendKeyValue(
    doc,
    dl,
    'Paid access',
    overview.llm_gateway.paid_acknowledged
      ? `Acknowledged (${formatTimestamp(overview.llm_gateway.paid_ack_at)})`
      : 'You have not agreed yet',
  );
};

/** D-196 §4.9 / I-7 — the one-time paid-gateway route-rights acknowledgment
 *  control. The owner confirms, at the monetization boundary, that they hold the
 *  rights to serve paying customers on every route they use — the free pool
 *  included. A paid (seller-customer) `llm_gateway` turn fails closed until this
 *  is recorded; free access needs none (I-6). Shown only when the gateway route
 *  is configured and not yet acknowledged. */
const renderLlmGatewayAckForm = (
  doc: Document,
  parent: HTMLElement,
  runAcknowledge: SellerAcknowledgeLlmGatewayPaidCaller,
  formMessage: SellerFormMessage | null,
  applyResult: (
    response: SellerAcknowledgeLlmGatewayPaidResponse,
    message: SellerFormMessage,
  ) => void,
): void => {
  const section = append(doc, parent, 'section', 'seller-section');
  section.setAttribute(SELLER_LLM_GATEWAY_ACK_FORM_ATTR, '');
  appendText(doc, section, 'h4', 'Agree to sell AI access');
  appendText(
    doc,
    section,
    'p',
    'Before you sell AI access, check that your own contracts let every '
      + 'AI you have set up serve paying customers. That includes the free '
      + 'ones. Recued cannot work this out for you. Free help, '
      + 'booking and your own use do not need this.',
    'seller-section-copy',
  );

  const footer = append(doc, section, 'div', 'seller-form-footer');
  const status = append(doc, footer, 'div', 'seller-form-status');
  status.setAttribute(SELLER_LLM_GATEWAY_ACK_STATUS_ATTR, '');
  if (formMessage !== null) {
    status.textContent = formMessage.text;
    status.setAttribute('data-kind', formMessage.kind);
    if (formMessage.kind === 'error') status.setAttribute('role', 'alert');
  } else {
    status.textContent =
      'A paying customer cannot use Chat until you agree to this.';
  }

  let pending = false;
  const submit = appendButton(
    doc,
    footer,
    'I agree. Turn on paid access',
    () => {
      if (pending) return;
      pending = true;
      submit.disabled = true;
      status.removeAttribute('role');
      status.removeAttribute('data-kind');
      status.textContent = 'Saving…';
      void Promise.resolve()
        .then(() => runAcknowledge({ ack_version: LLM_GATEWAY_PAID_ACK_VERSION }))
        .then((response) => {
          applyResult(response, {
            kind: 'success',
            text: 'Saved. Paid access is on.',
          });
        })
        .catch((err) => {
          status.setAttribute('role', 'alert');
          status.setAttribute('data-kind', 'error');
          status.textContent = humanizeRpcError(err);
        })
        .finally(() => {
          pending = false;
          submit.disabled = false;
        });
    },
    [[SELLER_LLM_GATEWAY_ACK_SUBMIT_ATTR, '']],
  );
};

const tierSource = (tier: SellerTier): string =>
  tier.lifecycle_source === 'manual' ? 'Manual' : titleCase(tier.lifecycle_source);

const tierTerm = (tier: SellerTier): string =>
  tier.pass_duration_seconds === null ? 'No expiry' : `${formatDuration(tier.pass_duration_seconds)} pass`;

const renderTierReference = (
  doc: Document, parent: HTMLElement, tier: SellerTier, overview: SellerOverview,
): void => {
  const facts = append(doc, parent, 'details', 'tier-facts');
  appendText(doc, facts, 'summary', 'Package details');
  const dl = append(doc, facts, 'dl');
  for (const [key, value] of [
    ['Package ID', tier.tier_id], ['Category', tier.door_id],
    ['Customers', formatPackageCustomers(overview, tier.tier_id)],
    ['Status emails', formatBool(tier.customer_status_enabled_default)],
  ] as const) {
    appendText(doc, dl, 'dt', key);
    appendText(doc, dl, 'dd', value);
  }
  appendText(doc, dl, 'dt', 'Contract');
  appendContractLink(doc, append(doc, dl, 'dd'), tier.template_contract_id);
};

const renderTiers = (
  doc: Document, parent: HTMLElement, tiers: readonly SellerTier[], overview: SellerOverview,
): void => {
  if (tiers.length === 0) {
    appendText(doc, parent, 'p', 'No packages yet. Create a package or bring one in from a provider.', 'seller-empty');
    return;
  }
  const list = append(doc, parent, 'div', 'tier-rows');
  for (const tier of tiers) {
    const row = append(doc, list, 'article', 'tier-row');
    row.setAttribute(SELLER_TIER_ROW_ATTR, tier.tier_id);
    const link = append(doc, row, 'a', 'tier-open');
    link.setAttribute('href', sellerDetailAddress('tiers', tier.tier_id).hash);
    link.setAttribute(SELLER_COLLECTION_ITEM_LINK_ATTR, tier.tier_id);
    link.setAttribute('aria-label', `Preview tier ${tier.tier_id} (${tier.display_name}); press Enter to open`);
    appendText(doc, link, 'strong', tier.display_name, 'tier-name');
    const badge = appendText(doc, link, 'span', tier.active ? 'Active' : 'Inactive', 'tier-state');
    badge.setAttribute('data-active', String(tier.active));
    appendText(doc, link, 'span', `${tierSource(tier)} · ${tier.entitlement_key} · ${tierTerm(tier)}`, 'tier-meta');
    appendText(doc, link, 'span', formatUsagePolicy(tier.usage_policy_json), 'tier-allowance');
    renderTierReference(doc, row, tier, overview);
  }
};

const renderTierIdentity = (doc: Document, parent: HTMLElement, tier: SellerTier): void => {
  const identity = append(doc, parent, 'div', 'tier-identity');
  identity.setAttribute(SELLER_TIER_ROW_ATTR, tier.tier_id);
  appendText(doc, identity, 'span', [
    tierSource(tier), tier.entitlement_key, tierTerm(tier), tier.active ? 'Active' : 'Inactive',
  ].join(' · '));
};

const tierMessage = (
  doc: Document, parent: HTMLElement, attr: string, message: SellerFormMessage | null,
): HTMLElement => {
  const status = append(doc, parent, 'p', 'tier-message');
  status.setAttribute(attr, '');
  status.setAttribute('role', message?.kind === 'error' ? 'alert' : 'status');
  status.tabIndex = -1;
  if (message) {
    status.textContent = message.text;
    status.setAttribute('data-kind', message.kind);
  }
  return status;
};

const tierError = (status: HTMLElement, error: unknown): void => {
  status.setAttribute('role', 'alert');
  status.setAttribute('data-kind', 'error');
  status.textContent = error instanceof SyntaxError
    ? 'Check the usage policy JSON under Advanced.'
    : humanizeRpcError(error);
  status.focus?.();
};

const tierSaving = (status: HTMLElement, text: string): void => {
  status.setAttribute('role', 'status');
  status.removeAttribute('data-kind');
  status.textContent = text;
};

const limitText = (p: SellerCustomerUsagePolicy): string => {
  const period = p.period_limit === null ? 'no limit' : `${p.period_limit}/${p.period_granularity}`;
  return p.rate_limit_per_minute === null ? period : `${period}, ${p.rate_limit_per_minute}/min`;
};

const readLimit = (input: HTMLInputElement, label: string): number | null => {
  const value = input.value.trim();
  if (value === '') return null;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error(`${label} must be a whole number, zero or more.`);
  }
  return Number(value);
};

/** Read the exact values used by the server, including older policy spellings.
 * A save starts from the full record, never from a blank replacement object. */
const renderLimitFields = (
  doc: Document, parent: HTMLElement, editor: TierEditor,
  original: SellerTier['usage_policy_json'],
): (() => Record<string, unknown>) => {
  const fields = append(doc, parent, 'div', 'tier-limits');
  const changes: Array<(policy: Record<string, unknown>) => void> = [];
  for (const kind of SELLER_USAGE_KINDS) {
    const label = usageKindLabel(kind);
    const group = append(doc, fields, 'fieldset', 'tier-limit-group');
    appendText(doc, group, 'legend', label);
    const parsed = resolveSellerCustomerUsagePolicy({ usage_policy_json: original }, kind);
    if (!parsed.ok) {
      appendText(doc, group, 'p', `Invalid limits. ${parsed.message}. Review the stored policy before saving.`, 'tier-invalid');
      changes.push(() => { throw new Error(`Review the invalid ${label.toLowerCase()} policy first.`); });
      continue;
    }
    const base = parsed.policy;
    const grid = append(doc, group, 'div', 'tier-limit-fields');
    const bind = (field: HTMLInputElement | HTMLSelectElement, name: string, title: string): void => {
      const key = `${kind}.${name}`;
      const wrap = append(doc, grid, 'label', 'seller-form-field');
      appendText(doc, wrap, 'span', title);
      field.setAttribute(SELLER_TIER_USAGE_FIELD_ATTR, key);
      field.setAttribute('aria-label', `${label} ${title.toLowerCase()}`);
      wrap.appendChild(field);
      editor.bind(key, field);
    };
    const number = (name: string, title: string, value: number | null): HTMLInputElement => {
      const input = doc.createElement('input');
      // Keep incomplete text distinct from intentionally clearing a cap.
      input.type = 'text';
      input.inputMode = 'numeric';
      input.placeholder = 'No limit';
      input.value = value === null ? '' : String(value);
      bind(input, name, title);
      return input;
    };
    const amount = number('period_limit', 'Allowance', base.period_limit);
    const period = doc.createElement('select');
    appendOption(doc, period, 'month', 'Month');
    appendOption(doc, period, 'day', 'Day');
    period.value = base.period_granularity;
    bind(period, 'period_granularity', 'Period');
    const rate = number('rate_limit_per_minute', 'Per minute', base.rate_limit_per_minute);
    const next = (): SellerCustomerUsagePolicy => ({
      period_granularity: period.value === 'day' ? 'day' : 'month',
      period_limit: readLimit(amount, `${label} allowance`),
      rate_limit_per_minute: readLimit(rate, `${label} per minute`),
    });
    const note = append(doc, group, 'p', 'tier-delta');
    note.setAttribute('aria-live', 'polite');
    const describe = (): void => {
      try {
        const proposed = next();
        note.textContent = limitText(base) === limitText(proposed) ? ''
          : `${limitText(base)} → ${limitText(proposed)}`;
      } catch (error) {
        note.textContent = (error as Error).message;
      }
    };
    for (const el of [amount, period, rate]) el.addEventListener('input', describe);
    describe();
    changes.push(policy => {
      const proposed = next();
      if (proposed.period_granularity !== base.period_granularity
        || proposed.period_limit !== base.period_limit
        || proposed.rate_limit_per_minute !== base.rate_limit_per_minute) {
        setSellerUsageLimits(policy, kind, proposed);
      }
    });
  }
  appendText(doc, fields, 'p', 'Leave a limit blank for unlimited use. Zero allows no use.', 'tier-meta');
  return () => {
    const policy = { ...original };
    for (const change of changes) change(policy);
    return policy;
  };
};

const validateTierPolicy = (policy: SellerTier['usage_policy_json']): void => {
  for (const kind of SELLER_USAGE_KINDS) {
    const parsed = resolveSellerCustomerUsagePolicy({ usage_policy_json: policy }, kind);
    if (!parsed.ok) throw new Error(`Check the usage policy. ${parsed.message}.`);
  }
};

const confirmTierChange = (
  doc: Document, parent: HTMLElement, button: HTMLButtonElement, tier: SellerTier,
  policy: SellerTier['usage_policy_json'], save: () => void,
): void => {
  const removals: string[] = [];
  for (const kind of SELLER_USAGE_KINDS) {
    const previous = resolveSellerCustomerUsagePolicy(tier, kind);
    const next = resolveSellerCustomerUsagePolicy({ usage_policy_json: policy }, kind);
    if (!previous.ok || !next.ok) continue;
    const from = previous.policy;
    const to = next.policy;
    const label = usageKindLabel(kind).toLowerCase();
    if (from.period_limit !== null && to.period_limit === null) {
      removals.push(`${from.period_limit} ${label} per ${from.period_granularity}`);
    }
    if (from.rate_limit_per_minute !== null && to.rate_limit_per_minute === null) {
      removals.push(`${from.rate_limit_per_minute} ${label} per minute`);
    }
  }
  if (!removals.length) return save();
  appendConfirmModal(doc, parent, {
    title: 'Remove usage limits?',
    body: `${tier.display_name} (${tier.entitlement_key}) will no longer enforce these limits. ${removals.join(', ')}.`,
    confirmLabel: 'Remove limits and save', returnFocus: button, onConfirm: save,
  });
};

const renderTierUsagePolicyForm = (
  doc: Document,
  parent: HTMLElement,
  tier: SellerTier,
  editor: TierEditor,
  runSetTierUsagePolicy: SellerTierUsagePolicyCaller,
  formMessage: SellerFormMessage | null,
  applyResult: (response: SellerTierUsagePolicyResponse, message: SellerFormMessage) => void,
): void => {
  const section = append(doc, parent, 'section', 'tier-editor');
  section.setAttribute(SELLER_TIER_USAGE_FORM_ATTR, tier.tier_id);
  const readPolicy = renderLimitFields(doc, section, editor, tier.usage_policy_json);
  const footer = append(doc, section, 'div', 'seller-form-footer');
  const status = tierMessage(doc, footer, SELLER_TIER_USAGE_STATUS_ATTR, formMessage);
  const submit = appendButton(doc, footer, 'Save limits', () => {
    try {
      const usage_policy_json = readPolicy();
      confirmTierChange(doc, section, submit, tier, usage_policy_json, () => {
        void editor.submit(submit, () => {
          tierSaving(status, 'Saving limits…');
          return runSetTierUsagePolicy({ tier_id: tier.tier_id, usage_policy_json });
        }, response => {
          if (response.tier.tier_id !== tier.tier_id) throw new Error('Refresh to check which package was updated.');
          applyResult(response, { kind: 'success', text: 'Usage limits saved.' });
        }, error => tierError(status, error));
      });
    } catch (error) { tierError(status, error); }
  }, [[SELLER_TIER_USAGE_SUBMIT_ATTR, tier.tier_id]]);
};

/** D-309 — the field helpers the re-apply form uses. */
const appendReapplySelect = (
  doc: Document,
  parent: HTMLElement,
  label: string,
  field: string,
  options: ReadonlyArray<readonly [string, string]>,
): HTMLSelectElement => {
  const wrap = append(doc, parent, 'label', 'seller-form-field');
  appendText(doc, wrap, 'span', label);
  const select = doc.createElement('select');
  select.setAttribute(SELLER_TIER_REAPPLY_FIELD_ATTR, field);
  for (const [value, optionLabel] of options) {
    appendOption(doc, select, value, optionLabel);
  }
  select.value = options[0]?.[0] ?? '';
  wrap.appendChild(select);
  return select;
};

const appendReapplyCheckbox = (
  doc: Document,
  parent: HTMLElement,
  label: string,
  field: string,
  attr: string,
): HTMLInputElement => {
  const wrap = append(doc, parent, 'label', 'seller-form-check');
  const input = doc.createElement('input');
  input.type = 'checkbox';
  input.checked = true;
  input.setAttribute(attr, field);
  wrap.appendChild(input);
  appendText(doc, wrap, 'span', label);
  return input;
};

/** An end date as the owner reads it: a missing one means no end. */
const formatEndDate = (value: number | null): string =>
  value === null ? 'No end date' : formatTimestamp(value);

const formatChangedByHand = (row: SellerManualTierReapplyCustomer): string => {
  const parts = [
    ...(row.changed_by_hand.end_date ? ['End date'] : []),
    ...(row.changed_by_hand.permissions ? ['Permissions'] : []),
  ];
  return parts.length === 0 ? 'No' : parts.join(', ');
};

/** D-309 — the end date a re-apply leaves, as the owner reads it: "Unchanged" when
 *  it stays as it is.
 *  ⚠ A pass whose length has already run out ends at the re-apply itself (the
 *  server's rule), and printed as a date that is a timestamp of this very minute,
 *  which does not read as "their access ends now". So it says "Now", with the
 *  grace that follows (live, 2026-09-24). The row carries its start, so "already
 *  run out" is the server's own arithmetic, not a guess from the clock. */
const formatEndAfter = (
  row: SellerManualTierReapplyCustomer,
  answer: Pick<SellerManualTierReapplyResponse, 'tier' | 'overview'>,
): string => {
  if (!row.included || row.end_after === row.end_before) return 'Unchanged';
  const length = answer.tier.pass_duration_seconds;
  if (row.end_after !== null && length !== null && row.end_after > row.started_at + length * 1000) {
    const grace = answer.overview.settings.default_grace_hours;
    return grace > 0 ? `Now, then ${grace}h grace` : 'Now';
  }
  return formatEndDate(row.end_after);
};

/** D-309 — what a failed re-apply says. ⚠ A server from before re-applying
 *  (26.9.21 and earlier) does not know the method, and the webclient ships
 *  separately, so an owner meets this for as long as they have not updated. Its
 *  raw error named an rpc method, and the old bulk form it replaced is gone from
 *  this webclient, so the owner is told what to do instead. */
const reapplyErrorCopy = (err: unknown): string =>
  classifyRpcError(err).code === 'unknown_method'
    ? 'This server can’t re-apply a package yet. Update the server, then try again.'
    : humanizeRpcError(err);

/** D-443 — what a refused "Give someone access" says. ⚠ Like the re-apply above, this
 *  page can be ahead of its server, and one from before D-443 refuses a customer whose
 *  earlier access is closed, in words about extending it. */
const issueErrorCopy = (err: unknown): string =>
  err instanceof Error && err.message.includes('cannot modify closed customer')
    ? 'This server can’t give a former customer new access yet. Update the server, then try again.'
    : humanizeRpcError(err);

const REAPPLY_WHO_OPTIONS: ReadonlyArray<readonly [SellerReapplyWho, string]> = [
  ['everyone', 'Everyone still active'],
  ['unchanged', 'Everyone you haven’t changed by hand'],
  ['picked', 'Only the ones I pick'],
];

const lengthHint = (tier: SellerOverview['tiers'][number] | undefined): string =>
  tier?.pass_duration_seconds === null || tier?.pass_duration_seconds === undefined
    ? 'This package has no end date, so re-applying its length means their access does not end.'
    : 'Each pass ends the package’s length after they got access: their last purchase or '
      + 'enrollment, or when they joined. One bought while another still ran starts when that '
      + 'one ends. A pass that should already have ended ends now, and your grace period applies.';

/** D-309 — re-apply a package to the people on it. The owner chooses what (its
 *  permissions, its length) and who (everyone still active, everyone nobody changed
 *  by hand, or the ones they pick), and PREVIEWS it: nothing is written until
 *  Re-apply, and changing a choice after a preview asks for a new one.
 *
 *  ⛔ The preview renders in place rather than through the page's re-render, which
 *  would rebuild the form and lose both the choices and the picks.
 *
 *  ⛔ The package is the page's own, never a choice. A package picker here let the
 *  owner re-apply ANOTHER package from under "Week pass › Customers"; it read
 *  fine with one package and was a trap with two (live, 2026-09-24). */
const renderManualTierReapplyForm = (
  doc: Document,
  parent: HTMLElement,
  tier: SellerOverview['tiers'][number],
  /** Every customer of the package who is not closed: picking previews them all. */
  pickableCustomerIds: readonly string[],
  editor: TierEditor,
  runReapplyManualTier: SellerManualTierReapplyCaller,
  formMessage: SellerFormMessage | null,
  applyResult: (
    response: SellerManualTierReapplyResponse,
    message: SellerFormMessage,
  ) => void,
): void => {
  const section = append(doc, parent, 'section', 'tier-editor');
  section.setAttribute(SELLER_TIER_REAPPLY_FORM_ATTR, '');
  appendText(doc, section, 'p',
    'Preview who will be affected before applying changes. Closed customers are left alone.', 'tier-meta');
  const fields = append(doc, section, 'div', 'seller-tier-bulk-adjust-grid');
  const who = appendReapplySelect(doc, fields, 'Who', 'who', REAPPLY_WHO_OPTIONS);
  // Each choice with its consequence right under it, not one flowing row.
  const options = append(doc, section, 'div', 'seller-reapply-options');
  const permissionsOption = append(doc, options, 'div', 'seller-reapply-option');
  const permissions = appendReapplyCheckbox(
    doc, permissionsOption, 'Its permissions', 'permissions', SELLER_TIER_REAPPLY_FIELD_ATTR,
  );
  appendText(
    doc,
    permissionsOption,
    'p',
    'Anything you changed for one person goes back to the package’s own.',
    'seller-table-detail',
  );
  const lengthOption = append(doc, options, 'div', 'seller-reapply-option');
  const length = appendReapplyCheckbox(
    doc, lengthOption, 'Its length', 'length', SELLER_TIER_REAPPLY_FIELD_ATTR,
  );
  appendText(doc, lengthOption, 'p', lengthHint(tier), 'seller-table-detail');

  editor.bind('who', who);
  editor.bind('permissions', permissions);
  editor.bind('length', length);
  const previewHost = append(doc, section, 'div', 'seller-reapply-preview');
  const footer = append(doc, section, 'div', 'seller-form-footer');
  const status = append(doc, footer, 'div', 'seller-form-status');
  status.setAttribute(SELLER_TIER_REAPPLY_STATUS_ATTR, '');
  if (formMessage !== null) {
    status.textContent = formMessage.text;
    status.setAttribute('data-kind', formMessage.kind);
    if (formMessage.kind === 'error') status.setAttribute('role', 'alert');
  }
  status.setAttribute('aria-live', 'polite');
  if (who.value === 'picked' && !formMessage) {
    status.textContent = 'Preview again to choose customers from the latest list.';
  }

  const say = (text: string, kind?: 'success' | 'error'): void => {
    status.removeAttribute('role');
    status.removeAttribute('data-kind');
    status.textContent = text;
    if (kind !== undefined) status.setAttribute('data-kind', kind);
    if (kind === 'error') status.setAttribute('role', 'alert');
  };
  const choices = () => ({
    tier_id: tier.tier_id,
    apply: { permissions: permissions.checked, length: length.checked },
    who: who.value as SellerReapplyWho,
  });
  const choicesKey = (): string => JSON.stringify(choices());
  let previewedKey: string | null = null;
  let picks: HTMLInputElement[] = [];
  let included = 0;
  let pending = false;

  const preview = appendButton(doc, footer, 'Preview', () => {
    if (pending || editor.pending) return;
    const current = choices();
    if (!current.apply.permissions && !current.apply.length) {
      say('Choose its permissions, its length, or both.', 'error');
      return;
    }
    pending = true;
    say('Previewing…');
    // ⛔ The key of the choices SENT, not of whatever the form holds when the
    // answer lands (integrity audit, 2026-09-24). Taken then, a choice changed
    // while the preview loaded made Re-apply send choices nobody had previewed.
    const requestKey = choicesKey();
    void Promise.resolve()
      .then(() => runReapplyManualTier({
        tier_id: current.tier_id,
        apply: current.apply,
        who: current.who,
        // Picking previews every open customer AS picked, so each row shows
        // what happens if it is ticked, including one whose access has ended
        // (the other two choices leave those alone). Re-apply sends the ticked.
        ...(current.who === 'picked' ? { customer_ids: [...pickableCustomerIds] } : {}),
        preview: true,
      }))
      .then((response) => {
        // Free the form the moment the preview is on screen, not a tick later:
        // a Re-apply pressed as soon as the rows appear must not be swallowed.
        pending = false;
        if (requestKey !== choicesKey()) {
          say('You changed a choice. Preview again before re-applying.');
          return;
        }
        previewedKey = requestKey;
        renderPreview(response, current.who === 'picked');
      })
      .catch((err) => {
        pending = false;
        say(reapplyErrorCopy(err), 'error');
      });
  }, [[SELLER_TIER_REAPPLY_PREVIEW_ATTR, '']]);

  const submit = appendButton(doc, footer, 'Re-apply', () => {
    if (pending || editor.pending) return;
    if (previewedKey === null || previewedKey !== choicesKey()) {
      say('Preview it first, so you can see what changes.', 'error');
      return;
    }
    const current = choices();
    const picked = picks.filter((box) => box.checked).map((box) => box.value);
    if (current.who === 'picked' && picked.length === 0) {
      say('Tick at least one customer.', 'error');
      return;
    }
    pending = true;
    say('Re-applying…');
    preview.disabled = true;
    for (const box of picks) box.disabled = true;
    void editor.submit(submit, () => runReapplyManualTier({
        tier_id: current.tier_id,
        apply: current.apply,
        who: current.who,
        ...(current.who === 'picked' ? { customer_ids: picked } : {}),
        preview: false,
      }), response => {
        pending = false;
        const done = response.customers.filter((row) => row.included).length;
        const left = response.customers.length - done;
        applyResult(response, {
          kind: 'success',
          text: `Done. ${done} re-applied, ${left} left alone.`,
        });
      }, err => {
        pending = false;
        preview.disabled = false;
        for (const box of picks) box.disabled = false;
        say(reapplyErrorCopy(err), 'error');
      });
  }, [[SELLER_TIER_REAPPLY_SUBMIT_ATTR, '']]);
  submit.disabled = true;

  const setSubmitLabel = (count: number): void => {
    submit.textContent = `Re-apply to ${count} ${count === 1 ? 'customer' : 'customers'}`;
    submit.disabled = count === 0;
  };

  const renderPreview = (
    answer: SellerManualTierReapplyResponse,
    picking: boolean,
  ): void => {
    const rows = answer.customers;
    clearChildren(previewHost);
    picks = [];
    included = rows.filter((row) => row.included).length;
    if (!rows.length) appendText(doc, previewHost, 'p', 'Nobody is on this package yet.', 'seller-empty');
    for (const row of rows) {
      const card = append(doc, previewHost, 'article', 'tier-review');
      card.setAttribute(SELLER_TIER_REAPPLY_ROW_ATTR, row.customer_id);
      if (picking && row.included) {
        const label = append(doc, card, 'label', 'seller-form-check');
        const box = append(doc, label, 'input');
        box.type = 'checkbox';
        box.value = row.customer_id;
        box.setAttribute(SELLER_TIER_REAPPLY_PICK_ATTR, row.customer_id);
        withAccessibleName(box, `Re-apply to ${row.label}`);
        box.addEventListener('change', () => setSubmitLabel(picks.filter(b => b.checked).length));
        appendText(doc, label, 'strong', row.label);
        picks.push(box);
      } else {
        appendText(doc, card, 'strong', row.label);
      }
      const facts = append(doc, card, 'dl');
      for (const [key, value] of [
        ['Current end', formatEndDate(row.end_before)],
        ['After re-applying', formatEndAfter(row, answer)],
        ['Changed by hand', formatChangedByHand(row)],
      ] as const) {
        appendText(doc, facts, 'dt', key);
        appendText(doc, facts, 'dd', value);
      }
      appendText(doc, card, 'span', row.skipped === 'closed' ? 'Closed, left alone'
        : row.skipped === 'lapsed' ? 'Access already ended, left alone'
        : row.skipped === 'changed_by_hand' ? 'Changed by hand, left alone'
        : picking ? 'Re-applied if ticked' : 'Will be re-applied', 'tier-meta');
    }
    if (picking) {
      setSubmitLabel(0);
      say('Tick the ones to re-apply.');
    } else {
      setSubmitLabel(included);
      say(`${included} would be re-applied, ${rows.length - included} left alone.`);
    }
  };

  const invalidate = (): void => {
    if (previewedKey === null) return;
    previewedKey = null;
    picks = [];
    clearChildren(previewHost);
    submit.textContent = 'Re-apply';
    submit.disabled = true;
    say('You changed a choice. Preview again before re-applying.');
  };
  for (const control of [who, permissions, length]) {
    control.addEventListener('change', invalidate);
  }
};

const renderCreatePassTierForm = (
  doc: Document,
  parent: HTMLElement,
  editor: TierEditor,
  tiers: readonly SellerTier[],
  runCreatePassTier: SellerCreatePassTierCaller,
  formMessage: SellerFormMessage | null,
  createdTemplateContractId: string | null,
  applyResult: (
    response: SellerCreatePassTierResponse,
    message: SellerFormMessage,
  ) => void,
): void => {
  const section = append(doc, parent, 'section', 'tier-editor');
  section.setAttribute(SELLER_PASS_TIER_FORM_ATTR, '');
  appendText(doc, section, 'p',
    'Create a pass with an empty contract. Open the contract afterwards to choose what it allows.', 'tier-meta');
  const fields = append(doc, section, 'div', 'seller-tier-form-grid');
  const appendPassField = (
    label: string,
    field: 'door_id' | 'entitlement_key' | 'display_name' | 'pass_duration_seconds',
    type = 'text',
    parent: HTMLElement = fields,
    help?: string,
  ): HTMLInputElement => {
    const wrap = append(doc, parent, 'label', 'seller-form-field');
    appendText(doc, wrap, 'span', label);
    const input = doc.createElement('input');
    input.type = type;
    input.setAttribute(SELLER_PASS_TIER_FORM_FIELD_ATTR, field);
    wrap.appendChild(input);
    if (help !== undefined) appendFieldHelp(doc, wrap, help);
    return input;
  };
  const doorTypeWrap = append(doc, fields, 'label', 'seller-form-field');
  appendText(doc, doorTypeWrap, 'span', 'Access type');
  const doorType = doc.createElement('select');
  doorType.setAttribute(SELLER_PASS_TIER_FORM_FIELD_ATTR, 'door_type');
  for (const [value, label] of [
    ['mcp', 'MCP tools'],
    ['mcp_chat', 'MCP chat'],
    ['llm_gateway', 'AI access through your own door'],
  ] as const) {
    const option = doc.createElement('option');
    option.value = value;
    option.textContent = label;
    doorType.appendChild(option);
  }
  doorType.value = 'mcp';
  doorTypeWrap.appendChild(doorType);
  const entitlementKey = appendPassField('The package’s key', 'entitlement_key');
  const displayName = appendPassField('Display name', 'display_name');
  const passDuration = appendPassField(
    'Pass duration in seconds',
    'pass_duration_seconds',
  );
  passDuration.inputMode = 'numeric';
  passDuration.placeholder = 'No expiry';
  const readPolicy = newPackageLimits(doc, section, editor);
  const advanced = append(doc, section, 'details', 'seller-advanced-settings');
  appendText(doc, advanced, 'summary', 'Advanced');
  const doorId = appendPassField(CATEGORY_LABEL, 'door_id', 'text', advanced, CATEGORY_HELP);
  doorId.value = SELLER_DEFAULT_DOOR_ID;
  const usagePolicyWrap = append(
    doc,
    advanced,
    'label',
    'seller-form-field seller-form-field-wide',
  );
  appendText(doc, usagePolicyWrap, 'span', 'Usage policy JSON');
  const usagePolicy = doc.createElement('textarea');
  usagePolicy.value = '{}';
  usagePolicy.rows = 4;
  usagePolicy.setAttribute(SELLER_PASS_TIER_FORM_FIELD_ATTR, 'usage_policy_json');
  usagePolicyWrap.appendChild(usagePolicy);

  for (const [name, field] of Object.entries({ doorType, entitlementKey, displayName, passDuration, doorId, usagePolicy })) {
    editor.bind(name, field);
  }
  const conflict = tierFormConflict(doc, section, tiers, entitlementKey, doorId);
  const footer = append(doc, section, 'div', 'seller-form-footer');
  const status = tierMessage(doc, footer, SELLER_PASS_TIER_FORM_STATUS_ATTR, formMessage);
  if (createdTemplateContractId !== null) {
    const hint = append(doc, footer, 'div', 'seller-form-hint');
    appendText(doc, hint, 'span', 'Choose what the pass allows in ');
    appendContractLink(doc, hint, createdTemplateContractId);
  }
  const submit = appendButton(doc, footer, 'Create pass', () => {
    if (conflict()) return;
    void editor.submit(submit, () => {
      const request: SellerCreatePassTierRequest = {
        door_id: requiredFieldValue(doorId, CATEGORY_LABEL),
        door_type: doorType.value as SellerCreatePassTierRequest['door_type'],
        entitlement_key: requiredFieldValue(entitlementKey, 'Package key'),
        display_name: requiredFieldValue(displayName, 'Display name'),
        pass_duration_seconds: readLimit(passDuration, 'Pass duration'),
        usage_policy_json: readPolicy(usagePolicy),
      };
      tierSaving(status, 'Creating pass…');
      return runCreatePassTier(request);
    }, response => {
      applyResult(response, { kind: 'success', text: `Created ${response.tier.display_name}.` });
    }, err => tierError(status, err));
  }, [[SELLER_PASS_TIER_FORM_SUBMIT_ATTR, '']]);
};

/** The default authoring path needs no JSON. Preserve the advanced input for
 * custom policies, but never silently choose between two different edits. */
const newPackageLimits = (doc: Document, parent: HTMLElement, editor: TierEditor) => {
  const details = append(doc, parent, 'details', 'tier-options');
  appendText(doc, details, 'summary', 'Usage limits');
  const readFields = renderLimitFields(doc, details, editor, {});
  return (raw: HTMLTextAreaElement): Record<string, unknown> => {
    const fields = readFields();
    const advanced = parseUsagePolicy(raw);
    if (Object.keys(advanced).length && Object.keys(fields).length) {
      throw new Error('Choose either Usage limits or the policy JSON under Advanced. Clear the other before saving.');
    }
    validateTierPolicy(advanced);
    return Object.keys(fields).length ? fields : { ...advanced };
  };
};

const tierFormConflict = (
  doc: Document, parent: HTMLElement, tiers: readonly SellerTier[],
  key: HTMLInputElement, category: HTMLInputElement, id?: HTMLInputElement,
): (() => boolean) => {
  const notice = append(doc, parent, 'div', 'tier-conflict');
  notice.setAttribute('role', 'alert');
  notice.tabIndex = -1;
  const check = (): boolean => {
    const byId = tiers.find(t => t.tier_id === id?.value.trim());
    const byKey = tiers.find(t => t.lifecycle_source === 'manual'
      && t.door_id === category.value.trim() && t.entitlement_key === key.value.trim());
    clearChildren(notice);
    for (const tier of new Set([byId, byKey])) {
      if (!tier) continue;
      const reason = byId === tier ? 'This ID is already in use.' : 'This category already has a package with that key.';
      appendText(doc, notice, 'span', reason);
      const link = append(doc, notice, 'a');
      link.textContent = `Open ${tier.display_name} (${tier.tier_id})`;
      link.setAttribute('href', sellerDetailAddress('tiers', tier.tier_id).hash);
    }
    return !!(byId || byKey);
  };
  for (const field of [id, key, category]) field?.addEventListener('input', check);
  check();
  return () => {
    if (!check()) return false;
    notice.focus?.();
    return true;
  };
};

const renderManualTierForm = (
  doc: Document, parent: HTMLElement, overview: SellerOverview, editor: TierEditor,
  runUpsertManualTier: SellerManualTierUpsertCaller,
  formMessage: SellerFormMessage | null,
  applyResult: (response: SellerManualTierUpsertResponse, message: SellerFormMessage) => void,
  tier?: SellerTier,
): void => {
  const section = append(doc, parent, 'section', 'tier-editor');
  section.setAttribute(SELLER_TIER_FORM_ATTR, '');
  const fields = append(doc, section, 'div', 'seller-tier-form-grid');
  const displayName = appendField(doc, fields, 'Display name', 'display_name', { value: tier?.display_name ?? '' });
  const tierId = appendField(doc, fields, 'Package ID', 'tier_id', { value: tier?.tier_id ?? '' });
  const key = appendField(doc, fields, 'Package key', 'entitlement_key', { value: tier?.entitlement_key ?? '' });
  const contract = appendField(doc, fields, 'Contract template ID', 'template_contract_id', {
    value: tier?.template_contract_id ?? '',
  });
  const duration = appendField(doc, fields, 'Pass duration in seconds', 'pass_duration_seconds', {
    value: String(tier?.pass_duration_seconds ?? ''),
  });
  duration.inputMode = 'numeric';
  duration.placeholder = 'No expiry';
  const checks = append(doc, section, 'div', 'seller-form-checks');
  const active = appendCheckboxField(doc, checks, 'Active', 'active', tier?.active ?? true);
  const notify = appendCheckboxField(doc, checks, 'Send status updates', 'customer_status_enabled_default',
    tier?.customer_status_enabled_default ?? false);
  const newLimits = tier ? null : newPackageLimits(doc, section, editor);
  if (tier) {
    const link = append(doc, section, 'a', 'tier-limit-link');
    link.setAttribute('href', sellerDetailAddress('tiers', tier.tier_id).hash);
    link.textContent = 'Review usage limits';
  }
  const advanced = append(doc, section, 'details', 'seller-advanced-settings');
  appendText(doc, advanced, 'summary', 'Advanced');
  const door = appendField(doc, advanced, CATEGORY_LABEL, 'door_id', {
    value: tier?.door_id ?? SELLER_DEFAULT_DOOR_ID, help: CATEGORY_HELP,
  });
  const raw = appendJsonField(doc, advanced, 'Usage policy JSON', 'usage_policy_json');
  const original = JSON.stringify(tier?.usage_policy_json ?? {}, null, 2);
  raw.value = original;
  if (tier) tierId.disabled = key.disabled = door.disabled = true;
  for (const [name, field] of Object.entries({ displayName, tierId, key, contract, duration, active, notify, door, raw })) {
    if (!field.disabled) editor.bind(name, field);
  }
  const conflict = tier ? null : tierFormConflict(doc, section, overview.tiers, key, door, tierId);
  const footer = append(doc, section, 'div', 'seller-form-footer');
  const status = tierMessage(doc, footer, SELLER_TIER_FORM_STATUS_ATTR, formMessage);
  const submit = appendButton(doc, footer, tier ? 'Save changes' : 'Create package', () => {
    if (!overview.supports_manual_tier_intent || conflict?.()) return;
    try {
      const policy = newLimits ? newLimits(raw) : raw.value === original ? undefined : parseUsagePolicy(raw);
      if (policy) validateTierPolicy(policy);
      const request: SellerManualTierUpsertRequest = {
        intent: tier ? 'edit' : 'create',
        tier_id: tier?.tier_id ?? requiredFieldValue(tierId, 'Package ID'),
        door_id: tier?.door_id ?? requiredFieldValue(door, CATEGORY_LABEL),
        entitlement_key: tier?.entitlement_key ?? requiredFieldValue(key, 'Package key'),
        display_name: requiredFieldValue(displayName, 'Display name'),
        template_contract_id: requiredFieldValue(contract, 'Contract template ID'),
        ...(policy ? { usage_policy_json: policy } : {}),
        pass_duration_seconds: readLimit(duration, 'Pass duration'),
        customer_status_enabled_default: notify.checked,
        active: active.checked,
      };
      const save = (): void => {
        void editor.submit(submit, () => {
          tierSaving(status, tier ? 'Saving changes…' : 'Creating package…');
          return runUpsertManualTier(request);
        }, response => {
          const actual = response.tier;
          if (actual.tier_id !== request.tier_id || actual.lifecycle_source !== 'manual'
            || actual.entitlement_key !== request.entitlement_key || actual.door_id !== request.door_id
            || !response.overview.tiers.some(t => t.tier_id === actual.tier_id)) {
            throw new Error('The server returned a different package. Refresh and check the package list.');
          }
          applyResult(response, { kind: 'success', text: tier ? 'Changes saved.' : `Created ${actual.display_name}.` });
        }, err => tierError(status, err));
      };
      if (tier && policy) confirmTierChange(doc, section, submit, tier, policy, save);
      else save();
    } catch (err) { tierError(status, err); }
  }, [[SELLER_TIER_FORM_SUBMIT_ATTR, '']]);
  if (!overview.supports_manual_tier_intent) {
    submit.disabled = true;
    appendText(doc, section, 'p', 'Update your server to create or edit manual packages safely.', 'tier-invalid');
  }
};

// datetime-local names the owner's wall clock. The RPC expects epoch
// milliseconds. Reject incomplete values and times skipped by a DST change.
const customerEndTime = (input: HTMLInputElement): number | undefined => {
  if (input.validity?.badInput) throw new Error('Check the end date and time.');
  if (!input.value) return undefined;
  const date = new Date(input.value);
  const wallTime = input.value.split('T')[1];
  if (!Number.isFinite(date.getTime()) || date.getTime() < 0 || !wallTime
    || date.getHours() !== Number(wallTime.split(':')[0]) || date.getMinutes() !== Number(wallTime.split(':')[1])) {
    throw new Error('Choose a valid local date and time.');
  }
  return date.getTime();
};

interface CustomerDraft {
  tierId: string;
  tierDoor: string;
  tierKey: string;
  duration: number | null;
  source: string;
  email: string;
  send: boolean;
  end: string;
  status: string;
  door: string;
  key: string;
  advanced: boolean;
}

/** Rendered buttons have a shorter lifetime than the RPC. Even a queued
 *  event on a detached button must go through the current page's gate. */
interface CustomerAction {
  begin(): boolean;
  finish(): void;
}

const renderManualCustomerForm = (
  doc: Document,
  parent: HTMLElement,
  overview: SellerOverview,
  runIssueManualCustomer: SellerManualCustomerIssueCaller,
  draft: CustomerDraft | null,
  action: CustomerAction,
  applyResult: (response: SellerManualCustomerIssueResponse) => void,
): () => CustomerDraft | null => {
  const manualTiers = overview.tiers.filter(t => t.lifecycle_source === 'manual' && t.active);
  const first = manualTiers[0];
  const mailReady = overview.readiness.some(item => item.key === 'mail_sender' && item.state === 'ready');
  if (!first && !draft) {
    const empty = append(doc, parent, 'section', 'seller-section');
    appendText(doc, empty, 'h4', 'Set up a package first');
    appendText(doc, empty, 'p', 'Choose an active manual package before giving someone access.');
    const tiers = append(doc, empty, 'a');
    tiers.setAttribute('href', sellerListAddress('tiers').hash);
    tiers.textContent = 'Manage packages';
    return () => null;
  }
  const section = append(doc, parent, 'section', 'seller-section customer-grant');
  section.setAttribute(SELLER_CUSTOMER_FORM_ATTR, '');
  const fields = append(doc, section, 'div', 'seller-customer-form-grid');
  const source = appendCustomerField(doc, fields, 'Source customer ID', 'source_customer_id', { value: draft?.source ?? '' });
  const email = appendCustomerField(doc, fields, 'Email', 'email', { type: 'email', value: draft?.email ?? '' });
  const tierWrap = append(doc, fields, 'label', 'seller-form-field');
  appendText(doc, tierWrap, 'span', 'Package');
  const picker = append(doc, tierWrap, 'select');
  picker.setAttribute(SELLER_CUSTOMER_FORM_FIELD_ATTR, 'tier');
  const original = draft ? manualTiers.find(t => t.tier_id === draft.tierId
    && t.door_id === draft.tierDoor && t.entitlement_key === draft.tierKey
    && t.pass_duration_seconds === draft.duration) : first;
  if (!original) {
    const placeholder = append(doc, picker, 'option');
    placeholder.value = '';
    placeholder.textContent = 'Choose a package again';
    placeholder.disabled = true;
  }
  const categories = new Set(manualTiers.map(t => t.door_id));
  for (const tier of manualTiers) {
    const option = append(doc, picker, 'option');
    option.value = tier.tier_id;
    option.textContent = `${tier.display_name} · ${tier.entitlement_key}`
      + (categories.size > 1 ? ` · ${tier.door_id}` : '');
  }
  picker.value = original?.tier_id ?? '';
  const duration = append(doc, tierWrap, 'span', 'seller-form-help');
  const end = appendCustomerField(doc, fields, 'End date and time (optional)', 'current_period_end', {
    type: 'datetime-local', value: draft?.end ?? '',
    help: 'Local time. Leave blank to use the package duration.',
  });
  const hint = append(doc, section, 'p', 'customer-grant-hint');
  hint.setAttribute('role', 'status');
  const delivery = append(doc, section, 'div', 'customer-delivery-choice');
  const send = appendCustomerCheckboxField(doc, delivery, 'Email the one-off link', 'send_claim_email', draft?.send ?? false);
  // If a configured sender vanishes, require an explicit change to manual delivery.
  send.disabled = !mailReady && !send.checked;
  const deliveryHint = append(doc, delivery, 'p');
  if (!mailReady) {
    const setup = append(doc, delivery, 'a');
    setup.setAttribute('href', sellerSetupAddress('defaults').hash);
    setup.textContent = 'Set up a sender';
  }

  const advanced = append(doc, section, 'details', 'seller-advanced-settings');
  advanced.open = draft?.advanced ?? false;
  appendText(doc, advanced, 'summary', 'Advanced');
  const sourceStatus = appendCustomerField(doc, advanced, 'Source status', 'source_status', { value: draft?.status ?? '' });
  const door = appendCustomerField(doc, advanced, CATEGORY_LABEL, 'door_id', {
    value: draft?.door ?? first?.door_id ?? '',
    help: 'The package sets these values. Only change them for an unlisted package.',
  });
  const key = appendCustomerField(doc, advanced, 'The package’s key', 'entitlement_key', {
    value: draft?.key ?? first?.entitlement_key ?? '',
  });
  const footer = append(doc, section, 'div', 'seller-form-footer');
  const status = append(doc, footer, 'div', 'seller-form-status');
  status.setAttribute(SELLER_CUSTOMER_FORM_STATUS_ATTR, '');
  status.setAttribute('role', 'status');
  const tier = () => manualTiers.find(t => t.tier_id === picker.value);
  const snapshot = (): CustomerDraft | null => {
    const selected = tier();
    if (first && selected === first && !source.value && !email.value && !send.checked && !end.value
      && !sourceStatus.value && door.value === first.door_id && key.value === first.entitlement_key) return null;
    return {
      tierId: picker.value, tierDoor: selected?.door_id ?? '', tierKey: selected?.entitlement_key ?? '',
      duration: selected?.pass_duration_seconds ?? null,
      source: source.value, email: email.value, send: send.checked, end: end.value, status: sourceStatus.value,
      door: door.value, key: key.value, advanced: advanced.open,
    };
  };
  let sending = false;
  const controls = [picker, source, email, end, sourceStatus, door, key, send];
  const submit = appendButton(doc, footer, 'Give someone access', () => {
    if (submit.disabled || !action.begin()) return;
    const request = (): SellerManualCustomerIssueRequest => {
      const emailLink = !delivery.hidden && send.checked;
      if (!tier()) throw new Error('Choose an active manual package.');
      const address = optionalInputValue(email);
      if (emailLink && !mailReady) throw new Error('Set up a sender or choose manual delivery.');
      if (emailLink && !address) throw new Error('Enter an email address to send the link.');
      if (address && email.validity?.typeMismatch) throw new Error('Check the email address.');
      const periodEnd = customerEndTime(end);
      const sourceValue = optionalInputValue(sourceStatus);
      return {
        source_customer_id: requiredFieldValue(source, 'Source customer ID'),
        door_id: requiredFieldValue(door, CATEGORY_LABEL),
        entitlement_key: requiredFieldValue(key, 'The package’s key'),
        ...(address ? { email: address } : {}),
        ...(emailLink ? { send_claim_email: true } : {}),
        ...(periodEnd !== undefined ? { current_period_end: periodEnd } : {}),
        ...(sourceValue ? { source_status: sourceValue } : {}),
      };
    };
    let payload: SellerManualCustomerIssueRequest;
    try {
      payload = request();
    } catch (err) {
      action.finish();
      status.setAttribute('role', 'alert');
      status.textContent = humanizeRpcError(err);
      return;
    }
    sending = true;
    for (const field of controls) field.disabled = true;
    submit.disabled = true;
    status.setAttribute('role', 'status');
    status.textContent = 'Setting up access…';
    void Promise.resolve().then(() => runIssueManualCustomer(payload)).then(applyResult).catch(err => {
      sending = false;
      for (const field of controls) field.disabled = false;
      update();
      status.setAttribute('role', 'alert');
      status.textContent = issueErrorCopy(err);
    }).finally(action.finish);
  }, [[SELLER_CUSTOMER_FORM_SUBMIT_ATTR, '']]);

  const update = (): void => {
    const selected = tier();
    if (sending) return;
    const target = manualTiers.find(t => t.door_id === door.value.trim() && t.entitlement_key === key.value.trim());
    // The server's rule (D-443): go on with their open access, the one to this package
    // first. A closed one stays closed, and giving access makes a new one beside it.
    const theirs = overview.customers.filter(c => c.lifecycle_source === 'manual'
      && c.source_customer_id === source.value.trim() && c.door_id === door.value.trim());
    const open = theirs.filter(c => c.access_state !== 'closed');
    const existing = open.find(c => c.tier_id === target?.tier_id) ?? open[0];
    const changed = existing && target && existing.tier_id !== target.tier_id;
    duration.textContent = target?.pass_duration_seconds != null
      ? `Duration · ${formatDuration(target.pass_duration_seconds)}` : target ? 'No default end date' : 'Custom package';
    hint.textContent = !selected
      ? 'The selected package changed or is unavailable. Review the package before continuing.'
      : changed ? 'This ID already has another package. Open the customer to move them.'
      : existing ? 'This updates existing access. No new link or email will be sent.'
      : theirs.length ? 'Their earlier access is closed and stays closed. They get a new one, with a new link.' : '';
    send.disabled = !!existing || (!mailReady && !send.checked);
    delivery.hidden = !!existing;
    deliveryHint.textContent = send.checked && !mailReady ? 'The sender is unavailable. Uncheck email to deliver manually.'
      : send.checked ? 'Recued will email the customer when access is created.'
      : 'Copy and share the link yourself after creating access.';
    submit.textContent = existing ? 'Update access' : 'Give someone access';
    submit.disabled = !selected || !!changed || (!existing && send.checked && !mailReady);
  };
  picker.addEventListener('change', () => {
    const chosen = tier();
    if (!chosen) return;
    door.value = chosen.door_id;
    key.value = chosen.entitlement_key;
    update();
  });
  for (const input of [source, door, key]) input.addEventListener('input', update);
  send.addEventListener('change', update);
  update();
  return snapshot;
};

const SELLER_MESSAGE_MODAL_STYLE_MARKER = 'data-recued-seller-message-modal-styles';
let sellerConfirmModalSequence = 0;
const SELLER_MESSAGE_MODAL_STYLES = `
[${SELLER_MESSAGE_MODAL_ATTR}] {
  position: fixed;
  inset: 0;
  z-index: 160;
  display: grid;
  place-items: center;
  padding: 16px;
  background: rgba(24, 33, 36, .32);
}
[${SELLER_MESSAGE_MODAL_ATTR}] .seller-modal {
  box-sizing: border-box;
  width: min(420px, 100%);
  max-height: calc(100dvh - 32px);
  overflow-y: auto;
  overflow-wrap: anywhere;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius-lg, 14px);
  background: var(--surface);
  box-shadow: 0 24px 48px rgba(24, 33, 36, .18);
  padding: 16px;
}
[${SELLER_MESSAGE_MODAL_ATTR}] .seller-modal h4 { margin: 0 0 8px; font-size: 16px; font-weight: 600; line-height: 1.4; }
[${SELLER_MESSAGE_MODAL_ATTR}] .seller-modal-body {
  margin: 0 0 16px;
  font-size: 13px;
  line-height: 1.5;
  color: var(--fg-muted, #555);
}
[${SELLER_MESSAGE_MODAL_ATTR}] .seller-modal-footer {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
}
@media (max-width: 640px) {
  [${SELLER_MESSAGE_MODAL_ATTR}] { padding: 12px; }
  [${SELLER_MESSAGE_MODAL_ATTR}] .seller-modal { padding: 12px; max-height: calc(100dvh - 24px); }
  [${SELLER_MESSAGE_MODAL_ATTR}] .seller-modal-footer { flex-direction: column; }
  [${SELLER_MESSAGE_MODAL_ATTR}] .seller-modal-footer button { width: 100%; }
}
`;

/** D-196 — a small in-app confirm modal for the "Message customer" action. A
 *  fixed-position backdrop appended to `parent` (overlays without a body portal
 *  via injected styles); Cancel or Confirm removes it. There is no editable
 *  draft — the owner confirms a fixed action (send a fresh access link), they do
 *  not compose a message. */
const appendConfirmModal = (
  doc: Document,
  parent: HTMLElement,
  opts: {
    readonly title: string;
    readonly body: string;
    readonly confirmLabel: string;
    readonly onConfirm: () => void;
    readonly returnFocus?: HTMLElement;
  },
): void => {
  // Inject the overlay styles once (real browser only — the fake test DOM has no
  // head; the modal still renders + is drivable there, just unstyled).
  const head = doc.head as HTMLHeadElement | undefined;
  if (
    head !== undefined
    && typeof head.querySelector === 'function'
    && head.querySelector(`style[${SELLER_MESSAGE_MODAL_STYLE_MARKER}]`) === null
  ) {
    const style = doc.createElement('style');
    style.setAttribute(SELLER_MESSAGE_MODAL_STYLE_MARKER, '');
    style.textContent = SELLER_MESSAGE_MODAL_STYLES;
    head.appendChild(style);
  }
  const previouslyFocused = (doc as Document & {
    readonly activeElement?: Element | null;
  }).activeElement;
  const focusIfSupported = (element: unknown): void => {
    const focus = (element as { focus?: unknown } | null)?.focus;
    if (typeof focus === 'function') focus.call(element);
  };
  const backdrop = append(doc, parent, 'div', 'seller-modal-backdrop');
  backdrop.setAttribute(SELLER_MESSAGE_MODAL_ATTR, '');
  const dialog = append(doc, backdrop, 'div', 'seller-modal');
  const modalId = ++sellerConfirmModalSequence;
  const titleId = `recued-seller-confirm-title-${modalId}`;
  const bodyId = `recued-seller-confirm-body-${modalId}`;
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', titleId);
  dialog.setAttribute('aria-describedby', bodyId);
  dialog.tabIndex = -1;
  const title = appendText(doc, dialog, 'h4', opts.title);
  title.setAttribute('id', titleId);
  const body = appendText(doc, dialog, 'p', opts.body);
  body.setAttribute('id', bodyId);
  body.className = 'seller-modal-body';
  const footer = append(doc, dialog, 'div', 'seller-modal-footer');
  let closed = false;
  let cancelButton: HTMLButtonElement;
  let confirmButton: HTMLButtonElement;
  const close = (): void => {
    if (closed) return;
    closed = true;
    dialog.removeEventListener('keydown', onKeyDown);
    backdrop.remove();
    focusIfSupported(opts.returnFocus ?? previouslyFocused);
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== 'Tab') return;
    const activeElement = (doc as Document & {
      readonly activeElement?: Element | null;
    }).activeElement;
    if (event.shiftKey && (activeElement === cancelButton || activeElement === dialog)) {
      event.preventDefault();
      confirmButton.focus();
    } else if (!event.shiftKey && activeElement === confirmButton) {
      event.preventDefault();
      cancelButton.focus();
    }
  };
  cancelButton = appendButton(
    doc,
    footer,
    'Cancel',
    close,
    [[SELLER_MESSAGE_MODAL_CANCEL_ATTR, '']],
  );
  confirmButton = appendButton(
    doc,
    footer,
    opts.confirmLabel,
    () => {
      close();
      opts.onConfirm();
    },
    [[SELLER_MESSAGE_MODAL_CONFIRM_ATTR, '']],
  );
  dialog.addEventListener('keydown', onKeyDown);
  focusIfSupported(cancelButton);
};

const renderManualCustomerLifecycleControls = (
  doc: Document,
  parent: HTMLElement,
  overview: SellerOverview,
  callers: {
    readonly runExtendManualCustomer?: SellerManualCustomerExtendCaller;
    readonly runSwapManualCustomerTier?: SellerManualCustomerSwapTierCaller;
    readonly runCloseManualCustomer?: SellerManualCustomerCloseCaller;
    readonly runReissueManualCustomerToken?: SellerManualCustomerReissueTokenCaller;
    readonly runReapplyManualTier?: SellerManualTierReapplyCaller;
  },
  formMessage: SellerFormMessage | null,
  work: CustomerAction,
  applyResult: (
    response: SellerManualCustomerLifecycleResponse,
    message: SellerFormMessage,
  ) => void,
): void => {
  const manualCustomers = overview.customers.filter((customer) =>
    customer.lifecycle_source === 'manual');
  const openManualCustomers = manualCustomers.filter((customer) =>
    customer.access_state !== 'closed');
  // A new link is the seller's to send to anyone. The rest a provider decides for its own customers.
  const openCustomers = overview.customers.filter((customer) => customer.access_state !== 'closed');
  const person = overview.customers[0];
  if (person === undefined) return;
  if (
    callers.runExtendManualCustomer === undefined
    && callers.runSwapManualCustomerTier === undefined
    && callers.runCloseManualCustomer === undefined
    && callers.runReissueManualCustomerToken === undefined
    && callers.runReapplyManualTier === undefined
  ) {
    return;
  }

  const activeManualTiers = overview.tiers.filter((tier) =>
    tier.lifecycle_source === 'manual' && tier.active);
  const openCustomerOptions = openManualCustomers.map((customer) => [
    customer.customer_id,
    `${customer.source_customer_id} (${customer.door_id})`,
  ] as const);
  const tierOptionsForCustomer = (
    customer_id: string,
  ): ReadonlyArray<readonly [string, string]> => {
    const customer = openManualCustomers.find((row) => row.customer_id === customer_id);
    if (customer === undefined) return [];
    return activeManualTiers
      .filter((tier) => tier.door_id === customer.door_id)
      .map((tier) => [
        tier.entitlement_key,
        `${tier.display_name} (${tier.entitlement_key})`,
      ] as const);
  };
  const swapCustomerOptions = openManualCustomers
    .filter((customer) => tierOptionsForCustomer(customer.customer_id).length > 0)
    .map((customer) => [
      customer.customer_id,
      `${customer.source_customer_id} (${customer.door_id})`,
    ] as const);
  const canExtend = callers.runExtendManualCustomer !== undefined
    && openCustomerOptions.length > 0;
  const canSwap = callers.runSwapManualCustomerTier !== undefined
    && swapCustomerOptions.length > 0;
  const canClose = callers.runCloseManualCustomer !== undefined && openCustomerOptions.length > 0;
  const linkCustomerOptions = openCustomers.map((customer) => [
    customer.customer_id,
    `${customer.source_customer_id} (${customer.door_id})`,
  ] as const);
  const canReissue = callers.runReissueManualCustomerToken !== undefined
    && linkCustomerOptions.length > 0;
  // "Message customer" rides the reissue caller (re-mint + email); it needs a
  // send-capable mail sender to actually deliver.
  const canMessage = canReissue;
  const claimEmailReady = overview.readiness.some(
    (item) => item.key === 'mail_sender' && item.state === 'ready',
  );
  const canReapply = callers.runReapplyManualTier !== undefined
    && openCustomerOptions.length > 0;
  if (!canExtend && !canSwap && !canClose && !canReissue && !canReapply) {
    if (formMessage) {
      const result = appendText(doc, parent, 'p', formMessage.text, 'seller-form-status');
      result.setAttribute(SELLER_CUSTOMER_LIFECYCLE_STATUS_ATTR, '');
      result.setAttribute('role', 'status');
    }
    return;
  }

  const section = append(doc, parent, 'section', 'seller-section');
  section.setAttribute(SELLER_CUSTOMER_LIFECYCLE_FORM_ATTR, '');
  appendText(doc, section, 'h4', 'Look after someone’s access');
  const currentTier = overview.tiers.find(t => t.tier_id === person.tier_id);
  const packageName = currentTier ? `${currentTier.display_name} · ${currentTier.entitlement_key}` : person.tier_id;
  const identity = [person.email, person.source_customer_id, titleCase(person.lifecycle_source), packageName]
    .filter(Boolean).join(' · ');
  const status = append(doc, section, 'div', 'seller-form-status');
  status.setAttribute(SELLER_CUSTOMER_LIFECYCLE_STATUS_ATTR, '');
  if (formMessage !== null) {
    status.textContent = formMessage.text;
    status.setAttribute('data-kind', formMessage.kind);
    if (formMessage.kind === 'error') status.setAttribute('role', 'alert');
  }

  const buttons: HTMLButtonElement[] = [];
  let pending = false;
  const setPending = (value: boolean): void => {
    pending = value;
    for (const button of buttons) button.disabled = value;
  };
  const runAction = <TResponse extends SellerManualCustomerLifecycleResponse>(
    workingText: string,
    successText: string | ((response: TResponse) => string),
    makeRequest: () => Promise<TResponse> | TResponse,
  ): void => {
    if (pending || !work.begin()) return;
    setPending(true);
    status.removeAttribute('role');
    status.removeAttribute('data-kind');
    status.textContent = workingText;
    void Promise.resolve()
      .then(makeRequest)
      .then((response) => {
        const text = typeof successText === 'function'
          ? successText(response)
          : successText;
        applyResult(response, { kind: 'success', text });
      })
      .catch((err) => {
        status.setAttribute('role', 'alert');
        status.setAttribute('data-kind', 'error');
        status.textContent = humanizeRpcError(err);
      })
      .finally(() => {
        work.finish();
        setPending(false);
      });
  };

  if (canExtend) {
    const action = append(doc, section, 'details', 'seller-lifecycle-action');
    appendText(doc, action, 'summary', 'Extend');
    const fields = append(doc, action, 'div', 'seller-customer-lifecycle-grid');
    const customerId = withAccessibleName(appendLifecycleSelect(
      doc,
      fields,
      'Customer',
      'extend.customer_id',
      openCustomerOptions,
    ), 'Who to give longer');
    const email = withAccessibleName(appendLifecycleField(
      doc,
      fields,
      'Email',
      'extend.email',
      { type: 'email' },
    ), 'Extension email');
    const currentPeriodEnd = withAccessibleName(appendLifecycleField(
      doc,
      fields,
      'End date and time (local)',
      'extend.current_period_end',
      { type: 'datetime-local' },
    ), 'New end time');
    const sourceStatus = withAccessibleName(appendLifecycleField(
      doc,
      fields,
      'Source status',
      'extend.source_status',
    ), 'Extension source status');
    const footer = append(doc, action, 'div', 'seller-form-footer');
    const button = appendButton(
      doc,
      footer,
      'Extend',
      () => runAction(
        'Giving them longer…',
        'Their access now lasts longer.',
        () => {
          const emailValue = optionalInputValue(email);
          const periodEnd = customerEndTime(currentPeriodEnd);
          const sourceStatusValue = optionalInputValue(sourceStatus);
          return callers.runExtendManualCustomer!({
            customer_id: requiredFieldValue(customerId, 'Customer'),
            ...(emailValue !== undefined ? { email: emailValue } : {}),
            ...(periodEnd !== undefined ? { current_period_end: periodEnd } : {}),
            ...(sourceStatusValue !== undefined
              ? { source_status: sourceStatusValue }
              : {}),
          });
        },
      ),
      [[SELLER_CUSTOMER_LIFECYCLE_SUBMIT_ATTR, 'extend']],
    );
    buttons.push(button);
  }

  if (canSwap) {
    const action = append(doc, section, 'details', 'seller-lifecycle-action');
    appendText(doc, action, 'summary', 'Move to another package');
    // D-196 micro-call — a swap RE-STAMPS the customer's contract from the new
    // tier's template (`swapCustomerTier` → `stampCustomerContract`), which resets
    // any per-customer grant edits made in #contracts. That is correct on a tier
    // move — the customer is on a different plan now (owner, D-297: "hand edits
    // wiping make sense") — but it is silent, and the edits are not recoverable
    // from this screen. Of this panel's actions only swap re-stamps: Extend does
    // not, and Reissue token / Message customer carry the agreement to the new
    // key (D-297). Say so before the click.
    appendText(
      doc,
      action,
      'p',
      'Moving them re-issues their contract from the new package. '
        + 'Anything you changed just for them, under Contracts, goes back to the '
        + 'package’s own wording. Only moving does this. Giving them longer does not.',
      'seller-table-detail',
    ).setAttribute(SELLER_SWAP_RESTAMP_HINT_ATTR, '');
    const fields = append(doc, action, 'div', 'seller-customer-lifecycle-grid');
    const customerId = withAccessibleName(appendLifecycleSelect(
      doc,
      fields,
      'Customer',
      'swap.customer_id',
      swapCustomerOptions,
    ), 'Who to move');
    const entitlementKey = withAccessibleName(appendLifecycleSelect(
      doc,
      fields,
      'Entitlement',
      'swap.entitlement_key',
      tierOptionsForCustomer(customerId.value),
    ), 'Swap what it unlocks');
    customerId.addEventListener('change', () => {
      clearChildren(entitlementKey);
      for (const [value, label] of tierOptionsForCustomer(customerId.value)) {
        appendOption(doc, entitlementKey, value, label);
      }
      entitlementKey.value = entitlementKey.children[0]
        ? (entitlementKey.children[0] as HTMLOptionElement).value
        : '';
    });
    const currentPeriodEnd = withAccessibleName(appendLifecycleField(
      doc,
      fields,
      'End date and time (local)',
      'swap.current_period_end',
      { type: 'datetime-local' },
    ), 'New end time');
    const sourceStatus = withAccessibleName(appendLifecycleField(
      doc,
      fields,
      'Source status',
      'swap.source_status',
    ), 'Swap source status');
    const footer = append(doc, action, 'div', 'seller-form-footer');
    const button = appendButton(
      doc,
      footer,
      'Move to another package',
      () => runAction(
        'Moving them…',
        'They are on the new package.',
        () => {
          const periodEnd = customerEndTime(currentPeriodEnd);
          const sourceStatusValue = optionalInputValue(sourceStatus);
          return callers.runSwapManualCustomerTier!({
            customer_id: requiredFieldValue(customerId, 'Customer'),
            entitlement_key: requiredFieldValue(entitlementKey, 'Entitlement'),
            ...(periodEnd !== undefined ? { current_period_end: periodEnd } : {}),
            ...(sourceStatusValue !== undefined
              ? { source_status: sourceStatusValue }
              : {}),
          });
        },
      ),
      [[SELLER_CUSTOMER_LIFECYCLE_SUBMIT_ATTR, 'swap']],
    );
    buttons.push(button);
  }

  if (canClose) {
    const action = append(doc, section, 'details', 'seller-lifecycle-action');
    appendText(doc, action, 'summary', 'Close');
    const fields = append(doc, action, 'div', 'seller-customer-lifecycle-grid');
    const customerId = withAccessibleName(appendLifecycleSelect(
      doc,
      fields,
      'Customer',
      'close.customer_id',
      openCustomerOptions,
    ), 'Customer to close');
    const reason = withAccessibleName(appendLifecycleSelect(
      doc,
      fields,
      'Reason',
      'close.reason',
      SELLER_CUSTOMER_CLOSE_REASONS.map((value) => [
        value,
        titleCase(value),
      ] as const),
    ), 'Close reason');
    reason.value = 'seller_manual';
    const sourceStatus = withAccessibleName(appendLifecycleField(
      doc,
      fields,
      'Source status',
      'close.source_status',
    ), 'Close source status');
    appendText(doc, action, 'strong', identity);
    appendText(doc, action, 'p', 'Closing access revokes this customer’s contract and token.', 'seller-form-intro');
    const footer = append(doc, action, 'div', 'seller-form-footer');
    const button = appendButton(
      doc,
      footer,
      'Close access',
      () => runAction(
        'Closing customer.',
        'Customer closed.',
        () => {
          const sourceStatusValue = optionalInputValue(sourceStatus);
          return callers.runCloseManualCustomer!({
            customer_id: requiredFieldValue(customerId, 'Customer'),
            reason: requiredFieldValue(
              reason,
              'Reason',
            ) as SellerCustomerCloseReason,
            ...(sourceStatusValue !== undefined
              ? { source_status: sourceStatusValue }
              : {}),
          });
        },
      ),
      [[SELLER_CUSTOMER_LIFECYCLE_SUBMIT_ATTR, 'close']],
    );
    buttons.push(button);
  }

  if (canReissue) {
    const action = append(doc, section, 'details', 'seller-lifecycle-action');
    appendText(doc, action, 'summary', 'Reissue token');
    const fields = append(doc, action, 'div', 'seller-customer-lifecycle-grid');
    const customerId = withAccessibleName(appendLifecycleSelect(
      doc,
      fields,
      'Customer',
      'reissue.customer_id',
      linkCustomerOptions,
    ), 'Customer to reissue');
    appendText(doc, action, 'strong', identity);
    appendText(doc, action, 'p', 'The current token will stop working. Share the replacement link privately.', 'seller-form-intro');
    const footer = append(doc, action, 'div', 'seller-form-footer');
    const button = appendButton(
      doc,
      footer,
      'Reissue token',
      () => runAction(
        'Reissuing token.',
        'Token replaced.',
        () => callers.runReissueManualCustomerToken!({
          customer_id: requiredFieldValue(customerId, 'Customer'),
        }),
      ),
      [[SELLER_CUSTOMER_LIFECYCLE_SUBMIT_ATTR, 'reissue']],
    );
    buttons.push(button);
  }

  if (canMessage) {
    const action = append(doc, section, 'details', 'seller-lifecycle-action');
    appendText(doc, action, 'summary', 'Message customer');
    appendText(
      doc,
      action,
      'p',
      'Email the customer a fresh one-time access link from your seller mail '
        + 'sender — no leaving Recued and no retyping their address.',
    ).className = 'seller-form-intro';
    const fields = append(doc, action, 'div', 'seller-customer-lifecycle-grid');
    const customerId = withAccessibleName(appendLifecycleSelect(
      doc,
      fields,
      'Customer',
      'message.customer_id',
      linkCustomerOptions,
    ), 'Customer to message');
    const footer = append(doc, action, 'div', 'seller-form-footer');
    if (!claimEmailReady) {
      appendText(
        doc,
        footer,
        'div',
        'Set up a mailbox that can send, in Seller settings, before you message a customer.',
      ).className = 'seller-form-hint';
    }
    const button = appendButton(
      doc,
      footer,
      'Message customer',
      () => {
        if (pending) return;
        const id = requiredFieldValue(customerId, 'Customer');
        const customer = openCustomers.find((row) => row.customer_id === id);
        const email = customer?.email ?? null;
        if (email === null || email.length === 0) {
          status.setAttribute('role', 'alert');
          status.setAttribute('data-kind', 'error');
          status.textContent =
            'This customer has no email on file. Choose Reissue token, then send them the link yourself.';
          return;
        }
        appendConfirmModal(doc, parent, {
          title: 'Message customer',
          body:
            `Email a fresh one-time access link to ${email} from your seller `
            + 'sender. This replaces any earlier link, and the token they use now stops working.',
          confirmLabel: 'Confirm & send',
          onConfirm: () =>
            runAction(
              'Emailing the access link.',
              'Token replaced.',
              () =>
                callers.runReissueManualCustomerToken!({
                  customer_id: id,
                  send_claim_email: true,
                }),
            ),
        });
      },
      [[SELLER_CUSTOMER_LIFECYCLE_SUBMIT_ATTR, 'message']],
    );
    if (claimEmailReady) {
      buttons.push(button);
    } else {
      button.disabled = true;
    }
  }

  if (canReapply) {
    // D-309 — the one-customer re-apply. Previewed first, in place: the page's
    // re-render would rebuild the form, and a Re-apply after it could reach a
    // different customer than the one just previewed. A choice changed after the
    // preview asks for a new one.
    const action = append(doc, section, 'details', 'seller-lifecycle-action');
    appendText(doc, action, 'summary', 'Re-apply their package');
    appendText(
      doc,
      action,
      'p',
      'Give them what their package gives now. Preview it first: nothing changes until '
        + 'you press Re-apply.',
      'seller-form-intro',
    );
    const fields = append(doc, action, 'div', 'seller-customer-lifecycle-grid');
    const customerId = withAccessibleName(appendLifecycleSelect(
      doc,
      fields,
      'Customer',
      'reapply.customer_id',
      openCustomerOptions,
    ), 'Who to re-apply their package to');
    const checks = append(doc, action, 'div', 'seller-form-checks');
    const permissions = appendReapplyCheckbox(
      doc, checks, 'Its permissions', 'reapply.permissions', SELLER_CUSTOMER_LIFECYCLE_FIELD_ATTR,
    );
    const length = appendReapplyCheckbox(
      doc, checks, 'Its length', 'reapply.length', SELLER_CUSTOMER_LIFECYCLE_FIELD_ATTR,
    );
    const previewLine = appendText(doc, action, 'p', '', 'seller-table-detail');
    previewLine.setAttribute(SELLER_CUSTOMER_REAPPLY_PREVIEW_ATTR, '');
    const footer = append(doc, action, 'div', 'seller-form-footer');
    let previewedKey: string | null = null;
    const choices = () => {
      const id = requiredFieldValue(customerId, 'Customer');
      const customer = openManualCustomers.find((row) => row.customer_id === id);
      if (customer === undefined) throw new Error('Pick a customer who is still active.');
      return {
        tier_id: customer.tier_id,
        apply: { permissions: permissions.checked, length: length.checked },
        who: 'picked' as const,
        customer_ids: [customer.customer_id],
      };
    };
    const say = (text: string, kind?: 'success' | 'error'): void => {
      status.removeAttribute('role');
      status.removeAttribute('data-kind');
      status.textContent = text;
      if (kind !== undefined) status.setAttribute('data-kind', kind);
      if (kind === 'error') status.setAttribute('role', 'alert');
    };
    appendButton(doc, footer, 'Preview', () => {
      if (pending) return;
      void Promise.resolve()
        .then(() => {
          const current = choices();
          if (!current.apply.permissions && !current.apply.length) {
            throw new Error('Choose its permissions, its length, or both.');
          }
          say('Previewing…');
          return callers.runReapplyManualTier!({ ...current, preview: true })
            .then((response) => ({ current, response }));
        })
        .then(({ current, response }) => {
          const row = response.customers.find((c) => c.customer_id === current.customer_ids[0]);
          if (row === undefined) throw new Error('That customer is no longer on the package.');
          previewedKey = JSON.stringify(current);
          previewLine.textContent = [
            ...(current.apply.length
              ? [`Current end: ${formatEndDate(row.end_before)}. After re-applying: ${formatEndAfter(row, response)}.`]
              : []),
            ...(current.apply.length && row.changed_by_hand.end_date
              ? ['Someone set their end date by hand; this replaces it.']
              : []),
            ...(current.apply.permissions
              ? [row.changed_by_hand.permissions
                ? 'Their permissions were changed by hand; they go back to the package’s own.'
                : 'Their permissions are already the package’s.']
              : []),
          ].join(' ');
          reapply.disabled = false;
          say('Preview ready. Press Re-apply to make the change.');
        })
        .catch((err) => say(reapplyErrorCopy(err), 'error'));
    }, [[SELLER_CUSTOMER_LIFECYCLE_SUBMIT_ATTR, 'reapply.preview']]);
    const reapply = appendButton(
      doc,
      footer,
      'Re-apply',
      () => {
        let current: ReturnType<typeof choices>;
        try {
          current = choices();
        } catch (err) {
          say(humanizeRpcError(err), 'error');
          return;
        }
        if (previewedKey === null || previewedKey !== JSON.stringify(current)) {
          say('Preview it first, so you can see what changes.', 'error');
          return;
        }
        runAction(
          'Re-applying their package…',
          'Their package is re-applied.',
          () => callers.runReapplyManualTier!({ ...current, preview: false }),
        );
      },
      [[SELLER_CUSTOMER_LIFECYCLE_SUBMIT_ATTR, 'reapply']],
    );
    reapply.disabled = true;
    const invalidate = (): void => {
      if (previewedKey === null) return;
      previewedKey = null;
      previewLine.textContent = '';
      reapply.disabled = true;
    };
    for (const control of [customerId, permissions, length]) {
      control.addEventListener('change', invalidate);
    }
  }
};

const renderCustomers = (
  doc: Document,
  parent: HTMLElement,
  customers: readonly SellerCustomer[],
  tiers: readonly SellerTier[],
  linkRows = false,
): void => {
  if (!customers.length) {
    const empty = append(doc, parent, 'section', 'seller-section');
    appendText(doc, empty, 'h4', 'No customers yet.');
    appendText(doc, empty, 'p', 'Customers appear here when they receive access.');
    return;
  }
  const rows = append(doc, parent, 'div', 'customer-rows');
  if (linkRows) {
    rows.setAttribute('role', 'list');
    rows.setAttribute('aria-label', 'Customers');
  }
  for (const customer of customers) {
    const row = append(doc, rows, 'article', 'customer-row');
    row.setAttribute(SELLER_CUSTOMER_ROW_ATTR, customer.customer_id);
    if (linkRows) row.setAttribute('role', 'listitem');
    const identity = append(doc, row, 'div', 'customer-identity');
    if (linkRows) {
      const link = append(doc, identity, 'a');
      link.setAttribute('href', sellerDetailAddress('customers', customer.customer_id).hash);
      link.setAttribute(SELLER_COLLECTION_ITEM_LINK_ATTR, customer.customer_id);
      link.setAttribute('aria-label', `Preview customer ${customer.email ? customer.email + ' · ' : ''}${customer.customer_id} (${customer.source_customer_id}); press Enter to open`);
      link.textContent = customer.email || customer.source_customer_id;
    } else {
      appendText(doc, identity, 'strong', customer.source_customer_id);
    }
    const source = titleCase(customer.lifecycle_source);
    appendText(doc, identity, 'span', linkRows && customer.email
      ? `${source} · ${customer.source_customer_id}` : source, 'customer-meta');
    const state = appendText(doc, row, 'span', titleCase(customer.access_state), 'customer-state');
    state.setAttribute('data-state', customer.access_state);
    const tier = tiers.find(t => t.tier_id === customer.tier_id);
    const terms = append(doc, row, 'div', 'customer-terms');
    appendText(doc, terms, 'strong', tier ? `${tier.display_name} · ${tier.entitlement_key}` : customer.tier_id);
    appendText(doc, terms, 'span', customer.current_period_end === null ? 'No end date'
      : `Ends ${formatClientDateTime(customer.current_period_end, { includeSeconds: false })}`, 'customer-meta');
    const details = append(doc, row, 'details', 'customer-facts');
    appendText(doc, details, 'summary', 'Contract and credentials');
    const facts = append(doc, details, 'dl');
    const fact = (name: string, value: string): void => {
      appendText(doc, facts, 'dt', name);
      appendText(doc, facts, 'dd', value);
    };
    fact('Customer ID', customer.customer_id);
    fact('Category', customer.door_id);
    fact('Tier ID', customer.tier_id);
    if (customer.external_subscription_id) fact('Subscription', customer.external_subscription_id);
    fact('Source status', formatOptional(customer.source_status));
    fact('Grace until', formatTimestamp(customer.grace_until));
    appendText(doc, facts, 'dt', 'Contract');
    // A customer contract is managed here, never through the template editor.
    appendContractId(doc, append(doc, facts, 'dd'), customer.contract_id);
    fact('Credentials', customer.inbound_token_id || customer.mcp_token_id ? 'Issued' : 'Not issued');
    fact('Access link emailed', customer.claim_email_sent_at === null
      ? 'Not by Recued' : formatTimestamp(customer.claim_email_sent_at));
    if (customer.inbound_token_id) fact('Inbound token ID', customer.inbound_token_id);
    if (customer.mcp_token_id) fact('MCP token ID', customer.mcp_token_id);
    if (!linkRows && customer.lifecycle_source !== 'manual') {
      appendText(doc, row, 'p', `${source} decides how long this customer has access.`, 'customer-meta');
    }
  }
};

const usagePreview = (entry: UsageRecord) => {
  const { row, tier } = entry;
  const balance = usageBalance(entry, Date.now());
  const facts: ListPreviewFact[] = [
    { label: 'Kind', value: usageKindLabel(row.usage_kind) },
    { label: 'Period', value: entry.period },
    { label: 'Units', value: usageCount(row.units) },
  ];
  if (tier) facts.push({ label: 'Current package', value: tier.display_name });
  if (balance.state === 'current') {
    facts.push({ label: 'Allowance', value: `${balance.amount} used · ${balance.badge}` });
    facts.push({ label: 'Period end', value: balance.note });
    if (balance.rate !== undefined) facts.push({ label: 'Rate limit', value: `${usageCount(balance.rate)} per minute` });
  } else {
    facts.push({ label: 'Allowance', value: balance.note });
  }
  facts.push({ label: 'Reported tokens', value: usageCount(row.tokens_total) });
  facts.push({ label: 'Contract', value: row.contract_id });
  return { id: entry.id, title: entry.name, eyebrow: 'Usage record', facts, primaryLabel: 'Open usage record' };
};

const renderUsageList = (
  doc: Document, parent: HTMLElement, rows: readonly UsageRecord[], remember: (id: string) => void,
): ((now: number) => void) => {
  const list = append(doc, parent, 'div', 'usage-rows');
  const updates = rows.map(entry => {
    const { id, row, customer, tier } = entry;
    const kind = usageKindLabel(row.usage_kind);
    const article = append(doc, list, 'article', 'usage-row');
    article.setAttribute(SELLER_USAGE_ROW_ATTR, id);
    const href = sellerDetailAddress('usage', id).hash;
    const link = append(doc, article, 'a', 'usage-preview');
    link.setAttribute('href', href);
    link.setAttribute(SELLER_COLLECTION_ITEM_LINK_ATTR, id);
    appendText(doc, link, 'strong', entry.name, 'usage-name');
    const badge = append(doc, link, 'span', 'usage-badge');
    const count = append(doc, link, 'strong', 'usage-count');
    appendText(doc, link, 'span', entry.period, 'usage-period');
    const footer = append(doc, article, 'div', 'usage-foot');
    const meta = [tier && `Now on ${tier.display_name}`, customer && row.contract_id].filter(Boolean);
    appendText(doc, footer, 'span', meta.join(' · ') || 'Customer unavailable');
    const open = append(doc, footer, 'a', 'usage-open');
    open.setAttribute('href', href);
    open.textContent = 'Open record';
    open.setAttribute('aria-label', `Open record for ${entry.name}, ${kind}, ${entry.period}, ${row.contract_id}`);
    open.addEventListener('click', () => remember(id));

    return (now: number): void => {
      const balance = usageBalance(entry, now);
      badge.textContent = balance.badge;
      badge.setAttribute('data-state', balance.spent ? 'spent' : balance.state);
      count.textContent = `${kind} · ${balance.amount} used`;
      const identity = customer ? `${entry.name}, ${row.contract_id}` : row.contract_id;
      link.setAttribute('aria-label',
        `Preview ${kind} for ${identity}, ${entry.period}, ${balance.amount} used, ${balance.badge}. Press Enter to open`);
    };
  });
  const update = (now: number): void => updates.forEach(paint => paint(now));
  update(Date.now());
  return update;
};

const renderUsageDetail = (
  doc: Document, parent: HTMLElement, entry: UsageRecord,
): ((now: number) => void) => {
  const { id, row, tier, customer } = entry;
  const counter = append(doc, parent, 'section', 'usage-counter');
  counter.setAttribute(SELLER_USAGE_ROW_ATTR, id);
  appendText(doc, counter, 'h3', usageKindLabel(row.usage_kind));
  appendText(doc, counter, 'span', entry.period, 'usage-period');
  const display = append(doc, counter, 'div', 'usage-display');
  const update = (now: number): void => {
    const balance = usageBalance(entry, now);
    clearChildren(display);
    const total = append(doc, display, 'div', 'usage-total');
    appendText(doc, total, 'strong', `${balance.amount} used`);
    const badge = appendText(doc, total, 'span', balance.badge, 'usage-badge');
    badge.setAttribute('data-state', balance.spent ? 'spent' : balance.state);
    if (balance.limit !== undefined && balance.limit > 0) {
      const progress = append(doc, display, 'progress');
      progress.max = balance.limit;
      progress.value = Math.min(row.units, balance.limit);
      progress.setAttribute('aria-label', `${usageKindLabel(row.usage_kind)} used`);
    }
    appendText(doc, display, 'span', balance.note, 'usage-note');
    if (balance.reset !== undefined) {
      const local = formatClientDateTime(balance.reset, { includeSeconds: false });
      appendText(doc, display, 'span', `Local time · ${local}`, 'usage-note');
    }
    if (balance.rate !== undefined) {
      appendText(doc, display, 'span', `Rate limit · ${usageCount(balance.rate)} per minute`, 'usage-note');
    }
  };
  update(Date.now());

  const related = append(doc, parent, 'div', 'usage-related');
  if (customer) {
    const link = append(doc, related, 'a');
    link.setAttribute('href', sellerDetailAddress('customers', customer.customer_id).hash);
    link.textContent = 'View customer';
  }
  if (tier) {
    const link = append(doc, related, 'a');
    link.setAttribute('href', sellerDetailAddress('tiers', tier.tier_id).hash);
    link.textContent = `Current package · ${tier.display_name}`;
  }
  const reports = append(doc, parent, 'section', 'usage-reports');
  appendText(doc, reports, 'h3', 'Provider usage');
  if ([row.tokens_input, row.tokens_output, row.tokens_total, row.provider_calls].every(n => n === undefined)) {
    appendText(doc, reports, 'p', 'Not measured for this period.', 'usage-note');
  } else {
    const facts = append(doc, reports, 'dl');
    for (const { label, value } of usageMeasurements(row)) {
      const item = append(doc, facts, 'div');
      appendText(doc, item, 'dt', label);
      appendText(doc, item, 'dd', value);
    }
    appendText(doc, reports, 'p', 'Reported tokens do not count toward the allowance.', 'usage-note');
  }
  const meta = append(doc, parent, 'div', 'usage-note');
  appendText(doc, meta, 'div', `Contract · ${row.contract_id}`);
  appendText(doc, meta, 'div', `Updated ${formatTimestamp(row.updated_at)}`);
  return update;
};

/** What one item of each list is called, as the owner reads it. */
const SELLER_ITEM_NOUN: Readonly<Record<SellerCollectionSubpage, string>> = {
  offers: 'offer',
  orders: 'order',
  tiers: 'package',
  customers: 'customer',
  usage: 'usage record',
};

/** Who is on a package, by whether they still have access. */
const formatPackageCustomers = (overview: SellerOverview, tierId: string): string => {
  const states = overview.customers
    .filter((customer) => customer.tier_id === tierId)
    .map((customer) => customer.access_state);
  if (states.length === 0) return 'None yet';
  return ([['active', 'active'], ['grace', 'in grace'], ['closed', 'closed']] as const)
    .map(([state, word]) => [states.filter((s) => s === state).length, word] as const)
    .filter(([count]) => count > 0)
    .map(([count, word]) => `${count} ${word}`)
    .join(', ');
};

/** A list row's preview: the item itself, as a list, then one button that opens
 *  it. The owner (2026-09-24): "for a review to make sense it should be [list of
 *  tier item] [confirm]". The preview had said "Review this tiers item before you
 *  open everything about it" over three facts about the LIST (its name, the
 *  record's id, the page number). There was nothing to review, so the drawer was
 *  one more click on the way to the record.
 *
 *  Each fact is the item's own, in the words and formats of its list row. The
 *  drawer shows whole values where a cell shortens them (a handle, an origin). */
const sellerItemFacts = (
  subpage: Exclude<SellerCollectionSubpage, 'usage'>,
  itemId: string,
  overview: SellerOverview,
  orders: readonly SellerOrder[] | null,
): readonly ListPreviewFact[] => {
  const idFact = { label: 'ID', value: itemId };
  switch (subpage) {
    case 'tiers': {
      const tier = overview.tiers.find((row) => row.tier_id === itemId);
      if (tier === undefined) return [idFact];
      return [
        { label: 'Customers', value: formatPackageCustomers(overview, tier.tier_id) },
        { label: 'Pass', value: formatDuration(tier.pass_duration_seconds) },
        { label: 'How much they may use', value: formatUsagePolicy(tier.usage_policy_json) },
        { label: 'Source', value: titleCase(tier.lifecycle_source) },
        { label: 'Active', value: formatBool(tier.active) },
        { label: 'Status updates', value: formatBool(tier.customer_status_enabled_default) },
        { label: CATEGORY_LABEL, value: tier.door_id },
        { label: 'Entitlement', value: tier.entitlement_key },
        { label: 'Template', value: tier.template_contract_id },
        idFact,
      ];
    }
    case 'customers': {
      const customer = overview.customers.find((row) => row.customer_id === itemId);
      if (customer === undefined) return [idFact];
      const tier = overview.tiers.find((row) => row.tier_id === customer.tier_id);
      return [
        { label: 'Package', value: tier?.display_name ?? customer.tier_id },
        { label: 'Access', value: titleCase(customer.access_state) },
        { label: 'Period end', value: formatEndDate(customer.current_period_end) },
        { label: 'Grace until', value: formatTimestamp(customer.grace_until) },
        { label: 'Email', value: formatOptional(customer.email) },
        { label: 'Status', value: formatOptional(customer.source_status) },
        { label: 'Source', value: titleCase(customer.lifecycle_source) },
        { label: 'Contract', value: customer.contract_id },
        {
          label: 'Credentials',
          value: customer.inbound_token_id || customer.mcp_token_id ? 'Issued' : 'Not issued',
        },
        idFact,
      ];
    }
    case 'offers': {
      const offer = (overview.offers ?? []).find((row) => row.offer_id === itemId);
      if (offer === undefined) return [idFact];
      return [
        { label: 'Price', value: formatSellerOfferPrice(offer) },
        { label: 'State', value: offer.state },
        { label: 'Public forms', value: checkoutHint(offer) },
        { label: 'Checkout link', value: offer.checkout_url ?? 'Not set' },
        ...(offer.description.length > 0 ? [{ label: 'About', value: offer.description }] : []),
        {
          label: 'Definition',
          value: offer.created_by_recipe_id ?? 'Recued did not note who made it',
        },
        { label: 'Fulfillment', value: offer.fulfillment_recipe_id ?? 'Not linked' },
        idFact,
      ];
    }
    case 'orders': {
      const order = orders?.find((row) => row.order_key === itemId);
      if (order === undefined) return [idFact];
      const guidance = orderGuidance(order);
      return [
        { label: 'Status', value: orderStatus(order) },
        { label: 'Amount', value: formatOrderAmount(order.amount_minor, order.currency) },
        { label: 'Customer', value: order.customer_id ? orderCustomerLabel(order, orderCustomer(order, overview)) : 'Not set' },
        ...(guidance ? [{ label: 'Next step', value: guidance }] : []),
        { label: 'Phase', value: order.phase },
        ...(order.customer_id ? [{ label: 'Customer ID', value: order.customer_id }] : []),
        { label: 'Provider', value: formatOptional(order.provider) },
        { label: 'Artifact', value: formatOrderArtifact(order.artifact_hash) },
        { label: 'Error', value: formatOptional(order.error_code) },
        { label: 'Updated', value: formatTimestamp(order.updated_at) },
        { label: 'Handle', value: order.order_handle },
        { label: 'Origin', value: `${titleCase(order.origin_kind)} · ${order.origin_ref}` },
      ];
    }
  }
};

/** One anchor per "new" screen a list offers. Only the screens the paired
 *  server can serve are shown: a link to a form whose rpc is unwired would
 *  land on an "unavailable" notice. */
const renderListToolbar = (
  doc: Document,
  parent: HTMLElement,
  links: ReadonlyArray<{ readonly key: string; readonly label: string; readonly hash: string }>,
): void => {
  if (links.length === 0) return;
  const toolbar = append(doc, parent, 'nav', 'seller-list-toolbar');
  toolbar.setAttribute(SELLER_LIST_TOOLBAR_ATTR, '');
  toolbar.setAttribute('aria-label', 'Create');
  for (const entry of links) {
    const link = doc.createElement('a');
    link.setAttribute('href', entry.hash);
    link.setAttribute(SELLER_CREATE_LINK_ATTR, entry.key);
    link.textContent = entry.label;
    toolbar.appendChild(link);
  }
};

/** A record's screens as a tab strip of REAL addresses: each tab is a hash,
 *  so Back, reload, and a pasted link all keep the tab. */
const renderDetailTabs = (
  doc: Document,
  parent: HTMLElement,
  tabs: ReadonlyArray<{
    readonly key: string;
    readonly label: string;
    readonly hash: string;
    readonly current: boolean;
  }>,
): void => {
  const strip = append(doc, parent, 'nav', 'seller-detail-tabs');
  strip.setAttribute(SELLER_DETAIL_TABS_ATTR, '');
  strip.setAttribute('aria-label', 'Record screens');
  for (const tab of tabs) {
    const link = doc.createElement('a');
    link.setAttribute('href', tab.hash);
    link.setAttribute(SELLER_DETAIL_TAB_ATTR, tab.key);
    if (tab.current) link.setAttribute('aria-current', 'page');
    link.textContent = tab.label;
    strip.appendChild(link);
  }
};

const readyCount = (overview: SellerOverview, keys: readonly string[]): number =>
  overview.readiness.filter((item) => keys.includes(item.key) && item.state === 'ready').length;

/** The setup directory: three screens, each with its live state, each its own
 *  address. What was one long scroll is now one choice. */
const renderSetupDirectory = (
  doc: Document,
  parent: HTMLElement,
  overview: SellerOverview,
): void => {
  const section = append(doc, parent, 'section', 'seller-directory');
  section.setAttribute(SELLER_SETUP_DIRECTORY_ATTR, '');
  const providerKeys = SELLER_PROVIDERS.map((spec) => spec.readiness_key as string);
  const providersReady = readyCount(overview, providerKeys);
  const sender = overview.readiness.find(item => item.key === 'mail_sender');
  const senderReady = sender?.state === 'ready';
  const senderState = !overview.settings.sender_mail_instance_id ? 'not chosen'
    : senderReady ? 'ready' : sender?.state === 'needs_setup' ? 'unavailable' : 'unverified';
  const meta: Readonly<Record<SellerSetupSection, { readonly text: string; readonly state: string }>> = {
    defaults: {
      text: `${overview.settings.default_grace_hours}h grace · sender ${senderState}`,
      state: senderReady ? 'ready' : 'needs_setup',
    },
    providers: {
      text: `${providersReady} of ${SELLER_PROVIDERS.length} providers ready`,
      state: providersReady > 0 ? 'ready' : 'needs_setup',
    },
    gateway: {
      text: !overview.llm_gateway.configured
        ? 'No route set up'
        : overview.llm_gateway.paid_acknowledged
          ? 'Set up, and you have said yes'
          : 'Set up · you have not said yes to paid access',
      state: overview.llm_gateway.configured
        ? overview.llm_gateway.paid_acknowledged ? 'ready' : 'needs_setup'
        : 'not_wired',
    },
  };
  const list = append(doc, section, 'ul', 'seller-directory-list');
  for (const setupSection of SELLER_SETUP_SECTIONS) {
    const item = append(doc, list, 'li');
    const link = doc.createElement('a');
    link.setAttribute('href', sellerSetupAddress(setupSection).hash);
    link.setAttribute(SELLER_SETUP_ROW_ATTR, setupSection);
    link.setAttribute('data-state', meta[setupSection].state);
    const copy = append(doc, link, 'span', 'seller-directory-copy');
    appendText(doc, copy, 'strong', SELLER_SETUP_SECTION_META[setupSection].label);
    appendText(doc, copy, 'span', SELLER_SETUP_SECTION_META[setupSection].description);
    appendText(doc, link, 'span', meta[setupSection].text, 'seller-directory-meta');
    item.appendChild(link);
  }
};

const sellerDirectoryMeta = (
  overview: SellerOverview,
  subpage: SellerSubpage,
): string => {
  switch (subpage) {
    case 'overview':
      return `${overview.readiness.length} setup check${overview.readiness.length === 1 ? '' : 's'}`;
    case 'offers':
      return `${overview.offers?.length ?? 0} offer${(overview.offers?.length ?? 0) === 1 ? '' : 's'}`;
    case 'orders':
      return 'Paged purchase history';
    case 'tiers':
      return `${overview.counts.active_tiers} active of ${overview.counts.tiers}`;
    case 'customers':
      return `${overview.counts.active_customers} active of ${overview.counts.customers}`;
    case 'usage':
      return `${overview.usage_rollups.length} usage record${overview.usage_rollups.length === 1 ? '' : 's'}`;
    case 'setup': {
      const needsSetup = overview.readiness.filter(
        (item) => item.state !== 'ready',
      ).length;
      return needsSetup === 0
        ? 'Ready'
        : `${needsSetup} item${needsSetup === 1 ? '' : 's'} need attention`;
    }
  }
};

const renderSellerDirectory = (
  doc: Document,
  parent: HTMLElement,
  overview: SellerOverview,
): void => {
  const section = append(doc, parent, 'section', 'seller-directory');
  section.setAttribute(SELLER_DIRECTORY_ATTR, '');
  appendText(doc, section, 'h3', 'Seller tools');
  appendText(
    doc,
    section,
    'p',
    'Choose one area to review or manage. Each collection opens as a paged list '
      + 'and each row has its own focused detail view.',
    'seller-section-copy',
  );
  const list = append(doc, section, 'ul', 'seller-directory-list');
  for (const subpage of SELLER_SUBPAGES) {
    const item = append(doc, list, 'li');
    const link = doc.createElement('a');
    link.setAttribute('href', sellerListAddress(subpage).hash);
    link.setAttribute(SELLER_DIRECTORY_ROW_ATTR, subpage);
    const copy = append(doc, link, 'span', 'seller-directory-copy');
    appendText(doc, copy, 'strong', SELLER_SUBPAGE_META[subpage].label);
    appendText(doc, copy, 'span', SELLER_SUBPAGE_META[subpage].description);
    appendText(
      doc,
      link,
      'span',
      sellerDirectoryMeta(overview, subpage),
      'seller-directory-meta',
    );
    item.appendChild(link);
  }
};

interface SellerPagerOptions {
  readonly subpage: SellerCollectionSubpage;
  readonly page: number;
  readonly pageSize: number;
  readonly count: number;
  readonly total: number | null;
  readonly hasPrevious: boolean;
  readonly hasNext: boolean;
}

const renderSellerPager = (
  doc: Document,
  parent: HTMLElement,
  opts: SellerPagerOptions,
): void => {
  const pager = append(doc, parent, 'nav', 'seller-pager');
  pager.setAttribute(SELLER_PAGER_ATTR, opts.subpage);
  pager.setAttribute('aria-label', `${SELLER_SUBPAGE_META[opts.subpage].label} pages`);
  const status = append(doc, pager, 'span', 'seller-page-status');
  status.setAttribute(SELLER_PAGE_STATUS_ATTR, '');
  if (opts.total === 0) {
    status.textContent = 'No items';
  } else if (opts.total === null) {
    status.textContent = opts.count === 0
      ? `Page ${opts.page} is empty`
      : `Page ${opts.page} · ${opts.count} item${opts.count === 1 ? '' : 's'}`;
  } else {
    const start = opts.count === 0 ? 0 : (opts.page - 1) * opts.pageSize + 1;
    const end = opts.count === 0 ? 0 : Math.min(start + opts.count - 1, opts.total);
    status.textContent = `Showing ${start}–${end} of ${opts.total}`;
  }

  const appendPageLink = (
    label: string,
    attr: string,
    targetPage: number,
    enabled: boolean,
  ): void => {
    const link = doc.createElement('a');
    link.setAttribute(attr, '');
    link.textContent = label;
    if (enabled) {
      link.setAttribute('href', sellerListAddress(opts.subpage, targetPage).hash);
    } else {
      link.setAttribute('aria-disabled', 'true');
    }
    pager.appendChild(link);
  };
  appendPageLink('Previous', SELLER_PAGE_PREVIOUS_ATTR, opts.page - 1, opts.hasPrevious);
  appendPageLink('Next', SELLER_PAGE_NEXT_ATTR, opts.page + 1, opts.hasNext);
};

export const mountSellerPage = (
  opts: MountSellerPageOptions,
): SellerPageMount => {
  const doc = opts.document ?? (globalThis as { document?: Document }).document;
  if (doc === undefined) {
    throw new Error(
      'mountSellerPage: no document available - pass `opts.document` for non-browser environments',
    );
  }

  let disposed = false;
  let generation = 0;
  const addressedSelection = sellerAddressSelection(opts.initialAddress);
  const subpage: SellerSubpage | null = opts.initialAddress !== undefined
    ? addressedSelection.subpage
    : isSellerSubpage(opts.initialSubpage)
      ? opts.initialSubpage
      : null;
  const initialItemId = opts.initialAddress !== undefined
    ? addressedSelection.itemId
    : opts.initialItemId;
  const selectedItemId = isSellerCollectionSubpage(subpage)
    && typeof initialItemId === 'string'
    && initialItemId.trim().length > 0
    ? initialItemId.trim()
    : null;
  // The deeper levels only an address can name: a tier's detail tab, a create
  // screen, a setup section (with the provider a deep link chose).
  const detailTab: SellerTierDetailTab | null = subpage === 'tiers' && selectedItemId !== null
    ? addressedSelection.tab
    : null;
  const createVariant: SellerCreateVariant | null = selectedItemId === null
    && isSellerCreateSubpage(subpage)
    ? addressedSelection.create
    : null;
  const setupSection: SellerSetupSection | null = subpage === 'setup'
    ? addressedSelection.setupSection
    : null;
  const setupProvider: SellerProviderSource | null = setupSection === 'providers'
    ? addressedSelection.setupProvider
    : null;
  /** A paged list is on screen: not a record, not a create screen. */
  const isListView = isSellerCollectionSubpage(subpage)
    && selectedItemId === null
    && createVariant === null;
  const searchable = subpage === 'customers' || subpage === 'tiers' || subpage === 'offers' || subpage === 'usage';
  const compactHeader = searchable || subpage === 'orders'
    || (subpage === 'setup' && setupSection !== 'gateway');
  const continuityKey = isSellerCollectionSubpage(subpage) && createVariant === null
    ? `seller:${subpage}`
    : null;
  const rememberedList = continuityKey === null
    ? null
    : readListContinuity<{ query: string; limit: number }>(doc, continuityKey);
  const scrollRoot = opts.scrollRoot ?? opts.host;
  const pageSize = Math.min(
    positiveWholeNumber(opts.pageSize, SELLER_DEFAULT_PAGE_SIZE),
    SELLER_MAX_PAGE_SIZE,
  );
  let page = selectedItemId === null
    ? opts.initialAddress !== undefined
      ? addressedSelection.page
      : opts.initialPage === undefined || opts.initialPage === null
        ? positiveWholeNumber(rememberedList?.page, 1)
        : positiveWholeNumber(opts.initialPage, 1)
    : rememberedList?.page ?? 1;
  const savedSearch = searchable ? rememberedList?.filter : null;
  let listFilter = savedSearch?.query ?? '';
  let listLimit = savedSearch?.limit ?? pageSize;
  let pendingListRestore = isListView && rememberedList !== null;
  let phase: SellerPagePhase = 'loading';
  let overview: SellerOverview | null = null;
  let usageRows: UsageRecord[] = [];
  let updateUsage: ((now: number) => void) | null = null;
  let error: string | null = null;
  let mailInstances: readonly SellerMailInstanceOption[] | null = null;
  let mailListLoading = setupSection === 'defaults'
    && opts.runListMailInstances !== undefined;
  let mailListError: string | null = null;
  let orders: readonly SellerOrder[] | null = null;
  let ordersTruncated = false;
  let ordersError: string | null = null;
  let providerEditor: ReturnType<typeof mountProviderImport> | null = null;
  let providerDraft: ProviderDraft | null = null;
  const providerBusy = (): boolean => providerEditor?.pending === true;
  let offerEditor: OfferEditor | null = null;
  let offerDraft: OfferDraft | null = null;
  let offerMessage: { kind: 'link' | 'state'; text: string } | null = null;
  const offerBusy = (): boolean => offerEditor?.pending === true;
  let settingsFormMessage: string | null = null;
  let defaultsEditor: ReturnType<typeof bindDefaultsEditor> | null = null;
  let defaultsDraft: DefaultsDraft | null = null;
  const defaultsBusy = (): boolean => defaultsEditor?.pending === true;
  let tierEditor: TierEditor | null = null;
  let tierDraft: TierDraft | null = null;
  const tierBusy = (): boolean => tierEditor?.pending === true;
  let tierFormMessage: SellerFormMessage | null = null;
  // D-250 § D — its own message slot: a usage-limit save and a tier save are
  // separate forms on the same page, and sharing one status line would make a
  // limits error read as if the tier edit above it had failed.
  let tierUsageFormMessage: SellerFormMessage | null = null;
  let passTierFormMessage: SellerFormMessage | null = null;
  let passTierCreatedTemplateId: string | null = null;
  // The record a create screen just made: shown beneath the form with a link
  // to its own screen, so "what did I just create" needs no trip to the list.
  let createdTierId: string | null = null;
  let customerPending = false;
  let customerDraft: CustomerDraft | null = null;
  let readCustomerDraft: (() => CustomerDraft | null) | null = null;
  let currentRefresh: HTMLButtonElement | null = null;
  const delivery = createCustomerDelivery(doc, () => {
    render();
    const first = dynamicHost.querySelector?.<HTMLElement>('[data-recued-seller-customer-form-field], .seller-lifecycle-action summary');
    first?.focus?.();
  });
  let tierReapplyFormMessage: SellerFormMessage | null = null;
  let customerLifecycleFormMessage: SellerFormMessage | null = null;
  let llmGatewayAckFormMessage: SellerFormMessage | null = null;
  let pendingLoad: Promise<void> = Promise.resolve();
  let refreshFocusOwner: HTMLElement | null = null;

  const wrapper = doc.createElement('div');
  wrapper.setAttribute(SELLER_PAGE_ATTR, '');
  wrapper.setAttribute(SELLER_PAGE_STATE_ATTR, phase);
  wrapper.setAttribute(SELLER_PAGE_SUBPAGE_ATTR, subpage ?? 'directory');
  if (compactHeader) wrapper.setAttribute('data-recued-seller-compact', '');
  wrapper.className = 'seller-page';
  if (opts.runListOrders) wrapper.setAttribute('data-recued-seller-can-list-orders', '');
  if (opts.runIssueManualCustomer) wrapper.setAttribute('data-recued-seller-can-issue', '');
  const dynamicHost = doc.createElement('div');
  dynamicHost.className = 'seller-page-content';
  wrapper.appendChild(dynamicHost);
  opts.host.appendChild(wrapper);

  const navigate = (hash: string, mode: 'push' | 'replace'): void => {
    if (opts.onNavigate !== undefined) {
      opts.onNavigate(hash, mode);
      return;
    }
    try {
      if (doc.defaultView?.location !== undefined) {
        doc.defaultView.location.hash = hash;
      }
    } catch {
      // Sandboxed/narrowed mounts may expose no navigation authority.
    }
  };

  const rememberCollection = (itemId?: string): void => {
    if (continuityKey === null) return;
    updateListContinuity(doc, continuityKey, {
      page,
      ...(itemId === undefined ? {} : { focusedId: itemId }),
      ...(searchable ? { filter: { query: listFilter, limit: listLimit } } : {}),
      scroll: readListScroll(scrollRoot),
    });
  };

  const preview = mountListPreview({
    host: wrapper,
    document: doc,
    scrollRoot,
    onOpen: (itemId) => {
      if (!isSellerCollectionSubpage(subpage)) return;
      rememberCollection(itemId);
      navigate(sellerDetailAddress(subpage, itemId).hash, 'push');
    },
  });

  const renderUnavailable = (title: string, detail: string): void => {
    const section = append(doc, dynamicHost, 'section', 'seller-section');
    appendText(doc, section, 'h4', title);
    appendText(doc, section, 'p', detail, 'seller-empty');
  };

  const localPage = <T,>(items: readonly T[]): {
    readonly rows: readonly T[];
    readonly total: number;
  } => {
    const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
    page = Math.min(page, pageCount);
    const start = (page - 1) * pageSize;
    return {
      rows: items.slice(start, start + pageSize),
      total: items.length,
    };
  };

  const appendCollectionHost = (
    collection: SellerCollectionSubpage,
    detailId: string | null,
  ): HTMLElement => {
    const host = append(
      doc,
      dynamicHost,
      'div',
      detailId === null ? 'seller-collection-list' : 'seller-collection-detail',
    );
    host.setAttribute(
      detailId === null
        ? SELLER_COLLECTION_LIST_ATTR
        : SELLER_COLLECTION_DETAIL_ATTR,
      detailId ?? collection,
    );
    return host;
  };

  const renderMissingItem = (
    collection: SellerCollectionSubpage,
    itemId: string,
  ): void => {
    const detail = appendCollectionHost(collection, itemId);
    appendText(doc, detail, 'h4', 'Item not found');
    appendText(
      doc,
      detail,
      'p',
      `No ${SELLER_SUBPAGE_META[collection].label.toLowerCase()} item matches “${itemId}”.`,
      'seller-empty',
    );
  };

  // Offers, usage and packages are paged locally. A search includes every page,
  // while clearing the query returns to the addressed page.
  const renderSearchableList = <T,>(
    list: HTMLElement, collection: 'offers' | 'tiers' | 'usage', items: readonly T[],
    match: (item: T, query: string) => boolean,
    rows: (results: HTMLElement, items: readonly T[]) => void,
  ): void => {
    const prefix = collection === 'usage' ? 'usage' : collection === 'offers' ? 'offer' : 'tier';
    const noun = SELLER_ITEM_NOUN[collection];
    const search = append(doc, list, 'div', `${prefix}-search`);
    const input = append(doc, search, 'input');
    input.type = 'search';
    input.maxLength = 180;
    input.placeholder = collection === 'usage' ? 'Customer, package or period'
      : collection === 'offers' ? 'Search offers' : 'Search by name, key or provider';
    input.setAttribute('aria-label', collection === 'usage' ? 'Search usage' : `Search ${noun}s`);
    input.value = listFilter;
    const count = append(doc, search, 'span', `${prefix}-meta`);
    count.setAttribute('role', 'status');
    const results = append(doc, list, 'div', `${prefix}-results`);
    const show = (): void => {
      clearChildren(results);
      const query = listFilter.trim().toLowerCase();
      if (query) {
        const matches = items.filter(item => match(item, query));
        count.textContent = `${matches.length} of ${items.length}`;
        if (!matches.length) {
          if (collection === 'usage') updateUsage = null;
          appendText(doc, results, 'p', collection === 'usage'
            ? 'No matching usage. Try another customer, package or period.'
            : collection === 'offers' ? 'No matching offers. Try a different name or price.'
            : 'No matching packages. Try a different name or key.', 'seller-empty');
          return;
        }
        rows(results, matches.slice(0, listLimit));
        if (matches.length > listLimit) {
          appendButton(doc, results, `Show more ${noun}s`, () => {
            const firstNew = listLimit;
            listLimit += pageSize;
            show();
            results.querySelectorAll<HTMLElement>(`[${SELLER_COLLECTION_ITEM_LINK_ATTR}]`)[firstNew]?.focus();
          });
        }
        return;
      }
      count.textContent = `${items.length} ${noun}${items.length === 1 ? '' : 's'}`;
      const paged = localPage(items);
      rows(results, paged.rows);
      if (paged.total > pageSize) renderSellerPager(doc, results, {
        subpage: collection, page, pageSize, count: paged.rows.length, total: paged.total,
        hasPrevious: page > 1, hasNext: page * pageSize < paged.total,
      });
    };
    input.addEventListener('input', () => {
      listFilter = input.value;
      listLimit = pageSize;
      if (continuityKey) updateListContinuity(doc, continuityKey, {
        filter: { query: listFilter, limit: listLimit },
      });
      show();
    });
    show();
  };

  interface SellerCrumb { readonly key: string; readonly label: string; readonly hash: string }

  /** The record's own name for the breadcrumb, once the overview is here. */
  const itemLabel = (): string => {
    if (subpage === 'orders' && overview === null) return 'Order';
    if (selectedItemId === null || !isSellerCollectionSubpage(subpage) || overview === null) {
      return selectedItemId ?? '';
    }
    switch (subpage) {
      case 'tiers':
        return overview.tiers.find((row) => row.tier_id === selectedItemId)?.display_name
          ?? selectedItemId;
      case 'customers': {
        const customer = overview.customers.find((row) => row.customer_id === selectedItemId);
        return customer?.email ?? customer?.source_customer_id ?? selectedItemId;
      }
      case 'offers':
        return overview.offers?.find((row) => row.offer_id === selectedItemId)?.display_name
          ?? selectedItemId;
      case 'orders': {
        const order = orders?.find(row => row.order_key === selectedItemId);
        return order ? orderOffer(order, overview) : 'Order';
      }
      case 'usage':
        return usageRows.find(entry => entry.id === selectedItemId)?.name ?? 'Usage record';
    }
  };

  /** Every level above the current screen, each a real address. The last entry
   *  is the screen itself; the one before it is what Back means here. */
  const breadcrumbTrail = (): readonly SellerCrumb[] => {
    const trail: SellerCrumb[] = [
      { key: 'seller', label: 'Seller', hash: sellerDirectoryAddress().hash },
    ];
    if (subpage === null) return trail;
    trail.push({
      key: `section:${subpage}`,
      label: SELLER_SUBPAGE_META[subpage].label,
      hash: sellerListAddress(subpage, page).hash,
    });
    if (setupSection !== null) {
      trail.push({
        key: `setup:${setupSection}`,
        label: SELLER_SETUP_SECTION_META[setupSection].label,
        hash: sellerSetupAddress(setupSection).hash,
      });
      if (setupProvider !== null) {
        trail.push({
          key: `provider:${setupProvider}`,
          label: sellerProviderFor(setupProvider).label,
          hash: sellerSetupAddress('providers', setupProvider).hash,
        });
      }
    } else if (createVariant !== null && isSellerCreateSubpage(subpage)) {
      trail.push({
        key: `create:${createVariant}`,
        label: SELLER_CREATE_META[subpage][createVariant]?.label ?? 'New',
        hash: sellerCreateAddress(subpage, createVariant).hash,
      });
    } else if (selectedItemId !== null && isSellerCollectionSubpage(subpage)) {
      trail.push({
        key: `detail:${selectedItemId}`,
        label: itemLabel(),
        hash: sellerDetailAddress(subpage, selectedItemId).hash,
      });
      if (detailTab !== null) {
        trail.push({
          key: `tab:${detailTab}`,
          label: SELLER_TIER_TAB_META[detailTab].label,
          hash: sellerDetailAddress('tiers', selectedItemId, detailTab).hash,
        });
      }
    }
    return trail;
  };

  const screenDescription = (): string => {
    if (subpage === null) return 'Review seller activity or choose one area to manage.';
    if (setupSection !== null) return SELLER_SETUP_SECTION_META[setupSection].description;
    if (createVariant !== null && isSellerCreateSubpage(subpage)) {
      return SELLER_CREATE_META[subpage][createVariant]?.description
        ?? SELLER_SUBPAGE_META[subpage].description;
    }
    if (detailTab !== null) return SELLER_TIER_TAB_META[detailTab].description;
    return SELLER_SUBPAGE_META[subpage].description;
  };

  const renderJustCreatedTier = (host: HTMLElement): void => {
    if (createdTierId === null || overview === null) return;
    const created = overview.tiers.find((row) => row.tier_id === createdTierId);
    if (created === undefined) return;
    appendText(doc, host, 'h4', 'Just created');
    renderTiers(doc, host, [created], overview);
  };

  const appendCreateHost = (
    collection: SellerCreateSubpage,
    variant: SellerCreateVariant,
  ): HTMLElement => {
    const host = append(doc, dynamicHost, 'section', 'seller-create');
    host.setAttribute(SELLER_CREATE_PAGE_ATTR, `${collection}:${variant}`);
    return host;
  };

  // The mount has a single immutable detail address. Keep its operation
  // separate from the latest list read and from the controls rebuilt by it.
  let orderClose: OrderClose | null = null;
  let orderResultFocus: HTMLElement | null = null;
  let orderView = 0;
  const closingOrder = (): boolean => orderClose?.state === 'pending';
  const closeOrder = async (order: SellerOrder, view: number): Promise<void> => {
    if (disposed || phase !== 'ready' || view !== orderView || !opts.runRecipe
      || closingOrder() || ordersError || order.order_key !== selectedItemId
      || !isCloseableStrandedOrder(order)) return;
    const operation: OrderClose = {
      handle: order.order_handle, customerId: order.customer_id, state: 'pending',
    };
    orderClose = operation;
    render();
    let reply: Awaited<ReturnType<SellerRecipeRunCaller>>;
    try {
      reply = await opts.runRecipe({
        recipe_id: SELLER_ORDER_CLOSE_RECIPE_ID,
        config: { order_handle: operation.handle },
      });
    } catch (err) {
      if (disposed) return;
      // A transport failure says nothing about whether the write landed. A recipe that is not here never ran.
      operation.state = classifyRpcError(err).code === 'recipe_not_found' ? 'missing' : 'uncertain';
      render();
      return;
    }
    if (disposed) return;
    if (reply?.awaiting_approval || reply?.awaiting_peer) {
      operation.state = reply.awaiting_approval ? 'approval' : 'waiting';
      render();
    } else if (reply?.success === false || reply?.errors?.length) {
      operation.state = 'refused';
      render();
    } else if (reply?.success === true) {
      operation.state = 'accepted';
      await refresh();
    } else {
      operation.state = 'uncertain';
      render();
    }
  };

  const reconcileClose = (fresh: readonly SellerOrder[]): void => {
    if (!orderClose) return;
    const found = fresh.find(row => row.order_key === selectedItemId);
    if (!found || found.order_handle !== orderClose.handle || found.customer_id !== orderClose.customerId) {
      orderClose = null;
      return;
    }
    if (found.phase === 'complete') {
      orderClose.state = 'complete';
    } else if (orderClose.state === 'complete' || !isCloseableStrandedOrder(found)) {
      orderClose = null;
    } else if (orderClose.state === 'uncertain') {
      orderClose.state = 'checked';
    }
  };

  const renderOrderResult = (): void => {
    const restore = orderResultFocus !== null && orderResultFocus === doc.activeElement;
    orderResultFocus = null;
    if (!orderClose) return;
    const state = orderClose.state;
    const messages: Record<OrderCloseState, string> = {
      pending: 'Closing this order…',
      approval: 'The close request is waiting for approval.',
      waiting: 'The close request is waiting for a response. Check again later.',
      accepted: phase === 'loading' ? 'The close recipe succeeded. Checking the order…'
        : error ? 'The close recipe succeeded. Check again to verify the order.'
        : ordersError ? 'The close recipe succeeded, but the status check failed. Showing the last known details.'
        : 'The close recipe succeeded, but the order still appears open. Check the order again.',
      refused: 'The recipe declined to close this order. Review the run in Recipes before trying again.',
      uncertain: 'The close request could not be confirmed. Check the order before trying again.',
      checked: 'The previous request could not be confirmed. The latest check still shows this order open.',
      complete: 'Order confirmed complete.',
      missing: 'Nothing was changed. Closing an order takes the recipe “Close a resolved access order”. '
        + 'Install it from the marketplace, then try again.',
    };
    const alert = state === 'refused' || state === 'uncertain' || state === 'missing' || (state === 'accepted' && phase !== 'loading');
    const result = appendText(doc, dynamicHost, 'p', messages[state], 'order-result');
    if (state === 'approval') {
      const link = append(doc, result, 'a');
      link.href = serializeShellRoute('approvals');
      link.textContent = 'View approvals';
    }
    result.setAttribute(SELLER_ORDERS_STATUS_ATTR, '');
    result.setAttribute('role', alert ? 'alert' : 'status');
    result.setAttribute('data-kind', alert ? 'error' : state);
    result.tabIndex = -1;
    if (state === 'pending' || restore) {
      orderResultFocus = result;
      result.focus?.();
    }
  };

  const render = (): void => {
    providerEditor?.detach();
    providerEditor = null;
    defaultsEditor?.detach();
    defaultsEditor = null;
    offerEditor?.detach();
    offerEditor = null;
    tierEditor?.detach();
    tierEditor = null;
    orderView += 1;
    updateUsage = null;
    if (subpage === 'usage') {
      usageRows = phase === 'ready' && overview ? sellerUsageRecords(overview) : [];
      preview.close(false);
    }
    const restoreRefreshFocus = refreshFocusOwner !== null
      && doc.activeElement === refreshFocusOwner;
    if (!restoreRefreshFocus) refreshFocusOwner = null;
    wrapper.setAttribute(SELLER_PAGE_STATE_ATTR, phase);
    clearChildren(dynamicHost);

    const header = append(doc, dynamicHost, 'header', 'seller-subpage-header');
    header.setAttribute(SELLER_SUBPAGE_HEADER_ATTR, subpage ?? 'directory');
    const heading = append(doc, header, 'div', 'seller-subpage-heading');
    let compactTitle: HTMLElement | null = null;
    const trail = breadcrumbTrail();
    const current = trail[trail.length - 1]!;
    if (subpage !== null) {
      // Back is the nearest ancestor; the trail is every ancestor. Both are
      // real addresses, so history and a pasted link agree with the screen.
      const parent = trail[trail.length - 2]!;
      const back = doc.createElement('a');
      back.setAttribute(SELLER_BACK_ATTR, '');
      back.setAttribute('href', parent.hash);
      back.textContent = `← Back to ${parent.label}`;
      heading.appendChild(back);
      if (compactHeader) {
        if ((subpage === 'tiers' && detailTab !== null) || setupProvider !== null) {
          back.setAttribute(SELLER_BREADCRUMB_LINK_ATTR, parent.key);
        }
        compactTitle = appendText(doc, heading, 'h2', subpage === 'tiers' && detailTab !== null
          ? `${current.label} ${itemLabel()}` : setupSection === 'defaults' ? 'Seller defaults'
          : setupSection === 'providers' ? 'Import packages' : current.label);
      } else {
        const crumbs = append(doc, heading, 'nav', 'seller-breadcrumb');
        crumbs.setAttribute(SELLER_BREADCRUMB_ATTR, '');
        crumbs.setAttribute('aria-label', 'Seller location');
        const crumbList = append(doc, crumbs, 'ol');
        trail.forEach((crumb, index) => {
          const item = append(doc, crumbList, 'li');
          if (index === trail.length - 1) {
            appendText(doc, item, 'span', crumb.label).setAttribute('aria-current', 'page');
            return;
          }
          const link = doc.createElement('a');
          link.setAttribute('href', crumb.hash);
          link.setAttribute(SELLER_BREADCRUMB_LINK_ATTR, crumb.key);
          link.textContent = crumb.label;
          item.appendChild(link);
        });
        appendText(doc, heading, 'h3', current.label);
      }
    }
    if (!compactHeader) {
      appendText(doc, heading, 'p', screenDescription(), 'seller-subpage-description');
    }
    const toolbar = append(doc, header, 'div', 'seller-toolbar');
    const checkOrder = subpage === 'orders' && selectedItemId !== null
      && (ordersError || error || orderClose?.state === 'uncertain' || orderClose?.state === 'accepted');
    const refreshButton = appendButton(
      doc,
      toolbar,
      checkOrder ? 'Check order again' : 'Refresh',
      () => {
        if (phase === 'loading' || customerPending || closingOrder() || tierBusy() || offerBusy() || defaultsBusy() || providerBusy() || refreshButton !== currentRefresh) return;
        refreshFocusOwner = doc.activeElement === refreshButton ? refreshButton : null;
        void refresh();
      },
      [[SELLER_REFRESH_ATTR, '']],
    );
    refreshButton.disabled = phase === 'loading' || closingOrder();
    currentRefresh = refreshButton;
    if (restoreRefreshFocus && phase !== 'loading') {
      refreshFocusOwner = null;
      refreshButton.focus?.();
    }
    // The section strip: every Seller area is one click away from every
    // screen, the current one marked, no trip through the directory needed.
    if (subpage !== null) {
      const menu = compactHeader ? append(doc, toolbar, 'details', 'seller-menu') : null;
      if (menu) appendText(doc, menu, 'summary', 'Seller menu');
      const subnav = append(doc, menu ?? header, 'nav', 'seller-subnav');
      subnav.setAttribute(SELLER_SUBNAV_ATTR, '');
      subnav.setAttribute('aria-label', 'Seller sections');
      for (const section of SELLER_SUBPAGES) {
        const link = doc.createElement('a');
        link.setAttribute('href', sellerListAddress(section).hash);
        link.setAttribute(SELLER_SUBNAV_LINK_ATTR, section);
        if (section === subpage) link.setAttribute('aria-current', 'page');
        link.textContent = SELLER_SUBPAGE_META[section].label;
        subnav.appendChild(link);
      }
    }
    if (subpage === 'orders') renderOrderResult();
    if (delivery.active()) {
      delivery.render(dynamicHost, createVariant !== null
        ? SELLER_CUSTOMER_FORM_STATUS_ATTR : SELLER_CUSTOMER_LIFECYCLE_STATUS_ATTR, SELLER_CUSTOMER_ROW_ATTR);
    }
    if (phase === 'loading') {
      const progress = appendText(
        doc,
        dynamicHost,
        'p',
        subpage === null
          ? 'Loading Seller.'
          : `Loading ${SELLER_SUBPAGE_META[subpage].label.toLowerCase()}.`,
        'seller-empty',
      );
      progress.setAttribute('role', 'status');
      progress.tabIndex = -1;
      if (restoreRefreshFocus) {
        refreshFocusOwner = progress;
        progress.focus?.();
      }
      return;
    }

    if (phase === 'error') {
      const alert = append(doc, dynamicHost, 'div', 'seller-error');
      alert.setAttribute(SELLER_ERROR_ATTR, '');
      alert.setAttribute('role', 'alert');
      alert.textContent = error ?? 'Seller overview failed to load.';
      return;
    }

    if (overview === null) return;
    if (subpage === null) {
      renderSellerDirectory(doc, dynamicHost, overview);
      return;
    }
    switch (subpage) {
      case 'overview':
        renderSummary(doc, dynamicHost, overview);
        renderReadiness(doc, dynamicHost, overview);
        break;

      case 'offers':
      {
        const offers = overview.offers ?? [];
        if (selectedItemId === null) {
          const list = appendCollectionHost('offers', null);
          renderSearchableList(list, 'offers', offers,
            (o, query) => ['draft', 'active', 'paused', 'archived'].includes(query)
              ? o.state === query
              : [o.offer_id, o.display_name, o.description, o.state, formatSellerOfferPrice(o),
                o.checkout_url ? formatCheckoutLinkCell(o.checkout_url) : 'no checkout link no link missing link']
                .some(value => value.toLowerCase().includes(query)),
            (results, rows) => renderOfferList(doc, results, rows, !!opts.runSetOfferCheckoutUrl, rememberCollection));
          renderAccessOffersIntro(doc, list);
          break;
        }
        const offer = offers.find(row => row.offer_id === selectedItemId);
        if (!offer) {
          renderMissingItem('offers', selectedItemId);
          break;
        }
        const detail = appendCollectionHost('offers', selectedItemId);
        const editor = new OfferEditor(offer, offerDraft, refreshButton, (fresh, draft, kind, text) => {
          offerDraft = draft;
          overview = fresh;
          offerMessage = { kind, text };
          const restore = doc.activeElement === doc.body || detail.contains?.(doc.activeElement);
          render();
          if (restore) dynamicHost.querySelector?.<HTMLElement>('.offer-status[data-kind="success"]')?.focus();
        });
        offerEditor = editor;
        const info = append(doc, detail, 'div', 'offer-summary');
        info.setAttribute(SELLER_OFFERS_ATTR, '');
        info.setAttribute(SELLER_OFFER_ROW_ATTR, offer.offer_id);
        renderOfferIdentity(doc, info, offer, false);
        if (offer.checkout_url) {
          const destination = append(doc, info, 'div', 'offer-current');
          renderOfferDestination(doc, destination, offer);
        }
        appendText(doc, info, 'p', checkoutHint(offer), !offer.checkout_url && offer.state === 'active'
          ? 'offer-hint offer-warning' : 'offer-hint');
        const notice: SellerFormMessage | null = offerMessage && { kind: 'success', text: offerMessage.text };
        if (opts.runSetOfferCheckoutUrl) {
          renderOfferCheckout(doc, detail, offer, editor, opts.runSetOfferCheckoutUrl,
            offerMessage?.kind === 'link' ? notice : null);
        } else if (offer.checkout_url) {
          appendText(doc, detail, 'p', offer.checkout_url, 'offer-hint');
        }
        if (opts.runTransitionOfferState) {
          renderOfferState(doc, detail, offer, editor, opts.runTransitionOfferState,
            offerMessage?.kind === 'state' ? notice : null);
        }
        editor.syncControls();
        renderOfferRecipes(doc, detail, offer);
        break;
      }

      case 'orders': {
        if (!opts.runListOrders) {
          renderUnavailable(
            'Recued cannot show orders',
            'This paired server does not expose the Seller orders list. Update the server to use this page.',
          );
          break;
        }
        const selected = orders?.find(order => order.order_key === selectedItemId);
        if (selectedItemId !== null && !selected && !ordersError) {
          renderMissingItem('orders', selectedItemId);
          break;
        }
        const host = appendCollectionHost('orders', selectedItemId);
        const section = append(doc, host, 'section', 'order-workspace');
        section.setAttribute(SELLER_ORDERS_ATTR, '');
        if (ordersError && orderClose?.state !== 'accepted') {
          const notice = appendText(doc, section, 'p', orders === null ? ordersError
            : selectedItemId ? 'Showing the last known order. Check again for its current status.'
            : 'Showing the last known orders. Refresh to check for changes.', 'order-warning');
          notice.setAttribute('role', 'alert');
          if (!orderClose) notice.setAttribute(SELLER_ORDERS_STATUS_ATTR, '');
        }
        if (selected) {
          const view = orderView;
          const readyForAction = !ordersError
            && (!orderClose || ['refused', 'checked', 'missing'].includes(orderClose.state));
          const canClose = readyForAction && opts.runRecipe && isCloseableStrandedOrder(selected);
          renderOrderDetail(doc, section, overview, selected,
            canClose ? () => { void closeOrder(selected, view); } : null, readyForAction);
        } else if (selectedItemId === null && orders !== null) {
          if (page > 1 || ordersTruncated) {
            renderSellerPager(doc, section, {
              subpage: 'orders', page, pageSize, count: orders.length, total: null,
              hasPrevious: page > 1, hasNext: ordersTruncated,
            });
          }
          renderOrderList(doc, section, overview, orders, page, ordersTruncated);
        }
        break;
      }

      case 'tiers':
      {
        const editor = new TierEditor(tierDraft, refreshButton);
        tierEditor = editor;
        const applyTierResult = (
          response: SellerManualTierUpsertResponse,
          message: SellerFormMessage,
        ): void => {
          if (disposed) return;
          tierDraft = null;
          tierFormMessage = message;
          overview = response.overview;
          phase = 'ready';
          error = null;
          render();
        };
        const applyTierUsageResult = (
          response: SellerTierUsagePolicyResponse,
          message: SellerFormMessage,
        ): void => {
          if (disposed) return;
          tierDraft = null;
          tierUsageFormMessage = message;
          overview = response.overview;
          phase = 'ready';
          error = null;
          render();
        };
        const applyReapplyResult = (
          response: SellerManualTierReapplyResponse,
          message: SellerFormMessage,
        ): void => {
          if (disposed) return;
          tierDraft = null;
          tierReapplyFormMessage = message;
          overview = response.overview;
          phase = 'ready';
          error = null;
          render();
        };
        if (createVariant !== null) {
          // Its own screen: `#settings/seller/tiers/new` / `…/new/pass`.
          const create = appendCreateHost('tiers', createVariant);
          if (createVariant === 'pass') {
            if (opts.runCreatePassTier === undefined) {
              renderUnavailable(
                'Recued cannot show pass tiers',
                'This paired server does not expose pass-tier creation. Update the server to use this screen.',
              );
              break;
            }
            renderCreatePassTierForm(
              doc,
              create,
              editor,
              overview.tiers,
              opts.runCreatePassTier,
              passTierFormMessage,
              passTierCreatedTemplateId,
              (response, message) => {
                if (disposed) return;
                tierDraft = null;
                passTierFormMessage = message;
                passTierCreatedTemplateId = response.template_contract_id;
                createdTierId = response.tier.tier_id;
                overview = response.overview;
                phase = 'ready';
                error = null;
                render();
              },
            );
            renderJustCreatedTier(create);
            break;
          }
          if (opts.runUpsertManualTier === undefined) {
            renderUnavailable(
              'Recued cannot show manual tiers',
              'This paired server does not expose manual tier writes. Update the server to use this screen.',
            );
            break;
          }
          renderManualTierForm(
            doc,
            create,
            overview,
            editor,
            opts.runUpsertManualTier,
            tierFormMessage,
            (response, message) => {
              createdTierId = response.tier.tier_id;
              applyTierResult(response, message);
            },
          );
          renderJustCreatedTier(create);
          break;
        }
        if (selectedItemId !== null) {
          const tier = overview.tiers.find(
            (row) => row.tier_id === selectedItemId,
          );
          if (tier === undefined) {
            renderMissingItem('tiers', selectedItemId);
            break;
          }
          const detail = appendCollectionHost('tiers', selectedItemId);
          // Three screens behind three addresses: the record with its usage
          // limits, the metadata edit, and re-applying it to its customers. The
          // manual-only screens are offered only for a manual tier with the
          // rpc wired; a Stripe / Paddle / Lemon Squeezy tier has one screen.
          const manualEditable = tier.lifecycle_source === 'manual';
          renderDetailTabs(doc, detail, [
            {
              key: 'record',
              label: 'Record',
              hash: sellerDetailAddress('tiers', tier.tier_id).hash,
              current: detailTab === null,
            },
            ...(manualEditable && opts.runUpsertManualTier !== undefined
              ? [{
                  key: 'edit',
                  label: SELLER_TIER_TAB_META.edit.label,
                  hash: sellerDetailAddress('tiers', tier.tier_id, 'edit').hash,
                  current: detailTab === 'edit',
                }]
              : []),
            ...(manualEditable && opts.runReapplyManualTier !== undefined
              ? [{
                  key: 'customers',
                  label: SELLER_TIER_TAB_META.customers.label,
                  hash: sellerDetailAddress('tiers', tier.tier_id, 'customers').hash,
                  current: detailTab === 'customers',
                }]
              : []),
          ]);
          renderTierIdentity(doc, detail, tier);
          if (detailTab === 'edit') {
            if (!manualEditable || opts.runUpsertManualTier === undefined) {
              renderUnavailable(
                'You cannot edit this now',
                manualEditable
                  ? 'This paired server does not expose manual tier writes.'
                  : 'A provider-synchronized tier is edited at the provider; only its usage limits are set here.',
              );
              break;
            }
            renderManualTierForm(
              doc,
              detail,
              overview,
              editor,
              opts.runUpsertManualTier,
              tierFormMessage,
              applyTierResult,
              tier,
            );
            break;
          }
          if (detailTab === 'customers') {
            if (!manualEditable || opts.runReapplyManualTier === undefined) {
              renderUnavailable(
                'You cannot re-apply this package now',
                manualEditable
                  ? 'This paired server does not expose re-applying a package.'
                  : 'A provider-synchronized tier moves its customers through the provider\'s own events.',
              );
              break;
            }
            renderManualTierReapplyForm(
              doc,
              detail,
              tier,
              overview.customers
                .filter((customer) => customer.tier_id === tier.tier_id && customer.access_state !== 'closed')
                .map((customer) => customer.customer_id),
              editor,
              opts.runReapplyManualTier,
              tierReapplyFormMessage,
              applyReapplyResult,
            );
            break;
          }
          // D-250 § D — ⛔ NOT GATED ON `lifecycle_source`, unlike the two tabs
          // above. A Stripe-synced tier is minted with an empty policy, i.e.
          // UNLIMITED, and the manual-tier form cannot touch it — so gating this
          // one the same way would leave exactly the unlimited tiers unreachable.
          if (opts.runSetTierUsagePolicy !== undefined) {
            renderTierUsagePolicyForm(
              doc,
              detail,
              tier,
              editor,
              opts.runSetTierUsagePolicy,
              tierUsageFormMessage,
              applyTierUsageResult,
            );
          } else {
            appendText(doc, detail, 'p', formatUsagePolicy(tier.usage_policy_json), 'tier-allowance');
          }
          renderTierReference(doc, detail, tier, overview);
          break;
        }

        const list = appendCollectionHost('tiers', null);
        renderListToolbar(doc, header, [
          ...(opts.runUpsertManualTier !== undefined
            ? [{ key: 'tiers:manual', label: 'New package', hash: sellerCreateAddress('tiers', 'manual').hash }]
            : []),
          ...(opts.runCreatePassTier !== undefined
            ? [{ key: 'tiers:pass', label: 'New pass', hash: sellerCreateAddress('tiers', 'pass').hash }]
            : []),
        ]);
        const source = overview;
        renderSearchableList(list, 'tiers', source.tiers,
          (t, query) => query === 'active' || query === 'inactive'
            ? t.active === (query === 'active')
            : [t.tier_id, t.display_name, t.entitlement_key, t.door_id, t.template_contract_id,
              tierSource(t), tierTerm(t)].some(value => value.toLowerCase().includes(query)),
          (results, rows) => renderTiers(doc, results, rows, source));
        break;
      }

      case 'customers':
      {
        if (delivery.active()) break;
        const work: CustomerAction = {
          begin: () => {
            if (disposed || phase !== 'ready' || customerPending || refreshButton !== currentRefresh) return false;
            customerPending = true;
            refreshButton.disabled = true;
            return true;
          },
          finish: () => {
            if (refreshButton !== currentRefresh) return;
            customerPending = false;
            refreshButton.disabled = false;
          },
        };
        const applyLifecycleResult = (
          response: SellerManualCustomerLifecycleResponse,
          message: SellerFormMessage,
        ): void => {
          if (disposed) return;
          work.finish();
          if ('claim' in response) {
            delivery.accept(response);
            customerLifecycleFormMessage = null;
          } else customerLifecycleFormMessage = message;
          overview = response.overview;
          phase = 'ready';
          error = null;
          render();
          delivery.focus();
        };
        if (createVariant !== null) {
          // Its own screen: `#settings/seller/customers/new`.
          const create = appendCreateHost('customers', createVariant);
          if (opts.runIssueManualCustomer === undefined) {
            renderUnavailable(
              'You cannot give one out now',
              'This paired server does not expose manual customer issue. Update the server to use this screen.',
            );
            break;
          }
          readCustomerDraft = renderManualCustomerForm(
            doc, create, overview, opts.runIssueManualCustomer, customerDraft, work,
            response => {
              if (disposed) return;
              work.finish();
              readCustomerDraft = null;
              customerDraft = null;
              delivery.accept(response);
              overview = response.overview;
              render();
              delivery.focus();
            },
          );
          break;
        }
        if (selectedItemId !== null) {
          const customer = overview.customers.find(
            (row) => row.customer_id === selectedItemId,
          );
          if (customer === undefined) {
            renderMissingItem('customers', selectedItemId);
            break;
          }
          const detail = appendCollectionHost('customers', selectedItemId);
          renderCustomers(doc, detail, [customer], overview.tiers);
          renderManualCustomerLifecycleControls(
            doc,
            detail,
            { ...overview, customers: [customer] },
            {
              ...(opts.runExtendManualCustomer !== undefined
                ? { runExtendManualCustomer: opts.runExtendManualCustomer }
                : {}),
              ...(opts.runSwapManualCustomerTier !== undefined
                ? { runSwapManualCustomerTier: opts.runSwapManualCustomerTier }
                : {}),
              ...(opts.runCloseManualCustomer !== undefined
                ? { runCloseManualCustomer: opts.runCloseManualCustomer }
                : {}),
              ...(opts.runReissueManualCustomerToken !== undefined
                ? { runReissueManualCustomerToken: opts.runReissueManualCustomerToken }
                : {}),
              ...(opts.runReapplyManualTier !== undefined
                ? { runReapplyManualTier: opts.runReapplyManualTier }
                : {}),
            },
            customerLifecycleFormMessage,
            work,
            applyLifecycleResult,
          );
          break;
        }

        const list = appendCollectionHost('customers', null);
        renderListToolbar(doc, header, opts.runIssueManualCustomer !== undefined
          ? [{ key: 'customers:manual', label: 'Give someone access', hash: sellerCreateAddress('customers', 'manual').hash }]
          : []);
        const source = overview;
        const search = append(doc, list, 'div', 'customer-search');
        const input = append(doc, search, 'input');
        input.type = 'search';
        input.maxLength = 180;
        input.placeholder = 'Search by email, ID or package';
        input.setAttribute('aria-label', 'Search customers');
        input.value = listFilter;
        const count = append(doc, search, 'span', 'customer-meta');
        count.setAttribute('role', 'status');
        const results = append(doc, list, 'div', 'customer-results');
        const packages = new Map(source.tiers.map(t => [t.tier_id, `${t.display_name} ${t.entitlement_key}`]));
        const show = (): void => {
          clearChildren(results);
          const query = listFilter.trim().toLowerCase();
          if (query) {
            // Search all loaded records. Keep the page in the address intact
            // so clearing the query always returns to the original slice.
            const matches = source.customers.filter(c =>
              [c.email, c.customer_id, c.source_customer_id, c.door_id, c.contract_id, c.lifecycle_source,
                c.external_subscription_id, c.access_state, c.tier_id, packages.get(c.tier_id)].some(value => value?.toLowerCase().includes(query)));
            count.textContent = `${matches.length} of ${source.customers.length}`;
            if (!matches.length) {
              appendText(doc, results, 'p', 'No matching customers. Try another ID, email or package.', 'seller-empty');
              return;
            }
            renderCustomers(doc, results, matches.slice(0, listLimit), source.tiers, true);
            if (matches.length > listLimit) {
              appendButton(doc, results, 'Show more customers', () => {
                const firstNew = listLimit;
                listLimit += pageSize;
                show();
                results.querySelectorAll<HTMLElement>(`[${SELLER_COLLECTION_ITEM_LINK_ATTR}]`)[firstNew]?.focus();
              });
            }
            return;
          }
          count.textContent = `${source.customers.length} ${source.customers.length === 1 ? 'customer' : 'customers'}`;
          const paged = localPage(source.customers);
          renderCustomers(doc, results, paged.rows, source.tiers, true);
          if (paged.total > pageSize) renderSellerPager(doc, results, {
            subpage: 'customers', page, pageSize, count: paged.rows.length, total: paged.total,
            hasPrevious: page > 1, hasNext: page * pageSize < paged.total,
          });
        };
        input.addEventListener('input', () => {
          listFilter = input.value;
          listLimit = pageSize;
          if (continuityKey) updateListContinuity(doc, continuityKey, {
            filter: { query: listFilter, limit: listLimit },
          });
          show();
        });
        show();
        break;
      }

      case 'usage': {
        if (selectedItemId !== null) {
          const record = usageRows.find(entry => entry.id === selectedItemId);
          if (!record) renderMissingItem('usage', selectedItemId);
          else updateUsage = renderUsageDetail(doc, appendCollectionHost('usage', selectedItemId), record);
          break;
        }
        const list = appendCollectionHost('usage', null);
        if (usageRows.length === 0) {
          appendText(doc, list, 'p', 'No usage recorded yet. Customer chat turns and tool calls will appear here.', 'seller-empty');
          break;
        }
        renderSearchableList(list, 'usage', usageRows,
          (entry, query) => query.split(/\s+/).every(term => entry.search.includes(term)),
          (results, rows) => { updateUsage = renderUsageList(doc, results, rows, rememberCollection); });
        break;
      }

      case 'setup':
        // Three screens behind three addresses; the bare `setup` is their
        // directory, not one long scroll.
        if (setupSection === null) {
          renderSetupDirectory(doc, dynamicHost, overview);
          break;
        }
        {
          const section = append(doc, dynamicHost, 'div', 'seller-setup-section');
          section.setAttribute(SELLER_SETUP_SECTION_ATTR, setupSection);
          switch (setupSection) {
            case 'defaults':
              if (!opts.runUpdateSellerSettings) {
                renderSettings(doc, section, overview);
              } else {
                defaultsEditor = renderSettingsForm(
                  doc,
                  section,
                  overview,
                  mailInstances,
                  {
                    callerAvailable: opts.runListMailInstances !== undefined,
                    loading: mailListLoading,
                    error: mailListError,
                  },
                  opts.runUpdateSellerSettings,
                  defaultsDraft,
                  refreshButton,
                  opts.runGetOverview,
                  settingsFormMessage,
                  (fresh, draft, message) => {
                    if (disposed) return;
                    settingsFormMessage = message;
                    defaultsDraft = draft;
                    overview = fresh;
                    phase = 'ready';
                    error = null;
                    render();
                  },
                );
              }
              break;
            case 'providers':
              if (
                opts.runProviderImport === undefined
                && opts.runSynchronizeProviderTiers === undefined
                && opts.runSynchronizeStripeEntitlements === undefined
              ) {
                renderUnavailable(
                  'Recued cannot show packages from your payment service',
                  'This paired server does not expose the provider tier seed. Update the server to use this screen.',
                );
                break;
              }
              providerEditor = mountProviderImport({
                doc, parent: section, overview, refresh: refreshButton,
                heading: compactTitle, provider: setupProvider, draft: providerDraft,
                run: opts.runProviderImport,
                sync: opts.runSynchronizeProviderTiers,
                stripe: opts.runSynchronizeStripeEntitlements,
                updated: fresh => { overview = fresh; },
              });
              break;
            case 'gateway':
              renderLlmGateway(doc, section, overview);
              // Surface the acknowledgment only at the monetization boundary: a
              // configured route that has not yet been acknowledged.
              if (
                opts.runAcknowledgeLlmGatewayPaid !== undefined
                && overview.llm_gateway.configured
                && !overview.llm_gateway.paid_acknowledged
              ) {
                renderLlmGatewayAckForm(
                  doc,
                  section,
                  opts.runAcknowledgeLlmGatewayPaid,
                  llmGatewayAckFormMessage,
                  (response, message) => {
                    if (disposed) return;
                    llmGatewayAckFormMessage = message;
                    overview = response.overview;
                    phase = 'ready';
                    error = null;
                    render();
                  },
                );
              }
              break;
          }
        }
        break;
    }
    if (tierEditor) {
      const success = dynamicHost.querySelector?.<HTMLElement>('[data-kind="success"]');
      if (success) {
        const clearResult = (): void => { success.textContent = ''; };
        dynamicHost.querySelector?.('.tier-editor')?.addEventListener('input', clearResult, { once: true });
      }
    }
    if (tierEditor?.changedOnServer) {
      const warning = appendText(doc, header, 'p', 'This package changed while you were editing. Review your draft against the latest values before saving.', 'tier-invalid');
      warning.setAttribute('role', 'alert');
    }
    // The shell first focuses the short loading state. Once the fields
    // arrive, reveal the top of the actual page without taking focus back.
    if (compactHeader && !pendingListRestore && generation === 1
      && doc.activeElement && doc.activeElement === wrapper.closest?.('[data-recued-settings-section]')) {
      header.scrollIntoView?.({ block: 'start', inline: 'nearest' });
    }
    if (
      pendingListRestore
      && phase === 'ready'
      && isListView
    ) {
      pendingListRestore = false;
      const rememberedId = rememberedList?.focusedId;
      const links = Array.from(dynamicHost.querySelectorAll?.(
        `[${SELLER_COLLECTION_ITEM_LINK_ATTR}]`,
      ) ?? []) as HTMLElement[];
      const target = rememberedId === undefined
        ? null
        : links.find((link) =>
            link.getAttribute(SELLER_COLLECTION_ITEM_LINK_ATTR) === rememberedId,
          ) ?? null;
      restoreListScroll(scrollRoot, rememberedList?.scroll);
      focusListTarget(
        target
          ?? (dynamicHost.querySelector?.(`[${SELLER_BACK_ATTR}]`) as HTMLElement | null)
          ?? (dynamicHost.querySelector?.('button, a[href]') as HTMLElement | null),
      );
    }
  };

  const previewCollectionItem = (link: HTMLElement): void => {
    if (!isSellerCollectionSubpage(subpage)) return;
    const itemId = link.getAttribute(SELLER_COLLECTION_ITEM_LINK_ATTR);
    if (itemId === null) return;
    rememberCollection(itemId);
    if (subpage === 'usage') {
      const record = usageRows.find(entry => entry.id === itemId);
      if (record) preview.open(usagePreview(record), link);
      return;
    }
    const noun = SELLER_ITEM_NOUN[subpage];
    const order = subpage === 'orders' ? orders?.find(row => row.order_key === itemId) : null;
    const tier = subpage === 'tiers' ? overview?.tiers.find(t => t.tier_id === itemId) : null;
    const offer = subpage === 'offers' ? overview?.offers?.find(o => o.offer_id === itemId) : null;
    const title = tier?.display_name ?? offer?.display_name ?? (order && overview ? orderOffer(order, overview) : link.textContent?.trim() || itemId);
    preview.open({
      id: itemId,
      eyebrow: `${noun.charAt(0).toLocaleUpperCase()}${noun.slice(1)}`,
      title,
      facts: overview === null ? [{ label: 'ID', value: itemId }] : sellerItemFacts(subpage, itemId, overview, orders),
      primaryLabel: `Open ${noun}`,
    }, link);
  };

  const collectionLinkFrom = (target: EventTarget | null): HTMLElement | null => {
    const element = target as HTMLElement | null;
    if (element === null || typeof element.closest !== 'function') return null;
    return element.closest(
      `[${SELLER_COLLECTION_ITEM_LINK_ATTR}]`,
    ) as HTMLElement | null;
  };

  const onCollectionClick = (event: Event): void => {
    const mouse = event as MouseEvent;
    if (
      (typeof mouse.button === 'number' && mouse.button !== 0)
      || mouse.metaKey
      || mouse.ctrlKey
      || mouse.shiftKey
      || mouse.altKey
    ) return;
    const link = collectionLinkFrom(event.target);
    if (link === null) return;
    event.preventDefault();
    previewCollectionItem(link);
  };

  const onCollectionKeyDown = (event: Event): void => {
    const link = collectionLinkFrom(event.target);
    if (link === null || link !== event.target) return;
    const itemId = link.getAttribute(SELLER_COLLECTION_ITEM_LINK_ATTR);
    if (itemId === null || !isSellerCollectionSubpage(subpage)) return;
    const key = (event as KeyboardEvent).key;
    if (key === ' ') {
      (event as KeyboardEvent).preventDefault();
      previewCollectionItem(link);
    } else if (key === 'Enter') {
      (event as KeyboardEvent).preventDefault();
      rememberCollection(itemId);
      navigate(sellerDetailAddress(subpage, itemId).hash, 'push');
    }
  };

  wrapper.addEventListener('click', onCollectionClick);
  wrapper.addEventListener('keydown', onCollectionKeyDown);

  const refresh = async (): Promise<void> => {
    if (disposed || customerPending || closingOrder() || tierBusy() || offerBusy() || defaultsBusy() || providerBusy()) return;
    if (providerEditor) providerDraft = providerEditor.draft();
    if (defaultsEditor) defaultsDraft = defaultsEditor.draft();
    if (offerEditor) offerDraft = offerEditor.draft();
    if (tierEditor) tierDraft = tierEditor.draft();
    if (readCustomerDraft) {
      customerDraft = readCustomerDraft();
      readCustomerDraft = null;
    }
    const ownGeneration = ++generation;
    phase = 'loading';
    error = null;

    settingsFormMessage = null;
    offerMessage = null;
    tierFormMessage = null;
    tierUsageFormMessage = null;
    passTierFormMessage = null;
    passTierCreatedTemplateId = null;
    createdTierId = null;
    tierReapplyFormMessage = null;
    customerLifecycleFormMessage = null;
    llmGatewayAckFormMessage = null;
    mailListLoading = setupSection === 'defaults'
      && opts.runListMailInstances !== undefined;
    mailListError = null;
    ordersError = null;
    render();
    const overviewLoad = Promise.resolve().then(() => opts.runGetOverview()).then(
      (next) => {
        if (disposed || ownGeneration !== generation) return;
        overview = next;
        if (delivery.active()) delivery.reconcile(next.customers);
        error = null;
      },
      (err) => {
        if (disposed || ownGeneration !== generation) return;
        error = humanizeRpcError(err);
      },
    );
    const mailLoad = setupSection !== 'defaults' || opts.runListMailInstances === undefined
      ? Promise.resolve()
      : Promise.resolve()
          .then(() => opts.runListMailInstances!())
          .then(
            ({ instances }) => {
              if (disposed || ownGeneration !== generation) return;
              mailInstances = normalizeSellerMailInstances(instances);
              mailListLoading = false;
              mailListError = null;
            },
            (err) => {
              if (disposed || ownGeneration !== generation) return;
              // Best-effort + last-known-good: a transient list failure must not
              // erase previously verified send-capable options.
              mailListLoading = false;
              mailListError = humanizeRpcError(err);
            },
          );
    const ordersLoad = subpage !== 'orders' || opts.runListOrders === undefined
      ? Promise.resolve()
      : Promise.resolve()
          .then(() => opts.runListOrders!(
            selectedItemId === null
              ? { limit: pageSize, offset: (page - 1) * pageSize }
              : { order_key: selectedItemId, limit: 1 },
          ))
          .then(
            (response) => {
              if (disposed || ownGeneration !== generation) return;
              orders = response.orders;
              reconcileClose(orders);
              ordersTruncated = response.truncated;
              ordersError = null;
            },
            (err) => {
              if (disposed || ownGeneration !== generation) return;
              // Best-effort + last-known-good: a transient orders failure must
              // not gate the whole page, and must not erase a prior good list.
              ordersError = humanizeRpcError(err);
            },
          );
    const load = Promise.all([overviewLoad, mailLoad, ordersLoad]).then(() => {
      if (disposed || ownGeneration !== generation) return;
      phase = error === null ? 'ready' : 'error';
      render();
    });
    pendingLoad = load;
    await load;
  };

  // Keep an open record, preview or list accurate at the UTC boundary
  // without a network read or replacing focused controls.
  let usageTimer: number | undefined;
  const checkUsageDay = (): void => {
    const view = doc.defaultView;
    if (!view || disposed) return;
    view.clearTimeout(usageTimer);
    const now = Date.now();
    updateUsage?.(now);
    const active = preview.activeId();
    if (active) {
      const record = usageRows.find(entry => entry.id === active);
      if (record) preview.update(usagePreview(record));
    }
    usageTimer = view.setTimeout(checkUsageDay, 86_400_000 - now % 86_400_000);
  };
  if (subpage === 'usage' && doc.defaultView) {
    checkUsageDay();
    doc.addEventListener?.('visibilitychange', checkUsageDay);
  }
  pendingLoad = refresh();

  return {
    getState: () => ({
      phase,
      subpage,
      selectedItemId,
      page,
      tab: detailTab,
      create: createVariant,
      setupSection,
      setupProvider,
      overview,
      error,
    }),
    refresh,
    whenLoaded: () => pendingLoad,
    hasInFlightWork: () => customerPending || closingOrder() || tierBusy() || offerBusy() || defaultsBusy() || providerBusy(),
    unsavedChangesPrompt: () => {
      if (!providerBusy() && (providerEditor ? providerEditor.draft().dirty : providerDraft?.dirty)) {
        return 'Discard your unfinished package import?';
      }
      if ((defaultsEditor ? defaultsEditor.draft() : defaultsDraft) && !defaultsBusy()) {
        return 'Discard your unsaved Seller defaults?';
      }
      if ((offerEditor ? offerEditor.draft() : offerDraft) && !offerBusy()) return 'Discard your unsaved checkout link?';
      if ((tierEditor ? tierEditor.draft() : tierDraft) && !tierBusy()) return 'Discard your unsaved package changes?';
      if (delivery.needsDelivery()) return 'Leave without the one-off link? You cannot retrieve it from the customer list.';
      return (readCustomerDraft ? readCustomerDraft() : customerDraft)
        ? 'Discard the unfinished customer access details?' : null;
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      generation += 1;
      if (subpage === 'usage') {
        doc.defaultView?.clearTimeout(usageTimer);
        doc.removeEventListener?.('visibilitychange', checkUsageDay);
      }
      delivery.clear();
      providerEditor?.detach();
      providerEditor = null;
      providerDraft = null;
      defaultsEditor?.detach();
      defaultsEditor = null;
      defaultsDraft = null;
      offerEditor?.detach();
      offerEditor = null;
      offerDraft = null;
      tierEditor?.detach();
      tierEditor = null;
      tierDraft = null;
      readCustomerDraft = null;
      customerDraft = null;
      currentRefresh = null;
      orderClose = null;
      orderResultFocus = null;
      refreshFocusOwner = null;
      wrapper.removeEventListener('click', onCollectionClick);
      wrapper.removeEventListener('keydown', onCollectionKeyDown);
      preview.dispose();
      wrapper.remove();
    },
  };
};

const compact = '[data-recued-seller-compact]';

export const SELLER_PAGE_STYLES = `
${REFERENCE_PROVENANCE_STYLES}
${LIST_PREVIEW_STYLES}
[data-recued-settings-section="seller"] { --wc-control-h: 40px; gap: 16px; font-size: 13px; line-height: 1.5; }
[data-recued-settings-section="seller"] > h2 { margin: 0; font-size: 20px; font-weight: 600; line-height: 1.3; }
[${SELLER_PAGE_ATTR}] {
  display: grid;
  min-width: 0;
}
[${SELLER_PAGE_ATTR}] .seller-page-content {
  display: grid;
  gap: 16px;
  min-width: 0;
}
[${SELLER_PAGE_ATTR}] [${SELLER_DIRECTORY_ATTR}] {
  display: grid;
  gap: 10px;
  min-width: 0;
}
[${SELLER_PAGE_ATTR}] [${SELLER_DIRECTORY_ATTR}] > h3,
[${SELLER_PAGE_ATTR}] [${SELLER_DIRECTORY_ATTR}] > p {
  margin: 0;
}
[${SELLER_PAGE_ATTR}] .seller-directory-list {
  display: grid;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
[${SELLER_PAGE_ATTR}] .seller-directory-list a {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 16px;
  align-items: center;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius-lg, 14px);
  background: var(--surface);
  color: var(--fg);
  padding: 12px;
  text-decoration: none;
}
[${SELLER_PAGE_ATTR}] .seller-directory-list a:hover {
  border-color: var(--border-strong);
  background: var(--surface-hover, var(--bg));
}
[${SELLER_PAGE_ATTR}] .seller-directory-copy {
  display: grid;
  gap: 3px;
  min-width: 0;
}
[${SELLER_PAGE_ATTR}] .seller-directory-copy span,
[${SELLER_PAGE_ATTR}] .seller-directory-meta {
  color: var(--fg-muted);
  font-size: 12px;
  line-height: 1.4;
}
[${SELLER_PAGE_ATTR}] .seller-directory-meta {
  text-align: right;
}
[${SELLER_PAGE_ATTR}] .seller-breadcrumb ol {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 12px;
  color: var(--fg-muted);
}
[${SELLER_PAGE_ATTR}] .seller-breadcrumb li + li::before {
  content: '›';
  margin-right: 4px;
}
[${SELLER_PAGE_ATTR}] .seller-breadcrumb a {
  color: var(--accent);
  text-decoration: none;
}
[${SELLER_PAGE_ATTR}] .seller-breadcrumb a:hover {
  text-decoration: underline;
}
[${SELLER_PAGE_ATTR}] .seller-breadcrumb [aria-current='page'] {
  color: var(--fg);
  font-weight: 600;
}
[${SELLER_PAGE_ATTR}] .seller-subnav,
[${SELLER_PAGE_ATTR}] .seller-detail-tabs,
[${SELLER_PAGE_ATTR}] .seller-list-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
[${SELLER_PAGE_ATTR}] .seller-subnav { grid-column: 1 / -1; }
[${SELLER_PAGE_ATTR}] .seller-subnav a,
[${SELLER_PAGE_ATTR}] .seller-detail-tabs a,
[${SELLER_PAGE_ATTR}] .seller-list-toolbar a {
  min-height: var(--wc-control-h);
  display: inline-flex;
  align-items: center;
  padding: 6px 12px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
  color: var(--fg);
  font-size: 12px;
  font-weight: 600;
  text-decoration: none;
}
[${SELLER_PAGE_ATTR}] .seller-subnav a:hover,
[${SELLER_PAGE_ATTR}] .seller-detail-tabs a:hover,
[${SELLER_PAGE_ATTR}] .seller-list-toolbar a:hover {
  border-color: var(--border-strong);
  background: var(--surface-hover, var(--bg));
}
[${SELLER_PAGE_ATTR}] .seller-subnav a[aria-current='page'],
[${SELLER_PAGE_ATTR}] .seller-detail-tabs a[aria-current='page'] {
  border-color: var(--accent);
  background: var(--accent-weak);
  color: var(--accent);
}
[${SELLER_PAGE_ATTR}] .seller-subnav a:focus-visible,
[${SELLER_PAGE_ATTR}] .seller-detail-tabs a:focus-visible,
[${SELLER_PAGE_ATTR}] .seller-list-toolbar a:focus-visible,
[${SELLER_PAGE_ATTR}] .seller-breadcrumb a:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
[${SELLER_PAGE_ATTR}] .seller-list-toolbar a::before {
  content: '+';
  margin-right: 6px;
  font-weight: 700;
}
[${SELLER_PAGE_ATTR}] .seller-setup-section,
[${SELLER_PAGE_ATTR}] .seller-create {
  display: grid;
  gap: 16px;
}
[${SELLER_PAGE_ATTR}] .seller-directory-list a[data-state='needs_setup'] .seller-directory-meta {
  color: var(--warning, var(--fg));
}
[${SELLER_PAGE_ATTR}] [${SELLER_BACK_ATTR}] {
  box-sizing: border-box;
  min-height: var(--wc-control-h, 40px);
  display: inline-flex;
  align-items: center;
  width: fit-content;
  padding: 4px;
  border-radius: var(--wc-radius, 9px);
  color: var(--accent);
  font-size: 12px;
  font-weight: 600;
  text-decoration: none;
}
[${SELLER_PAGE_ATTR}] [${SELLER_BACK_ATTR}]:hover {
  background: var(--accent-weak);
  text-decoration: underline;
}
[${SELLER_PAGE_ATTR}] [${SELLER_BACK_ATTR}]:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
[${SELLER_PAGE_ATTR}] [${SELLER_COLLECTION_LIST_ATTR}],
[${SELLER_PAGE_ATTR}] [${SELLER_COLLECTION_DETAIL_ATTR}] {
  display: grid;
  gap: 16px;
  min-width: 0;
}
[${SELLER_PAGE_ATTR}] [${SELLER_COLLECTION_ITEM_LINK_ATTR}] {
  box-sizing: border-box;
  min-height: var(--wc-control-h, 40px);
  display: inline-flex;
  align-items: center;
  padding: 4px 2px;
  border-radius: 5px;
  color: var(--accent);
  font-weight: 600;
  text-decoration: none;
}
[${SELLER_PAGE_ATTR}] [${SELLER_COLLECTION_ITEM_LINK_ATTR}]:hover {
  background: var(--accent-weak);
  text-decoration: underline;
}
[${SELLER_PAGE_ATTR}] [${SELLER_PAGER_ATTR}] {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
}
[${SELLER_PAGE_ATTR}] [${SELLER_PAGE_STATUS_ATTR}] {
  margin-right: auto;
  color: var(--fg-muted);
  font-size: 12px;
}
[${SELLER_PAGE_ATTR}] [${SELLER_PAGE_PREVIOUS_ATTR}],
[${SELLER_PAGE_ATTR}] [${SELLER_PAGE_NEXT_ATTR}] {
  box-sizing: border-box;
  min-height: var(--wc-control-h, 40px);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--border-strong);
  border-radius: var(--wc-radius, 9px);
  color: var(--fg);
  font-size: 12px;
  font-weight: 600;
  min-width: 72px;
  padding: 6px 9px;
  text-align: center;
  text-decoration: none;
}
[${SELLER_PAGE_ATTR}] [${SELLER_PAGE_PREVIOUS_ATTR}][aria-disabled="true"],
[${SELLER_PAGE_ATTR}] [${SELLER_PAGE_NEXT_ATTR}][aria-disabled="true"] {
  color: var(--fg-muted);
  opacity: 0.6;
}
[${SELLER_PAGE_ATTR}] .seller-subpage-header {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 16px;
  align-items: start;
}
[${SELLER_PAGE_ATTR}] .seller-subpage-heading {
  display: grid;
  gap: 4px;
  min-width: 0;
}
[${SELLER_PAGE_ATTR}] .seller-subpage-heading h3,
[${SELLER_PAGE_ATTR}] .seller-subpage-description {
  margin: 0;
}
[${SELLER_PAGE_ATTR}] .seller-subpage-heading h3 {
  font-size: 16px;
  font-weight: 600;
  line-height: 1.4;
}
[${SELLER_PAGE_ATTR}] .seller-subpage-description,
[${SELLER_PAGE_ATTR}] .seller-section-copy,
[${SELLER_PAGE_ATTR}] .seller-form-intro,
[${SELLER_PAGE_ATTR}] .seller-table-detail {
  color: var(--fg-muted);
  line-height: 1.45;
}
[${SELLER_PAGE_ATTR}] .seller-toolbar {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
}
[${SELLER_PAGE_ATTR}] button,
[${SELLER_PAGE_ATTR}] .seller-toolbar button,
[${SELLER_PAGE_ATTR}] .seller-form-footer button,
[${SELLER_PAGE_ATTR}] .seller-offer-actions button,
[${SELLER_PAGE_ATTR}] .seller-readiness-meta a {
  appearance: none;
  border: 1px solid var(--border-strong);
  border-radius: var(--wc-radius, 9px);
  background: var(--surface);
  color: var(--fg);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  min-height: var(--wc-control-h, 40px);
  padding: 6px 12px;
  max-width: 100%;
  white-space: normal;
  overflow-wrap: anywhere;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  text-decoration: none;
  cursor: pointer;
}
[${SELLER_PAGE_ATTR}] .seller-toolbar button:disabled,
[${SELLER_PAGE_ATTR}] .seller-form-footer button:disabled,
[${SELLER_PAGE_ATTR}] .seller-offer-actions button:disabled {
  opacity: 0.62;
  cursor: default;
}
/* Keep the shared phone control scale for buttons and the fields below. */
@media (max-width: 640px) {
  [data-recued-settings-section="seller"] { --wc-control-h: 44px; }
  [${SELLER_PAGE_ATTR}] button,
  [${SELLER_PAGE_ATTR}] .seller-toolbar button,
  [${SELLER_PAGE_ATTR}] .seller-form-footer button,
  [${SELLER_PAGE_ATTR}] .seller-offer-actions button,
  [${SELLER_PAGE_ATTR}] .seller-readiness-meta a {
    min-height: 44px;
  }
}
[${SELLER_PAGE_ATTR}] .seller-section {
  display: grid;
  gap: 12px;
  min-width: 0;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius-lg, 14px);
  background: var(--surface);
}
[${SELLER_PAGE_ATTR}] .seller-section > h4 {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}
[${SELLER_PAGE_ATTR}] .seller-action-disclosure > summary {
  box-sizing: border-box;
  min-height: var(--wc-control-h, 40px);
  padding: 8px 4px;
  border-radius: var(--wc-radius, 9px);
  cursor: pointer;
  font-size: 14px;
  font-weight: 600;
  list-style-position: inside;
}
[${SELLER_PAGE_ATTR}] .seller-action-disclosure[open] > summary {
  margin-bottom: 2px;
}
[${SELLER_PAGE_ATTR}] .seller-lifecycle-action {
  display: grid;
  gap: 8px;
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius, 9px);
  padding: 12px;
  background: var(--surface);
}
[${SELLER_PAGE_ATTR}] .seller-lifecycle-action > summary {
  box-sizing: border-box;
  min-height: var(--wc-control-h, 40px);
  padding: 8px 4px;
  border-radius: var(--wc-radius, 9px);
  cursor: pointer;
  color: var(--fg);
  font-size: 13px;
  font-weight: 600;
}
[${SELLER_PAGE_ATTR}] .seller-order-bucket {
  display: grid;
  gap: 6px;
  min-width: 0;
}
[${SELLER_PAGE_ATTR}] .seller-order-bucket h5 {
  margin: 6px 0 0;
  color: var(--fg);
  font-size: 13px;
  font-weight: 600;
}
[${SELLER_PAGE_ATTR}] .seller-stat[data-bucket="needs_owner"] dd {
  color: var(--warning, #8a5a00);
}
[${SELLER_PAGE_ATTR}] .seller-stat[data-bucket="timed_out"] dd {
  color: var(--fg-muted);
}
[${SELLER_PAGE_ATTR}] .seller-offer-actions {
  display: flex;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 8px;
}
[${SELLER_PAGE_ATTR}] .seller-related-links {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
[${SELLER_PAGE_ATTR}] .seller-related-links a {
  box-sizing: border-box;
  min-height: var(--wc-control-h, 40px);
  display: inline-flex;
  align-items: center;
  padding: 4px;
  border-radius: 5px;
  color: var(--accent);
  font-size: 12px;
  font-weight: 600;
  text-decoration: none;
}
[${SELLER_PAGE_ATTR}] .seller-related-links a:hover {
  background: var(--accent-weak);
  text-decoration: underline;
}
[${SELLER_PAGE_ATTR}] .seller-stat-grid,
[${SELLER_PAGE_ATTR}] .seller-kv-grid {
  margin: 0;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 138px), 1fr));
  gap: 12px;
}
[${SELLER_PAGE_ATTR}] .seller-stat,
[${SELLER_PAGE_ATTR}] .seller-kv-item {
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius, 9px);
  background: var(--surface);
  padding: 12px;
}
[${SELLER_PAGE_ATTR}] dt {
  margin: 0 0 4px;
  color: var(--fg-muted);
  font-size: 12px;
}
[${SELLER_PAGE_ATTR}] dd {
  margin: 0;
  color: var(--fg);
  font-weight: 600;
  overflow-wrap: anywhere;
}
[${SELLER_PAGE_ATTR}] .seller-stat dd {
  font-size: 18px;
  line-height: 1.2;
}
[${SELLER_PAGE_ATTR}] .seller-stat dd a {
  color: inherit;
  text-decoration: none;
}
[${SELLER_PAGE_ATTR}] .seller-stat dd a:hover {
  color: var(--accent);
  text-decoration: underline;
}
[${SELLER_PAGE_ATTR}] .seller-readiness-list {
  display: grid;
  gap: 8px;
}
[${SELLER_PAGE_ATTR}] .seller-readiness-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 12px;
  align-items: center;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius, 9px);
  padding: 12px;
  background: var(--surface);
}
[${SELLER_PAGE_ATTR}] .seller-readiness-main {
  display: grid;
  gap: 3px;
  min-width: 0;
}
[${SELLER_PAGE_ATTR}] .seller-readiness-main span {
  color: var(--fg-muted);
  overflow-wrap: anywhere;
}
[${SELLER_PAGE_ATTR}] .seller-readiness-meta {
  display: flex;
  align-items: center;
  gap: 8px;
}
[${SELLER_PAGE_ATTR}] .seller-chip {
  border: 1px solid var(--border);
  border-radius: 999px;
  padding: 3px 8px;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}
[${SELLER_PAGE_ATTR}] [data-state="ready"] .seller-chip {
  color: var(--success, #147a3d);
}
[${SELLER_PAGE_ATTR}] [data-state="needs_setup"] .seller-chip {
  color: var(--warning, #8a5a00);
}
[${SELLER_PAGE_ATTR}] [data-state="not_wired"] .seller-chip {
  color: var(--fg-muted);
}
[${SELLER_PAGE_ATTR}] .seller-settings-form-grid,
[${SELLER_PAGE_ATTR}] .seller-tier-form-grid,
[${SELLER_PAGE_ATTR}] .seller-tier-bulk-adjust-grid,
[${SELLER_PAGE_ATTR}] .seller-customer-form-grid,
[${SELLER_PAGE_ATTR}] .seller-customer-lifecycle-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 230px), 1fr));
  gap: 12px 16px;
  align-items: start;
  min-width: 0;
}
[${SELLER_PAGE_ATTR}] .seller-form-field {
  display: grid;
  gap: 6px;
  align-content: start;
  min-width: 0;
  color: var(--fg-muted);
  font-size: 12px;
  font-weight: 600;
}
[${SELLER_PAGE_ATTR}] .seller-form-field-wide {
  grid-column: 1 / -1;
}
[${SELLER_PAGE_ATTR}] .seller-form-field input,
[${SELLER_PAGE_ATTR}] .seller-form-field select,
[${SELLER_PAGE_ATTR}] .seller-form-field textarea {
  min-height: var(--wc-control-h, 40px);
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius, 9px);
  background: var(--surface);
  color: var(--fg);
  font: inherit;
  font-size: 13px;
  font-weight: 400;
  line-height: 1.5;
  padding: 6px 10px;
}
[${SELLER_PAGE_ATTR}] .seller-form-field select {
  height: var(--wc-control-h, 40px);
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}
[${SELLER_PAGE_ATTR}] .seller-form-help { font-weight: 400; line-height: 1.5; }
[${SELLER_PAGE_ATTR}] .seller-form-field textarea {
  resize: vertical;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
}
[${SELLER_PAGE_ATTR}] .seller-form-checks,
[${SELLER_PAGE_ATTR}] .seller-form-footer {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
[${SELLER_PAGE_ATTR}] .seller-advanced-settings {
  border: 1px solid var(--border);
  border-radius: var(--wc-radius, 9px);
  padding: 12px;
  background: var(--surface);
}
[${SELLER_PAGE_ATTR}] .seller-advanced-settings summary {
  box-sizing: border-box;
  min-height: var(--wc-control-h, 40px);
  padding: 8px 4px;
  border-radius: var(--wc-radius, 9px);
  cursor: pointer;
  font-size: 12px;
  font-weight: 600;
}
[${SELLER_PAGE_ATTR}] .seller-advanced-settings[open] summary {
  margin-bottom: 10px;
}
[${SELLER_PAGE_ATTR}] .seller-form-check {
  box-sizing: border-box;
  min-height: var(--wc-control-h, 40px);
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 4px 2px;
  color: var(--fg);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
[${SELLER_PAGE_ATTR}] .seller-reapply-options {
  display: grid;
  gap: 4px;
}
[${SELLER_PAGE_ATTR}] .seller-reapply-option > .seller-table-detail {
  margin: 0 0 0 25px;
}
/* The preview table scrolls in its own box, and the form stays the page's width.
   ⚠ A <details> lays out its content as ONE grid item (the content slot), so a
   min-width on anything inside cannot help. With the default auto track, that
   item is as wide as the table, and every line of the form went past a phone's
   edge with it (live, 2026-09-24). A track with no minimum stops that. */
[${SELLER_PAGE_ATTR}] [${SELLER_TIER_REAPPLY_FORM_ATTR}] {
  grid-template-columns: minmax(0, 1fr);
}
[${SELLER_PAGE_ATTR}] .seller-form-check input {
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: var(--accent);
  cursor: inherit;
}
[${SELLER_PAGE_ATTR}] .seller-section-copy,
[${SELLER_PAGE_ATTR}] .seller-form-intro,
[${SELLER_PAGE_ATTR}] .seller-form-status { margin: 0; }
[${SELLER_PAGE_ATTR}] .seller-form-status:empty { display: none; }
[${SELLER_PAGE_ATTR}] .seller-action-disclosure,
[${SELLER_PAGE_ATTR}] .seller-lifecycle-action { gap: 0; }
[${SELLER_PAGE_ATTR}] .seller-advanced-settings[open] > :not(summary) + :not(summary) { margin-top: 12px; }
[${SELLER_PAGE_ATTR}] .seller-action-disclosure[open] > :not(summary),
[${SELLER_PAGE_ATTR}] .seller-lifecycle-action[open] > :not(summary) { margin-top: 12px; }
[${SELLER_PAGE_ATTR}] .seller-form-status {
  min-height: 18px;
  color: var(--fg-muted);
  overflow-wrap: anywhere;
}
[${SELLER_PAGE_ATTR}] .seller-form-status[role="alert"] {
  color: var(--danger);
  font-weight: 600;
}
[${SELLER_PAGE_ATTR}] .seller-form-status[data-kind="success"] {
  color: var(--success, #147a3d);
  font-weight: 600;
}
[${SELLER_PAGE_ATTR}] .seller-contract-link {
  box-sizing: border-box;
  min-height: var(--wc-control-h, 40px);
  display: inline-flex;
  align-items: center;
  padding: 4px 2px;
  border-radius: 5px;
  color: var(--accent);
  font-weight: 600;
  text-decoration: none;
}
[${SELLER_PAGE_ATTR}] .seller-contract-link:hover {
  background: var(--accent-weak);
  text-decoration: underline;
}
[${SELLER_PAGE_ATTR}] .seller-paid-workflow-table a {
  box-sizing: border-box;
  min-height: var(--wc-control-h, 40px);
  display: inline-flex;
  align-items: center;
  padding: 4px 2px;
  border-radius: 5px;
  color: var(--accent);
  font-weight: 600;
  text-decoration: none;
  white-space: nowrap;
}
[${SELLER_PAGE_ATTR}] .seller-paid-workflow-table a:hover {
  background: var(--accent-weak);
  text-decoration: underline;
}
[${SELLER_PAGE_ATTR}] .seller-action-disclosure > summary:focus-visible,
[${SELLER_PAGE_ATTR}] .seller-lifecycle-action > summary:focus-visible,
[${SELLER_PAGE_ATTR}] .seller-advanced-settings summary:focus-visible,
[${SELLER_PAGE_ATTR}] [${SELLER_COLLECTION_ITEM_LINK_ATTR}]:focus-visible,
[${SELLER_PAGE_ATTR}] .seller-related-links a:focus-visible,
[${SELLER_PAGE_ATTR}] .seller-contract-link:focus-visible,
[${SELLER_PAGE_ATTR}] .seller-paid-workflow-table a:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
[${SELLER_PAGE_ATTR}] .seller-table-wrap {
  min-width: 0;
  max-width: 100%;
  overflow-x: auto;
}
[${SELLER_PAGE_ATTR}] table {
  width: 100%;
  min-width: 720px;
  border-collapse: collapse;
  font-size: 12px;
}
[${SELLER_PAGE_ATTR}] th,
[${SELLER_PAGE_ATTR}] td {
  padding: 7px 8px;
  border-bottom: 1px solid var(--border);
  text-align: left;
  vertical-align: top;
  overflow-wrap: anywhere;
}
[${SELLER_PAGE_ATTR}] th {
  color: var(--fg-muted);
  font-weight: 600;
}
[${SELLER_PAGE_ATTR}] .seller-empty {
  margin: 0;
  color: var(--fg-muted);
}
[${SELLER_PAGE_ATTR}] .seller-empty[role="status"]:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
  border-radius: var(--wc-radius, 9px);
}
[${SELLER_PAGE_ATTR}] .seller-error {
  border-left: 3px solid var(--danger);
  background: var(--surface);
  margin: 0;
  padding: 12px;
  border-radius: var(--wc-radius, 9px);
  color: var(--fg);
  font-weight: 600;
}
@media (max-width: 640px) {
  [${SELLER_PAGE_ATTR}] .seller-section { padding: 12px; }
  [${SELLER_PAGE_ATTR}] :is(summary, .seller-form-check) { min-height: var(--wc-control-h, 44px); }
  [${SELLER_PAGE_ATTR}] .seller-form-footer > button { width: 100%; }
}
@media (max-width: 720px) {
  [${SELLER_PAGE_ATTR}] .seller-directory-list a {
    grid-template-columns: 1fr;
    gap: 8px;
  }
  [${SELLER_PAGE_ATTR}] .seller-directory-meta {
    text-align: left;
  }
  [${SELLER_PAGE_ATTR}] .seller-subpage-header {
    grid-template-columns: 1fr;
  }
  [${SELLER_PAGE_ATTR}] .seller-toolbar {
    justify-content: flex-start;
  }
  [${SELLER_PAGE_ATTR}] .seller-readiness-row {
    grid-template-columns: 1fr;
  }
  [${SELLER_PAGE_ATTR}] .seller-readiness-meta {
    justify-content: flex-start;
  }
}
[data-recued-settings-section="seller"]:has(${compact}) > h2 { display: none; }
${compact} {
  container: seller-compact / inline-size;
  overflow-wrap: anywhere;
}
${compact} :where(*) { min-width: 0; box-sizing: border-box; }
${compact} .seller-page-content { gap: 12px; }
${compact} .seller-subpage-header {
  grid-template-columns: minmax(0,1fr) auto;
  align-items: center;
  gap: 8px 12px;
}
${compact} .seller-subpage-heading { display: contents; }
${compact} [data-recued-seller-back] { grid-area: 1 / 1; justify-self: start; }
${compact} .seller-toolbar { grid-area: 1 / 2; gap: 8px; justify-self: end; }
${compact} .seller-subpage-header h2 {
  grid-area: 2 / 1 / auto / -1;
  margin: 0;
  font-size: 21px;
  line-height: 1.3;
  letter-spacing: -.025em;
}
${compact} .seller-subpage-header:has(.seller-list-toolbar) h2 { grid-column-end: 2; }
${compact} .seller-list-toolbar { grid-area: 2 / 2; justify-self: end; }
${compact} .seller-menu > summary {
  min-height: var(--wc-control-h);
  align-content: center;
  cursor: pointer;
  color: var(--accent);
  font-size: 12px;
  font-weight: 600;
}
${compact} .seller-toolbar:has(.seller-menu[open]) {
  grid-area: 2 / 1 / auto / -1;
  align-items: start;
  flex-direction: row-reverse;
  width: 100%;
}
${compact} .seller-subpage-header:has(.seller-menu[open]) :is(h2, .seller-list-toolbar) {
  grid-row: 3;
}
${compact} .seller-menu[open] { flex: 1; }
${compact} :is(button, a, summary, input, select, code):focus-visible,
${compact} .customer-receipt:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
[data-recued-settings-section="seller"]:has(${compact}):focus-visible {
  outline: none;
}
[data-recued-settings-section="seller"]:focus-visible ${compact} .seller-subpage-heading h2 {
  padding-inline-start: 10px;
  box-shadow: inset 3px 0 var(--accent);
}
@container seller-compact (max-width: 322px) {
  ${compact} .seller-subpage-header { gap: 4px; }
  ${compact} .seller-subpage-header [data-recued-seller-back] { grid-column: 1 / -1; }
  ${compact} .seller-toolbar { grid-area: 2 / 1 / auto / -1; justify-self: start; }
  ${compact} .seller-subpage-header h2 { grid-area: 3 / 1 / auto / -1; }
  ${compact} .seller-subpage-header:has(.seller-list-toolbar) h2 { grid-column: 1 / -1; }
  ${compact} .seller-subpage-header .seller-list-toolbar { grid-area: 4 / 1 / auto / -1; justify-self: start; margin-top: 6px; }
  ${compact} .seller-subpage-header:has(.seller-menu[open]) .seller-list-toolbar { grid-row: 4; }
}
${SELLER_CUSTOMER_STYLES}
${SELLER_ORDER_STYLES}
${SELLER_OFFER_STYLES}
${SELLER_TIER_STYLES}
${SELLER_USAGE_STYLES}
${SELLER_DEFAULTS_STYLES}
${SELLER_PROVIDER_IMPORT_STYLES}
`;
