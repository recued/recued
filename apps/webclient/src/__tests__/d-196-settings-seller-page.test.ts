/** D-196 S2 - Settings -> Seller page. */

import { describe, expect, it, vi } from 'vitest';
import { LLM_GATEWAY_PAID_ACK_VERSION, RpcError, SELLER_DEFAULT_DOOR_ID } from '@recued/contracts';
import type {
  SellerCreatePassTierResponse,
  SellerCustomer,
  SellerManualTierReapplyCustomer,
  SellerManualTierReapplyResponse,
  SellerListOrdersResponse,
  SellerManualCustomerIssueResponse,
  SellerManualCustomerReissueTokenResponse,
  SellerOrder,
  SellerOverview,
  SellerTier,
} from '@recued/contracts';

import {
  SELLER_CONTRACT_LINK_ATTR,
  SELLER_ACCESS_OFFERS_ATTR,
  SELLER_CUSTOMER_FORM_ATTR,
  SELLER_CUSTOMER_FORM_FIELD_ATTR,
  SELLER_CUSTOMER_FORM_STATUS_ATTR,
  SELLER_CUSTOMER_FORM_SUBMIT_ATTR,
  SELLER_CUSTOMER_LIFECYCLE_FIELD_ATTR,
  SELLER_CUSTOMER_LIFECYCLE_FORM_ATTR,
  SELLER_CUSTOMER_LIFECYCLE_STATUS_ATTR,
  SELLER_CUSTOMER_LIFECYCLE_SUBMIT_ATTR,
  SELLER_MESSAGE_MODAL_ATTR,
  SELLER_MESSAGE_MODAL_CONFIRM_ATTR,
  SELLER_MESSAGE_MODAL_CANCEL_ATTR,
  SELLER_CUSTOMER_ROW_ATTR,
  SELLER_ERROR_ATTR,
  SELLER_LLM_GATEWAY_ATTR,
  SELLER_LLM_GATEWAY_ACK_FORM_ATTR,
  SELLER_LLM_GATEWAY_ACK_SUBMIT_ATTR,
  SELLER_MAIL_CHOOSER_STATUS_ATTR,
  SELLER_PAGE_STATE_ATTR,
  SELLER_PAGE_SUBPAGE_ATTR,
  SELLER_SUBPAGE_HEADER_ATTR,
  SELLER_BACK_ATTR,
  SELLER_BREADCRUMB_LINK_ATTR,
  SELLER_SUBNAV_LINK_ATTR,
  SELLER_DETAIL_TAB_ATTR,
  SELLER_CREATE_LINK_ATTR,
  SELLER_CREATE_PAGE_ATTR,
  SELLER_LIST_TOOLBAR_ATTR,
  SELLER_SETUP_DIRECTORY_ATTR,
  SELLER_SETUP_ROW_ATTR,
  SELLER_SETUP_SECTION_ATTR,
  SELLER_SETTINGS_ATTR,
  SELLER_READINESS_SETUP_LINK_ATTR,
  SELLER_COLLECTION_DETAIL_ATTR,
  SELLER_COLLECTION_ITEM_LINK_ATTR,
  SELLER_COLLECTION_LIST_ATTR,
  SELLER_DIRECTORY_ATTR,
  SELLER_DIRECTORY_ROW_ATTR,
  SELLER_PAGE_NEXT_ATTR,
  SELLER_PAGE_PREVIOUS_ATTR,
  SELLER_PAGE_STATUS_ATTR,
  SELLER_PAGER_ATTR,
  SELLER_OFFERS_ATTR,
  SELLER_OFFER_DEFINITION_LINK_ATTR,
  SELLER_OFFER_FULFILLMENT_LINK_ATTR,
  SELLER_OFFER_ROW_ATTR,
  SELLER_OFFER_STATE_ACTION_ATTR,
  SELLER_OFFER_STATE_STATUS_ATTR,
  SELLER_OFFER_CHECKOUT_ATTR,
  SELLER_OFFER_CHECKOUT_INPUT_ATTR,
  SELLER_OFFER_CHECKOUT_ACTION_ATTR,
  SELLER_OFFER_CHECKOUT_STATUS_ATTR,
  SELLER_ORDERS_ATTR,
  SELLER_ORDERS_STATUS_ATTR,
  SELLER_ORDER_BUCKET_GROUP_ATTR,
  SELLER_ORDER_CLOSE_ACTION_ATTR,
  SELLER_ORDER_CLOSE_RECIPE_ID,
  SELLER_SWAP_RESTAMP_HINT_ATTR,
  SELLER_ORDER_ROW_ATTR,
  SELLER_READINESS_ROW_ATTR,
  SELLER_REFRESH_ATTR,
  SELLER_SUMMARY_ATTR,
  SELLER_SUMMARY_LINK_ATTR,
  SELLER_SETTINGS_FORM_ATTR,
  SELLER_SETTINGS_FORM_FIELD_ATTR,
  SELLER_SETTINGS_FORM_STATUS_ATTR,
  SELLER_SETTINGS_FORM_SUBMIT_ATTR,
  SELLER_PROVIDER_TIER_SYNC_FIELD_ATTR,
  SELLER_PROVIDER_TIER_SYNC_FORM_ATTR,
  SELLER_PROVIDER_TIER_SYNC_STATUS_ATTR,
  SELLER_PROVIDER_TIER_SYNC_SUBMIT_ATTR,
  type SellerProviderTierSynchronizeCaller,
  type SellerProviderImportCaller,
  SELLER_TIER_FORM_ATTR,
  SELLER_TIER_FORM_FIELD_ATTR,
  SELLER_TIER_FORM_STATUS_ATTR,
  SELLER_TIER_FORM_SUBMIT_ATTR,
  SELLER_PASS_TIER_FORM_ATTR,
  SELLER_PASS_TIER_FORM_FIELD_ATTR,
  SELLER_PASS_TIER_FORM_STATUS_ATTR,
  SELLER_PASS_TIER_FORM_SUBMIT_ATTR,
  SELLER_CUSTOMER_REAPPLY_PREVIEW_ATTR,
  SELLER_TIER_REAPPLY_FIELD_ATTR,
  SELLER_TIER_REAPPLY_FORM_ATTR,
  SELLER_TIER_REAPPLY_PICK_ATTR,
  SELLER_TIER_REAPPLY_PREVIEW_ATTR,
  SELLER_TIER_REAPPLY_ROW_ATTR,
  SELLER_TIER_REAPPLY_STATUS_ATTR,
  SELLER_TIER_REAPPLY_SUBMIT_ATTR,
  SELLER_TIER_ROW_ATTR,
  SELLER_TIER_USAGE_FORM_ATTR,
  SELLER_TIER_USAGE_FIELD_ATTR,
  SELLER_TIER_USAGE_SUBMIT_ATTR,
  SELLER_TIER_USAGE_STATUS_ATTR,
  SELLER_USAGE_ROW_ATTR,
  type SellerAcknowledgeLlmGatewayPaidCaller,
  type SellerSettingsUpdateCaller,
  type SellerMailListCaller,
  type SellerManualCustomerCloseCaller,
  type SellerManualCustomerExtendCaller,
  type SellerManualCustomerIssueCaller,
  type SellerManualCustomerReissueTokenCaller,
  type SellerManualCustomerSwapTierCaller,
  type SellerManualTierReapplyCaller,
  type SellerListOrdersCaller,
  type SellerManualTierUpsertCaller,
  type SellerCreatePassTierCaller,
  type SellerOfferStateTransitionCaller,
  type SellerOfferCheckoutUrlCaller,
  type SellerStripeSynchronizeCaller,
  mountSellerPage,
} from '../settings/seller-page.js';
import {
  LIST_PREVIEW_ATTR,
  LIST_PREVIEW_FACTS_ATTR,
  LIST_PREVIEW_OPEN_ATTR,
  updateListContinuity,
} from '../shell/list-preview-continuity.js';
import { SECRET_MASK } from '../shell/secret-on-screen.js';

interface FakeElement {
  tagName: string;
  textContent: string;
  disabled: boolean;
  className: string;
  type: string;
  value: string;
  checked: boolean;
  rows: number;
  href: string;
  hidden: boolean;
  children: FakeElement[];
  parent: FakeElement | null;
  attrs: Map<string, string>;
  listeners: Map<string, Array<(ev: unknown) => void>>;
  setAttribute(k: string, v: string): void;
  removeAttribute(k: string): void;
  getAttribute(k: string): string | null;
  hasAttribute(k: string): boolean;
  closest(selector: string): FakeElement | null;
  appendChild(el: FakeElement): FakeElement;
  removeChild(el: FakeElement): FakeElement;
  readonly firstChild: FakeElement | null;
  remove(): void;
  addEventListener(name: string, fn: (ev: unknown) => void): void;
  removeEventListener(name: string, fn: (ev: unknown) => void): void;
  click(): void;
}

