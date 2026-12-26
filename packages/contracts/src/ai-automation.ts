/** D-410 slice 3 — the AI automation on a dish, and its turn (ruling 10, §1, §1.2, §2, §7, §15.1).
 *
 *  An AI automation is a dish whose recipe declares D-410 support and that the owner has switched over (ruling 15).
 *  Its recipe's step, `core.mail.hand-to-ai-automation`, hands each message to its case's turn. The dish holds the sources
 *  (its triggers), the reach, the grid, the voice and the model, and keys the learned rules (§1.2). A dish the owner
 *  has not switched over keeps today's rules, its pre-approvals included.
 *
 *  The turn runs under the source slice 1a shaped (`ai-automation-grid.ts`), which the host fills from the dish each
 *  time it starts one, the grid included. Everything that reads a turn as the owner's reads it as not the owner's
 *  (§15.1), and it is offered only the tools on {@link AI_AUTOMATION_TURN_TOOLS}.
 *
 *  The incident rank is the higher of the AI's rating and the floors set by facts the message cannot fake (§2):
 *  {@link incidentFloors} and {@link incidentRankOf}. The AI only raises a rank; no rating is Critical.
 *
 *  Spec: D-410 §1, §1.2, §2, §6, §7, §12 (slice 3), §15.1, §15.4, §18.1. */

import type { ExecutionSource } from './commits.js';
import { isChatModelSourceId, type ChatModelSourceId, type ToolEntry } from './chat.js';
import type { OpTermDeclaration } from './op-terms.js';
// D-410 slice 12d — a store-orders automation's setting (ruling 31).
import { parseAiAutomationStoreOrdersSetting } from './ai-automation-store-order.js';
// D-410 slice 12e — a tenants' requests automation's contractors (ruling 32).
import { parseAiAutomationTenantRequestsSetting } from './ai-automation-tenant-request.js';
import { PAYOUT_DIFFERENCES, type PayoutDifference } from './payout-ledger.js';
// D-410 part 5b, step 2 — the CRMs a lead may go to.
import { AI_AUTOMATION_LEAD_CRM_CREATES, isAiAutomationLeadCrmCreate } from './ai-automation-lead-crm.js';
// D-410 part 5e — the price checkpoint: a sales case's price source and the largest total the AI may agree to.
import {
  isAiAutomationLargestTotal, parseAiAutomationPriceSource, type AiAutomationLargestTotal, type AiAutomationPriceSource,
} from './ai-automation-price.js';
export * from './ai-automation-price.js';
// D-410 slice 6 — the reach: what a turn may read, and its lookup tool.
import {
  AI_AUTOMATION_LOOKUP_TOOL, AI_AUTOMATION_LOOKUP_TOOL_ENTRY, aiAutomationLookupNames, aiAutomationLookupToolEntry,
  aiAutomationTurnReachOf, parseAiAutomationReach,
} from './ai-automation-reach.js';
// D-410 part 5c, step 3a — where a booking automation books, and its turn's free times.
import {
  AI_AUTOMATION_BOOK_TOOL, AI_AUTOMATION_BOOK_TOOL_ENTRY, AI_AUTOMATION_FREE_TIMES_TOOL, AI_AUTOMATION_FREE_TIMES_TOOL_ENTRY,
  aiAutomationTurnBookingOf, parseAiAutomationBookingSetting, type AiAutomationBookingSetting,
} from './ai-automation-booking.js';
import { parseAiAutomationHiringSetting, type AiAutomationHiringSetting } from './ai-automation-hiring.js';
// D-410 part 5c, step 2b — a turn's case's playbook (a type only: the playbook module imports this one).
import { isCaseAlerts, type CaseAlert } from './automation-case-steps.js';
import type { AiAutomationPlaybookId } from './ai-automation-playbook.js';
import {
  aiAutomationOf,
  INCIDENT_RANKS,
  isAiAutomationGrid,
  type AiAutomationGrid,
  type AiAutomationLookalike,
  type AiAutomationSourceContext,
  type IncidentRank,
} from './ai-automation-grid.js';
import { isDiscordSnowflake, DISCORD_REPLY_MAX_CHARS } from './ai-automation-comment.js';

// ────────────────────────────────────────────────────────────────
// The recipe's declaration and its step
// ────────────────────────────────────────────────────────────────

/** The op an AI automation's recipe calls for each message: it hands the message to its case's turn (§12, slice 3).
 *  The dish is the run's: the trigger that fired it names it. */
export const AI_AUTOMATION_HAND_OP = 'core.mail.hand-to-ai-automation';
/** Its backing kernel ingredient. */
export const AI_AUTOMATION_HAND_SLUG = 'mail-hand-to-ai-automation';

/** The version of D-410 a recipe declares support for. A recipe declares it in its metadata,
 *  `"ai_automation": { "version": 1 }`. A server older than D-410 ignores the key, the safe way round (§15.7); the
 *  recipe's step is a new op, so it also names the lowest Recued it runs on (`metadata.min_recued_version`). A
 *  version this server does not know declares nothing here: its dishes keep today's rules. */
export const AI_AUTOMATION_PROTOCOL_VERSION = 1;

/** D-410 part 5d — what an AI automation works: email, as every automation before part 5d does, or paid documents
 *  (§7.6), whose cases D-200's payments open. D-410 slice 12d — or a store's orders (ruling 31), whose cases a read of
 *  the store opens. A server that knows version 2 but not `store_orders` reads a recipe naming it as declaring nothing
 *  (`recipeAiAutomationWorks`), so its dishes keep today's rules. D-410 slice 12g, its second part — or the comments on
 *  the owner's YouTube channel (ruling 35), whose cases a read of the channel opens; likewise unknown to an older one. */
export const AI_AUTOMATION_WORKS = ['mail', 'paid_documents', 'store_orders', 'comments', 'discord'] as const;
export type AiAutomationWorks = typeof AI_AUTOMATION_WORKS[number];
export const isAiAutomationWorks = (value: unknown): value is AiAutomationWorks =>
  (AI_AUTOMATION_WORKS as readonly unknown[]).includes(value);

/** D-410 part 5d — the declaration that names what the automation works, `{ "version": 2, "works": "paid_documents" }`.
 *  A server that knows only version 1, which means email, ignores it, the safe way round: a recipe that works anything
 *  else never shows there as an automation that answers mail. */
export const AI_AUTOMATION_WORKS_PROTOCOL_VERSION = 2;

export interface RecipeAiAutomationDeclaration {
  readonly version: number;
  /** Version 2's: what it works. Version 1 works email. */
  readonly works?: AiAutomationWorks;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** D-410 part 5d — a paid-documents automation's setting: the offer whose orders it works. */
export interface AiAutomationPaidDocumentsSetting {
  readonly offer_id?: string;
}

/** The setting from a caller, closed: an offer id as the seller keeps one (at most 128 characters), or none. */
export const parseAiAutomationPaidDocumentsSetting = (
  value: unknown,
): { readonly setting: AiAutomationPaidDocumentsSetting } | { readonly error: string } => {
  if (!isRecord(value)) return { error: 'paid_documents must be an object' };
  const unknown = Object.keys(value).find((key) => key !== 'offer_id');
  if (unknown !== undefined) return { error: `paid_documents does not take ${unknown}` };
  if (value.offer_id === undefined) return { setting: {} };
  if (typeof value.offer_id !== 'string' || value.offer_id.trim() === '' || value.offer_id.trim().length > 128) {
    return { error: 'paid_documents.offer_id must be an offer\'s id' };
  }
  return { setting: { offer_id: value.offer_id.trim() } };
};

/** D-410 slice 12b — an automation's invoice reminders (§7.5): the mailbox they go from, by its slug. */
export interface AiAutomationInvoiceReminders {
  readonly from: string;
}

/** A mailbox's slug, as a mail instance is named (`customer-account-contact-defaults`'s `sender_mail_instance`). */
const MAILBOX_SLUG = /^[a-z0-9][a-z0-9._-]{0,127}$/iu;

/** D-410 slice 12b — the setting from a caller, closed: the mailbox they go from, by its slug, and nothing else. */
export const parseAiAutomationInvoiceReminders = (
  value: unknown,
): { readonly setting: AiAutomationInvoiceReminders } | { readonly error: string } => {
  if (!isRecord(value)) return { error: 'reminds_invoices must be an object naming the mailbox they go from' };
  const unknown = Object.keys(value).find((key) => key !== 'from');
  if (unknown !== undefined) return { error: `reminds_invoices does not take ${unknown}` };
  if (typeof value.from !== 'string' || !MAILBOX_SLUG.test(value.from.trim())) {
    return { error: 'reminds_invoices.from must name a mailbox' };
  }
  return { setting: { from: value.from.trim() } };
};

/** The recipe's declaration as written, or undefined when it makes none. */
export const recipeAiAutomationDeclaration = (recipe: unknown): RecipeAiAutomationDeclaration | undefined => {
  const metadata = isRecord(recipe) ? recipe.metadata : undefined;
  const declared = isRecord(metadata) ? metadata.ai_automation : undefined;
  if (!isRecord(declared) || !Number.isSafeInteger(declared.version)) return undefined;
  return { version: declared.version as number, ...(isAiAutomationWorks(declared.works) ? { works: declared.works } : {}) };
};

/** D-410 part 5d — what the recipe's automation works, as this server runs it: email for version 1, what version 2
 *  names; undefined for a recipe that declares none, a version this server does not know, or a version 2 that names
 *  nothing it knows. */
export const recipeAiAutomationWorks = (recipe: unknown): AiAutomationWorks | undefined => {
  const declared = recipeAiAutomationDeclaration(recipe);
  if (declared?.version === AI_AUTOMATION_PROTOCOL_VERSION) return 'mail';
  return declared?.version === AI_AUTOMATION_WORKS_PROTOCOL_VERSION ? declared.works : undefined;
};

/** Which automations ask where their AI runs when they are switched on. */
export const aiAutomationUsesModel = (works: AiAutomationWorks | undefined): works is 'comments' | 'mail' | 'discord' =>
  works === 'mail' || works === 'comments' || works === 'discord';

/** Whether the recipe supports the D-410 this server runs, whatever it works. */
export const recipeDeclaresAiAutomation = (recipe: unknown): boolean => recipeAiAutomationWorks(recipe) !== undefined;

// ────────────────────────────────────────────────────────────────
// The dish's settings
// ────────────────────────────────────────────────────────────────

export const AI_AUTOMATION_VOICES = ['business', 'owner'] as const;
export type AiAutomationVoice = typeof AI_AUTOMATION_VOICES[number];

/** D-410 part 5a — the playbook an automation's cases follow (§7.4): Support, Sales, or picked per case by its own pass
 *  (support, sales, or nothing to answer). Part 5c — or Booking (§7.5). */
export const AI_AUTOMATION_PLAYBOOK_PICKS = ['support', 'sales', 'booking', 'per_case'] as const;
export type AiAutomationPlaybookPick = typeof AI_AUTOMATION_PLAYBOOK_PICKS[number];
export const isAiAutomationPlaybookPick = (value: unknown): value is AiAutomationPlaybookPick =>
  (AI_AUTOMATION_PLAYBOOK_PICKS as readonly unknown[]).includes(value);

/** D-410 part 5a — what a lead is made of (§7.3): the need, the quantity or scope, the timeframe, the budget. The owner
 *  marks which of them are required; a sales case is qualified once every required one has been read from mail that
 *  passed its sender check (§3.3). */
export const SALES_LEAD_VARIABLES = ['need', 'scope', 'timeframe', 'budget'] as const;
export type SalesLeadVariable = typeof SALES_LEAD_VARIABLES[number];
export const isSalesLeadVariable = (value: unknown): value is SalesLeadVariable =>
  (SALES_LEAD_VARIABLES as readonly unknown[]).includes(value);
/** *Recommended* (§12, part 5a): the need, and the quantity or scope. */
export const SALES_REQUIRED_DEFAULT: readonly SalesLeadVariable[] = ['need', 'scope'];

/** Reply Desk's installed email recipe. */
export const EMAIL_AUTOMATION_RECIPE_ID = 'answer-customer-support-mail';

/** The inbox chosen before switching on. Reusing a disconnected account's name
 *  must never give the new account's mail to the previous automation. */
export interface AiAutomationInbox {
  readonly slug: string;
  readonly receive_incarnation: string;
}

export const isAiAutomationInbox = (value: unknown): value is AiAutomationInbox =>
  isRecord(value) && Object.keys(value).every(key => key === 'slug' || key === 'receive_incarnation')
  && typeof value.slug === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value.slug)
  && typeof value.receive_incarnation === 'string' && value.receive_incarnation.trim().length > 0
  && value.receive_incarnation.length <= 256;

/** Both the setup page and the final write check for a competing live rule.
 * A pre-existing Reply Desk without a pinned inbox can take any new mailbox. */
