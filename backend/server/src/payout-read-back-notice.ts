/** D-410 slice 8, part 3 — a payout that read back different from what Recued checked (spec §3.6, §17): the AI
 *  automation that made it pauses, saying why, and the owner is told.
 *
 *  "If it paid a different amount or payee from the ones checked, the automation pauses, the owner is told, and the
 *  op's proof is withdrawn until its test passes again: the mapping or the vendor has changed" (§3.6; ruling 12).
 *
 *  - **The pause** is the automation's own (`ai_automation.paused`), with `paused_why` naming the payout and what
 *    differed, and the Automation page is told (`automation.touched`). Written to the dish directly, not through
 *    `updateDish`: a pause must not fail on a check about something else (a recipe that has since dropped its support
 *    for an AI automation). Resume clears both, and the gate holds every action of a paused automation
 *    (`aiAutomationPaused`). Should the write fail, the notice says so and asks the owner to pause it.
 *  - **The notice** names what differed, the op, the connection and the record, and links to the automation's rules on
 *    the Automation page, where Resume is. A payout made outside an automation (the owner's chat, a recipe they ran) is
 *    told too, with no link: a payout has no page of its own yet. Once per payout; the history row comes first.
 *  - **The op's proof** has nothing to withdraw yet: no declaration is proven before its sandbox test (part 4). The
 *    ledger's `differs` row is what a later lift on evidence reads (slice 9).
 *
 *  Never throws into the ledger: the payout is kept either way. */
import { actionNameFromId, formatMinorAmount, type PayoutDifference, type PayoutLedgerEntry } from '@recued/contracts';
import type { NotificationBlock } from '@recued/notification';
import type { AuditLogStore } from '@recued/storage';

import type { DishHandlerDeps } from './dish-handler.js';

const DIFFERS_WORDS: Readonly<Record<PayoutDifference, string>> = {
  amount: 'the amount', currency: 'the currency', payee: 'the payee', settles: 'what it paid for',
};

const listed = (items: readonly string[]): string =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)!}`;

/** The automation's rules on the Automation page, as a failure notice links them (`automationRuleLink`). */
const automationLink = (recipe_id: string): string => `#automation/${encodeURIComponent(recipe_id)}`;

export interface PausedAutomation {
  readonly name: string;
  readonly recipe_id: string;
  /** False when the pause could not be written: the notice asks the owner to pause it. */
  readonly paused: boolean;
}

/** The notice, in the owner's words: what differed, where it went through, for what, and what Recued did. */
export const payoutReadBackMessage = (
  entry: PayoutLedgerEntry, automation: PausedAutomation | undefined, publicBaseUrl?: string | null,
): { readonly message: { title: string; text: string; link_url?: string }; readonly hash?: string } => {
  const what = entry.term === 'refund' ? 'refund' : 'payout';
  const differs = (entry.differs ?? []).map((difference) => DIFFERS_WORDS[difference]);
  const paid = entry.amount_minor !== undefined && entry.currency !== undefined
    ? formatMinorAmount(entry.amount_minor, entry.currency) : undefined;
  const record = entry.settles_kind !== undefined && entry.settles_id !== undefined
    ? ` for the ${entry.settles_kind} ${entry.settles_id}` : '';
  const text = [
    `Recued read a ${what} back from the vendor after it went through${record}, and ${differs.length > 0 ? listed(differs) : 'what it paid'}`
      + ` ${differs.length > 1 ? 'are' : 'is'} not what Recued checked before it went.`,
    `It went through “${actionNameFromId(entry.operation_id) ?? entry.operation_id}” on the connection ${entry.connection}${paid !== undefined ? `; the vendor says it paid ${paid}` : ''}.`,
    automation === undefined ? `Look at the ${what} at the vendor.`
      : automation.paused
        ? `Recued paused ${automation.name}: it does nothing more until you resume it on the Automation page. Look at the ${what} at the vendor first.`
        : `Recued could not pause ${automation.name}: pause it on the Automation page, then look at the ${what} at the vendor.`,
  ].join(' ');
  const title = automation === undefined ? `A ${what} read back different`
    : automation.paused ? `${automation.name} is paused: a ${what} read back different`
      : `Pause ${automation.name}: a ${what} read back different`;
  const hash = automation !== undefined ? automationLink(automation.recipe_id) : undefined;
  const base = publicBaseUrl?.replace(/\/+$/, '');
  return {
    message: { title, text, ...(hash !== undefined && base ? { link_url: `${base}/${hash}` } : {}) },
    ...(hash !== undefined ? { hash } : {}),
  };
};