const makeFakeElement = (tagName: string): FakeElement => {
  const el: FakeElement = {
    tagName: tagName.toUpperCase(),
    textContent: '',
    disabled: false,
    className: '',
    type: '',
    value: '',
    checked: false,
    rows: 0,
    href: '',
    hidden: false,
    children: [],
    parent: null,
    attrs: new Map(),
    listeners: new Map(),
    setAttribute(k, v) {
      el.attrs.set(k, v);
    },
    removeAttribute(k) {
      el.attrs.delete(k);
    },
    getAttribute(k) {
      return el.attrs.get(k) ?? null;
    },
    hasAttribute(k) {
      return el.attrs.has(k);
    },
    closest(selector) {
      const match = selector.match(/^\[([\w-]+)\]$/);
      if (match === null) return null;
      let candidate: FakeElement | null = el;
      while (candidate !== null) {
        if (candidate.hasAttribute(match[1]!)) return candidate;
        candidate = candidate.parent;
      }
      return null;
    },
    appendChild(child) {
      el.children.push(child);
      child.parent = el;
      return child;
    },
    removeChild(child) {
      const idx = el.children.indexOf(child);
      if (idx < 0) throw new Error('removeChild: not a child');
      el.children.splice(idx, 1);
      child.parent = null;
      return child;
    },
    get firstChild() {
      return el.children[0] ?? null;
    },
    remove() {
      if (el.parent) el.parent.removeChild(el);
    },
    addEventListener(name, fn) {
      const arr = el.listeners.get(name) ?? [];
      arr.push(fn);
      el.listeners.set(name, arr);
    },
    removeEventListener(name, fn) {
      const arr = el.listeners.get(name);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    click() {
      for (const fn of el.listeners.get('click') ?? []) fn({ target: el });
    },
  };
  return el;
};

const makeFakeDocument = () => ({
  createElement: (tag: string) => makeFakeElement(tag),
});

const findAllByAttr = (
  root: FakeElement,
  attr: string,
  value?: string,
  out: FakeElement[] = [],
): FakeElement[] => {
  if (
    root.hasAttribute(attr)
    && (value === undefined || root.getAttribute(attr) === value)
  ) {
    out.push(root);
  }
  for (const child of root.children) findAllByAttr(child, attr, value, out);
  return out;
};

const findByAttr = (
  root: FakeElement,
  attr: string,
  value?: string,
): FakeElement | null => findAllByAttr(root, attr, value)[0] ?? null;

const findAllByTag = (
  root: FakeElement,
  tag: string,
): FakeElement[] => [
  ...(root.tagName === tag.toUpperCase() ? [root] : []),
  ...root.children.flatMap((child) => findAllByTag(child, tag)),
];

const textOf = (root: FakeElement): string =>
  `${root.textContent}${root.children.map(textOf).join('')}`;

/** A claim link paints its server's address and a mask until Show, and every render starts it
 *  hidden (`../shell/secret-on-screen.ts`); this checks the mask, then presses Show. */
const revealClaimLink = (host: FakeElement, root: FakeElement, url: string): void => {
  expect(textOf(root)).not.toContain(url);
  expect(textOf(root)).toContain(`${new URL(url).origin}/${SECRET_MASK}`);
  const show = findByAttr(host, 'data-recued-seller-show-link')!;
  expect(textOf(show)).toBe('Show the link');
  show.click();
  expect(textOf(show)).toBe('Hide the link');
};

/** Every `title` in the tree. A truncated cell is only usable if the full value
 *  survives somewhere copyable, and that somewhere is the tooltip. */
const collectTitles = (root: FakeElement): string[] => [
  ...(root.getAttribute('title') === null ? [] : [root.getAttribute('title')!]),
  ...root.children.flatMap(collectTitles),
];

const flushAsync = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

const overview = (overrides: Partial<SellerOverview> = {}): SellerOverview => ({
  supports_manual_tier_intent: true,
  settings: {
    default_grace_hours: 72,
    sender_mail_instance_id: 'mail-1',
    status_policy_json: { cancelled: 'close' },
    email_policy_json: { claim_link: 'manual' },
    llm_gateway_paid_ack_at: null,
    llm_gateway_paid_ack_version: null,
    created_at: 1_700_000_000_000,
    updated_at: 1_700_000_100_000,
  },
  counts: {
    tiers: 1,
    active_tiers: 1,
    customers: 1,
    active_customers: 1,
    grace_customers: 0,
    closed_customers: 0,
  },
  readiness: [
    {
      key: 'manual_lifecycle',
      state: 'ready',
      label: 'Manual lifecycle',
      detail: 'Manual tiers and customers are available.',
      href: null,
    },
    {
      key: 'mail_sender',
      state: 'ready',
      label: 'Claim/status sender',
      detail: 'A send-capable mail instance is selected.',
      href: '#connections',
    },
    {
      key: 'llm_gateway',
      state: 'needs_setup',
      label: 'LLM gateway',
      detail: 'Configure the model route first.',
      href: '#settings/ai-models',
    },
  ],
  llm_gateway: {
    configured: true,
    config_readable: true,
    default_route: 'slot:slot_1',
    model_alias: 'seller-pro',
    paid_ack_at: null,
    paid_acknowledged: false,
  },
  tiers: [
    {
      tier_id: 'tier-1',
      door_id: 'door-mcp',
      lifecycle_source: 'manual',
      entitlement_key: 'consulting-basic',
      display_name: 'Consulting Basic',
      template_contract_id: 'contract-template-1',
      external_entitlement_id: null,
      usage_policy_json: { chat_turn: { month: 100 } },
      pass_duration_seconds: 2_592_000,
      customer_status_enabled_default: true,
      active: true,
      created_at: 1_700_000_000_000,
      updated_at: 1_700_000_100_000,
    },
  ],
  customers: [
    {
      customer_id: 'customer-1',
      lifecycle_source: 'manual',
      source_customer_id: 'manual-cus-1',
      door_id: 'door-mcp',
      email: 'buyer@example.com',
      tier_id: 'tier-1',
      contract_id: 'contract-customer-1',
      inbound_token_id: 'inbound-1',
      mcp_token_id: 'mcp-1',
      external_subscription_id: null,
      source_status: 'paid',
      current_period_end: 1_701_000_000_000,
      grace_until: null,
      access_state: 'active',
      claim_email_sent_at: null,
      claim_email_marker: null,
      status_email_sent_at: null,
      status_email_marker: null,
      created_at: 1_700_000_000_000,
      updated_at: 1_700_000_100_000,
    },
  ],
  usage_rollups: [
    {
      contract_id: 'contract-customer-1',
      usage_kind: 'chat_turn',
      period_granularity: 'month',
      period_start: 1_700_000_000_000,
      units: 17,
      created_at: 1_700_000_000_000,
      updated_at: 1_700_000_100_000,
    },
  ],
  ...overrides,
});

const makeOrder = (overrides: Partial<SellerOrder> = {}): SellerOrder => ({
  order_key: 'ord:paid-doc:sub_1',
  order_handle: `oh_${'a'.repeat(64)}`,
  offer_id: 'paid-doc',
  origin_kind: 'reception_submission',
  origin_ref: 'sub_1',
  phase: 'awaiting_payment',
  pricing_kind: 'fixed',
  amount_minor: 12_500,
  currency: 'USD',
  fulfillment_recipe_id: null,
  customer_id: null,
  entitlement_key: null,
  provider: 'stripe',
  provider_session_id: 'cs_test_1',
  provider_payment_id: null,
  checkout_url: 'https://buy.stripe.com/test_link',
  fulfillment_config: null,
  artifact_ref: null,
  artifact_hash: null,
  linked_work_entity_kind: null,
  linked_work_entity_id: null,
  error_code: null,
  revision: 1,
  created_at: 1_700_000_000_000,
  updated_at: 1_700_000_100_000,
  paid_at: null,
  expires_at: null,
  ...overrides,
});

const ordersResponse = (
  orders: readonly SellerOrder[],
  truncated = false,
): SellerListOrdersResponse => ({ orders, truncated });

describe('D-196 S2 - Settings -> Seller page', () => {
  it('opens as a Seller feature list without loading optional detail data', async () => {
    const host = makeFakeElement('div');
    const runGetOverview = vi.fn(async () => overview());
    const runListOrders = vi.fn(async () => ordersResponse([]));
    const runListMailInstances = vi.fn(async () => ({ instances: [] }));
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      runGetOverview,
      runListOrders,
      runListMailInstances,
    });

    await mount.whenLoaded();

    expect(runGetOverview).toHaveBeenCalledTimes(1);
    expect(runListOrders).not.toHaveBeenCalled();
    expect(runListMailInstances).not.toHaveBeenCalled();
    expect(mount.getState().phase).toBe('ready');
    expect(findByAttr(host, SELLER_PAGE_STATE_ATTR)?.getAttribute(
      SELLER_PAGE_STATE_ATTR,
    )).toBe('ready');
    expect(mount.getState().subpage).toBeNull();
    expect(findByAttr(host, SELLER_DIRECTORY_ATTR)).not.toBeNull();
    expect(findAllByAttr(host, SELLER_DIRECTORY_ROW_ATTR)).toHaveLength(7);
    expect(findByAttr(host, SELLER_DIRECTORY_ROW_ATTR, 'customers')?.getAttribute(
      'href',
    )).toBe('#settings/seller/customers');
    expect(findByAttr(host, SELLER_SUMMARY_ATTR)).toBeNull();
    expect(findByAttr(host, SELLER_READINESS_ROW_ATTR)).toBeNull();
    expect(findByAttr(host, SELLER_OFFERS_ATTR)).toBeNull();
    expect(findByAttr(host, SELLER_TIER_ROW_ATTR)).toBeNull();
    expect(findByAttr(host, SELLER_CUSTOMER_ROW_ATTR)).toBeNull();
    expect(findByAttr(host, SELLER_USAGE_ROW_ATTR)).toBeNull();
    expect(findByAttr(host, SELLER_LLM_GATEWAY_ATTR)).toBeNull();
    expect(findByAttr(host, SELLER_PAGE_SUBPAGE_ATTR)?.getAttribute(
      SELLER_PAGE_SUBPAGE_ATTR,
    )).toBe('directory');
    const header = findByAttr(host, SELLER_SUBPAGE_HEADER_ATTR, 'directory');
    expect(header).not.toBeNull();
    expect(findAllByTag(header!, 'h3')).toHaveLength(0);

    mount.dispose();
    expect(host.children.length).toBe(0);
  });

  it('keeps tiers, customers, and usage on separate paged lists', async () => {
    const tierHost = makeFakeElement('div');
    const tierMount = mountSellerPage({
      host: tierHost as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'tiers',
      runGetOverview: async () => overview(),
    });
    await tierMount.whenLoaded();
    expect(findByAttr(tierHost, SELLER_TIER_ROW_ATTR, 'tier-1')).not.toBeNull();
    expect(findByAttr(tierHost, SELLER_CUSTOMER_ROW_ATTR)).toBeNull();
    expect(findByAttr(tierHost, SELLER_USAGE_ROW_ATTR)).toBeNull();
    expect(findByAttr(tierHost, SELLER_COLLECTION_LIST_ATTR, 'tiers')).not.toBeNull();
    const tierLink = findByAttr(
      tierHost,
      SELLER_COLLECTION_ITEM_LINK_ATTR,
      'tier-1',
    );
    expect(tierLink?.getAttribute('href')).toBe(
      '#settings/seller/tiers/detail/tier-1',
    );
    expect(tierLink?.getAttribute('aria-label')).toBe(
      'Preview tier tier-1 (Consulting Basic); press Enter to open',
    );
    expect(
      findByAttr(tierHost, SELLER_CONTRACT_LINK_ATTR, 'contract-template-1')
        ?.getAttribute('href'),
    ).toBe('#contracts/contract-template-1');
    tierMount.dispose();

    const customerHost = makeFakeElement('div');
    const customerMount = mountSellerPage({
      host: customerHost as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'customers',
      runGetOverview: async () => overview(),
    });
    await customerMount.whenLoaded();
    expect(findByAttr(
      customerHost,
      SELLER_CUSTOMER_ROW_ATTR,
      'customer-1',
    )).not.toBeNull();
    // Stamped customer contracts are managed here; only tier templates link to
    // Contracts for grant authoring.
    expect(findByAttr(
      customerHost,
      SELLER_CONTRACT_LINK_ATTR,
      'contract-customer-1',
    )).toBeNull();
    expect(textOf(customerHost)).toContain('contract-customer-1');
    expect(findByAttr(customerHost, SELLER_TIER_ROW_ATTR)).toBeNull();
    const customerLink = findByAttr(
      customerHost,
      SELLER_COLLECTION_ITEM_LINK_ATTR,
      'customer-1',
    );
    expect(customerLink?.getAttribute('href')).toBe(
      '#settings/seller/customers/detail/customer-1',
    );
    expect(customerLink?.getAttribute('aria-label')).toBe(
      'Preview customer buyer@example.com · customer-1 (manual-cus-1); press Enter to open',
    );
    customerMount.dispose();

    const usageHost = makeFakeElement('div');
    const usageMount = mountSellerPage({
      host: usageHost as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'usage',
      runGetOverview: async () => overview(),
    });
    await usageMount.whenLoaded();
    expect(findByAttr(usageHost, SELLER_USAGE_ROW_ATTR)).not.toBeNull();
    expect(findByAttr(usageHost, SELLER_CUSTOMER_ROW_ATTR)).toBeNull();
    expect(findByAttr(
      usageHost,
      SELLER_COLLECTION_ITEM_LINK_ATTR,
    )?.getAttribute('aria-label')).toMatch(/Chat turns.*buyer@example\.com.*contract-customer-1.*17 used/);
    usageMount.dispose();
  });

  it('previews a Seller row before its full detail navigation', async () => {
    const host = makeFakeElement('div');
    const onNavigate = vi.fn();
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'customers',
      onNavigate,
      runGetOverview: async () => overview(),
    });
    await mount.whenLoaded();

    const link = findByAttr(
      host,
      SELLER_COLLECTION_ITEM_LINK_ATTR,
      'customer-1',
    )!;
    const wrapper = host.children[0]!;
    const preventDefault = vi.fn();
    for (const listener of wrapper.listeners.get('click') ?? []) {
      listener({ target: link, button: 0, preventDefault });
    }

    const preview = findByAttr(host, LIST_PREVIEW_ATTR)!;
    expect(preventDefault).toHaveBeenCalled();
    expect(preview.hidden).toBe(false);
    expect(preview.getAttribute('data-id')).toBe('customer-1');
    expect(onNavigate).not.toHaveBeenCalled();

    findByAttr(preview, LIST_PREVIEW_OPEN_ATTR)!.click();
    expect(onNavigate).toHaveBeenCalledWith(
      '#settings/seller/customers/detail/customer-1',
      'push',
    );
    mount.dispose();
  });

  /** A preview's facts, label → value, in the order shown. */
  const previewFacts = (preview: FakeElement): Record<string, string> => {
    const list = findByAttr(preview, LIST_PREVIEW_FACTS_ATTR)!;
    const values = findAllByTag(list, 'dd');
    return Object.fromEntries(findAllByTag(list, 'dt').map((term, i) => [textOf(term), textOf(values[i]!)]));
  };
  /** Opens a row's preview the way the page listens for it: one click on the list. */
  const openPreview = (host: FakeElement, itemId: string): FakeElement => {
    const link = findByAttr(host, SELLER_COLLECTION_ITEM_LINK_ATTR, itemId)!;
    for (const listener of host.children[0]!.listeners.get('click') ?? []) {
      listener({ target: link, button: 0, preventDefault: () => undefined });
    }
    return findByAttr(host, LIST_PREVIEW_ATTR)!;
  };

  it('separates daily history from a current monthly bucket with the same start and refreshes its limit', async () => {
    const base = overview();
    const at = new Date();
    const start = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1);
    const month = { ...base.usage_rollups[0]!, period_start: start, units: 3, tokens_total: 0, updated_at: start + 2 };
    const day = { ...month, period_granularity: 'day' as const, units: 4, tokens_total: undefined, updated_at: start + 1 };
    let limit = 3;
    const host = makeFakeElement('div');
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement, document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'usage', runGetOverview: async () => overview({
        tiers: [{ ...base.tiers[0]!, usage_policy_json: { chat_turn: { monthly_limit: limit } } }],
        usage_rollups: [day, month],
      }),
    });
    await mount.whenLoaded();
    const id = (period: string) => `contract-customer-1:chat_turn:${period}:${start}`;
    expect(findByAttr(host, SELLER_USAGE_ROW_ATTR)?.getAttribute(SELLER_USAGE_ROW_ATTR)).toBe(id('month'));
    expect(findByAttr(host, SELLER_USAGE_ROW_ATTR, id('day'))).not.toBeNull();
    expect(previewFacts(openPreview(host, id('day')))).toMatchObject({
      Units: '4', Allowance: expect.stringContaining('Past usage'), 'Reported tokens': 'Not measured',
    });
    expect(previewFacts(openPreview(host, id('month')))).toMatchObject({
      Units: '3', Allowance: '3 of 3 used · 0 left', 'Reported tokens': '0',
    });
    limit = 5;
    await mount.refresh();
    expect(previewFacts(openPreview(host, id('month'))).Allowance).toBe('3 of 5 used · 2 left');
    mount.dispose();
  });

  it('withholds an ambiguous balance, then links the one matching customer and distinguishes zero from absent', async () => {
    const base = overview();
    const at = new Date();
    const start = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1);
    const customer = base.customers[0]!;
    const host = makeFakeElement('div');
    let customers = [customer, { ...customer, customer_id: 'other', email: 'other@example.test' }];
    let policy: SellerTier['usage_policy_json'] = {};
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement, document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'usage', initialItemId: `contract-customer-1:chat_turn:month:${start}`,
      runGetOverview: async () => overview({
        customers, tiers: [{ ...base.tiers[0]!, usage_policy_json: policy }],
        usage_rollups: [{ ...base.usage_rollups[0]!, period_start: start, tokens_input: 0, provider_calls: 2 }],
      }),
    });
    await mount.whenLoaded();
    const related = () => findAllByTag(host, 'a').map(a => a.getAttribute('href')).filter(h => h?.includes('/detail/'));
    expect(related()).toEqual([]);
    expect(textOf(host)).not.toMatch(/@example|Unlimited| left/);
    expect(findAllByTag(host, 'dd').map(textOf)).toEqual(['Not measured', '0', 'Not measured', '2']);
    customers = [customer];
    await mount.refresh();
    expect(related()).toEqual(['#settings/seller/customers/detail/customer-1', '#settings/seller/tiers/detail/tier-1']);
    expect(textOf(host)).toContain('Unlimited');
    policy = { chat_turn: { period_limit: 0 } };
    await mount.refresh();
    expect(textOf(host)).toContain('17 of 0 used');
    expect(textOf(host)).toContain('0 left');
    policy = { chat_turn: { period_limit: 'invalid' } };
    await mount.refresh();
    expect(textOf(host)).not.toMatch(/Unlimited| left/);
    mount.dispose();
  });

  it('previews each Seller item as the item itself, then one button that opens it', async () => {
    // The owner, 2026-09-24: "for a review to make sense it should be [list of
    // tier item] [confirm]". The preview listed where the row sat (its list, its
    // id, the page number) under "Review this tiers item", so there was nothing to
    // review before opening it.
    const base = overview();
    const customer = base.customers[0]!;
    const shop = overview({
      tiers: [base.tiers[0]!, { ...base.tiers[0]!, tier_id: 'tier-2', display_name: 'Nobody yet' }],
      customers: [
        customer,
        { ...customer, customer_id: 'customer-2', access_state: 'grace' },
        { ...customer, customer_id: 'customer-3', access_state: 'closed' },
      ],
      offers: [{
        offer_id: 'paid-document.outcome',
        kind: 'document',
        display_name: 'Paid document',
        description: 'One reviewed and delivered PDF document',
        pricing_kind: 'fixed',
        amount_minor: 12_500,
        currency: 'USD',
        fulfillment_recipe_id: 'generate-paid-document',
        checkout_url: null,
        fulfillment_config: null,
        state: 'draft',
        created_by_recipe_id: 'start-paid-document-fulfillment',
        created_at: 1_700_000_000_000,
        updated_at: 1_700_000_000_000,
      }],
    });
    const cases: ReadonlyArray<{
      subpage: 'tiers' | 'customers' | 'offers' | 'orders' | 'usage';
      id: string;
      noun: string;
      facts: Record<string, string>;
    }> = [
      {
        subpage: 'tiers', id: 'tier-1', noun: 'package',
        facts: {
          Customers: '1 active, 1 in grace, 1 closed', Pass: '30d', Source: 'Manual',
          Template: 'contract-template-1', ID: 'tier-1',
        },
      },
      { subpage: 'tiers', id: 'tier-2', noun: 'package', facts: { Customers: 'None yet' } },
      {
        subpage: 'customers', id: 'customer-2', noun: 'customer',
        facts: { Package: 'Consulting Basic', Access: 'Grace', Email: 'buyer@example.com', ID: 'customer-2' },
      },
      {
        subpage: 'offers', id: 'paid-document.outcome', noun: 'offer',
        facts: {
          State: 'draft', About: 'One reviewed and delivered PDF document',
          Fulfillment: 'generate-paid-document', ID: 'paid-document.outcome',
        },
      },
      {
        subpage: 'orders', id: 'ord:paid-doc:sub_1', noun: 'order',
        // Whole values: the row's cells shorten the handle and the origin.
        facts: {
          Phase: 'awaiting_payment', Provider: 'stripe', Customer: 'Not set',
          Handle: `oh_${'a'.repeat(64)}`, Origin: 'Reception Submission · sub_1',
        },
      },
      {
        subpage: 'usage', id: 'contract-customer-1:chat_turn:month:1700000000000', noun: 'usage record',
        facts: { Kind: 'Chat turns', Units: '17', Contract: 'contract-customer-1' },
      },
    ];
    for (const item of cases) {
      const host = makeFakeElement('div');
      const mount = mountSellerPage({
        host: host as unknown as HTMLElement,
        document: makeFakeDocument() as unknown as Document,
        initialSubpage: item.subpage,
        runGetOverview: async () => shop,
        runListOrders: async () => ordersResponse([makeOrder()]),
      });
      await mount.whenLoaded();
      const preview = openPreview(host, item.id);
      expect(preview.getAttribute('data-id')).toBe(item.id);
      const eyebrow = findAllByTag(preview, 'span').find((el) => el.className === 'list-preview-eyebrow')!;
      expect(textOf(eyebrow).toLowerCase()).toBe(item.noun);
      const facts = previewFacts(preview);
      expect(facts, `${item.subpage} ${item.id}`).toMatchObject(item.facts);
      for (const aboutTheList of ['Collection', 'Record', 'List page']) {
        expect(facts).not.toHaveProperty(aboutTheList);
      }
      expect(textOf(preview)).not.toContain('before you open everything');
      expect(textOf(findByAttr(preview, LIST_PREVIEW_OPEN_ATTR)!)).toBe(`Open ${item.noun}`);
      mount.dispose();
    }
  });

  it('pages a collection list and opens one customer in a focused detail view', async () => {
    const base = overview();
    const customers = [
      base.customers[0]!,
      {
        ...base.customers[0]!,
        customer_id: 'customer-2',
        source_customer_id: 'manual-cus-2',
        contract_id: 'contract-customer-2',
      },
      {
        ...base.customers[0]!,
        customer_id: 'customer-3',
        source_customer_id: 'manual-cus-3',
        contract_id: 'contract-customer-3',
      },
    ];
    const pagedOverview = overview({
      customers,
      counts: {
        ...base.counts,
        customers: 3,
        active_customers: 3,
      },
    });
    const listHost = makeFakeElement('div');
    const listMount = mountSellerPage({
      host: listHost as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'customers',
      initialPage: 2,
      pageSize: 2,
      runGetOverview: async () => pagedOverview,
    });
    await listMount.whenLoaded();

    expect(listMount.getState().page).toBe(2);
    expect(findAllByAttr(listHost, SELLER_CUSTOMER_ROW_ATTR)).toHaveLength(1);
    expect(findByAttr(listHost, SELLER_CUSTOMER_ROW_ATTR, 'customer-3')).not.toBeNull();
    expect(textOf(findByAttr(listHost, SELLER_PAGE_STATUS_ATTR)!)).toBe(
      'Showing 3–3 of 3',
    );
    expect(findByAttr(listHost, SELLER_PAGE_PREVIOUS_ATTR)?.getAttribute('href'))
      .toBe('#settings/seller/customers');
    expect(findByAttr(listHost, SELLER_PAGE_NEXT_ATTR)?.getAttribute('aria-disabled'))
      .toBe('true');
    expect(findByAttr(
      listHost,
      SELLER_COLLECTION_ITEM_LINK_ATTR,
      'customer-3',
    )?.getAttribute('href')).toBe('#settings/seller/customers/detail/customer-3');
    listMount.dispose();

    const detailHost = makeFakeElement('div');
    const detailMount = mountSellerPage({
      host: detailHost as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'customers',
      initialItemId: 'customer-2',
      runGetOverview: async () => pagedOverview,
    });
    await detailMount.whenLoaded();

    expect(findByAttr(
      detailHost,
      SELLER_COLLECTION_DETAIL_ATTR,
      'customer-2',
    )).not.toBeNull();
    expect(findByAttr(detailHost, SELLER_CUSTOMER_ROW_ATTR, 'customer-2')).not.toBeNull();
    expect(findByAttr(detailHost, SELLER_CUSTOMER_ROW_ATTR, 'customer-1')).toBeNull();
    expect(findByAttr(detailHost, SELLER_PAGER_ATTR)).toBeNull();
    expect(findByAttr(detailHost, SELLER_BACK_ATTR)?.getAttribute('href'))
      .toBe('#settings/seller/customers');
    detailMount.dispose();
  });

  it('restores a Seller collection page and scroll only after its rows load', async () => {
    const base = overview();
    const customers = [
      base.customers[0]!,
      {
        ...base.customers[0]!,
        customer_id: 'customer-2',
        source_customer_id: 'manual-cus-2',
        contract_id: 'contract-customer-2',
      },
      {
        ...base.customers[0]!,
        customer_id: 'customer-3',
        source_customer_id: 'manual-cus-3',
        contract_id: 'contract-customer-3',
      },
    ];
    const pagedOverview = overview({
      customers,
      counts: {
        ...base.counts,
        customers: 3,
        active_customers: 3,
      },
    });
    const doc = makeFakeDocument();
    updateListContinuity(
      doc as unknown as Document,
      'seller:customers',
      {
        page: 2,
        focusedId: 'customer-3',
        scroll: { top: 515, left: 3 },
      },
    );
    let resolveOverview!: (value: SellerOverview) => void;
    const overviewLoad = new Promise<SellerOverview>((resolve) => {
      resolveOverview = resolve;
    });
    const scrollRoot = makeFakeElement('main') as FakeElement & {
      scrollTop: number;
      scrollLeft: number;
    };
    scrollRoot.scrollTop = 0;
    scrollRoot.scrollLeft = 0;
    const host = makeFakeElement('div');
    const listMount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: doc as unknown as Document,
      scrollRoot: scrollRoot as unknown as HTMLElement,
      initialSubpage: 'customers',
      pageSize: 2,
      runGetOverview: () => overviewLoad,
    });

    await flushAsync();
    expect(scrollRoot.scrollTop).toBe(0);
    resolveOverview(pagedOverview);
    await listMount.whenLoaded();

    expect(listMount.getState().page).toBe(2);
    expect(findByAttr(host, SELLER_CUSTOMER_ROW_ATTR, 'customer-3')).not.toBeNull();
    expect(scrollRoot.scrollTop).toBe(515);
    expect(scrollRoot.scrollLeft).toBe(3);
    listMount.dispose();

    const detailHost = makeFakeElement('div');
    const detailMount = mountSellerPage({
      host: detailHost as unknown as HTMLElement,
      document: doc as unknown as Document,
      initialSubpage: 'customers',
      initialItemId: 'customer-3',
      pageSize: 2,
      runGetOverview: async () => pagedOverview,
    });
    await detailMount.whenLoaded();

    expect(findByAttr(detailHost, SELLER_BACK_ATTR)?.getAttribute('href'))
      .toBe('#settings/seller/customers/page/2');
    detailMount.dispose();
  });

  it('falls back to the Seller directory for an unknown sub-page', async () => {
    const host = makeFakeElement('div');
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'retired-feature',
      runGetOverview: async () => overview(),
    });

    await mount.whenLoaded();

    expect(mount.getState().subpage).toBeNull();
    expect(findByAttr(host, SELLER_DIRECTORY_ATTR)).not.toBeNull();
    mount.dispose();
  });

  it('explains when Orders are unavailable on an older paired server', async () => {
    const host = makeFakeElement('div');
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'orders',
      runGetOverview: vi.fn(async () => overview()),
    });

    await mount.whenLoaded();

    expect(findByAttr(host, SELLER_ORDERS_ATTR)).toBeNull();
    expect(textOf(host)).toContain('Recued cannot show orders');
    mount.dispose();
  });

  it('requests real order pages and resolves an exact order detail', async () => {
    const pageOrder = makeOrder({ order_key: 'ord:page:3', origin_ref: 'sub_3' });
    const runPage: SellerListOrdersCaller = vi.fn(async () =>
      ordersResponse([pageOrder], true));
    const listHost = makeFakeElement('div');
    const listMount = mountSellerPage({
      host: listHost as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'orders',
      initialPage: 2,
      pageSize: 2,
      runGetOverview: async () => overview(),
      runListOrders: runPage,
    });
    await listMount.whenLoaded();

    expect(runPage).toHaveBeenCalledWith({ limit: 2, offset: 2 });
    const orderLink = findByAttr(
      listHost,
      SELLER_COLLECTION_ITEM_LINK_ATTR,
      'ord:page:3',
    );
    expect(orderLink?.getAttribute('href')).toBe(
      '#settings/seller/orders/detail/ord%3Apage%3A3',
    );
    const name = orderLink?.getAttribute('aria-label');
    expect(name).toContain(pageOrder.offer_id);
    expect(name).toContain(pageOrder.origin_ref);
    expect(name).toContain('Press Enter to open');
    expect(findByAttr(listHost, SELLER_PAGE_PREVIOUS_ATTR)?.getAttribute('href'))
      .toBe('#settings/seller/orders');
    expect(findByAttr(listHost, SELLER_PAGE_NEXT_ATTR)?.getAttribute('href'))
      .toBe('#settings/seller/orders/page/3');
    listMount.dispose();

    const runDetail: SellerListOrdersCaller = vi.fn(async () =>
      ordersResponse([pageOrder]));
    const detailHost = makeFakeElement('div');
    const detailMount = mountSellerPage({
      host: detailHost as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'orders',
      initialItemId: pageOrder.order_key,
      runGetOverview: async () => overview(),
      runListOrders: runDetail,
    });
    await detailMount.whenLoaded();

    expect(runDetail).toHaveBeenCalledWith({
      order_key: 'ord:page:3',
      limit: 1,
    });
    expect(findByAttr(
      detailHost,
      SELLER_COLLECTION_DETAIL_ATTR,
      'ord:page:3',
    )).not.toBeNull();
    expect(findByAttr(detailHost, SELLER_ORDER_ROW_ATTR, 'ord:page:3')).not.toBeNull();
    expect(findByAttr(detailHost, SELLER_PAGER_ATTR)).toBeNull();
    detailMount.dispose();
  });

  it('renders orders grouped by lifecycle bucket, read-only', async () => {
    const host = makeFakeElement('div');
    const runListOrders: SellerListOrdersCaller = vi.fn(async () =>
      ordersResponse([
        makeOrder({
          order_key: 'ord:paid-doc:sub_pricing',
          origin_ref: 'sub_pricing',
          phase: 'pricing',
          pricing_kind: 'unspecified',
          amount_minor: null,
          currency: null,
          provider: null,
          provider_session_id: null,
          checkout_url: null,
          fulfillment_config: null,
        }), // -> needs_owner
        makeOrder({
          order_key: 'ord:paid-doc:sub_paid',
          origin_ref: 'sub_paid',
          phase: 'paid',
        }), // -> active
        makeOrder({
          order_key: 'ord:paid-doc:sub_expired',
          origin_ref: 'sub_expired',
          phase: 'expired',
        }), // -> timed_out
        makeOrder({
          order_key: 'ord:paid-doc:sub_complete',
          origin_ref: 'sub_complete',
          phase: 'complete',
          artifact_hash: 'a'.repeat(64),
        }), // -> closed
      ]));
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'orders',
      runGetOverview: vi.fn(async () => overview()),
      runListOrders,
    });

    await mount.whenLoaded();

    expect(runListOrders).toHaveBeenCalledTimes(1);
    const section = findByAttr(host, SELLER_ORDERS_ATTR);
    expect(section).not.toBeNull();

    // One group per occupied bucket.
    for (const bucket of ['needs_owner', 'active', 'timed_out', 'closed']) {
      expect(findByAttr(host, SELLER_ORDER_BUCKET_GROUP_ATTR, bucket)).not.toBeNull();
    }
    // Each order rendered as a row keyed on order_key.
    expect(findByAttr(host, SELLER_ORDER_ROW_ATTR, 'ord:paid-doc:sub_paid')).not.toBeNull();
    expect(
      findByAttr(host, SELLER_ORDER_ROW_ATTR, 'ord:paid-doc:sub_complete'),
    ).not.toBeNull();

    const sectionText = textOf(section!);
    expect(sectionText).toContain('$125.00'); // priced order, minor units formatted
    expect(sectionText).toContain('Not priced'); // the unpriced quote request
    expect(sectionText).toContain('Pinned'); // delivered artifact on the closed order
    // Full handles stay in preview and detail. List rows use a short reference.
    expect(sectionText).not.toContain('a'.repeat(30));
    mount.dispose();
  });

  it('a stranded order carries the fields its recovery needs: customer id and a copyable origin', async () => {
    // Keep the list compact while preserving exact identifiers and the
    // underlying error code in preview, including for touch users.
    const CUSTOMER = `sc_${'c'.repeat(30)}`;
    const ORIGIN = `sub_${'o'.repeat(40)}`;
    const host = makeFakeElement('div');
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'orders',
      runGetOverview: vi.fn(async () => overview()),
      runListOrders: vi.fn(async () =>
        ordersResponse([
          makeOrder({
            order_key: 'ord:pass:stranded',
            origin_ref: ORIGIN,
            phase: 'needs_owner',
            customer_id: CUSTOMER,
            error_code: 'claim_mail_undelivered',
          }),
        ])),
    });
    await mount.whenLoaded();

    const section = findByAttr(host, SELLER_ORDERS_ATTR)!;
    const sectionText = textOf(section);
    // It lands in the bucket an owner reads, with the reason visible.
    expect(findByAttr(host, SELLER_ORDER_BUCKET_GROUP_ATTR, 'needs_owner')).not.toBeNull();
    expect(sectionText).toContain('Delivery unconfirmed');
    const facts = previewFacts(openPreview(host, 'ord:pass:stranded'));
    expect(facts['Customer ID']).toBe(CUSTOMER);
    expect(facts.Origin).toContain(ORIGIN);
    expect(facts.Error).toBe('claim_mail_undelivered');
    // Neither long id leaks at full length into the cell text...
    expect(sectionText).not.toContain(CUSTOMER);
    expect(sectionText).not.toContain(ORIGIN);
    // ...but both are recoverable from a title, which is what makes them usable.
    const titles = collectTitles(host);
    expect(titles).toContain(CUSTOMER);
    expect(titles).toContain(ORIGIN);
    mount.dispose();
  });

  it('the Close action runs the recovery RECIPE — no per-action seller rpc', async () => {
    // Typed args, or `mock.calls[0][0]` infers an empty tuple and the assertion
    // below cannot compile (vitest is happy; tsc is not).
    const runRecipe = vi.fn(
      async (_args: { recipe_id: string; config?: Record<string, unknown> }) =>
        ({ success: true, errors: [] as readonly unknown[] }),
    );
    const runListOrders = vi.fn(async () =>
      ordersResponse([
        makeOrder({
          order_key: 'ord:pass:stranded',
          phase: 'needs_owner',
          customer_id: 'sc_1',
          error_code: 'claim_mail_undelivered',
        }),
        // Not closeable: access never issued, so the row offers nothing.
        makeOrder({ order_key: 'ord:pass:nocustomer', phase: 'needs_owner', customer_id: null }),
        makeOrder({ order_key: 'ord:pass:active', phase: 'paid', customer_id: 'sc_2' }),
      ]));
    const host = makeFakeElement('div');
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'orders',
      initialItemId: 'ord:pass:stranded',
      runGetOverview: vi.fn(async () => overview()),
      runListOrders,
      runRecipe: runRecipe as never,
    });
    await mount.whenLoaded();

    // Offered ONLY on the stranded-and-recoverable row.
    expect(findByAttr(host, SELLER_ORDER_CLOSE_ACTION_ATTR, 'ord:pass:stranded')).not.toBeNull();
    expect(findByAttr(host, SELLER_ORDER_CLOSE_ACTION_ATTR, 'ord:pass:nocustomer')).toBeNull();
    expect(findByAttr(host, SELLER_ORDER_CLOSE_ACTION_ATTR, 'ord:pass:active')).toBeNull();

    // Closing ASSERTS the customer has their access, so nothing runs until the
    // owner affirms it.
    findByAttr(host, SELLER_ORDER_CLOSE_ACTION_ATTR, 'ord:pass:stranded')!.click();
    expect(runRecipe).not.toHaveBeenCalled();
    const modal = findByAttr(host, SELLER_MESSAGE_MODAL_ATTR)!;
    const dialog = findByAttr(modal, 'role', 'dialog');
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    expect(dialog?.getAttribute('aria-labelledby')).toMatch(
      /^recued-seller-confirm-title-/,
    );
    expect(dialog?.getAttribute('aria-describedby')).toMatch(
      /^recued-seller-confirm-body-/,
    );
    const modalText = textOf(modal);
    expect(modalText).toContain('sc_1');
    expect(modalText).toContain('confirming that the customer has access');
    expect(modalText).toContain('sends no email');
    expect(modalText).toContain('Recued cannot check');

    findByAttr(host, SELLER_MESSAGE_MODAL_CONFIRM_ATTR)!.click();
    await flushAsync();
    // THE point: it runs the shipped recipe by id through the generic runner.
    expect(runRecipe).toHaveBeenCalledTimes(1);
    expect(runRecipe.mock.calls[0]?.[0]).toEqual({
      recipe_id: SELLER_ORDER_CLOSE_RECIPE_ID,
      config: { order_handle: `oh_${'a'.repeat(64)}` },
    });
    mount.dispose();
  });

  it('a recipe that REFUSES the close is reported as a failure, not a success', async () => {
    // A recipe reports refusal as a failed RUN, not a rejected promise — its
    // guards land in `errors`. Reading only the promise would tell the owner an
    // order closed when the recipe refused it.
    const runRecipe = vi.fn(async () => ({
      success: false,
      errors: [{ step_id: 'customer_guard', message: 'Guard triggered' }],
    }));
    const host = makeFakeElement('div');
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'orders',
      initialItemId: 'ord:pass:stranded',
      runGetOverview: vi.fn(async () => overview()),
      runListOrders: vi.fn(async () =>
        ordersResponse([
          makeOrder({ order_key: 'ord:pass:stranded', phase: 'needs_owner', customer_id: 'sc_1' }),
        ])),
      runRecipe: runRecipe as never,
    });
    await mount.whenLoaded();

    findByAttr(host, SELLER_ORDER_CLOSE_ACTION_ATTR, 'ord:pass:stranded')!.click();
    findByAttr(host, SELLER_MESSAGE_MODAL_CONFIRM_ATTR)!.click();
    await flushAsync();

    const status = findByAttr(host, SELLER_ORDERS_STATUS_ATTR)!;
    expect(status.getAttribute('data-kind')).toBe('error');
    expect(textOf(status)).toContain('declined to close');
    expect(textOf(status)).not.toContain('Closed');
    mount.dispose();
  });

  it('names the recipe to install when the one that closes orders is missing', async () => {
    const host = makeFakeElement('div');
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'orders',
      initialItemId: 'ord:plan:waiting',
      runGetOverview: vi.fn(async () => overview()),
      runListOrders: vi.fn(async () =>
        ordersResponse([makeOrder({ order_key: 'ord:plan:waiting', phase: 'needs_owner', customer_id: 'sc_1' })])),
      runRecipe: vi.fn(async () => { throw new RpcError('recipe_not_found', "Recipe 'x' not found", 404); }) as never,
    });
    await mount.whenLoaded();
    findByAttr(host, SELLER_ORDER_CLOSE_ACTION_ATTR, 'ord:plan:waiting')!.click();
    findByAttr(host, SELLER_MESSAGE_MODAL_CONFIRM_ATTR)!.click();
    await flushAsync();
    expect(textOf(findByAttr(host, SELLER_ORDERS_STATUS_ATTR)!)).toContain('Close a resolved access order');
    // Nothing was in doubt, so they can press it again once it is installed.
    expect(findByAttr(host, SELLER_ORDER_CLOSE_ACTION_ATTR, 'ord:plan:waiting')).not.toBeNull();
    mount.dispose();
  });

  it('keeps a successful close through failed verification and checks only the same order on retry', async () => {
    const host = makeFakeElement('div');
    const order = makeOrder({
      phase: 'needs_owner', customer_id: 'customer-1', error_code: 'claim_mail_undelivered',
    });
    const read = vi.fn<SellerListOrdersCaller>()
      .mockResolvedValueOnce(ordersResponse([order]))
      .mockRejectedValueOnce(new Error('Order check unavailable'))
      .mockResolvedValueOnce(ordersResponse([{ ...order, phase: 'complete', error_code: null }]));
    const runRecipe = vi.fn(async () => ({ success: true }));
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'orders', initialItemId: order.order_key,
      runGetOverview: async () => overview(), runListOrders: read, runRecipe,
    });
    await mount.whenLoaded();
    const close = () => findByAttr(host, SELLER_ORDER_CLOSE_ACTION_ATTR);
    const status = () => textOf(findByAttr(host, SELLER_ORDERS_STATUS_ATTR)!);
    close()!.click();
    const originalConfirm = findByAttr(host, SELLER_MESSAGE_MODAL_CONFIRM_ATTR)!;
    originalConfirm.click();
    await flushAsync();
    await mount.whenLoaded();
    expect(status()).toContain('recipe succeeded');
    expect(status()).toContain('last known');
    expect(close()).toBeNull();
    expect(findByAttr(host, SELLER_ORDER_ROW_ATTR, order.order_key)).not.toBeNull();

    originalConfirm.click();
    await mount.refresh();
    expect(read).toHaveBeenCalledTimes(3);
    for (const [args] of read.mock.calls) expect(args).toEqual({ order_key: order.order_key, limit: 1 });
    expect(runRecipe).toHaveBeenCalledTimes(1);
    expect(status()).toContain('confirmed complete');
    expect(close()).toBeNull();
    expect(textOf(host)).not.toContain('Delivery unconfirmed');
    mount.dispose();
  });

  it('requires a fresh read after a lost close response and distinguishes approval from refusal', async () => {
    const host = makeFakeElement('div');
    const order = makeOrder({ phase: 'needs_owner', customer_id: 'customer-1' });
    const runRecipe = vi.fn()
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce({ success: false, awaiting_approval: true });
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'orders', initialItemId: order.order_key,
      runGetOverview: async () => overview(), runListOrders: async () => ordersResponse([order]), runRecipe,
    });
    await mount.whenLoaded();
    const close = () => findByAttr(host, SELLER_ORDER_CLOSE_ACTION_ATTR);
    const confirm = async () => {
      close()!.click();
      findByAttr(host, SELLER_MESSAGE_MODAL_CONFIRM_ATTR)!.click();
      await flushAsync();
    };
    await confirm();
    expect(textOf(host)).toContain('could not be confirmed');
    expect(close()).toBeNull();
    await mount.refresh();
    expect(runRecipe).toHaveBeenCalledTimes(1);
    await confirm();
    expect(textOf(host)).toContain('waiting for approval');
    expect(close()).toBeNull();
    await mount.refresh();
    expect(close()).toBeNull();
    expect(runRecipe).toHaveBeenCalledTimes(2);
    mount.dispose();
  });

  it('drops a late order close result on disposal without reloading the old detail', async () => {
    const order = makeOrder({ phase: 'needs_owner', customer_id: 'customer-1' });
    const host = makeFakeElement('div');
    const read = vi.fn(async () => ordersResponse([order]));
    let finish!: (value: { success: boolean }) => void;
    const pending = new Promise<{ success: boolean }>(resolve => { finish = resolve; });
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'orders', initialItemId: order.order_key,
      runGetOverview: async () => overview(), runListOrders: read, runRecipe: () => pending,
    });
    await mount.whenLoaded();
    findByAttr(host, SELLER_ORDER_CLOSE_ACTION_ATTR)!.click();
    findByAttr(host, SELLER_MESSAGE_MODAL_CONFIRM_ATTR)!.click();
    expect(mount.hasInFlightWork()).toBe(true);
    await mount.refresh();
    mount.dispose();
    finish({ success: true });
    await flushAsync();
    expect(read).toHaveBeenCalledTimes(1);
    expect(host.firstChild).toBeNull();
  });

  it('with no recipe runner wired the order row offers no action', async () => {
    const host = makeFakeElement('div');
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'orders',
      initialItemId: 'ord:pass:stranded',
      runGetOverview: vi.fn(async () => overview()),
      runListOrders: vi.fn(async () =>
        ordersResponse([
          makeOrder({ order_key: 'ord:pass:stranded', phase: 'needs_owner', customer_id: 'sc_1' }),
        ])),
    });
    await mount.whenLoaded();
    expect(findByAttr(host, SELLER_ORDER_CLOSE_ACTION_ATTR)).toBeNull();
    mount.dispose();
  });

  it('warns that a swap re-stamps per-customer grant edits', async () => {
    // Correct behaviour, sharp edge: only `swapCustomerTier` re-stamps from the
    // template (extend/reissue do not), and the reset grant edits are not
    // recoverable from this screen. Silence here costs the owner work they
    // authored in #contracts.
    const host = makeFakeElement('div');
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'customers',
      initialItemId: 'customer-1',
      runGetOverview: vi.fn(async () => overview()),
      runSwapManualCustomerTier: vi.fn(async () => {
        throw new Error('not called in this test');
      }) as never,
    });
    await mount.whenLoaded();

    const hint = findByAttr(host, SELLER_SWAP_RESTAMP_HINT_ATTR);
    expect(hint).not.toBeNull();
    const text = textOf(hint!);
    expect(text).toContain('re-issues');
    // It must name WHAT is lost and that swap is the only action that does it.
    expect(text).toContain('Contracts');
    expect(text).toContain('Only moving does this');
    mount.dispose();
  });

  it('surfaces truncation and an empty orders state', async () => {
    const truncatedHost = makeFakeElement('div');
    const truncatedMount = mountSellerPage({
      host: truncatedHost as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'orders',
      runGetOverview: vi.fn(async () => overview()),
      runListOrders: vi.fn(async () => ordersResponse([makeOrder()], true)),
    });
    await truncatedMount.whenLoaded();
    expect(textOf(findByAttr(truncatedHost, SELLER_ORDERS_ATTR)!)).toContain('On this page');
    expect(findByAttr(truncatedHost, SELLER_PAGE_NEXT_ATTR)?.getAttribute('href'))
      .toBe('#settings/seller/orders/page/2');
    truncatedMount.dispose();

    const emptyHost = makeFakeElement('div');
    const emptyMount = mountSellerPage({
      host: emptyHost as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'orders',
      runGetOverview: vi.fn(async () => overview()),
      runListOrders: vi.fn(async () => ordersResponse([])),
    });
    await emptyMount.whenLoaded();
    expect(textOf(findByAttr(emptyHost, SELLER_ORDERS_ATTR)!)).toContain(
      'No orders yet.',
    );
    emptyMount.dispose();
  });

  it('keeps the page ready and flags a failed orders load without gating', async () => {
    const host = makeFakeElement('div');
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'orders',
      runGetOverview: vi.fn(async () => overview()),
      runListOrders: vi.fn(async () => {
        throw new Error('orders backend down');
      }),
    });

    await mount.whenLoaded();

    // The shared overview loaded, so the Orders page is ready even though its
    // best-effort list failed.
    expect(mount.getState().phase).toBe('ready');
    expect(findByAttr(host, SELLER_SUMMARY_ATTR)).toBeNull();
    expect(findByAttr(host, SELLER_SUBPAGE_HEADER_ATTR, 'orders')).not.toBeNull();
    const status = findByAttr(host, SELLER_ORDERS_STATUS_ATTR);
    expect(status).not.toBeNull();
    expect(status?.getAttribute('role')).toBe('alert');
    mount.dispose();
  });

  it('renders a core Seller outcome offer beside, not as, an Access offer', async () => {
    const host = makeFakeElement('div');
    const runGetOverview = vi.fn(async () => overview({
      offers: [{
        offer_id: 'paid-document.outcome',
        kind: 'document',
        display_name: 'Paid document',
        description: 'One reviewed and delivered PDF document',
        pricing_kind: 'fixed',
        amount_minor: 12_500,
        currency: 'USD',
        fulfillment_recipe_id: 'generate-paid-document',
        checkout_url: null,
        fulfillment_config: null,
        state: 'draft',
        created_by_recipe_id: 'start-paid-document-fulfillment',
        created_at: 1_700_000_000_000,
        updated_at: 1_700_000_000_000,
      }],
    }));
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'offers',
      runGetOverview,
    });

    await mount.whenLoaded();

    const offerSection = findByAttr(host, SELLER_OFFERS_ATTR);
    const accessSection = findByAttr(host, SELLER_ACCESS_OFFERS_ATTR);
    const offerRow = findByAttr(
      host,
      SELLER_OFFER_ROW_ATTR,
      'paid-document.outcome',
    );
    expect(offerSection).not.toBeNull();
    expect(accessSection).not.toBeNull();
    expect(offerRow).not.toBeNull();
    expect(textOf(offerSection!)).toContain('One reviewed and delivered PDF document');
    expect(textOf(offerSection!)).toContain('$125.00');
    expect(textOf(offerSection!)).toContain('draft');
    expect(textOf(offerSection!)).toContain('Offer ID: paid-document.outcome');
    expect(textOf(offerSection!)).toContain('Change the price and delivery in the Recipe');
    expect(textOf(offerRow!)).toContain('No checkout link');
    expect(textOf(offerRow!)).not.toContain('recued-core');
    expect(textOf(offerRow!)).not.toContain('version');
    expect(textOf(accessSection!)).toContain(
      'separate from one-off things you sell',
    );
    expect(findByAttr(
      host,
      SELLER_COLLECTION_ITEM_LINK_ATTR,
      'paid-document.outcome',
    )?.getAttribute('aria-label')).toBe(
      'Preview offer paid-document.outcome (Paid document); press Enter to open',
    );
    const definitionLink = findByAttr(
      offerRow!,
      SELLER_OFFER_DEFINITION_LINK_ATTR,
      'start-paid-document-fulfillment',
    );
    expect(definitionLink?.getAttribute('href')).toBe(
      '#recipes/start-paid-document-fulfillment',
    );
    expect(definitionLink?.getAttribute('data-recued-reference')).toBe('link');
    expect(definitionLink?.getAttribute('data-recued-reference-id')).toBe(
      'start-paid-document-fulfillment',
    );
    expect(textOf(definitionLink!)).toContain('Open the Recipe that made it');
    const fulfillmentLink = findByAttr(
      offerRow!,
      SELLER_OFFER_FULFILLMENT_LINK_ATTR,
      'generate-paid-document',
    );
    expect(fulfillmentLink?.getAttribute('href')).toBe(
      '#recipes/generate-paid-document',
    );
    expect(fulfillmentLink?.getAttribute('data-recued-reference')).toBe('link');
    expect(fulfillmentLink?.getAttribute('data-recued-reference-id')).toBe(
      'generate-paid-document',
    );
    expect(textOf(fulfillmentLink!)).toContain('Open the Recipe that delivers it');
    expect(findByAttr(host, SELLER_OFFER_STATE_ACTION_ATTR)).toBeNull();

    mount.dispose();
  });

  it('transitions outcome-offer state through owner-only optimistic controls', async () => {
    const host = makeFakeElement('div');
    const baseOffer = {
      offer_id: 'paid-document.outcome',
      kind: 'document' as const,
      display_name: 'Paid document',
      description: 'One reviewed and delivered PDF document',
      pricing_kind: 'fixed' as const,
      amount_minor: 12_500,
      currency: 'USD',
      fulfillment_recipe_id: null,
      checkout_url: null,
      fulfillment_config: null,
      state: 'draft' as const,
      created_by_recipe_id: 'start-paid-document-fulfillment',
      created_at: 1_700_000_000_000,
      updated_at: 1_700_000_000_000,
    };
    const initial = overview({ offers: [baseOffer] });
    const runTransitionOfferState: SellerOfferStateTransitionCaller = vi.fn(
      async (request) => {
        const transitioned = {
          ...baseOffer,
          state: request.next_state,
          updated_at: baseOffer.updated_at + 1,
        };
        return {
          result: 'updated' as const,
          offer: transitioned,
          overview: overview({ offers: [transitioned] }),
        };
      },
    );
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'offers',
      initialItemId: 'paid-document.outcome',
      runGetOverview: async () => initial,
      runTransitionOfferState,
    });
    await mount.whenLoaded();

    findByAttr(host, SELLER_OFFER_STATE_ACTION_ATTR, 'archived')!.click();
    expect(textOf(findByAttr(host, SELLER_MESSAGE_MODAL_ATTR)!)).toContain('Archiving is permanent');
    findByAttr(host, SELLER_MESSAGE_MODAL_CANCEL_ATTR)!.click();
    expect(runTransitionOfferState).not.toHaveBeenCalled();
    findByAttr(host, SELLER_OFFER_STATE_ACTION_ATTR, 'active')?.click();
    await flushAsync();

    expect(runTransitionOfferState).toHaveBeenCalledWith({
      offer_id: 'paid-document.outcome',
      expected_state: 'draft',
      expected_updated_at: 1_700_000_000_000,
      next_state: 'active',
    });
    expect(mount.getState().overview?.offers?.[0]?.state).toBe('active');
    expect(textOf(findByAttr(host, SELLER_OFFER_STATE_STATUS_ATTR)!)).toContain(
      'Offer is now active.',
    );
    expect(findByAttr(host, SELLER_OFFER_STATE_ACTION_ATTR, 'paused')).not.toBeNull();
    expect(findByAttr(host, SELLER_OFFER_STATE_ACTION_ATTR, 'active')).toBeNull();

    await mount.refresh();
    expect(textOf(findByAttr(host, SELLER_OFFER_STATE_STATUS_ATTR)!)).toBe('');

    mount.dispose();
  });

  it('refuses an inconsistent transition overview instead of rendering stale controls', async () => {
    const host = makeFakeElement('div');
    const draftOffer = {
      offer_id: 'paid-document.outcome',
      kind: 'document' as const,
      display_name: 'Paid document',
      description: '',
      pricing_kind: 'unspecified' as const,
      amount_minor: null,
      currency: null,
      fulfillment_recipe_id: null,
      checkout_url: null,
      fulfillment_config: null,
      state: 'draft' as const,
      created_by_recipe_id: null,
      created_at: 1,
      updated_at: 1,
    };
    const initial = overview({ offers: [draftOffer] });
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'offers',
      initialItemId: 'paid-document.outcome',
      runGetOverview: async () => initial,
      runTransitionOfferState: async () => ({
        result: 'updated',
        offer: { ...draftOffer, state: 'active', updated_at: 2 },
        overview: initial,
      }),
    });
    await mount.whenLoaded();

    expect(textOf(host)).toContain('No creation recipe recorded');
    expect(textOf(host)).toContain('No delivery recipe linked');
    expect(findByAttr(host, SELLER_OFFER_DEFINITION_LINK_ATTR)).toBeNull();
    expect(findByAttr(host, SELLER_OFFER_FULFILLMENT_LINK_ATTR)).toBeNull();
    findByAttr(host, SELLER_OFFER_STATE_ACTION_ATTR, 'active')?.click();
    await flushAsync();
    await flushAsync();

    expect(mount.getState().overview?.offers?.[0]?.state).toBe('draft');
    expect(textOf(findByAttr(host, SELLER_OFFER_STATE_STATUS_ATTR)!)).toContain(
      'an answer it did not expect',
    );

    mount.dispose();
  });

  it('keeps the current offer visible when an owner transition conflicts', async () => {
    const host = makeFakeElement('div');
    const initial = overview({
      offers: [{
        offer_id: 'paid-document.outcome',
        kind: 'document',
        display_name: 'Paid document',
        description: '',
        pricing_kind: 'unspecified',
        amount_minor: null,
        currency: null,
        fulfillment_recipe_id: null,
        checkout_url: null,
        fulfillment_config: null,
        state: 'draft',
        created_by_recipe_id: null,
        created_at: 1_700_000_000_000,
        updated_at: 1_700_000_000_000,
      }],
    });
    const runTransitionOfferState: SellerOfferStateTransitionCaller = vi.fn(
      async () => {
        throw new Error('offer changed during state transition');
      },
    );
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'offers',
      initialItemId: 'paid-document.outcome',
      runGetOverview: async () => initial,
      runTransitionOfferState,
    });
    await mount.whenLoaded();

    const activate = findByAttr(host, SELLER_OFFER_STATE_ACTION_ATTR, 'active');
    activate?.click();
    await flushAsync();
    await flushAsync();

    expect(mount.getState().overview?.offers?.[0]?.state).toBe('draft');
    const status = findByAttr(host, SELLER_OFFER_STATE_STATUS_ATTR);
    expect(status?.getAttribute('role')).toBe('alert');
    expect(textOf(status!)).toContain('offer changed during state transition');
    expect(activate?.disabled).toBe(true);
    expect(mount.hasInFlightWork()).toBe(false);

    mount.dispose();
  });

  it('updates seller settings and renders the returned overview', async () => {
    const host = makeFakeElement('div');
    const updated = overview({
      settings: {
        default_grace_hours: 24,
        sender_mail_instance_id: 'mail-primary',
        status_policy_json: { past_due: 'grace' },
        email_policy_json: { claim: { enabled: true } },
        llm_gateway_paid_ack_at: null,
        llm_gateway_paid_ack_version: null,
        created_at: 1_700_000_000_000,
        updated_at: 1_700_000_300_000,
      },
    });
    const runUpdateSellerSettings: SellerSettingsUpdateCaller = vi.fn(
      async () => ({
        settings: updated.settings,
        overview: updated,
      }),
    );
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'setup', section: 'defaults' },
      runGetOverview: async () => overview(),
      runListMailInstances: async () => ({
        instances: [{
          slug: 'mail-primary',
          send_capable: true,
          account_email: 'owner@example.com',
        }],
      }),
      runUpdateSellerSettings,
    });

    await mount.whenLoaded();

    expect(findByAttr(host, SELLER_SETTINGS_FORM_ATTR)).not.toBeNull();
    const field = (name: string): FakeElement => {
      const el = findByAttr(host, SELLER_SETTINGS_FORM_FIELD_ATTR, name);
      if (el === null) throw new Error(`missing settings field ${name}`);
      return el;
    };
    field('default_grace_hours').value = '24';
    field('sender_mail_instance_id').value = 'mail-primary';
    field('status_policy_json').value = '{"past_due":"grace"}';
    field('email_policy_json').value = '{"claim":{"enabled":true}}';

    findByAttr(host, SELLER_SETTINGS_FORM_SUBMIT_ATTR)?.click();
    await flushAsync();

    expect(runUpdateSellerSettings).toHaveBeenCalledWith({
      default_grace_hours: 24,
      sender_mail_instance_id: 'mail-primary',
      status_policy_json: { past_due: 'grace' },
      email_policy_json: { claim: { enabled: true } },
    });
    expect(mount.getState().overview?.settings.default_grace_hours).toBe(24);
    expect(textOf(host)).toContain('mail-primary');
    const status = findByAttr(host, SELLER_SETTINGS_FORM_STATUS_ATTR);
    expect(status?.getAttribute('data-kind')).toBe('success');
    expect(textOf(status!)).toContain('Settings saved.');
    mount.dispose();
  });

  async function editDefaults(read: () => Promise<SellerOverview>, write: SellerSettingsUpdateCaller) {
    const host = makeFakeElement('div');
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'setup', section: 'defaults' },
      runGetOverview: read, runUpdateSellerSettings: write,
    });
    await mount.whenLoaded();
    const field = (name: string) => findByAttr(host, SELLER_SETTINGS_FORM_FIELD_ATTR, name)!;
    const submit = () => findByAttr(host, SELLER_SETTINGS_FORM_SUBMIT_ATTR)!;
    field('default_grace_hours').value = '24';
    return { host, mount, field, submit };
  }

  it('guards only edited defaults and blocks refresh and duplicate saves until the reply', async () => {
    const initial = overview({ supports_settings_compare: true });
    const saved = overview({
      ...initial,
      settings: {
        ...initial.settings, default_grace_hours: 24,
        sender_mail_instance_id: 'orders', status_policy_json: { review: 'grace' },
      },
    });
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const read = vi.fn(async () => initial);
    const write = vi.fn<SellerSettingsUpdateCaller>(async () => {
      await pending;
      return { settings: saved.settings, overview: saved };
    });
    const { mount, field, submit } = await editDefaults(read, write);
    const original = submit();
    field('email_policy_json').value = '{ "claim_link": "manual" }';
    expect(mount.unsavedChangesPrompt()).toBeTruthy();
    original.click();
    expect(mount.hasInFlightWork()).toBe(true);
    expect(field('default_grace_hours').disabled).toBe(true);
    await mount.refresh();
    original.click();
    expect(read).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith({ default_grace_hours: 24, expected: { default_grace_hours: 72 } });
    release();
    await flushAsync();
    expect(mount.getState().overview?.settings).toEqual(saved.settings);
    expect(mount.unsavedChangesPrompt()).toBeNull();
    expect(mount.hasInFlightWork()).toBe(false);
    original.click();
    expect(write).toHaveBeenCalledTimes(1);
    mount.dispose();
  });

  it('reconciles an uncertain save against a fresh read before allowing any retry', async () => {
    const initial = overview({ supports_settings_compare: true });
    const saved = overview({ ...initial, settings: { ...initial.settings, default_grace_hours: 24 } });
    const write = vi.fn<SellerSettingsUpdateCaller>().mockRejectedValue(new Error('timeout'));
    const read = vi.fn().mockResolvedValueOnce(initial).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(saved);
    const { host, mount, field, submit } = await editDefaults(read, write);
    submit().click();
    await flushAsync();
    expect(submit().disabled).toBe(true);
    expect(textOf(findByAttr(host, SELLER_SETTINGS_FORM_STATUS_ATTR)!)).toContain('Refresh');
    submit().click();
    await mount.refresh();
    expect(mount.unsavedChangesPrompt()).toBeTruthy();
    await mount.refresh();
    expect(field('default_grace_hours').value).toBe('24');
    expect(mount.unsavedChangesPrompt()).toBeNull();
    expect(submit().disabled).toBe(true);
    expect(write).toHaveBeenCalledTimes(1);
    mount.dispose();
  });

  it('compares edits before writing to servers without transactional comparison', async () => {
    const latest = overview({ settings: { ...overview().settings, default_grace_hours: 48 } });
    const write = vi.fn<SellerSettingsUpdateCaller>();
    const read = vi.fn().mockResolvedValueOnce(overview()).mockResolvedValue(latest);
    const { mount, field, submit } = await editDefaults(read, write);
    submit().click();
    await flushAsync();
    expect(write).not.toHaveBeenCalled();
    expect(mount.getState().overview?.settings.default_grace_hours).toBe(48);
    expect(field('default_grace_hours').value).toBe('24');
    expect(submit().disabled).toBe(true);
    mount.dispose();
  });

  // D-196 §4.9 / I-7 — the paid-gateway route-rights acknowledgment control.
  it('shows the paid-gateway acknowledgment control and records it (D-196 I-7)', async () => {
    const host = makeFakeElement('div');
    // The base fixture is a CONFIGURED, NOT-yet-acknowledged gateway.
    const acknowledged = overview({
      settings: {
        default_grace_hours: 72,
        sender_mail_instance_id: 'mail-1',
        status_policy_json: { cancelled: 'close' },
        email_policy_json: { claim_link: 'manual' },
        llm_gateway_paid_ack_at: 1_700_000_500_000,
        llm_gateway_paid_ack_version: LLM_GATEWAY_PAID_ACK_VERSION,
        created_at: 1_700_000_000_000,
        updated_at: 1_700_000_500_000,
      },
      llm_gateway: {
        configured: true,
        config_readable: true,
        default_route: 'slot:slot_1',
        model_alias: 'seller-pro',
        paid_ack_at: 1_700_000_500_000,
        paid_acknowledged: true,
      },
    });
    const runAcknowledge: SellerAcknowledgeLlmGatewayPaidCaller = vi.fn(async () => ({
      settings: acknowledged.settings,
      overview: acknowledged,
    }));
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'setup', section: 'gateway' },
      runGetOverview: async () => overview(),
      runAcknowledgeLlmGatewayPaid: runAcknowledge,
    });

    await mount.whenLoaded();

    // Configured + unacknowledged => the control is present.
    expect(findByAttr(host, SELLER_LLM_GATEWAY_ACK_FORM_ATTR)).not.toBeNull();

    findByAttr(host, SELLER_LLM_GATEWAY_ACK_SUBMIT_ATTR)?.click();
    await flushAsync();

    // The current terms version is confirmed to the server.
    expect(runAcknowledge).toHaveBeenCalledWith({
      ack_version: LLM_GATEWAY_PAID_ACK_VERSION,
    });
    // Re-rendered from the returned overview: acknowledged now, control gone,
    // read-only row reflects it.
    expect(mount.getState().overview?.llm_gateway.paid_acknowledged).toBe(true);
    expect(findByAttr(host, SELLER_LLM_GATEWAY_ACK_FORM_ATTR)).toBeNull();
    expect(textOf(findByAttr(host, SELLER_LLM_GATEWAY_ATTR)!)).toContain('Acknowledged');
    mount.dispose();
  });

  it('hides the acknowledgment control once acknowledged', async () => {
    const host = makeFakeElement('div');
    const alreadyAcked = overview({
      settings: {
        default_grace_hours: 72,
        sender_mail_instance_id: 'mail-1',
        status_policy_json: {},
        email_policy_json: {},
        llm_gateway_paid_ack_at: 1_700_000_500_000,
        llm_gateway_paid_ack_version: LLM_GATEWAY_PAID_ACK_VERSION,
        created_at: 1_700_000_000_000,
        updated_at: 1_700_000_500_000,
      },
      llm_gateway: {
        configured: true,
        config_readable: true,
        default_route: 'slot:slot_1',
        model_alias: 'seller-pro',
        paid_ack_at: 1_700_000_500_000,
        paid_acknowledged: true,
      },
    });
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'setup', section: 'gateway' },
      runGetOverview: async () => alreadyAcked,
      runAcknowledgeLlmGatewayPaid: vi.fn(),
    });

    await mount.whenLoaded();

    expect(findByAttr(host, SELLER_LLM_GATEWAY_ACK_FORM_ATTR)).toBeNull();
    expect(textOf(findByAttr(host, SELLER_LLM_GATEWAY_ATTR)!)).toContain('Acknowledged');
    mount.dispose();
  });

  it('hides the acknowledgment control when the caller is unwired', async () => {
    const host = makeFakeElement('div');
    // Configured + unacknowledged, but no acknowledgment caller (older server).
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'setup', section: 'gateway' },
      runGetOverview: async () => overview(),
    });

    await mount.whenLoaded();

    expect(findByAttr(host, SELLER_LLM_GATEWAY_ACK_FORM_ATTR)).toBeNull();
    // The read-only row still honestly shows the unacknowledged state.
    expect(textOf(findByAttr(host, SELLER_LLM_GATEWAY_ATTR)!)).toContain('You have not agreed yet');
    mount.dispose();
  });

  it('offers only send-capable mail instances with account labels', async () => {
    const host = makeFakeElement('div');
    const runListMailInstances: SellerMailListCaller = vi.fn(async () => ({
      instances: [
        {
          slug: 'mail-read-only',
          send_capable: false,
          account_email: 'reader@example.com',
        },
        {
          slug: 'mail-primary',
          send_capable: true,
          account_email: 'owner@example.com',
        },
      ],
    }));
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'setup', section: 'defaults' },
      runGetOverview: async () => overview({
        settings: {
          ...overview().settings,
          sender_mail_instance_id: 'mail-primary',
        },
      }),
      runListMailInstances,
      runUpdateSellerSettings: vi.fn(),
    });

    await mount.whenLoaded();

    const chooser = findByAttr(
      host,
      SELLER_SETTINGS_FORM_FIELD_ATTR,
      'sender_mail_instance_id',
    );
    expect(chooser?.tagName).toBe('SELECT');
    expect(chooser?.value).toBe('mail-primary');
    expect(chooser?.children.map((option) => option.value)).toEqual([
      '',
      'mail-primary',
    ]);
    expect(textOf(chooser!)).toContain('owner@example.com (mail-primary)');
    expect(textOf(chooser!)).not.toContain('mail-read-only');
    expect(textOf(findByAttr(host, SELLER_MAIL_CHOOSER_STATUS_ATTR)!)).toContain(
      'Only mailboxes that can send',
    );
    mount.dispose();
  });

  it('blocks a stale saved sender until the owner chooses a live account or no sender', async () => {
    const host = makeFakeElement('div');
    const base = overview();
    const staleOverview = overview({
      settings: {
        ...base.settings,
        sender_mail_instance_id: 'mail-stale',
      },
    });
    const runUpdateSellerSettings = vi.fn<SellerSettingsUpdateCaller>(async (request) => ({
      settings: {
        ...staleOverview.settings,
        sender_mail_instance_id: request.sender_mail_instance_id ?? null,
      },
      overview: {
        ...staleOverview,
        settings: {
          ...staleOverview.settings,
          sender_mail_instance_id: request.sender_mail_instance_id ?? null,
        },
      },
    }));
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'setup', section: 'defaults' },
      runGetOverview: async () => staleOverview,
      runListMailInstances: async () => ({
        instances: [{
          slug: 'mail-primary',
          send_capable: true,
          account_email: 'owner@example.com',
        }],
      }),
      runUpdateSellerSettings,
    });
    await mount.whenLoaded();

    const chooser = findByAttr(
      host,
      SELLER_SETTINGS_FORM_FIELD_ATTR,
      'sender_mail_instance_id',
    );
    expect(chooser?.value).toBe('mail-stale');
    expect(textOf(chooser!)).toContain('mail-stale (unavailable)');
    findByAttr(host, SELLER_SETTINGS_FORM_FIELD_ATTR, 'default_grace_hours')!.value = '24';
    findByAttr(host, SELLER_SETTINGS_FORM_SUBMIT_ATTR)?.click();
    await flushAsync();
    expect(runUpdateSellerSettings).not.toHaveBeenCalled();
    expect(textOf(findByAttr(host, SELLER_SETTINGS_FORM_STATUS_ATTR)!)).toContain(
      'That mailbox cannot send',
    );

    chooser!.value = '';
    findByAttr(host, SELLER_SETTINGS_FORM_FIELD_ATTR, 'default_grace_hours')!.value = '72';
    findByAttr(host, SELLER_SETTINGS_FORM_SUBMIT_ATTR)?.click();
    await flushAsync();
    expect(runUpdateSellerSettings).toHaveBeenCalledWith(expect.objectContaining({
      sender_mail_instance_id: null,
    }));
    mount.dispose();
  });

  it('retains the last-known-good mail choices after a refresh failure', async () => {
    const host = makeFakeElement('div');
    const runListMailInstances = vi.fn<SellerMailListCaller>();
    runListMailInstances
      .mockResolvedValueOnce({
        instances: [{
          slug: 'mail-primary',
          send_capable: true,
          account_email: 'owner@example.com',
        }],
      })
      .mockRejectedValueOnce(new Error('mail list unavailable'));
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'setup', section: 'defaults' },
      runGetOverview: async () => overview(),
      runListMailInstances,
      runUpdateSellerSettings: vi.fn(),
    });
    await mount.whenLoaded();
    await mount.refresh();

    const chooser = findByAttr(
      host,
      SELLER_SETTINGS_FORM_FIELD_ATTR,
      'sender_mail_instance_id',
    );
    expect(chooser?.children.map((option) => option.value)).toContain('mail-primary');
    expect(textOf(findByAttr(host, SELLER_MAIL_CHOOSER_STATUS_ATTR)!)).toContain(
      'the ones it knew about last',
    );
    mount.dispose();
  });

  it('shows an honest no-sender state when no send-capable account exists', async () => {
    const host = makeFakeElement('div');
    const base = overview();
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'setup', section: 'defaults' },
      runGetOverview: async () => overview({
        settings: { ...base.settings, sender_mail_instance_id: null },
      }),
      runListMailInstances: async () => ({ instances: [] }),
      runUpdateSellerSettings: vi.fn(),
    });
    await mount.whenLoaded();

    const chooser = findByAttr(
      host,
      SELLER_SETTINGS_FORM_FIELD_ATTR,
      'sender_mail_instance_id',
    );
    expect(chooser?.children.map((option) => option.value)).toEqual(['']);
    expect(textOf(chooser!)).toContain('No sender');
    expect(textOf(findByAttr(host, SELLER_MAIL_CHOOSER_STATUS_ATTR)!)).toContain(
      'You have no mailbox that can send',
    );
    mount.dispose();
  });

  it('keeps invalid seller settings JSON client-side', async () => {
    const host = makeFakeElement('div');
    const runUpdateSellerSettings = vi.fn<SellerSettingsUpdateCaller>();
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'setup', section: 'defaults' },
      runGetOverview: async () => overview(),
      runUpdateSellerSettings,
    });
    await mount.whenLoaded();

    const statusPolicy = findByAttr(
      host,
      SELLER_SETTINGS_FORM_FIELD_ATTR,
      'status_policy_json',
    );
    if (statusPolicy === null) throw new Error('missing status policy field');
    statusPolicy.value = '[]';

    findByAttr(host, SELLER_SETTINGS_FORM_SUBMIT_ATTR)?.click();
    await flushAsync();

    expect(runUpdateSellerSettings).not.toHaveBeenCalled();
    const status = findByAttr(host, SELLER_SETTINGS_FORM_STATUS_ATTR);
    expect(status?.getAttribute('role')).toBe('alert');
    expect(textOf(status!)).toContain('Status policy has to be a JSON object.');

    statusPolicy.value = '{';
    findByAttr(host, SELLER_SETTINGS_FORM_SUBMIT_ATTR)?.click();
    await flushAsync();

    expect(runUpdateSellerSettings).not.toHaveBeenCalled();
    expect(status?.getAttribute('role')).toBe('alert');
    expect(textOf(status!)).toContain('Status policy has to be JSON that Recued can read.');
    mount.dispose();
  });

  it('submits manual tier form through the owner RPC and renders the returned overview', async () => {
    const host = makeFakeElement('div');
    const newTier: SellerTier = {
      tier_id: 'tier-pro',
      door_id: 'door-llm',
      lifecycle_source: 'manual',
      entitlement_key: 'consulting-pro',
      display_name: 'Consulting Pro',
      template_contract_id: 'contract-template-pro',
      external_entitlement_id: null,
      usage_policy_json: {
        chat_turn: { period_granularity: 'month', period_limit: 50 },
      },
      pass_duration_seconds: 3_600,
      customer_status_enabled_default: true,
      active: false,
      created_at: 1_700_000_200_000,
      updated_at: 1_700_000_200_000,
    };
    const runUpsertManualTier: SellerManualTierUpsertCaller = vi.fn(async () => ({
      tier: newTier,
      overview: overview({
        counts: {
          tiers: 2,
          active_tiers: 1,
          customers: 1,
          active_customers: 1,
          grace_customers: 0,
          closed_customers: 0,
        },
        tiers: [newTier],
      }),
    }));
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'create', subpage: 'tiers', variant: 'manual' },
      runGetOverview: async () => overview({ tiers: [] }),
      runUpsertManualTier,
    });

    await mount.whenLoaded();

    const field = (name: string): FakeElement => {
      const el = findByAttr(host, SELLER_TIER_FORM_FIELD_ATTR, name);
      if (el === null) throw new Error(`missing field ${name}`);
      return el;
    };
    field('tier_id').value = 'tier-pro';
    field('door_id').value = 'door-llm';
    field('entitlement_key').value = 'consulting-pro';
    field('display_name').value = 'Consulting Pro';
    field('template_contract_id').value = 'contract-template-pro';
    field('pass_duration_seconds').value = '3600';
    field('usage_policy_json').value =
      '{"chat_turn":{"period_granularity":"month","period_limit":50}}';
    field('customer_status_enabled_default').checked = true;
    field('active').checked = false;

    findByAttr(host, SELLER_TIER_FORM_SUBMIT_ATTR)?.click();
    await flushAsync();

    expect(runUpsertManualTier).toHaveBeenCalledWith({
      intent: 'create',
      tier_id: 'tier-pro',
      door_id: 'door-llm',
      entitlement_key: 'consulting-pro',
      display_name: 'Consulting Pro',
      template_contract_id: 'contract-template-pro',
      usage_policy_json: {
        chat_turn: { period_granularity: 'month', period_limit: 50 },
      },
      pass_duration_seconds: 3_600,
      customer_status_enabled_default: true,
      active: false,
    });
    expect(mount.getState().overview?.counts.tiers).toBe(2);
    expect(findByAttr(host, SELLER_TIER_ROW_ATTR, 'tier-pro')).not.toBeNull();
    expect(textOf(host)).toContain('Consulting Pro');
    const status = findByAttr(host, SELLER_TIER_FORM_STATUS_ATTR);
    expect(status?.getAttribute('data-kind')).toBe('success');
    expect(textOf(status!)).toContain('Created Consulting Pro.');
    mount.dispose();
  });

  it('resolves an existing manual key before submission and never turns Create into Edit', async () => {
    const host = makeFakeElement('div');
    const tier = overview().tiers[0]!;
    const write = vi.fn<SellerManualTierUpsertCaller>();
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement, document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'create', subpage: 'tiers', variant: 'manual' },
      runGetOverview: async () => overview(), runUpsertManualTier: write,
    });
    await mount.whenLoaded();
    const field = (k: string) => findByAttr(host, SELLER_TIER_FORM_FIELD_ATTR, k)!;
    field('tier_id').value = 'weekend';
    field('door_id').value = tier.door_id;
    field('entitlement_key').value = tier.entitlement_key;
    field('display_name').value = 'Weekend';
    field('template_contract_id').value = tier.template_contract_id;
    const save = findByAttr(host, SELLER_TIER_FORM_SUBMIT_ATTR)!;
    save.click();
    expect(findByAttr(host, 'href', '#settings/seller/tiers/detail/tier-1')).not.toBeNull();
    field('tier_id').value = tier.tier_id;
    field('entitlement_key').value = 'a-new-key';
    save.click();
    expect(field('display_name').value).toBe('Weekend');
    expect(textOf(host)).toContain('This ID is already in use.');
    await flushAsync();
    expect(write).not.toHaveBeenCalled();
    mount.dispose();
  });

  it('does not send a manual creation to a server that could silently upsert an existing package', async () => {
    const host = makeFakeElement('div');
    const write = vi.fn<SellerManualTierUpsertCaller>();
    const { supports_manual_tier_intent: _intent, ...legacy } = overview();
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement, document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'create', subpage: 'tiers', variant: 'manual' },
      runGetOverview: async () => legacy, runUpsertManualTier: write,
    });
    await mount.whenLoaded();
    expect(findByAttr(host, SELLER_TIER_FORM_SUBMIT_ATTR)?.disabled).toBe(true);
    expect(textOf(host)).toContain('Update your server');
    expect(write).not.toHaveBeenCalled();
    mount.dispose();
  });

  it('loads an existing tier into the form before a metadata edit', async () => {
    const host = makeFakeElement('div');
    const existing: SellerTier = {
      ...overview().tiers[0]!,
      usage_policy_json: { chat_turn: { period_limit: 75 } },
      pass_duration_seconds: 3600,
      customer_status_enabled_default: true,
      active: false,
    };
    const current = overview({ tiers: [existing] });
    const runUpsertManualTier: SellerManualTierUpsertCaller = vi.fn(async () => ({
      tier: { ...existing, display_name: 'Consulting renamed' },
      overview: current,
    }));
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'detail', subpage: 'tiers', itemId: existing.tier_id, tab: 'edit' },
      runGetOverview: async () => current,
      runUpsertManualTier,
    });
    await mount.whenLoaded();

    const field = (name: string): FakeElement => {
      const el = findByAttr(host, SELLER_TIER_FORM_FIELD_ATTR, name);
      if (el === null) throw new Error(`missing field ${name}`);
      return el;
    };
    expect(field('tier_id').value).toBe(existing.tier_id);
    expect(field('tier_id').disabled).toBe(true);
    expect(field('usage_policy_json').value).toContain('"period_limit": 75');
    expect(field('pass_duration_seconds').value).toBe('3600');
    expect(field('door_id').disabled).toBe(true);
    expect(field('entitlement_key').disabled).toBe(true);
    expect(field('customer_status_enabled_default').checked).toBe(true);
    expect(field('active').checked).toBe(false);
    field('display_name').value = 'Consulting renamed';

    findByAttr(host, SELLER_TIER_FORM_SUBMIT_ATTR)?.click();
    await flushAsync();
    expect(runUpsertManualTier).toHaveBeenCalledWith({
      intent: 'edit',
      tier_id: existing.tier_id,
      door_id: existing.door_id,
      entitlement_key: existing.entitlement_key,
      display_name: 'Consulting renamed',
      template_contract_id: existing.template_contract_id,
      pass_duration_seconds: 3600,
      customer_status_enabled_default: true,
      active: false,
    });
    mount.dispose();
  });

  it('creates a pass tier through the owner RPC and deep-links its template to #contracts', async () => {
    const host = makeFakeElement('div');
    const passTier: SellerTier = {
      tier_id: 'tier-day-pass',
      door_id: 'door-mcp',
      lifecycle_source: 'manual',
      entitlement_key: 'day-pass',
      display_name: 'Day pass',
      template_contract_id: 'contract-pass-template',
      external_entitlement_id: null,
      usage_policy_json: {
        chat_turn: { period_granularity: 'day', period_limit: 50 },
        tool_call: { period_granularity: 'day', period_limit: 200 },
      },
      pass_duration_seconds: 86_400,
      customer_status_enabled_default: false,
      active: true,
      created_at: 1_700_000_300_000,
      updated_at: 1_700_000_300_000,
    };
    const runCreatePassTier: SellerCreatePassTierCaller = vi.fn(
      async (): Promise<SellerCreatePassTierResponse> => ({
        tier: passTier,
        template_contract_id: 'contract-pass-template',
        overview: overview({
          counts: {
            tiers: 2,
            active_tiers: 2,
            customers: 1,
            active_customers: 1,
            grace_customers: 0,
            closed_customers: 0,
          },
          tiers: [passTier],
        }),
      }),
    );
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'create', subpage: 'tiers', variant: 'pass' },
      runGetOverview: async () => overview({ tiers: [] }),
      runCreatePassTier,
    });
    await mount.whenLoaded();

    expect(findByAttr(host, SELLER_PASS_TIER_FORM_ATTR)).not.toBeNull();
    const field = (name: string): FakeElement => {
      const el = findByAttr(host, SELLER_PASS_TIER_FORM_FIELD_ATTR, name);
      if (el === null) throw new Error(`missing pass-tier field ${name}`);
      return el;
    };
    field('door_id').value = 'door-mcp';
    field('door_type').value = 'mcp';
    field('entitlement_key').value = 'day-pass';
    field('display_name').value = 'Day pass';
    field('pass_duration_seconds').value = '86400';
    field('usage_policy_json').value =
      '{"chat_turn":{"period_granularity":"day","period_limit":50},'
      + '"tool_call":{"period_granularity":"day","period_limit":200}}';

    findByAttr(host, SELLER_PASS_TIER_FORM_SUBMIT_ATTR)?.click();
    await flushAsync();

    // The webclient never authors a lifecycle source or a template id — the
    // server derives both (I-1 / anti-spoof).
    expect(runCreatePassTier).toHaveBeenCalledWith({
      door_id: 'door-mcp',
      door_type: 'mcp',
      entitlement_key: 'day-pass',
      display_name: 'Day pass',
      pass_duration_seconds: 86_400,
      usage_policy_json: {
        chat_turn: { period_granularity: 'day', period_limit: 50 },
        tool_call: { period_granularity: 'day', period_limit: 200 },
      },
    });
    const status = findByAttr(host, SELLER_PASS_TIER_FORM_STATUS_ATTR);
    expect(status?.getAttribute('data-kind')).toBe('success');
    expect(textOf(status!.parent!)).toContain('Day pass');
    // The returned template is deep-linked into #contracts for grant authoring.
    // Scope the search to the pass-tier FORM section — the tiers table below
    // also renders a contract link for the same template id, so an unscoped
    // search would pass even if the form's own deep-link were missing.
    const passForm = findByAttr(host, SELLER_PASS_TIER_FORM_ATTR);
    expect(passForm).not.toBeNull();
    const link = findByAttr(passForm!, SELLER_CONTRACT_LINK_ATTR, 'contract-pass-template');
    expect(link).not.toBeNull();
    expect(mount.getState().overview?.counts.tiers).toBe(2);
    mount.dispose();
  });

  it('omits the pass-tier form when no create-pass-tier caller is wired', async () => {
    const host = makeFakeElement('div');
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'create', subpage: 'tiers', variant: 'pass' },
      runGetOverview: async () => overview({ tiers: [] }),
    });
    await mount.whenLoaded();
    expect(findByAttr(host, SELLER_PASS_TIER_FORM_ATTR)).toBeNull();
    mount.dispose();
  });

  /** D-309 — one row of a re-apply answer. */
  const reapplyRow = (
    overrides: Partial<SellerManualTierReapplyCustomer> = {},
  ): SellerManualTierReapplyCustomer => ({
    customer_id: 'customer-1',
    label: 'buyer@example.com',
    access_state: 'active',
    changed_by_hand: { end_date: false, permissions: false },
    started_at: 1_700_000_000_000,
    end_before: 1_701_000_000_000,
    end_after: 1_702_592_000_000,
    included: true,
    skipped: null,
    ...overrides,
  });
  const fireChange = (el: FakeElement): void => {
    for (const listener of el.listeners.get('change') ?? []) listener({ target: el });
  };
  const reapplyField = (host: FakeElement, field: string): FakeElement => {
    const el = findByAttr(host, SELLER_TIER_REAPPLY_FIELD_ATTR, field);
    if (el === null) throw new Error(`missing re-apply field ${field}`);
    return el;
  };

  it('D-309: re-applies the package from its Re-apply tab, previewed first', async () => {
    const host = makeFakeElement('div');
    const base = overview();
    const bea = reapplyRow({
      customer_id: 'customer-2', label: 'bea@example.com',
      changed_by_hand: { end_date: true, permissions: false },
      end_after: 1_701_000_000_000, included: false, skipped: 'changed_by_hand',
    });
    const runReapplyManualTier: SellerManualTierReapplyCaller = vi.fn(async (request) => ({
      tier: base.tiers[0]!,
      preview: request.preview ?? false,
      customers: [reapplyRow(), bea],
      overview: base,
    }));
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'detail', subpage: 'tiers', itemId: 'tier-1', tab: 'customers' },
      runGetOverview: async () => base,
      runReapplyManualTier,
    });
    await mount.whenLoaded();

    // Named for what it does: the Seller sections above it have a "Customers" too.
    // The address keeps `customers`, so a link to it still lands here.
    const tab = findByAttr(host, SELLER_DETAIL_TAB_ATTR, 'customers')!;
    expect(textOf(tab)).toBe('Re-apply');
    expect(tab.getAttribute('href')).toBe('#settings/seller/tiers/detail/tier-1/customers');
    expect(findAllByAttr(host, SELLER_DETAIL_TAB_ATTR).map(textOf)).not.toContain('Customers');
    expect(findByAttr(host, SELLER_TIER_REAPPLY_FORM_ATTR)).not.toBeNull();
    const submit = findByAttr(host, SELLER_TIER_REAPPLY_SUBMIT_ATTR)!;
    // Nothing can be re-applied before it has been previewed.
    expect(submit.disabled).toBe(true);
    const who = reapplyField(host, 'who');
    who.value = 'unchanged';
    fireChange(who);
    findByAttr(host, SELLER_TIER_REAPPLY_PREVIEW_ATTR)?.click();
    await flushAsync();

    expect(runReapplyManualTier).toHaveBeenCalledWith({
      tier_id: 'tier-1', apply: { permissions: true, length: true }, who: 'unchanged', preview: true,
    });
    const rows = findAllByAttr(host, SELLER_TIER_REAPPLY_ROW_ATTR);
    expect(rows.map((row) => row.getAttribute(SELLER_TIER_REAPPLY_ROW_ATTR))).toEqual(['customer-1', 'customer-2']);
    expect(textOf(rows[1]!)).toContain('Changed by hand, left alone');
    expect(textOf(rows[1]!)).toContain('End date');
    expect(textOf(findByAttr(host, SELLER_TIER_REAPPLY_STATUS_ATTR)!)).toContain('1 would be re-applied, 1 left alone.');
    expect(submit.textContent).toBe('Re-apply to 1 customer');
    expect(submit.disabled).toBe(false);

    submit.click();
    await flushAsync();
    expect(runReapplyManualTier).toHaveBeenLastCalledWith({
      tier_id: 'tier-1', apply: { permissions: true, length: true }, who: 'unchanged', preview: false,
    });
    const status = findByAttr(host, SELLER_TIER_REAPPLY_STATUS_ATTR)!;
    expect(status.getAttribute('data-kind')).toBe('success');
    expect(textOf(status)).toContain('Done. 1 re-applied, 1 left alone.');
    mount.dispose();
  });

  it('D-309: re-applies to the ones ticked, and a choice changed after the preview asks for a new one', async () => {
    const host = makeFakeElement('div');
    const base = overview();
    const runReapplyManualTier: SellerManualTierReapplyCaller = vi.fn(async (request) => ({
      tier: base.tiers[0]!,
      preview: request.preview ?? false,
      customers: [reapplyRow(), reapplyRow({ customer_id: 'customer-2', label: 'bea@example.com' })],
      overview: base,
    }));
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'detail', subpage: 'tiers', itemId: 'tier-1', tab: 'customers' },
      runGetOverview: async () => base,
      runReapplyManualTier,
    });
    await mount.whenLoaded();
    const who = reapplyField(host, 'who');
    who.value = 'picked';
    fireChange(who);
    findByAttr(host, SELLER_TIER_REAPPLY_PREVIEW_ATTR)?.click();
    await flushAsync();

    // Picking previews every open customer of the package AS picked, so each row
    // shows what happens if it is ticked (one whose access ended included).
    expect(runReapplyManualTier).toHaveBeenCalledWith({
      tier_id: 'tier-1', apply: { permissions: true, length: true }, who: 'picked',
      customer_ids: ['customer-1'], preview: true,
    });
    const submit = findByAttr(host, SELLER_TIER_REAPPLY_SUBMIT_ATTR)!;
    expect(submit.textContent).toBe('Re-apply to 0 customers');
    expect(submit.disabled).toBe(true);
    const pick = findByAttr(host, SELLER_TIER_REAPPLY_PICK_ATTR, 'customer-2')!;
    pick.checked = true;
    fireChange(pick);
    expect(submit.textContent).toBe('Re-apply to 1 customer');

    submit.click();
    await flushAsync();
    expect(runReapplyManualTier).toHaveBeenLastCalledWith({
      tier_id: 'tier-1', apply: { permissions: true, length: true }, who: 'picked',
      customer_ids: ['customer-2'], preview: false,
    });

    // After the re-render, preview again, then change what is re-applied.
    findByAttr(host, SELLER_TIER_REAPPLY_PREVIEW_ATTR)?.click();
    await flushAsync();
    expect(findAllByAttr(host, SELLER_TIER_REAPPLY_ROW_ATTR)).toHaveLength(2);
    const permissions = reapplyField(host, 'permissions');
    permissions.checked = false;
    fireChange(permissions);
    expect(findAllByAttr(host, SELLER_TIER_REAPPLY_ROW_ATTR)).toHaveLength(0);
    expect(findByAttr(host, SELLER_TIER_REAPPLY_SUBMIT_ATTR)!.disabled).toBe(true);
    expect(textOf(findByAttr(host, SELLER_TIER_REAPPLY_STATUS_ATTR)!))
      .toContain('You changed a choice. Preview again before re-applying.');
    mount.dispose();
  });

  it('D-309: a choice changed while the preview loads is never applied unpreviewed', async () => {
    // Integrity audit, 2026-09-24: the preview took its key from the form when the
    // answer LANDED, so a choice changed meanwhile passed as previewed.
    const host = makeFakeElement('div');
    const base = overview();
    let answer: ((value: SellerManualTierReapplyResponse) => void) | undefined;
    const runReapplyManualTier: SellerManualTierReapplyCaller = vi.fn((request) => request.preview
      ? new Promise<SellerManualTierReapplyResponse>((resolve) => { answer = resolve; })
      : Promise.resolve({ tier: base.tiers[0]!, preview: false, customers: [reapplyRow()], overview: base }));
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'detail', subpage: 'tiers', itemId: 'tier-1', tab: 'customers' },
      runGetOverview: async () => base,
      runReapplyManualTier,
    });
    await mount.whenLoaded();
    const who = reapplyField(host, 'who');
    who.value = 'unchanged';
    fireChange(who);
    findByAttr(host, SELLER_TIER_REAPPLY_PREVIEW_ATTR)?.click();
    await flushAsync();
    // While it loads, the owner switches to everyone…
    who.value = 'everyone';
    fireChange(who);
    answer!({ tier: base.tiers[0]!, preview: true, customers: [reapplyRow()], overview: base });
    await flushAsync();
    // …so the "unchanged" answer is dropped, and nothing can be re-applied.
    expect(findAllByAttr(host, SELLER_TIER_REAPPLY_ROW_ATTR)).toHaveLength(0);
    expect(textOf(findByAttr(host, SELLER_TIER_REAPPLY_STATUS_ATTR)!))
      .toContain('You changed a choice. Preview again before re-applying.');
    const submit = findByAttr(host, SELLER_TIER_REAPPLY_SUBMIT_ATTR)!;
    submit.click();
    await flushAsync();
    expect(runReapplyManualTier).not.toHaveBeenCalledWith(expect.objectContaining({ preview: false }));
    mount.dispose();
  });

  it('D-309: a customer whose access already ended is shown as left alone', async () => {
    const host = makeFakeElement('div');
    const base = overview();
    const lapsed = reapplyRow({
      customer_id: 'customer-2', label: 'gone@example.com', included: false, skipped: 'lapsed',
      end_after: 1_701_000_000_000,
    });
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'detail', subpage: 'tiers', itemId: 'tier-1', tab: 'customers' },
      runGetOverview: async () => base,
      runReapplyManualTier: async (request) => ({
        tier: base.tiers[0]!, preview: request.preview ?? false, customers: [reapplyRow(), lapsed], overview: base,
      }),
    });
    await mount.whenLoaded();
    findByAttr(host, SELLER_TIER_REAPPLY_PREVIEW_ATTR)?.click();
    await flushAsync();
    const row = textOf(findByAttr(host, SELLER_TIER_REAPPLY_ROW_ATTR, 'customer-2')!);
    expect(row).toContain('Access already ended, left alone');
    expect(row).toContain('Unchanged');
    mount.dispose();
  });

  it('D-309: asks the server nothing until something is chosen to re-apply', async () => {
    const host = makeFakeElement('div');
    const runReapplyManualTier = vi.fn<SellerManualTierReapplyCaller>();
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'detail', subpage: 'tiers', itemId: 'tier-1', tab: 'customers' },
      runGetOverview: async () => overview(),
      runReapplyManualTier,
    });
    await mount.whenLoaded();
    // A Re-apply before any preview is refused, even if the button were pressable.
    findByAttr(host, SELLER_TIER_REAPPLY_SUBMIT_ATTR)?.click();
    await flushAsync();
    expect(runReapplyManualTier).not.toHaveBeenCalled();
    expect(textOf(findByAttr(host, SELLER_TIER_REAPPLY_STATUS_ATTR)!))
      .toContain('Preview it first, so you can see what changes.');
    for (const field of ['permissions', 'length']) {
      const box = reapplyField(host, field);
      box.checked = false;
      fireChange(box);
    }
    findByAttr(host, SELLER_TIER_REAPPLY_PREVIEW_ATTR)?.click();
    await flushAsync();
    expect(runReapplyManualTier).not.toHaveBeenCalled();
    const status = findByAttr(host, SELLER_TIER_REAPPLY_STATUS_ATTR)!;
    expect(status.getAttribute('role')).toBe('alert');
    expect(textOf(status)).toContain('Choose its permissions, its length, or both.');
    mount.dispose();
  });

  it('D-309: a package\'s tab re-applies that package only, and says when a pass would end now', async () => {
    // Live 2026-09-24: the tab offered a package picker, so from under one package
    // the owner could re-apply another. And a pass whose length had run out showed
    // its new end as a timestamp of that very minute, which does not read as "ends now".
    const base = overview();
    const second = { ...base.tiers[0]!, tier_id: 'tier-2', display_name: 'Consulting Plus' };
    const twoPackages = overview({ tiers: [base.tiers[0]!, second] });
    const month = 2_592_000_000;
    const lapsed = reapplyRow({
      customer_id: 'customer-2', label: 'lapsed@example.com',
      started_at: 1_690_000_000_000, end_before: null, end_after: 1_700_000_000_000,
    });
    const same = reapplyRow({
      customer_id: 'customer-3', label: 'same@example.com',
      end_before: 1_700_000_000_000 + month, started_at: 1_700_000_000_000, end_after: 1_700_000_000_000 + month,
    });
    for (const tierId of ['tier-1', 'tier-2']) {
      const host = makeFakeElement('div');
      const runReapplyManualTier: SellerManualTierReapplyCaller = vi.fn(async (request) => ({
        tier: twoPackages.tiers.find((tier) => tier.tier_id === request.tier_id)!,
        preview: request.preview ?? false,
        customers: [reapplyRow(), lapsed, same],
        overview: twoPackages,
      }));
      const mount = mountSellerPage({
        host: host as unknown as HTMLElement,
        document: makeFakeDocument() as unknown as Document,
        initialAddress: { kind: 'detail', subpage: 'tiers', itemId: tierId, tab: 'customers' },
        runGetOverview: async () => twoPackages,
        runReapplyManualTier,
      });
      await mount.whenLoaded();
      expect(findByAttr(host, SELLER_TIER_REAPPLY_FIELD_ATTR, 'tier_id')).toBeNull();
      findByAttr(host, SELLER_TIER_REAPPLY_PREVIEW_ATTR)?.click();
      await flushAsync();
      expect(runReapplyManualTier).toHaveBeenCalledWith(expect.objectContaining({ tier_id: tierId }));

      const form = textOf(findByAttr(host, SELLER_TIER_REAPPLY_FORM_ATTR)!);
      expect(form).toContain('Current end');
      expect(form).toContain('After re-applying');
      expect(form).not.toContain('Ends now');
      const row = (id: string) => textOf(findByAttr(host, SELLER_TIER_REAPPLY_ROW_ATTR, id)!);
      expect(row('customer-2')).toContain('Now, then 72h grace');
      expect(row('customer-3')).toContain('Unchanged');
      // A new end inside the package's length is a date, neither of the above.
      expect(row('customer-1')).not.toMatch(/Now, then|Unchanged/);
      mount.dispose();
    }
  });

  it('D-309: a server from before re-applying is named as out of date, not by its rpc error', async () => {
    // The webclient ships separately from the server, so a new webclient paired
    // to 26.9.21 is expected until the owner updates. Its raw error named the rpc
    // method, and the old bulk form it replaced is gone from this webclient.
    const tooOld = async (): Promise<never> => {
      throw { code: 'unknown_method', message: 'Unknown rpc method: server.seller.reapplyManualTier' };
    };
    const update = 'This server can’t re-apply a package yet. Update the server, then try again.';

    const packageHost = makeFakeElement('div');
    const packageMount = mountSellerPage({
      host: packageHost as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'detail', subpage: 'tiers', itemId: 'tier-1', tab: 'customers' },
      runGetOverview: async () => overview(),
      runReapplyManualTier: tooOld,
    });
    await packageMount.whenLoaded();
    findByAttr(packageHost, SELLER_TIER_REAPPLY_PREVIEW_ATTR)?.click();
    await flushAsync();
    const status = findByAttr(packageHost, SELLER_TIER_REAPPLY_STATUS_ATTR)!;
    expect(textOf(status)).toBe(update);
    expect(status.getAttribute('role')).toBe('alert');
    expect(findByAttr(packageHost, SELLER_TIER_REAPPLY_SUBMIT_ATTR)!.disabled).toBe(true);
    packageMount.dispose();

    const customerHost = makeFakeElement('div');
    const customerMount = mountSellerPage({
      host: customerHost as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'detail', subpage: 'customers', itemId: 'customer-1' },
      runGetOverview: async () => overview(),
      runReapplyManualTier: tooOld,
    });
    await customerMount.whenLoaded();
    findByAttr(customerHost, SELLER_CUSTOMER_LIFECYCLE_SUBMIT_ATTR, 'reapply.preview')?.click();
    await flushAsync();
    expect(textOf(findByAttr(customerHost, SELLER_CUSTOMER_LIFECYCLE_STATUS_ATTR)!)).toBe(update);
    expect(findByAttr(customerHost, SELLER_CUSTOMER_LIFECYCLE_SUBMIT_ATTR, 'reapply')!.disabled).toBe(true);
    customerMount.dispose();
  });

  it('D-309: re-applies one customer\'s package from their page, previewed first', async () => {
    const host = makeFakeElement('div');
    const base = overview();
    const runReapplyManualTier: SellerManualTierReapplyCaller = vi.fn(async (request) => ({
      tier: base.tiers[0]!,
      preview: request.preview ?? false,
      customers: [reapplyRow({ changed_by_hand: { end_date: true, permissions: true } })],
      overview: base,
    }));
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'detail', subpage: 'customers', itemId: 'customer-1' },
      runGetOverview: async () => base,
      runReapplyManualTier,
    });
    await mount.whenLoaded();
    const reapply = findByAttr(host, SELLER_CUSTOMER_LIFECYCLE_SUBMIT_ATTR, 'reapply')!;
    expect(reapply.disabled).toBe(true);
    // Refused before a preview, even if the button were pressable.
    reapply.click();
    await flushAsync();
    expect(runReapplyManualTier).not.toHaveBeenCalled();

    findByAttr(host, SELLER_CUSTOMER_LIFECYCLE_SUBMIT_ATTR, 'reapply.preview')?.click();
    await flushAsync();
    const asked = {
      tier_id: 'tier-1', apply: { permissions: true, length: true }, who: 'picked',
      customer_ids: ['customer-1'],
    };
    expect(runReapplyManualTier).toHaveBeenCalledWith({ ...asked, preview: true });
    const line = textOf(findByAttr(host, SELLER_CUSTOMER_REAPPLY_PREVIEW_ATTR)!);
    expect(line).toContain('Current end: ');
    expect(line).toContain('After re-applying: ');
    expect(line).not.toContain('Ends now');
    expect(line).toContain('Someone set their end date by hand; this replaces it.');
    expect(line).toContain('Their permissions were changed by hand; they go back to the package’s own.');
    expect(reapply.disabled).toBe(false);

    reapply.click();
    await flushAsync();
    expect(runReapplyManualTier).toHaveBeenLastCalledWith({ ...asked, preview: false });
    const status = findByAttr(host, SELLER_CUSTOMER_LIFECYCLE_STATUS_ATTR)!;
    expect(status.getAttribute('data-kind')).toBe('success');
    expect(textOf(status)).toContain('Their package is re-applied.');
    mount.dispose();
  });

  it('issues a manual customer and keeps the one-time claim link visible', async () => {
    const host = makeFakeElement('div');
    const newCustomer: SellerCustomer = {
      customer_id: 'customer-2',
      lifecycle_source: 'manual',
      source_customer_id: 'manual-cus-2',
      door_id: 'door-mcp',
      email: 'new@example.com',
      tier_id: 'tier-1',
      contract_id: 'contract-customer-2',
      inbound_token_id: 'inbound-2',
      mcp_token_id: 'inbound-2',
      external_subscription_id: null,
      source_status: 'paid',
      current_period_end: 1_702_000_000_000,
      grace_until: null,
      access_state: 'active',
      claim_email_sent_at: 1_700_000_200_100,
      claim_email_marker: 'claim:claim-2',
      status_email_sent_at: null,
      status_email_marker: null,
      created_at: 1_700_000_200_000,
      updated_at: 1_700_000_200_000,
    };
    const issueResponse: SellerManualCustomerIssueResponse = {
      result: 'created',
      customer: newCustomer,
      claim: {
        claim_url: 'https://seller.example/reception/claim?t=short-lived-claim',
        expires_at: Date.now() + 60_000,
      },
      claim_email_delivery: {
        status: 'sent',
        message_id: 'message-claim-2',
        sent_at: 1_700_000_200_100,
      },
      overview: overview({
        counts: {
          tiers: 1,
          active_tiers: 1,
          customers: 2,
          active_customers: 2,
          grace_customers: 0,
          closed_customers: 0,
        },
        customers: [...overview().customers, newCustomer],
      }),
    };
    const runIssueManualCustomer: SellerManualCustomerIssueCaller = vi.fn(
      async () => issueResponse,
    );
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'create', subpage: 'customers', variant: 'manual' },
      runGetOverview: async () => overview(),
      runIssueManualCustomer,
    });

    await mount.whenLoaded();

    const field = (name: string): FakeElement => {
      const el = findByAttr(host, SELLER_CUSTOMER_FORM_FIELD_ATTR, name);
      if (el === null) throw new Error(`missing field ${name}`);
      return el;
    };
    expect(field('door_id').value).toBe('door-mcp');
    expect(field('entitlement_key').value).toBe('consulting-basic');
    field('source_customer_id').value = 'manual-cus-2';
    field('email').value = 'new@example.com';
    expect(field('send_claim_email').disabled).toBe(false);
    field('send_claim_email').checked = true;
    field('current_period_end').value = '2026-12-20T10:30';
    field('source_status').value = 'paid';
    for (const name of ['token_label', 'token_grants', 'token_expires_at']) {
      expect(findByAttr(host, SELLER_CUSTOMER_FORM_FIELD_ATTR, name)).toBeNull();
    }

    findByAttr(host, SELLER_CUSTOMER_FORM_SUBMIT_ATTR)?.click();
    await flushAsync();

    expect(runIssueManualCustomer).toHaveBeenCalledWith({
      door_id: 'door-mcp',
      entitlement_key: 'consulting-basic',
      source_customer_id: 'manual-cus-2',
      email: 'new@example.com',
      send_claim_email: true,
      current_period_end: new Date(2026, 11, 20, 10, 30).getTime(),
      source_status: 'paid',
    });
    expect(mount.getState().overview?.counts.customers).toBe(2);
    expect(findByAttr(host, SELLER_CUSTOMER_ROW_ATTR, 'customer-2')).not.toBeNull();
    const status = findByAttr(host, SELLER_CUSTOMER_FORM_STATUS_ATTR);
    expect(status?.getAttribute('data-kind')).toBe('success');
    expect(textOf(status!)).toContain('Access link emailed to new@example.com.');
    revealClaimLink(host, status!, 'https://seller.example/reception/claim?t=short-lived-claim');
    expect(textOf(status!)).toContain(
      'https://seller.example/reception/claim?t=short-lived-claim',
    );
    expect(textOf(status!)).not.toContain('recued_customer_bearer');
    mount.dispose();
  });

  it('keeps the only link through a failed read and retry, rejects stale submits and drops it at expiry', async () => {
    vi.useFakeTimers();
    const host = makeFakeElement('div');
    const customer = { ...overview().customers[0]!, source_customer_id: 'one-off' };
    const after = overview({ customers: [customer] });
    const runGetOverview = vi.fn().mockResolvedValueOnce(overview()).mockRejectedValueOnce(new Error('Offline')).mockResolvedValue(after);
    const claim = { claim_url: 'https://example.test/one-off', expires_at: Date.now() + 60_000 };
    const runIssueManualCustomer = vi.fn(async () => ({
      result: 'created' as const, claim, customer, claim_email_delivery: null, overview: after,
    }));
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement, document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'create', subpage: 'customers', variant: 'manual' },
      runGetOverview, runIssueManualCustomer,
    });
    try {
      await mount.whenLoaded();
      findByAttr(host, SELLER_CUSTOMER_FORM_FIELD_ATTR, 'source_customer_id')!.value = 'one-off';
      const submit = findByAttr(host, SELLER_CUSTOMER_FORM_SUBMIT_ATTR)!;
      submit.click();
      expect(mount.hasInFlightWork()).toBe(true);
      void mount.refresh();
      submit.click();
      await flushAsync();
      expect(runGetOverview).toHaveBeenCalledTimes(1);
      expect(mount.hasInFlightWork()).toBe(false);
      expect(mount.unsavedChangesPrompt()).toMatch(/one-off link/);
      await mount.refresh();
      expect(mount.getState().phase).toBe('error');
      revealClaimLink(host, host, claim.claim_url);
      expect(textOf(host)).toContain(claim.claim_url);
      await mount.refresh();
      expect(mount.getState().phase).toBe('ready');
      revealClaimLink(host, host, claim.claim_url);
      expect(textOf(host)).toContain(claim.claim_url);
      submit.click();
      await flushAsync();
      expect(runIssueManualCustomer).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(60_000);
      expect(textOf(host)).not.toContain(claim.claim_url);
      expect(findByAttr(host, 'data-recued-seller-copy-link')).toBeNull();
      expect(mount.unsavedChangesPrompt()).toBeNull();
      findByAttr(host, 'data-recued-seller-delivery-done')!.click();
      expect(findByAttr(host, SELLER_CUSTOMER_FORM_FIELD_ATTR, 'source_customer_id')?.value).toBe('');
    } finally {
      mount.dispose();
      vi.useRealTimers();
    }
  });

  it('requires a new choice when a draft’s package changes or its mail sender goes away', async () => {
    const host = makeFakeElement('div');
    const before = overview();
    const after = overview({
      tiers: [{ ...before.tiers[0]!, entitlement_key: 'replacement' }],
      readiness: [],
    });
    const issue = vi.fn();
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement, document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'create', subpage: 'customers', variant: 'manual' },
      runGetOverview: vi.fn().mockResolvedValueOnce(before).mockResolvedValue(after),
      runIssueManualCustomer: issue,
    });
    const field = (name: string) => findByAttr(host, SELLER_CUSTOMER_FORM_FIELD_ATTR, name)!;
    await mount.whenLoaded();
    field('source_customer_id').value = 'new-buyer';
    field('email').value = 'new@example.test';
    field('send_claim_email').checked = true;
    await mount.refresh();
    const submit = findByAttr(host, SELLER_CUSTOMER_FORM_SUBMIT_ATTR)!;
    expect(field('email').value).toBe('new@example.test');
    expect(field('tier').value).toBe('');
    expect(submit.disabled).toBe(true);
    field('tier').value = after.tiers[0]!.tier_id;
    for (const fn of field('tier').listeners.get('change')!) fn({});
    expect(field('entitlement_key').value).toBe('replacement');
    expect(submit.disabled).toBe(true);
    submit.click();
    field('send_claim_email').checked = false;
    for (const fn of field('send_claim_email').listeners.get('change')!) fn({});
    expect(submit.disabled).toBe(false);
    await flushAsync();
    expect(issue).not.toHaveBeenCalled();
    mount.dispose();
  });

  describe('D-443 — someone who had access before', () => {
    const closed = (over: Partial<SellerCustomer> = {}): SellerCustomer => ({
      ...overview().customers[0]!, customer_id: 'customer-closed', source_customer_id: 'back', access_state: 'closed', ...over,
    });
    const form = async (over: Partial<SellerOverview>, issue: SellerManualCustomerIssueCaller = vi.fn()) => {
      const host = makeFakeElement('div');
      const mount = mountSellerPage({
        host: host as unknown as HTMLElement, document: makeFakeDocument() as unknown as Document,
        initialAddress: { kind: 'create', subpage: 'customers', variant: 'manual' },
        runGetOverview: async () => overview(over), runIssueManualCustomer: issue,
      });
      await mount.whenLoaded();
      const field = (name: string) => findByAttr(host, SELLER_CUSTOMER_FORM_FIELD_ATTR, name)!;
      const type = (name: string, value: string) => {
        field(name).value = value;
        for (const event of ['input', 'change']) for (const fn of field(name).listeners.get(event) ?? []) fn({});
      };
      return { host, mount, field, type, submit: findByAttr(host, SELLER_CUSTOMER_FORM_SUBMIT_ATTR)! };
    };

    it('gets a new access: the page says the old one stays closed, and offers the link by email', async () => {
      const issue = vi.fn();
      const { host, mount, field, type, submit } = await form({ customers: [closed()] }, issue);
      type('source_customer_id', 'back');
      expect(textOf(host)).toContain('Their earlier access is closed and stays closed. They get a new one, with a new link.');
      expect(submit.textContent).toBe('Give someone access');
      expect(submit.disabled).toBe(false);
      expect(field('send_claim_email').disabled).toBe(false);
      field('send_claim_email').checked = false;
      submit.click();
      await flushAsync();
      expect(issue).toHaveBeenCalledWith({ source_customer_id: 'back', door_id: 'door-mcp', entitlement_key: 'consulting-basic' });
      mount.dispose();
    });

    it('a server from before says to update it, not that something cannot be extended', async () => {
      const refusal = new Error('server.seller.issueManualCustomer: seller_customer_access_invalid: '
        + "extend cannot modify closed customer 'customer-closed'");
      const { host, mount, field, type, submit } = await form({ customers: [closed()] }, vi.fn().mockRejectedValue(refusal));
      type('source_customer_id', 'back');
      field('send_claim_email').checked = false;
      submit.click();
      await flushAsync();
      expect(textOf(findByAttr(host, SELLER_CUSTOMER_FORM_STATUS_ATTR)!))
        .toBe('This server can’t give a former customer new access yet. Update the server, then try again.');
      expect(submit.disabled).toBe(false);
      mount.dispose();
    });

    it('goes on with an open access: the one to the chosen package before any other', async () => {
      const basic = overview().tiers[0]!;
      const tiers = [basic, { ...basic, tier_id: 'tier-2', entitlement_key: 'consulting-pro', display_name: 'Consulting Pro' }];
      const { host, mount, field, type, submit } = await form({
        tiers,
        customers: [
          closed(),
          closed({ customer_id: 'customer-pro', tier_id: 'tier-2', access_state: 'active' }),
          closed({ customer_id: 'customer-basic', access_state: 'grace' }),
        ],
      });
      type('source_customer_id', 'back');
      type('tier', 'tier-1');
      expect(textOf(host)).toContain('This updates existing access. No new link or email will be sent.');
      expect([submit.textContent, submit.disabled, field('send_claim_email').disabled]).toEqual(['Update access', false, true]);
      mount.dispose();

      // Only another package is open: they are moved, not given a second one by hand.
      const other = await form({ tiers, customers: [closed(), closed({ customer_id: 'customer-pro', tier_id: 'tier-2', access_state: 'active' })] });
      other.type('source_customer_id', 'back');
      other.type('tier', 'tier-1');
      expect(textOf(other.host)).toContain('This ID already has another package. Open the customer to move them.');
      expect(other.submit.disabled).toBe(true);
      other.mount.dispose();
    });
  });

  it('reports post-commit claim email failure without hiding the manual claim link', async () => {
    const host = makeFakeElement('div');
    const base = overview();
    const customer: SellerCustomer = {
      ...base.customers[0]!,
      customer_id: 'customer-mail-failed',
      source_customer_id: 'manual-mail-failed',
      claim_email_marker: 'claim:claim-mail-failed',
      claim_email_sent_at: null,
    };
    const runIssueManualCustomer: SellerManualCustomerIssueCaller = vi.fn(
      async () => ({
        result: 'created',
        customer,
        claim: {
          claim_url: 'https://seller.example/reception/claim?t=failed-mail-claim',
          expires_at: Date.now() + 60_000,
        },
        claim_email_delivery: {
          status: 'failed',
          error_code: 'MAIL_SEND_NETWORK_FAILED',
        },
        overview: overview({ customers: [customer] }),
      } satisfies SellerManualCustomerIssueResponse),
    );
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'create', subpage: 'customers', variant: 'manual' },
      runGetOverview: async () => base,
      runIssueManualCustomer,
    });
    await mount.whenLoaded();
    const field = (name: string): FakeElement => {
      const el = findByAttr(host, SELLER_CUSTOMER_FORM_FIELD_ATTR, name);
      if (el === null) throw new Error(`missing field ${name}`);
      return el;
    };
    field('source_customer_id').value = 'manual-mail-failed';
    field('email').value = 'buyer@example.com';
    field('send_claim_email').checked = true;

    findByAttr(host, SELLER_CUSTOMER_FORM_SUBMIT_ATTR)?.click();
    await flushAsync();

    const status = findByAttr(host, SELLER_CUSTOMER_FORM_STATUS_ATTR);
    expect(status?.getAttribute('data-kind')).toBe('error');
    expect(status?.getAttribute('role')).toBe('alert');
    expect(textOf(status!)).toContain(
      'Email failed (MAIL_SEND_NETWORK_FAILED). Deliver the link manually.',
    );
    revealClaimLink(host, status!, 'https://seller.example/reception/claim?t=failed-mail-claim');
    expect(textOf(status!)).toContain(
      'https://seller.example/reception/claim?t=failed-mail-claim',
    );
    expect(findByAttr(host, SELLER_CUSTOMER_ROW_ATTR, 'customer-mail-failed'))
      .not.toBeNull();
    mount.dispose();
  });

  it('runs manual customer lifecycle actions against existing rows', async () => {
    const host = makeFakeElement('div');
    const base = overview();
    const extendedCustomer: SellerCustomer = {
      ...base.customers[0]!,
      email: 'renewed@example.com',
      source_status: 'renewed',
      current_period_end: 1_703_000_000_000,
    };
    const swappedCustomer: SellerCustomer = {
      ...extendedCustomer,
      tier_id: 'tier-1',
      source_status: 'upgraded',
      current_period_end: 1_704_000_000_000,
    };
    const reissuedCustomer: SellerCustomer = {
      ...swappedCustomer,
      inbound_token_id: 'inbound-reissued',
      mcp_token_id: 'inbound-reissued',
      updated_at: 1_700_000_250_000,
    };
    const closedCustomer: SellerCustomer = {
      ...reissuedCustomer,
      access_state: 'closed',
      source_status: 'closed_by_owner',
      updated_at: 1_700_000_300_000,
    };
    const runExtendManualCustomer: SellerManualCustomerExtendCaller = vi.fn(
      async () => ({
        customer: extendedCustomer,
        overview: overview({
          customers: [extendedCustomer],
        }),
      }),
    );
    const runSwapManualCustomerTier: SellerManualCustomerSwapTierCaller = vi.fn(
      async () => ({
        customer: swappedCustomer,
        overview: overview({
          customers: [swappedCustomer],
        }),
      }),
    );
    const reissueResponse: SellerManualCustomerReissueTokenResponse = {
      customer: reissuedCustomer,
      claim: {
        claim_url: 'https://seller.example/reception/claim?t=reissued-short-lived-claim',
        expires_at: Date.now() + 60_000,
      },
      overview: overview({
        customers: [reissuedCustomer],
      }),
    };
    const runReissueManualCustomerToken: SellerManualCustomerReissueTokenCaller = vi.fn(
      async () => reissueResponse,
    );
    const runCloseManualCustomer: SellerManualCustomerCloseCaller = vi.fn(
      async () => ({
        customer: closedCustomer,
        overview: overview({
          counts: {
            tiers: 1,
            active_tiers: 1,
            customers: 1,
            active_customers: 0,
            grace_customers: 0,
            closed_customers: 1,
          },
          customers: [closedCustomer],
        }),
      }),
    );
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'customers',
      initialItemId: 'customer-1',
      runGetOverview: async () => base,
      runExtendManualCustomer,
      runSwapManualCustomerTier,
      runReissueManualCustomerToken,
      runCloseManualCustomer,
    });
    await mount.whenLoaded();

    expect(findByAttr(host, SELLER_CUSTOMER_LIFECYCLE_FORM_ATTR)).not.toBeNull();
    const field = (name: string): FakeElement => {
      const el = findByAttr(host, SELLER_CUSTOMER_LIFECYCLE_FIELD_ATTR, name);
      if (el === null) throw new Error(`missing lifecycle field ${name}`);
      return el;
    };
    for (const [name, accessibleName] of [
      ['extend.customer_id', 'Who to give longer'],
      ['extend.email', 'Extension email'],
      ['extend.current_period_end', 'New end time'],
      ['extend.source_status', 'Extension source status'],
      ['swap.customer_id', 'Who to move'],
      ['swap.entitlement_key', 'Swap what it unlocks'],
      ['swap.current_period_end', 'New end time'],
      ['swap.source_status', 'Swap source status'],
      ['close.customer_id', 'Customer to close'],
      ['close.reason', 'Close reason'],
      ['close.source_status', 'Close source status'],
      ['reissue.customer_id', 'Customer to reissue'],
      ['message.customer_id', 'Customer to message'],
    ] as const) {
      expect(field(name).getAttribute('aria-label')).toBe(accessibleName);
    }

    field('extend.customer_id').value = 'customer-1';
    field('extend.email').value = 'renewed@example.com';
    field('extend.current_period_end').value = '2026-12-21T08:00';
    field('extend.source_status').value = 'renewed';
    findByAttr(host, SELLER_CUSTOMER_LIFECYCLE_SUBMIT_ATTR, 'extend')?.click();
    await flushAsync();

    expect(runExtendManualCustomer).toHaveBeenCalledWith({
      customer_id: 'customer-1',
      email: 'renewed@example.com',
      current_period_end: new Date(2026, 11, 21, 8).getTime(),
      source_status: 'renewed',
    });
    expect(textOf(findByAttr(host, SELLER_CUSTOMER_LIFECYCLE_STATUS_ATTR)!))
      .toContain('Their access now lasts longer.');
    expect(textOf(host)).toContain('renewed@example.com');

    field('swap.customer_id').value = 'customer-1';
    field('swap.entitlement_key').value = 'consulting-basic';
    field('swap.current_period_end').value = '2026-12-22T08:00';
    field('swap.source_status').value = 'upgraded';
    findByAttr(host, SELLER_CUSTOMER_LIFECYCLE_SUBMIT_ATTR, 'swap')?.click();
    await flushAsync();

    expect(runSwapManualCustomerTier).toHaveBeenCalledWith({
      customer_id: 'customer-1',
      entitlement_key: 'consulting-basic',
      current_period_end: new Date(2026, 11, 22, 8).getTime(),
      source_status: 'upgraded',
    });
    expect(textOf(findByAttr(host, SELLER_CUSTOMER_LIFECYCLE_STATUS_ATTR)!))
      .toContain('They are on the new package.');

    field('reissue.customer_id').value = 'customer-1';
    for (const name of [
      'reissue.token_label',
      'reissue.token_expires_at',
      'reissue.source_status',
      'reissue.token_grants',
    ]) {
      expect(findByAttr(host, SELLER_CUSTOMER_LIFECYCLE_FIELD_ATTR, name)).toBeNull();
    }
    findByAttr(host, SELLER_CUSTOMER_LIFECYCLE_SUBMIT_ATTR, 'reissue')?.click();
    await flushAsync();

    expect(runReissueManualCustomerToken).toHaveBeenCalledWith({
      customer_id: 'customer-1',
    });
    revealClaimLink(host, findByAttr(host, SELLER_CUSTOMER_LIFECYCLE_STATUS_ATTR)!,
      'https://seller.example/reception/claim?t=reissued-short-lived-claim');
    expect(textOf(findByAttr(host, SELLER_CUSTOMER_LIFECYCLE_STATUS_ATTR)!))
      .toContain(
        'https://seller.example/reception/claim?t=reissued-short-lived-claim',
      );

    findByAttr(host, 'data-recued-seller-delivery-done')!.click();
    field('close.customer_id').value = 'customer-1';
    field('close.reason').value = 'seller_manual';
    field('close.source_status').value = 'closed_by_owner';
    findByAttr(host, SELLER_CUSTOMER_LIFECYCLE_SUBMIT_ATTR, 'close')?.click();
    await flushAsync();

    expect(runCloseManualCustomer).toHaveBeenCalledWith({
      customer_id: 'customer-1',
      reason: 'seller_manual',
      source_status: 'closed_by_owner',
    });
    expect(textOf(findByAttr(host, SELLER_CUSTOMER_LIFECYCLE_STATUS_ATTR)!))
      .toContain('Customer closed.');
    expect(mount.getState().overview?.counts.closed_customers).toBe(1);
    expect(findByAttr(host, SELLER_CUSTOMER_LIFECYCLE_SUBMIT_ATTR, 'close')).toBeNull();
    mount.dispose();
  });

  it('Message customer: opens a confirm modal, then reissues with send_claim_email to the stored email on confirm', async () => {
    const host = makeFakeElement('div');
    const base = overview(); // customer-1 has email buyer@example.com; mail_sender ready
    const messagedCustomer: SellerCustomer = {
      ...base.customers[0]!,
      inbound_token_id: 'inbound-messaged',
      mcp_token_id: 'inbound-messaged',
      claim_email_sent_at: 1_700_000_400_000,
    };
    const runReissueManualCustomerToken: SellerManualCustomerReissueTokenCaller = vi.fn(
      async (): Promise<SellerManualCustomerReissueTokenResponse> => ({
        customer: messagedCustomer,
        claim: {
          claim_url: 'https://seller.example/reception/claim?t=fresh-messaged',
          expires_at: Date.now() + 60_000,
        },
        claim_email_delivery: { status: 'sent', message_id: 'm-1', sent_at: 1_700_000_400_000 },
        overview: overview({ customers: [messagedCustomer] }),
      }),
    );
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'customers',
      initialItemId: 'customer-1',
      runGetOverview: async () => base,
      runReissueManualCustomerToken,
    });
    await mount.whenLoaded();

    const field = (name: string): FakeElement => {
      const el = findByAttr(host, SELLER_CUSTOMER_LIFECYCLE_FIELD_ATTR, name);
      if (el === null) throw new Error(`missing lifecycle field ${name}`);
      return el;
    };
    field('message.customer_id').value = 'customer-1';

    // Clicking "Message customer" opens the confirm modal — nothing sent yet.
    findByAttr(host, SELLER_CUSTOMER_LIFECYCLE_SUBMIT_ATTR, 'message')?.click();
    await flushAsync();
    const modal = findByAttr(host, SELLER_MESSAGE_MODAL_ATTR);
    expect(modal).not.toBeNull();
    expect(textOf(modal!)).toContain('buyer@example.com');
    expect(textOf(modal!)).toContain('the token they use now stops working');
    expect(runReissueManualCustomerToken).not.toHaveBeenCalled();

    // Confirm → reissue with send_claim_email; the recipient is the STORED email.
    findByAttr(host, SELLER_MESSAGE_MODAL_CONFIRM_ATTR)?.click();
    await flushAsync();
    expect(runReissueManualCustomerToken).toHaveBeenCalledWith({
      customer_id: 'customer-1',
      send_claim_email: true,
    });
    expect(textOf(findByAttr(host, SELLER_CUSTOMER_LIFECYCLE_STATUS_ATTR)!))
      .toContain('Access link emailed to buyer@example.com.');
    mount.dispose();
  });

  it('a plan customer gets the two ways to a new link, and nothing the provider decides', async () => {
    const planCustomer: SellerCustomer = {
      ...overview().customers[0]!, lifecycle_source: 'stripe', source_customer_id: 'cus_1', external_subscription_id: 'sub_1', email: null,
    };
    const runReissueManualCustomerToken = vi.fn();
    const host = makeFakeElement('div');
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'customers',
      initialItemId: 'customer-1',
      runGetOverview: async () => overview({ customers: [planCustomer] }),
      runExtendManualCustomer: vi.fn(),
      runSwapManualCustomerTier: vi.fn(),
      runCloseManualCustomer: vi.fn(),
      runReapplyManualTier: vi.fn(),
      runReissueManualCustomerToken: runReissueManualCustomerToken as never,
    });
    await mount.whenLoaded();
    const submit = (action: string) => findByAttr(host, SELLER_CUSTOMER_LIFECYCLE_SUBMIT_ATTR, action);
    expect(['reissue', 'message', 'extend', 'swap', 'close', 'reapply'].filter((action) => submit(action) !== null))
      .toEqual(['reissue', 'message']);
    expect(textOf(host)).toContain('Access link emailedNot by Recued');

    // Nobody's address is known, so the way that needs none is named.
    submit('message')!.click();
    await flushAsync();
    expect(findByAttr(host, SELLER_MESSAGE_MODAL_ATTR)).toBeNull();
    expect(textOf(findByAttr(host, SELLER_CUSTOMER_LIFECYCLE_STATUS_ATTR)!)).toContain('Reissue token');
    submit('reissue')!.click();
    await flushAsync();
    expect(runReissueManualCustomerToken).toHaveBeenCalledWith({ customer_id: 'customer-1' });
    mount.dispose();
  });

  it('D-443 — two accesses of one buyer say which subscription each is for', async () => {
    const plan = (customer_id: string, external_subscription_id: string): SellerCustomer => ({
      ...overview().customers[0]!, customer_id, lifecycle_source: 'paddle', source_customer_id: 'ctm_1', external_subscription_id,
    });
    const host = makeFakeElement('div');
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement, document: makeFakeDocument() as unknown as Document, initialSubpage: 'customers',
      runGetOverview: async () => overview({ customers: [plan('customer-new', 'sub_new'), plan('customer-old', 'sub_old')] }),
    });
    await mount.whenLoaded();
    expect(textOf(findByAttr(host, SELLER_CUSTOMER_ROW_ATTR, 'customer-new')!)).toContain('Subscriptionsub_new');
    expect(textOf(findByAttr(host, SELLER_CUSTOMER_ROW_ATTR, 'customer-old')!)).toContain('Subscriptionsub_old');
    mount.dispose();
  });

  it('Message customer: Cancel closes the modal without sending', async () => {
    const host = makeFakeElement('div');
    const runReissueManualCustomerToken: SellerManualCustomerReissueTokenCaller = vi.fn();
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'customers',
      initialItemId: 'customer-1',
      runGetOverview: async () => overview(),
      runReissueManualCustomerToken,
    });
    await mount.whenLoaded();
    const el = findByAttr(host, SELLER_CUSTOMER_LIFECYCLE_FIELD_ATTR, 'message.customer_id');
    if (el === null) throw new Error('missing message.customer_id');
    el.value = 'customer-1';

    findByAttr(host, SELLER_CUSTOMER_LIFECYCLE_SUBMIT_ATTR, 'message')?.click();
    await flushAsync();
    expect(findByAttr(host, SELLER_MESSAGE_MODAL_ATTR)).not.toBeNull();

    findByAttr(host, SELLER_MESSAGE_MODAL_CANCEL_ATTR)?.click();
    await flushAsync();
    expect(findByAttr(host, SELLER_MESSAGE_MODAL_ATTR)).toBeNull();
    expect(runReissueManualCustomerToken).not.toHaveBeenCalled();
    mount.dispose();
  });

  it('filters manual customer swap tiers to the selected customer door', async () => {
    const host = makeFakeElement('div');
    const base = overview();
    const otherTier: SellerTier = {
      ...base.tiers[0]!,
      tier_id: 'tier-other',
      door_id: 'door-other',
      entitlement_key: 'other-basic',
      display_name: 'Other Basic',
    };
    const otherCustomer: SellerCustomer = {
      ...base.customers[0]!,
      customer_id: 'customer-2',
      source_customer_id: 'manual-cus-2',
      door_id: 'door-other',
      tier_id: 'tier-other',
      contract_id: 'contract-customer-2',
      inbound_token_id: 'inbound-2',
      mcp_token_id: 'inbound-2',
    };
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'customers',
      initialItemId: 'customer-2',
      runGetOverview: async () => overview({
        counts: {
          tiers: 2,
          active_tiers: 2,
          customers: 2,
          active_customers: 2,
          grace_customers: 0,
          closed_customers: 0,
        },
        tiers: [...base.tiers, otherTier],
        customers: [...base.customers, otherCustomer],
      }),
      runSwapManualCustomerTier: async () => ({
        customer: base.customers[0]!,
        overview: base,
      }),
    });
    await mount.whenLoaded();

    const customer = findByAttr(
      host,
      SELLER_CUSTOMER_LIFECYCLE_FIELD_ATTR,
      'swap.customer_id',
    );
    const entitlement = findByAttr(
      host,
      SELLER_CUSTOMER_LIFECYCLE_FIELD_ATTR,
      'swap.entitlement_key',
    );
    if (customer === null || entitlement === null) {
      throw new Error('missing swap lifecycle fields');
    }

    expect(customer.children.map((child) => child.value)).toEqual(['customer-2']);
    expect(entitlement.children.map((child) => child.value)).toEqual([
      'other-basic',
    ]);
    expect(entitlement.value).toBe('other-basic');
    mount.dispose();
  });

  it('does not render caller-authored token controls for manual issue', async () => {
    const host = makeFakeElement('div');
    const runIssueManualCustomer = vi.fn<SellerManualCustomerIssueCaller>();
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'customers',
      runGetOverview: async () => overview(),
      runIssueManualCustomer,
    });
    await mount.whenLoaded();

    for (const name of [
      'token_grants',
      'token_label',
      'token_expires_at',
      'token_concurrency_tier',
      'token_chat_mode',
    ]) {
      expect(findByAttr(host, SELLER_CUSTOMER_FORM_FIELD_ATTR, name)).toBeNull();
    }
    expect(runIssueManualCustomer).not.toHaveBeenCalled();
    mount.dispose();
  });

  it('renders manual reissue as a target-only action', async () => {
    const host = makeFakeElement('div');
    const runReissueManualCustomerToken =
      vi.fn<SellerManualCustomerReissueTokenCaller>();
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'customers',
      initialItemId: 'customer-1',
      runGetOverview: async () => overview(),
      runReissueManualCustomerToken,
    });
    await mount.whenLoaded();

    expect(findByAttr(
      host,
      SELLER_CUSTOMER_LIFECYCLE_FIELD_ATTR,
      'reissue.customer_id',
    )).not.toBeNull();
    for (const name of [
      'reissue.token_grants',
      'reissue.token_label',
      'reissue.token_expires_at',
      'reissue.token_concurrency_tier',
      'reissue.token_chat_mode',
      'reissue.source_status',
    ]) {
      expect(findByAttr(host, SELLER_CUSTOMER_LIFECYCLE_FIELD_ATTR, name)).toBeNull();
    }
    expect(runReissueManualCustomerToken).not.toHaveBeenCalled();
    mount.dispose();
  });

  it('keeps invalid manual tier JSON client-side', async () => {
    const host = makeFakeElement('div');
    const runUpsertManualTier = vi.fn<SellerManualTierUpsertCaller>();
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'create', subpage: 'tiers', variant: 'manual' },
      runGetOverview: async () => overview({ tiers: [] }),
      runUpsertManualTier,
    });
    await mount.whenLoaded();

    for (const [name, value] of [
      ['tier_id', 'tier-bad'],
      ['door_id', 'door-llm'],
      ['entitlement_key', 'bad'],
      ['display_name', 'Bad Tier'],
      ['template_contract_id', 'contract-template-bad'],
    ] as const) {
      const el = findByAttr(host, SELLER_TIER_FORM_FIELD_ATTR, name);
      if (el === null) throw new Error(`missing field ${name}`);
      el.value = value;
    }
    const usage = findByAttr(host, SELLER_TIER_FORM_FIELD_ATTR, 'usage_policy_json');
    if (usage === null) throw new Error('missing usage field');
    usage.value = '[]';

    findByAttr(host, SELLER_TIER_FORM_SUBMIT_ATTR)?.click();
    await flushAsync();

    expect(runUpsertManualTier).not.toHaveBeenCalled();
    const status = findByAttr(host, SELLER_TIER_FORM_STATUS_ATTR);
    expect(status?.getAttribute('role')).toBe('alert');
    expect(textOf(status!)).toContain('The usage rules have to be a JSON object.');
    mount.dispose();
  });

  it('refresh re-reads the overview caller', async () => {
    const host = makeFakeElement('div');
    const runGetOverview = vi
      .fn()
      .mockResolvedValueOnce(overview())
      .mockResolvedValueOnce(overview({
        counts: {
          tiers: 1,
          active_tiers: 1,
          customers: 2,
          active_customers: 2,
          grace_customers: 0,
          closed_customers: 0,
        },
      }));
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'overview',
      runGetOverview,
    });
    await mount.whenLoaded();

    findByAttr(host, SELLER_REFRESH_ATTR)?.click();
    await mount.whenLoaded();

    expect(runGetOverview).toHaveBeenCalledTimes(2);
    expect(textOf(host)).toContain('Customers2');
    mount.dispose();
  });

  it('renders load failures inline', async () => {
    const host = makeFakeElement('div');
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      runGetOverview: async () => {
        throw new Error('seller overview unavailable');
      },
    });

    await mount.whenLoaded();

    expect(mount.getState().phase).toBe('error');
    expect(findByAttr(host, SELLER_ERROR_ATTR)).not.toBeNull();
    expect(textOf(host)).toContain('seller overview unavailable');
    mount.dispose();
  });
});

