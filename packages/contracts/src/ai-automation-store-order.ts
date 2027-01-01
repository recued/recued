/** D-410 slice 12d, its first part — a store's order as an AI automation's case (§7.5, §12 slice 12d; ruling 31).
 *
 *  A playbook of its own, `store_order`, beside a paid document's `order`, whose code reads every `order` case as Recued's
 *  own order. Its case is opened and moved only by a read of the store (ruling 31's "Read by a sweep"), never by a
 *  message or a timer, and it tells the owner what needs them (ruling 31's "Follow and tell"): it buys no label and sends
 *  no tracking. Nothing here is one store's own: the server maps each store's order to a {@link StoreOrderRead} (part
 *  2, Shopify first). */
import { INCIDENT_RANKS, type IncidentRank } from './ai-automation-grid.js';
import {
  aiAutomationDayWords, aiAutomationMoneyHundredths, aiAutomationMoneyWords, isAiAutomationCurrency, isAiAutomationMoney,
} from './ai-automation-price.js';
import { CONNECTION_NAME_REGEX } from './platform-record-id.js';

const DAY_MS = 86_400_000;
const PREFIX = 'store_order:';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/u;

/** An order's id or name as a store gives it: text, at most 256 characters, no control character. */
const isStoreText = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== '' && value.length <= 256 && !CONTROL.test(value);
export const isStoreOrderId = isStoreText;
export const isStoreOrderName = isStoreText;

/** The case's key: the store's connection, by its name (which holds no ':', `CONNECTION_NAME_REGEX`), and the order's
 *  own id there. */
export const aiAutomationStoreOrderCaseKey = (connection: string, order_id: string): string =>
  `${PREFIX}${connection}:${order_id}`;

export const isAiAutomationStoreOrderCaseKey = (key: string): boolean => key.startsWith(PREFIX);

/** The store and the order a case's key names; null for any other key. */
export const aiAutomationStoreOrderOf = (
  key: string,
): { readonly connection: string; readonly order_id: string } | null => {
  if (!key.startsWith(PREFIX)) return null;
  const rest = key.slice(PREFIX.length);
  const at = rest.indexOf(':');
  if (at <= 0) return null;
  const connection = rest.slice(0, at);
  const order_id = rest.slice(at + 1);
  return CONNECTION_NAME_REGEX.test(connection) && isStoreOrderId(order_id) ? { connection, order_id } : null;
};

/** An amount in a currency, as the format writes it: three capital letters, and text with two decimals. */
export interface StoreOrderMoney {
  readonly currency: string;
  readonly amount: string;
}

export const isStoreOrderMoney = (value: unknown): value is StoreOrderMoney =>
  isRecord(value) && Object.keys(value).every((key) => key === 'currency' || key === 'amount')
  && isAiAutomationCurrency(value.currency) && isAiAutomationMoney(value.amount);

/** An open dispute of an order's payment (a chargeback): when the store's response is due, where the store says. */
export interface StoreOrderDispute {
  readonly due_at?: number;
}

/** A dispute as a case keeps it, read back: one with no due date, or one whose due date is a time. Null: not one. */
export const storeOrderDisputeOf = (value: unknown): StoreOrderDispute | null => {
  if (!isRecord(value) || Object.keys(value).some((key) => key !== 'due_at')) return null;
  if (value.due_at === undefined) return {};
  return typeof value.due_at === 'number' && Number.isSafeInteger(value.due_at) && value.due_at > 0
    ? { due_at: value.due_at } : null;
};

/** What one read of the store says of one order, as the store holds it, never a message's word (§7.5: paid "only from
 *  the processor's event or a read of it"). Each yes is the whole order's: an order partly sent is not sent, and one
 *  partly refunded is not refunded. */
export interface StoreOrderRead {
  /** Its id at the store. */
  readonly order_id: string;
  /** Its name there, as the owner knows it ("#1052"). */
  readonly name: string;
  /** Paid in full. */
  readonly paid: boolean;
  /** When the store says it was paid. Absent: the store does not say. */
  readonly paid_at?: number;
  /** Every item of it sent. */
  readonly fulfilled: boolean;
  /** The store says there are no items left to send, for example after removing the last one. */
  readonly nothing_to_send?: true;
  /** Delivered, as the store says from its tracking. */
  readonly delivered: boolean;
  readonly cancelled: boolean;
  /** Refunded in full. */
  readonly refunded: boolean;
  /** Its total, in its own currency. */
  readonly total?: StoreOrderMoney;
  /** An open dispute of its payment. D-410 ruling 33 — `null`: the store says none is open, so one its case knew has
   *  ended; absent: the read does not say (a store's order read, which reads no dispute), and its case keeps what it
   *  knew. */
  readonly dispute?: StoreOrderDispute | null;
  /** The store, or its payment's processor, flags it as likely fraud. */
  readonly fraud?: true;
}

/** Where a read finds an order: not paid in full; paid and not sent; sent; delivered; cancelled; refunded. A cancel is
 *  read before a refund: an order cancelled is one not to send, whatever became of its money. */