export const emailAutomationForInbox = (
  dishes: readonly import('./dish.js').Dish[],
  inbox: AiAutomationInbox,
) => dishes.find(dish => dish.recipe_id === EMAIL_AUTOMATION_RECIPE_ID && dish.enabled && dish.ai_automation?.switched_over
  && (!dish.ai_automation.inbox || (dish.ai_automation.inbox.slug === inbox.slug
    && dish.ai_automation.inbox.receive_incarnation === inbox.receive_incarnation)));

/** What the dish holds for its AI automation (§1, §1.2). The sources are its triggers; the learned rules are keyed by
 *  its dish (§4, slice 7). */
export interface DishAiAutomation {
  /** Absent on existing installations. In that case the recipe's original triggers still apply. */
  readonly inbox?: AiAutomationInbox;
  /** Ruling 15 — the owner switched the dish over: its AI rates and works its messages under the grid. A new dish of
   *  a recipe that declares support starts switched over; a dish made before its recipe declared support has no
   *  `ai_automation` and keeps today's rules, its pre-approvals included, until the owner switches it over. `false`:
   *  switched back to today's rules, its settings kept. */
  readonly switched_over: boolean;
  /** A separate support desk restricted to saving drafts in the case. */
  readonly draft_only?: true;
  /** §4 — the preset, or the owner's own cells. */
  readonly grid: AiAutomationGrid;
  /** Ruling 14 — where its AI runs, pinned for its rating and everything its turn runs: one of the owner's own keys
   *  (`slot_1`, `slot_2`) or the free pool. The owner chooses it and nothing is chosen for them: without one, no
   *  message is handed (`model_unset`). */
  readonly model_source_id?: ChatModelSourceId;
  /** §1 (*recommended*) — whom its messages speak for, and the AI line its replies carry (slice 10,
   *  `aiAutomationAiLine`): Recued's words in its voice unless the owner wrote their own; empty turns it off. */
  readonly voice?: { readonly speaks_for: AiAutomationVoice; readonly ai_line?: string };
  /** D-410 slice 10 — the limits the owner starts it from (§4; ruling 11): how many of its actions may go on their own
   *  in an hour and in a day before the rest waits for the owner. Each rises with its history, to 1.5 times its busiest
   *  hour and day of the last 30 (`aiAutomationLimits`). Absent: Recued's (`AI_AUTOMATION_START_LIMITS`). */
  readonly limits?: AiAutomationLimits;
  /** §6 — the knowledge set: the owner's notes (`data.memory` entries) its AI reads and may quote to any customer,
   *  and when the owner last reviewed it. A note meant only for the owner stays out of it. */
  readonly knowledge?: { readonly memory_ids: readonly string[]; readonly reviewed_at?: number };
  /** §2, ruling 11 — a sender the automation has never answered is at least Normal: the owner's choice, set by none of
   *  Recued's presets. */
  readonly new_sender_floor?: boolean;
  /** §2 — the owner's lists for this automation (§17.1), each an address or an `@domain`: an important sender is at
   *  least Important; a blocked one is not handled at all. */
  readonly important?: readonly string[];
  readonly blocked?: readonly string[];
  /** §15.3, slice 4a — the automation's own pause, read where Pause AI is: while it holds, none of its messages is
   *  rated, no turn of its starts and no timer of its cases runs; each waits for the pause to end. Pause AI and the
   *  server's pause hold every automation as well. */
  readonly paused?: boolean;
  /** §3.6, §17, slice 8 — why Recued paused it, when Recued did: a payout it made read back different from what was
   *  checked (`payout_differs`, naming the payout and what differed). Kept only while it is paused, so resuming it
   *  clears the reason too. The owner's own pause has none. */
  readonly paused_why?: AiAutomationPausedWhy;
  /** §6, slice 6 — what its AI may read beyond its case and its knowledge set: the sender's own records through the
   *  lookups the owner allows, and data the owner grants by name. Copied to each turn's source as the turn starts. */
  readonly reach?: import('./ai-automation-reach.js').AiAutomationReach;
  /** D-410 part 5a — the playbook its cases follow (§7.4). Absent: Support, as every automation made before it. */
  readonly playbook?: AiAutomationPlaybookPick;
  /** Optional notifications for the owner. They never authorize a reply or change a case. */
  readonly case_alerts?: readonly CaseAlert[];
  /** D-410 part 5c, step 3a — where its bookings go (§7.5): the app and what is booked there. Copied to each turn of an
   *  automation set to Booking, which reads its free times there. Absent: it books nowhere and reads no free times. */
  readonly booking?: AiAutomationBookingSetting;
  /** D-410 part 5d — a paid-documents automation's own (§7.6): the offer it works. Absent: every document offer no
   *  other paid-documents automation names. */
  readonly paid_documents?: AiAutomationPaidDocumentsSetting;
  /** The one Discord channel the owner agreed to read when switching over. No inheritance or wildcard. */
  readonly discord_channel_id?: string;
  /** Server time when the owner last granted access to this channel. */
  readonly discord_since?: number;
  /** D-410 slice 12a — it follows up each message the owner watches and gives it (ruling 29): at most twice, 3 days
   *  apart, until its person replies or asks to stop (§7.5). Absent: it follows up none. */
  readonly follows_up?: true;
  /** D-410 slice 12b — it reminds each client whose Invoice Book invoice is unpaid, on its due date, 7 days after and 14
   *  after, in one thread (§7.5), from the mailbox it names. Absent: it reminds nobody. */
  readonly reminds_invoices?: AiAutomationInvoiceReminders;
  /** D-410 slice 12c — it takes on the owner's bills and renewals, the commitments the Bills and Subscriptions packs make
   *  from their mail (§7.5, ruling 30): Keep it or Cancel it a week before a renewal, whether a bill was paid the day
   *  after it was due. Absent: it takes no errand. */
  readonly handles_errands?: true;
  /** D-410 slice 12d — a store-orders automation's own (ruling 31): the store it works, the total over which an order
   *  ranks at least Important, and the days after its payment an order not yet sent is told to the owner. Absent: the
   *  store no other store-orders automation names, no total, and no order told late. */
  readonly store_orders?: import('./ai-automation-store-order.js').AiAutomationStoreOrdersSetting;
  /** D-410 slice 12e — it takes tenants' requests (ruling 32): a case whose sender is a tenant on a live contract in
   *  Rental Book, found by their email once the sender's check passed, takes the tenant's playbook whatever its triage
   *  said, and a repair's notice names the owner's contractor for its kind, kept here, one per kind (ruling 32's
   *  "Automation settings"). Absent: it takes none, and a tenant's email is a case like any other's. */
  readonly tenant_requests?: import('./ai-automation-tenant-request.js').AiAutomationTenantRequestsSetting;
  readonly hiring?: AiAutomationHiringSetting;
  /** D-410 part 5a — the sales playbook's numbers (§7.3). */
  readonly sales?: {
    /** The lead's variables the owner requires, at least one, in the lead's order. Absent: *recommended*, the need and
     *  the quantity or scope. */
    readonly required?: readonly SalesLeadVariable[];
    /** D-410 part 5b, step 2 — where its leads go: the CRM's own create, by its operation id (`AI_AUTOMATION_LEAD_CRMS`),
     *  with the owner's answer to "Does your CRM email new leads?". Absent: a task in Recued, one per person. */
    readonly crm?: { readonly create: string; readonly emails_new_leads: boolean };
    /** D-410 part 5b, step 3 — the largest discount the owner offers, in percent of the listed prices (10 is "up to 10%
     *  off"), to one decimal place. A discount within it is on the listed terms (§7.3; §3.4, 8): a sales case's passes
     *  read it as one more of the owner's notes, its turn is told it, and its reply's draft offering a share within it
     *  is in pattern. Absent: no discount is offered, so every discount is off the terms, as before. */
    readonly discount_limit?: number;
    /** D-410 part 5e, step 1 — where a sales case's price comes from (§3.9): the owner's recipe, proven to only read
     *  and tried on an email, stamped by the server. Set only through `ai_automation.price_source.set`, which tries it
     *  first; `dishes.update` keeps it as it is and refuses another. Absent: the notes and the discount limit. */
    readonly price_source?: AiAutomationPriceSource;
    /** D-410 part 5e, step 1 — the largest total the AI may agree to on its own (§3.9), in one currency. Absent: no
     *  total is too large. */
    readonly largest_total?: AiAutomationLargestTotal;
  };
  /** D-410 slice 10, part 4 — Auto switched on (§1.1, §4): its cells decide, and what they let go goes without the
   *  owner. Set only by its review's switch (`ai_automation.auto.switch_on`), whenever the owner chooses (the owner,
   *  2026-12-11), and ended by Turn off Auto or by switching back to today's rules. A save keeps it as it is
   *  (`aiAutomationKeepingAuto`). Absent: in rehearsal, where every action ranked 2 or more asks. */
  readonly auto?: AiAutomationAuto;
}

/** D-410 slice 10, part 4 — Auto, as its switch keeps it: when the owner switched it on. */
export interface AiAutomationAuto {
  readonly on_at: number;
}

export const isAiAutomationAuto = (value: unknown): value is AiAutomationAuto =>
  isRecord(value) && Object.keys(value).every((key) => key === 'on_at')
  && typeof value.on_at === 'number' && Number.isSafeInteger(value.on_at) && value.on_at > 0;

/** D-410 slice 10, part 4 — whether an automation's Auto is on: switched over, and switched on (§1.1). */
export const aiAutomationAutoOn = (settings: Pick<DishAiAutomation, 'switched_over' | 'auto'> | undefined): boolean =>
  settings?.switched_over === true && settings.auto !== undefined;

/** The Sales settings a dish may hold (§7.3, §3.9). */
const SALES_SETTINGS: readonly string[] = ['required', 'crm', 'discount_limit', 'price_source', 'largest_total'];

/** D-410 part 5b, step 3 — a discount limit the owner may set: a share of the listed prices above none and below all of
 *  it, to one decimal place, so it reads back as it was written ("12.5"). */
export const isAiAutomationDiscountLimit = (value: unknown): value is number =>
  typeof value === 'number' && value > 0 && value < 100 && /^\d{1,2}(?:\.\d)?$/.test(String(value));

/** D-410 part 5a — the playbook an automation's cases follow: Support unless the owner picked another. */
export const aiAutomationPlaybookPickOf = (settings: Pick<DishAiAutomation, 'playbook'>): AiAutomationPlaybookPick =>
  settings.playbook ?? 'support';

/** D-410 part 5c — whether a pick lets a case be sales, so its sales settings (what a lead needs, where it goes, the
 *  discount and the price) apply: Sales, or per case. Support and Booking never are. */
export const aiAutomationCanBeSales = (pick: AiAutomationPlaybookPick): boolean => pick === 'sales' || pick === 'per_case';

/** D-410 part 5c, step 2b — whether a pick lets a case be a booking, so where it books applies: Booking, where it must
 *  be set before anything is booked, or per case, where it is the owner's to add. Support and Sales never are. */
export const aiAutomationCanBook = (pick: AiAutomationPlaybookPick): boolean => pick === 'booking' || pick === 'per_case';

/** D-410 part 5a — the lead's variables an automation requires: the owner's, else the *recommended* ones. */
export const aiAutomationSalesRequired = (settings: Pick<DishAiAutomation, 'sales'>): readonly SalesLeadVariable[] =>
  settings.sales?.required ?? SALES_REQUIRED_DEFAULT;

export const AI_AUTOMATION_LIST_MAX = 500;
export const AI_AUTOMATION_KNOWLEDGE_MAX = 50;
/** The owner's notes count as out of date once reviewed longer ago than this (§6, *recommended*). Kept here, not with
 *  What it does that reads it, so the settings' words can read it without loading What it does, which reads theirs. */
export const AI_AUTOMATION_KNOWLEDGE_REVIEW_DAYS = 90;
export const AI_AUTOMATION_AI_LINE_MAX = 200;

/** D-410 slice 10 — Recued's own AI line, in the automation's voice (§1, §5; ruling 9, Q10). Recued keeps no name for
 *  the owner or the business: "my" for the owner in person, "an" for a business. "Our" until 2026-12-25: a business is
 *  what every automation speaks for unless told otherwise, and many are one person. */
export const AI_AUTOMATION_AI_LINE_DEFAULTS: Readonly<Record<AiAutomationVoice, string>> = {
  business: 'Written by an AI assistant.',
  owner: 'Written by my AI assistant.',
};

/** D-410 slice 10 — the AI line its replies carry (§5): the owner's own words, else Recued's in its voice (the
 *  business's when it has none). An empty line is the owner turning it off: undefined. On by default (ruling 9, Q10):
 *  the EU's AI Act requires telling people they are dealing with an AI, unless it is obvious (Article 50(1)). */
export const aiAutomationAiLine = (settings: Pick<DishAiAutomation, 'voice'>): string | undefined => {
  const own = settings.voice?.ai_line;
  if (own !== undefined) return own.trim().length > 0 ? own.trim() : undefined;
  return AI_AUTOMATION_AI_LINE_DEFAULTS[settings.voice?.speaks_for ?? 'business'];
};

/** 2026-12-24 — Recued's own AI line under an email it words itself, with no AI in it: a payment or rent reminder, a
 *  contractor's request, a visit's notice. "Written by an AI assistant." was not true of them. It still says an AI
 *  assistant is at work, which reads what they answer (§5; ruling 9). */