describe('D-250 § D — tier usage limits', () => {
  const stripeTier = () => ({
    tier_id: 'tier-stripe',
    door_id: 'door-mcp',
    lifecycle_source: 'stripe' as const,
    entitlement_key: 'pro',
    display_name: 'Pro',
    template_contract_id: 'contract-template-2',
    external_entitlement_id: 'feat_pro',
    // What `stripe-entitlement-sync` actually mints: no policy at all.
    usage_policy_json: {},
    pass_duration_seconds: null,
    customer_status_enabled_default: false,
    active: true,
    created_at: 1_700_000_000_000,
    updated_at: 1_700_000_100_000,
  });

  it('⛔ NAMES THE UNLIMITED STATE — a `{}` policy renders "no limit", never "None"', async () => {
    // `shortJson({})` rendered "None", which reads far more naturally as "no
    // access" than "no ceiling" — so the riskiest state on the page was
    // described by a word suggesting its opposite.
    const host = makeFakeElement('div');
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'tiers',
      runGetOverview: async () => overview({ tiers: [stripeTier()] }),
    });
    await mount.whenLoaded();
    const text = textOf(host);
    expect(text).toContain('Chat turns: no limit');
    expect(text).toContain('Tool calls: no limit');
  });

  it('⛔⛔ OFFERS THE FORM ON A STRIPE TIER — the one no other form can edit', async () => {
    const host = makeFakeElement('div');
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'tiers',
      initialItemId: 'tier-stripe',
      runGetOverview: async () => overview({ tiers: [stripeTier()] }),
      runSetTierUsagePolicy: async () => ({
        tier: stripeTier(),
        overview: overview({ tiers: [stripeTier()] }),
      }),
    });
    await mount.whenLoaded();
    expect(findByAttr(host, SELLER_TIER_USAGE_FORM_ATTR, 'tier-stripe')).not.toBeNull();
  });

  it('posts only the kinds the owner filled in — blank stays UNLIMITED', async () => {
    // ⚠ The assertion that matters: an untouched kind is OMITTED, because
    // omission is what unlimited IS on the server. Writing a null-limit entry
    // would mean the same thing while implying someone configured it.
    const host = makeFakeElement('div');
    // ⛔ THE PARAMETER IS DECLARED ON PURPOSE. An argless `vi.fn(async () => …)`
    // infers a 0-TUPLE for `mock.calls`, so `calls[0]![0]` is TS2493 — green
    // under vitest and red under `typecheck:tests`, which is in `npm run ci`.
    const runSetTierUsagePolicy = vi.fn(async (_request: {
      tier_id: string;
      usage_policy_json: Record<string, unknown>;
    }) => ({
      tier: stripeTier(),
      overview: overview({ tiers: [stripeTier()] }),
    }));
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'tiers',
      initialItemId: 'tier-stripe',
      runGetOverview: async () => overview({ tiers: [stripeTier()] }),
      runSetTierUsagePolicy,
    });
    await mount.whenLoaded();
    const limit = findByAttr(host, SELLER_TIER_USAGE_FIELD_ATTR, 'tool_call.period_limit');
    expect(limit).not.toBeNull();
    limit!.value = '500';
    findByAttr(host, SELLER_TIER_USAGE_SUBMIT_ATTR, 'tier-stripe')!.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(runSetTierUsagePolicy).toHaveBeenCalledTimes(1);
    const payload = runSetTierUsagePolicy.mock.calls[0]![0];
    expect(payload.tier_id).toBe('tier-stripe');
    expect(payload.usage_policy_json).toEqual({
      tool_call: { period_granularity: 'month', period_limit: 500 },
    });
    // chat_turn was left blank ⇒ omitted ⇒ still unlimited.
    expect(payload.usage_policy_json.chat_turn).toBeUndefined();
  });

  it('keeps both effective rates, aliases and custom data when only one allowance changes', async () => {
    const host = makeFakeElement('div');
    const usage_policy_json = {
      tool_call: { period: 'day', daily_limit: 100, rate_limit_per_min: 60, rate_limit_per_minute: 99, extra: true },
      chat_turn: { period_limit: 1000, rate_limit_per_min: 10 },
      extension: { value: 20 },
    };
    const tier = { ...stripeTier(), usage_policy_json };
    const current = overview({ tiers: [tier] });
    const write = vi.fn(async () => ({ tier, overview: current }));
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement, document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'tiers', initialItemId: tier.tier_id,
      runGetOverview: async () => current, runSetTierUsagePolicy: write,
    });
    await mount.whenLoaded();
    const field = (key: string) => findByAttr(host, SELLER_TIER_USAGE_FIELD_ATTR, key)!;
    expect(field('tool_call.rate_limit_per_minute').value).toBe('60');
    expect(field('chat_turn.rate_limit_per_minute').value).toBe('10');
    expect(field('tool_call.period_granularity').value).toBe('day');
    expect(field('tool_call.period_limit').value).toBe('100');
    field('tool_call.period_limit').value = '0';
    findByAttr(host, SELLER_TIER_USAGE_SUBMIT_ATTR)!.click();
    await flushAsync();
    expect(write).toHaveBeenCalledWith({
      tier_id: tier.tier_id,
      usage_policy_json: {
        ...usage_policy_json,
        tool_call: { period_granularity: 'day', period_limit: 0, rate_limit_per_minute: 60, extra: true },
      },
    });
    mount.dispose();
  });

  it('rejects a partial number and keeps a draft across read failure without reviving a detached save', async () => {
    const host = makeFakeElement('div');
    const tier = stripeTier();
    const current = overview({ tiers: [tier] });
    const read = vi.fn(async () => current);
    const write = vi.fn(async () => ({ tier, overview: current }));
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement, document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'tiers', initialItemId: tier.tier_id, runGetOverview: read, runSetTierUsagePolicy: write,
    });
    await mount.whenLoaded();
    const amount = () => findByAttr(host, SELLER_TIER_USAGE_FIELD_ATTR, 'tool_call.period_limit')!;
    const old = findByAttr(host, SELLER_TIER_USAGE_SUBMIT_ATTR)!;
    amount().value = '1e';
    old.click();
    expect(findByAttr(host, SELLER_TIER_USAGE_STATUS_ATTR)?.getAttribute('role')).toBe('alert');
    amount().value = '22';
    read.mockRejectedValueOnce(new Error('offline'));
    await mount.refresh();
    expect(mount.unsavedChangesPrompt()).toBeTruthy();
    await mount.refresh();
    expect(amount().value).toBe('22');
    old.click();
    await flushAsync();
    expect(write).not.toHaveBeenCalled();
    mount.dispose();
  });

  it('an older paired server without the rpc renders limits READ-ONLY, not broken', async () => {
    // The caller is optional; a server that predates `setTierUsagePolicy`
    // should still show the limits rather than offering a control that 404s.
    const host = makeFakeElement('div');
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'tiers',
      initialItemId: 'tier-stripe',
      runGetOverview: async () => overview({ tiers: [stripeTier()] }),
    });
    await mount.whenLoaded();
    expect(findByAttr(host, SELLER_TIER_USAGE_FORM_ATTR)).toBeNull();
    expect(textOf(host)).toContain('no limit');
  });
});

