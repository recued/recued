/** D-410 slice 12d, its second part — a store's orders followed (§7.5, §12 slice 12d; ruling 31): Shopify's, read by a
 *  sweep, each order's case opened and moved by the reads alone, and the owner told what needs them.
 *
 *  Which automation reads which store: each AI automation switched over and on whose recipe declares that it works a
 *  store's orders (`works: 'store_orders'`), on the store its setting names, else the one D-320's rule gives a run that
 *  names none. Two on one store leave it to the owner, read by neither, rather than tell the owner twice. One paused, or
 *  every automation paused, reads nothing, and catches up when it resumes.
 *
 *  What a sweep reads: the orders changed since its last read (`order.search`, newest first, 25 a page), from a little
 *  before it, since a store's search can lag, each read again harmlessly. When more changed than it reads at once, it
 *  reads the window older than what it read next time, until it caught up. An order created before the automation
 *  started on the store opens no case. What moves with time is looked at too: an order whose owner's days to send it
 *  passed is read again (`order.read`), and a sent one followed long enough is closed.
 *
 *  What Shopify's pack reads, and so what this knows: an order's payment and fulfilment as its two display statuses, its
 *  total, and when it was created and changed. Not when it was paid (the case's payment time is when a read first found
 *  it paid), not a cancel that kept the payment (a voided payment is read as a cancel, a refund as a refund), not its
 *  delivery (a sent order's case closes `STORE_ORDER_FOLLOW_SENT_DAYS` after it was sent), and no dispute or risk. */
import {
  STORE_ORDER_FOLLOW_SENT_DAYS, aiAutomationStoreOrderNotice, isStoreOrderId, isStoreOrderMoney, isStoreOrderName,
  stepAiAutomationCase, storeOrderFloors, storeOrderLate, storeOrderOpens, storeOrderRankOf, storeOrderStageOf,
  switchedOverAiAutomation, type AiAutomationCaseEvent, type AiAutomationWorks, type DishAiAutomation, type ExecutionSource,
  type IngredientManifest, type StoreOrderMoney, type StoreOrderRead,
} from '@recued/contracts';

import type { OpProofRpcDeps } from '../op-proof-rpc.js';
import type { AiAutomationCase, AiAutomationStore } from './ai-automation-store.js';

const DAY_MS = 86_400_000;

/** Shopify's pack's order search returns at most this many a page. */
export const SHOPIFY_ORDER_PAGE = 25;
/** The most pages one sweep reads of one store: past them, it catches up on the rest at the next sweep. */
export const STORE_ORDER_PAGES_PER_SWEEP = 20;
/** How far before its last read a sweep reads again: a store's search can lag behind its changes. */
export const STORE_ORDER_READ_OVERLAP_MS = 10 * 60_000;
/** The most orders one sweep reads again because their owner's days to send passed: the next sweep reads the rest. */
export const STORE_ORDER_LATE_READS_PER_SWEEP = 25;

export const AI_AUTOMATION_STORE_ORDER_SWEEP_FIRST_MS = 45_000;
export const AI_AUTOMATION_STORE_ORDER_SWEEP_EVERY_MS = 5 * 60_000;

const SHOPIFY_CATALOG = 'shopify';
const SHOPIFY_SEARCH = 'order.search';
const SHOPIFY_READ = 'order.read';
const SHOPIFY_DISPUTES = 'dispute.search';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

// ────────────────────────────────────────────────────────────────
// Shopify's order, as a store order's read
// ────────────────────────────────────────────────────────────────

/** A Shopify amount as the format writes it: "45.0" is "45.00". One with more than two decimals, or none at all, is
 *  no total: it is not rounded. */
export const shopifyStoreOrderMoney = (amount: unknown, currency: unknown): StoreOrderMoney | undefined => {
  if (typeof amount !== 'string' || typeof currency !== 'string') return undefined;
  const parts = /^(\d{1,12})(?:\.(\d{1,2}))?$/u.exec(amount.trim());
  if (parts === null) return undefined;
  const money = { currency: currency.trim(), amount: `${parts[1]!}.${(parts[2] ?? '').padEnd(2, '0')}` };
  return isStoreOrderMoney(money) ? money : undefined;
};

/** One order as Shopify's pack reads it, with when it was created and last changed. */
export interface ShopifyStoreOrderRead {
  readonly read: StoreOrderRead;
  readonly created_at?: number;
  readonly updated_at?: number;
}