export const STORE_ORDER_STAGES = ['unpaid', 'paid', 'fulfilled', 'delivered', 'cancelled', 'refunded'] as const;
export type StoreOrderStage = typeof STORE_ORDER_STAGES[number];

export const storeOrderStageOf = (
  read: Pick<StoreOrderRead, 'paid' | 'fulfilled' | 'delivered' | 'cancelled' | 'refunded'>,
): StoreOrderStage =>
  read.cancelled ? 'cancelled'
    : read.refunded ? 'refunded'
      : !read.paid ? 'unpaid'
        : read.delivered ? 'delivered'
          : read.fulfilled ? 'fulfilled' : 'paid';

/** Whether a read opens a case on an order that has none: paid, and not yet delivered, cancelled or refunded. An order
 *  first read when it is already done has nothing left to follow. */
export const storeOrderOpens = (read: StoreOrderRead): boolean => {
  const stage = storeOrderStageOf(read);
  return stage === 'paid' || stage === 'fulfilled';
};

// ────────────────────────────────────────────────────────────────
// The automation's setting (ruling 31)
// ────────────────────────────────────────────────────────────────

/** The most days after its payment an order may go unsent before the owner is told. */
export const STORE_ORDER_SEND_WITHIN_DAYS_MAX = 60;

/** D-410 slice 12d — a store-orders automation's own setting (ruling 31). Absent fields: no total ranks an order
 *  (ruling 31's fourth answer, recommended), and no order is told late. Its store is not here: it is its dish's, the
 *  connection a run of its dish reads (D-320 `dish.connections`, else the one set up), so one choice is made in one
 *  place. */
export interface AiAutomationStoreOrdersSetting {
  /** The total over which an order ranks at least Important (§2), in one currency: an order in another is not compared. */
  readonly important_over?: StoreOrderMoney;
  /** How many days after its payment an order not yet sent is told to the owner, once. */
  readonly send_within_days?: number;
}

/** The setting from a caller, closed: each field as above, or left out. */
export const parseAiAutomationStoreOrdersSetting = (
  value: unknown,
): { readonly setting: AiAutomationStoreOrdersSetting } | { readonly error: string } => {
  if (!isRecord(value)) return { error: 'store_orders must be an object' };
  const unknown = Object.keys(value).find((key) => !['important_over', 'send_within_days'].includes(key));
  if (unknown !== undefined) return { error: `store_orders does not take ${unknown}` };
  const out: { -readonly [K in keyof AiAutomationStoreOrdersSetting]: AiAutomationStoreOrdersSetting[K] } = {};
  if (value.important_over !== undefined) {
    if (!isStoreOrderMoney(value.important_over) || aiAutomationMoneyHundredths(value.important_over.amount) <= 0) {
      return { error: 'store_orders.important_over is a currency (three capital letters, ISO 4217) and an amount above 0 '
        + 'with two decimals' };
    }
    out.important_over = { currency: value.important_over.currency, amount: value.important_over.amount };
  }
  if (value.send_within_days !== undefined) {
    if (typeof value.send_within_days !== 'number' || !Number.isSafeInteger(value.send_within_days)
      || value.send_within_days < 1 || value.send_within_days > STORE_ORDER_SEND_WITHIN_DAYS_MAX) {
      return { error: `store_orders.send_within_days is a whole number of days, 1 to ${String(STORE_ORDER_SEND_WITHIN_DAYS_MAX)}` };
    }
    out.send_within_days = value.send_within_days;
  }
  return { setting: out };
};

// ────────────────────────────────────────────────────────────────
// Its floors (§2): facts its store vouches for
// ────────────────────────────────────────────────────────────────

/** A dispute whose response is due within this many days of a read is Critical (§2). */
export const STORE_ORDER_DISPUTE_DUE_DAYS = 3;

/** A store order's floors, apart from a mail case's (`AI_AUTOMATION_FLOOR_KINDS`, the sender's facts): these are the
 *  order's, which its store vouches for (§2, "a playbook may add floors"). */
export const STORE_ORDER_FLOOR_KINDS = ['order_fraud', 'dispute_due', 'order_dispute', 'order_amount'] as const;
export type StoreOrderFloorKind = typeof STORE_ORDER_FLOOR_KINDS[number];

export interface StoreOrderFloor {
  readonly kind: StoreOrderFloorKind;
  readonly rank: IncidentRank;
}

/** §2 — the floors a read sets: flagged as likely fraud, Critical; its payment disputed, at least Important, and
 *  Critical once the response is due within {@link STORE_ORDER_DISPUTE_DUE_DAYS} days (or overdue); its total over the
 *  owner's amount, in that amount's currency, at least Important. Each lasts while its fact holds: the host works them
 *  out again at every read, so a dispute that ended sets none (ruling 11). */