export const AI_AUTOMATION_SENT_LINE_DEFAULTS: Readonly<Record<AiAutomationVoice, string>> = {
  business: 'Sent by an AI assistant.',
  owner: 'Sent by my AI assistant.',
};

/** 2026-12-24 — the AI line of an email Recued words itself: the owner's own words or none, as its replies carry
 *  (`aiAutomationAiLine`), else Recued's for an email no AI wrote. */
export const aiAutomationSentLine = (settings: Pick<DishAiAutomation, 'voice'>): string | undefined =>
  settings.voice?.ai_line !== undefined ? aiAutomationAiLine(settings)
    : AI_AUTOMATION_SENT_LINE_DEFAULTS[settings.voice?.speaks_for ?? 'business'];

/** D-410 slice 10 — a reply's text as it goes: its own, then the AI line on a line of its own. The host adds it as the
 *  reply is sent (§15.4), so neither the model nor an edit to the draft can leave it out. */
export const aiAutomationReplyWithAiLine = (body: string, line: string | undefined): string =>
  line === undefined ? body : `${body}\n\n${line}`;

// ── D-410 slice 10 — the limits its actions go on their own within (§4, §5; ruling 11) ───────────────────────────────

/** How many of an automation's actions may go on their own in an hour and in a day before the rest waits. */
export interface AiAutomationLimits {
  readonly per_hour: number;
  readonly per_day: number;
}

/** Recued's limits for an automation whose owner set none (*recommended*): kept small, since its history raises them,
 *  and the owner may raise them ahead of a busy day (a sale). */
export const AI_AUTOMATION_START_LIMITS: AiAutomationLimits = { per_hour: 10, per_day: 50 };
/** The most an owner's limit may be. */
export const AI_AUTOMATION_LIMIT_MAX = 100_000;
/** A limit rises to this many times the busiest hour or day of its history (ruling 11). */
export const AI_AUTOMATION_LIMIT_RISE = 1.5;
/** The days of history its limits follow. */
export const AI_AUTOMATION_LIMIT_HISTORY_DAYS = 30;
/** The most replies one person gets from it in an hour without the owner (§5, §15.3): the email door's own backstop
 *  (`MAIL_CHAT_REPEATS_MAX`), for a sender whose auto-responder ignores the automatic mark. It stays as set: it does not
 *  follow the automation's history. */
export const AI_AUTOMATION_PERSON_REPLIES_MAX = 3;
/** What waits past an automation's limits is asked about at most once an hour, after the first of the hour, which asks
 *  at once (§4, §15.3: the email door's backstop, one notice an hour). */
export const AI_AUTOMATION_PAST_LIMIT_ASK_EVERY_MS = 3_600_000;
/** D-410 slice 10 — the longest a Notify first item waits for its time (§4.1): a weekly "Your week" and a day. A hold
 *  for its time older than this, and a day's grace, lost its item, and retention ends it as an ask nobody answered. */
export const AI_AUTOMATION_NOTIFY_FIRST_LONGEST_WAIT_MS = 8 * 86_400_000;

/** An owner's limits: whole numbers from 1 to `AI_AUTOMATION_LIMIT_MAX`, the hour's no more than the day's. */
export const isAiAutomationLimits = (value: unknown): value is AiAutomationLimits => {
  if (!isRecord(value) || Object.keys(value).some((key) => key !== 'per_hour' && key !== 'per_day')) return false;
  const { per_hour, per_day } = value;
  const whole = (n: unknown): n is number =>
    typeof n === 'number' && Number.isSafeInteger(n) && n >= 1 && n <= AI_AUTOMATION_LIMIT_MAX;
  return whole(per_hour) && whole(per_day) && per_hour <= per_day;
};

/** What an automation's limits count, from its log (§4, §5): its actions ranked 2 or more that went on their own, none
 *  of rehearsal's asks among them. The hour and the day are the last 60 minutes and the last 24 hours; the busiest are
 *  of the 30 days before those, each hour and each day counted back from now. */
export interface AiAutomationLimitCounts {
  readonly hour: number;
  readonly day: number;
  readonly busiest_hour: number;
  readonly busiest_day: number;
  /** Its replies to the case's sender in the last hour, in any of their cases. */
  readonly person_hour: number;
  /** D-410 slice 10, part 2 — of the hour's, the day's and the person's hour's, the Notify first items still waiting to
   *  go (§4.1): counted, since each goes unless the owner stops it, but not done yet. Absent: none waits. */
  readonly waiting?: { readonly hour: number; readonly day: number; readonly person_hour: number };
}

/** The limits an automation acts within now: the owner's, else Recued's, raised to 1.5 times its busiest hour and day of
 *  the last 30 (ruling 11). Historical peaks exclude days affected by disputes, reversals and corrections. Work on
 *  those days still counts toward the actual usage limits (§3.6, §8). */
export const aiAutomationLimits = (
  settings: Pick<DishAiAutomation, 'limits'>,
  counts: Pick<AiAutomationLimitCounts, 'busiest_hour' | 'busiest_day'>,
): AiAutomationLimits => {
  const start = settings.limits ?? AI_AUTOMATION_START_LIMITS;
  return {
    per_hour: Math.max(start.per_hour, Math.floor(AI_AUTOMATION_LIMIT_RISE * counts.busiest_hour)),
    per_day: Math.max(start.per_day, Math.floor(AI_AUTOMATION_LIMIT_RISE * counts.busiest_day)),
  };
};

/** Why an action its cell lets go waits for the owner instead (§4, §5; ruling 11), in words for its ask, or undefined
 *  when it may go: the automation has acted on its own as often as its limit for an hour, or for a day, allows, or, for a
 *  reply, has sent its person as many as one person gets in an hour. Every reason that holds, in one line. */
export const aiAutomationPastLimit = (input: {
  readonly limits: AiAutomationLimits;
  readonly counts: AiAutomationLimitCounts;
  /** The action is a reply to the case's sender (`AI_AUTOMATION_REPLY_TOOL`). */
  readonly reply: boolean;
}): string | undefined => {
  const { limits, counts } = input;
  const times = (n: number): string => (n === 1 ? 'once' : `${n} times`);
  // D-410 slice 10, part 2 — a Notify first item still waiting counts, but has not acted yet: said apart.
  const waiting = counts.waiting ?? { hour: 0, day: 0, person_hour: 0 };
  const more = (n: number): string => (n === 1 ? ', and 1 more goes unless you stop it' : `, and ${n} more go unless you stop them`);
  const toGo = (n: number, what: string): string =>
    n === 1 ? `1 of its ${what} goes unless you stop it` : `${n} of its ${what} go unless you stop them`;
  const acted = (n: number, still: number, span: string): string => still === 0
    ? `it has acted on its own ${times(n)} in the last ${span}`
    : still >= n ? toGo(n, `actions from the last ${span}`)
      : `it has acted on its own ${times(n - still)} in the last ${span}${more(still)}`;
  const sent = (n: number, still: number): string => still === 0
    ? `it has sent this person ${n} replies in the last hour`
    : still >= n ? toGo(n, 'replies to this person from the last hour')
      : `it has sent this person ${n - still} ${n - still === 1 ? 'reply' : 'replies'} in the last hour${more(still)}`;
  const why = [
    counts.hour >= limits.per_hour
      ? `${acted(counts.hour, waiting.hour, 'hour')}, as many as its limit for an hour allows` : '',
    counts.day >= limits.per_day
      ? `${acted(counts.day, waiting.day, '24 hours')}, as many as its limit for a day allows` : '',
    input.reply && counts.person_hour >= AI_AUTOMATION_PERSON_REPLIES_MAX
      ? `${sent(counts.person_hour, waiting.person_hour)}, as many as one person gets in an hour` : '',
  ].filter(Boolean);
  return why.length > 0 ? why.join('; ') : undefined;
};

/** A dish of a recipe that declares support, as it starts (ruling 15): switched over, on the default preset, with no
 *  model chosen. */
export const newDishAiAutomation = (): DishAiAutomation => ({ switched_over: true, grid: { preset: 'balanced' } });

export type DishAiAutomationParse =
  | { readonly ok: true; readonly value: DishAiAutomation }
  | { readonly ok: false; readonly reason: string };

const listEntry = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const entry = value.trim().toLowerCase();
  if (entry.length === 0 || entry.length > 320 || /\s/.test(entry)) return null;
  return entry.startsWith('@') ? (entry.length > 1 && !entry.slice(1).includes('@') ? entry : null)
    : /^[^@]+@[^@]+$/.test(entry) ? entry : null;
};

/** D-410 slice 9 (ruling 27) — one entry of an automation's important or blocked list as its settings read it: an
 *  address or an @domain, trimmed and lower-cased; null for anything else. The rule its settings are kept by. */
export const aiAutomationListEntry = (value: unknown): string | null => listEntry(value);

const parseList = (value: unknown, name: string): readonly string[] | string => {
  if (!Array.isArray(value)) return `${name} must be a list of addresses or @domains`;
  if (value.length > AI_AUTOMATION_LIST_MAX) return `${name} holds at most ${AI_AUTOMATION_LIST_MAX} entries`;
  const entries: string[] = [];
  for (const item of value) {
    const entry = listEntry(item);
    if (entry === null) return `${name} holds an entry that is neither an address nor an @domain`;
    if (!entries.includes(entry)) entries.push(entry);
  }
  return entries;
};

/** D-410 slice 8 — why Recued paused an automation: the causes it pauses one for. */
export const AI_AUTOMATION_PAUSE_CAUSES = ['payout_differs'] as const;
export type AiAutomationPauseCause = typeof AI_AUTOMATION_PAUSE_CAUSES[number];
export interface AiAutomationPausedWhy {
  readonly cause: AiAutomationPauseCause;
  /** The payout in Recued's ledger of payouts that read back different. */
  readonly payout_id: string;
  readonly at: number;
  /** What differed: the amount, the currency, the payee, or what it paid for. */
  readonly differs?: readonly PayoutDifference[];
}

const parsePausedWhy = (value: unknown): AiAutomationPausedWhy | string => {
  if (!isRecord(value)) return 'ai_automation.paused_why must be an object';
  const unknown = Object.keys(value).find((key) => !['cause', 'payout_id', 'at', 'differs'].includes(key));
  if (unknown !== undefined) return `ai_automation.paused_why has no '${unknown}'`;
  if (!(AI_AUTOMATION_PAUSE_CAUSES as readonly unknown[]).includes(value.cause)) {
    return `ai_automation.paused_why.cause must be one of ${AI_AUTOMATION_PAUSE_CAUSES.join(', ')}`;
  }
  if (typeof value.payout_id !== 'string' || value.payout_id.length === 0 || value.payout_id.length > 200) {
    return 'ai_automation.paused_why.payout_id must name a payout';
  }
  if (typeof value.at !== 'number' || !Number.isFinite(value.at)) return 'ai_automation.paused_why.at must be a time';
  if (value.differs !== undefined && (!Array.isArray(value.differs)
    || !value.differs.every((d) => (PAYOUT_DIFFERENCES as readonly unknown[]).includes(d)))) {
    return `ai_automation.paused_why.differs must list ${PAYOUT_DIFFERENCES.join(', ')}`;
  }
  return {
    cause: value.cause as AiAutomationPauseCause, payout_id: value.payout_id, at: value.at,
    ...(Array.isArray(value.differs) && value.differs.length > 0 ? { differs: value.differs as PayoutDifference[] } : {}),
  };
};