const timeOf = (value: unknown): number | undefined => {
  if (typeof value !== 'string') return undefined;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : undefined;
};

/** One order as Shopify's pack reads it (an `order.search` edge's node, or `order.read`'s order), as a store order's
 *  read: paid for `PAID` and `PARTIALLY_REFUNDED`, refunded for `REFUNDED`, cancelled for `VOIDED` (a cancel voids the
 *  payment Shopify had not taken), sent for `FULFILLED`; never delivered, disputed or flagged, which the pack does not
 *  read. Null for one with no id or name. */
export const shopifyStoreOrderRead = (node: unknown): ShopifyStoreOrderRead | null => {
  if (!isRecord(node) || !isStoreOrderId(node.id) || !isStoreOrderName(node.name)) return null;
  const financial = typeof node.displayFinancialStatus === 'string' ? node.displayFinancialStatus : '';
  const fulfilment = typeof node.displayFulfillmentStatus === 'string' ? node.displayFulfillmentStatus : '';
  const shopMoney = isRecord(node.totalPriceSet) && isRecord(node.totalPriceSet.shopMoney) ? node.totalPriceSet.shopMoney : undefined;
  const total = shopMoney === undefined ? undefined : shopifyStoreOrderMoney(shopMoney.amount, shopMoney.currencyCode);
  const created_at = timeOf(node.createdAt);
  const updated_at = timeOf(node.updatedAt);
  return {
    read: {
      order_id: node.id, name: node.name.trim(),
      paid: financial === 'PAID' || financial === 'PARTIALLY_REFUNDED',
      fulfilled: fulfilment === 'FULFILLED', delivered: false,
      ...(fulfilment === 'FULFILLMENT_NOT_REQUIRED' ? { nothing_to_send: true } : {}),
      cancelled: financial === 'VOIDED', refunded: financial === 'REFUNDED',
      ...(total !== undefined ? { total } : {}),
    },
    ...(created_at !== undefined ? { created_at } : {}),
    ...(updated_at !== undefined ? { updated_at } : {}),
  };
};

/** A time as Shopify's search syntax takes it, to the second. */
const shopifyTime = (at: number): string => new Date(at).toISOString().replace(/\.\d{3}Z$/u, 'Z');

/** The search for the orders changed after `from`, and, while catching up, by `to`. */
export const shopifyChangedOrdersQuery = (from: number, to?: number): string =>
  `updated_at:>'${shopifyTime(from)}'${to !== undefined ? ` updated_at:<='${shopifyTime(to)}'` : ''}`;

/** Shopify's GraphQL body in a read's answer: the executor's envelope (`{ status, headers, result }`, as `readRecord`
 *  returns every read: the records are at `result.<result_path>`, `resolveCatalogRecordsPath`), or the body itself. */
const bodyOf = (answer: unknown): unknown => (isRecord(answer) && 'result' in answer ? answer.result : answer);

/** One page of an `order.search`: its edges, and Shopify's own word on whether more follow and from where. Null: not an
 *  answer to an order search. */
export const shopifyOrderSearchPage = (answer: unknown): {
  readonly edges: readonly unknown[]; readonly more?: boolean; readonly end?: string;
} | null => {
  const body = bodyOf(answer);
  const orders = isRecord(body) && isRecord(body.data) && isRecord(body.data.orders) ? body.data.orders : undefined;
  if (orders === undefined || !Array.isArray(orders.edges)) return null;
  const page = isRecord(orders.pageInfo) ? orders.pageInfo : undefined;
  return {
    edges: orders.edges,
    ...(typeof page?.hasNextPage === 'boolean' ? { more: page.hasNextPage } : {}),
    ...(typeof page?.endCursor === 'string' && page.endCursor !== '' ? { end: page.endCursor } : {}),
  };
};

// ────────────────────────────────────────────────────────────────
// D-410 ruling 33 — Shopify Payments' disputes
// ────────────────────────────────────────────────────────────────

/** The search for a store's open disputes: those that need a response, or are under review. */
export const SHOPIFY_OPEN_DISPUTES_QUERY = 'status:needs_response OR status:under_review';

/** A Shopify Payments dispute as the sweep reads it: its id, its order's, whether it is open (it needs a response, or
 *  is under review), and when its evidence is due, where Shopify says. */
export interface ShopifyStoreDispute {
  readonly dispute_id: string;
  readonly order_id: string;
  readonly open: boolean;
  readonly due_at?: number;
}