export const storeOrderFloors = (
  read: Pick<StoreOrderRead, 'fraud' | 'dispute' | 'total'>,
  setting: Pick<AiAutomationStoreOrdersSetting, 'important_over'> | undefined,
  at: number,
): StoreOrderFloor[] => {
  const floors: StoreOrderFloor[] = [];
  if (read.fraud === true) floors.push({ kind: 'order_fraud', rank: 'critical' });
  if (read.dispute !== undefined && read.dispute !== null) {
    const due = read.dispute.due_at;
    floors.push(due !== undefined && due - at <= STORE_ORDER_DISPUTE_DUE_DAYS * DAY_MS
      ? { kind: 'dispute_due', rank: 'critical' } : { kind: 'order_dispute', rank: 'important' });
  }
  const over = setting?.important_over;
  if (over !== undefined && read.total !== undefined && isStoreOrderMoney(read.total) && read.total.currency === over.currency
    && aiAutomationMoneyHundredths(read.total.amount) > aiAutomationMoneyHundredths(over.amount)) {
    floors.push({ kind: 'order_amount', rank: 'important' });
  }
  return floors;
};

/** §2 — a store order's rank: an event carries no words an outsider wrote, so no AI rates it; it starts at Routine and
 *  its floors rank it. */
export const storeOrderRankOf = (floors: readonly StoreOrderFloor[]): IncidentRank =>
  floors.reduce<IncidentRank>(
    (rank, floor) => (INCIDENT_RANKS.indexOf(floor.rank) > INCIDENT_RANKS.indexOf(rank) ? floor.rank : rank), 'routine');

/** Each floor in the owner's words, for the case's log. */
export const STORE_ORDER_FLOOR_WORDS: Readonly<Record<StoreOrderFloorKind, string>> = {
  order_fraud: 'the store flags it as likely fraud',
  dispute_due: `its payment is disputed, and the response is due within ${String(STORE_ORDER_DISPUTE_DUE_DAYS)} days`,
  order_dispute: 'its payment is disputed',
  order_amount: 'its total is over the amount you set',
};

// ────────────────────────────────────────────────────────────────
// Late, and what the owner is told
// ────────────────────────────────────────────────────────────────

/** Whether an order is late to send at `at`: paid and not sent, and the owner's days since its payment passed. Without
 *  the owner's days, none is. */
export const storeOrderLate = (
  paid_at: number, stage: StoreOrderStage, setting: Pick<AiAutomationStoreOrdersSetting, 'send_within_days'> | undefined,
  at: number,
): boolean => setting?.send_within_days !== undefined && stage === 'paid'
  && at >= paid_at + setting.send_within_days * DAY_MS;

/** D-410 slice 12d, its second part — how long a sent order's case follows it with no delivery read: a store whose
 *  reads say nothing of delivery (Shopify's pack) would leave every sent order's case open for ever. Closed quietly then
 *  (nothing needs the owner), and a later read of the order (a refund) still steps it. */
export const STORE_ORDER_FOLLOW_SENT_DAYS = 30;

/** What a read found that needs the owner (ruling 31's "Follow and tell"): its order cancelled or refunded, late to
 *  send, or its payment disputed. */
export const STORE_ORDER_NEWS = ['cancelled', 'refunded', 'late', 'disputed'] as const;
export type StoreOrderNews = typeof STORE_ORDER_NEWS[number];

/** A day in a zone, as YYYY-MM-DD: the calendar day the instant falls on there. An unknown zone reads as UTC. */
const localDay = (at: number, zone: string | undefined): string => {
  const format = (timeZone: string): string => new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(at));
  try { return format(zone ?? 'UTC'); } catch { return format('UTC'); }
};

/** The title of a store order's notice. */
export const AI_AUTOMATION_STORE_ORDER_NOTICE_TITLE = 'AI automation: an order needs you';

/** One notice to the owner for what a read found, a sentence for each, in the owner's words: "Order #1052 (GBP 45.00)
 *  was cancelled." The dispute's day is the owner's, in their zone. */
export const aiAutomationStoreOrderNotice = (input: {
  readonly name: string;
  readonly news: readonly StoreOrderNews[];
  readonly total?: StoreOrderMoney;
  readonly send_within_days?: number;
  readonly dispute?: StoreOrderDispute;
  readonly time_zone?: string;
}): { readonly title: string; readonly text: string } => {
  const order = `Order ${input.name.trim()}${input.total !== undefined && isStoreOrderMoney(input.total)
    ? ` (${aiAutomationMoneyWords(input.total.currency, input.total.amount)})` : ''}`;
  const days = input.send_within_days;
  const sentences = input.news.map((news) => {
    switch (news) {
      case 'cancelled': return `${order} was cancelled.`;
      case 'refunded': return `${order} was refunded.`;
      case 'late':
        return days === undefined ? `${order} is not sent yet.`
          : `${order} is not sent yet, ${String(days)} ${days === 1 ? 'day' : 'days'} after it was paid.`;
      case 'disputed': {
        const due = input.dispute?.due_at;
        return due === undefined ? `${order}: its payment is disputed.`
          : `${order}: its payment is disputed, and the response is due by ${aiAutomationDayWords(localDay(due, input.time_zone))}.`;
      }
    }
  });
  return { title: AI_AUTOMATION_STORE_ORDER_NOTICE_TITLE, text: sentences.join(' ') };
};