/** The dish's settings read back from a caller: every field closed, nothing defaulted but what it says. */
export const parseDishAiAutomation = (value: unknown): DishAiAutomationParse => {
  if (!isRecord(value)) return { ok: false, reason: 'ai_automation must be an object' };
  const known = new Set(['switched_over', 'draft_only', 'grid', 'model_source_id', 'voice', 'knowledge', 'new_sender_floor', 'important', 'blocked', 'paused',
    'reach', 'paused_why', 'playbook', 'case_alerts', 'sales', 'limits', 'booking', 'paid_documents', 'auto', 'follows_up',
    'reminds_invoices', 'handles_errands', 'store_orders', 'tenant_requests', 'hiring', 'discord_channel_id', 'discord_since', 'inbox']);
  const unknown = Object.keys(value).find((key) => !known.has(key));
  if (unknown !== undefined) return { ok: false, reason: `ai_automation has no setting '${unknown}'` };
  if (typeof value.switched_over !== 'boolean') return { ok: false, reason: 'ai_automation.switched_over must be true or false' };
  if (!isAiAutomationGrid(value.grid)) return { ok: false, reason: 'ai_automation.grid must be a preset or a full grid of cells' };
  const out: { -readonly [K in keyof DishAiAutomation]: DishAiAutomation[K] } = {
    switched_over: value.switched_over,
    grid: value.grid,
  };
  if (value.inbox !== undefined) {
    if (!isAiAutomationInbox(value.inbox)) return { ok: false, reason: 'Choose one connected inbox.' };
    out.inbox = { slug: value.inbox.slug, receive_incarnation: value.inbox.receive_incarnation };
  }
  if (value.model_source_id !== undefined) {
    if (!isChatModelSourceId(value.model_source_id)) {
      return { ok: false, reason: 'ai_automation.model_source_id must be slot_1, slot_2 or free_pool' };
    }
    out.model_source_id = value.model_source_id;
  }
  if (value.voice !== undefined) {
    const voice = value.voice;
    if (!isRecord(voice) || !(AI_AUTOMATION_VOICES as readonly unknown[]).includes(voice.speaks_for)
      || Object.keys(voice).some((key) => key !== 'speaks_for' && key !== 'ai_line')) {
      return { ok: false, reason: 'ai_automation.voice must say whom it speaks for: business or owner' };
    }
    if (voice.ai_line !== undefined
      && (typeof voice.ai_line !== 'string' || voice.ai_line.length > AI_AUTOMATION_AI_LINE_MAX)) {
      return { ok: false, reason: `ai_automation.voice.ai_line must be text of at most ${AI_AUTOMATION_AI_LINE_MAX} characters` };
    }
    out.voice = { speaks_for: voice.speaks_for as AiAutomationVoice, ...(typeof voice.ai_line === 'string' ? { ai_line: voice.ai_line } : {}) };
  }
  if (value.limits !== undefined) {
    if (!isAiAutomationLimits(value.limits)) {
      return {
        ok: false,
        reason: `ai_automation.limits must give per_hour and per_day as whole numbers from 1 to ${AI_AUTOMATION_LIMIT_MAX}, the hour's no more than the day's`,
      };
    }
    out.limits = { per_hour: value.limits.per_hour, per_day: value.limits.per_day };
  }
  if (value.knowledge !== undefined) {
    const knowledge = value.knowledge;
    if (!isRecord(knowledge) || !Array.isArray(knowledge.memory_ids)
      || Object.keys(knowledge).some((key) => key !== 'memory_ids' && key !== 'reviewed_at')) {
      return { ok: false, reason: 'ai_automation.knowledge must list the notes it reads' };
    }
    if (knowledge.memory_ids.length > AI_AUTOMATION_KNOWLEDGE_MAX
      || knowledge.memory_ids.some((id) => typeof id !== 'string' || id.length === 0 || id.length > 200)) {
      return { ok: false, reason: `ai_automation.knowledge holds at most ${AI_AUTOMATION_KNOWLEDGE_MAX} note ids` };
    }
    if (knowledge.reviewed_at !== undefined && (typeof knowledge.reviewed_at !== 'number' || !Number.isSafeInteger(knowledge.reviewed_at))) {
      return { ok: false, reason: 'ai_automation.knowledge.reviewed_at must be a time' };
    }
    out.knowledge = {
      memory_ids: [...new Set(knowledge.memory_ids as string[])],
      ...(typeof knowledge.reviewed_at === 'number' ? { reviewed_at: knowledge.reviewed_at } : {}),
    };
  }
  if (value.new_sender_floor !== undefined) {
    if (typeof value.new_sender_floor !== 'boolean') return { ok: false, reason: 'ai_automation.new_sender_floor must be true or false' };
    out.new_sender_floor = value.new_sender_floor;
  }
  for (const name of ['important', 'blocked'] as const) {
    if (value[name] === undefined) continue;
    const parsed = parseList(value[name], `ai_automation.${name}`);
    if (typeof parsed === 'string') return { ok: false, reason: parsed };
    out[name] = parsed;
  }
  if (value.paused !== undefined) {
    if (typeof value.paused !== 'boolean') return { ok: false, reason: 'ai_automation.paused must be true or false' };
    out.paused = value.paused;
  }
  // D-410 slice 8 — why Recued paused it, kept only while it is paused: a client that resumes it sends the reason back
  // with `paused: false`, and it goes.
  if (value.paused_why !== undefined && value.paused === true) {
    const why = parsePausedWhy(value.paused_why);
    if (typeof why === 'string') return { ok: false, reason: why };
    out.paused_why = why;
  }
  // D-410 slice 6 — the reach, checked closed; one that allows nothing is no reach.
  if (value.reach !== undefined) {
    const parsed = parseAiAutomationReach(value.reach);
    if ('error' in parsed) return { ok: false, reason: `ai_automation.${parsed.error}` };
    if (Object.keys(parsed.reach).length > 0) out.reach = parsed.reach;
  }
  // D-410 part 5c, step 3a — where its bookings go.
  if (value.booking !== undefined) {
    const parsed = parseAiAutomationBookingSetting(value.booking);
    if ('error' in parsed) return { ok: false, reason: `ai_automation.${parsed.error}` };
    out.booking = parsed.booking;
  }
  if (value.discord_channel_id !== undefined || value.discord_since !== undefined) {
    if (!isDiscordSnowflake(value.discord_channel_id)) return { ok: false, reason: 'Choose a Discord channel by its numeric ID.' };
    out.discord_channel_id = value.discord_channel_id;
    if (value.discord_since !== undefined) {
      if (typeof value.discord_since !== 'number' || !Number.isSafeInteger(value.discord_since) || value.discord_since < 0) {
        return { ok: false, reason: 'Invalid Discord start time.' };
      }
      out.discord_since = value.discord_since;
    }
  }
  // D-410 part 5d — a paid-documents automation's offer.
  if (value.paid_documents !== undefined) {
    const parsed = parseAiAutomationPaidDocumentsSetting(value.paid_documents);
    if ('error' in parsed) return { ok: false, reason: `ai_automation.${parsed.error}` };
    if (parsed.setting.offer_id !== undefined) out.paid_documents = parsed.setting;
  }
  // D-410 slice 12a — it follows up the messages the owner watches and gives it (ruling 29).
  if (value.follows_up !== undefined) {
    if (value.follows_up !== true) return { ok: false, reason: 'ai_automation.follows_up is true, or left out' };
    out.follows_up = true;
  }
  // D-410 slice 12b — it reminds clients of their unpaid invoices, from the mailbox it names.
  if (value.reminds_invoices !== undefined) {
    const parsed = parseAiAutomationInvoiceReminders(value.reminds_invoices);
    if ('error' in parsed) return { ok: false, reason: `ai_automation.${parsed.error}` };
    out.reminds_invoices = parsed.setting;
  }
  // D-410 slice 12c — it takes on the owner's bills and renewals (ruling 30).
  if (value.handles_errands !== undefined) {
    if (value.handles_errands !== true) return { ok: false, reason: 'ai_automation.handles_errands is true, or left out' };
    out.handles_errands = true;
  }
  // D-410 slice 12d — a store-orders automation's store, amount and days (ruling 31).
  if (value.store_orders !== undefined) {
    const parsed = parseAiAutomationStoreOrdersSetting(value.store_orders);
    if ('error' in parsed) return { ok: false, reason: `ai_automation.${parsed.error}` };
    if (Object.keys(parsed.setting).length > 0) out.store_orders = parsed.setting;
  }
  // D-410 slice 12e — it takes tenants' requests, with the owner's contractors (ruling 32). Kept with none: the setting
  // itself is what makes it take them.
  if (value.tenant_requests !== undefined) {
    const parsed = parseAiAutomationTenantRequestsSetting(value.tenant_requests);
    if ('error' in parsed) return { ok: false, reason: `ai_automation.${parsed.error}` };
    out.tenant_requests = parsed.setting;
  }
  if (value.hiring !== undefined) {
    const parsed = parseAiAutomationHiringSetting(value.hiring);
    if ('error' in parsed) return { ok: false, reason: `ai_automation.${parsed.error}` };
    out.hiring = parsed.setting;
  }
  // D-410 part 5a — the playbook its cases follow, and the lead's required variables.
  if (value.case_alerts !== undefined) {
    if (!isCaseAlerts(value.case_alerts)) return { ok: false, reason: 'Check the case events and reminder times.' };
    out.case_alerts = value.case_alerts;
  }
  if (value.playbook !== undefined) {
    if (!isAiAutomationPlaybookPick(value.playbook)) {
      return { ok: false, reason: `ai_automation.playbook must be one of ${AI_AUTOMATION_PLAYBOOK_PICKS.join(', ')}` };
    }
    out.playbook = value.playbook;
  }
  if (value.sales !== undefined) {
    const sales = value.sales;
    // Part 5b — the lead's readings, its CRM, the discount limit, or more than one: one that sets none says nothing, and
    // is refused. Part 5e — or the price source and the largest total.
    if (!isRecord(sales) || Object.keys(sales).length === 0 || Object.keys(sales).some((key) => !SALES_SETTINGS.includes(key))) {
      return { ok: false, reason: `ai_automation.sales holds one or more of ${SALES_SETTINGS.join(', ')}` };
    }
    const next: {
      required?: SalesLeadVariable[]; crm?: { create: string; emails_new_leads: boolean }; discount_limit?: number;
      price_source?: AiAutomationPriceSource; largest_total?: AiAutomationLargestTotal;
    } = {};
    if (sales.required !== undefined) {
      if (!Array.isArray(sales.required) || sales.required.length === 0 || !sales.required.every(isSalesLeadVariable)) {
        return { ok: false, reason: `ai_automation.sales.required must name at least one of ${SALES_LEAD_VARIABLES.join(', ')}` };
      }
      // In the lead's order, each once, as a case keeps what it has read.
      next.required = SALES_LEAD_VARIABLES.filter((name) => (sales.required as unknown[]).includes(name));
    }
    // D-410 part 5b, step 2 — a CRM Recued declares, and whether it emails the leads made in it: a CRM picked with no
    // answer is not one, so the ask can always say whether creating a lead emails the person.
    if (sales.crm !== undefined) {
      const crm = sales.crm;
      if (!isRecord(crm) || Object.keys(crm).some((key) => key !== 'create' && key !== 'emails_new_leads')
        || !isAiAutomationLeadCrmCreate(crm.create) || typeof crm.emails_new_leads !== 'boolean') {
        return {
          ok: false,
          reason: `ai_automation.sales.crm must name its create (one of ${AI_AUTOMATION_LEAD_CRM_CREATES.join(', ')}) and `
            + 'say whether the CRM emails new leads (emails_new_leads)',
        };
      }
      next.crm = { create: crm.create, emails_new_leads: crm.emails_new_leads };
    }
    // D-410 part 5b, step 3 — the owner's discount limit, as a share of the listed prices.
    if (sales.discount_limit !== undefined) {
      if (!isAiAutomationDiscountLimit(sales.discount_limit)) {
        return {
          ok: false,
          reason: 'ai_automation.sales.discount_limit is the largest discount offered, in percent of the listed prices: '
            + 'above 0 and below 100, to one decimal place',
        };
      }
      next.discount_limit = sales.discount_limit;
    }
    // D-410 part 5e, step 1 — the price source, as the server stamped it (§3.9).
    if (sales.price_source !== undefined) {
      const parsed = parseAiAutomationPriceSource(sales.price_source, true);
      if (!parsed.ok) return { ok: false, reason: `ai_automation.sales.price_source: ${parsed.reason}` };
      next.price_source = parsed.source;
    }
    // D-410 part 5e, step 1 — the largest total the AI may agree to on its own.
    if (sales.largest_total !== undefined) {
      if (!isAiAutomationLargestTotal(sales.largest_total)) {
        return {
          ok: false,
          reason: 'ai_automation.sales.largest_total is a currency (three capital letters, ISO 4217) and an amount above 0 '
            + 'as text with two decimals',
        };
      }
      next.largest_total = { currency: sales.largest_total.currency, amount: sales.largest_total.amount };
    }
    out.sales = next;
  }
  // D-410 slice 10, part 4 — Auto, as its switch set it. A save keeps the stored one (`aiAutomationKeepingAuto`).
  if (value.auto !== undefined) {
    if (!isAiAutomationAuto(value.auto)) return { ok: false, reason: 'ai_automation.auto must say when it was switched on (on_at)' };
    out.auto = { on_at: value.auto.on_at };
  }
  if (value.draft_only !== undefined) {
    if (value.draft_only !== true || !out.switched_over || !out.inbox || !out.model_source_id || out.playbook !== 'support'
      || out.knowledge?.memory_ids.length !== 1 || out.auto || out.reach || out.booking || out.sales || out.follows_up
      || out.paid_documents || out.handles_errands || out.reminds_invoices || out.tenant_requests || out.hiring
      || out.store_orders || out.discord_channel_id || out.case_alerts?.length)
      return { ok: false, reason: 'Draft-only support needs one inbox and one note, with Auto, other work and case links off.' };
    out.draft_only = true;
  }
  return { ok: true, value: out };
};

/** The dish's AI automation, when it is switched over; undefined while it keeps today's rules. */
export const switchedOverAiAutomation = (dish: { readonly ai_automation?: unknown }): DishAiAutomation | undefined => {
  const parsed = dish.ai_automation === undefined ? undefined : parseDishAiAutomation(dish.ai_automation);
  return parsed?.ok === true && parsed.value.switched_over ? parsed.value : undefined;
};

// ────────────────────────────────────────────────────────────────
// The turn
// ────────────────────────────────────────────────────────────────