const OPEN_DISPUTE_STATUSES: ReadonlySet<string> = new Set(['NEEDS_RESPONSE', 'UNDER_REVIEW']);

/** One dispute as Shopify's `disputes` answers it; null when it is not one, or names no order. */
export const shopifyDisputeOf = (node: unknown): ShopifyStoreDispute | null => {
  if (!isRecord(node) || typeof node.id !== 'string' || node.id === '' || typeof node.status !== 'string') return null;
  const order_id = isRecord(node.order) && isStoreOrderId(node.order.id) ? node.order.id : undefined;
  if (order_id === undefined) return null;
  const due_at = timeOf(node.evidenceDueBy);
  return { dispute_id: node.id, order_id, open: OPEN_DISPUTE_STATUSES.has(node.status), ...(due_at !== undefined ? { due_at } : {}) };
};

/** Why a read of a store's disputes failed, when it is that the store's app was not given their access. */
const DISPUTES_NOT_GRANTED = /read_shopify_payments_disputes|access denied/iu;

/** One page of a `dispute.search`, as `shopifyOrderSearchPage` reads one of orders. Throws when Shopify answered that the
 *  store's app was not given the disputes' access, its data left out; null: not an answer to a dispute search. */
export const shopifyDisputeSearchPage = (answer: unknown): {
  readonly edges: readonly unknown[]; readonly more?: boolean; readonly end?: string;
} | null => {
  const body = bodyOf(answer);
  const disputes = isRecord(body) && isRecord(body.data) && isRecord(body.data.disputes) ? body.data.disputes : undefined;
  if (disputes === undefined || !Array.isArray(disputes.edges)) {
    const errors = isRecord(body) && Array.isArray(body.errors) ? body.errors : [];
    const denied = errors.some((error) => isRecord(error) && ((isRecord(error.extensions) && error.extensions.code === 'ACCESS_DENIED')
      || (typeof error.message === 'string' && DISPUTES_NOT_GRANTED.test(error.message))));
    if (denied) throw new Error('Access denied: the store\'s app does not grant read_shopify_payments_disputes');
    return null;
  }
  const page = isRecord(disputes.pageInfo) ? disputes.pageInfo : undefined;
  return {
    edges: disputes.edges,
    ...(typeof page?.hasNextPage === 'boolean' ? { more: page.hasNextPage } : {}),
    ...(typeof page?.endCursor === 'string' && page.endCursor !== '' ? { end: page.endCursor } : {}),
  };
};

/** The order an `order.read` answered (`data.order`): null when Shopify has no such order. */
export const shopifyOrderReadOf = (answer: unknown): unknown => {
  const body = bodyOf(answer);
  return isRecord(body) && isRecord(body.data) ? body.data.order : undefined;
};

// ────────────────────────────────────────────────────────────────
// The reads, as the owner's own server makes them
// ────────────────────────────────────────────────────────────────

/** Who reads a store's orders: the owner's own server, reading its own store, as paid documents read the payer. */
export const AI_AUTOMATION_STORE_ORDER_READ_SOURCE: ExecutionSource = {
  channel: 'user', actor: 'user_self', user_id: 'local', client_token_id: 'ai-automation-store-orders',
};

/** A store's orders, read through its pack on a connection, past the catalog gate and its audit. */
export interface StoreOrderReads {
  /** One page of the orders a search finds, newest changed first. Throws what the read threw. */
  readonly search: (connection: string, query: string, after?: string) => Promise<unknown>;
  /** One order, by its id. Undefined: the store has no such order. Throws what the read threw. */
  readonly read: (connection: string, order_id: string) => Promise<unknown>;
  /** D-410 ruling 33 — one page of the disputes a search finds; absent while the pack installed reads none. */
  readonly disputes?: (connection: string, query: string, after?: string) => Promise<unknown>;
}