describe('D-196 consolidation — ONE provider tier synchronization form', () => {
  const withProviders = (
    states: Partial<Record<'stripe' | 'paddle' | 'lemonsqueezy', 'ready' | 'needs_setup'>>,
  ): SellerOverview => overview({
    readiness: [
      ...overview().readiness,
      { key: 'stripe_provider', state: states.stripe ?? 'needs_setup', label: 'Stripe provider', detail: 'Install and enroll Stripe first.', href: '#connections' },
      { key: 'paddle_provider', state: states.paddle ?? 'needs_setup', label: 'Paddle provider', detail: 'Install and enroll Paddle first.', href: '#connections' },
      { key: 'lemonsqueezy_provider', state: states.lemonsqueezy ?? 'needs_setup', label: 'Lemon Squeezy provider', detail: 'Install and enroll Lemon Squeezy first.', href: '#connections' },
    ],
  });
  const tierResponse = (refreshed: SellerOverview, provider: 'stripe' | 'paddle' | 'lemonsqueezy', ids: string[]) => ({
    provider, connection_name: `${provider}-main`, records_seen: ids.length,
    created_tier_ids: ids, preserved_tier_ids: [], recreated_template_tier_ids: [], reactivated_tier_ids: [], orphaned_tier_ids: [],
    overview: refreshed,
  });
  const mountWith = (opts: {
    initial: SellerOverview;
    runSynchronizeProviderTiers?: SellerProviderTierSynchronizeCaller;
    runProviderImport?: SellerProviderImportCaller;
    runSynchronizeStripeEntitlements?: SellerStripeSynchronizeCaller;
  }) => {
    const host = makeFakeElement('div');
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'setup', section: 'providers' },
      runGetOverview: async () => opts.initial,
      ...(opts.runProviderImport ? { runProviderImport: opts.runProviderImport } : {}),
      ...(opts.runSynchronizeProviderTiers ? { runSynchronizeProviderTiers: opts.runSynchronizeProviderTiers } : {}),
      ...(opts.runSynchronizeStripeEntitlements ? { runSynchronizeStripeEntitlements: opts.runSynchronizeStripeEntitlements } : {}),
    });
    const field = (name: string): FakeElement => {
      const el = findByAttr(host, SELLER_PROVIDER_TIER_SYNC_FIELD_ATTR, name);
      if (el === null) throw new Error(`missing tier sync field ${name}`);
      return el;
    };
    const choose = (provider: string): void => {
      field('provider').value = provider;
      for (const fn of field('provider').listeners.get('change') ?? []) fn({ target: field('provider') });
    };
    const submit = () => findByAttr(host, SELLER_PROVIDER_TIER_SYNC_SUBMIT_ATTR);
    const statusText = () => textOf(findByAttr(host, SELLER_PROVIDER_TIER_SYNC_STATUS_ATTR)!);
    return { host, mount, field, choose, submit, statusText };
  };

  it('never retries a failed review through a legacy write method', async () => {
    const initial = {
      ...withProviders({ stripe: 'ready' }),
      provider_import_connections: { stripe: [{ name: 'primary', display_name: 'Primary' }] },
    };
    const runProviderImport = vi.fn<SellerProviderImportCaller>(async () => {
      throw { code: 'unknown_method', message: 'Unknown method' };
    });
    const runSynchronizeProviderTiers = vi.fn<SellerProviderTierSynchronizeCaller>();
    const runSynchronizeStripeEntitlements = vi.fn<SellerStripeSynchronizeCaller>();
    const t = mountWith({ initial, runProviderImport, runSynchronizeProviderTiers, runSynchronizeStripeEntitlements });
    await t.mount.whenLoaded();
    t.submit()!.click();
    await flushAsync();
    expect(runProviderImport).toHaveBeenCalledWith(expect.objectContaining({ phase: 'review', connection_name: 'primary' }));
    expect(runSynchronizeProviderTiers).not.toHaveBeenCalled();
    expect(runSynchronizeStripeEntitlements).not.toHaveBeenCalled();
    expect(t.statusText()).toContain('Update the server');
    t.mount.dispose();
  });

  it('prevents a blind retry after a lost apply response and returns to review after refresh', async () => {
    const initial = {
      ...withProviders({ stripe: 'ready' }),
      provider_import_connections: { stripe: [{ name: 'primary', display_name: 'Primary' }] },
    };
    const runProviderImport = vi.fn<SellerProviderImportCaller>(async request => {
      if (request.phase === 'apply') throw { code: 'timeout', message: 'No reply' };
      return {
        phase: 'review', provider: 'stripe', connection_name: 'primary', revision: 'a'.repeat(64),
        items: [{ change: 'create', tier_id: null, display_name: 'Basic', entitlement_key: 'basic',
          customer_count: 0, recreate_template: false, template_grant_count: 0 }],
      };
    });
    const t = mountWith({ initial, runProviderImport });
    await t.mount.whenLoaded();
    t.submit()!.click();
    await flushAsync();
    t.submit()!.click();
    await flushAsync();
    expect(t.statusText()).toContain('Refresh');
    expect(t.submit()!.disabled).toBe(true);
    t.submit()!.click();
    await t.mount.refresh();
    t.submit()!.click();
    await flushAsync();
    expect(runProviderImport.mock.calls.map(([r]) => r.phase)).toEqual(['review', 'apply', 'review']);
    t.mount.dispose();
  });

  it('seeds Stripe through the unified rpc and renders the refreshed overview', async () => {
    const initial = withProviders({ stripe: 'ready' });
    const refreshed = overview({ ...initial, counts: { ...initial.counts, tiers: 3, active_tiers: 3 } });
    const runSynchronizeProviderTiers = vi.fn<SellerProviderTierSynchronizeCaller>(
      async () => tierResponse(refreshed, 'stripe', ['tier-stripe-basic', 'tier-stripe-pro']),
    );
    const runSynchronizeStripeEntitlements = vi.fn<SellerStripeSynchronizeCaller>();
    const t = mountWith({ initial, runSynchronizeProviderTiers, runSynchronizeStripeEntitlements });
    await t.mount.whenLoaded();

    expect(findByAttr(t.host, SELLER_PROVIDER_TIER_SYNC_FORM_ATTR)).not.toBeNull();
    t.choose('stripe');
    t.field('connection_name').value = 'stripe-main';
    t.field('door_id').value = 'door-llm';
    t.field('door_type').value = 'llm_gateway';
    t.submit()?.click();
    await flushAsync();

    expect(runSynchronizeProviderTiers).toHaveBeenCalledWith({
      provider: 'stripe', connection_name: 'stripe-main', door_id: 'door-llm', door_type: 'llm_gateway',
    });
    expect(runSynchronizeStripeEntitlements).not.toHaveBeenCalled();
    expect(t.statusText()).toContain('Synchronized 2 Stripe features: 2 created');
    expect(t.mount.getState().overview?.counts.tiers).toBe(3);
  });

  it('falls back to the shipped Stripe-only rpc when the paired server does not know the unified one', async () => {
    const initial = withProviders({ stripe: 'ready' });
    const refreshed = overview({ ...initial, counts: { ...initial.counts, tiers: 2 } });
    const runSynchronizeProviderTiers = vi.fn<SellerProviderTierSynchronizeCaller>(async () => {
      throw { code: 'unknown_method', message: 'Unknown rpc method: server.seller.synchronizeProviderTiers' };
    });
    const runSynchronizeStripeEntitlements = vi.fn<SellerStripeSynchronizeCaller>(async () => ({
      connection_name: 'stripe-main', features_seen: 1,
      created_tier_ids: ['tier-stripe-basic'], preserved_tier_ids: [], recreated_template_tier_ids: [], reactivated_tier_ids: [], orphaned_tier_ids: [],
      overview: refreshed,
    }));
    const t = mountWith({ initial, runSynchronizeProviderTiers, runSynchronizeStripeEntitlements });
    await t.mount.whenLoaded();
    t.choose('stripe');
    t.field('door_id').value = 'door-mcp';
    t.field('door_type').value = 'mcp';
    t.submit()?.click();
    // Two rpc hops (the refused unified call, then the alias) — flush twice.
    await flushAsync();
    await flushAsync();

    expect(runSynchronizeStripeEntitlements).toHaveBeenCalledWith({ door_id: 'door-mcp', door_type: 'mcp' });
    expect(t.statusText()).toContain('Synchronized 1 Stripe feature: 1 created');
    expect(t.mount.getState().overview?.counts.tiers).toBe(2);
  });

  it('on a legacy-only host Stripe seeds through the alias and the other providers say they need a newer server', async () => {
    const initial = withProviders({ stripe: 'ready', paddle: 'ready' });
    const runSynchronizeStripeEntitlements = vi.fn<SellerStripeSynchronizeCaller>(async () => ({
      connection_name: 'stripe-main', features_seen: 1,
      created_tier_ids: ['tier-stripe-basic'], preserved_tier_ids: [], recreated_template_tier_ids: [], reactivated_tier_ids: [], orphaned_tier_ids: [],
      overview: initial,
    }));
    const t = mountWith({ initial, runSynchronizeStripeEntitlements });
    await t.mount.whenLoaded();
    t.choose('paddle');
    expect(t.submit()?.disabled).toBe(true);
    expect(t.statusText()).toContain('Paddle needs a newer server to bring things in.');
    t.choose('stripe');
    expect(t.submit()?.disabled).toBe(false);
    t.field('door_id').value = 'door-mcp';
    t.field('door_type').value = 'mcp';
    t.submit()?.click();
    await flushAsync();
    expect(runSynchronizeStripeEntitlements).toHaveBeenCalledWith({ door_id: 'door-mcp', door_type: 'mcp' });
  });

  it('stays disabled until the SELECTED provider is ready, and shows that provider\'s readiness detail', async () => {
    const runSynchronizeProviderTiers = vi.fn<SellerProviderTierSynchronizeCaller>();
    const t = mountWith({ initial: withProviders({ lemonsqueezy: 'ready' }), runSynchronizeProviderTiers });
    await t.mount.whenLoaded();
    t.choose('stripe');
    expect(t.submit()?.disabled).toBe(true);
    expect(t.statusText()).toContain('Install and enroll Stripe first.');
    t.submit()?.click();
    await flushAsync();
    expect(runSynchronizeProviderTiers).not.toHaveBeenCalled();
    t.choose('lemonsqueezy');
    expect(t.submit()?.disabled).toBe(false);
  });

  it('renders validation errors without invoking the provider', async () => {
    const runSynchronizeProviderTiers = vi.fn<SellerProviderTierSynchronizeCaller>();
    const t = mountWith({ initial: withProviders({ stripe: 'ready' }), runSynchronizeProviderTiers });
    await t.mount.whenLoaded();
    t.choose('stripe');
    // The category defaults, so clear it to reach the validation path.
    t.field('door_id').value = '';
    t.submit()?.click();
    await flushAsync();
    expect(runSynchronizeProviderTiers).not.toHaveBeenCalled();
    expect(t.submit()?.disabled).toBe(false);
    expect(t.statusText()).toContain('Category is required');
  });

  it('sends the default category when the owner never opens Advanced', async () => {
    const initial = withProviders({ paddle: 'ready' });
    const runSynchronizeProviderTiers = vi.fn<SellerProviderTierSynchronizeCaller>(
      async (request) => tierResponse(initial, request.provider, ['tier-1']),
    );
    const t = mountWith({ initial, runSynchronizeProviderTiers });
    await t.mount.whenLoaded();
    t.choose('paddle');
    t.field('door_type').value = 'mcp';
    t.submit()?.click();
    await flushAsync();
    expect(runSynchronizeProviderTiers).toHaveBeenCalledWith({
      provider: 'paddle', door_id: SELLER_DEFAULT_DOOR_ID, door_type: 'mcp',
    });
  });

  it('a Lemon Squeezy seed carries the store id; a Paddle seed carries none', async () => {
    const initial = withProviders({ paddle: 'ready', lemonsqueezy: 'ready' });
    const runSynchronizeProviderTiers = vi.fn<SellerProviderTierSynchronizeCaller>(
      async (request) => tierResponse(initial, request.provider, ['tier-1', 'tier-2']),
    );
    const t = mountWith({ initial, runSynchronizeProviderTiers });
    await t.mount.whenLoaded();
    t.choose('lemonsqueezy');
    t.field('store_id').value = '4242';
    t.field('connection_name').value = 'ls-main';
    t.field('door_id').value = 'door-mcp';
    t.field('door_type').value = 'mcp';
    t.submit()?.click();
    await flushAsync();
    expect(runSynchronizeProviderTiers).toHaveBeenCalledWith({
      provider: 'lemonsqueezy', connection_name: 'ls-main', door_id: 'door-mcp', door_type: 'mcp', store_id: '4242',
    });
    expect(t.statusText()).toContain('Synchronized 2 Lemon Squeezy products: 2 created');

    const t2 = mountWith({ initial, runSynchronizeProviderTiers });
    await t2.mount.whenLoaded();
    t2.choose('paddle');
    t2.field('store_id').value = '4242';
    t2.field('door_id').value = 'door-mcp';
    t2.field('door_type').value = 'mcp';
    t2.submit()?.click();
    await flushAsync();
    expect(runSynchronizeProviderTiers).toHaveBeenLastCalledWith({ provider: 'paddle', door_id: 'door-mcp', door_type: 'mcp' });
  });
});