/** The source an AI automation's turn runs under: a `reactive` one with the `system` actor, carrying the automation
 *  (`ai_automation`). The host sets it each time it starts the turn, and after an ask the conversation carries on
 *  under it (§15.1). Never `user_self`, never `owner_verified`. */
export type AiAutomationTurnSource = Extract<ExecutionSource, { channel: 'reactive'; source_recipe: string }> & {
  readonly ai_automation: AiAutomationSourceContext;
};

/** The `event_kind` of a turn's source: an automation's turn, not the event that brought its message. */
export const AI_AUTOMATION_TURN_EVENT_KIND = 'ai_automation.turn';

export const isAiAutomationTurnSource = (source: unknown): source is AiAutomationTurnSource =>
  isRecord(source) && aiAutomationOf(source as unknown as ExecutionSource) !== undefined;

/** The turn's source, filled from the dish each time the host starts one (the user's word for slice 3: "have the host
 *  fill it, grid included, from the dish each time it starts a turn"). */
export const aiAutomationTurnSource = (input: {
  readonly dish_id: string;
  readonly recipe_id: string;
  readonly settings: DishAiAutomation;
  readonly case_id: string;
  readonly incident_rank: IncidentRank;
  /** D-410 slice 6 — the sender check of the email the turn works (`fail` once a message in the case was forged):
   *  only `pass` lets the turn read the sender's own records (§6). */
  readonly sender_check?: AiAutomationSenderCheck;
  /** D-410 part 5c, step 2b — the case's playbook as the turn starts: picking per case, only a booking case books. */
  readonly playbook?: AiAutomationPlaybookId;
  readonly discord?: boolean;
  readonly interview_request?: { readonly slug: string; readonly record_id: string };
  /** 2026-12-25 — the sender's domain only looks like one the owner knows (§2): each approval of the turn says it. */
  readonly lookalike?: AiAutomationLookalike;
}): AiAutomationTurnSource => ({
  channel: 'reactive',
  actor: 'system',
  event_kind: AI_AUTOMATION_TURN_EVENT_KIND,
  source_recipe: input.recipe_id,
  ai_automation: {
    automation_id: input.dish_id,
    case_id: input.case_id,
    incident_rank: input.incident_rank,
    grid: input.settings.grid,
    ...(input.settings.draft_only && { draft_only: true as const }),
    // D-410 slice 10, part 4 — out of rehearsal once the owner switched Auto on: the cells decide (§1.1).
    ...(aiAutomationAutoOn(input.settings) ? { auto_on: true } : {}),
    // D-410 slice 6 — its reach as the dish allows it now, and whether its sender passed the check (§6).
    ...(input.playbook !== 'hiring' && input.settings.reach !== undefined ? { reach: input.settings.reach } : {}),
    ...(input.sender_check === 'pass' ? { sender_passed: true as const } : {}),
    ...(input.lookalike !== undefined ? { lookalike: input.lookalike } : {}),
    // D-410 slice 7, part 2 — whether it has notes to read (ruling 26).
    ...(input.playbook !== 'hiring' && (input.settings.knowledge?.memory_ids.length ?? 0) > 0 ? { notes: true as const } : {}),
    // D-410 part 5c, step 3a — where a booking automation books: its turn reads the free times there. Step 2b — and
    // picking per case, a booking case's turn.
    ...(input.playbook === 'hiring'
      ? { hiring: true as const, ...(input.sender_check === 'pass' && input.settings.hiring?.interview !== undefined
        ? { booking: input.settings.hiring.interview, ...(input.interview_request ? { interview_request: input.interview_request } : {}) } : {}) }
      : input.playbook !== 'comment' && input.settings.booking !== undefined && (aiAutomationPlaybookPickOf(input.settings) === 'booking'
      || (aiAutomationPlaybookPickOf(input.settings) === 'per_case' && input.playbook === 'booking'))
      ? { booking: input.settings.booking } : {}),
    // D-410 slice 12g, its second part, its third step — a comment's case: its turn has the comment's tools (ruling 35).
    ...(input.playbook === 'comment' ? { comment: true as const, ...(input.discord ? { discord: true as const } : {}) } : {}),
  },
});

/** D-410 slice 4a — the case's reply (§3.3, §7; ruling 11): how a case's turn writes to its customer, by email in the
 *  case's thread. The model gives the text alone. Recued fills in, before the gate and from the case, the email it
 *  answers (the one attached to the turn) and its recipient (that email's From), and the gate ranks it Reply or Send
 *  from facts Recued read itself ({@link aiAutomationReplyKind}).
 *
 *  ⛔ NOT A TIER-1 NAME. A Tier-1 name is listed on the MCP wire and in every door's grant picker, and gets an owner's
 *  grant switch (D-213's two lists: "has a grant row" and "is on the MCP wire"). An outside actor never borrows the
 *  grid (§5), and an owner's switch the automation's contract-free source never reads would be a control that is only
 *  decoration: the automation's own cells decide it. So it is one of {@link AI_AUTOMATION_ONLY_TOOLS}. */
export const AI_AUTOMATION_REPLY_TOOL = 'case.reply';

/** D-410 slice 12a — the follow-ups' setting in the owner's words (ruling 29), as the switch-on form and What it does
 *  say it. */
export const AI_AUTOMATION_OUTREACH_WORDS = {
  setting: 'Follow up on messages you watch',
  does: 'It follows up each message you watch and give it, at most twice, 3 days apart, until they reply or ask it to'
    + ' stop. A reply becomes its case; whoever asks to stop joins your stop list.',
  /** Part 4 — the setting's note on its page, naming both states (off, as a dish starts). */
  setting_note: 'On, it follows up each message you watch and give it, at most twice, 3 days apart, until they reply or ask it'
    + ' to stop; a reply becomes its case, and whoever asks to stop joins your stop list. Off, your reply watches save a'
    + ' follow-up draft for you to review.',
  /** Part 4 — a reply watch's choice (ruling 29), on its start and on its page: its label, and what on and off do. A
   *  watch opened from the list may not know the automation's name. */
  give: (name?: string): string => `Let ${name ?? 'your AI automation'} follow it up`,
  give_on: (name?: string): string => `If nobody replies, ${name ?? 'your AI automation'} sends up to 2 short follow-ups in`
    + ' your voice, 3 days apart, and stops when they reply or ask to stop. No follow-up draft is saved for you.',
  give_off: 'Off, Recued saves a follow-up draft for you to review at your check time.',
  one_person: (name?: string): string => `${name ?? 'Your AI automation'} follows up one person: choose who you are waiting for.`,
  /** A server that kept the watch and dropped the choice. */
  dropped: 'The watch is started. This server cannot give it to an AI automation yet: update Recued to use it.',
} as const;

/** D-410 slice 12c — the errands' setting in the owner's words (ruling 30), as the switch-on form and What it does say
 *  it. */
export const AI_AUTOMATION_ERRAND_WORDS = {
  setting: 'Handle bills and renewals',
  does: 'A week before a subscription renews or a trial ends, it asks you whether to keep it or cancel it. The day after'
    + ' a bill was due, if no email said it was paid, it asks whether you paid it. Cancel tells you how, and drafts the'
    + ' cancellation when the company takes email. When a company asks you something, it drafts a reply in your voice.'
    + ' Nothing it drafts goes without your yes, and it never pays or cancels anything itself.',
  /** Its fourth part — the setting's note on its page, naming both states (off, as a dish starts). */
  setting_note: 'On, it asks you about each bill and renewal the Bills and Subscriptions packs record from your email: a week'
    + ' before a subscription renews, whether to keep it or cancel it, and the day after a bill was due, whether you paid it.'
    + ' It drafts any reply to the company for your yes, and never pays or cancels anything itself. Off, they stay in your'
    + ' commitments, with their reminders.',
} as const;

/** D-410 slice 12b — the invoice reminders' setting in the owner's words, as the automation's page (its fourth part) and
 *  What it does say it. */
export const AI_AUTOMATION_GETTING_PAID_WORDS = {
  setting: 'Remind clients about unpaid invoices',
  /** Its fourth part — the setting's note on its page, naming both states (off, as an automation starts). */
  setting_note: 'On, it reminds each client whose Invoice Book invoice is unpaid, from the mailbox you choose, and reads'
    + ' what they reply before the next reminder. Off, as it starts, it reminds nobody; turned off, the reminders it had'
    + ' end, and any waiting for your answer are withdrawn.',
  from: 'Send them from',
  /** …which mailboxes it offers, and when it reads none that can send. */
  from_note: 'A mailbox it reads and that can send: each client\'s reply comes back to it.',
  no_mailbox: 'None of the mailboxes it reads can both send and receive, so it can remind nobody. Connect one that can, and'
    + ' have it read it.',
  /** …its choice's states: off, or on from a mailbox (by its address), one that cannot be chosen saying why. */
  off: 'Off',
  on_from: (address: string): string => `On, from ${address}`,
  held_short: { cannot_send: 'cannot send', not_read: 'replies go unread' },
  /** …while the mailboxes are read, and when they could not be. */
  reading: 'Reading the mailboxes it reads…',
  unreadable: 'Recued could not read the mailboxes it reads, so it cannot be switched on here now.',
  /** …another automation reminds clients instead: only the first switched on with a model does. */
  reminded_by: (name: string): string => `“${name}” reminds clients already. Only one automation reminds them, so this`
    + ' one reminds nobody while that one does.',
  /** …the mailbox chosen, when its reminders cannot go from it: they wait. */
  held: {
    cannot_send: 'This mailbox cannot send, so its reminders wait.',
    not_read: 'A client\'s reply to this mailbox would go unread: it does not read it, or the mailbox receives no email.'
      + ' Its reminders wait.',
  },
  /** …each reminder's text, as every client reads it (`aiAutomationPaymentReminderSample`). */
  text: 'What a client reads',
  text_note: 'Recued writes each reminder from the invoice, never the AI: the first on its due date, the second 7 days after'
    + ' and the third 14 after, each in the same email thread. Each asks you first, or goes on its own, as its cells and'
    + ' Auto say.',
  does: 'It reminds each client whose Invoice Book invoice is unpaid: on its due date, 7 days after and 14 after, in one'
    + ' email thread. A date they promise holds the reminders until then. One who says they paid, or disputes it, is'
    + ' yours, as is an invoice still unpaid a week after the last reminder. Paying it in your book closes it.',
} as const;

/** The reply's text, at most: a mail body a person reads, never a document. */
export const AI_AUTOMATION_REPLY_BODY_MAX_CHARS = 20_000;

/** ⚠ Model-facing (internal design notes): what the turn's model reads of the reply. Only `body` is the
 *  model's; whom it answers is the case's (ruling 11). */
export const AI_AUTOMATION_REPLY_TOOL_ENTRY: ToolEntry = {
  name: AI_AUTOMATION_REPLY_TOOL,
  tier: 1,
  description: 'Answer the sender of this AI automation\'s case by email, in its thread. Give only the reply\'s text:'
    + ' Recued sends it to the sender of the email it answers, never to anyone else that email names, and only as this'
    + ' automation allows, so the owner may review it first. Each email gets one reply, and a case waiting on its'
    + ' sender one reminder.',
  arg_schema: {
    type: 'object',
    required: ['body'],
    properties: {
      body: {
        type: 'string',
        minLength: 1,
        maxLength: AI_AUTOMATION_REPLY_BODY_MAX_CHARS,
        description: 'The reply\'s text as the sender will read it, in plain text. Promise nothing the owner\'s notes do'
          + ' not state.',
      },
    },
  },
  topic_tags: ['mail', 'reply'],
  classification: 'write',
  concurrency_safe: false,
  risk_tier: 'write',
};

// ────────────────────────────────────────────────────────────────
// The owner's notes, read by the case's turn (D-410 slice 7, part 2; ruling 26)
// ────────────────────────────────────────────────────────────────

/** D-410 slice 7, part 2 — the owner's notes, read by the case's turn by name (ruling 26; §6): its FAQ, prices and
 *  policies, which may go to any customer. Called with no notes, it lists their titles; with their numbers, it reads
 *  them, and the gate keeps which notes each turn read, so a reply is learned by the notes it drew on (§4). */
export const AI_AUTOMATION_NOTES_TOOL = 'case.notes';

/** The most notes one call reads. */
export const AI_AUTOMATION_NOTES_READ_MAX = 10;

export const AI_AUTOMATION_NOTES_TOOL_ENTRY: ToolEntry = {
  name: AI_AUTOMATION_NOTES_TOOL,
  tier: 1,
  description: 'Read the owner\'s notes for this automation: what you may tell any customer, such as their opening hours,'
    + ' prices and policies. Call it with no notes for the list of titles, then with the numbers of the notes your answer'
    + ' needs. Answer only from these notes and the sender\'s own records.',
  arg_schema: {
    type: 'object',
    properties: {
      notes: {
        type: 'array', items: { type: 'integer', minimum: 1 }, maxItems: AI_AUTOMATION_NOTES_READ_MAX,
        description: 'The numbers of the notes to read, from the list. Leave it out for the list.',
      },
    },
  },
  topic_tags: ['notes'],
  classification: 'read',
  concurrency_safe: true,
  risk_tier: 'read',
};