/** Shopify's reads, through its pack (`order.search`, `order.read`); undefined while its pack is not installed. */
export const createShopifyStoreOrderReads = (deps: {
  readonly manifestOf: (slug: string) => IngredientManifest | undefined;
  readonly readRecord: NonNullable<OpProofRpcDeps['readRecord']>;
}): (() => StoreOrderReads | undefined) => () => {
  const operations = deps.manifestOf(SHOPIFY_CATALOG)?.operations;
  if (operations?.[SHOPIFY_SEARCH] === undefined || operations[SHOPIFY_READ] === undefined) return undefined;
  return {
    search: (connection, query, after) => deps.readRecord({
      ingredient_id: SHOPIFY_CATALOG, operation_key: SHOPIFY_SEARCH, connection,
      args: { query, ...(after !== undefined ? { after } : {}) }, source: AI_AUTOMATION_STORE_ORDER_READ_SOURCE,
    }),
    read: (connection, order_id) => deps.readRecord({
      ingredient_id: SHOPIFY_CATALOG, operation_key: SHOPIFY_READ, connection,
      args: { id: order_id }, source: AI_AUTOMATION_STORE_ORDER_READ_SOURCE,
    }),
    ...(operations[SHOPIFY_DISPUTES] !== undefined ? {
      disputes: (connection: string, query: string, after?: string) => deps.readRecord({
        ingredient_id: SHOPIFY_CATALOG, operation_key: SHOPIFY_DISPUTES, connection,
        args: { query, ...(after !== undefined ? { after } : {}) }, source: AI_AUTOMATION_STORE_ORDER_READ_SOURCE,
      }),
    } : {}),
  };
};

// ────────────────────────────────────────────────────────────────
// The sweep
// ────────────────────────────────────────────────────────────────

/** A dish, as the sweep reads it. */
export interface StoreOrderDish {
  readonly dish_id: string;
  readonly recipe_id: string;
  readonly enabled?: boolean;
  /** The connection it names for each slot (D-320): a run of it reads its store through the one named for Shopify's. */
  readonly connections?: Readonly<Record<string, string>>;
  readonly ai_automation?: unknown;
}

export interface StoreOrdersDeps {
  readonly store: Pick<AiAutomationStore,
    'caseById' | 'step' | 'setRank' | 'storeOrderCaseOf' | 'openStoreOrderCase' | 'openStoreOrderCases'
    | 'storeOrderReadsOf' | 'startStoreOrderReads' | 'noteStoreOrderReads'>;
  readonly dishes: () => readonly StoreOrderDish[];
  /** What a recipe's automation works, as this server runs it. */
  readonly worksOf: (recipe_id: string) => AiAutomationWorks | undefined;
  /** The Shopify connection D-320's rule gives a run that names none: the one set up, or the pack's default. */
  readonly defaultConnection: () => string | undefined;
  /** The slot a dish names its Shopify connection by, as a run of it reads it (`catalogSlotsFrom`); `shopify` when
   *  absent. */
  readonly connectionSlot?: () => string;
  /** Whether a connection a dish names is set up now; absent, every one is. */
  readonly isSetUp?: (connection: string) => boolean;
  /** Shopify's reads; undefined while its pack is not installed. */
  readonly reads: () => StoreOrderReads | undefined;
  /** Every automation paused (the owner's Pause AI, or the server's). */
  readonly isPaused: () => boolean;
  /** One notice to the owner, its place the automation's own page (an order's case has no Chat). */
  readonly notice?: (notice: {
    readonly dish_id: string; readonly case_id: string; readonly message: { readonly title: string; readonly text: string };
  }) => Promise<void>;
  readonly ownerTimeZone?: () => string | undefined;
  readonly now?: () => number;
  readonly log?: (message: string, detail?: Record<string, unknown>) => void;
  /** Test seam: how much one sweep reads (`STORE_ORDER_PAGES_PER_SWEEP`, `STORE_ORDER_LATE_READS_PER_SWEEP`). */
  readonly limits?: { readonly pages_per_sweep?: number; readonly late_reads_per_sweep?: number };
}

export interface AiAutomationStoreOrders {
  /** Read each store an automation works, and follow each order's case. */
  readonly sweep: () => Promise<void>;
  /** D-410 slice 12d, what the owner sees, its third step — the store an automation follows, as its sweep decides it,
   *  for its What it does. */
  readonly storeOf: (dish_id: string) => StoreOrderStoreDecision;
}

/** The store an automation follows, as its sweep decides it: its connection, the others that would read it too (which
 *  leave it to the owner, read by none), and why its last read failed, if it did; or why it follows none. */
export type StoreOrderStoreDecision =
  | {
    readonly connection: string; readonly shared: readonly string[]; readonly failed?: string;
    /** D-410 ruling 33 — whether its disputes are read: the pack installed reads them (`outdated`: a version that reads
     *  none), and the store's app grants their access (`not_granted`, as its last read of them found). */
    readonly disputes: 'read' | 'not_granted' | 'outdated';
  }
  | { readonly none: 'not_installed' | 'no_store' | 'gone' };

