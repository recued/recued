/** D-410 slice 12d, what the owner sees, its third step — a store-orders automation's What it does (ruling 31): every
 *  piece of it as it stands, in the owner's words, as a paid-documents automation's page says its own
 *  (`ai-automation-what-paid-documents.ts`). It acts on no order, so nothing of it asks: its sections say what it reads,
 *  what it does with each order's case, when it tells the owner, what else follows its store, and what is missing. Its
 *  keys are the ones the Set up page reads (`switched_over`, `source`), so its line there is made from it as an email
 *  automation's is. */

import { aiAutomationMoneyWords } from './ai-automation-price.js';
import { STORE_ORDER_DISPUTE_DUE_DAYS, STORE_ORDER_FOLLOW_SENT_DAYS, type StoreOrderMoney } from './ai-automation-store-order.js';
import type { DishAiAutomation } from './ai-automation.js';
import {
  AI_AUTOMATION_WHAT_TITLES, AI_AUTOMATION_WHERE_LINE as LINE, AI_AUTOMATION_WHERE_NOTIFICATIONS as NOTIFICATIONS,
  aiAutomationListed as listed, aiAutomationPauseAllLine, aiAutomationTimeWords,
  type AiAutomationWhatFacts, type AiAutomationWhatItDoes, type AiAutomationWhatLine,
} from './ai-automation-what-it-does.js';

/** The store it follows, as its sweep decides it: a connection, or why it follows none. */
export type AiAutomationStoreOrdersStore =
  /** Its store's connection, by its name, and as Connections shows it when it has a name of its own. */
  | { readonly connection: string; readonly display_name?: string }
  /** It follows none: Shopify's pack is not installed (`not_installed`); no store is set up, or several are and none is
   *  the default (`no_store`); or the one its dish names is no longer set up (`gone`). */
  | { readonly none: 'not_installed' | 'no_store' | 'gone' };

/** Every piece, as the server read it. `'unreadable'`: Recued could not read it. */
export interface AiAutomationStoreOrdersWhatFacts {
  readonly automation_id: string;
  readonly name: string;
  readonly settings: DishAiAutomation;
  /** Its dish is switched on. */
  readonly dish_on: boolean;
  readonly store: AiAutomationStoreOrdersStore | 'unreadable';
  /** The other automations that would read the same store, by name: while two would, neither does. */
  readonly shared: ReadonlyArray<{ readonly automation_id: string; readonly name: string }> | 'unreadable';
  /** Up to when it has read its store; absent: it has not read it yet. */
  readonly read_to?: number | 'unreadable';
  /** Why its last read of its store failed, as the read said; absent: it did not. */
  readonly read_failed?: string;
  /** How many orders it follows now: its open cases. */
  readonly following: number | 'unreadable';
  /** D-410 ruling 33 — whether its store's Shopify Payments disputes are read: yes, not granted by the store's app, or not
   *  by the pack version installed. Absent: it follows no store, so none is said. */
  readonly disputes?: 'read' | 'not_granted' | 'outdated' | 'unreadable';
  readonly paused_all: AiAutomationWhatFacts['paused_all'];
  readonly now: number;
  /** The owner's IANA zone, for its times. */
  readonly time_zone?: string;
}

const SECTION_TITLES = {
  reads: AI_AUTOMATION_WHAT_TITLES.reads,
  on_its_own: AI_AUTOMATION_WHAT_TITLES.on_its_own,
  tells_you: AI_AUTOMATION_WHAT_TITLES.tells_you,
  others: 'What else follows its store',
  missing: AI_AUTOMATION_WHAT_TITLES.missing,
} as const;
type SectionKey = keyof typeof SECTION_TITLES;
const SECTION_ORDER = Object.keys(SECTION_TITLES) as SectionKey[];

const daysWords = (days: number): string => `${String(days)} ${days === 1 ? 'day' : 'days'}`;
const totalWords = (total: StoreOrderMoney): string => aiAutomationMoneyWords(total.currency, total.amount);