/** Why a notes call read nothing, in the words the turn reads. */
export const AI_AUTOMATION_NOTES_WORDS = {
  none: 'This automation has no notes from the owner, so there is nothing to read: a reply that needs them asks the owner.',
  bad_notes: `Name the notes by their numbers in the list, at most ${String(AI_AUTOMATION_NOTES_READ_MAX)}, each once.`,
  unknown: 'There is no note with that number. Call case.notes with no notes for the list.',
} as const;

/** D-410 slice 12g, its second part, its third step — a comment's case's own tools (ruling 35): its thread, read, and its
 *  reply under it. Anyone can read a reply, and it cannot be unsaid: it is declared a Reply to the public
 *  (`aiAutomationCommentReplyTerms`), so every one asks the owner before it is posted. ⚠ Model-facing:
 *  internal design notes. */
export const AI_AUTOMATION_COMMENT_TOOL = 'case.comment';
export const AI_AUTOMATION_COMMENT_REPLY_TOOL = 'case.comment_reply';
/** The most one reply under a comment holds: YouTube refuses an edit past 10,000 characters. */
export const AI_AUTOMATION_COMMENT_REPLY_MAX_CHARS = 10_000;
export const COMMENT_REPLY_TOO_LONG = 'Shorten the YouTube reply to 10,000 characters or fewer.';
/** A comment draft kept in the case Chat, shown verbatim without any mail actions. */
export const AI_AUTOMATION_DISCORD_DRAFT_MODEL = 'ai-automation-discord-draft';
export const AI_AUTOMATION_COMMENT_DRAFT_MODEL = 'ai-automation-comment-draft';

export const AI_AUTOMATION_COMMENT_TOOL_ENTRY: ToolEntry = {
  name: AI_AUTOMATION_COMMENT_TOOL,
  tier: 1,
  description: 'Read this case\'s comment thread under the owner\'s YouTube video: the video\'s title, then each comment in'
    + ' the order it was posted, whose it is (the owner\'s, the commenter\'s who started the thread, or another commenter\'s), and which'
    + ' have no answer yet.',
  arg_schema: { type: 'object', properties: {} },
  topic_tags: ['comments'],
  classification: 'read',
  concurrency_safe: true,
  risk_tier: 'read',
};

export const AI_AUTOMATION_COMMENT_REPLY_TOOL_ENTRY: ToolEntry = {
  name: AI_AUTOMATION_COMMENT_REPLY_TOOL,
  tier: 1,
  description: 'Reply under this case\'s comment thread, as the owner\'s channel. Anyone can read the reply and it cannot'
    + ' be unsaid, so the owner reads every one before it is posted. Give only its text.',
  arg_schema: {
    type: 'object',
    required: ['text'],
    properties: {
      text: {
        type: 'string', minLength: 1, maxLength: AI_AUTOMATION_COMMENT_REPLY_MAX_CHARS,
        description: 'The reply as everyone will read it, in plain text. Promise nothing the owner\'s notes do not state.',
      },
    },
  },
  topic_tags: ['comments', 'reply'],
  classification: 'write',
  concurrency_safe: false,
  risk_tier: 'write',
};

/** Why a comment's tool did nothing, or what came of it, in the words the turn reads. */
export const AI_AUTOMATION_COMMENT_WORDS = {
  not_comment: 'This tool is for a comment\'s case only, and this case is not one.',
  youtube_unverified: 'Nothing was posted. Check that the YouTube comment is unchanged and your channel can still reply.',
  discord_unverified: 'Nothing was posted. Check that the Discord message is unchanged and your bot can still reply.',
  bad_text: `Give the reply's text alone, 1 to ${String(AI_AUTOMATION_COMMENT_REPLY_MAX_CHARS)} characters.`,
  closed: 'This case is closed: nothing is posted in it.',
  waiting: 'A reply in this thread already waits for the owner: nothing more is asked until they answer it.',
  answered: 'Every comment in this thread has its answer: nothing more is posted until someone comments again.',
  no_pack: 'YouTube\'s pack is not installed, so nothing could be posted.',
  drafted: 'The owner holds this case, so the reply was kept as a draft for them: nothing was posted.',
  posted: 'Posted under the comment, as the owner\'s channel.',
} as const;

/** What a notes call asks for: the list, or the notes by their numbers, each once. Undefined for anything else. */
export const aiAutomationNotesNamed = (raw: unknown): { readonly list: true } | { readonly read: readonly number[] } | undefined => {
  if (raw === undefined || raw === null) return { list: true };
  if (!isRecord(raw) || Object.keys(raw).some((key) => key !== 'notes')) return undefined;
  if (raw.notes === undefined) return { list: true };
  const notes = raw.notes;
  if (!Array.isArray(notes) || notes.length === 0 || notes.length > AI_AUTOMATION_NOTES_READ_MAX) return undefined;
  if (!notes.every((note) => Number.isInteger(note) && (note as number) >= 1) || new Set(notes).size !== notes.length) return undefined;
  return { read: notes as number[] };
};

/** The tools only an AI automation's turn has. Each is reachable by name in the tool registry, so a held one resumes
 *  once the owner answers it, and listed nowhere but that turn's own catalog: not in the owner's chat, `tools.search`,
 *  the MCP wire or a door's grant picker. Any other source is refused them. */
export const AI_AUTOMATION_ONLY_TOOL_ENTRIES: ReadonlyArray<ToolEntry> = [AI_AUTOMATION_REPLY_TOOL_ENTRY,
  AI_AUTOMATION_LOOKUP_TOOL_ENTRY, AI_AUTOMATION_NOTES_TOOL_ENTRY, AI_AUTOMATION_FREE_TIMES_TOOL_ENTRY, AI_AUTOMATION_BOOK_TOOL_ENTRY,
  // D-410 slice 12g, its second part, its third step — a comment's case's (ruling 35).
  AI_AUTOMATION_COMMENT_TOOL_ENTRY, AI_AUTOMATION_COMMENT_REPLY_TOOL_ENTRY];
export const AI_AUTOMATION_ONLY_TOOLS: ReadonlySet<string> = new Set(AI_AUTOMATION_ONLY_TOOL_ENTRIES.map((entry) => entry.name));
export const isAiAutomationOnlyTool = (name: string): boolean => AI_AUTOMATION_ONLY_TOOLS.has(name);

/** The tools an AI automation's turn is offered, and the only ones its dispatch runs: a task for the owner
 *  (`work.create`), "create inside" (§9), and the case's reply ({@link AI_AUTOMATION_REPLY_TOOL}, slice 4a), each
 *  decided by the grid's cell. None reads the owner's own mail, calendar, files, notes, situations or contacts (§6), so
 *  `contact.write`, which reads the owner's contacts to merge into them, is not among them. The case's email is
 *  attached and read for the turn before its first round ({@link aiAutomationTurnAdmitsCall}), and its knowledge set is
 *  in its rating. Slice 6 adds the case's lookup of its sender's own records (`case.lookup`), offered only when the
 *  reach allows one ({@link aiAutomationOnlyToolEntriesFor}). Slice 7, part 2 adds the notes of its knowledge set
 *  (`case.notes`, ruling 26): only those the owner gave this automation, never their other notes. Part 5c, step 3a adds
 *  the owner's free times where it books (`case.free_times`): the start times still open, no event and no person; step
 *  3b its booking (`case.book`), decided by the grid's cell. */
export const AI_AUTOMATION_TURN_TOOLS: ReadonlySet<string> = new Set(['work.create', AI_AUTOMATION_REPLY_TOOL,
  AI_AUTOMATION_LOOKUP_TOOL, AI_AUTOMATION_NOTES_TOOL, AI_AUTOMATION_FREE_TIMES_TOOL, AI_AUTOMATION_BOOK_TOOL,
  // D-410 slice 12g, its second part, its third step — a comment's case's thread and reply (ruling 35).
  AI_AUTOMATION_COMMENT_TOOL, AI_AUTOMATION_COMMENT_REPLY_TOOL]);

/** D-410 slice 6 — the automation-only tools one turn is offered: its reply, and its lookup only when its reach
 *  allows any, with those names alone (§6: a turn shows only the tools within its reach). Slice 7, part 2: and its
 *  notes, only when it has some. */
export const aiAutomationOnlyToolEntriesFor = (source: ExecutionSource | undefined): ToolEntry[] => {
  const names = aiAutomationLookupNames(aiAutomationTurnReachOf(source)?.reach);
  // D-410 slice 7, part 2 — and the owner's notes, when the automation has any (ruling 26).
  const notes = aiAutomationOf(source)?.notes === true ? [AI_AUTOMATION_NOTES_TOOL_ENTRY] : [];
  // D-410 slice 12g, its second part, its third step — a comment's case's turn: its thread and its reply, with the
  // notes; never the email's reply, a lookup or a booking (ruling 35).
  if (aiAutomationOf(source)?.draft_only) return [
    { ...AI_AUTOMATION_REPLY_TOOL_ENTRY, description: 'Save an unsent reply draft for the owner in this case. Only draft text.' }, ...notes,
  ];
  if (aiAutomationOf(source)?.comment === true) {
    if (aiAutomationOf(source)?.discord) {
      return [
        { ...AI_AUTOMATION_COMMENT_TOOL_ENTRY, description: 'Read the messages and replies in this Discord case and see which still need an answer.' },
        { ...AI_AUTOMATION_COMMENT_REPLY_TOOL_ENTRY,
          description: 'Draft one public Discord reply to the newest unanswered message in this case. The owner approves each reply.',
          arg_schema: { type: 'object', required: ['text'], properties: { text: {
            type: 'string', minLength: 1, maxLength: DISCORD_REPLY_MAX_CHARS, description: 'Reply text only, without mentions.',
          } } },
        }, ...notes,
      ];
    }
    return [AI_AUTOMATION_COMMENT_TOOL_ENTRY, AI_AUTOMATION_COMMENT_REPLY_TOOL_ENTRY, ...notes];
  }
  // D-410 part 5c, step 3a — and the owner's free times, only where the automation books.
  // Step 3b — and its booking, beside them.
  const freeTimes = aiAutomationTurnBookingOf(source) !== undefined ? [AI_AUTOMATION_FREE_TIMES_TOOL_ENTRY, AI_AUTOMATION_BOOK_TOOL_ENTRY] : [];
  return [AI_AUTOMATION_REPLY_TOOL_ENTRY, ...(names.length > 0 ? [aiAutomationLookupToolEntry(names)] : []), ...notes, ...freeTimes];
};

/** What a case's read of an email may say: which email, by its exact mailbox and id, and where in a long one to go on. */
const CASE_MAIL_READ_ARGS: ReadonlySet<string> = new Set(['slug', 'record_id', 'offset', 'read_version']);

/** Whether an AI automation's turn may make a call: a tool on {@link AI_AUTOMATION_TURN_TOOLS}, or `mail.read` of an
 *  email the host attached to the turn (the case's own), by its exact mailbox and id, or of an earlier one of its
 *  conversation that its host says the sender already has (`earlier`; §6). Anything else is refused at the dispatch,
 *  whoever asks for it: the model, an opening read, a continuation. */
export const aiAutomationTurnAdmitsCall = (
  tool_name: string,
  args: unknown,
  attached: ReadonlyArray<{ readonly slug: string; readonly record_id: string }>,
  source?: ExecutionSource,
  earlier?: (ref: { readonly slug: string; readonly record_id: string }) => boolean,
): boolean => {
  if (aiAutomationOf(source)?.draft_only && tool_name !== AI_AUTOMATION_REPLY_TOOL
    && tool_name !== AI_AUTOMATION_NOTES_TOOL && tool_name !== 'mail.read') return false;
  if (AI_AUTOMATION_TURN_TOOLS.has(tool_name)) return true;
  if (tool_name !== 'mail.read' || !isRecord(args)) return false;
  const { slug, record_id } = args;
  if (typeof slug !== 'string' || typeof record_id !== 'string') return false;
  if (Object.keys(args).some((key) => !CASE_MAIL_READ_ARGS.has(key))) return false;
  return attached.some((ref) => ref.slug === slug && ref.record_id === record_id) || earlier?.({ slug, record_id }) === true;
};

// ────────────────────────────────────────────────────────────────
// The case's reply: Reply or Send, and what it settles (§3.3)
// ────────────────────────────────────────────────────────────────

