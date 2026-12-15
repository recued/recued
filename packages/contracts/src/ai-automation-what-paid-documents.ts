/** D-410 part 5d, step 4d — a paid-documents automation's What it does (§7.6, §17.3): every piece of it as it stands,
 *  in the owner's words, as an email automation's page says its own (`ai-automation-what-it-does.ts`). Its sections are
 *  that page's, What else works its orders in place of what acts on its mail, and its keys the ones the Set up page
 *  reads (`switched_over`, `rehearsal`, `source`), so its line there is made from it as an email automation's is. */

import {
  AI_AUTOMATION_LEARN_APPROVALS, AI_AUTOMATION_LEARNED_FOR_MS, gridCellFor, gridCells, gridPresetWords, type GridCell,
} from './ai-automation-grid.js';
import { aiAutomationAutoOn, type DishAiAutomation } from './ai-automation.js';
import {
  AI_AUTOMATION_WHAT_TITLES, AI_AUTOMATION_WHERE_LINE as LINE, AI_AUTOMATION_WHERE_NOTIFICATIONS as NOTIFICATIONS,
  aiAutomationAskLines, aiAutomationListed as listed, aiAutomationPauseAllLine,
  type AiAutomationWhatFacts, type AiAutomationWhatItDoes, type AiAutomationWhatLine,
} from './ai-automation-what-it-does.js';
import type { SellerOfferState } from './seller.js';

/** The offer it names, as the seller lists it now. */
export type AiAutomationPaidDocumentsOffer =
  | { readonly offer_id: string; readonly display_name: string; readonly document: boolean; readonly state: SellerOfferState }
  /** No offer has its id now. */
  | { readonly offer_id: string; readonly gone: true };

/** Every piece, as the server read it. `'unreadable'`: Recued could not read it. */
export interface AiAutomationPaidDocumentsWhatFacts {
  readonly automation_id: string;
  readonly name: string;
  readonly settings: DishAiAutomation;
  /** Its dish is switched on. */
  readonly dish_on: boolean;
  /** The offer it names; `null`: it names none, so it works every document offer no other automation names. */
  readonly offer: AiAutomationPaidDocumentsOffer | null | 'unreadable';
  /** The other automations switched over that work the same orders (`paidDocumentClaimShared`), by name. */
  readonly shared: ReadonlyArray<{ readonly automation_id: string; readonly name: string }> | 'unreadable';
  /** How its dish makes each document: D-200's `generation_mode`, the template filled in (`static`) or with an AI draft
   *  (`ai`). */
  readonly mode: 'static' | 'ai' | 'unreadable';
  /** D-410 slice 7, part 4 — how many live rules its approvals have taught it: templates whose documents go without
   *  asking once Auto is on. Absent: not said. */
  readonly learned?: number | 'unreadable';
  /** D-410 ruling 33 — whether Stripe's disputes are read here: Stripe for Sellers installed, in a version that declares
   *  the read, and one Stripe connection serving it. Absent: not said. */
  readonly disputes?: 'read' | 'not_installed' | 'outdated' | 'no_connection' | 'unreadable';
  readonly ask_channels: AiAutomationWhatFacts['ask_channels'];
  readonly paused_all: AiAutomationWhatFacts['paused_all'];
  readonly now: number;
  /** The owner's IANA zone, for when Pause AI ends. */
  readonly time_zone?: string;
}

const SECTION_TITLES = {
  reads: AI_AUTOMATION_WHAT_TITLES.reads,
  on_its_own: AI_AUTOMATION_WHAT_TITLES.on_its_own,
  always_asks: AI_AUTOMATION_WHAT_TITLES.always_asks,
  tells_you: AI_AUTOMATION_WHAT_TITLES.tells_you,
  others: 'What else works its orders',
  missing: AI_AUTOMATION_WHAT_TITLES.missing,
} as const;
type SectionKey = keyof typeof SECTION_TITLES;
const SECTION_ORDER = Object.keys(SECTION_TITLES) as SectionKey[];

/** With Auto on, making a paid order's document as its grid's cell for a Routine case creating inside Recued says
 *  (rank 2, §7.6): a paid order is Routine, a dispute raising it to Important at least. */
const MAKES: Readonly<Record<GridCell, string>> = {
  auto: 'Auto is on: it makes each paid order\'s document without asking you, as its grid lets a Routine case create'
    + ' inside Recued.',
  notify_first: 'Auto is on: it tells you before it makes each paid order\'s document, and makes it unless you stop it.',
  ask_until_learned: 'Auto is on, and its grid asks you before it makes each document until your approvals teach it.',
  ask_every_time: 'Auto is on, and its grid asks you before it makes each document.',
  not_allowed: 'Auto is on, but its grid lets a Routine case create nothing, so each order waits for you to make its'
    + ' document.',
};