/** D-410 slice 12d — a store-orders automation's What it does. */
export const aiAutomationStoreOrdersWhatItDoes = (facts: AiAutomationStoreOrdersWhatFacts): AiAutomationWhatItDoes => {
  const lines: Record<SectionKey, AiAutomationWhatLine[]> = { reads: [], on_its_own: [], tells_you: [], others: [], missing: [] };
  const { settings } = facts;
  const days = settings.store_orders?.send_within_days;
  const over = settings.store_orders?.important_over;

  // ── What it reads ──────────────────────────────────────────────
  if (!settings.switched_over) {
    lines.missing.push({
      key: 'switched_over',
      text: 'It keeps today\'s rules until you switch it over: run it to see your store\'s orders paid and not yet sent.',
      where: LINE,
    });
  }
  const reads = settings.switched_over ? 'It reads' : 'Once you switch it over, it reads';
  const store = facts.store;
  if (!facts.dish_on) {
    lines.missing.push({ key: 'source', text: 'It is switched off, so it reads no order.', where: LINE });
  } else if (store === 'unreadable') {
    lines.reads.push({ key: 'source', text: 'Recued could not read which store it follows.', unreadable: true });
  } else if ('none' in store) {
    lines.missing.push({
      key: 'source',
      text: store.none === 'not_installed' ? 'Shopify\'s pack is not installed, so it reads no order. Install it from Packs.'
        : store.none === 'gone' ? 'The store its dish names is no longer set up, so it reads no order. Choose another in'
          + ' its dish\'s settings.'
        : 'No Shopify store is set up, or several are and none is the default, so it reads no order. Choose its store in'
          + ' its dish\'s settings.',
    });
  } else {
    lines.reads.push({
      key: 'source',
      text: `${reads} the orders of “${store.display_name ?? store.connection}”, the store its dish runs on, every few`
        + ' minutes, and follows each order paid from when it started as a case.',
    });
  }
  lines.reads.push({
    key: 'order',
    text: 'From each order it keeps its number, its total, whether it is paid, cancelled or refunded, and whether it was'
      + ' sent. No AI reads it.',
  });
  if (facts.read_to === 'unreadable') {
    lines.reads.push({ key: 'read_to', text: 'Recued could not read how far it has read its store.', unreadable: true });
  } else if (facts.read_to !== undefined) {
    lines.reads.push({ key: 'read_to', text: `It has read its store up to ${aiAutomationTimeWords(facts.read_to, facts.time_zone)}.` });
  }
  if (facts.read_failed !== undefined) {
    lines.missing.push({
      key: 'read_failed',
      text: `Its last read of its store failed: ${facts.read_failed}. It tries again in a few minutes.`,
    });
  }

  // ── What it does on its own ────────────────────────────────────
  lines.on_its_own.push({
    key: 'acts',
    text: 'Nothing in your store: it acts on no order. It buys no label, sends no tracking, writes to no customer and runs'
      + ' no AI model.',
  });
  lines.on_its_own.push({
    key: 'cases',
    text: 'Each order is a case until it is cancelled or refunded, or until'
      + ` ${daysWords(STORE_ORDER_FOLLOW_SENT_DAYS)} after it was sent: then its case closes on its own.`,
  });
  const following = facts.following;
  lines.on_its_own.push(following === 'unreadable'
    ? { key: 'following', text: 'Recued could not read the orders it follows.', unreadable: true }
    : { key: 'following', text: following === 0 ? 'It follows no order now.'
      : `It follows ${String(following)} ${following === 1 ? 'order' : 'orders'} now.` });

  // ── When it tells you ──────────────────────────────────────────
  lines.tells_you.push({
    key: 'notices',
    text: 'An order that needs you sends you a notice at once: one cancelled or refunded'
      + `${days === undefined ? '' : `, or not sent within ${daysWords(days)} of its payment`}.`,
    where: NOTIFICATIONS,
  });
  if (days === undefined) {
    lines.tells_you.push({ key: 'late', text: 'It tells you of no late order until you set its days in its settings.' });
  }
  lines.tells_you.push(over === undefined
    ? { key: 'rank', text: 'Every order is a Routine case until you set, in its settings, a total over which one is Important.' }
    : { key: 'rank', text: `An order over ${totalWords(over)} is an Important case, and every other a Routine one.` });
  // D-410 ruling 33 — its store's Shopify Payments disputes.
  const disputes = facts.disputes;
  if (disputes === 'unreadable') {
    lines.tells_you.push({ key: 'disputes', text: 'Recued could not read whether its store\'s disputes are read.', unreadable: true });
  } else if (disputes === 'read') {
    lines.tells_you.push({
      key: 'disputes',
      text: 'It reads your store\'s open Shopify Payments disputes every few minutes: one of an order it follows tells you,'
        + ` and its case is Critical once the response is due within ${daysWords(STORE_ORDER_DISPUTE_DUE_DAYS)}, else Important.`
        + ' An order paid through another processor, such as PayPal, has none here.',
    });
  } else if (disputes !== undefined) {
    lines.missing.push({
      key: 'disputes',
      text: disputes === 'not_granted'
        ? 'Your store\'s disputes are not read: its Shopify app does not grant read_shopify_payments_disputes. Give the app'
          + ' that access in Shopify, and it reads them.'
        : 'Your store\'s disputes are not read: the Shopify pack installed here is a version that reads none. Update it from'
          + ' Packs.',
    });
  }
  lines.tells_you.push(settings.paused === true
    ? {
      key: 'pause', text: 'It is paused: its store\'s orders are not read until you resume it, and then it catches up.',
      where: LINE,
    }
    : { key: 'pause', text: 'It is not paused. Its own pause is on its line.', where: LINE });
  lines.tells_you.push(aiAutomationPauseAllLine(facts.paused_all, facts.time_zone));

  // ── What else follows its store ────────────────────────────────
  const shared = facts.shared;
  if (shared === 'unreadable') {
    lines.others.push({ key: 'automations', text: 'Recued could not read which other automations follow its store.', unreadable: true });
  } else {
    for (const other of shared) {
      lines.others.push({
        key: `automation:${other.automation_id}`,
        text: `“${other.name}” follows the same store: while both are switched over, neither reads it.`,
        where: { kind: 'automation', automation_id: other.automation_id, words: `“${other.name}”` },
      });
    }
    if (shared.length > 0) {
      lines.missing.push({
        key: 'shared',
        text: `It shares its store with ${listed(shared.map((other) => `“${other.name}”`))}, so none of them reads it, and`
          + ' its orders are left to you. Choose another store for one of them in its dish\'s settings.',
      });
    }
  }

  return {
    automation_id: facts.automation_id,
    name: facts.name,
    sections: SECTION_ORDER
      .filter((key) => lines[key].length > 0)
      .map((key) => ({ key, title: SECTION_TITLES[key], lines: lines[key] })),
  };
};