/** What a case's reply is (§3.3), worked out by Recued, never by the model:
 *  - `reply`: it answers its own sender, in the case, whose mail passed the sender check, in an email nobody has
 *    answered yet. Recued's presets open Auto in column 4 for this alone (§4);
 *  - `send`: an answer to anyone else: a From that is not the case's sender, or one whose mail is `unknown` or failed;
 *  - `reminder`: the case waits on its sender and its reminder is due (§7.2): it answers no new email, so it settles
 *    none, and is a Send;
 *  - `follow_up` (D-410 slice 12a): an outreach case follows up the owner's own message nobody has replied to (§7.5;
 *    ruling 29). It answers nothing and settles none, and it is outreach (Purpose, §3.2), so the stop list holds it
 *    back;
 *  - `payment_reminder` (D-410 slice 12b): a getting-paid case reminds its client of their unpaid invoice (§7.5). It
 *    answers no email: it is a notice about the client's own invoice (Purpose, §3.2), which the stop list does not hold
 *    back, and settles its place in the invoice's reminders (`aiAutomationPaymentReminderSettles`);
 *  - `contractor_request` (D-410 slice 12e, its third part): a tenant's request asks the contractor the owner named for
 *    its repair's kind for a day (ruling 34). It answers no email: it is outreach to someone who has not written
 *    (Purpose, §3.2), which the stop list holds back, and settles its repair (`aiAutomationContractorRequestSettles`);
 *  - `visit_notice` (D-410 slice 12e, its third part): a tenant's request tells its tenant the day the contractor comes
 *    (ruling 34). A notice about the tenant's own repair, which settles that day (`aiAutomationTenantVisitSettles`);
 *  - `rent_reminder` (D-410 slice 12e, its fourth part): a rent case reminds its tenant of the rent their statement shows
 *    owing (ruling 34). A notice about the tenant's own rent, which the stop list does not hold back, settling its place
 *    in its month's reminders (`aiAutomationRentReminderSettles`). */
export const AI_AUTOMATION_REPLY_KINDS = [
  'reply', 'send', 'reminder', 'follow_up', 'payment_reminder', 'contractor_request', 'visit_notice', 'rent_reminder',
] as const;
export type AiAutomationReplyKind = typeof AI_AUTOMATION_REPLY_KINDS[number];

/** The facts {@link aiAutomationReplyKind} reads, each Recued's own. */
export interface AiAutomationReplyFacts {
  /** The bare From of the email it answers, and the case's sender, bare (`aiAutomationAddressOf`). */
  readonly from: string;
  readonly case_sender: string;
  /** That email's stored sender check (§2). */
  readonly sender_check: AiAutomationSenderCheck;
  /** A message in the case failed its sender check: it stays Critical while the case does (§2). */
  readonly forged: boolean;
  /** The email has its answer already: the automation's reply, or the owner's own in the thread. */
  readonly answered: boolean;
  /** The case waits on its sender, its reminder's turn was made and no reminder went yet (§7.2). */
  readonly reminder_due: boolean;
  /** D-410 slice 10 — whom the email asks its replies to go to, as stored when it arrived (§3.3). */
  readonly reply_to: AiAutomationReplyTo;
}

/** D-410 slice 10 — whom an email asks its replies to go to (§3.3), as Recued stored it when the email arrived: its From
 *  alone (`from`: no Reply-To, or one naming only the From), someone else instead or as well (`other`), or not known
 *  (`unknown`: an email stored before Recued read its Reply-To). A case's reply goes to the From alone, so only `from`
 *  makes a Reply: a contact form's email, sent from the site's own address with the customer's in its Reply-To, is a
 *  Send. */
export const AI_AUTOMATION_REPLY_TOS = ['from', 'other', 'unknown'] as const;
export type AiAutomationReplyTo = typeof AI_AUTOMATION_REPLY_TOS[number];

/** The reply's kind, or `answered` when the email has its answer and no reminder is due: one answer per email (§3.3,
 *  Settles), refused before it is asked. A Reply answers in the case: to the sender of the email it answers, already the
 *  case's, whose email passed its sender check and asks for replies at its From. Anything else is a Send. A case's reply
 *  goes to one address, so no new address can join it in Cc. */
export const aiAutomationReplyKind = (
  facts: AiAutomationReplyFacts,
): Extract<AiAutomationReplyKind, 'reply' | 'send' | 'reminder'> | 'answered' => {
  if (facts.answered) return facts.reminder_due ? 'reminder' : 'answered';
  return facts.from.length > 0 && facts.from === facts.case_sender && facts.sender_check === 'pass' && !facts.forged
    && facts.reply_to === 'from'
    ? 'reply' : 'send';
};

/** D-410 slice 10 — how the email a send answers reads, as stored when it arrived (`reply-automation.ts`): written by a
 *  person as far as its headers say (`unmarked`), marked automatic (`automatic`: an out-of-office, an auto-reply), or
 *  anything else (`unknown`: a list's mail, a bulk sender's, a delivery report, an empty return path, headers Recued
 *  could not read, or an email stored before it read them). */
export const AI_AUTOMATION_MAIL_READS = ['automatic', 'unmarked', 'unknown'] as const;
export type AiAutomationMailReads = typeof AI_AUTOMATION_MAIL_READS[number];

/** The facts {@link aiAutomationSendRule} reads, each Recued's own. */
export interface AiAutomationSendRuleFacts {
  /** How the email it answers reads. */
  readonly reads: AiAutomationMailReads;
  /** That email's From, bare (`aiAutomationAddressOf`). */
  readonly from: string;
  /** That email's stored sender check (§2). */
  readonly sender_check: AiAutomationSenderCheck;
  /** The reply's text, as it would go, still holds an alias's shape: the host runs the privacy layer's own test on it
   *  (`containsPotentialPiiAliasLiteral`), which the contracts do not hold. */
  readonly alias_left: boolean;
  /** D-410 slice 11 — the reply's text, as it would go, holds a placeholder for someone to fill in
   *  (`aiAutomationPlaceholdersIn`). Absent: none. */
  readonly placeholder_left?: boolean;
  /** D-410 slice 12c — the reply is an errand's (ruling 30): it goes in the owner's own name, to a company they are a
   *  customer of. Absent: it is not. */
  readonly errand?: boolean;
}

/** D-410 slice 11 — a placeholder left for someone to fill in: a short bracketed word or phrase in any language, such as
 *  "[Owner]", "[Your Name]" or "[Número de teléfono]" (driven live 2026-12-11: a complaint's draft signed "[Owner]").
 *  Not the owner's quote's own marker (`[QUOTE]`, part 5e), nor a link's text (`[our site](https://…)`). A bracket that
 *  is no placeholder only makes the reply ask. */