describe('Seller polish (2026-09-03) — separate screens, every level addressable', () => {
  const syncedTier = () => ({
    ...overview().tiers[0]!,
    tier_id: 'tier-stripe',
    lifecycle_source: 'stripe' as const,
    entitlement_key: 'pro',
    display_name: 'Pro',
    external_entitlement_id: 'feat_pro',
    usage_policy_json: {},
  });
  const mountAt = (
    address: Parameters<typeof mountSellerPage>[0]['initialAddress'],
    extra: Partial<Parameters<typeof mountSellerPage>[0]> = {},
    current: SellerOverview = overview(),
  ) => {
    const host = makeFakeElement('div');
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialAddress: address,
      runGetOverview: async () => current,
      ...extra,
    });
    return { host, mount };
  };
  const hrefsOf = (host: FakeElement, attr: string): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const el of findAllByAttr(host, attr)) {
      out[el.getAttribute(attr) ?? ''] = el.getAttribute('href') ?? '';
    }
    return out;
  };

  it('a package record keeps its parent address and the Seller menu links every section', async () => {
    const { host, mount } = mountAt({ kind: 'detail', subpage: 'tiers', itemId: 'tier-1' });
    await mount.whenLoaded();
    // Back is the nearest ancestor, named.
    expect(findByAttr(host, SELLER_BACK_ATTR)?.getAttribute('href')).toBe('#settings/seller/tiers');
    const subnav = hrefsOf(host, SELLER_SUBNAV_LINK_ATTR);
    expect(Object.keys(subnav)).toEqual(['overview', 'offers', 'orders', 'tiers', 'customers', 'usage', 'setup']);
    expect(subnav.setup).toBe('#settings/seller/setup');
    expect(findByAttr(host, SELLER_SUBNAV_LINK_ATTR, 'tiers')?.getAttribute('aria-current')).toBe('page');
    expect(findByAttr(host, SELLER_SUBNAV_LINK_ATTR, 'orders')?.getAttribute('aria-current')).toBeNull();
    mount.dispose();
  });

  it('a tier record offers its edit and customers screens as addressed tabs only when they apply', async () => {
    const manual = mountAt(
      { kind: 'detail', subpage: 'tiers', itemId: 'tier-1', tab: 'edit' },
      { runUpsertManualTier: vi.fn(), runReapplyManualTier: vi.fn() },
    );
    await manual.mount.whenLoaded();
    expect(hrefsOf(manual.host, SELLER_DETAIL_TAB_ATTR)).toEqual({
      record: '#settings/seller/tiers/detail/tier-1',
      edit: '#settings/seller/tiers/detail/tier-1/edit',
      customers: '#settings/seller/tiers/detail/tier-1/customers',
    });
    expect(findByAttr(manual.host, SELLER_DETAIL_TAB_ATTR, 'edit')?.getAttribute('aria-current')).toBe('page');
    // The edit tab IS the metadata form, prefilled from the record.
    expect(findByAttr(manual.host, SELLER_TIER_FORM_FIELD_ATTR, 'tier_id')?.value).toBe('tier-1');
    // The trail names the record and the tab; Back is the record.
    expect(hrefsOf(manual.host, SELLER_BREADCRUMB_LINK_ATTR)['detail:tier-1']).toBe('#settings/seller/tiers/detail/tier-1');
    expect(findByAttr(manual.host, SELLER_BACK_ATTR)?.getAttribute('href')).toBe('#settings/seller/tiers/detail/tier-1');
    manual.mount.dispose();

    // A provider-synchronized tier has one screen: nothing to edit by hand.
    const synced = mountAt(
      { kind: 'detail', subpage: 'tiers', itemId: 'tier-stripe' },
      { runUpsertManualTier: vi.fn(), runReapplyManualTier: vi.fn() },
      overview({ tiers: [syncedTier()] }),
    );
    await synced.mount.whenLoaded();
    expect(Object.keys(hrefsOf(synced.host, SELLER_DETAIL_TAB_ATTR))).toEqual(['record']);
    synced.mount.dispose();
  });

  it('lists offer "new" links only for the screens the paired server can serve', async () => {
    const wired = mountAt({ kind: 'list', subpage: 'tiers', page: 1 }, {
      runUpsertManualTier: vi.fn(),
      runCreatePassTier: vi.fn(),
    });
    await wired.mount.whenLoaded();
    expect(hrefsOf(wired.host, SELLER_CREATE_LINK_ATTR)).toEqual({
      'tiers:manual': '#settings/seller/tiers/new',
      'tiers:pass': '#settings/seller/tiers/new/pass',
    });
    // The forms themselves are no longer on the list.
    expect(findByAttr(wired.host, SELLER_TIER_FORM_ATTR)).toBeNull();
    expect(findByAttr(wired.host, SELLER_PASS_TIER_FORM_ATTR)).toBeNull();
    wired.mount.dispose();

    const narrowed = mountAt({ kind: 'list', subpage: 'tiers', page: 1 });
    await narrowed.mount.whenLoaded();
    expect(findByAttr(narrowed.host, SELLER_LIST_TOOLBAR_ATTR)).toBeNull();
    narrowed.mount.dispose();

    const customers = mountAt({ kind: 'list', subpage: 'customers', page: 1 }, { runIssueManualCustomer: vi.fn() });
    await customers.mount.whenLoaded();
    expect(hrefsOf(customers.host, SELLER_CREATE_LINK_ATTR)).toEqual({ 'customers:manual': '#settings/seller/customers/new' });
    customers.mount.dispose();
  });

  it('a create screen without its rpc says so instead of rendering a dead form', async () => {
    const { host, mount } = mountAt({ kind: 'create', subpage: 'customers', variant: 'manual' });
    await mount.whenLoaded();
    expect(findByAttr(host, SELLER_CUSTOMER_FORM_ATTR)).toBeNull();
    expect(textOf(host)).toContain('You cannot give one out now');
    expect(findByAttr(host, SELLER_BACK_ATTR)?.getAttribute('href')).toBe('#settings/seller/customers');
    mount.dispose();
  });

  it('the setup screen is a directory of three addressed areas with their live state', async () => {
    const current = overview({
      readiness: [
        ...overview().readiness,
        { key: 'paddle_provider', state: 'ready', label: 'Paddle provider', detail: '1 ready', href: null },
      ],
    });
    const { host, mount } = mountAt({ kind: 'list', subpage: 'setup', page: 1 }, {}, current);
    await mount.whenLoaded();
    expect(findByAttr(host, SELLER_SETUP_DIRECTORY_ATTR)).not.toBeNull();
    expect(hrefsOf(host, SELLER_SETUP_ROW_ATTR)).toEqual({
      defaults: '#settings/seller/setup/defaults',
      providers: '#settings/seller/setup/providers',
      gateway: '#settings/seller/setup/gateway',
    });
    expect(textOf(findByAttr(host, SELLER_SETUP_ROW_ATTR, 'providers')!)).toContain('1 of 3 providers ready');
    // None of the forms render on the directory itself.
    expect(findByAttr(host, SELLER_SETTINGS_FORM_ATTR)).toBeNull();
    expect(findByAttr(host, SELLER_PROVIDER_TIER_SYNC_FORM_ATTR)).toBeNull();
    expect(findByAttr(host, SELLER_LLM_GATEWAY_ATTR)).toBeNull();
    mount.dispose();
  });

  it('each setup area renders only itself, under its own breadcrumb', async () => {
    const gateway = mountAt({ kind: 'setup', section: 'gateway' });
    await gateway.mount.whenLoaded();
    expect(findByAttr(gateway.host, SELLER_LLM_GATEWAY_ATTR)).not.toBeNull();
    expect(findByAttr(gateway.host, SELLER_SETTINGS_ATTR)).toBeNull();
    expect(findByAttr(gateway.host, SELLER_SETUP_SECTION_ATTR)?.getAttribute(SELLER_SETUP_SECTION_ATTR)).toBe('gateway');
    expect(hrefsOf(gateway.host, SELLER_BREADCRUMB_LINK_ATTR)).toEqual({
      seller: '#settings/seller',
      'section:setup': '#settings/seller/setup',
    });
    expect(findByAttr(gateway.host, SELLER_BACK_ATTR)?.getAttribute('href')).toBe('#settings/seller/setup');
    gateway.mount.dispose();

    const defaults = mountAt({ kind: 'setup', section: 'defaults' });
    await defaults.mount.whenLoaded();
    expect(findByAttr(defaults.host, SELLER_SETTINGS_ATTR)).not.toBeNull();
    expect(findByAttr(defaults.host, SELLER_LLM_GATEWAY_ATTR)).toBeNull();
    defaults.mount.dispose();
  });

  it('a provider deep link opens the tier seed with that provider chosen, and the trail names it', async () => {
    const current = overview({
      readiness: [
        ...overview().readiness,
        { key: 'lemonsqueezy_provider', state: 'ready', label: 'Lemon Squeezy provider', detail: 'ready', href: null },
      ],
    });
    const runSynchronizeProviderTiers = vi.fn<SellerProviderTierSynchronizeCaller>();
    const { host, mount } = mountAt(
      { kind: 'setup', section: 'providers', provider: 'lemonsqueezy' },
      { runSynchronizeProviderTiers },
      current,
    );
    await mount.whenLoaded();
    expect(findByAttr(host, SELLER_PROVIDER_TIER_SYNC_FIELD_ATTR, 'provider')?.value).toBe('lemonsqueezy');
    // Chosen AND ready: the button is live for that provider straight away.
    expect(findByAttr(host, SELLER_PROVIDER_TIER_SYNC_SUBMIT_ATTR)?.disabled).toBe(false);
    expect(hrefsOf(host, SELLER_BREADCRUMB_LINK_ATTR)['setup:providers']).toBe('#settings/seller/setup/providers');
    expect(findByAttr(host, SELLER_BACK_ATTR)?.getAttribute('href')).toBe('#settings/seller/setup/providers');
    mount.dispose();
  });

  it('overview readiness rows link into the setup screen that acts on them', async () => {
    const current = overview({
      readiness: [
        ...overview().readiness,
        { key: 'paddle_provider', state: 'needs_setup', label: 'Paddle provider', detail: 'Install and enroll Paddle first.', href: '#connections' },
        { key: 'llm_gateway', state: 'needs_setup', label: 'LLM gateway route', detail: 'Configure a route.', href: null },
      ],
    });
    const { host, mount } = mountAt({ kind: 'list', subpage: 'overview', page: 1 }, {}, current);
    await mount.whenLoaded();
    const links = hrefsOf(host, SELLER_READINESS_SETUP_LINK_ATTR);
    expect(links.paddle_provider).toBe('#settings/seller/setup/providers/paddle');
    expect(links.llm_gateway).toBe('#settings/seller/setup/gateway');
    expect(links.mail_sender).toBe('#settings/seller/setup/defaults');
    // The provider's own Configure link (to Connections) is kept beside it.
    expect(textOf(findByAttr(host, SELLER_READINESS_ROW_ATTR, 'paddle_provider')!)).toContain('Configure');
    mount.dispose();
  });

  it('a create screen is not a list: no list continuity is restored onto it', async () => {
    const { host, mount } = mountAt({ kind: 'create', subpage: 'tiers', variant: 'manual' }, { runUpsertManualTier: vi.fn() });
    await mount.whenLoaded();
    expect(mount.getState()).toMatchObject({ subpage: 'tiers', selectedItemId: null, create: 'manual', tab: null });
    expect(findByAttr(host, SELLER_CREATE_PAGE_ATTR)?.getAttribute(SELLER_CREATE_PAGE_ATTR)).toBe('tiers:manual');
    expect(findByAttr(host, SELLER_TIER_FORM_ATTR)).not.toBeNull();
    expect(findByAttr(host, SELLER_PAGER_ATTR)).toBeNull();
    mount.dispose();
  });
});