export interface PayoutReadBackNoticeDeps {
  readonly dishes: DishHandlerDeps;
  readonly notifier: Pick<NotificationBlock, 'notify'>;
  readonly auditLog: Pick<AuditLogStore, 'logActivity'>;
  /** The recipe's name, for an automation whose dish has none of its own. */
  readonly recipeNameOf?: (recipe_id: string) => string | undefined;
  /** Read per notice: the server's public address can appear or change while it runs. */
  readonly getPublicBaseUrl?: () => string | null;
  readonly now?: () => number;
}

/** Pause the automation a payout ran in, saying why. Undefined when it ran in none, or the dish is gone. */
const pauseFor = (deps: PayoutReadBackNoticeDeps, entry: PayoutLedgerEntry, at: number): PausedAutomation | undefined => {
  if (entry.automation_id === undefined) return undefined;
  const dish = deps.dishes.store.get(entry.automation_id);
  if (dish === null || dish === undefined || dish.ai_automation === undefined) return undefined;
  const name = dish.name !== '' ? dish.name : deps.recipeNameOf?.(dish.recipe_id) ?? 'the automation';
  let paused = false;
  try {
    deps.dishes.store.set({ ...dish, ai_automation: {
      ...dish.ai_automation, paused: true,
      paused_why: { cause: 'payout_differs', payout_id: entry.payout_id, at,
        ...(entry.differs !== undefined && entry.differs.length > 0 ? { differs: entry.differs } : {}) },
    } });
    paused = true;
  } catch { /* the notice asks the owner to pause it */ }
  if (paused) {
    try { deps.dishes.automation?.touched(); } catch { /* the page reads the pause on its next load */ }
  }
  return { name, recipe_id: dish.recipe_id, paused };
};

/** The ledger's listener (`PayoutLedgerStore.onRecorded`): a payout that read back different pauses its automation and
 *  tells the owner, once per payout. */
export const createPayoutReadBackNotice = (deps: PayoutReadBackNoticeDeps): ((entry: PayoutLedgerEntry) => void) => {
  const told = new Set<string>();
  return (entry) => {
    if (entry.status !== 'differs' || told.has(entry.payout_id)) return;
    told.add(entry.payout_id);
    const at = (deps.now ?? Date.now)();
    const automation = pauseFor(deps, entry, at);
    const read = <T>(fn: () => T): T | null => { try { return fn(); } catch { return null; } };
    const { message, hash } = payoutReadBackMessage(entry, automation, read(() => deps.getPublicBaseUrl?.() ?? null));
    const persisted_activity_id = `payout-read-back:${entry.payout_id}`;
    void (async () => {
      try {
        await deps.auditLog.logActivity({ activity_id: persisted_activity_id, timestamp: at, action: 'notification_fired',
          target: entry.automation_id ?? entry.connection, detail: JSON.stringify({ ...message, link_url: message.link_url ?? hash }) });
      } catch { /* the push below still reaches the owner */ }
      try {
        await deps.notifier.notify(message, undefined, { persisted_activity_id, ...(hash !== undefined ? { ui_link_url: hash } : {}) });
      } catch { /* best-effort, like every owner notice; the history row above holds it */ }
    })();
  };
};