const PLACEHOLDER = /\[\s*(\p{L}[\p{L}\p{M} .,:\/'\u2019-]{0,58})\s*\](?!\()/gu;

/** D-410 slice 11 — the placeholders a reply's text still holds, as written. */
export const aiAutomationPlaceholdersIn = (text: string): string[] =>
  [...text.matchAll(PLACEHOLDER)].filter((match) => match[1]!.trim().toUpperCase() !== 'QUOTE').map((match) => match[0]);

/** D-410 slice 10 — the local parts no person reads, which auto-responders have long left unanswered: a mail system's
 *  (`MAILER-DAEMON`, `postmaster`), a list's (`owner-…`, `…-request`, `listserv`, `majordomo`) and a no-reply
 *  address's (`noreply`, `no-reply-billing`, `do_not_reply`). */
const NO_PERSON_LOCAL_PART =
  /^(?:mailer-daemon|postmaster|listserv|majordomo|owner-.+|.+-request|no[-_.]?reply(?:[-_.+].*)?|do[-_.]?not[-_.]?reply(?:[-_.+].*)?)$/iu;

/** D-410 slice 10 — whether a bare address is one no person reads (`NO_PERSON_LOCAL_PART`). */
export const aiAutomationNoPersonAddress = (address: string): boolean => {
  const at = address.lastIndexOf('@');
  return at > 0 && NO_PERSON_LOCAL_PART.test(address.slice(0, at));
};

/** D-410 slice 10 — each reason a send nobody reviews would not go (§5), as its ask's piece says it. */
export const AI_AUTOMATION_SEND_RULE_WORDS = {
  automatic: 'the email it answers was sent automatically',
  maybe_automatic: 'the email it answers may have been sent automatically (a list, a bulk sender or a delivery report)',
  no_person: 'the email it answers came from an address no person reads',
  sender_unknown: 'Recued could not confirm who sent the email it answers',
  sender_failed: 'the email it answers failed its sender check',
  alias: 'its text still holds a stand-in for something Recued hid from the AI',
  placeholder: 'its text still holds a placeholder for someone to fill in, such as a name in brackets',
  // D-410 slice 12c — an errand's reply speaks for the owner to a company: every one is the owner's to read first.
  errand: 'it is written in your own name, to a company you are a customer of',
} as const;

/** D-410 slice 10 — why a send nobody reviews would not go, in words, or undefined when it may (§5; ruling 14). It
 *  never answers an email that reads as automatic or came from an address no person reads, nor one whose sender did not
 *  pass its check, and it never goes with an alias left in its text, nor (slice 11) a placeholder: each is a send the
 *  owner reads first, every time, whatever its cell. A reminder is held to the email whose wait it follows up. */
export const aiAutomationSendRule = (facts: AiAutomationSendRuleFacts): string | undefined => {
  const words = AI_AUTOMATION_SEND_RULE_WORDS;
  const reasons = [
    facts.reads === 'automatic' ? words.automatic : facts.reads === 'unknown' ? words.maybe_automatic : '',
    aiAutomationNoPersonAddress(facts.from) ? words.no_person : '',
    facts.sender_check === 'unknown' ? words.sender_unknown : facts.sender_check === 'fail' ? words.sender_failed : '',
    facts.alias_left ? words.alias : '',
    facts.placeholder_left === true ? words.placeholder : '',
    facts.errand === true ? words.errand : '',
  ].filter((reason) => reason.length > 0);
  return reasons.length > 0 ? reasons.join('; ') : undefined;
};

/** The reply's terms (§3.3): every piece declared, from the arguments Recued filled, so none is missing and the term
 *  decides. A Reply settles the email it answers; a Send settles nothing; a reminder is a notice about the case; a
 *  follow-up (slice 12a) is outreach, which the stop list holds back; a payment reminder (slice 12b) is a notice about
 *  the client's invoice; a contractor's request (slice 12e) is outreach, and a visit's notice a notice about the tenant's
 *  repair; a rent reminder (its fourth part) a notice about the tenant's rent. */
export const aiAutomationReplyTerms = (kind: AiAutomationReplyKind): readonly OpTermDeclaration[] => {
  const pieces = {
    counterparty: { kind: 'person', from: [{ arg: 'to' }] },
    discloses: { from: [{ arg: 'body' }] },
    measure: { kind: 'count' },
    promises: { from: [{ arg: 'body' }] },
  } as const;
  return kind === 'reply'
    ? [{ term: 'reply', ...pieces, purpose: { is: 'answer' }, settles: { record: 'message', from: { arg: 'answers.record_id' } } }]
    : [{ term: 'send', ...pieces, purpose: {
      is: kind === 'follow_up' || kind === 'contractor_request' ? 'outreach'
        : kind === 'reminder' || kind === 'payment_reminder' || kind === 'visit_notice' || kind === 'rent_reminder'
          ? 'notice' : 'answer',
    } }];
};

/** D-410 slice 12g, its second part, its third step — a reply under a comment's thread (ruling 35): a Reply whose
 *  counterparty is the public, every piece declared from what Recued filled in (the text the turn wrote, the thread it
 *  answers), so its term decides, and it asks every time inside an automation (`reachesPublic`). */
export const aiAutomationCommentReplyTerms = (): readonly OpTermDeclaration[] => [{
  term: 'reply', counterparty: { kind: 'public' }, discloses: { from: [{ arg: 'text' }] }, measure: { kind: 'count' },
  promises: { from: [{ arg: 'text' }] }, purpose: { is: 'answer' }, settles: { record: 'message', from: { arg: 'parent_id' } },
}];

/** What one reply under a comment's thread settles, as a key: the thread, at its newest comment from someone other than
 *  the owner, so one comment gets one answer, and a later comment another. */
export const aiAutomationCommentReplySettles = (connection: string, thread_id: string, comment_id: string): string =>
  `comment:${connection}/${thread_id}#${comment_id}`;

/** What one reply settles, as a key: the email it answers, or the wait a reminder or a follow-up follows up (by its email
 *  and when the wait began: a wait gets one, and a case that waits again once the owner hands it back gets another).
 *  A Reply and a Send to one email share its key, since an email gets one answer. One ask at a time per key
 *  (`under_way`), and the send's reconciliation id is made from it, so the same answer never goes twice. */
export const aiAutomationReplySettles = (
  kind: Exclude<AiAutomationReplyKind, 'payment_reminder' | 'contractor_request' | 'visit_notice' | 'rent_reminder'>,
  answers: { readonly slug: string; readonly record_id: string },
  wait_began?: number,
): string => (kind === 'reminder' || kind === 'follow_up'
  ? `${kind}:${answers.slug}/${answers.record_id}@${wait_began ?? 0}`
  : `message:${answers.slug}/${answers.record_id}`);

/** D-410 slice 12b — what one invoice reminder settles, as a key: its invoice and its place in the invoice's reminders,
 *  so each goes once. It names no email: the first opens the invoice's thread. */
export const aiAutomationPaymentReminderSettles = (invoice_key: string, slot: number): string =>
  `payment_reminder:${invoice_key}#${slot}`;

/** D-410 slice 12b — an invoice reminder, as the automation's log, its learning and its gate name it: Recued's own send
 *  of the reminder decided at its case (`ai-automation-invoice.ts`), never a tool its turn calls. */
export const AI_AUTOMATION_PAYMENT_REMIND = 'invoice.remind';

/** D-410 slice 12e, its fourth part — what one rent reminder settles, as a key: its tenancy, the day its month's rent fell
 *  due and its place among that month's reminders, so each goes once (ruling 34). It names no email: the first opens the
 *  tenancy's thread. */
export const aiAutomationRentReminderSettles = (contract_id: string, due_on: string, reminder: number): string =>
  `rent_reminder:${contract_id}@${due_on}#${String(reminder)}`;

/** D-410 slice 12e, its fourth part — a rent reminder, as the automation's log and its gate name it: Recued's own send
 *  decided at its case (`ai-automation-rent.ts`), never a tool its turn calls. */
export const AI_AUTOMATION_RENT_REMIND = 'rent.remind';

/** D-410 slice 12e, its third part — what one contractor's request settles, as a key: its tenant's contract and when
 *  its repair was reported, so each repair asks its contractor once (ruling 34). It names no email: it opens a thread. */
export const aiAutomationContractorRequestSettles = (contract_id: string, reported_at: number): string =>
  `contractor_request:${contract_id}@${String(reported_at)}`;

/** D-410 slice 12e, its third part — what one visit's notice settles, as a key: its repair, and the day and time the
 *  contractor gave, so a day moved is told again and the same day once. `round`: how many of the repair's notices were
 *  decided before it, so a day moved away and back is told again under a key of its own (a send's reconciliation id
 *  goes once); the first has none. */
export const aiAutomationTenantVisitSettles = (
  contract_id: string, reported_at: number, visit: { readonly date: string; readonly time?: string }, round = 0,
): string => `${aiAutomationTenantVisitRepairKey(contract_id, reported_at)}${visit.date}`
  + `${visit.time !== undefined ? `T${visit.time}` : ''}${round > 0 ? `#${String(round)}` : ''}`;

/** D-410 slice 12e, its third part — what every visit's notice about one repair begins with: its repair's key. */
export const aiAutomationTenantVisitRepairKey = (contract_id: string, reported_at: number): string =>
  `visit_notice:${contract_id}@${String(reported_at)}/`;

/** D-410 slice 12e, its third part — a visit's notice's key without its round: the repair and the day it tells. */
export const aiAutomationTenantVisitDayOf = (settles: string): string => settles.replace(/#\d+$/u, '');

/** D-410 slice 12e, its third part — a contractor's request and a visit's notice, as the automation's log, its learning
 *  and its gate name them: Recued's own sends decided at a tenant's request (`ai-automation-tenant-contractor.ts`), never
 *  tools its turn calls. */
export const AI_AUTOMATION_CONTRACTOR_REQUEST = 'tenant_request.contractor';
export const AI_AUTOMATION_TENANT_VISIT = 'tenant_request.visit';

/** D-410 slice 10 — the email a reply's key names (`aiAutomationReplySettles`): the one it answers, or the one a
 *  reminder follows up. Null for any other key. A record id may hold '/' and '@'; a mailbox's slug holds no '/'. */
export const aiAutomationReplySettlesEmail = (
  settles: string,
): { readonly slug: string; readonly record_id: string } | null => {
  // A reminder's key and a follow-up's (slice 12a) name the email whose wait they follow up, and when it began.
  const waited = ['reminder:', 'follow_up:'].find((prefix) => settles.startsWith(prefix));
  if (waited === undefined && !settles.startsWith('message:')) return null;
  let rest = settles.slice((waited ?? 'message:').length);
  if (waited !== undefined) {
    const at = rest.lastIndexOf('@');
    if (at < 0 || !/^\d+$/.test(rest.slice(at + 1))) return null;
    rest = rest.slice(0, at);
  }
  const slash = rest.indexOf('/');
  return slash <= 0 || slash === rest.length - 1 ? null : { slug: rest.slice(0, slash), record_id: rest.slice(slash + 1) };
};

/** A case's call as Recued filled it before the gate (§7; ruling 11): its arguments with what the case fixes, the
 *  terms the gate ranks it by, and the key of what it settles; or refused before anything was asked, with the words
 *  the turn reads. */
export type AiAutomationPreparedCall =
  | {
    readonly ok: true;
    readonly args: Readonly<Record<string, unknown>>;
    readonly terms: readonly OpTermDeclaration[];
    readonly settles: string;
    /** Slice 4a — a reply's: what the automation's own pass read in its draft, which the gate ranks it by too (§3.4,
     *  8). Absent for a call that has no draft. */
    readonly reading?: import('./ai-automation-promises.js').AiAutomationDraftReading;
    /** Slice 4a, part 2 — what its ask shows of the call, in place of its arguments, should it ask: a reply's text
     *  whole, whom it goes to and its thread (§15.5). Absent: its arguments, as any held call's. */
    readonly rows?: readonly import('./ai-automation-grid.js').AiAutomationAskRow[];
    /** D-410 slice 10 — why it would not go unless the owner reads it first (`aiAutomationSendRule`, §5): the gate asks
     *  every time, whatever the cell. Absent: no such reason. */
    readonly send_rule?: string;
    /** D-410 part 5c, step 3b — the incident rank this call is decided at, at least: a floor from a fact its case keeps
     *  (a booking changed for the same day, §2). Absent: the turn's own. */
    readonly incident_at_least?: IncidentRank;
  }
  | { readonly ok: false; readonly reason: 'invalid_args' | 'classification_blocked'; readonly detail: string };

// ────────────────────────────────────────────────────────────────
// The incident rank: floors from facts, the AI only raising it (§2)
// ────────────────────────────────────────────────────────────────

/** Mail authentication for the sender, worked out when the mail arrives, with the checker pinned (§2): `pass` and
 *  `fail` only from a stamp the mailbox's own receiving server made; anything else is `unknown`. */
export const AI_AUTOMATION_SENDER_CHECKS = ['pass', 'fail', 'unknown'] as const;
export type AiAutomationSenderCheck = typeof AI_AUTOMATION_SENDER_CHECKS[number];
export const isAiAutomationSenderCheck = (value: unknown): value is AiAutomationSenderCheck =>
  (AI_AUTOMATION_SENDER_CHECKS as readonly unknown[]).includes(value);

export const AI_AUTOMATION_FLOOR_KINDS = [
  'unauthenticated', 'lookalike_domain', 'government_domain', 'important_sender', 'open_case', 'new_sender',
] as const;
export type AiAutomationFloorKind = typeof AI_AUTOMATION_FLOOR_KINDS[number];

/** A floor under the incident rank, and the fact that set it. It lasts while its fact holds (ruling 11): the host
 *  works the floors out again for every message, so one whose fact has ended (the first reply sent) is gone. */
export interface AiAutomationFloor {
  readonly kind: AiAutomationFloorKind;
  readonly rank: IncidentRank;
}

/** The facts the floors read, each worked out by the host from what the message cannot fake. */
export interface AiAutomationFloorFacts {
  /** The newest message's authentication, or a failed one anywhere in the case: a forged message stays in the case. */
  readonly sender_check: AiAutomationSenderCheck;
  /** The domain the owner knows that the sender's looks like and is not (`paypal.com`, for a sender at `paypa1.com`;
   *  `lookalikeDomainOf`), if any. The rating cannot see it: a domain reaches the model as an alias (§18.1). */
  readonly lookalike_of?: string;
  /** Slice 4a, part 3 (§18.1) — the sender's domain is a government's ({@link isGovernmentDomain}). */
  readonly government?: boolean;
  /** On the automation's important list. */
  readonly important: boolean;
  /** The highest rank among the sender's other open cases in this automation, for their new threads. */
  readonly open_case_rank?: IncidentRank;
  /** The automation has never answered this sender. */
  readonly new_sender: boolean;
}

const rankIndex = (rank: IncidentRank): number => INCIDENT_RANKS.indexOf(rank);
export const higherIncidentRank = (a: IncidentRank, b: IncidentRank): IncidentRank => (rankIndex(a) >= rankIndex(b) ? a : b);

/** §2 — the floors the facts set. Unauthenticated: Critical. A lookalike domain (ruling 14), a government's domain
 *  (§18.1) and an important sender: at least Important. The sender's highest open case: its rank. A new sender: at
 *  least Normal, only when the owner set that floor (ruling 11). `unknown` authentication, the usual answer for a small
 *  sender, sets none. */
export const incidentFloors = (
  facts: AiAutomationFloorFacts,
  settings: Pick<DishAiAutomation, 'new_sender_floor'>,
): AiAutomationFloor[] => {
  const floors: AiAutomationFloor[] = [];
  if (facts.sender_check === 'fail') floors.push({ kind: 'unauthenticated', rank: 'critical' });
  if (facts.lookalike_of !== undefined) floors.push({ kind: 'lookalike_domain', rank: 'important' });
  if (facts.government === true) floors.push({ kind: 'government_domain', rank: 'important' });
  if (facts.important) floors.push({ kind: 'important_sender', rank: 'important' });
  if (facts.open_case_rank !== undefined) floors.push({ kind: 'open_case', rank: facts.open_case_rank });
  if (facts.new_sender && settings.new_sender_floor === true) floors.push({ kind: 'new_sender', rank: 'normal' });
  return floors;
};

/** §2 — the case's rank: the higher of the AI's rating and every floor, never below the highest the AI has rated the
 *  case before (a case's rank rises with a later message). No rating (unsure, unrated, the model unavailable) is
 *  Critical. ⛔ The AI's reading never lowers a rank: the rating is the AI's reading of text an outsider wrote, and a
 *  message saying "this is a routine question" must not unlock what Routine allows. */
export const incidentRankOf = (input: {
  readonly rated: IncidentRank | null;
  readonly case_rated_max?: IncidentRank;
  readonly floors: readonly AiAutomationFloor[];
}): IncidentRank => {
  let rank: IncidentRank = input.rated ?? 'critical';
  if (input.case_rated_max !== undefined) rank = higherIncidentRank(rank, input.case_rated_max);
  for (const floor of input.floors) rank = higherIncidentRank(rank, floor.rank);
  return rank;
};

// ────────────────────────────────────────────────────────────────
// Addresses and lists
// ────────────────────────────────────────────────────────────────

/** The bare address of a `From`-style value, lower-cased: `Ana <ana@acme.com>` → `ana@acme.com`. */
export const aiAutomationAddressOf = (value: unknown): string => {
  const text = typeof value === 'string' ? value : '';
  return (text.match(/<([^<>\s]+@[^<>\s]+)>/)?.[1] ?? text).trim().toLowerCase();
};

export const aiAutomationDomainOf = (address: string): string => {
  const at = address.lastIndexOf('@');
  return at < 0 ? '' : address.slice(at + 1).toLowerCase();
};

/** Whether an address is on one of the automation's lists: the address itself, or its `@domain`. */
export const aiAutomationListHas = (list: readonly string[] | undefined, address: string): boolean => {
  if (list === undefined || address.length === 0) return false;
  const domain = aiAutomationDomainOf(address);
  return list.includes(address) || (domain.length > 0 && list.includes(`@${domain}`));
};

/** The suffixes only a government registers under: the `gov` and `mil` domains, and the few a country sets apart under
 *  another name. A second-level `gov`, `gouv` or `gob` under a country's two letters (`gov.uk`, `gouv.fr`, `gob.mx`)
 *  is read by {@link isGovernmentDomain} itself. */
export const AI_AUTOMATION_GOVERNMENT_SUFFIXES: readonly string[] = [
  'gov', 'mil', 'govt.nz', 'gc.ca', 'gv.at', 'go.jp', 'go.kr', 'admin.ch', 'bund.de', 'europa.eu', 'police.uk',
];
const COUNTRY_GOVERNMENT_LABELS: ReadonlySet<string> = new Set(['gov', 'gouv', 'gob']);

/** Slice 4a, part 3 (§18.1) — whether a sender's domain is a government's: a court, a tax office, the police. Measured
 *  on the rating: with a plain call-back request, the model rated a court's, a tax office's and a bank's sender Critical
 *  in 12 of 15 runs when it saw their domains, and never once when it saw only their aliases. The rating cannot see a
 *  domain, so the host sets this floor from the real one. A bank has no such suffix: the owner's important list holds
 *  theirs. A match only raises a rank, so a council writing as a customer costs a question, never an action. */
export const isGovernmentDomain = (domain: string): boolean => {
  const labels = domain.trim().toLowerCase().replace(/\.$/u, '').split('.');
  if (labels.length < 2 || labels.some((label) => label.length === 0)) return false;
  const name = labels.join('.');
  if (AI_AUTOMATION_GOVERNMENT_SUFFIXES.some((suffix) => name === suffix || name.endsWith(`.${suffix}`))) return true;
  const country = labels[labels.length - 1]!;
  return /^[a-z]{2}$/u.test(country) && COUNTRY_GOVERNMENT_LABELS.has(labels[labels.length - 2]!);
};