describe('Seller polish — a create screen shows what it just made', () => {
  it('after a manual tier is created, its record card and link appear beneath the form', async () => {
    const host = makeFakeElement('div');
    const base = overview();
    const created = { ...base.tiers[0]!, tier_id: 'tier-new', entitlement_key: 'new', display_name: 'Consulting New' };
    const runUpsertManualTier: SellerManualTierUpsertCaller = vi.fn(async () => ({
      tier: created,
      overview: overview({ tiers: [...base.tiers, created], counts: { ...base.counts, tiers: 2, active_tiers: 2 } }),
    }));
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'create', subpage: 'tiers', variant: 'manual' },
      runGetOverview: async () => base,
      runUpsertManualTier,
    });
    await mount.whenLoaded();
    expect(findByAttr(host, SELLER_TIER_ROW_ATTR)).toBeNull();
    const field = (name: string): FakeElement => findByAttr(host, SELLER_TIER_FORM_FIELD_ATTR, name)!;
    field('tier_id').value = 'tier-new';
    field('door_id').value = 'door-mcp';
    field('entitlement_key').value = 'new';
    field('display_name').value = 'Consulting New';
    field('template_contract_id').value = 'contract-template-1';
    findByAttr(host, SELLER_TIER_FORM_SUBMIT_ATTR)?.click();
    await flushAsync();
    expect(runUpsertManualTier).toHaveBeenCalled();
    // Only the created record, linked to its own screen — not the whole list.
    expect(findAllByAttr(host, SELLER_TIER_ROW_ATTR)).toHaveLength(1);
    expect(findByAttr(host, SELLER_COLLECTION_ITEM_LINK_ATTR, 'tier-new')?.getAttribute('href'))
      .toBe('#settings/seller/tiers/detail/tier-new');
    expect(findByAttr(host, SELLER_PAGER_ATTR)).toBeNull();
    mount.dispose();
  });
});