/** An automation reading a store. */
interface Working {
  readonly dish: StoreOrderDish;
  readonly settings: DishAiAutomation;
  readonly connection: string;
}

export const createAiAutomationStoreOrders = (deps: StoreOrdersDeps): AiAutomationStoreOrders => {
  const now = deps.now ?? Date.now;
  const log = deps.log ?? (() => undefined);
  const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

  /** Why an automation reads nothing, as last said: said again only when it changes. */
  const holding = new Map<string, string>();
  const hold = (dish_id: string, why: string): void => {
    if (holding.get(dish_id) !== why) log('ai automation: a store\'s orders are not read', { dish_id, why });
    holding.set(dish_id, why);
  };

  const timeZone = (): string | undefined => {
    try {
      return deps.ownerTimeZone?.();
    } catch {
      return undefined;
    }
  };

  /** Why each automation's last read of its store failed, until one does not. */
  const failed = new Map<string, string>();
  /** D-410 ruling 33 — the stores whose app, at their last read of disputes, did not grant their access. */
  const disputesNotGranted = new Set<string>();

  /** Its store is its dish's, as a run of it reads it (D-320): the connection the dish names for Shopify, else the one
   *  set up. One the dish names that is gone holds it: the default would be another store. */
  const decide = (dish: StoreOrderDish): { readonly connection: string } | { readonly none: 'no_store' | 'gone' } => {
    const named = dish.connections?.[deps.connectionSlot?.() ?? SHOPIFY_CATALOG];
    if (named !== undefined && deps.isSetUp?.(named) === false) return { none: 'gone' };
    const connection = named ?? deps.defaultConnection();
    return connection === undefined ? { none: 'no_store' } : { connection };
  };

  /** Each automation that would read a store now, with the store it reads; `say`: why each other one reads none. */
  const candidates = (say?: (dish_id: string, why: string) => void): Working[] => {
    const all: Working[] = [];
    for (const dish of deps.dishes()) {
      if (dish.enabled === false || deps.worksOf(dish.recipe_id) !== 'store_orders') continue;
      const settings = switchedOverAiAutomation(dish);
      if (settings === undefined) continue;
      if (settings.paused === true) {
        say?.(dish.dish_id, 'it is paused');
        continue;
      }
      const decided = decide(dish);
      if ('none' in decided) {
        say?.(dish.dish_id, decided.none === 'gone' ? 'the store its dish names is not set up'
          : 'no store is set up, or several and none named');
        continue;
      }
      all.push({ dish, settings, connection: decided.connection });
    }
    return all;
  };

  /** Each automation reading a store now, with the store it reads: two on one store read it neither. */
  const working = (): Working[] => {
    const all = candidates(hold);
    return all.filter((each) => {
      if (all.filter((other) => other.connection === each.connection).length === 1) return true;
      hold(each.dish.dish_id, 'another automation works the same store\'s orders: left to you');
      return false;
    });
  };

  /** Whether an event would change the case or do anything: a read that changes nothing writes nothing. */
  const moves = (held: AiAutomationCase, event: AiAutomationCaseEvent): boolean => {
    const next = stepAiAutomationCase(held.life, event);
    return next.effects.length > 0 || JSON.stringify(next.life) !== JSON.stringify(held.life);
  };

  /** One read of an order, stepped in its case: its rank worked out again from the read's floors, and what needs the
   *  owner told in one notice. */
  const stepRead = async (held: AiAutomationCase, read: StoreOrderRead, w: Working, at: number): Promise<void> => {
    if (held.life.playbook !== 'store_order') return;
    const setting = w.settings.store_orders;
    const event: AiAutomationCaseEvent = {
      kind: 'store_order', at, read, late: storeOrderLate(held.life.paid_at, storeOrderStageOf(read), setting, at),
    };
    // Its floors hold while their facts do (§2, ruling 11): worked out again from every read. D-410 ruling 33 — a read
    // that does not say of a dispute (its order read) keeps the one the case knows; one saying none is open, none.
    const known = read.dispute === undefined ? held.life.dispute : read.dispute ?? undefined;
    const rank = storeOrderRankOf(storeOrderFloors({
      ...(read.fraud !== undefined ? { fraud: read.fraud } : {}), ...(read.total !== undefined ? { total: read.total } : {}),
      ...(known !== undefined ? { dispute: known } : {}),
    }, setting, at));
    if (rank !== held.rank) deps.store.setRank(held.case_id, rank);
    if (!moves(held, event)) return;
    const stepped = deps.store.step(held.case_id, event);
    if (stepped === null || stepped.life.playbook !== 'store_order') return;
    if (stepped.effects.includes('close')) {
      log('ai automation store order case closed', { dish_id: held.dish_id, case_id: held.case_id, because: stepped.because });
    }
    if (!stepped.effects.includes('surface') || stepped.news === undefined || deps.notice === undefined) return;
    const zone = timeZone();
    await deps.notice({
      dish_id: held.dish_id, case_id: held.case_id,
      message: aiAutomationStoreOrderNotice({
        name: stepped.life.name, news: stepped.news, ...(read.total !== undefined ? { total: read.total } : {}),
        ...(setting?.send_within_days !== undefined ? { send_within_days: setting.send_within_days } : {}),
        ...(stepped.life.dispute !== undefined ? { dispute: stepped.life.dispute } : {}),
        ...(zone !== undefined ? { time_zone: zone } : {}),
      }),
    }).catch((error: unknown) => {
      log('ai automation: a store order\'s notice was not sent', { case_id: held.case_id, error: message(error) });
    });
  };

  /** One order a read found: its case stepped, or one opened on it when it is paid and was created once the automation
   *  started on the store. Another automation's case of it is that automation's. */
  const follow = async (w: Working, since: number, one: ShopifyStoreOrderRead, at: number): Promise<void> => {
    const held = deps.store.storeOrderCaseOf(w.connection, one.read.order_id);
    if (held !== null) {
      if (held.dish_id === w.dish.dish_id) await stepRead(held, one.read, w, at);
      return;
    }
    if (one.created_at === undefined || one.created_at < since || !storeOrderOpens(one.read)) return;
    const opened = await deps.store.openStoreOrderCase({ dish_id: w.dish.dish_id, connection: w.connection, read: one.read });
    if (opened === null) return;
    if (opened.opened) log('ai automation store order case opened', { dish_id: w.dish.dish_id, case_id: opened.case.case_id });
    if (opened.case.dish_id === w.dish.dish_id) await stepRead(opened.case, one.read, w, at);
  };

  /** The orders changed since the last read, each followed; how far it read kept. Throws what a read threw, having
   *  kept nothing: the next sweep reads the same window again. */
  const readChanged = async (w: Working, reads: StoreOrderReads, at: number): Promise<void> => {
    const kept = deps.store.storeOrderReadsOf(w.dish.dish_id, w.connection)
      ?? deps.store.startStoreOrderReads(w.dish.dish_id, w.connection, at);
    const query = shopifyChangedOrdersQuery(kept.read_to - STORE_ORDER_READ_OVERLAP_MS, kept.catch_up_to);
    const found: ShopifyStoreOrderRead[] = [];
    let after: string | undefined;
    let more = false;
    for (let page = 0; page < (deps.limits?.pages_per_sweep ?? STORE_ORDER_PAGES_PER_SWEEP); page += 1) {
      const page = shopifyOrderSearchPage(await reads.search(w.connection, query, after));
      if (page === null) throw new Error('the store\'s answer is not a page of orders');
      for (const edge of page.edges) {
        const one = shopifyStoreOrderRead(isRecord(edge) ? edge.node : undefined);
        if (one !== null) found.push(one);
      }
      // Shopify's own word on the next page, else a full page's last cursor.
      const last = page.edges[page.edges.length - 1];
      after = page.end ?? (isRecord(last) && typeof last.cursor === 'string' ? last.cursor : undefined);
      more = page.more ?? page.edges.length >= SHOPIFY_ORDER_PAGE;
      // A full page with no cursor to go on: what is past it is read at the next sweep, as past the last page.
      if (!more || after === undefined) break;
    }
    let failed = false;
    for (const one of found) {
      try {
        await follow(w, kept.since, one, at);
      } catch (error) {
        failed = true;
        log('ai automation: a store order was not followed', { dish_id: w.dish.dish_id, error: message(error) });
      }
    }
    // One not followed is read again: the window is kept as it was.
    if (failed) return;
    if (more) {
      // More changed than one sweep reads: what it read is followed, and the window older than it is read next.
      const oldest = Math.min(...found.map((one) => one.updated_at ?? Number.POSITIVE_INFINITY));
      const catch_up_to = Number.isFinite(oldest) ? oldest : kept.catch_up_to;
      deps.store.noteStoreOrderReads(w.dish.dish_id, w.connection,
        { read_to: kept.read_to, ...(catch_up_to !== undefined ? { catch_up_to } : {}) });
      log('ai automation: more of a store\'s orders changed than one sweep reads', { dish_id: w.dish.dish_id });
      return;
    }
    deps.store.noteStoreOrderReads(w.dish.dish_id, w.connection, { read_to: kept.catch_up_to ?? at });
  };

  /** What moves with time: a sent order followed long enough is closed; one whose owner's days to send it passed is
   *  read again, and stepped on that read. */
  const followTime = async (w: Working, reads: StoreOrderReads, at: number): Promise<void> => {
    const days = w.settings.store_orders?.send_within_days;
    let reread = 0;
    for (const held of deps.store.openStoreOrderCases(w.dish.dish_id)) {
      const life = held.life;
      if (life.playbook !== 'store_order' || life.connection !== w.connection) continue;
      if (life.state === 'fulfilled') {
        if (life.sent_at !== undefined && at >= life.sent_at + STORE_ORDER_FOLLOW_SENT_DAYS * DAY_MS
          && moves(held, { kind: 'timer', at })) {
          const stepped = deps.store.step(held.case_id, { kind: 'timer', at });
          if (stepped?.effects.includes('close') === true) {
            log('ai automation store order case closed', { dish_id: held.dish_id, case_id: held.case_id, because: stepped.because });
          }
        }
        continue;
      }
      if (life.state !== 'paid' || life.late_told === true || days === undefined || at < life.paid_at + days * DAY_MS) continue;
      if (reread >= (deps.limits?.late_reads_per_sweep ?? STORE_ORDER_LATE_READS_PER_SWEEP)) continue;
      reread += 1;
      try {
        const one = shopifyStoreOrderRead(shopifyOrderReadOf(await reads.read(w.connection, life.order_id)));
        if (one !== null && one.read.order_id === life.order_id) await stepRead(held, one.read, w, at);
      } catch (error) {
        log('ai automation: a store order was not read again', { case_id: held.case_id, error: message(error) });
      }
    }
  };

  /** D-410 ruling 33 — a case's order read again at its store, with what its dispute read said: open (with its due
   *  date) or, for one the case knew, no longer. Its rank is worked out again from it, so a due date drawing near makes
   *  it Critical. */
  const readWithDispute = async (
    held: AiAutomationCase, dispute: StoreOrderRead['dispute'], w: Working, reads: StoreOrderReads, at: number,
  ): Promise<void> => {
    if (held.life.playbook !== 'store_order') return;
    const one = shopifyStoreOrderRead(shopifyOrderReadOf(await reads.read(w.connection, held.life.order_id)));
    if (one === null) return;
    await stepRead(held, { ...one.read, ...(dispute !== undefined ? { dispute } : {}) }, w, at);
  };

  /** D-410 ruling 33 — the store's open Shopify Payments disputes, every page: each one of an order this automation
   *  follows is told to its case; a case whose dispute is no longer open is read again, saying so. Without the store's
   *  app granting their access none is read, and its page says so. */
  const readDisputes = async (w: Working, reads: StoreOrderReads, at: number): Promise<void> => {
    const search = reads.disputes;
    if (search === undefined) return;
    const open = new Map<string, ShopifyStoreDispute>();
    try {
      let after: string | undefined;
      for (let page = 0; page < (deps.limits?.pages_per_sweep ?? STORE_ORDER_PAGES_PER_SWEEP); page += 1) {
        const found = shopifyDisputeSearchPage(await search(w.connection, SHOPIFY_OPEN_DISPUTES_QUERY, after));
        if (found === null) throw new Error('the store\'s answer is not a page of disputes');
        for (const edge of found.edges) {
          const one = shopifyDisputeOf(isRecord(edge) ? edge.node : undefined);
          if (one !== null && one.open) open.set(one.order_id, one);
        }
        if (found.more !== true || found.end === undefined) break;
        after = found.end;
      }
    } catch (error) {
      const why = message(error);
      if (DISPUTES_NOT_GRANTED.test(why)) {
        if (!disputesNotGranted.has(w.connection)) log('ai automation: a store\'s disputes are not read', { connection: w.connection, why });
        disputesNotGranted.add(w.connection);
      } else {
        log('ai automation: a store\'s disputes could not be read', { connection: w.connection, why });
      }
      return;
    }
    disputesNotGranted.delete(w.connection);
    for (const [order_id, dispute] of open) {
      const held = deps.store.storeOrderCaseOf(w.connection, order_id);
      if (held === null || held.dish_id !== w.dish.dish_id) continue;
      await readWithDispute(held, dispute.due_at !== undefined ? { due_at: dispute.due_at } : {}, w, reads, at);
    }
    for (const held of deps.store.openStoreOrderCases(w.dish.dish_id)) {
      if (held.life.playbook !== 'store_order' || held.life.connection !== w.connection || held.life.dispute === undefined
        || open.has(held.life.order_id)) continue;
      await readWithDispute(held, null, w, reads, at);
    }
  };

  const sweepOnce = async (): Promise<void> => {
    if (deps.isPaused()) return;
    const all = working();
    if (all.length === 0) return;
    const reads = deps.reads();
    if (reads === undefined) {
      for (const w of all) hold(w.dish.dish_id, 'Shopify\'s pack is not installed');
      return;
    }
    for (const w of all) {
      const at = now();
      try {
        await readChanged(w, reads, at);
        holding.delete(w.dish.dish_id);
        failed.delete(w.dish.dish_id);
      } catch (error) {
        hold(w.dish.dish_id, `the store could not be read: ${message(error)}`);
        failed.set(w.dish.dish_id, message(error));
        continue;
      }
      await followTime(w, reads, at);
      // D-410 ruling 33 — and its store's disputes, each told to the case of its order.
      await readDisputes(w, reads, at).catch((error: unknown) => {
        log('ai automation: a store\'s disputes were not told', { dish_id: w.dish.dish_id, why: message(error) });
      });
    }
  };

  /** One sweep at a time, whoever asks for one: a sweep asked for while one runs starts once it ends. Two at once would
   *  read the same changes twice, and could open one order's case twice. The timer asks no second while one runs; the
   *  drive of slice 12d asks for its own between the timer's. */
  let running: Promise<void> | undefined;
  const sweep = async (): Promise<void> => {
    while (running !== undefined) await running.catch(() => undefined);
    const once = sweepOnce();
    running = once;
    try {
      await once;
    } finally {
      if (running === once) running = undefined;
    }
  };

  /** D-410 slice 12d, what the owner sees, its third step — as the sweep decides it, whether or not the automation is
   *  switched over, paused or on: the others are those that would read the same store now. */
  const storeOf = (dish_id: string): StoreOrderStoreDecision => {
    if (deps.reads() === undefined) return { none: 'not_installed' };
    const dish = deps.dishes().find((one) => one.dish_id === dish_id);
    const decided = dish === undefined ? { none: 'no_store' as const } : decide(dish);
    if ('none' in decided) return decided;
    const shared = candidates()
      .filter((other) => other.dish.dish_id !== dish_id && other.connection === decided.connection)
      .map((other) => other.dish.dish_id);
    const why = failed.get(dish_id);
    const disputes = deps.reads()?.disputes === undefined ? 'outdated' as const
      : disputesNotGranted.has(decided.connection) ? 'not_granted' as const : 'read' as const;
    return { connection: decided.connection, shared, ...(why !== undefined ? { failed: why } : {}), disputes };
  };

  return { sweep, storeOf };
};

/** The store orders' sweep, soon after boot and every few minutes, one at a time. Returns its stop. */
export const startAiAutomationStoreOrderSweeps = (
  orders: Pick<AiAutomationStoreOrders, 'sweep'>,
  options: { readonly first_ms?: number; readonly every_ms?: number; readonly log?: (message: string, detail?: Record<string, unknown>) => void } = {},
): (() => void) => {
  let running = false;
  const once = (): void => {
    if (running) return;
    running = true;
    void orders.sweep()
      .catch((error: unknown) => {
        options.log?.('ai automation: the store orders\' sweep failed', { error: error instanceof Error ? error.message : String(error) });
      })
      .finally(() => { running = false; });
  };
  const first = setTimeout(once, options.first_ms ?? AI_AUTOMATION_STORE_ORDER_SWEEP_FIRST_MS);
  first.unref?.();
  const every = setInterval(once, options.every_ms ?? AI_AUTOMATION_STORE_ORDER_SWEEP_EVERY_MS);
  every.unref?.();
  return () => {
    clearTimeout(first);
    clearInterval(every);
  };
};