/** D-410 part 5d, step 4d — a paid-documents automation's What it does. */
export const aiAutomationPaidDocumentsWhatItDoes = (facts: AiAutomationPaidDocumentsWhatFacts): AiAutomationWhatItDoes => {
  const lines: Record<SectionKey, AiAutomationWhatLine[]> = {
    reads: [], on_its_own: [], always_asks: [], tells_you: [], others: [], missing: [],
  };
  const { settings } = facts;

  // ── What it reads ──────────────────────────────────────────────
  if (!settings.switched_over) {
    lines.missing.push({
      key: 'switched_over', text: 'It keeps today\'s rules until you switch it over: you make and send each paid document'
        + ' yourself.',
      where: LINE,
    });
  }
  const works = settings.switched_over ? 'It works' : 'Once you switch it over, it works';
  const offer = facts.offer;
  if (!facts.dish_on) {
    lines.missing.push({ key: 'source', text: 'It is switched off, so no paid order reaches it.', where: LINE });
  } else if (offer === 'unreadable') {
    lines.reads.push({ key: 'source', text: 'Recued could not read which orders it works.', unreadable: true });
  } else if (offer === null) {
    lines.reads.push({ key: 'source', text: `${works} each order paid for an offer no other automation names, as a case.` });
  } else if ('gone' in offer) {
    lines.missing.push({
      key: 'source', text: 'The offer it names is no longer one of yours, so no order reaches it. Name another in its'
        + ' settings.',
    });
  } else if (!offer.document) {
    lines.missing.push({
      key: 'source', text: `“${offer.display_name}” is not a document offer, so no order of it reaches it. Name another in`
        + ' its settings.',
    });
  } else {
    lines.reads.push({ key: 'source', text: `${works} each order paid for “${offer.display_name}” as a case.` });
    if (offer.state !== 'active') {
      lines.missing.push({
        key: 'offer',
        text: `“${offer.display_name}” is ${offer.state === 'draft' ? 'a draft' : offer.state}, so no one can buy it now,`
          + ' and no new order of it comes.',
      });
    }
  }
  lines.reads.push({
    key: 'order',
    text: 'From each order it reads what was paid, the answers on its form, and the email Stripe has for the payer.',
  });
  // D-410 ruling 33 — Stripe's disputes, read by its sweep.
  const disputes = facts.disputes;
  if (disputes === 'unreadable') {
    lines.reads.push({ key: 'disputes', text: 'Recued could not read whether Stripe\'s disputes are read.', unreadable: true });
  } else if (disputes === 'read') {
    lines.reads.push({
      key: 'disputes',
      text: 'It reads Stripe\'s disputes every 10 minutes: one of an order paid in the last 120 days tells its case, which'
        + ' rises to Important, and you get a notice saying when its response is due.',
    });
  } else if (disputes !== undefined) {
    lines.missing.push({
      key: 'disputes',
      text: disputes === 'not_installed'
        ? 'Stripe\'s disputes are not read: Stripe for Sellers is not installed here. Install it from Packs.'
        : disputes === 'outdated'
          ? 'Stripe\'s disputes are not read: the Stripe for Sellers installed here is a version that reads none. Update it'
            + ' from Packs.'
          : 'Stripe\'s disputes are not read: no Stripe connection is set up, or several are and none is the default.',
    });
  }
  lines.reads.push(facts.mode === 'unreadable'
    ? { key: 'document', text: 'Recued could not read how its dish makes each document.', unreadable: true }
    : facts.mode === 'ai'
      ? {
        key: 'document',
        text: 'Its dish makes each document from its template with a draft its AI writes from the form\'s answers, so'
          + ' those answers go to the AI your recipes\' AI steps run on.',
      }
      : { key: 'document', text: 'Its dish makes each document from its template, filled in with the form\'s answers: no AI reads them.' });

  // ── What it does on its own ────────────────────────────────────
  const grid = settings.grid;
  // D-410 slice 10, part 4 — once its owner switched Auto on, its grid decides; until then it rehearses.
  const autoOn = aiAutomationAutoOn(settings);
  lines.on_its_own.push(autoOn
    ? { key: 'auto', text: MAKES[gridCells(grid).routine[1]] }
    : { key: 'rehearsal', text: 'Nothing yet: it is in rehearsal, so it asks you before it makes each document.' });
  lines.on_its_own.push({
    key: 'grid',
    text: `Its grid is ${grid.preset === 'custom' ? 'your own' : `${gridPresetWords(grid.preset)}, one of Recued's presets`}.`
      + ' A paid order is a Routine case, and one under dispute Important at least.',
  });
  // D-410 slice 7, part 4 — its send, learned per template (§7.6), at most Ask until learned: it is no Reply (§4's ⚠).
  const sends = gridCellFor(grid, 'routine', 4).cell;
  const days = String(Math.round(AI_AUTOMATION_LEARNED_FOR_MS / 86_400_000));
  lines.on_its_own.push({
    key: 'send',
    text: sends === 'not_allowed' ? 'Its grid lets it send no document: you send each one yourself.'
      : sends === 'ask_every_time' ? 'Sending each document asks you every time, with the document to read first: its grid asks'
        + ' every time for a send in a Routine case.'
      : `Sending each document asks you, with the document to read first, until you approve ${String(AI_AUTOMATION_LEARN_APPROVALS)}`
        + ` made from one template: ${autoOn ? '' : 'once Auto is on, '}that template's documents then go without asking for`
        + ` ${days} days. Another template, or the same one in the other mode, is learned again.`,
  });
  const learned = facts.learned;
  if (learned === 'unreadable') {
    lines.on_its_own.push({ key: 'learned', text: 'Recued could not read what it has learned.', unreadable: true });
  } else if (learned === 0) {
    lines.on_its_own.push({ key: 'learned', text: 'It has learned no template yet.' });
  } else if (learned !== undefined) {
    lines.on_its_own.push({
      key: 'learned',
      text: `Your approvals have taught it ${String(learned)} ${learned === 1 ? 'template' : 'templates'}:`
        + ` ${autoOn ? '' : 'once Auto is on, '}${learned === 1 ? 'its' : 'each one\'s'} documents go without asking until`
        + ` ${learned === 1 ? 'it lapses' : 'each lapses'} ${days} days after it was learned.`,
    });
  }
  lines.on_its_own.push({
    key: 'held',
    text: 'An order you answer Not this one is yours from then on: it does nothing more in its case.',
  });

  // ── What always asks ───────────────────────────────────────────
  lines.always_asks.push({
    key: 'payer',
    text: 'A document whose payer Stripe names otherwise than its form, or not at all, asks you every time before it goes.'
      + ' Your yes sends the exact file you were shown.',
  });
  // D-410 slice 11 — a draft its AI left unfinished, as a reply's: a template learned is no word on one customer's draft.
  if (facts.mode !== 'static') {
    lines.always_asks.push({
      key: 'placeholder',
      text: 'A document whose AI draft still holds a placeholder for someone to fill in, such as a date in brackets, asks you'
        + ' every time before it goes, as does one Recued did not see made, whose draft it could not check.',
    });
  }

  // ── When it tells you ──────────────────────────────────────────
  lines.tells_you.push({
    key: 'notices',
    text: 'An order that needs you sends you a notice at once: a document it could not make, a send that failed, or a'
      + ' dispute.',
    where: NOTIFICATIONS,
  });
  const asks = aiAutomationAskLines(facts.ask_channels);
  lines.tells_you.push(asks.asks);
  if (asks.missing !== undefined) lines.missing.push(asks.missing);
  lines.tells_you.push(settings.paused === true
    ? { key: 'pause', text: 'It is paused: paid orders wait in their cases until you resume it.', where: LINE }
    : { key: 'pause', text: 'It is not paused. Its own pause is on its line.', where: LINE });
  lines.tells_you.push(aiAutomationPauseAllLine(facts.paused_all, facts.time_zone));

  // ── What else works its orders ─────────────────────────────────
  const shared = facts.shared;
  if (shared === 'unreadable') {
    lines.others.push({ key: 'automations', text: 'Recued could not read which other automations work its orders.', unreadable: true });
  } else {
    for (const other of shared) {
      lines.others.push({
        key: `automation:${other.automation_id}`,
        text: `“${other.name}” works the same orders: while both are switched over, neither works them.`,
        where: { kind: 'automation', automation_id: other.automation_id, words: `“${other.name}”` },
      });
    }
    if (shared.length > 0) {
      lines.missing.push({
        key: 'shared',
        text: `It shares its orders with ${listed(shared.map((other) => `“${other.name}”`))}, so none of them works`
          + ' them, and each is left to you. Name a different offer for one in its settings.',
      });
    }
  }
  lines.others.push({
    key: 'delivery',
    text: 'Stripe\'s payment confirms each order, as it always has, and “Approve and deliver” sends each document with'
      + ' its own sender, subject and body.',
  });

  return {
    automation_id: facts.automation_id,
    name: facts.name,
    sections: SECTION_ORDER
      .filter((key) => lines[key].length > 0)
      .map((key) => ({ key, title: SECTION_TITLES[key], lines: lines[key] })),
  };
};