describe('Seller category (2026-09-03) — door_id defaults, sits behind Advanced, follows the tier', () => {
  it('a manual tier is created under the default category without the owner naming one', async () => {
    const host = makeFakeElement('div');
    const base = overview().tiers[0]!;
    const created: SellerTier = { ...base, tier_id: 'tier-x', door_id: SELLER_DEFAULT_DOOR_ID, entitlement_key: 'x', display_name: 'X' };
    const runUpsertManualTier: SellerManualTierUpsertCaller = vi.fn(async () => ({
      tier: created,
      overview: overview({ tiers: [created] }),
    }));
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'create', subpage: 'tiers', variant: 'manual' },
      runGetOverview: async () => overview({ tiers: [] }),
      runUpsertManualTier,
    });
    await mount.whenLoaded();
    const field = (name: string): FakeElement => {
      const el = findByAttr(host, SELLER_TIER_FORM_FIELD_ATTR, name);
      if (el === null) throw new Error(`missing field ${name}`);
      return el;
    };
    // The category is prefilled and lives inside the Advanced disclosure, not the main grid.
    expect(field('door_id').value).toBe(SELLER_DEFAULT_DOOR_ID);
    expect(field('door_id').parent?.parent?.className).toContain('seller-advanced-settings');
    expect(textOf(host)).not.toContain('Door ID');
    field('tier_id').value = 'tier-x';
    field('entitlement_key').value = 'x';
    field('display_name').value = 'X';
    field('template_contract_id').value = 'contract-template-1';
    findByAttr(host, SELLER_TIER_FORM_SUBMIT_ATTR)?.click();
    await flushAsync();
    expect(runUpsertManualTier).toHaveBeenCalledWith(expect.objectContaining({
      tier_id: 'tier-x',
      door_id: SELLER_DEFAULT_DOOR_ID,
    }));
    mount.dispose();
  });

  it('a pass tier is created under the default category too', async () => {
    const host = makeFakeElement('div');
    const base = overview().tiers[0]!;
    const passTier: SellerTier = { ...base, tier_id: 'tier-day', door_id: SELLER_DEFAULT_DOOR_ID, entitlement_key: 'day-pass', display_name: 'Day pass', pass_duration_seconds: 86_400 };
    const runCreatePassTier: SellerCreatePassTierCaller = vi.fn(
      async (): Promise<SellerCreatePassTierResponse> => ({
        tier: passTier,
        template_contract_id: 'contract-pass-template',
        overview: overview({ tiers: [passTier] }),
      }),
    );
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'create', subpage: 'tiers', variant: 'pass' },
      runGetOverview: async () => overview({ tiers: [] }),
      runCreatePassTier,
    });
    await mount.whenLoaded();
    const field = (name: string): FakeElement => {
      const el = findByAttr(host, SELLER_PASS_TIER_FORM_FIELD_ATTR, name);
      if (el === null) throw new Error(`missing pass-tier field ${name}`);
      return el;
    };
    expect(field('door_id').value).toBe(SELLER_DEFAULT_DOOR_ID);
    expect(textOf(host)).toContain('Access type');
    expect(textOf(host)).not.toContain('Door type');
    field('door_type').value = 'mcp';
    field('entitlement_key').value = 'day-pass';
    field('display_name').value = 'Day pass';
    field('pass_duration_seconds').value = '86400';
    findByAttr(host, SELLER_PASS_TIER_FORM_SUBMIT_ATTR)?.click();
    await flushAsync();
    expect(runCreatePassTier).toHaveBeenCalledWith(expect.objectContaining({
      door_id: SELLER_DEFAULT_DOOR_ID,
      door_type: 'mcp',
      entitlement_key: 'day-pass',
    }));
    mount.dispose();
  });

  it('issuing a customer starts from a tier picker that fills the keys the rpc wants', async () => {
    const host = makeFakeElement('div');
    const base = overview().tiers[0]!;
    const pro: SellerTier = { ...base, tier_id: 'tier-2', entitlement_key: 'consulting-pro', display_name: 'Consulting Pro' };
    const runIssueManualCustomer: SellerManualCustomerIssueCaller = vi.fn(async () => ({
      result: 'extended' as const,
      customer: overview().customers[0]!,
      claim: null,
      claim_email_delivery: null,
      overview: overview({ tiers: [base, pro] }),
    }));
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialAddress: { kind: 'create', subpage: 'customers', variant: 'manual' },
      runGetOverview: async () => overview({ tiers: [base, pro] }),
      runIssueManualCustomer,
    });
    await mount.whenLoaded();
    const field = (name: string): FakeElement => {
      const el = findByAttr(host, SELLER_CUSTOMER_FORM_FIELD_ATTR, name);
      if (el === null) throw new Error(`missing field ${name}`);
      return el;
    };
    const picker = field('tier');
    expect(picker.children.map((o) => o.value)).toEqual(['tier-1', 'tier-2']);
    // One category across the tiers, so the option text does not carry it.
    expect(textOf(picker)).toContain('Consulting Pro · consulting-pro');
    expect(textOf(picker)).not.toContain('door-mcp');
    // The raw keys follow the pick and stay behind Advanced.
    expect(field('entitlement_key').value).toBe('consulting-basic');
    picker.value = 'tier-2';
    for (const fn of picker.listeners.get('change') ?? []) fn({});
    expect(field('door_id').value).toBe('door-mcp');
    expect(field('entitlement_key').value).toBe('consulting-pro');
    expect(field('door_id').parent?.parent?.className).toContain('seller-advanced-settings');
    field('source_customer_id').value = 'cus-pro-1';
    findByAttr(host, SELLER_CUSTOMER_FORM_SUBMIT_ATTR)?.click();
    await flushAsync();
    expect(runIssueManualCustomer).toHaveBeenCalledWith({
      door_id: 'door-mcp',
      entitlement_key: 'consulting-pro',
      source_customer_id: 'cus-pro-1',
    });
    mount.dispose();
  });
});

describe('D-207 ruling (C) — an offer’s checkout link', () => {
  const LINK = 'https://buy.stripe.com/test_kit2900';
  const kit = (over: Partial<{ checkout_url: string | null; state: 'draft' | 'active' | 'paused' | 'archived'; updated_at: number }> = {}) => ({
    offer_id: 'client-kit',
    kind: 'document' as const,
    display_name: 'Client kit',
    description: 'Brief, kickoff and handoff templates',
    pricing_kind: 'fixed' as const,
    amount_minor: 2_900,
    currency: 'USD',
    fulfillment_recipe_id: null,
    checkout_url: null as string | null,
    fulfillment_config: null,
    state: 'active' as 'draft' | 'active' | 'paused' | 'archived',
    created_by_recipe_id: null,
    created_at: 1_700_000_000_000,
    updated_at: 1_700_000_000_000,
    ...over,
  });
  /** A server that applies the request faithfully. */
  const applying = (state: ReturnType<typeof kit>['state'] = 'active'): SellerOfferCheckoutUrlCaller => vi.fn(async (request) => {
    const offer = kit({ state, checkout_url: request.checkout_url, updated_at: request.expected_updated_at + 1 });
    return { result: 'updated' as const, offer, overview: overview({ offers: [offer] }) };
  });
  const mountKit = async (
    offer: ReturnType<typeof kit>,
    runSetOfferCheckoutUrl?: SellerOfferCheckoutUrlCaller,
  ) => {
    const host = makeFakeElement('div');
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'offers',
      initialItemId: 'client-kit',
      runGetOverview: async () => overview({ offers: [offer] }),
      ...(runSetOfferCheckoutUrl === undefined ? {} : { runSetOfferCheckoutUrl }),
    });
    await mount.whenLoaded();
    return { host, mount };
  };
  it('saves a pasted link, trimmed, through the owner-only call and shows it', async () => {
    const run = applying();
    const { host, mount } = await mountKit(kit(), run);

    expect(textOf(findByAttr(host, SELLER_OFFERS_ATTR)!)).toContain('Public forms need a checkout link');
    expect(findByAttr(host, SELLER_OFFER_CHECKOUT_ACTION_ATTR, 'remove')).toBeNull();

    findByAttr(host, SELLER_OFFER_CHECKOUT_INPUT_ATTR)!.value = `  ${LINK}  `;
    findByAttr(host, SELLER_OFFER_CHECKOUT_ACTION_ATTR, 'save')?.click();
    await flushAsync();
    await flushAsync();

    expect(run).toHaveBeenCalledWith({
      offer_id: 'client-kit',
      expected_updated_at: 1_700_000_000_000,
      checkout_url: LINK,
    });
    expect(mount.getState().overview?.offers?.[0]?.checkout_url).toBe(LINK);
    expect(textOf(findByAttr(host, SELLER_OFFER_CHECKOUT_STATUS_ATTR)!)).toBe('Checkout link saved.');
    const row = findByAttr(host, SELLER_OFFER_ROW_ATTR, 'client-kit')!;
    expect(textOf(row)).toContain('$29.00');
    expect(textOf(row)).toContain('active');
    expect(textOf(row)).toContain('buy.stripe.com');
    expect(collectTitles(row)).toContain(LINK);
    expect(findByAttr(host, SELLER_OFFER_CHECKOUT_INPUT_ATTR)?.value).toBe(LINK);
    expect(findByAttr(host, SELLER_OFFER_CHECKOUT_ACTION_ATTR, 'remove')).not.toBeNull();
    mount.dispose();
  });

  it('never saves a blank link; removing it is its own explicit action', async () => {
    const run = applying();
    const { host, mount } = await mountKit(kit({ checkout_url: LINK }), run);

    findByAttr(host, SELLER_OFFER_CHECKOUT_INPUT_ATTR)!.value = '   ';
    findByAttr(host, SELLER_OFFER_CHECKOUT_ACTION_ATTR, 'save')?.click();
    await flushAsync();
    expect(run).not.toHaveBeenCalled();
    const status = findByAttr(host, SELLER_OFFER_CHECKOUT_STATUS_ATTR)!;
    expect(status.getAttribute('role')).toBe('alert');
    expect(textOf(status)).toContain('starts with https://');

    const remove = findByAttr(host, SELLER_OFFER_CHECKOUT_ACTION_ATTR, 'remove')!;
    remove.click();
    const dialog = findByAttr(host, SELLER_MESSAGE_MODAL_ATTR)!;
    expect(textOf(dialog)).toContain(LINK);
    expect(textOf(dialog)).toContain('$29.00');
    findByAttr(dialog, SELLER_MESSAGE_MODAL_CANCEL_ATTR)!.click();
    expect(run).not.toHaveBeenCalled();
    remove.click();
    findByAttr(host, SELLER_MESSAGE_MODAL_CONFIRM_ATTR)!.click();
    await flushAsync();
    await flushAsync();
    expect(run).toHaveBeenCalledWith({
      offer_id: 'client-kit',
      expected_updated_at: 1_700_000_000_000,
      checkout_url: null,
    });
    expect(mount.getState().overview?.offers?.[0]?.checkout_url).toBeNull();
    expect(textOf(findByAttr(host, SELLER_OFFER_CHECKOUT_STATUS_ATTR)!)).toBe('Checkout link removed.');
    mount.dispose();
  });

  it('shows the server’s refusal and keeps the stored link', async () => {
    const TOO_LONG = 'That link is too long. Recued adds each order\u2019s reference to it, and the '
      + 'result would be too long to use. Use the short link your payment company gives you.';
    const run: SellerOfferCheckoutUrlCaller = vi.fn(async () => {
      throw new RpcError('bad_request', TOO_LONG, 400, 'server.seller.setOfferCheckoutUrl');
    });
    const { host, mount } = await mountKit(kit({ checkout_url: LINK }), run);

    findByAttr(host, SELLER_OFFER_CHECKOUT_INPUT_ATTR)!.value = `https://buy.stripe.com/${'a'.repeat(480)}`;
    const save = findByAttr(host, SELLER_OFFER_CHECKOUT_ACTION_ATTR, 'save');
    save?.click();
    await flushAsync();
    await flushAsync();

    const status = findByAttr(host, SELLER_OFFER_CHECKOUT_STATUS_ATTR)!;
    expect(status.getAttribute('role')).toBe('alert');
    expect(textOf(status)).toBe(TOO_LONG);
    expect(mount.getState().overview?.offers?.[0]?.checkout_url).toBe(LINK);
    expect(save?.disabled).toBe(false);
    mount.dispose();
  });

  it.each([
    ['returns a different link', { checkout_url: 'https://buy.stripe.com/test_other' }],
    ['also archives the offer', { checkout_url: LINK, state: 'archived' as const }],
  ] as const)('requires a fresh read if a checkout save %s', async (_reason, reply) => {
    const run: SellerOfferCheckoutUrlCaller = vi.fn(async () => {
      const offer = kit({ ...reply, updated_at: 1_700_000_000_001 });
      return { result: 'updated' as const, offer, overview: overview({ offers: [offer] }) };
    });
    const { host, mount } = await mountKit(kit(), run);

    findByAttr(host, SELLER_OFFER_CHECKOUT_INPUT_ATTR)!.value = LINK;
    findByAttr(host, SELLER_OFFER_CHECKOUT_ACTION_ATTR, 'save')?.click();
    await flushAsync();
    await flushAsync();

    expect(mount.getState().overview?.offers?.[0]?.checkout_url).toBeNull();
    expect(textOf(findByAttr(host, SELLER_OFFER_CHECKOUT_STATUS_ATTR)!)).toContain('an answer it did not expect');
    expect(findByAttr(host, SELLER_OFFER_CHECKOUT_ACTION_ATTR, 'save')!.disabled).toBe(true);
    expect(findByAttr(host, SELLER_OFFER_CHECKOUT_INPUT_ATTR)!.value).toBe(LINK);
    mount.dispose();
  });

  it('preserves a replacement across a failed read and a conflict until the owner reviews the new version', async () => {
    const host = makeFakeElement('div');
    const original = kit({ checkout_url: LINK });
    const replacement = 'https://pay.example.test/replacement';
    const remote = kit({ checkout_url: 'https://pay.example.test/other', updated_at: original.updated_at + 1 });
    const read = vi.fn().mockResolvedValueOnce(overview({ offers: [original] }))
      .mockRejectedValueOnce(new Error('offline')).mockResolvedValue(overview({ offers: [remote] }));
    const write = applying();
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement, document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'offers', initialItemId: original.offer_id, runGetOverview: read, runSetOfferCheckoutUrl: write,
    });
    await mount.whenLoaded();
    const field = () => findByAttr(host, SELLER_OFFER_CHECKOUT_INPUT_ATTR)!;
    const save = () => findByAttr(host, SELLER_OFFER_CHECKOUT_ACTION_ATTR, 'save')!;
    const oldSave = save();
    field().value = replacement;
    await mount.refresh();
    expect(mount.unsavedChangesPrompt()).toBeTruthy();
    await mount.refresh();
    expect(field().value).toBe(replacement);
    expect(textOf(host)).toContain(remote.checkout_url);
    oldSave.click();
    save().click();
    await mount.refresh();
    expect(save().disabled).toBe(true);
    expect(write).not.toHaveBeenCalled();
    findAllByTag(host, 'button').find(b => b.textContent === 'Keep my draft')!.click();
    expect(write).not.toHaveBeenCalled();
    save().click();
    await flushAsync();
    expect(write).toHaveBeenCalledExactlyOnceWith({
      offer_id: original.offer_id, expected_updated_at: remote.updated_at, checkout_url: replacement,
    });
    expect(mount.unsavedChangesPrompt()).toBeNull();
    mount.dispose();
  });

  it('confirms pause, preserves an unsaved link and sends only the state change', async () => {
    const host = makeFakeElement('div');
    const original = kit({ checkout_url: LINK });
    const paused = kit({ state: 'paused', checkout_url: LINK, updated_at: original.updated_at + 1 });
    const change = vi.fn(async () => ({
      result: 'updated' as const, offer: paused, overview: overview({ offers: [paused] }),
    }));
    const write = applying('paused');
    const mount = mountSellerPage({
      host: host as unknown as HTMLElement, document: makeFakeDocument() as unknown as Document,
      initialSubpage: 'offers', initialItemId: original.offer_id,
      runGetOverview: async () => overview({ offers: [original] }),
      runTransitionOfferState: change, runSetOfferCheckoutUrl: write,
    });
    await mount.whenLoaded();
    const replacement = 'https://pay.example.test/replacement';
    findByAttr(host, SELLER_OFFER_CHECKOUT_INPUT_ATTR)!.value = replacement;
    findByAttr(host, SELLER_OFFER_STATE_ACTION_ATTR, 'paused')!.click();
    expect(change).not.toHaveBeenCalled();
    findByAttr(host, SELLER_MESSAGE_MODAL_CONFIRM_ATTR)!.click();
    await flushAsync();
    expect(change).toHaveBeenCalledExactlyOnceWith({
      offer_id: original.offer_id, expected_state: 'active', next_state: 'paused', expected_updated_at: original.updated_at,
    });
    expect(findByAttr(host, SELLER_OFFER_CHECKOUT_INPUT_ATTR)!.value).toBe(replacement);
    expect(mount.unsavedChangesPrompt()).toBeTruthy();
    expect(write).not.toHaveBeenCalled();
    findByAttr(host, SELLER_OFFER_CHECKOUT_ACTION_ATTR, 'save')!.click();
    await flushAsync();
    expect(write).toHaveBeenCalledExactlyOnceWith({
      offer_id: original.offer_id, expected_updated_at: paused.updated_at, checkout_url: replacement,
    });
    expect(mount.getState().overview?.offers?.[0]).toMatchObject({ state: 'paused', checkout_url: replacement });
    mount.dispose();
  });

  it('previews an offer with its whole checkout link, or says it is not set', async () => {
    // The live drive's first click on an offer opened this preview, and it left the
    // link out: an owner checking which link a form sends buyers to had to open the
    // offer to find out.
    const previewOf = async (offer: ReturnType<typeof kit>) => {
      const host = makeFakeElement('div');
      const mount = mountSellerPage({
        host: host as unknown as HTMLElement,
        document: makeFakeDocument() as unknown as Document,
        initialSubpage: 'offers',
        runGetOverview: async () => overview({ offers: [offer] }),
      });
      await mount.whenLoaded();
      const link = findByAttr(host, SELLER_COLLECTION_ITEM_LINK_ATTR, 'client-kit')!;
      for (const listener of host.children[0]!.listeners.get('click') ?? []) {
        listener({ target: link, button: 0, preventDefault: () => undefined });
      }
      const list = findByAttr(findByAttr(host, LIST_PREVIEW_ATTR)!, LIST_PREVIEW_FACTS_ATTR)!;
      const values = findAllByTag(list, 'dd');
      const facts = Object.fromEntries(
        findAllByTag(list, 'dt').map((term, i) => [textOf(term), textOf(values[i]!)]),
      );
      mount.dispose();
      return facts;
    };
    expect((await previewOf(kit({ checkout_url: LINK })))['Checkout link']).toBe(LINK);
    expect((await previewOf(kit()))['Checkout link']).toBe('Not set');
  });

  it('keeps the link read-only on a host without the call, and on an archived offer', async () => {
    const readOnly = await mountKit(kit({ checkout_url: LINK }));
    expect(findByAttr(readOnly.host, SELLER_OFFER_CHECKOUT_ATTR)).toBeNull();
    expect(textOf(readOnly.host)).toContain(LINK);
    readOnly.mount.dispose();

    const archived = await mountKit(kit({ checkout_url: LINK, state: 'archived' }), applying());
    expect(textOf(findByAttr(archived.host, SELLER_OFFER_CHECKOUT_ATTR)!)).toContain('cannot change');
    expect(findByAttr(archived.host, SELLER_OFFER_CHECKOUT_INPUT_ATTR)).toBeNull();
    expect(findByAttr(archived.host, SELLER_OFFER_CHECKOUT_ACTION_ATTR, 'save')).toBeNull();
    archived.mount.dispose();
  });
});
