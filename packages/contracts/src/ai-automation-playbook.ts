/** D-410 slice 4a — a case's playbook: what the case works toward, as states entered by rules over what the
 *  conversation has established and by events (a customer's message, a reply sent, a timer, the owner's answer),
 *  never by the AI's say-so alone (§7.1). The support playbook is the first (§7.2); D-410 part 5a adds sales (§7.3),
 *  and a case may switch from one to the other (§7.4: a support case that turns into an upsell).
 *
 *  **The direction rule** (§7.1). The AI's reading alone may move a case toward the owner: surface it, raise it, hand
 *  it over. Moving it away (resolved, closed) needs the playbook's conditions, and the next message reopens it.
 *
 *  **After a no** (ruling 12, §7). A Deny or a Stop hands the case over, since the owner has just answered; an ask
 *  nobody answered, a Not allowed cell, a refusal of who, any other refusal and the vendor's own error surface it and
 *  hand it over; a refusal of how much lets the turn correct the call once, and a second surfaces and hands it over.
 *
 *  **Taking over and handing back** (ruling 15). Taking over withdraws what waits in the case and stops its timers;
 *  handed back, the automation reads the thread again and works the customer's newest unanswered message as a new one.
 *  A reply the owner sends in the thread withdraws what waits, without taking the case over.
 *
 *  Everything here is pure: the host keeps a case's life, feeds it each event, and carries out the effects.
 *
 *  §7.2 also escalates a case "when the fix needs a cell that asks (the ask is the surfacing)". Slice 4a's ops are a
 *  reply and a task, whose asks are §7.1's "keep going: with a new customer every reply asks"; the fixes that need such
 *  a cell (a booking, a refund) come with slices 5 and 8, and that rule with them.
 *
 *  ⚠ Model-facing strings: each variable's `description` is read by the rating pass. See
 *  internal design notes (read before, append after any change).
 *
 *  Spec: D-410 §7, §7.1, §7.2, §8, §12 (slice 4a). */

import type { GridDecision, IncidentRank } from './ai-automation-grid.js';
// D-410 slice 4b — the case's own tool, by name, for what each entry in its log was. Part 5a — the lead's variables,
// which the dish's settings name too (the owner's required ones), so they live with the settings.
import {
  AI_AUTOMATION_COMMENT_REPLY_TOOL, AI_AUTOMATION_REPLY_TOOL, SALES_LEAD_VARIABLES, SALES_REQUIRED_DEFAULT, aiAutomationPlaybookPickOf,
  type AiAutomationPlaybookPick,
  AI_AUTOMATION_PAYMENT_REMIND, type DishAiAutomation, type SalesLeadVariable,
  // D-410 slice 12e, its third part — a tenant's request's two sends of Recued's own (ruling 34).
  AI_AUTOMATION_CONTRACTOR_REQUEST, AI_AUTOMATION_TENANT_VISIT,
} from './ai-automation.js';
// D-410 part 5e, step 2 — a sales case's price, which its header shows.
import type { AiAutomationCasePrice } from './ai-automation-price.js';
// D-410 ruling 33 — the day a disputed payment's response is due, in the owner's words.
import { aiAutomationDayWords } from './ai-automation-price.js';
// D-410 slice 10 — a log read to show what a digest counted of it.
import type { AiAutomationLogCounted } from './ai-automation-settings.js';
// D-410 slice 10 — why an entry of a case's log was withdrawn, as its plan's hold says it.
import type { ChatPlanWithdrawal } from './chat.js';
// D-410 part 5c, step 3b — the booking a booking case keeps.
import {
  bookingLocalDay, isAiAutomationBookAction, isAiAutomationBookingApp, type AiAutomationBookAction, type AiAutomationBookingKept,
} from './ai-automation-booking.js';
// D-410 part 5d — an order's case: its order's key, and the document's hash it pins.
import { aiAutomationOrderDraftOf, isAiAutomationArtifactHash, type AiAutomationOrderDraft } from './ai-automation-order.js';
import { isSellerOrderKey } from './seller-order.js';
// D-410 slice 12g — a comment on the owner's YouTube channel (ruling 35).
import {
  isDiscordCommentChannel, isDiscordSnowflake, type DiscordCommentChannel,
  COMMENT_POSTED_KEPT, commentAuthorOf, commentReadMarkOf, commentThreadNews, commentVideoTitleOf, isYouTubeChannelId, isYouTubeCommentId,
  type CommentAuthor,
  type CommentNews, type CommentReadMark, type CommentThreadRead,
} from './ai-automation-comment.js';
// D-410 slice 12d — a store's order (ruling 31).
import {
  isStoreOrderId, isStoreOrderName, storeOrderDisputeOf, storeOrderOpens, storeOrderStageOf, type StoreOrderDispute,
  STORE_ORDER_FOLLOW_SENT_DAYS,
  type StoreOrderNews, type StoreOrderRead,
} from './ai-automation-store-order.js';
import { CONNECTION_NAME_REGEX } from './platform-record-id.js';
// D-410 slice 12e — a tenant's request (ruling 32).
import {
  TENANT_RENT_DUE_DAY_MAX, TENANT_REPAIR_DETAILS, TENANT_REPAIR_DETAIL_WORDS, TENANT_REPAIR_KINDS, isTenantContractId,
  isTenantVisitDay, sameTenantVisit, tenantVisitOf, tenantVisitTimeOf, type TenantRepairDetail, type TenantVisit,
} from './ai-automation-tenant-request.js';
// D-410 slice 12b — a getting-paid case's reminders go at an hour where the owner is.
import { zonedWallClockToEpochMs } from './zoned-wall-clock.js';
import { isHiringTracker, type HiringTracker } from './ai-automation-hiring.js';

export const AI_AUTOMATION_PLAYBOOKS = [
  'support', 'sales', 'booking', 'order', 'outreach', 'getting_paid', 'errand', 'store_order',
  // D-410 slice 12g — a comment on the owner's YouTube channel (ruling 35).
  'comment',
  'tenant_request', 'rent', 'hiring',
] as const;
export type AiAutomationPlaybookId = typeof AI_AUTOMATION_PLAYBOOKS[number];
export const isAiAutomationPlaybookId = (value: unknown): value is AiAutomationPlaybookId =>
  (AI_AUTOMATION_PLAYBOOKS as readonly unknown[]).includes(value);

/** Each kind of case in the owner's words: "Normal invoice case", or a goal that counts "only its invoice cases". */
export const AI_AUTOMATION_PLAYBOOK_WORDS: Readonly<Record<AiAutomationPlaybookId, string>> = {
  support: 'support', sales: 'sales', booking: 'booking', order: 'order',
  // D-410 slice 12a — "Normal follow-up case · Waiting for a reply".
  outreach: 'follow-up',
  // D-410 slice 12b — "Normal invoice case · Reminding them".
  getting_paid: 'invoice',
  // D-410 slice 12c — "Normal errand case · Asked you".
  errand: 'errand',
  // D-410 slice 12d — "Important store order case · Paid, not sent yet".
  store_order: 'store order',
  // D-410 slice 12e — "Important tenant request case · With you".
  tenant_request: 'tenant request',
  // D-410 slice 12e, its fourth part — "Normal rent case · Reminding them".
  rent: 'rent',
  hiring: 'hiring',
  // D-410 slice 12g — "Critical comment case · To answer".
  comment: 'comment',
};

/** A variable the conversation has to establish (§7.1), read from each message by the automation's own pass. */
export interface AiAutomationPlaybookVariable {
  readonly name: string;
  readonly kind: 'text' | 'yes_no';
  /** What the rating pass is asked to read, in the model's words. */
  readonly description: string;
}

/** The support playbook's variables read from each customer email (§7.2): the problem, the order or account it is
 *  about, what was tried, the customer's confirmation, and the two readings §7.2's `escalated` is entered on: the
 *  customer is angry, and the owner's notes do not cover what they ask. */
export const SUPPORT_VARIABLES: readonly AiAutomationPlaybookVariable[] = [
  { name: 'problem', kind: 'text', description: 'the problem the sender needs fixed, in a few words' },
  { name: 'about', kind: 'text', description: 'the order or account the problem is about, as the sender names it' },
  { name: 'tried', kind: 'text', description: 'what the sender says they have already tried' },
  { name: 'confirmed_fixed', kind: 'yes_no', description: 'true only if the sender says the problem is now fixed' },
  { name: 'angry', kind: 'yes_no', description: 'true if the sender is angry, or threatens to leave, complain or take action' },
  {
    name: 'notes_cover_it', kind: 'yes_no',
    description: 'false if the sender asks for something the owner\'s notes (knowledge.read) do not cover; true if they cover it',
  },
];

/** The variable read from a draft reply rather than the email (§7.2's "the fix offered"): a reply that offers one
 *  starts §7.2's 7 quiet days to resolved. Read by the automation's own pass over the draft, never taken from the
 *  turn's own say-so. */
export const SUPPORT_DRAFT_VARIABLES: readonly AiAutomationPlaybookVariable[] = [
  {
    name: 'fix_offered', kind: 'text',
    description: 'read from draft.read, not the email: the fix the draft reply offers the sender, in a few words; leave it out when the draft offers none',
  },
];

/** D-410 slice 4b — the owner's words for the support playbook's variables (§7.1): what a case's header says its
 *  automation read, and what a surfaced case's notice shows of it (the notice shows the text ones only). */
export const SUPPORT_VARIABLE_WORDS: Readonly<Record<string, string>> = {
  problem: 'the problem', about: 'about', tried: 'already tried', fix_offered: 'the fix offered',
  confirmed_fixed: 'they say it is fixed', angry: 'angry', notes_cover_it: 'your notes cover it',
};

/** D-410 part 5a — the sales playbook's variables read from each email (§7.3): the lead's, and whether the sender asks
 *  for terms the owner's notes do not offer, on which the case is handed over so the AI never promises a price or a
 *  date the owner does not offer. */
export const SALES_VARIABLES: readonly AiAutomationPlaybookVariable[] = [
  { name: 'need', kind: 'text', description: 'what the sender wants to buy or have done, in a few words' },
  { name: 'scope', kind: 'text', description: 'how many or how much the sender asks for, as they say it' },
  { name: 'timeframe', kind: 'text', description: 'by when the sender wants it, as they say it' },
  { name: 'budget', kind: 'text', description: 'the budget or price the sender names, as they say it' },
  {
    name: 'off_terms', kind: 'yes_no',
    description: 'true if the sender asks for a price, a discount or a date the owner\'s notes (knowledge.read) do not offer; false if they ask for none',
  },
];

/** D-410 part 5a — the owner's words for the sales playbook's variables. */
export const SALES_VARIABLE_WORDS: Readonly<Record<string, string>> = {
  need: 'what they want', scope: 'how many or how much', timeframe: 'by when', budget: 'their budget',
  off_terms: 'asks for terms your notes do not offer',
};

/** D-410 part 5c — the booking playbook's variables read from each email (§7.5): what the sender wants done with a
 *  time, what is booked, the times that suit them, the booking they mean, and whom it is for when not them. A deposit,
 *  which §7.5 names too, is not read until payments come with the booking. */
export const BOOKING_VARIABLES: readonly AiAutomationPlaybookVariable[] = [
  {
    name: 'wants', kind: 'text',
    description: 'what the sender wants done with an appointment, in one word: "book" a new one, "move" one they have, or "cancel" one',
  },
  { name: 'service', kind: 'text', description: 'the service or kind of appointment the sender wants, in a few words' },
  { name: 'times', kind: 'text', description: 'the days and times the sender says suit them, as they say it' },
  {
    name: 'booking', kind: 'text',
    description: 'the appointment the sender means when they want one moved or cancelled: its day and time, as they say it',
  },
  { name: 'person', kind: 'text', description: 'whom the appointment is for, only when the sender names someone other than themselves' },
];

/** D-410 part 5c, step 2b — of booking's variables, what a pass that picks per case reads where its automation books:
 *  what the sender wants done, alone. Measured live (`d-410-booking-placement-measure.mjs`): all five, with the longer
 *  booking line first tried, rated a refund demand naming the sender's solicitor Important, not Critical, in 30 of 83
 *  runs against 8 of 83 for the pass without booking; `wants` alone, with the shorter line, 2 of 20. A case it places in
 *  booking keeps what the sender wants done; an automation set to Booking reads all five. */
export const PER_CASE_BOOKING_VARIABLES: readonly AiAutomationPlaybookVariable[] =
  BOOKING_VARIABLES.filter((spec) => spec.name === 'wants');

/** D-410 part 5c — the owner's words for the booking playbook's variables. */
export const BOOKING_VARIABLE_WORDS: Readonly<Record<string, string>> = {
  // Not sales' "what they want", so a case moved between the two never shows two rows of one label.
  wants: 'they want to', service: 'what to book', times: 'times that suit them', booking: 'the booking they mean',
  person: 'for whom',
};

/** D-410 slice 12a — the outreach playbook's variable, read from a reply to a follow-up (§7.5): whether its person asks
 *  not to be written to again. Read before the reply moves the case to support or sales (ruling 29), so a "please stop"
 *  puts them on the stop list and closes the case instead (Purpose, §3.2). */
export const OUTREACH_VARIABLES: readonly AiAutomationPlaybookVariable[] = [
  {
    name: 'asked_to_stop', kind: 'yes_no',
    description: 'true only if the sender asks not to be emailed again, or to be taken off a list; false otherwise',
  },
];

/** D-410 slice 12a — the owner's words for the outreach playbook's variable. */
export const OUTREACH_VARIABLE_WORDS: Readonly<Record<string, string>> = { asked_to_stop: 'asked not to be written to again' };

/** D-410 slice 12b — the getting-paid playbook's variables, read from a client's email in its invoice's case (§7.5): a
 *  date they promise to pay by, that they say they paid, and that they push back on it. A promise holds the reminders
 *  until the day after it; a payment only the client vouches for is the owner's to check and record (§3.3), as is
 *  anything they push back on. */
export const GETTING_PAID_VARIABLES: readonly AiAutomationPlaybookVariable[] = [
  {
    name: 'promised_date', kind: 'text',
    description: 'the date the sender promises to pay by, as YYYY-MM-DD, worked out from the date of their email; empty'
      + ' if they promise no date',
  },
  { name: 'says_paid', kind: 'yes_no', description: 'true only if the sender says they have already paid the invoice' },
  {
    name: 'disputes', kind: 'yes_no',
    description: 'true if the sender disputes the invoice or what it charges, says they do not owe it, or asks not to be'
      + ' reminded about it; false otherwise',
  },
];

/** D-410 slice 12b — the owner's words for the getting-paid playbook's variables. */
export const GETTING_PAID_VARIABLE_WORDS: Readonly<Record<string, string>> = {
  promised_date: 'promised to pay by', says_paid: 'says they paid', disputes: 'disputes the invoice',
};

/** D-410 slice 12c — the errand playbook's variable, read from a company's email in an errand's case (§7.5, ruling 30):
 *  whether it asks the owner something. One that does gets a reply drafted in the owner's voice, asked before it goes;
 *  one that only tells them something is not answered. */
export const ERRAND_VARIABLES: readonly AiAutomationPlaybookVariable[] = [
  {
    name: 'asks_something', kind: 'yes_no',
    description: 'true only if the sender asks the reader to reply, confirm, choose or send them something; false for an'
      + ' email that only tells them something',
  },
];

/** D-410 slice 12c — the owner's words for the errand playbook's variable. */
export const ERRAND_VARIABLE_WORDS: Readonly<Record<string, string>> = { asks_something: 'asks you something' };

/** D-410 slice 12e — the tenant's-request playbook's variables, read from a tenant's email in its case (§7.5, ruling 32):
 *  the repair's details the case asks for (`TENANT_REPAIR_DETAILS`: what is wrong, where, since when, when someone can
 *  get in); its kind, which names the owner's contractor for it; whether the home cannot go without it, which ranks the
 *  case at least Important and hands the repair to the owner at once; and the tenant saying it is done. A legal notice is
 *  rated as any email is: Critical. ⚠ Model-facing, and not yet read by any pass: part 2 measures them live before its
 *  pass reads them, as booking's were (five of them pulled a legal threat's rank down). */
export const TENANT_REQUEST_VARIABLES: readonly AiAutomationPlaybookVariable[] = [
  {
    name: 'repair', kind: 'text',
    description: 'what is wrong in the sender\'s home that needs fixing, in a few words; leave it out when they report'
      + ' nothing that needs fixing',
  },
  { name: 'repair_where', kind: 'text', description: 'where in the home it is: the room, or the fixture or appliance' },
  { name: 'repair_since', kind: 'text', description: 'since when it has been wrong, as the sender says it' },
  { name: 'repair_access', kind: 'text', description: 'when someone can get in to see to it, as the sender says it' },
  { name: 'repair_kind', kind: 'text', description: `the kind of repair, one of: ${TENANT_REPAIR_KINDS.join(', ')}` },
  {
    name: 'essential', kind: 'yes_no',
    description: 'true if the home is left without water, gas, heating, power or a lock that works; false otherwise',
  },
  { name: 'repair_done', kind: 'yes_no', description: 'true only if the sender says the repair is done, or no longer needed' },
  // D-410 slice 12e, its seventh part — a detail of the repair is kept as first read (its fifth part), unless the tenant
  // corrects it. ⚠ Model-facing: measured live before the case read it (`scripts/drives/d-410-tenant-request-measure.mjs`).
  {
    name: 'repair_corrects', kind: 'yes_no',
    description: 'true only if the sender says something they said before about the problem was wrong, and says what is'
      + ' right; false for an email that only adds to it or says it again',
  },
];

/** D-410 slice 12e — the owner's words for the tenant's-request playbook's variables. */
export const TENANT_REQUEST_VARIABLE_WORDS: Readonly<Record<string, string>> = {
  ...TENANT_REPAIR_DETAIL_WORDS, repair_kind: 'kind of repair', essential: 'the home cannot go without it',
  repair_done: 'they say it is done', repair_corrects: 'they correct what they said',
};

/** D-410 slice 12e, its fourth part — what a tenant's email in their rent's case is read for (ruling 34's "Yes, asking me
 *  first"): that they say they paid, that they ask for time, and that they push back. Each is the owner's: Rental Book
 *  knows of a payment only once the owner records it, and Recued records none and gives no time. Named apart from
 *  getting paid's, whose words name an invoice. ⚠ Model-facing: measured live before any pass read them
 *  (`scripts/drives/d-410-rent-reply-measure.mjs`, 2026-12-13); a tenant who says they paid is read as disputing too,
 *  so the case reads saying they paid first (`stepRentCase`). Its sixth part — and a repair they report in it, read as
 *  a tenant's request reads one, under its names and words: what is wrong, and whether the home is left without water,
 *  gas, heating, power or a lock that works (ruling 36: the repair is the owner's, and one the home cannot go without
 *  raises the case). ⚠ Model-facing: measured live before the case read them (the same drive, 2026-12-14). */
export const RENT_VARIABLES: readonly AiAutomationPlaybookVariable[] = [
  { name: 'says_rent_paid', kind: 'yes_no', description: 'true only if the sender says they have already paid the rent' },
  {
    name: 'asks_for_time', kind: 'yes_no',
    description: 'true if the sender asks for more time to pay, says they will pay later or on a given day, or says they'
      + ' cannot pay yet; false otherwise',
  },
  {
    name: 'disputes_rent', kind: 'yes_no',
    description: 'true if the sender disputes the rent or what their statement shows, says they do not owe it, or asks not'
      + ' to be reminded about it; false otherwise',
  },
  ...TENANT_REQUEST_VARIABLES.filter((variable) => variable.name === 'repair' || variable.name === 'essential'),
];

/** D-410 slice 12e, its fourth part — the owner's words for the rent playbook's variables; its sixth part, a repair's
 *  as a tenant's request says them. */
export const RENT_VARIABLE_WORDS: Readonly<Record<string, string>> = {
  says_rent_paid: 'says they paid the rent', asks_for_time: 'asks for time to pay', disputes_rent: 'disputes the rent',
  repair: TENANT_REQUEST_VARIABLE_WORDS.repair!, essential: TENANT_REQUEST_VARIABLE_WORDS.essential!,
};

/** D-410 slice 12e, its third part — what a contractor's answer is read for (ruling 34), by a pass of its own over an
 *  email in the thread of Recued's email asking them for a day: the day they will come, worked out from their email's
 *  date as getting paid's promised date is; the time they give on it; whether they cannot do it; whether they ask the
 *  reader something (errand's own words, measured there); and whether they name what it costs. A day with no cost and
 *  nothing asked is told to the tenant on its own once learned; one with either asks the owner every time. These are no
 *  playbook's: a case keeps the visit its step made of them (`TenantVisit`), never the readings. ⚠ Model-facing: measured
 *  live before any pass read them (`scripts/drives/d-410-contractor-reply-measure.mjs`, 2026-12-13); the day is kept only
 *  as `tenantVisitFromRead` checks it. */
export const CONTRACTOR_REPLY_VARIABLES: readonly AiAutomationPlaybookVariable[] = [
  {
    name: 'visit_date', kind: 'text',
    description: 'the day the sender says they will come, as YYYY-MM-DD, worked out from the date of their email; empty if'
      + ' they give no day, or offer more than one for the reader to choose from',
  },
  {
    name: 'visit_time', kind: 'text',
    description: 'the time the sender says they will come that day, as HH:MM on a 24-hour clock, or two such times joined by'
      + ' a hyphen for a window they give (09:00-11:00); empty if they give no time',
  },
  { name: 'declines', kind: 'yes_no', description: 'true only if the sender says they cannot or will not do the job' },
  {
    name: 'asks_something', kind: 'yes_no',
    description: 'true only if the sender asks the reader to reply, confirm, choose or send them something; false for an'
      + ' email that only tells them something',
  },
  {
    name: 'names_cost', kind: 'yes_no',
    description: 'true if the sender says what the job will cost, or names a price, a charge or a fee for it',
  },
];

/** D-410 slice 12e, its ninth part — what a contractor's new email is read for: their answer's variables, and whether it
 *  is about something other than the repair Recued asked them about, which its pass is given (`repair.read`: the home,
 *  and what is wrong and where, in the words Recued's email to them gave, `aiAutomationContractorRepairRead`). Joined to
 *  the repair by their address alone, it may be another job's: a day it gives would be booked for this one, and a job it
 *  turns down given back. ⚠ Model-facing: measured live before any pass read it
 *  (`scripts/drives/d-410-contractor-reply-measure.mjs`, 2026-12-14). */
export const CONTRACTOR_NEW_EMAIL_VARIABLES: readonly AiAutomationPlaybookVariable[] = [
  ...CONTRACTOR_REPLY_VARIABLES,
  {
    name: 'other_job', kind: 'yes_no',
    description: 'true only if the email is about something other than the repair in repair.read: a job at another home or'
      + ' address, another repair, or no job at all (a newsletter, their opening hours); false if it is about that repair,'
      + ' or does not say which job it is about',
  },
];

/** Every playbook's variables, in the order a case's header shows them, with the owner's words for each. A case that
 *  switched playbooks keeps what was read under the first (§7.4), so its header shows both: each variable's name and
 *  words are its own. One two playbooks read alike (a rent case reads a repair as a tenant's request does, D-410 slice
 *  12e's sixth part) is one row, the first's. */
const READ_ROWS: ReadonlyArray<{ readonly variable: AiAutomationPlaybookVariable; readonly words: string }> = [
  ...[...SUPPORT_VARIABLES, ...SUPPORT_DRAFT_VARIABLES].map((variable) => ({ variable, words: SUPPORT_VARIABLE_WORDS[variable.name]! })),
  ...SALES_VARIABLES.map((variable) => ({ variable, words: SALES_VARIABLE_WORDS[variable.name]! })),
  ...BOOKING_VARIABLES.map((variable) => ({ variable, words: BOOKING_VARIABLE_WORDS[variable.name]! })),
  ...OUTREACH_VARIABLES.map((variable) => ({ variable, words: OUTREACH_VARIABLE_WORDS[variable.name]! })),
  ...GETTING_PAID_VARIABLES.map((variable) => ({ variable, words: GETTING_PAID_VARIABLE_WORDS[variable.name]! })),
  ...ERRAND_VARIABLES.map((variable) => ({ variable, words: ERRAND_VARIABLE_WORDS[variable.name]! })),
  ...TENANT_REQUEST_VARIABLES.map((variable) => ({ variable, words: TENANT_REQUEST_VARIABLE_WORDS[variable.name]! })),
  ...RENT_VARIABLES.map((variable) => ({ variable, words: RENT_VARIABLE_WORDS[variable.name]! })),
].filter((row, index, rows) => rows.findIndex((other) => other.variable.name === row.variable.name) === index);

/** The owner's words for any playbook's variable, for a case's notice. */
export const AI_AUTOMATION_VARIABLE_WORDS: Readonly<Record<string, string>> =
  Object.fromEntries(READ_ROWS.map((row) => [row.variable.name, row.words]));

/** D-410 part 5a — each playbook's variables, as its pass reads them from a customer's email (§7.2, §7.3). */
export const AI_AUTOMATION_PLAYBOOK_VARIABLES: Readonly<Record<AiAutomationPlaybookId, readonly AiAutomationPlaybookVariable[]>> = {
  support: SUPPORT_VARIABLES,
  sales: SALES_VARIABLES,
  booking: BOOKING_VARIABLES,
  // D-410 part 5d — an order's case reads no message: its facts are the order's and the processor's.
  order: [],
  // D-410 slice 12a — an outreach case reads one thing of a reply before it moves on: whether its person asks to stop.
  outreach: OUTREACH_VARIABLES,
  // D-410 slice 12b — an invoice's case reads what its client says of paying: a date, that they paid, or a dispute.
  getting_paid: GETTING_PAID_VARIABLES,
  // D-410 slice 12c — an errand's case reads one thing of a company's email: whether it asks the owner something.
  errand: ERRAND_VARIABLES,
  // D-410 slice 12d — a store order's case reads no message: its facts are its store's, read by a sweep (ruling 31).
  store_order: [],
  // D-410 slice 12g — a comment's case reads only its rating: its turn answers what the comment says, and every reply
  // asks the owner (ruling 35).
  comment: [],
  // D-410 slice 12e — a tenant's request reads its repair's details, its kind, whether the home can go without it, and
  // the tenant saying it is done (ruling 32).
  tenant_request: TENANT_REQUEST_VARIABLES,
  // D-410 slice 12e, its fourth part — a rent case reads what its tenant says of paying: that they paid, that they ask
  // for time, or that they push back (ruling 34).
  rent: RENT_VARIABLES,
  // Ruling 32. No ranking, placement or extracted candidate attributes.
  hiring: [],
};

/** D-410 part 5a — a lead's line, as its notice reads it (§7.3): what was read of the lead, in the lead's order ("oak
 *  desks, 20 units, by March, about $5k"). Empty when nothing was. */
export const aiAutomationLeadLine = (variables: Readonly<Record<string, string | boolean>>): string =>
  SALES_LEAD_VARIABLES.map((name) => variables[name])
    .filter((value): value is string => typeof value === 'string' && value.trim() !== '')
    // One read as a sentence ends in the line's own full stop.
    .map((value) => value.trim().replace(/[\s.]+$/u, ''))
    .join(', ');

/** 2026-12-24 — what an automation set to one job leaves alone (§7.4): mail nobody waits on, marked as a list's or a bulk
 *  sender's, or from an address no person reads. A person's own email is always worked. */
const LEAVES_ALONE = ' A newsletter or a receipt with nothing to answer is closed without a reply, unless it matters more.';

/** D-410 part 5a, step 3 — the owner's words for each pick of the playbook an automation's cases follow (§7.4), as the
 *  switch-on form, its line on the Automation page and its What it does say them: its name in a list, and what it
 *  does. */
export const AI_AUTOMATION_PLAYBOOK_PICK_WORDS: Readonly<Record<AiAutomationPlaybookPick, {
  readonly label: string;
  readonly does: string;
}>> = {
  support: {
    label: 'Support',
    does: `Each case is support: a problem with something, a bill, a refund, or how to use something.${LEAVES_ALONE}`,
  },
  sales: {
    label: 'Sales',
    does: `Each case is sales: buying, prices or a quote.${LEAVES_ALONE}`,
  },
  booking: {
    label: 'Booking',
    does: 'Each case is a booking: a time to book, move or cancel, at one of your free times. Its grid decides when it books'
      + ` on its own.${LEAVES_ALONE}`,
  },
  per_case: {
    label: 'Both: its AI picks for each email',
    does: 'Its AI decides for each email whether it is support or sales. One with nothing to answer, such as a receipt'
      + ' or a newsletter, is closed without a reply, unless it matters more.',
  },
};

/** D-410 part 5c, step 2b — what picking per case does once it books somewhere: booking is one of the places. */
export const AI_AUTOMATION_PER_CASE_BOOKING_DOES = 'Its AI decides for each email whether it is support, sales or a booking:'
  + ' an appointment to book, move or cancel. One with nothing to answer, such as a receipt or a newsletter, is closed'
  + ' without a reply, unless it matters more.';

/** What an automation's pick does, as its line and its What it does say it: picking per case where it books, with
 *  booking among the places. */
export const aiAutomationPickDoes = (settings: Pick<DishAiAutomation, 'playbook' | 'booking' | 'hiring'>): string => {
  const pick = aiAutomationPlaybookPickOf(settings);
  if (settings.hiring) {
    switch (pick) {
      case 'support': return 'Email from other senders goes to support.';
      case 'sales': return 'Email from other senders goes to sales.';
      case 'booking': return 'For other senders, it handles bookings, moves and cancellations under your grid.';
      case 'per_case': return 'For other senders, it chooses ' + (settings.booking ? 'support, sales or booking.' : 'support or sales.')
        + ' Candidate emails always stay open until answered.';
    }
  }
  return pick === 'per_case' && settings.booking !== undefined ? AI_AUTOMATION_PER_CASE_BOOKING_DOES
    : AI_AUTOMATION_PLAYBOOK_PICK_WORDS[pick].does;
};

/** D-410 part 5a, step 3 — each reading a lead can need (§7.3), in the owner's words as a sentence says it: the "A lead
 *  needs" boxes on the switch-on form and on its line, capitalised, and its What it does. A case's header labels its
 *  readings (`SALES_VARIABLE_WORDS`), where "By when" reads well and "has read by when" would not. */
export const SALES_LEAD_NEED_WORDS: Readonly<Record<SalesLeadVariable, string>> = {
  need: 'what they want', scope: 'how many or how much', timeframe: 'when they want it', budget: 'their budget',
};

/** D-410 part 5a, step 3 — what a lead needs, in the lead's order: "what they want and how many or how much". */
export const aiAutomationLeadNeedsWords = (required: readonly SalesLeadVariable[]): string => {
  const words = SALES_LEAD_VARIABLES.filter((name) => required.includes(name)).map((name) => SALES_LEAD_NEED_WORDS[name]);
  return words.length <= 1 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)!}`;
};

/** D-410 slice 4b — what a case's automation has read in it (§7.1, §17.2), as its header shows it: each variable the
 *  playbooks read, in their order, the newest value read. A yes-or-no reading is Yes or No; a text reading left empty,
 *  a value of the wrong kind, or a name no playbook reads, is not shown. */
export const aiAutomationReadRows = (
  variables: Readonly<Record<string, string | boolean>>,
): Array<{ readonly label: string; readonly value: string }> => {
  const rows: Array<{ readonly label: string; readonly value: string }> = [];
  for (const { variable, words } of READ_ROWS) {
    if (words === undefined || !Object.hasOwn(variables, variable.name)) continue;
    const value = variables[variable.name];
    const label = `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
    if (variable.kind === 'yes_no' && typeof value === 'boolean') rows.push({ label, value: value ? 'Yes' : 'No' });
    if (variable.kind === 'text' && typeof value === 'string' && value.trim() !== '') rows.push({ label, value: value.trim() });
  }
  return rows;
};

/** The support playbook's states (§7.2). `needs_info` is the case waiting on the customer, after a reply went out. */
export const SUPPORT_STATES = ['open', 'needs_info', 'resolved', 'escalated'] as const;
export type SupportState = typeof SUPPORT_STATES[number];
export const isSupportState = (value: unknown): value is SupportState =>
  (SUPPORT_STATES as readonly unknown[]).includes(value);

/** §7.2's numbers (*recommended*): a reminder 2 days into a wait, and a close after 7; a case whose fix went out is
 *  resolved after 7 quiet days, counted apart as closed without a confirmation. */
export interface SupportTiming {
  readonly remind_after_ms: number;
  readonly close_after_ms: number;
}
export const SUPPORT_TIMING: SupportTiming = {
  remind_after_ms: 2 * 24 * 60 * 60_000,
  close_after_ms: 7 * 24 * 60 * 60_000,
};

/** A case reopened this often is escalated (§7.2: "when the case has reopened twice"). */
export const SUPPORT_REOPENS_ESCALATE = 2;
/** A refusal of how much may be corrected this often in a case; the next surfaces it and hands it over (ruling 12). */
export const AI_AUTOMATION_HOW_MUCH_CORRECTIONS = 1;

/** D-410 part 5a — the sales playbook's states (§7.3): asking, until every required variable of the lead is in;
 *  qualified, a lead; escalated, handed over on terms the owner's notes do not offer or on a no (ruling 12). */
export const SALES_STATES = ['inquiring', 'qualified', 'escalated'] as const;
export type SalesState = typeof SALES_STATES[number];
export const isSalesState = (value: unknown): value is SalesState =>
  (SALES_STATES as readonly unknown[]).includes(value);

/** §7.3's number (*recommended*): a sales case closes after 30 quiet days, neither side having written. */
export interface SalesTiming {
  readonly quiet_close_after_ms: number;
}
export const SALES_TIMING: SalesTiming = { quiet_close_after_ms: 30 * 24 * 60 * 60_000 };

/** D-410 part 5c — the booking playbook's states (§7.5): asking for a time, booked, moved or cancelled (each by Make a
 *  booking through the grid), the person did not come, done; escalated, handed over on a no (ruling 12). Part 5c's
 *  second step enters only asking and escalated: a booking made, moved or cancelled comes with its third (the turn
 *  books), and a no-show with the vendor's own word of one. */
export const BOOKING_STATES = ['requested', 'booked', 'moved', 'cancelled', 'no_show', 'done', 'escalated'] as const;
export type BookingState = typeof BOOKING_STATES[number];
export const isBookingState = (value: unknown): value is BookingState =>
  (BOOKING_STATES as readonly unknown[]).includes(value);

/** Booking's number (*recommended*, as sales'): a booking case closes after 30 quiet days, neither side having written. */
export interface BookingTiming {
  readonly quiet_close_after_ms: number;
}
export const BOOKING_TIMING: BookingTiming = { quiet_close_after_ms: 30 * 24 * 60 * 60_000 };

/** D-410 part 5d — an order's states, for a paid document (§7.5, §7.6): paid, only from the processor's event, as the
 *  case opens; its document made; delivered (closed); cancelled, refunded or disputed, each surfaced; escalated, handed
 *  over on a no (ruling 12). */
export const ORDER_STATES = ['paid', 'made', 'delivered', 'cancelled', 'refunded', 'disputed', 'escalated'] as const;
export type OrderState = typeof ORDER_STATES[number];
export const isOrderState = (value: unknown): value is OrderState => (ORDER_STATES as readonly unknown[]).includes(value);

/** D-410 part 5d — what happened to an order, as D-200's runs and the processor tell its case. */
export const ORDER_FACTS = ['made', 'not_made', 'delivered', 'delivery_failed', 'cancelled', 'refunded', 'disputed'] as const;
export type OrderFact = typeof ORDER_FACTS[number];

/** D-410 slice 12b — what an invoice's book says of it, as its getting-paid case steps on it: settled, credited, or
 *  carried to a later invoice, each of which closes the case; or its due date moved. */
export const INVOICE_FACTS = ['settled', 'credited', 'carried_forward', 'due_moved'] as const;
export type InvoiceFact = typeof INVOICE_FACTS[number];

/** D-410 slice 12a — the outreach playbook's states (§7.5): waiting on its person, one follow-up at a time; replied, in a
 *  case the owner holds (one they do not hold moves to support or sales on the reply, ruling 29); stopped, its person
 *  asked not to be written to again; no answer after its last follow-up; escalated, handed over on a no (ruling 12). */
/** D-410 slice 12a, part 4 — `ended`: the owner ended the follow-ups (wrote in the thread, cancelled the watch or took it
 *  back, turned the follow-ups off) or the message bounced; distinct from `no_answer`, which the follow-ups came to. */
export const OUTREACH_STATES = ['waiting', 'replied', 'stopped', 'no_answer', 'escalated', 'ended'] as const;
export type OutreachState = typeof OUTREACH_STATES[number];
export const isOutreachState = (value: unknown): value is OutreachState =>
  (OUTREACH_STATES as readonly unknown[]).includes(value);

/** §7.5's numbers (*recommended*): a follow-up 3 days after the last message to them, at most 2; no answer 3 days after
 *  the last closes the case. */
export interface OutreachTiming {
  readonly follow_up_after_ms: number;
  readonly follow_ups: number;
}
export const OUTREACH_TIMING: OutreachTiming = { follow_up_after_ms: 3 * 24 * 60 * 60_000, follow_ups: 2 };

/** D-410 slice 12b — the getting-paid playbook's states (§7.5): `sent`, before its due date; `due`, reminding its client;
 *  `promised`, waiting to a date they promised; `says_paid` and `disputed`, the owner's (they say they paid, or they
 *  push back); `overdue`, still unpaid a week after its last reminder, the owner's too; `paid`, `credited` and
 *  `carried_forward`, closed as its book says; `escalated`, handed over on a no (ruling 12). */
export const GETTING_PAID_STATES = [
  'sent', 'due', 'promised', 'says_paid', 'disputed', 'overdue', 'paid', 'credited', 'carried_forward', 'escalated',
] as const;
export type GettingPaidState = typeof GETTING_PAID_STATES[number];
export const isGettingPaidState = (value: unknown): value is GettingPaidState =>
  (GETTING_PAID_STATES as readonly unknown[]).includes(value);

/** §7.5's numbers (*recommended*): a reminder on the due date, then one every 7 days, 3 in all, each at 9:00 where the
 *  owner is; overdue 7 days after the last. A date promised more than 30 days ahead is told to the owner. */
export interface GettingPaidTiming {
  readonly reminders: number;
  readonly every_ms: number;
  readonly remind_hour: number;
  readonly promise_told_after_ms: number;
}
export const GETTING_PAID_TIMING: GettingPaidTiming = {
  reminders: 3, every_ms: 7 * 24 * 60 * 60_000, remind_hour: 9, promise_told_after_ms: 30 * 24 * 60 * 60_000,
};

/** D-410 slice 12c — what an errand case is about (§7.5, ruling 30): a bill to pay, or a renewal (or a trial's end) to
 *  decide, as the Bills and Subscriptions packs make each a commitment from the owner's mail. */
export const AI_AUTOMATION_ERRAND_KINDS = ['bill', 'renewal'] as const;
export type AiAutomationErrandKind = typeof AI_AUTOMATION_ERRAND_KINDS[number];
export const isAiAutomationErrandKind = (value: unknown): value is AiAutomationErrandKind =>
  (AI_AUTOMATION_ERRAND_KINDS as readonly unknown[]).includes(value);

/** D-410 slice 12c — the errand playbook's states (§7.5, ruling 30): `noted`, waiting for its time; `asked`, the owner's
 *  ask is open (Keep it or Cancel it; whether they paid it); `unpaid`, a bill the owner has not paid yet, asked again
 *  later; `cancelling`, a renewal the owner chose to cancel, waiting for the company's confirmation; closed `kept`,
 *  `paid` or `cancelled` (the company confirmed it); `lapsed`, its date came; `ended`, its commitment closed or deleted
 *  elsewhere, which says no more than that; `escalated`, handed over on a no (ruling 12). */
export const ERRAND_STATES = [
  'noted', 'asked', 'unpaid', 'cancelling', 'kept', 'paid', 'cancelled', 'lapsed', 'ended', 'escalated',
] as const;
export type ErrandState = typeof ERRAND_STATES[number];
export const isErrandState = (value: unknown): value is ErrandState => (ERRAND_STATES as readonly unknown[]).includes(value);

/** Ruling 30's numbers (*recommended*): a renewal asked 7 days before it, a bill the day after its due date, each at
 *  9:00 where the owner is; a bill not paid yet asked again 7 days after, 3 asks before it is left to the owner. */
export interface ErrandTiming {
  readonly ask_before_days: number;
  readonly check_after_days: number;
  readonly ask_hour: number;
  readonly again_after_ms: number;
  readonly asks: number;
}
export const ERRAND_TIMING: ErrandTiming = {
  ask_before_days: 7, check_after_days: 1, ask_hour: 9, again_after_ms: 7 * 24 * 60 * 60_000, asks: 3,
};

/** D-410 slice 12c — what its store says of an errand case's commitment: marked done, cancelled, expired (its date
 *  came) or deleted, or its date moved. */
export const ERRAND_COMMITMENT_FACTS = ['done', 'cancelled', 'expired', 'deleted', 'moved'] as const;
export type ErrandCommitmentFact = typeof ERRAND_COMMITMENT_FACTS[number];

/** D-410 slice 12c — the owner's answers to an errand's ask (ruling 30): a renewal's Keep it or Cancel it, a bill's Paid
 *  or Not yet. */
export const AI_AUTOMATION_ERRAND_ANSWERS = { renewal: ['keep', 'cancel'], bill: ['paid', 'not_yet'] } as const;
export type AiAutomationErrandAnswer = typeof AI_AUTOMATION_ERRAND_ANSWERS[AiAutomationErrandKind][number];
export const isAiAutomationErrandAnswer = (value: unknown): value is AiAutomationErrandAnswer =>
  Object.values(AI_AUTOMATION_ERRAND_ANSWERS).some((answers) => (answers as readonly unknown[]).includes(value));

/** What every case keeps, whatever its playbook. */
interface AiAutomationCaseLifeBase {
  /** §7.1 close: the automation stops; the next message reopens the case. */
  readonly closed: boolean;
  /** §7.1 hand over (ruling 12): the AI only drafts, and the owner sends, until the owner hands the case back. A case
   *  that closes and reopens stays handed over. */
  readonly handed_over: boolean;
  /** D-410 slice 10 — the owner took the case over (ruling 15), where a no only handed it over (ruling 12): what waits
   *  in it for its time is withdrawn, where in a case a no handed over it asks, since a no hands a case over without
   *  withdrawing what it asked (§7, §4.1). Dropped when the owner hands the case back. */
  readonly taken_over?: true;
  /** How often the case reopened after closing. */
  readonly reopened: number;
  /** Refusals of how much the turn corrected. */
  readonly corrections?: number;
}

/** Where a support case stands (§7.2). */
export interface SupportCaseLife extends AiAutomationCaseLifeBase {
  readonly playbook: 'support';
  readonly state: SupportState;
  /** A reply went out and the case waits on the customer, since then. */
  readonly waiting_since?: number;
  /** The reminder of this wait was made. */
  readonly reminded?: boolean;
  /** Slice 4a — the reminder of this wait went out: a wait gets one (§7.2). */
  readonly reminder_sent?: boolean;
  /** A reply that offered a fix went out (§7.2: resolved 7 quiet days after a fix was sent). */
  readonly fix_sent?: boolean;
  /** Closed as resolved without the customer's confirmation: the digest lists these apart (§7.2). */
  readonly resolved_unconfirmed?: boolean;
  /** Part 5a — a support case reads no lead: sales' fields are never set on it, and read as nothing on any case. */
  readonly read_checked?: undefined;
  readonly qualified_at?: undefined;
  readonly quiet_since?: undefined;
  readonly lead?: undefined;
  readonly lead_task_id?: undefined;
  readonly lead_record?: undefined;
  readonly lead_run?: undefined;
  /** Part 5c, step 3b — nor a booking. */
  readonly booking?: undefined;
  readonly booking_run?: undefined;
}

/** D-410 part 5a — where a sales case stands (§7.3). */
export interface SalesCaseLife extends AiAutomationCaseLifeBase {
  readonly playbook: 'sales';
  readonly state: SalesState;
  /** The lead's variables read so far from mail that passed its sender check, each once: only those count toward
   *  `qualified` (§3.3). A reading from mail that did not pass is shown, and counts for nothing. */
  readonly read_checked?: readonly SalesLeadVariable[];
  /** When the case became a lead. Kept through an escalation, so a case handed back is a lead again. Part 5b — set
   *  once, on or off the listed terms, when its ask goes; and kept after the owner's "Not a lead", so it is not asked
   *  again in this case. */
  readonly qualified_at?: number;
  /** D-410 part 5b — the owner's answer to the lead's ask (§7.3): made (a task in Recued, new or the person's open one),
   *  or not a lead. Absent while the ask waits, and before the case was a lead. */
  readonly lead?: AiAutomationLeadAnswer;
  /** The task the lead is, once made: the person's own, made from this case or joined from another (§2). */
  readonly lead_task_id?: string;
  /** D-410 part 5b, step 2 — the lead in the owner's CRM, once made: the create it went through (its operation id,
   *  `AI_AUTOMATION_LEAD_CRMS`) and the record's id there, made from this case or found from another of the person's. */
  readonly lead_record?: AiAutomationLeadRecord;
  /** D-410 part 5b, step 2 — the owner's run that makes it in the CRM, while the record's id is not known: the gate holds
   *  it for the owner's yes, or the id could not be read from what the CRM returned. */
  readonly lead_run?: AiAutomationLeadRun;
  /** When either side last wrote: the case closes 30 days after (§7.3). */
  readonly quiet_since?: number;
  /** A sales case waits on no reminder and offers no fix: support's fields are never set on it, so a reader of any
   *  case's wait finds none in a sales case, and a case moved out of support leaves its wait behind. */
  readonly waiting_since?: undefined;
  readonly reminded?: undefined;
  readonly reminder_sent?: undefined;
  readonly fix_sent?: undefined;
  readonly resolved_unconfirmed?: undefined;
  /** Part 5c, step 3b — nor a booking. */
  readonly booking?: undefined;
  readonly booking_run?: undefined;
}

/** D-410 part 5c, step 3b — a booking call of a case that its app's gate held for the owner's own word (the owner's
 *  or its pack's "ask every time" for the app's op), by the run it waits in: the case learns what the app answered
 *  when the run settles. */
export interface AiAutomationBookingRun {
  readonly run_id: string;
  readonly action: AiAutomationBookAction;
  readonly app: AiAutomationBookingKept['app'];
  /** The start asked for, for a booking made or moved. */
  readonly start?: number;
}

/** D-410 part 5c — where a booking case stands (§7.5). */
export interface BookingCaseLife extends AiAutomationCaseLifeBase {
  readonly playbook: 'booking';
  readonly state: BookingState;
  /** When either side last wrote: the case closes 30 days after. */
  readonly quiet_since?: number;
  /** Step 3b — the booking the case keeps, as its app answered: made, then moved; gone once cancelled. */
  readonly booking?: AiAutomationBookingKept;
  /** Step 3b — its booking call held at its app's gate, while it waits. */
  readonly booking_run?: AiAutomationBookingRun;
  /** A booking case reads no lead and waits on no reminder: sales' and support's fields are never set on it. */
  readonly read_checked?: undefined;
  readonly qualified_at?: undefined;
  readonly lead?: undefined;
  readonly lead_task_id?: undefined;
  readonly lead_record?: undefined;
  readonly lead_run?: undefined;
  readonly waiting_since?: undefined;
  readonly reminded?: undefined;
  readonly reminder_sent?: undefined;
  readonly fix_sent?: undefined;
  readonly resolved_unconfirmed?: undefined;
}

/** D-410 §12f. The only record a hiring case needs beyond its thread is its own interview. */
export interface HiringCaseLife extends Omit<BookingCaseLife, 'playbook'> {
  readonly playbook: 'hiring';
  readonly tracker: HiringTracker;
}

/** D-410 part 5d — where an order's case stands (§7.6). Opened by the payment, not by a message: it reads no mail and
 *  waits on no timer. */
export interface OrderCaseLife extends AiAutomationCaseLifeBase {
  readonly playbook: 'order';
  readonly state: OrderState;
  /** The order the case is about (`ord:<offer>:<submission>`). */
  readonly order_key: string;
  /** The document made for it: the hash the order pins, once generation attached it. */
  readonly artifact_hash?: string;
  /** D-410 slice 11 — the AI's draft in the document its case's run made, read for a placeholder: its send is decided on
   *  it. None for the document the order holds (one made another way, or before): its draft was not checked, so its
   *  send asks every time. */
  readonly draft?: AiAutomationOrderDraft;
  /** D-410 ruling 33 — the dispute of its payment told to it, by its processor's id: one read again moves nothing. */
  readonly dispute_id?: string;
  /** An order's case reads no lead, waits on no reminder and keeps no booking: the other playbooks' fields are never
   *  set on it, so a reader of any case's finds none in it. */
  readonly quiet_since?: undefined;
  readonly read_checked?: undefined;
  readonly qualified_at?: undefined;
  readonly lead?: undefined;
  readonly lead_task_id?: undefined;
  readonly lead_record?: undefined;
  readonly lead_run?: undefined;
  readonly waiting_since?: undefined;
  readonly reminded?: undefined;
  readonly reminder_sent?: undefined;
  readonly fix_sent?: undefined;
  readonly resolved_unconfirmed?: undefined;
  readonly booking?: undefined;
  readonly booking_run?: undefined;
}

/** D-410 slice 12a — where an outreach case stands (§7.5): the owner's watched message it follows up (ruling 29), how many
 *  follow-ups went, and since when it waits on its person. */
export interface OutreachCaseLife extends AiAutomationCaseLifeBase {
  readonly playbook: 'outreach';
  readonly state: OutreachState;
  /** The owner's watch (D-408) the case follows up: the message, its thread and whom it waits for are the watch's. */
  readonly watch_id: string;
  /** The last message to them went then: the owner's own, then each follow-up. */
  readonly waiting_since: number;
  /** Follow-ups sent, at most `OUTREACH_TIMING.follow_ups`. */
  readonly follow_ups: number;
  /** This wait's follow-up was asked of the case's turn. */
  readonly reminded?: boolean;
  /** An outreach case keeps none of the other playbooks' fields. */
  readonly reminder_sent?: undefined;
  readonly fix_sent?: undefined;
  readonly resolved_unconfirmed?: undefined;
  readonly quiet_since?: undefined;
  readonly read_checked?: undefined;
  readonly qualified_at?: undefined;
  readonly lead?: undefined;
  readonly lead_task_id?: undefined;
  readonly lead_record?: undefined;
  readonly lead_run?: undefined;
  readonly booking?: undefined;
  readonly booking_run?: undefined;
}

/** D-410 slice 12b — where a getting-paid case stands (§7.5): the invoice it is about, its reminders, and when it next
 *  acts. Opened on the invoice, not on a message (`newGettingPaidCaseLife`). */
export interface GettingPaidCaseLife extends AiAutomationCaseLifeBase {
  readonly playbook: 'getting_paid';
  readonly state: GettingPaidState;
  /** The invoice, in its book (`aiAutomationInvoiceKey`). */
  readonly invoice_key: string;
  /** Its due date, at the hour a reminder goes where the owner is. */
  readonly due_at: number;
  /** Reminders gone. */
  readonly reminders: number;
  /** How far its schedule went: the reminders asked or passed over, up to `GETTING_PAID_TIMING.reminders`; one more once
   *  it was found still unpaid after the last. */
  readonly slot: number;
  /** When it next acts: its next reminder, overdue after the last, or the day after a date its client promised. */
  readonly next_at: number;
  /** Its turn was asked for a reminder, and none went yet. */
  readonly reminded?: boolean;
  /** A getting-paid case keeps none of the other playbooks' fields. */
  readonly waiting_since?: undefined;
  readonly reminder_sent?: undefined;
  readonly fix_sent?: undefined;
  readonly resolved_unconfirmed?: undefined;
  readonly quiet_since?: undefined;
  readonly read_checked?: undefined;
  readonly qualified_at?: undefined;
  readonly lead?: undefined;
  readonly lead_task_id?: undefined;
  readonly lead_record?: undefined;
  readonly lead_run?: undefined;
  readonly booking?: undefined;
  readonly booking_run?: undefined;
}

/** D-410 slice 12c — where an errand case stands (§7.5, ruling 30): the commitment it is about, of which kind, its
 *  date, and when it next asks the owner. Opened on the commitment, not on a message (`newErrandCaseLife`). */
export interface ErrandCaseLife extends AiAutomationCaseLifeBase {
  readonly playbook: 'errand';
  readonly state: ErrandState;
  readonly kind: AiAutomationErrandKind;
  /** The commitment (`aiAutomationErrandKey`). */
  readonly commitment_key: string;
  /** Its date at the hour an ask goes where the owner is: a bill's due date, a renewal's. */
  readonly due_at: number;
  /** When it next asks: a renewal's ask, a bill's, or a bill's next after a Not yet. */
  readonly next_at: number;
  /** How often the owner was asked. */
  readonly asks: number;
  /** An errand case keeps none of the other playbooks' fields. */
  readonly waiting_since?: undefined;
  readonly reminded?: undefined;
  readonly reminder_sent?: undefined;
  readonly fix_sent?: undefined;
  readonly resolved_unconfirmed?: undefined;
  readonly quiet_since?: undefined;
  readonly read_checked?: undefined;
  readonly qualified_at?: undefined;
  readonly lead?: undefined;
  readonly lead_task_id?: undefined;
  readonly lead_record?: undefined;
  readonly lead_run?: undefined;
  readonly booking?: undefined;
  readonly booking_run?: undefined;
}

/** D-410 slice 12g — a comment's case's states (§7.5; ruling 35): open, a comment waiting for an answer; answered, once
 *  a reply went under it, its automation's (the owner approving it) or the owner's own, made at YouTube; escalated, the
 *  owner's to answer, after a no. A new comment opens an answered case again. */
export const COMMENT_STATES = ['open', 'answered', 'escalated'] as const;
export type CommentState = typeof COMMENT_STATES[number];
export const isCommentState = (value: unknown): value is CommentState => (COMMENT_STATES as readonly unknown[]).includes(value);

/** D-410 slice 12g — a comment's case's number (*recommended*, as a sales case's): nobody writing in its thread for 30
 *  days closes it, and the next comment opens it again. */
export interface CommentTiming {
  readonly quiet_close_after_ms: number;
}
export const COMMENT_TIMING: CommentTiming = { quiet_close_after_ms: 30 * 24 * 60 * 60_000 };

/** D-410 slice 12g — where a comment's case stands (ruling 35): its channel's connection and its thread, as the case's key
 *  names them, the video it is under, the commenter whose comment opened it (its sender), and how far reads have told it
 *  of its thread (`CommentReadMark`, moved by `readCommentThread`). Opened by a read of the channel, never by an email
 *  (`newCommentCaseLife`). */
export interface CommentCaseLife extends AiAutomationCaseLifeBase, CommentReadMark {
  readonly playbook: 'comment';
  readonly state: CommentState;
  /** Every takeover or answer by the owner invalidates earlier approvals, even after a hand-back. */
  readonly reply_revision?: number;
  /** The channel's connection, by its name. */
  readonly connection: string;
  /** The YouTube channel that owned the thread at intake. Older cases have only the connection name. */
  readonly youtube_channel_id?: string;
  /** Present only on Discord. The thread starts at the first message admitted from this channel. */
  readonly discord?: DiscordCommentChannel;
  /** YouTube top comment or Discord root message. */
  readonly thread_id: string;
  readonly video_id?: string;
  /** That video's title, read after the case opens: "Can I freeze it?" does not say what. Absent: not read. */
  readonly video_title?: string;
  /** The commenter whose comment opened the case: its sender. */
  readonly author: CommentAuthor;
  /** When its thread last moved: a comment, or a reply under it. */
  readonly quiet_since?: number;
  /** A comment's case keeps none of the other playbooks' fields. */
  readonly waiting_since?: undefined;
  readonly reminded?: undefined;
  readonly reminder_sent?: undefined;
  readonly fix_sent?: undefined;
  readonly resolved_unconfirmed?: undefined;
  readonly read_checked?: undefined;
  readonly qualified_at?: undefined;
  readonly lead?: undefined;
  readonly lead_task_id?: undefined;
  readonly lead_record?: undefined;
  readonly lead_run?: undefined;
  readonly booking?: undefined;
  readonly booking_run?: undefined;
}

/** D-410 slice 12d — a store order's states (§7.5; ruling 31): paid and not sent; sent; delivered, cancelled or refunded,
 *  each ending it. A dispute is kept beside its state (`dispute`): a chargeback can come at any of them, after delivery
 *  most of all. */
export const STORE_ORDER_STATES = ['paid', 'fulfilled', 'delivered', 'cancelled', 'refunded'] as const;
export type StoreOrderState = typeof STORE_ORDER_STATES[number];
export const isStoreOrderState = (value: unknown): value is StoreOrderState =>
  (STORE_ORDER_STATES as readonly unknown[]).includes(value);

/** D-410 slice 12d — where a store order's case stands (ruling 31): its store and its order, as the case's key names
 *  them, the order's name, when it was paid, and its open dispute. Opened by a read that finds the order paid, never by
 *  a message (`newStoreOrderCaseLife`), and moved by reads alone: it reads no mail and waits on no timer. */
export interface StoreOrderCaseLife extends AiAutomationCaseLifeBase {
  readonly playbook: 'store_order';
  readonly state: StoreOrderState;
  /** The store's connection, by its name. */
  readonly connection: string;
  /** The order's id at the store. */
  readonly order_id: string;
  /** Its name there, as the owner knows it ("#1052"). */
  readonly name: string;
  /** When it was paid: as its store says, else when a read first found it paid. */
  readonly paid_at: number;
  /** D-410 slice 12d, its second part — when a read first found it sent: its case stops following it
   *  `STORE_ORDER_FOLLOW_SENT_DAYS` later with no delivery read. */
  readonly sent_at?: number;
  /** The one late reminder was sent or skipped because the store said there was nothing left to send. */
  readonly late_told?: true;
  /** Its payment's open dispute, as the last read said. */
  readonly dispute?: StoreOrderDispute;
  /** A store order's case keeps none of the other playbooks' fields. */
  readonly waiting_since?: undefined;
  readonly reminded?: undefined;
  readonly reminder_sent?: undefined;
  readonly fix_sent?: undefined;
  readonly resolved_unconfirmed?: undefined;
  readonly quiet_since?: undefined;
  readonly read_checked?: undefined;
  readonly qualified_at?: undefined;
  readonly lead?: undefined;
  readonly lead_task_id?: undefined;
  readonly lead_record?: undefined;
  readonly lead_run?: undefined;
  readonly booking?: undefined;
  readonly booking_run?: undefined;
}

/** D-410 slice 12e — a tenant's request's states (§7.5; ruling 32's "Tell the owner"): reported, the case asking for
 *  what is missing of its repair; with the owner, the repair handed to them (`repair` on its step), or a request that is
 *  no repair given to them; done, when the tenant or the owner says so. Its third part (ruling 34): contractor asked,
 *  once Recued's email asked the contractor for a day, the owner approving it; booked, once the contractor gave one. */
export const TENANT_REQUEST_STATES = ['reported', 'with_owner', 'contractor_asked', 'booked', 'done'] as const;
export type TenantRequestState = typeof TENANT_REQUEST_STATES[number];
export const isTenantRequestState = (value: unknown): value is TenantRequestState =>
  (TENANT_REQUEST_STATES as readonly unknown[]).includes(value);

/** D-410 slice 12e — a tenant's request's number (*recommended*): a repair reported and not yet in full goes to the owner
 *  2 days after it was reported, with what is known. A tenant may never answer what the case asks, and a repair they
 *  reported is the owner's to arrange all the same. */
export interface TenantRequestTiming {
  readonly owner_after_ms: number;
  /** D-410 slice 12e, its third part (*recommended*): a contractor who has not answered Recued's email 2 days after it
   *  went is told to the owner, once. */
  readonly contractor_late_ms: number;
}
export const TENANT_REQUEST_TIMING: TenantRequestTiming = {
  owner_after_ms: 2 * 24 * 60 * 60_000, contractor_late_ms: 2 * 24 * 60 * 60_000,
};

/** D-410 slice 12e, its third part — the furthest a contractor's day may be from their email: a day further out is read
 *  as none, and the owner reads their email. */
export const TENANT_VISIT_MAX_DAYS = 90;

/** D-410 slice 12e, its seventh part — a tenant's request as it stood before a day from the contractor's new email
 *  booked or moved its visit: its state, the day it kept then with that day's own mark, and, when that day was from a
 *  new email too, what stood before it, so each of the owner's noes goes back one day. */
export interface TenantRequestBeforeNewEmail {
  readonly state: TenantRequestState;
  readonly visit?: TenantVisit;
  readonly visit_new_email?: true;
  readonly before_new_email?: TenantRequestBeforeNewEmail;
}

/** How many days from new emails a case keeps behind the one it holds: an older one is dropped, and a no that would go
 *  back to it leaves the case as it is. */
export const TENANT_VISIT_NEW_EMAIL_DEPTH = 8;

/** What a case is before a day from a new email takes its place, kept at most `depth` deep. A mark or an older day is
 *  kept only with the day it belongs to. */
const tenantBeforeNewEmailOf = (
  life: Pick<TenantRequestBeforeNewEmail, 'state' | 'visit' | 'visit_new_email' | 'before_new_email'>,
  depth = TENANT_VISIT_NEW_EMAIL_DEPTH,
): TenantRequestBeforeNewEmail => {
  const marked = life.visit !== undefined && life.visit_new_email === true;
  return {
    state: life.state, ...(life.visit !== undefined ? { visit: life.visit } : {}),
    ...(marked ? { visit_new_email: true as const } : {}),
    ...(marked && life.before_new_email !== undefined && depth > 1
      ? { before_new_email: tenantBeforeNewEmailOf(life.before_new_email, depth - 1) } : {}),
  };
};

/** The same, as stored: anything that is not one reads as none. A case done is never one: a new email joins only an
 *  open repair. */
const parseTenantBeforeNewEmail = (value: unknown, depth = TENANT_VISIT_NEW_EMAIL_DEPTH): TenantRequestBeforeNewEmail | undefined => {
  if (depth <= 0 || typeof value !== 'object' || value === null) return undefined;
  const was = value as { state?: unknown; visit?: unknown; visit_new_email?: unknown; before_new_email?: unknown };
  if (!isTenantRequestState(was.state) || was.state === 'done') return undefined;
  const visit = tenantVisitOf(was.visit);
  if (was.state === 'booked' && visit === undefined) return undefined;
  const marked = visit !== undefined && was.visit_new_email === true;
  const older = marked ? parseTenantBeforeNewEmail(was.before_new_email, depth - 1) : undefined;
  return {
    state: was.state, ...(visit !== undefined ? { visit } : {}), ...(marked ? { visit_new_email: true as const } : {}),
    ...(older !== undefined ? { before_new_email: older } : {}),
  };
};

/** D-410 slice 12e — where a tenant's request stands (ruling 32): the contract its sender was found on, the repair's
 *  details read so far, and when its repair was reported. Taken by a case whose sender is a tenant on a live contract
 *  (`switchToTenantRequestCase`), whatever its triage said, and nothing moves out of it. */
export interface TenantRequestCaseLife extends AiAutomationCaseLifeBase {
  readonly playbook: 'tenant_request';
  readonly state: TenantRequestState;
  /** The tenant's contract, by its Rental Book record's id: the live contract its sender was found on when the case took
   *  the playbook. Its turn reads that contract's tenant, unit and balance (part 2), never another's. */
  readonly contract_id: string;
  /** The repair's details read so far from mail that passed its sender check, each once, in their order: only those
   *  count toward handing it to the owner in full (§3.3). One read from mail that did not pass is shown, and counts for
   *  nothing. */
  readonly details_read?: readonly TenantRepairDetail[];
  /** When its repair was first read so: it goes to the owner `owner_after_ms` after, in full or not. */
  readonly reported_at?: number;
  /** D-410 slice 12e, its third part — when Recued's email asked the contractor for a day (ruling 34). */
  readonly contractor_asked_at?: number;
  /** The contractor answered it, in an email that passed its sender check and was read: no late notice goes. */
  readonly contractor_heard?: true;
  /** The owner was told the contractor had not answered in `contractor_late_ms`: told once. */
  readonly contractor_late_told?: true;
  readonly visit_check_at?: number;
  readonly repair_review?: 'cancelled' | 'completion';
  /** The day the contractor gave, with its time when they gave one: kept while the case is booked. */
  readonly visit?: TenantVisit;
  /** D-410 slice 12e, its sixth part — that day was read from an email the contractor wrote new, not in reply to
   *  Recued's, so it may be about another job (*recommended*): its notice to the tenant asks the owner every time, and the
   *  tenant's turn is not told it. A day their answer in Recued's own thread gives clears it. Its seventh part — nor does
   *  it count as their answer (`contractor_heard`): it may not be one. */
  readonly visit_new_email?: true;
  /** D-410 slice 12e, its seventh part — what the case was before that day: the owner's no to telling the tenant that day
   *  puts it back (*recommended*), so their silence about this repair is told again, or the day they gave before is
   *  kept again. Taken by each day from a new email, with the one before it when that was one too; dropped by any answer
   *  in Recued's own thread. */
  readonly before_new_email?: TenantRequestBeforeNewEmail;
  /** A tenant's request keeps none of the other playbooks' fields. */
  readonly waiting_since?: undefined;
  readonly reminded?: undefined;
  readonly reminder_sent?: undefined;
  readonly fix_sent?: undefined;
  readonly resolved_unconfirmed?: undefined;
  readonly quiet_since?: undefined;
  readonly read_checked?: undefined;
  readonly qualified_at?: undefined;
  readonly lead?: undefined;
  readonly lead_task_id?: undefined;
  readonly lead_record?: undefined;
  readonly lead_run?: undefined;
  readonly booking?: undefined;
  readonly booking_run?: undefined;
}

/** D-410 slice 12e, its fourth part — a rent case's states (ruling 34): `watching`, its tenant's statement read at each
 *  reminder's time, and none owing at the last; `reminding`, a reminder asked or sent at the last; `says_paid`,
 *  `asks_time` and `disputed`, the owner's (the tenant says they paid, asks for time, or pushes back); `ended`, its
 *  tenancy ended or gone from the book, closed; `escalated`, handed over (ruling 12: its grid refused a reminder, or one
 *  failed to send). Its sixth part — `repair`, the owner's: the tenant reports a repair in their rent's thread (ruling
 *  36). */
export const RENT_STATES = [
  'watching', 'reminding', 'says_paid', 'asks_time', 'disputed', 'repair', 'ended', 'escalated',
] as const;
export type RentState = typeof RENT_STATES[number];
export const isRentState = (value: unknown): value is RentState => (RENT_STATES as readonly unknown[]).includes(value);

/** D-410 slice 12e, its fourth part — ruling 34's numbers: each month, a reminder 7 days after the day its rent falls due
 *  and another 14 days after, none on the day itself, each at 9:00 where the owner is; and (*recommended*, as an
 *  invoice's) none within 7 days of the owner writing in its thread. */
export interface RentTiming {
  readonly reminders: number;
  readonly first_after_days: number;
  readonly every_days: number;
  readonly remind_hour: number;
  readonly owner_wrote_days: number;
}
export const RENT_TIMING: RentTiming = { reminders: 2, first_after_days: 7, every_days: 7, remind_hour: 9, owner_wrote_days: 7 };

/** D-410 slice 12e, its fourth part — what a rent case's book or its owner did (ruling 34): its tenant's statement showed
 *  nothing owing at a reminder's time, which passes that reminder over; the automation's day of the month changed; the
 *  owner said not this one to a reminder; its tenancy ended, or is gone from the book. */
export const RENT_FACTS = ['not_owing', 'due_moved', 'skipped', 'ended'] as const;
export type RentFact = typeof RENT_FACTS[number];

/** D-410 slice 12e, its fourth part — where a rent case stands (ruling 34): its tenancy, the month it works, and that
 *  month's reminders. Opened on a live contract (`newRentCaseLife`), not on a message, one per contract; its tenant's
 *  reply to a reminder lands in it once its first reminder's own email lands back. */
export interface RentCaseLife extends AiAutomationCaseLifeBase {
  readonly playbook: 'rent';
  readonly state: RentState;
  /** The tenancy, by its Rental Book contract's id. */
  readonly contract_id: string;
  /** The day of the month its rent falls due, as the automation's setting gave it when its schedule was worked out. */
  readonly due_day: number;
  /** The month it works, as the day its rent fell due then (`YYYY-MM-DD`). */
  readonly due_on: string;
  /** That month's reminders asked or passed over: up to `RENT_TIMING.reminders`. */
  readonly slot: number;
  /** When it next acts: that month's next reminder, or the next month's first. */
  readonly next_at: number;
  /** Reminders gone, every month. */
  readonly reminders: number;
  /** A reminder was asked of the owner (the month's `slot`th) and has not gone yet. */
  readonly reminded?: boolean;
  /** A rent case keeps none of the other playbooks' fields. */
  readonly waiting_since?: undefined;
  readonly reminder_sent?: undefined;
  readonly fix_sent?: undefined;
  readonly resolved_unconfirmed?: undefined;
  readonly quiet_since?: undefined;
  readonly read_checked?: undefined;
  readonly qualified_at?: undefined;
  readonly lead?: undefined;
  readonly lead_task_id?: undefined;
  readonly lead_record?: undefined;
  readonly lead_run?: undefined;
  readonly booking?: undefined;
  readonly booking_run?: undefined;
}

/** Where a case stands in its playbook, as the host keeps it. */
export type AiAutomationCaseLife =
  | SupportCaseLife | SalesCaseLife | BookingCaseLife | OrderCaseLife | OutreachCaseLife | GettingPaidCaseLife
  | ErrandCaseLife | StoreOrderCaseLife | TenantRequestCaseLife | RentCaseLife
  // D-410 slice 12g — a comment on the owner's YouTube channel (ruling 35).
  | CommentCaseLife | HiringCaseLife;

export const newSupportCaseLife = (): SupportCaseLife =>
  ({ playbook: 'support', state: 'open', closed: false, handed_over: false, reopened: 0 });
export const newSalesCaseLife = (): SalesCaseLife =>
  ({ playbook: 'sales', state: 'inquiring', closed: false, handed_over: false, reopened: 0 });
export const newBookingCaseLife = (): BookingCaseLife =>
  ({ playbook: 'booking', state: 'requested', closed: false, handed_over: false, reopened: 0 });

/** Only the host, on a confirmed sender match. Keep owner holds. A booking already made for
 * another purpose cannot become an interview, nor can an invoice, tenant or order change hands. */
export const switchToHiringCase = (life: AiAutomationCaseLife, tracker: HiringTracker): HiringCaseLife | null => {
  if (life.playbook !== 'support' && life.playbook !== 'sales'
    && !(life.playbook === 'booking' && life.booking === undefined && life.booking_run === undefined)) return null;
  return {
    ...newBookingCaseLife(), playbook: 'hiring', tracker, closed: life.closed, reopened: life.reopened,
    handed_over: life.handed_over, ...(life.taken_over ? { taken_over: true } : {}),
  };
};
/** D-410 slice 12g — a comment's case, opened by a read of its channel (ruling 35): its thread, the commenter whose
 *  comment opens it, and the time it reads its thread from, so that a comment posted before the automation followed the
 *  channel is never news. Undefined when its channel, its thread or its commenter cannot be named. The host then reads the
 *  thread into it (`readCommentThread`) and steps what that tells. */
export const newCommentCaseLife = (
  connection: string, thread: Pick<CommentCaseLife, 'thread_id' | 'video_id' | 'youtube_channel_id' | 'discord'>, author: CommentAuthor,
  since: number,
): CommentCaseLife | undefined => {
  const commenter = commentAuthorOf(author);
  if (thread.youtube_channel_id !== undefined && (thread.discord !== undefined || !isYouTubeChannelId(thread.youtube_channel_id))) return undefined;
  if (thread.discord !== undefined && (!isDiscordCommentChannel(thread.discord) || !isDiscordSnowflake(thread.thread_id)
    || thread.video_id !== undefined || !isDiscordSnowflake(commenter?.channel_id))) return undefined;
  if (!CONNECTION_NAME_REGEX.test(connection) || !isYouTubeCommentId(thread.thread_id) || commenter === null
    || (thread.video_id !== undefined && !isYouTubeCommentId(thread.video_id)) || !Number.isSafeInteger(since) || since < 0) {
    return undefined;
  }
  return {
    playbook: 'comment', state: 'open', connection, thread_id: thread.thread_id,
    ...(thread.youtube_channel_id !== undefined ? { youtube_channel_id: thread.youtube_channel_id } : {}),
    ...(thread.discord !== undefined ? { discord: thread.discord } : {}),
    ...(thread.video_id !== undefined ? { video_id: thread.video_id } : {}), author: commenter,
    read_to: since, read_edge: [], posted: [], closed: false, handed_over: false, reopened: 0,
  };
};

/** D-410 slice 12g — what a read of its thread tells a comment's case, oldest first, and the case with its mark moved past
 *  it: each commenter's comment the host steps as a `message`, once its pass rated it, and each reply of the channel's
 *  own, made at YouTube, as the owner's `reply_sent`. `channel_id` is the owner's channel. A read of another thread tells
 *  nothing and moves nothing. */
export const readCommentThread = (
  life: CommentCaseLife, read: CommentThreadRead, channel_id: string,
): { readonly life: CommentCaseLife; readonly news: readonly CommentNews[] } => {
  if (read.thread_id !== life.thread_id || (life.youtube_channel_id !== undefined && life.youtube_channel_id !== channel_id)) {
    return { life, news: [] };
  }
  const { news, mark } = commentThreadNews(life, read, channel_id);
  return news.length === 0 && mark === life ? { life, news } : { life: { ...life, ...mark }, news };
};

/** D-410 slice 12d — a store order's case, opened by a read that finds its order paid, sent or not (`storeOrderOpens`):
 *  undefined for one that is not paid, or already done, or whose store or order cannot be named. Its dispute and its
 *  lateness are the same read's, which the host steps at once (`stepStoreOrderCase`). */
export const newStoreOrderCaseLife = (connection: string, read: StoreOrderRead, at: number): StoreOrderCaseLife | undefined => {
  if (!storeOrderOpens(read) || !CONNECTION_NAME_REGEX.test(connection) || !isStoreOrderId(read.order_id)
    || !isStoreOrderName(read.name)) {
    return undefined;
  }
  const state = storeOrderStageOf(read) === 'fulfilled' ? 'fulfilled' : 'paid';
  return {
    playbook: 'store_order', state, connection, order_id: read.order_id, name: read.name.trim(),
    paid_at: read.paid_at ?? at, ...(state === 'fulfilled' ? { sent_at: at } : {}), closed: false, handed_over: false,
    reopened: 0,
  };
};
/** D-410 part 5d — an order's case, opened as its payment is verified. */
export const newOrderCaseLife = (order_key: string): OrderCaseLife =>
  ({ playbook: 'order', state: 'paid', order_key, closed: false, handed_over: false, reopened: 0 });
/** D-410 slice 12a — an outreach case, opened on a watch the owner gave its automation (ruling 29), waiting from when the
 *  owner's message went. */
export const newOutreachCaseLife = (watch_id: string, sent_at: number): OutreachCaseLife =>
  ({ playbook: 'outreach', state: 'waiting', watch_id, waiting_since: sent_at, follow_ups: 0, closed: false,
    handed_over: false, reopened: 0 });

/** D-410 slice 12b — the books a getting-paid case reads an invoice in: Invoice Book; QuickBooks and Xero follow. */
export const AI_AUTOMATION_INVOICE_BOOKS = ['invoice-book'] as const;
export type AiAutomationInvoiceBook = typeof AI_AUTOMATION_INVOICE_BOOKS[number];

/** D-410 slice 12b — an invoice's key in its getting-paid case: its book, and its id there (`invoice-book:inv_12`). */
export const aiAutomationInvoiceKey = (book: AiAutomationInvoiceBook, id: string): string => `${book}:${id}`;

/** D-410 slice 12b — an invoice key's book and id, or null for anything else: a book not listed, or an id that is
 *  empty, longer than 256 characters or holds a space. */
export const aiAutomationInvoiceOf = (
  key: unknown,
): { readonly book: AiAutomationInvoiceBook; readonly id: string } | null => {
  if (typeof key !== 'string') return null;
  const colon = key.indexOf(':');
  if (colon <= 0) return null;
  const book = key.slice(0, colon);
  const id = key.slice(colon + 1);
  return (AI_AUTOMATION_INVOICE_BOOKS as readonly string[]).includes(book) && id !== '' && id.length <= 256
    && !/\s/u.test(id) ? { book: book as AiAutomationInvoiceBook, id } : null;
};

/** D-410 slice 12b — a calendar day (`YYYY-MM-DD`) at the hour a reminder goes, where the owner is (UTC where the zone
 *  is not known, or is not one); null for anything that is not a day on the calendar, such as 30 February. */
export const gettingPaidDayAt = (
  day: unknown, time_zone?: string, timing: GettingPaidTiming = GETTING_PAID_TIMING,
): number | null => {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(day)) return null;
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  const utc = new Date(Date.UTC(year, month - 1, date));
  if (utc.getUTCFullYear() !== year || utc.getUTCMonth() !== month - 1 || utc.getUTCDate() !== date) return null;
  const wall = `${day}T${String(timing.remind_hour).padStart(2, '0')}:00`;
  return (time_zone !== undefined ? zonedWallClockToEpochMs(wall, time_zone) : null) ?? zonedWallClockToEpochMs(wall, 'UTC');
};

/** D-410 slice 12b — the day after a calendar day, or null for anything that is not one. */
const dayAfter = (day: string): string | null => {
  if (gettingPaidDayAt(day) === null) return null;
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, date + 1)).toISOString().slice(0, 10);
};

/** D-410 slice 12b — a getting-paid case, opened at `at` on an open invoice with a due date (`YYYY-MM-DD`) and its
 *  client's email (§7.5): its reminders from the due date on, at 9:00 where the owner is. A reminder whose time had
 *  passed when it opened is passed over, not sent late, so turning reminders on never sends a backlog. Null when none
 *  is left, as for an invoice already past its last reminder (the owner's already: What clients owe lists it), and for
 *  a due date or a key it cannot read. */
export const newGettingPaidCaseLife = (
  invoice_key: string, due_on: string, at: number, time_zone?: string, timing: GettingPaidTiming = GETTING_PAID_TIMING,
): GettingPaidCaseLife | null => {
  const due_at = gettingPaidDayAt(due_on, time_zone, timing);
  if (due_at === null || aiAutomationInvoiceOf(invoice_key) === null) return null;
  let slot = 0;
  while (slot < timing.reminders && due_at + slot * timing.every_ms < at) slot += 1;
  if (slot >= timing.reminders) return null;
  return {
    playbook: 'getting_paid', state: slot === 0 ? 'sent' : 'due', invoice_key, due_at, reminders: 0, slot,
    next_at: due_at + slot * timing.every_ms, closed: false, handed_over: false, reopened: 0,
  };
};

/** D-410 slice 12c — an errand's key in its case: its commitment's id (`commitment:wen_12`). */
const ERRAND_KEY_PREFIX = 'commitment:';
export const aiAutomationErrandKey = (commitment_id: string): string => `${ERRAND_KEY_PREFIX}${commitment_id}`;

/** D-410 slice 12c — an errand key's commitment id, or null for anything else: another prefix, or an id that is empty,
 *  longer than 256 characters or holds a space. */
export const aiAutomationErrandOf = (key: unknown): string | null => {
  if (typeof key !== 'string' || !key.startsWith(ERRAND_KEY_PREFIX)) return null;
  const id = key.slice(ERRAND_KEY_PREFIX.length);
  return id !== '' && id.length <= 256 && !/\s/u.test(id) ? id : null;
};

/** D-410 slice 12c — a calendar day (`YYYY-MM-DD`) at the hour an errand asks where the owner is, as a reminder's
 *  (`gettingPaidDayAt`); null for anything that is not a day on the calendar. */
export const errandDayAt = (day: unknown, time_zone?: string, timing: ErrandTiming = ERRAND_TIMING): number | null =>
  gettingPaidDayAt(day, time_zone, { ...GETTING_PAID_TIMING, remind_hour: timing.ask_hour });

/** A calendar day moved by whole days, or null for anything that is not one. */
const shiftDay = (day: string, days: number): string | null => {
  if (gettingPaidDayAt(day) === null) return null;
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, date + days)).toISOString().slice(0, 10);
};

/** When an errand first asks, from its day: a renewal 7 days before it, a bill the day after it, at 9:00 where the
 *  owner is. */
const errandAskAt = (
  kind: AiAutomationErrandKind, day: string, time_zone: string | undefined, timing: ErrandTiming,
): number | null => {
  const ask_on = shiftDay(day, kind === 'renewal' ? -timing.ask_before_days : timing.check_after_days);
  return ask_on === null ? null : errandDayAt(ask_on, time_zone, timing);
};

/** D-410 slice 12c — an errand case, opened at `at` on an open commitment the Bills or Subscriptions pack made (§7.5,
 *  ruling 30), its date a calendar day (`YYYY-MM-DD`). A renewal asks 7 days before it, or at once if its notice came
 *  later, and is null once its day came: nothing is left to decide. A bill asks the day after its due date; one whose
 *  ask had passed when it opened is null, so switching the setting on asks no backlog (D-269 already told the owner it
 *  is overdue). Null too for a day or a key it cannot read. */
export const newErrandCaseLife = (
  kind: AiAutomationErrandKind, commitment_key: string, due_on: string, at: number, time_zone?: string,
  timing: ErrandTiming = ERRAND_TIMING,
): ErrandCaseLife | null => {
  const due_at = errandDayAt(due_on, time_zone, timing);
  const ask_at = errandAskAt(kind, due_on, time_zone, timing);
  if (due_at === null || ask_at === null || aiAutomationErrandOf(commitment_key) === null) return null;
  if (kind === 'renewal' ? due_at <= at : ask_at < at) return null;
  return {
    playbook: 'errand', state: 'noted', kind, commitment_key, due_at, next_at: Math.max(ask_at, at), asks: 0,
    closed: false, handed_over: false, reopened: 0,
  };
};

/** D-410 slice 12e, its fourth part — the month `by` months from a day's (`YYYY-MM`). */
const monthFrom = (day: string, by: number): string => {
  const [year, month] = day.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(year, month - 1 + by, 1)).toISOString().slice(0, 7);
};

/** D-410 slice 12e, its fourth part — the day a month's rent falls due (`YYYY-MM-DD`): its month and the day the
 *  automation's setting gives. */
const rentDueOnIn = (month: string, due_day: number): string => `${month}-${String(due_day).padStart(2, '0')}`;

/** Whether a day of the month is one rent can fall due on (`TENANT_RENT_DUE_DAY_MAX`). */
const isRentDueDay = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= TENANT_RENT_DUE_DAY_MAX;

/** D-410 slice 12e, its fourth part — when one of a month's rent reminders goes (ruling 34): the `reminder`th (1 or 2) of
 *  the month whose rent fell due on `due_on`, 7 days after it and then 14, at 9:00 where the owner is. Null for a day
 *  that is none. */
export const rentReminderAt = (
  due_on: string, reminder: number, time_zone?: string, timing: RentTiming = RENT_TIMING,
): number | null => {
  const on = shiftDay(due_on, timing.first_after_days + (reminder - 1) * timing.every_days);
  return on === null ? null : gettingPaidDayAt(on, time_zone, { ...GETTING_PAID_TIMING, remind_hour: timing.remind_hour });
};

/** Where a rent schedule stands: the month it works, as the day its rent fell due, how many of that month's reminders
 *  are behind it, and when the next goes. */
interface RentSchedule {
  readonly due_on: string;
  readonly slot: number;
  readonly next_at: number;
}

/** The reminder after a schedule's place: the month's next, or once its reminders are all behind, the next month's
 *  first. Null for a day that is none. */
const rentNextReminder = (
  due_on: string, slot: number, due_day: number, time_zone: string | undefined, timing: RentTiming,
): { readonly due_on: string; readonly reminder: number; readonly at: number } | null => {
  const month = slot < timing.reminders ? due_on : rentDueOnIn(monthFrom(due_on, 1), due_day);
  const reminder = slot < timing.reminders ? slot + 1 : 1;
  const at = rentReminderAt(month, reminder, time_zone, timing);
  return at === null ? null : { due_on: month, reminder, at };
};

/** D-410 slice 12e, its fourth part — where a rent schedule on `due_day` stands at `at`: before the earliest reminder whose
 *  time is not past, of the month before, this month or the next where the owner is (the second reminder after the 28th
 *  goes in the next month). A reminder whose time passed is passed over, never sent late, so switching rent on sends no
 *  backlog. Null for a day of the month rent cannot fall due on. */
export const rentScheduleAt = (
  due_day: number, at: number, time_zone?: string, timing: RentTiming = RENT_TIMING,
): RentSchedule | null => {
  if (!isRentDueDay(due_day)) return null;
  const today = bookingLocalDay(at, time_zone ?? 'UTC');
  for (let month = -1; month <= 1; month += 1) {
    const due_on = rentDueOnIn(monthFrom(today, month), due_day);
    for (let reminder = 1; reminder <= timing.reminders; reminder += 1) {
      const time = rentReminderAt(due_on, reminder, time_zone, timing);
      if (time !== null && time >= at) return { due_on, slot: reminder - 1, next_at: time };
    }
  }
  return null;
};

/** A rent schedule moved on past every reminder whose time is before `until`: those are passed over, never sent late.
 *  Its place is then that of the last one passed, the reminder a timer asks. */
const rentPassedOver = (life: RentCaseLife, until: number, time_zone: string | undefined, timing: RentTiming): RentSchedule => {
  let place: RentSchedule = { due_on: life.due_on, slot: life.slot, next_at: life.next_at };
  // Bounded: a schedule ten years behind moves no further in one step.
  for (let step = 0; step < 240 && place.next_at < until; step += 1) {
    const passed = rentNextReminder(place.due_on, place.slot, life.due_day, time_zone, timing);
    if (passed === null) break;
    const following = rentNextReminder(passed.due_on, passed.reminder, life.due_day, time_zone, timing);
    if (following === null) break;
    place = { due_on: passed.due_on, slot: passed.reminder, next_at: following.at };
  }
  return place;
};

/** D-410 slice 12e, its fourth part — a rent case, opened at `at` on a live contract (ruling 34): its schedule from the
 *  day of the month its rent falls due, its first reminder the earliest whose time is not past (`rentScheduleAt`). Null
 *  for a contract's id or a day of the month it cannot read. */
export const newRentCaseLife = (
  contract_id: string, due_day: number, at: number, time_zone?: string, timing: RentTiming = RENT_TIMING,
): RentCaseLife | null => {
  if (!isTenantContractId(contract_id)) return null;
  const schedule = rentScheduleAt(due_day, at, time_zone, timing);
  if (schedule === null) return null;
  return {
    playbook: 'rent', state: 'watching', contract_id, due_day, ...schedule, reminders: 0,
    closed: false, handed_over: false, reopened: 0,
  };
};

/** D-410 part 5b — a lead's ask's handler kind, registered at every boot (`ai-automation/lead.ts`). Step 4 — the list of
 *  asks reads it to name the case a lead's ask is about on its card (`ServerPendingAsk.ai_automation.lead`). */
export const AI_AUTOMATION_LEAD_ASK_KIND = 'ai_automation.lead';

/** D-410 slice 10 — a Notify first item's ask (§4.1, §15.5): the owner is told a call of their automation's goes at its
 *  time unless they stop it. No answer lets it go: the ask is closed when the call goes, or when it asks instead. Its
 *  handler is registered at every boot (`ai-automation/notify-first.ts`), so one raised before a restart is answerable
 *  after it. A pause never refuses its answers: a Stop lets nothing go. */
export const AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND = 'ai_automation.notify_first';

/** D-410 slice 10 — a Notify first item's answers (§15.5): Stop, its call; Stop all, every call of its automation's that
 *  waits for its time. Each is the owner's no to what it stops, as a Deny is. */
export const AI_AUTOMATION_NOTIFY_FIRST_OPTIONS = [
  { id: 'stop', label: 'Stop' },
  { id: 'stop_all', label: 'Stop all' },
] as const;

/** D-410 part 5b — the owner's answers to a lead's ask (§7.3): "Create the lead", or "Not a lead". Take over sits beside
 *  them (§7; ruling 15) and is not one of them. */
export const AI_AUTOMATION_LEAD_ANSWERS = ['created', 'not_a_lead'] as const;
export type AiAutomationLeadAnswer = typeof AI_AUTOMATION_LEAD_ANSWERS[number];
export const isAiAutomationLeadAnswer = (value: unknown): value is AiAutomationLeadAnswer =>
  (AI_AUTOMATION_LEAD_ANSWERS as readonly unknown[]).includes(value);

/** D-410 part 5b, step 2 — a lead in the owner's CRM: the create it went through, the record's id there, and when it
 *  was made. A case that finds the person's lead from another of their cases keeps that lead's time: the person's lead
 *  is the newest made, and a case whose lead the owner deleted in the CRM names an older one. */
export interface AiAutomationLeadRecord {
  readonly create: string;
  readonly id: string;
  readonly made_at: number;
}

/** D-410 part 5b, step 2 — the owner's run making a lead in their CRM, while the record's id is not known, and when it
 *  was sent. */
export interface AiAutomationLeadRun {
  readonly create: string;
  readonly run_id: string;
  readonly made_at: number;
}

/** A stored `{ create, <key>, made_at }` as the case keeps it, or none when it is not one. */
const createdAs = <K extends 'id' | 'run_id'>(value: unknown, key: K):
  ({ create: string; made_at: number } & Record<K, string>) | undefined => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const create = (value as Record<string, unknown>).create;
  const id = (value as Record<string, unknown>)[key];
  const made_at = (value as Record<string, unknown>).made_at;
  return typeof create === 'string' && create !== '' && create.length <= 256 && typeof id === 'string' && id !== ''
    && id.length <= 256 && typeof made_at === 'number' && Number.isSafeInteger(made_at) && made_at >= 0
    ? { create, [key]: id, made_at } as { create: string; made_at: number } & Record<K, string> : undefined;
};

/** Why a no came (ruling 12, §7). */
export const AI_AUTOMATION_NO_CAUSES = [
  'denied', 'stopped', 'expired', 'not_allowed', 'refused_who', 'refused_how_much', 'refused_other', 'vendor_error',
] as const;
export type AiAutomationNoCause = typeof AI_AUTOMATION_NO_CAUSES[number];

/** What happened to a case. A message's `read` is what the automation's pass read from THAT message, not the case's
 *  folded variables: an anger read three messages ago must not escalate the case again on every later one. */
export type AiAutomationCaseEvent =
  | {
    readonly kind: 'message'; readonly at: number; readonly read: Readonly<Record<string, string | boolean>>;
    /** D-410 part 5a — the email passed its sender check (§3.3): only then does what it says count toward a lead. */
    readonly authenticated?: boolean;
    /** D-410 slice 12b, its third part — its pass read nothing of it (the pass failed, or the email could not be read),
     *  so `read` is empty for that alone, not because the email says none of what was asked. */
    readonly unread?: boolean;
  }
  | {
    readonly kind: 'reply_sent'; readonly at: number; readonly by: 'automation' | 'owner'; readonly offers_fix: boolean;
    /** D-410 slice 12g — the reply YouTube made of its automation's answer, by its id: a later read of the thread returns
     *  it as the channel's own, and it is not the owner answering. */
    readonly comment_id?: string;
    /** A newer question arrived while the owner was reviewing this comment's reply. */
    readonly newer_comment?: true;
    /** The reply was the wait's reminder: the wait goes on from when it began, so it still closes after 7 days. */
    readonly reminder?: boolean;
  }
  | { readonly kind: 'timer'; readonly at: number; readonly remaining_invoice_slots_only?: true }
  | { readonly kind: 'no'; readonly at: number; readonly cause: AiAutomationNoCause }
  | { readonly kind: 'take_over'; readonly at: number }
  | { readonly kind: 'hand_back'; readonly at: number }
  /** D-410 part 5b — the owner answered the lead's ask (§7.3), with the task the lead is when it was made. */
  | {
    readonly kind: 'lead_answer'; readonly at: number; readonly answer: AiAutomationLeadAnswer; readonly task_id?: string;
    /** D-410 part 5b, step 2 — made in the owner's CRM: the record, or, while its id is not known, the run making it. */
    readonly record?: AiAutomationLeadRecord; readonly run?: AiAutomationLeadRun;
  }
  /** D-410 part 5b, step 2 (ii) — the run making the lead in the owner's CRM settled after the case kept it (the gate
   *  held it for the owner's yes), and the CRM's answer held the record's id. */
  | { readonly kind: 'lead_made'; readonly at: number; readonly run_id: string; readonly id: string }
  /** D-410 part 5c, step 3b — the case's booking call went through its app: made, moved or cancelled, with the booking as
   *  the app answered (none for a cancel). `run_id`: it settled after its app's gate held it, in that run. */
  | {
    readonly kind: 'booking_made'; readonly at: number; readonly action: AiAutomationBookAction;
    readonly booking?: AiAutomationBookingKept; readonly run_id?: string;
  }
  /** D-410 part 5c, step 3b — the case's booking call is held at its app's gate, in this run. */
  | { readonly kind: 'booking_held'; readonly at: number; readonly run: AiAutomationBookingRun }
  /** D-410 part 5c, step 3b — that run settled without a booking: refused, denied or failed. */
  | { readonly kind: 'booking_ended'; readonly at: number; readonly run_id: string }
  /** D-410 part 5d — what happened to an order's case's order: its document made (with the hash the order pins),
   *  delivered, its delivery failed, or the processor cancelled, refunded or disputed it. Slice 11 — a document its
   *  case's run made comes with the placeholders its AI's draft still held (`draft_placeholders`: none for a draft with
   *  none, or no AI draft). */
  | {
    readonly kind: 'order'; readonly at: number; readonly fact: OrderFact; readonly artifact_hash?: string;
    readonly draft_placeholders?: readonly string[];
    /** D-410 ruling 33 — a dispute's: its processor's id, and the day its response is due (a calendar day, the owner's),
     *  where the processor says. */
    readonly dispute_id?: string;
    readonly due_on?: string;
  }
  /** D-410 slice 12b — what its book says of a getting-paid case's invoice (`InvoiceFact`); for a due date moved, the new
   *  one at the hour a reminder goes (`gettingPaidDayAt`). */
  | { readonly kind: 'invoice'; readonly at: number; readonly fact: InvoiceFact; readonly due_at?: number }
  /** D-410 slice 12c — what its store says of an errand case's commitment (`ErrandCommitmentFact`); for a date moved, the
   *  new one (`due_on`, a calendar day). `confirmed`: cancelled because the company's email says the subscription was
   *  (its mail fact's state), where a commitment cancelled by anyone else proves nothing of the subscription. */
  | {
    readonly kind: 'commitment'; readonly at: number; readonly fact: ErrandCommitmentFact; readonly due_on?: string;
    readonly confirmed?: boolean;
  }
  /** D-410 slice 12c — the owner answered an errand's ask (ruling 30): Keep it or Cancel it; Paid or Not yet. */
  | { readonly kind: 'errand_answer'; readonly at: number; readonly answer: AiAutomationErrandAnswer }
  /** D-410 slice 12d — a read of a store order's store (ruling 31): what it says of the order, and whether the order is
   *  late to send by the owner's days (`storeOrderLate`, worked out by the host from the case's payment time). */
  | { readonly kind: 'store_order'; readonly at: number; readonly read: StoreOrderRead; readonly late: boolean }
  /** D-410 slice 12e — the owner says a tenant's request is done (ruling 32: done when the tenant or the owner says so). */
  | { readonly kind: 'tenant_request_done'; readonly at: number }
  /** D-410 slice 12e, its third part — Recued's email asked the contractor for a day, the owner approving it (ruling 34). */
  | { readonly kind: 'contractor_asked'; readonly at: number }
  /** D-410 slice 12e, its third part — an answer in the thread of that email, as its own pass read it
   *  (`CONTRACTOR_REPLY_VARIABLES`). `other_sender`: it came from an address other than the one Recued emailed, so it
   *  is not the contractor's answer, and was not read; `authenticated`: it passed its sender check; `unread`: its pass
   *  read nothing of it; `earlier`: its thread asked about a repair before this one. Its sixth part — `new_email`: its
   *  thread is one the contractor started, joined to the case by their address alone, so it may be about another job;
   *  its ninth part — so its pass read it for that too (`CONTRACTOR_NEW_EMAIL_VARIABLES`' `other_job`). */
  | {
    readonly kind: 'contractor_reply'; readonly at: number; readonly read: Readonly<Record<string, string | boolean>>;
    readonly other_sender?: boolean; readonly authenticated?: boolean; readonly unread?: boolean; readonly earlier?: boolean;
    readonly new_email?: boolean;
  }
  /** D-410 slice 12e, its seventh part — the owner said no to telling the tenant `visit`, a day from the contractor's new
   *  email (`visit_new_email`): it is not this repair's, so the case goes back to how it was before it. */
  | { readonly kind: 'visit_cancelled'; readonly at:number }
  | { readonly kind: 'visit_not_this'; readonly at: number; readonly visit: TenantVisit }
  /** D-410 slice 12e, its fourth part — what a rent case's book or its owner did (`RentFact`, ruling 34); for a day of
   *  the month moved, the new one. */
  | { readonly kind: 'rent'; readonly at: number; readonly fact: RentFact; readonly due_day?: number };

/** What the host does after a step, from §7.1's closed list and the ways back:
 *  - `keep_going`: the case's turn works the newest message within the cells (a handed-over case's turn only drafts);
 *  - `surface`: one notice to the owner, showing the variables read;
 *  - `raise`: the incident rank rises to at least Important;
 *  - `hand_over`: from now on the AI only drafts, and the owner sends;
 *  - `withdraw`: what waits in the case leaves Approvals and every channel; each waiting reply stays as a draft;
 *  - `remind`: the case's turn writes a reminder, a send that goes through the grid like any reply;
 *  - `close`: the automation stops until the next message;
 *  - `correct`: the turn is told what is left, and may correct the refused call once;
 *  - `work_newest`: the automation reads the thread again and works the newest unanswered message as a new one. */
export const AI_AUTOMATION_CASE_EFFECTS = [
  'keep_going', 'surface', 'raise', 'hand_over', 'withdraw', 'remind', 'close', 'correct', 'work_newest',
] as const;
export type AiAutomationCaseEffect = typeof AI_AUTOMATION_CASE_EFFECTS[number];

export interface AiAutomationCaseStep<L extends AiAutomationCaseLife = AiAutomationCaseLife> {
  readonly life: L;
  readonly effects: readonly AiAutomationCaseEffect[];
  /** Why, in the owner's words, for the case's log. */
  readonly because: string;
  /** D-410 part 5b — the case became a lead on this step (§7.3), on the listed terms or off them, or in a case the owner
   *  holds: its `surface` is the lead's ask, which goes once per case. Absent on every other step. */
  readonly lead?: true;
  /** D-410 slice 12a — its person asked not to be written to again (§7.5): the host puts the sender on the owner's stop
   *  list (Purpose, §3.2). Absent on every other step. */
  readonly stop?: true;
  /** D-410 slice 12c — the step asks the owner about its errand (ruling 30): its `surface` is the errand's ask, Keep it or
   *  Cancel it, or whether they paid it. Absent on every other step. */
  readonly errand_ask?: true;
  /** D-410 slice 12c — the owner's answer settles the errand's commitment: the host marks it done (Keep it, Paid). */
  readonly fulfil?: true;
  /** D-410 slice 12c — the owner chose Cancel it: the case's turn reads the renewal email for how to cancel, tells the
   *  owner, and drafts the cancellation when the company takes email (ruling 30). */
  readonly cancel?: true;
  /** D-410 slice 12d — what a read of a store order found that needs the owner (ruling 31): its `surface` is one notice
   *  naming each (`aiAutomationStoreOrderNotice`). Absent on every other step. */
  readonly news?: readonly StoreOrderNews[];
  /** D-410 slice 12e — the step hands a tenant's repair to the owner (ruling 32's "Tell the owner"): its `surface` is the
   *  repair's notice (`aiAutomationTenantRepairNotice`), naming the contractor for its kind. The case is not handed over:
   *  its automation keeps answering the tenant, as a lead's does. Absent on every other step. */
  readonly repair?: true;
  /** D-410 slice 12e, its third part — what the contractor's answer, or their silence, was for the owner (ruling 34): its
   *  `surface` is the contractor's notice (`aiAutomationContractorNotice`), not the case's. Absent on every other step. */
  readonly contractor?: TenantContractorNews;
  /** D-410 slice 12e, its third part — the contractor gave a day, in a case the owner does not hold: the host tells the
   *  tenant, as a notice decided at the case (ruling 34). Absent on every other step. */
  readonly visit?: true;
}

/** D-410 slice 12e, its third part — what a contractor's answer, or their silence, was (ruling 34): a day given, or moved;
 *  the job declined; an answer with no day; one Recued could not read, that did not pass its sender check, or that came
 *  from another address; one about an earlier repair, or a request that is done; and no answer in
 *  `contractor_late_ms`. Its ninth part — and a new email of theirs read as about another job (`other_job`). */
export const TENANT_CONTRACTOR_NEWS = [
  'booked', 'moved', 'declined', 'no_day', 'unread', 'unchecked', 'other_sender', 'earlier', 'request_done', 'late',
  'other_job', 'check_address',
] as const;
export type TenantContractorNews = typeof TENANT_CONTRACTOR_NEWS[number];

const escalate = <L extends AiAutomationCaseLife>(
  life: L, because: string, effects: readonly AiAutomationCaseEffect[],
): AiAutomationCaseStep<L> => ({
  life: { ...life, state: 'escalated', handed_over: true },
  effects: life.handed_over ? effects.filter((effect) => effect !== 'hand_over') : effects,
  because,
});

/** After a no (ruling 12, §7): the same in every playbook. */
const stepNo = <L extends AiAutomationCaseLife>(life: L, cause: AiAutomationNoCause): AiAutomationCaseStep<L> => {
  switch (cause) {
    case 'denied':
    case 'stopped':
      return escalate(life, cause === 'denied' ? 'you said no' : 'you stopped it', ['hand_over']);
    case 'refused_how_much': {
      const corrections = life.corrections ?? 0;
      if (corrections < AI_AUTOMATION_HOW_MUCH_CORRECTIONS) {
        return { life: { ...life, corrections: corrections + 1 }, effects: ['raise', 'correct'],
          because: 'refused for how much: the turn may correct it once' };
      }
      return escalate(life, 'refused for how much a second time', ['surface', 'hand_over']);
    }
    default:
      return escalate(life, NO_WORDS[cause], ['surface', 'hand_over']);
  }
};

/** Taking a case over (ruling 15), the same in every playbook. It withdraws what waits even in a case already handed
 *  over: an escalation hands over without withdrawing, so the owner may still approve what it asked, and taking it over
 *  is the owner saying they will not. */
const takeOver = <L extends AiAutomationCaseLife>(life: L): AiAutomationCaseStep<L> =>
  ({ life: { ...life, handed_over: true, taken_over: true }, effects: ['withdraw'], because: 'you took the case over' });

/** One event in a support case (§7.2). */
export const stepSupportCase = (
  life: SupportCaseLife, event: AiAutomationCaseEvent, timing: SupportTiming = SUPPORT_TIMING,
): AiAutomationCaseStep<SupportCaseLife> => {
  switch (event.kind) {
    case 'message': {
      const { read } = event;
      // A confirmation of a fix after the case closed on its own settles it as confirmed: it is not a reopening.
      if (life.closed && read.confirmed_fixed === true && life.fix_sent === true) {
        const next: SupportCaseLife = { ...life, state: 'resolved' };
        delete (next as { resolved_unconfirmed?: boolean }).resolved_unconfirmed;
        return { life: next, effects: [], because: 'the customer confirmed the fix after the case closed' };
      }
      // The customer wrote: the wait is over, and a closed case reopens.
      let next: SupportCaseLife = { ...life, reminded: false };
      delete (next as { waiting_since?: number }).waiting_since;
      delete (next as { reminder_sent?: boolean }).reminder_sent;
      if (life.closed) {
        next = { ...next, closed: false, reopened: life.reopened + 1 };
        delete (next as { resolved_unconfirmed?: boolean }).resolved_unconfirmed;
        if (next.reopened >= SUPPORT_REOPENS_ESCALATE) {
          return escalate(next, `the case reopened ${next.reopened} times`, ['surface', 'hand_over']);
        }
      }
      // Away from the owner only on the playbook's condition: a fix went out, and the customer says it worked.
      if (read.confirmed_fixed === true && life.fix_sent === true) {
        return { life: { ...next, state: 'resolved', closed: true }, effects: ['close'], because: 'the customer confirmed the fix' };
      }
      // A case the owner holds: the AI drafts, and only the rank may still rise. Surfacing it again would only repeat
      // to the owner what they already hold.
      if (next.handed_over) {
        return {
          life: next, effects: read.angry === true ? ['raise', 'keep_going'] : ['keep_going'],
          because: 'a new message in a case you hold: the AI only drafts',
        };
      }
      // Toward the owner on the AI's reading alone.
      if (read.angry === true) {
        return escalate(next, 'the customer is angry', ['raise', 'surface', 'hand_over']);
      }
      if (read.notes_cover_it === false) {
        return escalate(next, 'your notes do not cover what the customer asks', ['surface', 'hand_over']);
      }
      return {
        life: { ...next, state: 'open' },
        effects: ['keep_going'],
        because: life.closed ? 'the customer wrote again, and the case reopened' : 'a new message from the customer',
      };
    }
    case 'reply_sent': {
      if (life.closed) return { life, effects: [], because: 'a reply in a closed case' };
      const reminder = event.reminder === true && life.waiting_since !== undefined;
      const next: SupportCaseLife = {
        ...life,
        state: life.state === 'open' ? 'needs_info' : life.state,
        waiting_since: reminder ? life.waiting_since! : event.at,
        reminded: reminder,
        fix_sent: life.fix_sent === true || event.offers_fix,
      };
      // A new wait has no reminder yet; the reminder's own send keeps its wait and marks it sent.
      if (reminder) (next as { reminder_sent?: boolean }).reminder_sent = true;
      else delete (next as { reminder_sent?: boolean }).reminder_sent;
      // The owner answered in the thread: what waits in the case is withdrawn, and the case is not taken over (§7).
      return event.by === 'owner'
        ? { life: next, effects: ['withdraw'], because: 'the owner replied in the thread' }
        : { life: next, effects: [], because: event.offers_fix ? 'a reply offering a fix went out' : 'a reply went out' };
    }
    case 'timer': {
      if (life.closed || life.handed_over || life.waiting_since === undefined) {
        return { life, effects: [], because: 'nothing waits on a timer' };
      }
      if (event.at >= life.waiting_since + timing.close_after_ms) {
        return life.fix_sent === true
          ? { life: { ...life, state: 'resolved', closed: true, resolved_unconfirmed: true }, effects: ['close'],
            because: 'quiet for 7 days after a fix went out' }
          : { life: { ...life, closed: true }, effects: ['close'], because: 'no answer from the customer in 7 days' };
      }
      if (event.at >= life.waiting_since + timing.remind_after_ms && life.reminded !== true) {
        return { life: { ...life, reminded: true }, effects: ['remind'], because: 'no answer from the customer in 2 days' };
      }
      return { life, effects: [], because: 'not yet due' };
    }
    case 'no':
      return stepNo(life, event.cause);
    case 'take_over':
      return takeOver(life);
    case 'hand_back': {
      if (!life.handed_over) return { life, effects: [], because: 'the case is not handed over' };
      const next: SupportCaseLife = {
        ...life, handed_over: false, state: life.state === 'escalated' ? 'open' : life.state,
        // A wait the owner held the case through starts again: a timer that ran out meanwhile must not close the case
        // the moment it comes back.
        ...(life.waiting_since !== undefined ? { waiting_since: event.at, reminded: false } : {}),
      };
      delete (next as { reminder_sent?: boolean }).reminder_sent;
      delete (next as { taken_over?: true }).taken_over;
      return { life: next, effects: life.closed ? [] : ['work_newest'], because: 'you handed the case back' };
    }
    case 'lead_answer':
    case 'lead_made':
      // D-410 part 5b — a case moved into support since its lead's ask: the answer made its task, and moves nothing; its
      // lead in the CRM is no longer kept on it.
      return { life, effects: [], because: 'a support case is no lead' };
    case 'booking_made':
    case 'booking_held':
    case 'booking_ended':
      // D-410 part 5c, step 3b — a case moved out of booking since its call: the call went, and the case keeps nothing.
      return { life, effects: [], because: 'a support case keeps no booking' };
    case 'order':
      return { life, effects: [], because: 'a support case is about no order' };
    case 'invoice':
      return { life, effects: [], because: 'a support case is about no invoice' };
    case 'commitment':
    case 'errand_answer':
      return { life, effects: [], because: 'a support case is about no errand' };
    case 'store_order':
      return { life, effects: [], because: 'a support case is about no store order' };
    case 'tenant_request_done':
    case 'contractor_asked':
    case 'contractor_reply':
    case 'visit_cancelled':
    case 'visit_not_this':
      return { life, effects: [], because: 'a support case is no tenant\'s request' };
    case 'rent':
      return { life, effects: [], because: 'a support case keeps no rent' };
  }
};

const NO_WORDS: Readonly<Record<AiAutomationNoCause, string>> = {
  denied: 'you said no',
  stopped: 'you stopped it',
  expired: 'nobody answered its ask',
  not_allowed: 'its cell does not allow the action',
  refused_who: 'a call named a record that is not this sender\'s',
  refused_how_much: 'a call asked for more than is left',
  refused_other: 'a call was refused at its record',
  vendor_error: 'an action failed, or could not be confirmed',
};

/** D-410 slice 12a — one event in an outreach case (§7.5; ruling 29). Its person's reply moves the case to support or
 *  sales before it is stepped (`switchAiAutomationCasePlaybook`), unless they ask to stop, which closes it and puts
 *  them on the stop list, or the owner holds it, where it is `replied` and its follow-ups stop. */
export const stepOutreachCase = (
  life: OutreachCaseLife, event: AiAutomationCaseEvent, timing: OutreachTiming = OUTREACH_TIMING,
): AiAutomationCaseStep<OutreachCaseLife> => {
  switch (event.kind) {
    case 'message': {
      if (event.read.asked_to_stop === true) {
        return { life: { ...life, state: 'stopped', closed: true }, effects: ['close'], stop: true,
          because: 'they asked not to be written to again' };
      }
      // A reply in a case the owner holds: no more follow-ups, and the AI only drafts.
      return { life: { ...life, state: 'replied', reminded: false }, effects: ['keep_going'],
        because: life.handed_over ? 'they replied in a case you hold: the AI only drafts' : 'they replied' };
    }
    case 'reply_sent': {
      if (life.closed) return { life, effects: [], because: 'a message in a closed case' };
      // The owner wrote in the thread: they carry the conversation, so the follow-ups stop and what waits is withdrawn.
      if (event.by === 'owner') {
        return { life: { ...life, state: 'ended', closed: true }, effects: ['withdraw', 'close'], because: 'you wrote in the thread again' };
      }
      if (event.reminder !== true) return { life, effects: [], because: 'no follow-up went' };
      return { life: { ...life, state: 'waiting', follow_ups: life.follow_ups + 1, waiting_since: event.at, reminded: false },
        effects: [], because: `follow-up ${life.follow_ups + 1} went out` };
    }
    case 'timer': {
      if (life.closed || life.handed_over || life.state !== 'waiting') {
        return { life, effects: [], because: 'nothing waits on a timer' };
      }
      // Its turn was asked for the follow-up and none went within another wait (the turn did not start, say): the case
      // closes rather than wait on it for ever.
      if (life.reminded === true) {
        return event.at >= life.waiting_since + 2 * timing.follow_up_after_ms
          ? { life: { ...life, state: 'no_answer', closed: true }, effects: ['close'], because: 'its follow-up did not go' }
          : { life, effects: [], because: 'its follow-up is being written' };
      }
      if (event.at < life.waiting_since + timing.follow_up_after_ms) return { life, effects: [], because: 'not yet due' };
      if (life.follow_ups >= timing.follow_ups) {
        return { life: { ...life, state: 'no_answer', closed: true }, effects: ['close'],
          because: `no answer after ${life.follow_ups} follow-ups` };
      }
      return { life: { ...life, reminded: true }, effects: ['remind'],
        because: `no answer in ${Math.round(timing.follow_up_after_ms / 86_400_000)} days: follow-up ${life.follow_ups + 1}` };
    }
    case 'no':
      return stepNo(life, event.cause);
    case 'take_over':
      return takeOver(life);
    case 'hand_back': {
      if (!life.handed_over) return { life, effects: [], because: 'the case is not handed over' };
      // A wait the owner held the case through starts again, so a timer that ran out meanwhile does not follow up the
      // moment it comes back.
      const next: OutreachCaseLife = { ...life, handed_over: false, state: life.state === 'escalated' ? 'waiting' : life.state,
        waiting_since: event.at, reminded: false };
      delete (next as { taken_over?: true }).taken_over;
      return { life: next, effects: life.closed ? [] : ['work_newest'], because: 'you handed the case back' };
    }
    case 'lead_answer':
    case 'lead_made':
      return { life, effects: [], because: 'an outreach case is no lead' };
    case 'booking_made':
    case 'booking_held':
    case 'booking_ended':
      return { life, effects: [], because: 'an outreach case keeps no booking' };
    case 'order':
      return { life, effects: [], because: 'an outreach case is about no order' };
    case 'invoice':
      return { life, effects: [], because: 'an outreach case is about no invoice' };
    case 'commitment':
    case 'errand_answer':
      return { life, effects: [], because: 'an outreach case is about no errand' };
    case 'store_order':
      return { life, effects: [], because: 'an outreach case is about no store order' };
    case 'tenant_request_done':
    case 'contractor_asked':
    case 'contractor_reply':
    case 'visit_cancelled':
    case 'visit_not_this':
      return { life, effects: [], because: 'an outreach case is no tenant\'s request' };
    case 'rent':
      return { life, effects: [], because: 'an outreach case keeps no rent' };
  }
};

/** D-410 slice 12a — when an outreach case's next timer comes due: its follow-up, or its close after the last; while its
 *  turn writes a follow-up, the close if none goes within another wait; none while it is closed, handed over or not
 *  waiting. */
export const outreachCaseNextTimerAt = (life: OutreachCaseLife, timing: OutreachTiming = OUTREACH_TIMING): number | undefined =>
  life.closed || life.handed_over || life.state !== 'waiting' ? undefined
    : life.waiting_since + (life.reminded === true ? 2 : 1) * timing.follow_up_after_ms;

/** D-410 slice 12b — why its book closed an invoice's case. */
const INVOICE_CLOSED_WORDS: Readonly<Record<Exclude<InvoiceFact, 'due_moved'>, string>> = {
  settled: 'its invoice was paid',
  credited: 'its invoice was credited',
  carried_forward: 'its invoice was carried to a later one',
};

/** D-410 slice 12b — one event in a getting-paid case (§7.5). Its reminders are notices about the client's own invoice
 *  (Purpose, §3.2), so the stop list does not hold them. Toward the owner on the client's word: one who says they paid
 *  is the owner's to check and record, since a payment only the client vouches for asks every time (§3.3), and one who
 *  pushes back is the owner's too, as is one its pass could not read, which may say either. Away from the owner only on
 *  its book: the invoice settled, credited or carried to a
 *  later one closes it. A date the client promises holds the reminders until the day after it, from an email that
 *  passed its sender check only (`authenticated`): what an email says moves a case away from reminding on that alone. */
export const stepGettingPaidCase = (
  life: GettingPaidCaseLife, event: AiAutomationCaseEvent, time_zone?: string,
  timing: GettingPaidTiming = GETTING_PAID_TIMING,
): AiAutomationCaseStep<GettingPaidCaseLife> => {
  // Done: its book closed it. A no that comes after (an ask answered late) moves nothing.
  const done = life.state === 'paid' || life.state === 'credited' || life.state === 'carried_forward';
  switch (event.kind) {
    case 'message': {
      const { read } = event;
      // A case the owner holds: the AI only drafts, and only the rank may still rise.
      if (life.handed_over) {
        return { life, effects: read.disputes === true ? ['raise', 'keep_going'] : ['keep_going'],
          because: 'a new message in a case you hold: the AI only drafts' };
      }
      // Slice 12b, its third part — what hands the case to the owner withdraws a reminder still waiting, as a promise does:
      // once they say they paid or push back it is moot, and the owner's yes to it would send nothing.
      const waiting = life.reminded === true;
      // A dispute is the owner's, even about an invoice its book already closed.
      if (read.disputes === true) {
        return { life: { ...life, state: 'disputed', handed_over: true, ...(waiting ? { reminded: false } : {}) },
          effects: [...(waiting ? ['withdraw' as const] : []), 'raise', 'surface', 'hand_over'],
          because: 'they dispute the invoice' };
      }
      if (life.closed) return { life, effects: ['keep_going'], because: 'a message about an invoice already closed' };
      // Slice 12b, its third part — a message its pass could not read: it may say they paid, or push back, and no
      // reminder may go past it unread. The owner's. One the pass read, saying none of the three, leaves the reminders
      // as they are, and is answered as any email in the case is.
      if (event.unread === true) {
        return { life: { ...life, handed_over: true, reminded: false },
          effects: [...(waiting ? ['withdraw' as const] : []), 'surface', 'hand_over'],
          because: 'they wrote about the invoice, and Recued could not read it: yours to read' };
      }
      if (read.says_paid === true) {
        return { life: { ...life, state: 'says_paid', handed_over: true, ...(waiting ? { reminded: false } : {}) },
          effects: [...(waiting ? ['withdraw' as const] : []), 'surface', 'hand_over'],
          because: 'they say they paid: yours to check and record' };
      }
      const promised = typeof read.promised_date === 'string' ? read.promised_date.trim() : '';
      const until = event.authenticated === true && promised !== ''
        ? gettingPaidDayAt(dayAfter(promised), time_zone, timing) : null;
      if (until !== null && until > event.at) {
        // What waits for its time is a reminder the promise makes moot.
        return {
          life: { ...life, state: 'promised', next_at: Math.max(life.next_at, until), reminded: false },
          effects: [
            ...(life.reminded === true ? ['withdraw' as const] : []),
            ...(until - event.at > timing.promise_told_after_ms ? ['surface' as const] : []),
            'keep_going',
          ],
          because: `they promised to pay by ${promised}`,
        };
      }
      return { life, effects: ['keep_going'], because: 'a new message from the client' };
    }
    case 'reply_sent': {
      if (life.closed) return { life, effects: [], because: 'a message in a closed case' };
      // The owner wrote in the thread: what waits is withdrawn, and the next reminder waits a full week from theirs.
      if (event.by === 'owner') {
        return { life: { ...life, next_at: Math.max(life.next_at, event.at + timing.every_ms), reminded: false },
          effects: ['withdraw'], because: 'you wrote in the thread' };
      }
      if (event.reminder !== true) return { life, effects: [], because: 'a reply went out' };
      return { life: { ...life, reminders: life.reminders + 1, reminded: false }, effects: [],
        because: `reminder ${life.reminders + 1} went out` };
    }
    case 'timer': {
      if (life.closed || life.handed_over || life.slot > timing.reminders) {
        return { life, effects: [], because: 'nothing waits on a timer' };
      }
      if (event.at < life.next_at) {
        return { life, effects: [], because: life.state === 'promised' ? 'waiting to the date they promised' : 'not yet due' };
      }
      const broken = life.state === 'promised';
      // Unpaid a week after its last reminder: the owner's, since a late fee or a write-off asks (§7.5).
      if (life.slot >= timing.reminders) {
        return { life: { ...life, state: 'overdue', slot: life.slot + 1, handed_over: true }, effects: ['surface', 'hand_over'],
          because: broken ? 'the date they promised passed, after its last reminder' : 'still unpaid after its last reminder' };
      }
      // A reviewed selection keeps the displayed dates even after downtime or a promise.
      // Each slot lasts its scheduled minute. A missed slot never creates a fresh ask.
      if (event.remaining_invoice_slots_only && (event.at >= life.next_at + 60_000
        || life.next_at !== life.due_at + life.slot * timing.every_ms)) {
        let slot = life.slot;
        while (slot < timing.reminders && life.due_at + slot * timing.every_ms + 60_000 <= event.at) slot++;
        const next_at = life.due_at + slot * timing.every_ms;
        if (slot < timing.reminders && next_at <= event.at) {
          return {life:{...life,state:'due',slot:slot+1,reminded:true,next_at:next_at+timing.every_ms},
            effects:life.reminded ? ['withdraw','remind'] : ['remind'],because:'the next reviewed reminder is due'};
        }
        return {life:{...life,state:'due',slot,reminded:false,next_at},
          effects:life.reminded ? ['withdraw'] : [],because:'skipped elapsed reminder dates'};
      }
      // A timer that came late (the server was off) asks one reminder, and the next a full week after it. One still
      // waiting for its time is withdrawn first: a new one says how late it is now.
      const following = life.next_at + timing.every_ms;
      return {
        life: { ...life, state: 'due', slot: life.slot + 1, reminded: true,
          next_at: following > event.at ? following : event.at + timing.every_ms },
        effects: life.reminded === true ? ['withdraw', 'remind'] : ['remind'],
        because: broken ? 'the date they promised passed: a reminder' : `reminder ${life.slot + 1} is due`,
      };
    }
    case 'no':
      return done ? { life, effects: [], because: 'its invoice is closed' } : stepNo(life, event.cause);
    case 'take_over':
      return takeOver(life);
    case 'hand_back': {
      if (!life.handed_over) return { life, effects: [], because: 'the case is not handed over' };
      // Back where its schedule stands. A time that came while you held it starts a full week from now, so nothing goes
      // the moment the case comes back; one still ahead stays.
      const held = life.state === 'escalated' || life.state === 'says_paid' || life.state === 'disputed';
      const next: GettingPaidCaseLife = {
        ...life, handed_over: false,
        state: held ? (life.slot > 0 || life.reminders > 0 ? 'due' : 'sent') : life.state,
        next_at: life.next_at > event.at ? life.next_at : event.at + timing.every_ms,
      };
      delete (next as { taken_over?: true }).taken_over;
      return { life: next, effects: life.closed ? [] : ['work_newest'], because: 'you handed the case back' };
    }
    case 'lead_answer':
    case 'lead_made':
      return { life, effects: [], because: 'an invoice\'s case is no lead' };
    case 'booking_made':
    case 'booking_held':
    case 'booking_ended':
      return { life, effects: [], because: 'an invoice\'s case keeps no booking' };
    case 'order':
      return { life, effects: [], because: 'an invoice\'s case is about no order' };
    case 'commitment':
    case 'errand_answer':
      return { life, effects: [], because: 'an invoice\'s case is about no errand' };
    case 'store_order':
      return { life, effects: [], because: 'an invoice\'s case is about no store order' };
    case 'tenant_request_done':
    case 'contractor_asked':
    case 'contractor_reply':
    case 'visit_cancelled':
    case 'visit_not_this':
      return { life, effects: [], because: 'an invoice\'s case is no tenant\'s request' };
    case 'rent':
      return { life, effects: [], because: 'an invoice\'s case keeps no rent' };
    case 'invoice': {
      if (event.fact === 'due_moved') {
        if (life.closed || event.due_at === undefined) return { life, effects: [], because: 'its due date moved' };
        // Before its first reminder, that reminder follows the new date; after, a later one holds what comes next until
        // it, and an earlier one changes nothing already planned.
        // An unanswered reminder has used a slot but has not gone out. If the invoice is no longer due,
        // withdraw the old request and use that same slot when the new date arrives.
        if (life.reminded && !life.handed_over && life.slot > 0 && event.due_at > event.at) {
          return {
            life: { ...life, state: life.slot === 1 ? 'sent' : 'due', due_at: event.due_at, next_at: event.due_at,
              slot: life.slot - 1, reminded: false },
            effects: ['withdraw'], because: 'the invoice is no longer due',
          };
        }
        const first = life.state === 'sent' && life.slot === 0;
        return { life: { ...life, due_at: event.due_at, next_at: first ? event.due_at : Math.max(life.next_at, event.due_at) },
          effects: [], because: 'its due date moved' };
      }
      if (done) return { life, effects: [], because: 'its invoice is already closed' };
      return { life: { ...life, state: event.fact === 'settled' ? 'paid' : event.fact, closed: true },
        effects: ['withdraw', 'close'], because: INVOICE_CLOSED_WORDS[event.fact] };
    }
  }
};

/** D-410 slice 12b — when a getting-paid case next acts: its next reminder, overdue after the last, or the day after a
 *  date its client promised; none while it is closed or handed over, or once it was found unpaid after the last. */
export const gettingPaidCaseNextTimerAt = (
  life: GettingPaidCaseLife, timing: GettingPaidTiming = GETTING_PAID_TIMING,
): number | undefined => (life.closed || life.handed_over || life.slot > timing.reminders ? undefined : life.next_at);

/** D-410 slice 12c — one event in an errand case (§7.5, ruling 30). It asks the owner, never a company: Keep it or Cancel
 *  it a week before a renewal, whether they paid a bill the day after it was due. Keep it and Paid settle its commitment
 *  (`fulfil`); Cancel it sets the case's turn to the cancellation (`cancel`), and the company's confirmation closes it.
 *  Nothing it does pays or cancels anything. A company's email that asks something is answered by a draft in the
 *  owner's voice, which asks before it goes (§4's ⚠, §6). */
export const stepErrandCase = (
  life: ErrandCaseLife, event: AiAutomationCaseEvent, time_zone?: string, timing: ErrandTiming = ERRAND_TIMING,
): AiAutomationCaseStep<ErrandCaseLife> => {
  switch (event.kind) {
    case 'message': {
      if (life.handed_over) {
        return { life, effects: ['keep_going'], because: 'a new message in a case you hold: the AI only drafts' };
      }
      // One its pass could not read may ask something that nothing answers: the owner's to read.
      if (event.unread === true) {
        return { life, effects: ['surface'], because: 'the company wrote, and Recued could not read it: yours to read' };
      }
      if (event.read.asks_something === true) {
        return { life, effects: ['keep_going'], because: 'the company asks you something: a reply in your voice, for your yes' };
      }
      return { life, effects: [], because: 'the company wrote, asking nothing' };
    }
    case 'reply_sent':
      return { life, effects: [], because: event.by === 'owner' ? 'you wrote to them' : 'a reply went out' };
    case 'timer': {
      if (life.closed || life.handed_over || life.state === 'asked' || life.state === 'cancelling') {
        return { life, effects: [], because: 'nothing waits on a timer' };
      }
      if (event.at < life.next_at) return { life, effects: [], because: 'not yet time to ask' };
      return {
        life: { ...life, state: 'asked', asks: life.asks + 1 }, effects: ['surface'], errand_ask: true,
        because: life.kind === 'renewal' ? 'it renews soon: keep it, or cancel it?'
          : life.asks === 0 ? 'its due date passed, and no email said it was paid: did you pay it?'
            : 'not paid yet, you said: did you pay it now?',
      };
    }
    case 'errand_answer': {
      // An answer counts only to the ask that is open: one answered late, after the case moved on, moves nothing.
      if (life.closed || life.state !== 'asked') return { life, effects: [], because: 'no ask of its is open' };
      if (!(AI_AUTOMATION_ERRAND_ANSWERS[life.kind] as readonly string[]).includes(event.answer)) {
        return { life, effects: [], because: 'an answer to another kind of errand' };
      }
      switch (event.answer) {
        case 'keep':
          return { life: { ...life, state: 'kept', closed: true }, effects: ['close'], fulfil: true, because: 'you keep it' };
        case 'paid':
          return { life: { ...life, state: 'paid', closed: true }, effects: ['close'], fulfil: true, because: 'you paid it' };
        case 'cancel':
          return { life: { ...life, state: 'cancelling' }, effects: ['keep_going'], cancel: true,
            because: 'you cancel it: how to, and a draft for your yes if they take email' };
        case 'not_yet':
          // Left to the owner after the last ask: D-269 keeps telling them it is overdue.
          if (life.asks >= timing.asks) {
            return { life: { ...life, state: 'unpaid', handed_over: true }, effects: ['hand_over'],
              because: `not paid yet, after ${life.asks} asks: yours from here` };
          }
          return { life: { ...life, state: 'unpaid', next_at: event.at + timing.again_after_ms }, effects: [],
            because: 'not paid yet: asked again in a week' };
      }
    }
    case 'commitment': {
      if (event.fact === 'moved') {
        const due_at = event.due_on === undefined ? null : errandDayAt(event.due_on, time_zone, timing);
        const ask_at = event.due_on === undefined ? null : errandAskAt(life.kind, event.due_on, time_zone, timing);
        if (life.closed || due_at === null || ask_at === null) return { life, effects: [], because: 'its date moved' };
        // Not asked yet: the ask follows the new date. Asked, or not paid yet: a later date holds the next ask until it.
        const next_at = life.state === 'noted' ? Math.max(ask_at, event.at) : Math.max(life.next_at, ask_at);
        return { life: { ...life, due_at, next_at }, effects: [], because: 'its date moved' };
      }
      if (life.closed) return { life, effects: [], because: 'its errand is already closed' };
      switch (event.fact) {
        case 'done':
          return { life: { ...life, state: life.kind === 'bill' ? 'paid' : 'ended', closed: true },
            effects: ['withdraw', 'close'], because: 'it was marked done' };
        case 'cancelled':
          // Only the company's email says the subscription was cancelled: a commitment cancelled by anyone else is
          // closed, and says no more than that.
          return event.confirmed === true
            ? { life: { ...life, state: 'cancelled', closed: true }, effects: ['withdraw', 'close'],
              because: 'they confirmed it is cancelled' }
            : { life: { ...life, state: 'ended', closed: true }, effects: ['withdraw', 'close'],
              because: 'it was closed in your commitments' };
        case 'expired': {
          // Its date came. Cancelling with no confirmation by then, it may have renewed: the owner is told.
          const unconfirmed = life.state === 'cancelling';
          return {
            life: { ...life, state: 'lapsed', closed: true },
            effects: unconfirmed ? ['withdraw', 'surface', 'close'] : ['withdraw', 'close'],
            because: unconfirmed ? 'its date came with no confirmation that it was cancelled: it may have renewed'
              : 'its date came with no decision',
          };
        }
        case 'deleted':
          return { life: { ...life, state: 'ended', closed: true }, effects: ['withdraw', 'close'],
            because: 'it was deleted from your commitments' };
      }
    }
    case 'no':
      return life.closed ? { life, effects: [], because: 'its errand is closed' } : stepNo(life, event.cause);
    case 'take_over':
      return takeOver(life);
    case 'hand_back': {
      if (!life.handed_over) return { life, effects: [], because: 'the case is not handed over' };
      // Back where it stood. An ask taking it over withdrew, or a no left, asks again at its time, or at once if that
      // came while the owner held it: asking the owner sends nothing to anyone.
      const reask = life.state === 'asked' || life.state === 'escalated';
      const next: ErrandCaseLife = {
        ...life, handed_over: false,
        state: reask ? (life.kind === 'bill' && life.asks > 0 ? 'unpaid' : 'noted') : life.state,
        next_at: Math.max(life.next_at, event.at),
      };
      delete (next as { taken_over?: true }).taken_over;
      return { life: next, effects: life.closed ? [] : ['work_newest'], because: 'you handed the case back' };
    }
    case 'lead_answer':
    case 'lead_made':
      return { life, effects: [], because: 'an errand\'s case is no lead' };
    case 'booking_made':
    case 'booking_held':
    case 'booking_ended':
      return { life, effects: [], because: 'an errand\'s case keeps no booking' };
    case 'order':
      return { life, effects: [], because: 'an errand\'s case is about no order' };
    case 'invoice':
      return { life, effects: [], because: 'an errand\'s case is about no invoice' };
    case 'store_order':
      return { life, effects: [], because: 'an errand\'s case is about no store order' };
    case 'tenant_request_done':
    case 'contractor_asked':
    case 'contractor_reply':
    case 'visit_cancelled':
    case 'visit_not_this':
      return { life, effects: [], because: 'an errand\'s case is no tenant\'s request' };
    case 'rent':
      return { life, effects: [], because: 'an errand\'s case keeps no rent' };
  }
};

/** D-410 slice 12c — when an errand case next asks: none while it is closed or handed over, or waits on the owner's
 *  answer or on the company's confirmation. */
export const errandCaseNextTimerAt = (life: ErrandCaseLife): number | undefined =>
  (life.closed || life.handed_over || life.state === 'asked' || life.state === 'cancelling' ? undefined : life.next_at);

/** When the case's next timer comes due, if one runs: none while it is closed or handed over (its timers stop). */
export const supportCaseNextTimerAt = (life: SupportCaseLife, timing: SupportTiming = SUPPORT_TIMING): number | undefined => {
  if (life.closed || life.handed_over || life.waiting_since === undefined) return undefined;
  return life.reminded === true
    ? life.waiting_since + timing.close_after_ms
    : life.waiting_since + timing.remind_after_ms;
};

/** D-410 part 5a — what a sales case steps by: the lead's variables the owner requires (§7.3), and its timer. */
export interface SalesStepSettings {
  readonly required: readonly SalesLeadVariable[];
  readonly timing?: SalesTiming;
}

/** D-410 part 5a — one event in a sales case (§7.3). Toward the owner on the AI's reading alone: a sender who asks for
 *  terms the owner's notes do not offer hands the case over, so the AI never promises a price or a date the owner does
 *  not offer. Toward a lead only on the playbook's condition: every required variable read from mail that passed its
 *  sender check. Becoming a lead surfaces the case once. */
export const stepSalesCase = (
  life: SalesCaseLife, event: AiAutomationCaseEvent, settings: SalesStepSettings,
): AiAutomationCaseStep<SalesCaseLife> => {
  const timing = settings.timing ?? SALES_TIMING;
  switch (event.kind) {
    case 'message': {
      const { read } = event;
      let next: SalesCaseLife = { ...life, quiet_since: event.at };
      if (life.closed) next = { ...next, closed: false, reopened: life.reopened + 1 };
      if (event.authenticated === true) {
        const got = SALES_LEAD_VARIABLES.filter((name) => {
          const value = read[name];
          return typeof value === 'string' && value.trim() !== '';
        });
        const before = life.read_checked ?? [];
        if (got.some((name) => !before.includes(name))) {
          next = { ...next, read_checked: SALES_LEAD_VARIABLES.filter((name) => before.includes(name) || got.includes(name)) };
        }
      }
      // D-410 part 5b — the case reaches its lead once: every reading the owner requires, read from mail that passed its
      // sender check, whatever else the message does (the owner's choice, 2026-12-05: every case reaching a lead asks).
      // On the listed terms it is qualified; asking off them it is handed over as well and is still a lead; in a case the
      // owner holds it is one too. Its ask goes once, as `surface` with `lead`: a case the owner said is not one keeps
      // its `qualified_at`, so it is not asked again.
      const reached = next.qualified_at === undefined && settings.required.length > 0
        && settings.required.every((name) => next.read_checked?.includes(name) === true);
      if (reached) next = { ...next, qualified_at: event.at, ...(next.state === 'inquiring' ? { state: 'qualified' as const } : {}) };
      const lead = reached ? { lead: true as const } : {};
      // A case the owner holds: the AI drafts, and only the rank may still rise; a lead reached in it still asks.
      if (next.handed_over) {
        const effects: AiAutomationCaseEffect[] = [...(read.off_terms === true ? ['raise' as const] : []),
          ...(reached ? ['surface' as const] : []), 'keep_going'];
        return {
          life: next, effects, ...lead,
          because: reached
            ? 'a lead, in a case you hold: everything you require was read from mail that passed its sender check'
            : 'a new message in a case you hold: the AI only drafts',
        };
      }
      if (read.off_terms === true) {
        return { ...escalate(next, 'the customer asks for terms your notes do not offer', ['raise', 'surface', 'hand_over']), ...lead };
      }
      if (reached) {
        return {
          life: next, effects: ['surface', 'keep_going'], lead: true,
          because: 'a lead: everything you require was read from mail that passed its sender check',
        };
      }
      return {
        life: next, effects: ['keep_going'],
        because: life.closed ? 'the customer wrote again, and the case reopened' : 'a new message from the customer',
      };
    }
    case 'reply_sent': {
      if (life.closed) return { life, effects: [], because: 'a reply in a closed case' };
      const next: SalesCaseLife = { ...life, quiet_since: event.at };
      // The owner answered in the thread: what waits in the case is withdrawn, and the case is not taken over (§7).
      return event.by === 'owner'
        ? { life: next, effects: ['withdraw'], because: 'the owner replied in the thread' }
        : { life: next, effects: [], because: 'a reply went out' };
    }
    case 'timer': {
      if (life.closed || life.handed_over || life.quiet_since === undefined) {
        return { life, effects: [], because: 'nothing waits on a timer' };
      }
      if (event.at >= life.quiet_since + timing.quiet_close_after_ms) {
        return { life: { ...life, closed: true }, effects: ['close'], because: 'nobody wrote in the case for 30 days' };
      }
      return { life, effects: [], because: 'not yet due' };
    }
    case 'no':
      return stepNo(life, event.cause);
    case 'take_over':
      return takeOver(life);
    case 'hand_back': {
      if (!life.handed_over) return { life, effects: [], because: 'the case is not handed over' };
      const next: SalesCaseLife = {
        ...life, handed_over: false,
        // A lead handed back is a lead again; a case escalated before it was one, or that the owner said is not one,
        // is asking again.
        state: life.state === 'escalated'
          ? (life.qualified_at !== undefined && life.lead !== 'not_a_lead' ? 'qualified' : 'inquiring') : life.state,
        // The quiet the owner held the case through starts again: a timer that ran out meanwhile must not close the
        // case the moment it comes back.
        ...(life.quiet_since !== undefined ? { quiet_since: event.at } : {}),
      };
      delete (next as { taken_over?: true }).taken_over;
      return { life: next, effects: life.closed ? [] : ['work_newest'], because: 'you handed the case back' };
    }
    case 'lead_answer': {
      // D-410 part 5b — the owner's answer to the lead's ask: made, or not a lead, which takes a case qualified on the
      // terms back to asking. Neither moves the case toward the owner or away: one off the terms stays theirs.
      if (event.answer === 'created') {
        return {
          life: {
            ...life, lead: 'created',
            ...(event.task_id !== undefined ? { lead_task_id: event.task_id } : {}),
            ...(event.record !== undefined ? { lead_record: event.record } : {}),
            ...(event.record === undefined && event.run !== undefined ? { lead_run: event.run } : {}),
          },
          effects: [], because: 'you made it a lead',
        };
      }
      return {
        life: { ...life, lead: 'not_a_lead', state: life.state === 'qualified' ? 'inquiring' : life.state },
        effects: [], because: 'you said it is not a lead',
      };
    }
    case 'lead_made': {
      // D-410 part 5b, step 2 (ii) — the run the case keeps made the record: the case keeps the record in its place, made
      // when the run was sent. Another run's (an earlier attempt's, or one the case no longer keeps) moves nothing.
      const run = life.lead_run;
      if (run === undefined || run.run_id !== event.run_id) {
        return { life, effects: [], because: 'its lead is not that run' };
      }
      // An id the case could not keep (`createdAs`) leaves the run: kept, it would read back as no lead at all.
      if (event.id === '' || event.id.length > 256) return { life, effects: [], because: 'its CRM named no record it can keep' };
      const { lead_run: _kept, ...rest } = life;
      return {
        life: { ...rest, lead_record: { create: run.create, id: event.id, made_at: run.made_at } },
        effects: [], because: 'your CRM made its lead',
      };
    }
    case 'booking_made':
    case 'booking_held':
    case 'booking_ended':
      // D-410 part 5c, step 3b — a case moved out of booking since its call: the call went, and the case keeps nothing.
      return { life, effects: [], because: 'a sales case keeps no booking' };
    case 'order':
      return { life, effects: [], because: 'a sales case is about no order' };
    case 'invoice':
      return { life, effects: [], because: 'a sales case is about no invoice' };
    case 'commitment':
    case 'errand_answer':
      return { life, effects: [], because: 'a sales case is about no errand' };
    case 'store_order':
      return { life, effects: [], because: 'a sales case is about no store order' };
    case 'tenant_request_done':
    case 'contractor_asked':
    case 'contractor_reply':
    case 'visit_cancelled':
    case 'visit_not_this':
      return { life, effects: [], because: 'a sales case is no tenant\'s request' };
    case 'rent':
      return { life, effects: [], because: 'a sales case keeps no rent' };
  }
};

/** When a sales case's next timer comes due, if one runs: none while it is closed or handed over (its timers stop). */
export const salesCaseNextTimerAt = (life: SalesCaseLife, timing: SalesTiming = SALES_TIMING): number | undefined =>
  life.closed || life.handed_over || life.quiet_since === undefined ? undefined : life.quiet_since + timing.quiet_close_after_ms;

/** D-410 part 5c — one event in a booking case (§7.5). The customer writing keeps it going, and reopens one closed; a
 *  no hands it over, as in every playbook; nobody writing for 30 days closes it. A booking made, moved or cancelled
 *  moves it on (its third step). */
export const stepBookingCase = (
  life: BookingCaseLife, event: AiAutomationCaseEvent, timing: BookingTiming = BOOKING_TIMING,
  /** Step 4b — the owner's notice period: a move or cancel less than this before the booking surfaces (§7.5). */
  notice_ms: number = 24 * 60 * 60_000,
): AiAutomationCaseStep<BookingCaseLife> => {
  switch (event.kind) {
    case 'message': {
      const next: BookingCaseLife = life.closed
        ? { ...life, quiet_since: event.at, closed: false, reopened: life.reopened + 1 }
        : { ...life, quiet_since: event.at };
      if (next.handed_over) return { life: next, effects: ['keep_going'], because: 'a new message in a case you hold: the AI only drafts' };
      return {
        life: next, effects: ['keep_going'],
        because: life.closed ? 'the customer wrote again, and the case reopened' : 'a new message from the customer',
      };
    }
    case 'reply_sent': {
      if (life.closed) return { life, effects: [], because: 'a reply in a closed case' };
      const next: BookingCaseLife = { ...life, quiet_since: event.at };
      return event.by === 'owner'
        ? { life: next, effects: ['withdraw'], because: 'the owner replied in the thread' }
        : { life: next, effects: [], because: 'a reply went out' };
    }
    case 'timer': {
      if (life.closed || life.handed_over || life.quiet_since === undefined) {
        return { life, effects: [], because: 'nothing waits on a timer' };
      }
      if (event.at >= life.quiet_since + timing.quiet_close_after_ms) {
        // Step 3b — a case whose booking was made, moved or cancelled is done when it closes (§7.5).
        const done = life.state === 'booked' || life.state === 'moved' || life.state === 'cancelled' || life.state === 'no_show';
        return {
          life: { ...life, closed: true, ...(done ? { state: 'done' as const } : {}) }, effects: ['close'],
          because: 'nobody wrote in the case for 30 days',
        };
      }
      return { life, effects: [], because: 'not yet due' };
    }
    case 'no':
      return stepNo(life, event.cause);
    case 'take_over':
      return takeOver(life);
    case 'hand_back': {
      if (!life.handed_over) return { life, effects: [], because: 'the case is not handed over' };
      const next: BookingCaseLife = {
        ...life, handed_over: false,
        // Step 3b — one that keeps a booking is booked again; one that keeps none asks for a time.
        state: life.state === 'escalated' ? (life.booking !== undefined ? 'booked' : 'requested') : life.state,
        // The quiet the owner held the case through starts again, as in sales.
        ...(life.quiet_since !== undefined ? { quiet_since: event.at } : {}),
      };
      delete (next as { taken_over?: true }).taken_over;
      return { life: next, effects: life.closed ? [] : ['work_newest'], because: 'you handed the case back' };
    }
    case 'lead_answer':
    case 'lead_made':
      return { life, effects: [], because: 'a booking case is no lead' };
    case 'booking_held':
      return { life: { ...life, booking_run: event.run }, effects: [], because: 'its booking waits for your answer' };
    case 'booking_ended': {
      if (life.booking_run?.run_id !== event.run_id) return { life, effects: [], because: 'its booking is not that run' };
      const { booking_run: _run, ...rest } = life;
      return { life: rest, effects: [], because: 'its booking was not made' };
    }
    case 'booking_made': {
      // A run the case no longer keeps (another attempt's) moves nothing.
      if (event.run_id !== undefined && life.booking_run?.run_id !== event.run_id) {
        return { life, effects: [], because: 'its booking is not that run' };
      }
      const { booking_run: _run, booking: _kept, ...rest } = life;
      // Step 4b — a booking moved or cancelled less than the owner's notice period before it surfaces (§7.5).
      const was = life.booking?.start;
      const late = event.action !== 'book' && was !== undefined && was > event.at && was - event.at < notice_ms;
      const told = late ? { effects: ['surface' as const] } : { effects: [] as AiAutomationCaseEffect[] };
      if (event.action === 'cancel') {
        return { life: { ...rest, state: 'cancelled' }, ...told,
          because: late ? 'its booking was cancelled inside your notice period' : 'its booking was cancelled' };
      }
      // A booking made or moved whose answer named no booking leaves the case as it was: it keeps nothing it cannot act on.
      if (event.booking === undefined) return { life: rest, effects: [], because: 'its app named no booking' };
      return {
        life: { ...rest, state: event.action === 'book' ? 'booked' : 'moved', booking: event.booking }, ...told,
        because: event.action === 'book' ? 'it booked the time'
          : late ? 'it moved the booking inside your notice period' : 'it moved the booking',
      };
    }
    case 'order':
      return { life, effects: [], because: 'a booking case is about no order' };
    case 'invoice':
      return { life, effects: [], because: 'a booking case is about no invoice' };
    case 'commitment':
    case 'errand_answer':
      return { life, effects: [], because: 'a booking case is about no errand' };
    case 'store_order':
      return { life, effects: [], because: 'a booking case is about no store order' };
    case 'tenant_request_done':
    case 'contractor_asked':
    case 'contractor_reply':
    case 'visit_cancelled':
    case 'visit_not_this':
      return { life, effects: [], because: 'a booking case is no tenant\'s request' };
    case 'rent':
      return { life, effects: [], because: 'a booking case keeps no rent' };
  }
};

/** D-410 part 5d — one event in an order's case (§7.6). It reads no mail and waits on no timer; its order's facts move
 *  it: the document made, then delivered, which closes it. A cancel or a refund surfaces and closes it, and a dispute
 *  surfaces it at Important at least, its deadline being the owner's (§7.5, §2). A no hands it over, as in every
 *  playbook; handed back, it carries on from where its order stands. */
export const stepOrderCase = (life: OrderCaseLife, event: AiAutomationCaseEvent): AiAutomationCaseStep<OrderCaseLife> => {
  // Done: its document sent, or its order cancelled or refunded. Step 3b — a no that comes after (an ask answered late)
  // moves nothing: the order's end is the case's.
  const done = life.state === 'delivered' || life.state === 'cancelled' || life.state === 'refunded';
  switch (event.kind) {
    case 'message':
    case 'reply_sent':
      return { life, effects: [], because: 'an order\'s case reads no mail' };
    case 'timer':
      return { life, effects: [], because: 'nothing waits on a timer' };
    case 'no':
      return done ? { life, effects: [], because: 'its order is done' } : stepNo(life, event.cause);
    case 'take_over':
      return takeOver(life);
    case 'hand_back': {
      if (!life.handed_over) return { life, effects: [], because: 'the case is not handed over' };
      const next: OrderCaseLife = {
        ...life, handed_over: false,
        state: life.state === 'escalated' ? (life.artifact_hash !== undefined ? 'made' : 'paid') : life.state,
      };
      delete (next as { taken_over?: true }).taken_over;
      return { life: next, effects: life.closed ? [] : ['keep_going'], because: 'you handed the case back' };
    }
    case 'lead_answer':
    case 'lead_made':
      return { life, effects: [], because: 'an order\'s case is no lead' };
    case 'booking_made':
    case 'booking_held':
    case 'booking_ended':
      return { life, effects: [], because: 'an order\'s case keeps no booking' };
    case 'order': {
      switch (event.fact) {
        case 'made': {
          if (done) return { life, effects: [], because: 'a document made for an order already done' };
          const artifact_hash = event.artifact_hash ?? life.artifact_hash;
          // D-410 slice 11 — its draft as read, kept with that document alone: another document's draft says nothing of it.
          const read = event.artifact_hash !== undefined && event.draft_placeholders !== undefined
            ? aiAutomationOrderDraftOf({ artifact_hash: event.artifact_hash, placeholders: event.draft_placeholders }) : undefined;
          const draft = read ?? (life.draft !== undefined && life.draft.artifact_hash === artifact_hash ? life.draft : undefined);
          const next: OrderCaseLife = {
            ...life, ...(life.state === 'paid' ? { state: 'made' as const } : {}),
            ...(event.artifact_hash !== undefined ? { artifact_hash: event.artifact_hash } : {}),
          };
          delete (next as { draft?: AiAutomationOrderDraft }).draft;
          return { life: draft !== undefined ? { ...next, draft } : next, effects: [], because: 'its document was made' };
        }
        case 'delivered':
          return { life: { ...life, state: 'delivered', closed: true }, effects: ['close'], because: 'its document was sent' };
        case 'delivery_failed':
          return { life, effects: ['surface'], because: 'its document could not be sent' };
        // D-410 part 5d, step 3b — its run made no document: the order waits for the owner, as it did.
        case 'not_made':
          return { life, effects: done ? [] : ['surface'], because: 'its document could not be made' };
        // Step 3b — closed with no notice of its own: D-200 tells the owner of a refund itself, and a cancel is the
        // owner's own run. What still waited in the case is withdrawn, saying why.
        case 'cancelled':
        case 'refunded':
          return {
            life: { ...life, state: event.fact, closed: true }, effects: ['close'],
            because: event.fact === 'cancelled' ? 'its order was cancelled' : 'its payment was refunded',
          };
        // D-410 ruling 33 — told by a read of its processor's disputes: the same dispute read again moves nothing.
        case 'disputed': {
          const dispute_id = isAiAutomationDisputeId(event.dispute_id) ? event.dispute_id : undefined;
          if (dispute_id !== undefined && life.dispute_id === dispute_id) {
            return { life, effects: [], because: 'its dispute was told already' };
          }
          return {
            life: { ...life, state: 'disputed', ...(dispute_id !== undefined ? { dispute_id } : {}) },
            effects: ['surface', 'raise'],
            because: `its payment is disputed${event.due_on !== undefined && event.due_on !== aiAutomationDayWords(event.due_on)
              ? `, and its response is due by ${aiAutomationDayWords(event.due_on)}` : ''}`,
          };
        }
      }
    }
    case 'invoice':
      return { life, effects: [], because: 'an order\'s case is about no invoice' };
    case 'commitment':
    case 'errand_answer':
      return { life, effects: [], because: 'an order\'s case is about no errand' };
    case 'store_order':
      return { life, effects: [], because: 'an order\'s case is about no store order' };
    case 'tenant_request_done':
    case 'contractor_asked':
    case 'contractor_reply':
    case 'visit_cancelled':
    case 'visit_not_this':
      return { life, effects: [], because: 'an order\'s case is no tenant\'s request' };
    case 'rent':
      return { life, effects: [], because: 'an order\'s case keeps no rent' };
  }
};

/** When a booking case's next timer comes due, if one runs: none while it is closed or handed over. */
export const bookingCaseNextTimerAt = (life: BookingCaseLife, timing: BookingTiming = BOOKING_TIMING): number | undefined =>
  life.closed || life.handed_over || life.quiet_since === undefined ? undefined : life.quiet_since + timing.quiet_close_after_ms;

/** D-410 part 5a — what a case steps by, from its automation's settings: the lead's variables the owner requires. */
export interface AiAutomationCaseStepSettings {
  readonly sales_required?: readonly SalesLeadVariable[];
  /** D-410 part 5c, step 4b — a booking case's notice period, in milliseconds (`aiAutomationBookingNoticeMs`). */
  readonly booking_notice_ms?: number;
  /** D-410 slice 12b — where the owner is (IANA), for the day after a date a client promised. Absent: UTC. */
  readonly time_zone?: string;
}

/** D-410 slice 12g — one event in a comment's case (ruling 35). A commenter's comment, as its pass read it, keeps it going,
 *  opening it again when it had closed; a reply under it answers it, and the owner's own, made at YouTube, withdraws what
 *  waits; 30 quiet days close it. A no, a take-over and a hand-back go as in every playbook. */
export const stepCommentCase = (
  life: CommentCaseLife, event: AiAutomationCaseEvent, timing: CommentTiming = COMMENT_TIMING,
): AiAutomationCaseStep<CommentCaseLife> => {
  switch (event.kind) {
    case 'message': {
      let next: CommentCaseLife = { ...life, quiet_since: event.at, ...(life.state === 'answered' ? { state: 'open' as const } : {}) };
      if (life.closed) next = { ...next, closed: false, reopened: life.reopened + 1 };
      if (next.handed_over) {
        return { life: next, effects: ['keep_going'], because: 'a new comment in a case you hold: the AI only drafts' };
      }
      return {
        life: next, effects: ['keep_going'],
        because: life.closed ? 'someone commented again, and the case opened again' : 'a new comment',
      };
    }
    case 'reply_sent': {
      if (life.closed) return { life, effects: [], because: 'a reply in a closed case' };
      const id = event.by === 'automation' && isYouTubeCommentId(event.comment_id) ? event.comment_id : undefined;
      const next: CommentCaseLife = {
        ...life, quiet_since: Math.max(life.quiet_since ?? 0, event.at),
        ...(life.state === 'open' && !(event.by === 'automation' && event.newer_comment) ? { state: 'answered' as const } : {}),
        ...(id !== undefined ? { posted: [...life.posted.filter((one) => one !== id), id].slice(-COMMENT_POSTED_KEPT) } : {}),
      };
      // The owner answered at YouTube: what waits in the case is withdrawn, and the case is not taken over (§7).
      return event.by === 'owner'
        ? { life: { ...next, reply_revision: (life.reply_revision ?? 0) + 1 }, effects: ['withdraw'], because: 'you answered under the comment' }
        : { life: next, effects: [], because: 'a reply went under the comment' };
    }
    case 'timer': {
      if (life.closed || life.handed_over || life.quiet_since === undefined) {
        return { life, effects: [], because: 'nothing waits on a timer' };
      }
      if (event.at >= life.quiet_since + timing.quiet_close_after_ms) {
        return { life: { ...life, closed: true }, effects: ['close'], because: 'nobody wrote in its thread for 30 days' };
      }
      return { life, effects: [], because: 'not yet due' };
    }
    case 'no':
      return stepNo(life, event.cause);
    case 'take_over':
      return takeOver({ ...life, reply_revision: (life.reply_revision ?? 0) + 1 });
    case 'hand_back': {
      if (!life.handed_over) return { life, effects: [], because: 'the case is not handed over' };
      const next: CommentCaseLife = {
        ...life, handed_over: false, ...(life.state === 'escalated' ? { state: 'open' as const } : {}),
        // The quiet the owner held the case through starts again, as in a sales case.
        ...(life.quiet_since !== undefined ? { quiet_since: event.at } : {}),
      };
      delete (next as { taken_over?: true }).taken_over;
      return { life: next, effects: life.closed ? [] : ['work_newest'], because: 'you handed the case back' };
    }
    case 'lead_answer':
    case 'lead_made':
      return { life, effects: [], because: 'a comment\'s case is no lead' };
    case 'booking_made':
    case 'booking_held':
    case 'booking_ended':
      return { life, effects: [], because: 'a comment\'s case keeps no booking' };
    case 'order':
      return { life, effects: [], because: 'a comment\'s case is no paid document\'s' };
    case 'store_order':
      return { life, effects: [], because: 'a comment\'s case is about no store order' };
    case 'invoice':
      return { life, effects: [], because: 'a comment\'s case is about no invoice' };
    case 'commitment':
    case 'errand_answer':
      return { life, effects: [], because: 'a comment\'s case is about no errand' };
    case 'tenant_request_done':
    case 'contractor_asked':
    case 'contractor_reply':
    case 'visit_cancelled':
    case 'visit_not_this':
      return { life, effects: [], because: 'a comment\'s case is no tenant\'s request' };
    case 'rent':
      return { life, effects: [], because: 'a comment\'s case keeps no rent' };
  }
};

/** D-410 slice 12g — when a comment's case's quiet ends: 30 days after its thread last moved, unless it is closed or the
 *  owner holds it. */
export const commentCaseNextTimerAt = (life: CommentCaseLife, timing: CommentTiming = COMMENT_TIMING): number | undefined =>
  life.closed || life.handed_over || life.quiet_since === undefined ? undefined : life.quiet_since + timing.quiet_close_after_ms;

/** D-410 part 5a — one event in a case, by its playbook. */
/** D-410 slice 12d — a read moves a store order's case (ruling 31), and nothing else does: it reads no mail, waits on no
 *  timer and asks nothing. */
export const stepStoreOrderCase = (
  life: StoreOrderCaseLife, event: AiAutomationCaseEvent,
): AiAutomationCaseStep<StoreOrderCaseLife> => {
  switch (event.kind) {
    case 'store_order':
      return stepStoreOrderRead(life, event.read, event.late, event.at);
    case 'message':
    case 'reply_sent':
      return { life, effects: [], because: 'a store order\'s case reads no mail' };
    // D-410 slice 12d, its second part — the sweep's timer: a sent order's case stops following it once
    // `STORE_ORDER_FOLLOW_SENT_DAYS` pass with no delivery read, quietly (nothing needs the owner). One with an open
    // dispute stays.
    case 'timer': {
      if (life.closed || life.state !== 'fulfilled' || life.sent_at === undefined || life.dispute !== undefined
        || event.at < life.sent_at + STORE_ORDER_FOLLOW_SENT_DAYS * 86_400_000) {
        return { life, effects: [], because: 'nothing waits on a timer' };
      }
      return { life: { ...life, closed: true }, effects: ['close'],
        because: `sent ${String(STORE_ORDER_FOLLOW_SENT_DAYS)} days ago, with no word of its delivery: followed no longer` };
    }
    // It asks nothing yet (ruling 31: it follows and tells), but a no hands it over as in every playbook (ruling 12). Its
    // state stays its order's stage, which every read sets: a store order's case has no escalated state to come back from.
    case 'no': {
      if (life.closed) return { life, effects: [], because: 'its order is done' };
      const effects: AiAutomationCaseEffect[] = event.cause === 'denied' || event.cause === 'stopped' ? [] : ['surface'];
      if (!life.handed_over) effects.push('hand_over');
      return { life: { ...life, handed_over: true }, effects,
        because: event.cause === 'denied' ? 'you said no' : event.cause === 'stopped' ? 'you stopped it' : NO_WORDS[event.cause] };
    }
    case 'take_over':
      return takeOver(life);
    case 'hand_back': {
      if (!life.handed_over) return { life, effects: [], because: 'the case is not handed over' };
      const next: StoreOrderCaseLife = { ...life, handed_over: false };
      delete (next as { taken_over?: true }).taken_over;
      return { life: next, effects: [], because: 'you handed the case back' };
    }
    case 'lead_answer':
    case 'lead_made':
      return { life, effects: [], because: 'a store order\'s case is no lead' };
    case 'booking_made':
    case 'booking_held':
    case 'booking_ended':
      return { life, effects: [], because: 'a store order\'s case keeps no booking' };
    case 'order':
      return { life, effects: [], because: 'a store order\'s case is no paid document\'s' };
    case 'invoice':
      return { life, effects: [], because: 'a store order\'s case is about no invoice' };
    case 'commitment':
    case 'errand_answer':
      return { life, effects: [], because: 'a store order\'s case is about no errand' };
    case 'tenant_request_done':
    case 'contractor_asked':
    case 'contractor_reply':
    case 'visit_cancelled':
    case 'visit_not_this':
      return { life, effects: [], because: 'a store order\'s case is no tenant\'s request' };
    case 'rent':
      return { life, effects: [], because: 'a store order\'s case keeps no rent' };
  }
};

const STORE_ORDER_ENDED: ReadonlySet<StoreOrderState> = new Set<StoreOrderState>(['delivered', 'cancelled', 'refunded']);

/** A store order's move to a state, in the owner's words, for its log. */
const STORE_ORDER_MOVE_WORDS: Readonly<Record<StoreOrderState, string>> = {
  paid: 'its store says it is not sent after all',
  fulfilled: 'its order was sent',
  delivered: 'its order was delivered',
  cancelled: 'its order was cancelled',
  refunded: 'its order was refunded',
};

/** One read of a store order's store. Its state follows the order's stage as the read says it, either way while the
 *  order is open; once it ended (delivered, cancelled, refunded), only another end moves it, and a read that no longer
 *  finds it paid in full moves nothing. What needs the owner is news, told once, in one notice (`surface`): a cancel, a
 *  refund, the owner's days to send it passed, a dispute. A dispute reopens a case whose order ended (a chargeback comes
 *  after delivery), and the case closes again once the dispute ends. */
const stepStoreOrderRead = (
  life: StoreOrderCaseLife, read: StoreOrderRead, late: boolean, at: number,
): AiAutomationCaseStep<StoreOrderCaseLife> => {
  const stage = storeOrderStageOf(read);
  const news: StoreOrderNews[] = [];
  const why: string[] = [];
  let state = life.state;
  if (stage === 'unpaid') {
    if (!STORE_ORDER_ENDED.has(life.state)) why.push('its store no longer says it is paid in full');
  } else if (stage !== life.state && (!STORE_ORDER_ENDED.has(life.state) || STORE_ORDER_ENDED.has(stage))) {
    state = stage;
    why.push(STORE_ORDER_MOVE_WORDS[stage]);
    if (stage === 'cancelled' || stage === 'refunded') news.push(stage);
  }
  const skipLate = stage === 'paid' && read.nothing_to_send === true;
  const late_told = life.late_told === true || (state === 'paid' && (late || skipLate));
  if (skipLate && !life.late_told) {
    why.push('there is nothing left to send');
  } else if (late_told && life.late_told !== true) {
    news.push('late');
    why.push('it is not sent within your days');
  }
  let dispute: StoreOrderDispute | undefined = life.dispute;
  // D-410 ruling 33 — a read that does not say of a dispute (a store's order read) keeps the one the case knows; only
  // a read saying none is open (`null`, its dispute read) ends it.
  if (read.dispute !== undefined && read.dispute !== null) {
    if (life.dispute === undefined) {
      news.push('disputed');
      why.push('its payment is disputed');
    }
    dispute = read.dispute.due_at !== undefined ? { due_at: read.dispute.due_at } : {};
  } else if (read.dispute === null && life.dispute !== undefined) {
    dispute = undefined;
    why.push('its dispute ended');
  }
  const closed = STORE_ORDER_ENDED.has(state) && dispute === undefined;
  const next: StoreOrderCaseLife = {
    ...life, state, closed, reopened: life.closed && !closed ? life.reopened + 1 : life.reopened,
    ...(late_told ? { late_told: true as const } : {}),
    ...(dispute !== undefined ? { dispute } : {}),
    // When a read first found it sent; a read finding it not sent after all drops it.
    ...(state === 'fulfilled' && life.state !== 'fulfilled' ? { sent_at: at } : {}),
  };
  if (dispute === undefined) delete (next as { dispute?: StoreOrderDispute }).dispute;
  if (state === 'paid') delete (next as { sent_at?: number }).sent_at;
  const effects: AiAutomationCaseEffect[] = [];
  if (news.length > 0) effects.push('surface');
  if (closed && !life.closed) effects.push('close');
  return { life: next, effects, because: why.length > 0 ? why.join('; ') : 'nothing changed', ...(news.length > 0 ? { news } : {}) };
};

/** D-410 slice 12e — one event in a tenant's request (§7.5; ruling 32's "Tell the owner"). While it is reported, the case
 *  asks the tenant for what is missing of its repair; the repair goes to the owner with the contractor for its kind
 *  (`repair`) once its details are in, at once when the home cannot go without it, and 2 days after it was reported
 *  whatever is missing (its timer). A tenant's email that reports no repair is the owner's. Only details read from mail
 *  that passed its sender check count, and only such mail says the repair is done; the owner may say so too. Toward the
 *  owner on the AI's reading alone: a home left without what it cannot go without raises the case, in any state.
 *
 *  Its third part (ruling 34): Recued's email asking the contractor, approved by the owner, makes it contractor asked;
 *  the contractor's answer, read by its own pass, books the day they give (the tenant told, `visit`), or is the owner's:
 *  a job declined, an answer with no day, one Recued could not read or that did not pass its sender check. Nothing a
 *  contractor writes reopens a request or hands the case over. A tenant's email with a visit booked is told to the owner,
 *  whose day another one is (*recommended*), and a request done with a contractor asked or booked tells the owner to
 *  tell them it is no longer needed. `time_zone`: where the owner is, the day a contractor's email was written there. */
export const stepTenantRequestCase = (
  life: TenantRequestCaseLife, event: AiAutomationCaseEvent, timing: TenantRequestTiming = TENANT_REQUEST_TIMING,
  time_zone?: string,
): AiAutomationCaseStep<TenantRequestCaseLife> => {
  switch (event.kind) {
    case 'message': {
      const { read } = event;
      const checked = event.authenticated === true;
      // The tenant saying it is done, after it was: a thank-you, not a new report.
      if (life.closed && checked && read.repair_done === true) {
        return { life, effects: [], because: 'the tenant says the repair is done' };
      }
      // Any other email reopens a request that was done, as a new report, read afresh. A case the owner held stays theirs.
      let next: TenantRequestCaseLife = life;
      if (life.closed) {
        next = { ...life, state: 'reported', closed: false, reopened: life.reopened + 1 };
        delete (next as { details_read?: readonly TenantRepairDetail[] }).details_read;
        delete (next as { reported_at?: number }).reported_at;
        // Part 3 — and asks its contractor afresh: what the last one's said is not this one's.
        forgetContractor(next);
      }
      // Only what mail that passed its sender check says counts toward the repair (§3.3).
      if (checked) {
        const got = TENANT_REPAIR_DETAILS.filter((name) => {
          const value = read[name];
          return typeof value === 'string' && value.trim() !== '';
        });
        const before = next.details_read ?? [];
        if (got.some((name) => !before.includes(name))) {
          next = { ...next, details_read: TENANT_REPAIR_DETAILS.filter((name) => before.includes(name) || got.includes(name)) };
        }
        if (next.reported_at === undefined && next.details_read?.includes('repair') === true) {
          next = { ...next, reported_at: event.at };
        }
      }
      const reported = next.details_read?.includes('repair') === true;
      const raise = read.essential === true;
      // Its seventh part — the tenant correcting what they said of the repair, in mail that passed its sender check, once
      // the owner has it: told to them, since the repair's notice said it as first read, and so may Recued's email to
      // its contractor.
      const corrects = checked && read.repair_corrects === true;
      // Done when the tenant says so, even in a case the owner holds, as a support case's customer confirming a fix. Part
      // 3 — a contractor asked or booked is the owner's to tell it is no longer needed.
      if (checked && read.repair_done === true && reported) {
        const contractor = next.state === 'contractor_asked' || next.state === 'booked';
        return { life: { ...next, state: 'done', closed: true }, effects: contractor ? ['surface', 'close'] : ['close'],
          because: contractor ? 'the tenant says the repair is done: tell the contractor it is no longer needed'
            : 'the tenant says the repair is done' };
      }
      // A case the owner holds: the AI drafts, and only the rank may still rise.
      if (next.handed_over) {
        return { life: next, effects: raise ? ['raise', 'keep_going'] : ['keep_going'],
          because: 'a new message in a case you hold: the AI only drafts' };
      }
      // An email its pass could not read may report anything, an emergency included: the owner's to read.
      if (event.unread === true) {
        return { life: { ...next, handed_over: true, ...(reported ? {} : { state: 'with_owner' as const }) },
          effects: ['surface', 'hand_over'], because: 'the tenant wrote, and Recued could not read it: yours to read' };
      }
      // A request that is no repair is the owner's: only a repair does the case ask about (ruling 32's "Tell the owner").
      // So is an email that did not pass its sender check, in a case with no repair: what it reports counts for nothing.
      if (!reported) {
        return { life: { ...next, state: 'with_owner', handed_over: true },
          effects: [...(raise ? ['raise' as const] : []), 'surface', 'hand_over'],
          because: checked ? 'the tenant asks for something that is no repair: yours to answer'
            : 'an email that did not pass its sender check: yours to read' };
      }
      const told: AiAutomationCaseEffect[] = [...(raise ? ['raise' as const] : []), ...(corrects ? ['surface' as const] : [])];
      if (next.state === 'with_owner') {
        return { life: next, effects: [...told, 'keep_going'],
          because: corrects ? 'the tenant corrected what they said of the repair you have' : 'a new message about a repair you have' };
      }
      // Part 3 — the contractor asked: the automation answers the tenant that a day is coming.
      if (next.state === 'contractor_asked') {
        return { life: next, effects: [...told, 'keep_going'],
          because: corrects ? 'the tenant corrected what they said of the repair after the contractor was asked: tell the'
            + ' contractor if it matters' : 'a new message about a repair the contractor was asked about' };
      }
      // Booked: a tenant who cannot be in that day is the owner's to find another for (ruling 34), so each email of theirs
      // is told to the owner too (*recommended*: no reading tells a "cannot make it" from a thank-you yet).
      if (next.state === 'booked') {
        return { life: next, effects: raise ? ['raise', 'surface', 'keep_going'] : ['surface', 'keep_going'],
          because: corrects ? 'the tenant corrected what they said of the repair, with the contractor\'s visit booked: tell the'
            + ' contractor if it matters'
            : 'the tenant wrote with the contractor\'s visit booked: if they cannot be in that day, finding another is yours' };
      }
      // Reported: to the owner once its details are in, or at once when the home cannot go without it.
      const missing = TENANT_REPAIR_DETAILS.filter((name) => next.details_read?.includes(name) !== true);
      if (missing.length === 0 || raise) {
        return {
          life: { ...next, state: 'with_owner' }, effects: [...(raise ? ['raise' as const] : []), 'surface', 'keep_going'],
          repair: true, because: missing.length === 0 ? 'the tenant said all of the repair' : 'the home cannot go without it',
        };
      }
      return { life: next, effects: ['keep_going'],
        because: `a repair reported; not said yet: ${missing.map((name) => TENANT_REPAIR_DETAIL_WORDS[name]).join(', ')}` };
    }
    case 'reply_sent': {
      if (life.closed) return { life, effects: [], because: 'a reply in a closed case' };
      // The owner answered in the thread: what waits in the case is withdrawn, and the case is not taken over (§7).
      return event.by === 'owner'
        ? { life, effects: ['withdraw'], because: 'the owner replied in the thread' }
        : { life, effects: [], because: 'a reply went out' };
    }
    case 'timer': {
      const due = tenantRequestCaseNextTimerAt(life, timing);
      if (due === undefined) return { life, effects: [], because: 'nothing waits on a timer' };
      if (event.at < due) return { life, effects: [], because: 'not yet due' };
      if (life.state === 'booked') {
        return { life:{...life,handed_over:true,repair_review:'completion'},
          effects:['withdraw','surface','hand_over'],because:'the visit date has passed. Check whether the repair is done' };
      }
      // Part 3 — the contractor has not answered: the owner is told, once.
      if (life.state === 'contractor_asked') {
        return { life: { ...life, contractor_late_told: true }, effects: ['surface'], contractor: 'late',
          because: 'the contractor has not answered in 2 days' };
      }
      return { life: { ...life, state: 'with_owner' }, effects: ['surface'], repair: true,
        because: 'the tenant has not said all of the repair in 2 days' };
    }
    // A no hands it over as in every playbook (ruling 12), and leaves its state, which is its request's: a tenant's
    // request has no escalated state to come back from.
    case 'no': {
      if (life.closed) return { life, effects: [], because: 'the request is done' };
      const corrections = life.corrections ?? 0;
      if (event.cause === 'refused_how_much' && corrections < AI_AUTOMATION_HOW_MUCH_CORRECTIONS) {
        return { life: { ...life, corrections: corrections + 1 }, effects: ['raise', 'correct'],
          because: 'refused for how much: the turn may correct it once' };
      }
      const effects: AiAutomationCaseEffect[] = event.cause === 'denied' || event.cause === 'stopped' ? [] : ['surface'];
      if (!life.handed_over) effects.push('hand_over');
      return { life: { ...life, handed_over: true }, effects,
        because: event.cause === 'refused_how_much' ? 'refused for how much a second time' : NO_WORDS[event.cause] };
    }
    case 'take_over':
      return takeOver(life);
    case 'hand_back': {
      if (!life.handed_over) return { life, effects: [], because: 'the case is not handed over' };
      const next: TenantRequestCaseLife = {
        ...life, handed_over: false,
        // A repair still being asked about starts its 2 days again: a timer that ran out while the owner held the case
        // must not hand it straight back to them.
        ...(life.state === 'reported' && life.reported_at !== undefined ? { reported_at: event.at } : {}),
      };
      delete (next as { taken_over?: true }).taken_over;
      return { life: next, effects: life.closed ? [] : ['work_newest'], because: 'you handed the case back' };
    }
    case 'tenant_request_done': {
      if (life.closed) return { life, effects: [], because: 'the request is done' };
      return { life: { ...life, state: 'done', closed: true }, effects: ['close'], because: 'you said it is done' };
    }
    // Part 3 — Recued's email asked the contractor for a day (ruling 34): only a repair with the owner is asked about.
    case 'contractor_asked': {
      if (life.closed || life.state !== 'with_owner') return { life, effects: [], because: 'the repair is not with you' };
      const next: TenantRequestCaseLife = { ...life, state: 'contractor_asked' };
      forgetContractor(next);
      return { life: { ...next, contractor_asked_at: event.at }, effects: [], because: 'Recued asked the contractor for a day' };
    }
    case 'contractor_reply':
      return stepContractorReply(life, event, time_zone);
    // Its seventh part — the owner said a day from the contractor's new email is not this repair's: the case as it was
    // before that day, its silence about the repair told again when it comes due.
    case 'visit_cancelled': {
      if (life.closed || life.state !== 'booked' || !life.visit)
        return { life,effects:[],because:'there is no current visit' };
      const next = {...life};
      forgetContractor(next);
      return { life:{...next,state:'with_owner',handed_over:true,repair_review:'cancelled'},
        effects:['withdraw','surface',...(life.handed_over ? [] : ['hand_over' as const])],
        because:'the visit was cancelled. Arrange another visit or confirm the repair is finished' };
    }
    case 'visit_not_this': {
      const before = life.before_new_email;
      if (life.closed || life.visit_new_email !== true || before === undefined || !sameTenantVisit(life.visit, event.visit)) {
        return { life, effects: [], because: 'the case keeps no day from a new email of the contractor\'s' };
      }
      const next: TenantRequestCaseLife = { ...life, state: before.state };
      delete (next as { visit?: TenantVisit }).visit;
      delete (next as { visit_new_email?: true }).visit_new_email;
      delete (next as { before_new_email?: TenantRequestBeforeNewEmail }).before_new_email;
      delete (next as {visit_check_at?:number}).visit_check_at;
      const back = tenantBeforeNewEmailOf(before);
      return {
        life: { ...next, ...(back.visit !== undefined ? { visit: back.visit,...visitDeadline(back.visit,time_zone) } : {}),
          ...(back.visit_new_email === true ? { visit_new_email: true as const } : {}),
          ...(back.before_new_email !== undefined ? { before_new_email: back.before_new_email } : {}) },
        effects: [], because: 'you said the day from the contractor\'s new email is not this repair\'s: the case is as it was before it',
      };
    }
    case 'rent':
      return { life, effects: [], because: 'a tenant\'s request keeps no rent' };
    case 'lead_answer':
    case 'lead_made':
      return { life, effects: [], because: 'a tenant\'s request is no lead' };
    case 'booking_made':
    case 'booking_held':
    case 'booking_ended':
      return { life, effects: [], because: 'a tenant\'s request keeps no booking' };
    case 'order':
      return { life, effects: [], because: 'a tenant\'s request is about no order' };
    case 'invoice':
      return { life, effects: [], because: 'a tenant\'s request is about no invoice' };
    case 'commitment':
    case 'errand_answer':
      return { life, effects: [], because: 'a tenant\'s request is about no errand' };
    case 'store_order':
      return { life, effects: [], because: 'a tenant\'s request is about no store order' };
  }
};

/** D-410 slice 12e — when a tenant's request's timer comes due: a repair still reported, 2 days after it was. None once it
 *  is with the owner or done, or while they hold the case (its timers stop). Part 3 — and a contractor asked who has not
 *  answered, 2 days after Recued's email went, once. */
export const tenantRequestCaseNextTimerAt = (
  life: TenantRequestCaseLife, timing: TenantRequestTiming = TENANT_REQUEST_TIMING,
): number | undefined => {
  if (life.closed || life.handed_over) return undefined;
  if (life.state === 'booked' && life.visit && !life.repair_review) return life.visit_check_at;
  if (life.state === 'reported') return life.reported_at === undefined ? undefined : life.reported_at + timing.owner_after_ms;
  if (life.state === 'contractor_asked' && life.contractor_asked_at !== undefined && life.contractor_heard !== true
    && life.contractor_late_told !== true) return life.contractor_asked_at + timing.contractor_late_ms;
  return undefined;
};

/** D-410 slice 12e, its third part — what a case keeps of its contractor, dropped: a repair asked about afresh. */
const forgetContractor = (life: TenantRequestCaseLife): void => {
  for (const field of [
    'visit_check_at','repair_review','contractor_asked_at', 'contractor_heard', 'contractor_late_told', 'visit', 'visit_new_email', 'before_new_email',
  ] as const) {
    delete (life as { -readonly [K in typeof field]?: unknown })[field];
  }
};

/** D-410 slice 12e, its third part — the day a contractor's answer gives (ruling 34): its `visit_date`, a day on the
 *  calendar, not before the day their email was written where the owner is, nor more than `TENANT_VISIT_MAX_DAYS`
 *  after it, and that day itself only with a time still to come then; with its `visit_time` when that is a time or a
 *  window. None otherwise: the owner reads their email. */
export const tenantVisitFromRead = (
  read: Readonly<Record<string, string | boolean>>, at: number, time_zone?: string,
): TenantVisit | undefined => {
  const date = typeof read.visit_date === 'string' ? read.visit_date.trim() : '';
  if (!isTenantVisitDay(date)) return undefined;
  const written = bookingLocalDay(at, time_zone ?? 'UTC');
  const latest = new Date(Date.parse(`${written}T00:00:00Z`) + TENANT_VISIT_MAX_DAYS * 86_400_000).toISOString().slice(0, 10);
  if (date < written || date > latest) return undefined;
  const time = tenantVisitTimeOf(read.visit_time);
  // The email's own day is a visit only with a time still to come when it was written (a window's end): a contractor
  // saying they came this morning gives that day too (measured 2026-12-13 on Qwen, "I popped round this morning and
  // replaced the washer, the tap is fine now": 2 of 3 readings gave the email's day). One saying "today" with no time is
  // the owner's to read.
  if (date === written && (time === undefined || time.slice(-5) <= localClockOf(at, time_zone ?? 'UTC'))) return undefined;
  return { date, ...(time !== undefined ? { time } : {}) };
};

/** The time of day at `at` where the owner is, as HH:MM on a 24-hour clock (UTC for a zone that cannot be read). */
const localClockOf = (at: number, zone: string): string => {
  const format = (timeZone: string): string => new Intl.DateTimeFormat('en-GB', {
    timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(new Date(at));
  try { return format(zone); } catch { return format('UTC'); }
};

/** D-410 slice 12e, its third part — the contractor's answer, as its own pass read it (ruling 34). Only one from the
 *  address Recued emailed that passed its sender check and was read counts: it books the day it gives (a cost named or
 *  a question asked with it is the owner's to read, and its notice to the tenant asks them first, `tenantVisitCheckOf`),
 *  moves a booked one, or gives the job back to the owner; one with no day is the owner's to read. In a case the owner
 *  holds the day is kept and the tenant is not told: the owner tells them. One from another address, or that did not
 *  pass its sender check, may not be theirs: told, it moves nothing, and their silence is still told when it comes. One
 *  about an earlier repair, or a request that is done, is told and moves nothing. One Recued could not read is told as
 *  theirs, so no silence is told after it. Its sixth part — one in an email the contractor wrote new, joined by their
 *  address alone, is read the same, and a day it gives is marked so (`visit_new_email`): it may be about another job.
 *  One that gives no day, or that Recued could not read, is told and does not count as their answer: it may be another
 *  job's (an invoice, their opening hours), so their silence about this repair is still told (*recommended*). Its ninth
 *  part — one its pass read as about another job (`other_job`, against the repair it was given) is told the same, and
 *  moves nothing: no day it gives is booked, nor a job it turns down given back (*recommended*). */
const visitDeadline = (visit:TenantVisit,zone?:string) => {
  const day = shiftDay(visit.date,1);
  const at = day && gettingPaidDayAt(day,zone);
  return at ? {visit_check_at:at} : {};
};

const stepContractorReply = (
  life: TenantRequestCaseLife, event: Extract<AiAutomationCaseEvent, { kind: 'contractor_reply' }>, time_zone?: string,
): AiAutomationCaseStep<TenantRequestCaseLife> => {
  const unmarked = (next: TenantRequestCaseLife): TenantRequestCaseLife => {
    if (next.visit_new_email === undefined && next.before_new_email === undefined) return next;
    const copy = { ...next };
    delete (copy as { visit_new_email?: true }).visit_new_email;
    delete (copy as { before_new_email?: TenantRequestBeforeNewEmail }).before_new_email;
    return copy;
  };
  const told = (contractor: TenantContractorNews, because: string, next: TenantRequestCaseLife = life) =>
    ({ life: next, effects: ['surface' as const], contractor, because });
  if (event.other_sender === true) {
    return told('other_sender', 'an answer in the contractor\'s thread came from another address: nothing was done with it');
  }
  if (event.authenticated !== true) {
    return told('unchecked', 'an answer from the contractor\'s address did not pass its sender check: nothing was done with it');
  }
  if (event.earlier === true) return told('earlier', 'the contractor answered about an earlier repair');
  if (event.new_email === true && event.read.check_address === true) {
    return told('check_address', 'the contractor named a different address in a new email. Check which job they meant.');
  }
  if (event.new_email === true && event.read.other_job === true) {
    return told('other_job', 'the contractor wrote a new email about another job: nothing was done with it');
  }
  if (life.closed) return told('request_done', 'the contractor answered about a repair that is done');
  if (life.repair_review === 'cancelled' && life.state === 'with_owner')
    return told('earlier','this visit was cancelled. Check before arranging another');
  const heard: TenantRequestCaseLife = { ...life, contractor_heard: true };
  // A new email that books nothing and declines nothing may be another job's: it is not their answer to this one.
  const heardIfAbout = event.new_email === true ? life : heard;
  if (event.unread === true) return told('unread', 'Recued could not read the contractor\'s answer: yours to read', heardIfAbout);
  if (event.read.declines === true) {
    const next: TenantRequestCaseLife = { ...unmarked(heard), state: 'with_owner' };
    delete (next as { visit?: TenantVisit }).visit;
    delete (next as {visit_check_at?:number}).visit_check_at;
    if (life.state === 'booked') return told('declined','the contractor cancelled the visit: arrange another',
      {...next,repair_review:'cancelled'});
    return told('declined', 'the contractor cannot do it: yours to arrange', next);
  }
  const visit = tenantVisitFromRead(event.read, event.at, time_zone);
  if (visit === undefined) return told('no_day', 'the contractor answered with no day', heardIfAbout);
  if (life.state === 'booked' && sameTenantVisit(life.visit, visit)) {
    // The same day again, and in Recued's own thread: it is this repair's.
    return { life: event.new_email === true ? life : unmarked(heard), effects: [], because: 'the contractor keeps the day' };
  }
  const moved = life.state === 'booked';
  const deadline = visitDeadline(visit,time_zone);
  const where = event.new_email === true ? ', in a new email' : '';
  // Its seventh part — a day from a new email keeps what it replaces, for the owner's no to put back, and counts as no
  // answer of theirs until then.
  return {
    life: event.new_email === true
      ? { ...life, state: 'booked', visit, ...deadline, visit_new_email: true as const, before_new_email: tenantBeforeNewEmailOf(life) }
      : { ...unmarked(heard), state: 'booked', visit, ...deadline },
    effects: ['surface'], contractor: moved ? 'moved' : 'booked',
    ...(life.handed_over ? {} : { visit: true as const }),
    because: moved ? `the contractor moved the visit${where}` : `the contractor gave a day${where}`,
  };
};

/** D-410 slice 12e, its third part — why a visit's notice to the tenant asks the owner every time, whatever it has
 *  learned: the contractor's answer named a cost, or asked the owner something, which the owner reads before the day is
 *  told (*recommended*). Undefined when it did neither. */
export const tenantVisitCheckOf = (read: Readonly<Record<string, string | boolean>>): 'cost' | 'asks' | 'cost_and_asks' | undefined =>
  read.names_cost === true && read.asks_something === true ? 'cost_and_asks'
    : read.names_cost === true ? 'cost' : read.asks_something === true ? 'asks' : undefined;

/** D-410 slice 12e, its fourth part — what a rent case's book or its owner did (`RentFact`). */
const stepRentFact = (
  life: RentCaseLife, event: Extract<AiAutomationCaseEvent, { readonly kind: 'rent' }>, time_zone: string | undefined,
  timing: RentTiming,
): AiAutomationCaseStep<RentCaseLife> => {
  const withdrawn = life.reminded === true ? ['withdraw' as const] : [];
  switch (event.fact) {
    case 'not_owing': {
      if (life.closed) return { life, effects: [], because: 'its tenancy is no longer chased' };
      // At a reminder's time, it is passed over. A reminder still waiting for the owner is withdrawn: it would chase
      // a tenant who owes nothing now.
      const due = !life.handed_over && event.at >= life.next_at;
      return {
        life: { ...life, ...(due ? rentPassedOver(life, event.at + 1, time_zone, timing) : {}), state: life.handed_over ? life.state : 'watching',
          reminded: false },
        effects: withdrawn, because: 'their statement shows nothing owing',
      };
    }
    case 'due_moved': {
      if (life.closed || event.due_day === undefined || event.due_day === life.due_day) {
        return { life, effects: [], because: 'its day of the month is as it was' };
      }
      const schedule = rentScheduleAt(event.due_day, event.at, time_zone, timing);
      if (schedule === null) return { life, effects: [], because: 'its day of the month is none rent can fall due on' };
      // A reminder still waiting names the old day: it is withdrawn, and the new schedule starts from now.
      return { life: { ...life, due_day: event.due_day, ...schedule, reminded: false }, effects: withdrawn,
        because: `its rent now falls due on day ${String(event.due_day)} of the month` };
    }
    case 'skipped':
      return { life: { ...life, reminded: false }, effects: [], because: 'you said not this one' };
    case 'ended':
      if (life.closed) return { life, effects: [], because: 'its tenancy ended already' };
      // A case the owner holds stays theirs, and closes once they hand it back.
      if (life.handed_over) return { life, effects: [], because: 'its tenancy ended: the case stays yours until you hand it back' };
      return { life: { ...life, state: 'ended', closed: true, reminded: false }, effects: ['withdraw', 'close'],
        because: 'its tenancy ended' };
  }
};

/** D-410 slice 12e, its fourth part — one event in a rent case (ruling 34's "Yes, asking me first"). Each month its
 *  reminders come 7 and 14 days after the day its rent falls due; the host steps a reminder's time as a timer while its
 *  tenant's statement shows rent owing, which asks the owner (`remind`), and as `not_owing` otherwise, which passes it
 *  over. Rental Book knows of a payment only once the owner records it, so the tenant's word moves the case to the owner
 *  and never away from them: one who says they paid, asks for time, pushes back or writes what its pass could not read
 *  is the owner's, and Recued records no payment. One who reports a repair is the owner's too (ruling 36), the case
 *  raised when the home cannot go without it. A reply that says none of these is answered as any email is. Its
 *  tenancy ended, or gone from the book, closes it; a tenant's email after that is the owner's to read. */
export const stepRentCase = (
  life: RentCaseLife, event: AiAutomationCaseEvent, time_zone?: string, timing: RentTiming = RENT_TIMING,
): AiAutomationCaseStep<RentCaseLife> => {
  const waiting = life.reminded === true;
  const withdrawn = waiting ? ['withdraw' as const] : [];
  switch (event.kind) {
    case 'message': {
      const { read } = event;
      // D-410 slice 12e, its sixth part (ruling 36) — a repair they report here is the owner's to arrange, whatever else
      // the email says, and one the home cannot go without raises the case to at least Important, as a tenant's request
      // is raised. No tenant's request opens: the owner arranges it.
      const repair = typeof read.repair === 'string' && read.repair.trim() !== '';
      const raise = repair && read.essential === true ? ['raise' as const] : [];
      const andRepair = repair ? ', and report a repair' : '';
      // A case the owner holds: the AI only drafts, and only the rank may still rise.
      if (life.handed_over) {
        return { life, effects: read.disputes_rent === true || raise.length > 0 ? ['raise', 'keep_going'] : ['keep_going'],
          because: 'a new message in a case you hold: the AI only drafts' };
      }
      // Its rent is chased no more: no turn answers, and what they wrote is the owner's to read.
      if (life.closed) {
        return { life, effects: [...raise, 'surface'],
          because: 'they wrote about a tenancy whose rent Recued no longer chases: yours to read' };
      }
      // They say they paid: theirs to check and record, before anything else read of it. Measured live, a tenant who says
      // they paid is read as disputing what their statement shows too (2 of 3 runs, "I gave the rent to your agent in
      // cash"), and is no dispute (`scripts/drives/d-410-rent-reply-measure.mjs`).
      if (read.says_rent_paid === true) {
        return { life: { ...life, state: 'says_paid', handed_over: true, reminded: false },
          effects: [...withdrawn, ...raise, 'surface', 'hand_over'], because: `they say they paid${andRepair}: yours to check and record` };
      }
      if (read.disputes_rent === true) {
        return { life: { ...life, state: 'disputed', handed_over: true, reminded: false },
          effects: [...withdrawn, 'raise', 'surface', 'hand_over'], because: `they dispute the rent${andRepair}` };
      }
      // One its pass could not read may say any of the three, and no reminder may go past it unread.
      if (event.unread === true) {
        return { life: { ...life, handed_over: true, reminded: false }, effects: [...withdrawn, 'surface', 'hand_over'],
          because: 'they wrote about the rent, and Recued could not read it: yours to read' };
      }
      // Before asking for time (*recommended*): a tenant who will not pay until a repair is done is the repair's first.
      if (repair) {
        return { life: { ...life, state: 'repair', handed_over: true, reminded: false },
          effects: [...withdrawn, ...raise, 'surface', 'hand_over'],
          because: `they report a repair${read.asks_for_time === true ? ', and ask for time to pay' : ''}: yours to arrange` };
      }
      if (read.asks_for_time === true) {
        return { life: { ...life, state: 'asks_time', handed_over: true, reminded: false },
          effects: [...withdrawn, 'surface', 'hand_over'], because: 'they ask for time to pay: yours to answer' };
      }
      return { life, effects: ['keep_going'], because: 'a new message from the tenant' };
    }
    case 'reply_sent': {
      if (life.closed) return { life, effects: [], because: 'a message in a closed case' };
      // The owner wrote in the thread: what waits is withdrawn, and no reminder goes within a week of theirs.
      if (event.by === 'owner') {
        const passed = rentPassedOver(life, event.at + timing.owner_wrote_days * 24 * 60 * 60_000, time_zone, timing);
        return { life: { ...life, ...passed, reminded: false }, effects: ['withdraw'], because: 'you wrote in the thread' };
      }
      if (event.reminder !== true) return { life, effects: [], because: 'a reply went out' };
      return { life: { ...life, reminders: life.reminders + 1, reminded: false }, effects: [], because: 'a rent reminder went out' };
    }
    case 'timer': {
      if (life.closed || life.handed_over) return { life, effects: [], because: 'nothing waits on a timer' };
      if (event.at < life.next_at) return { life, effects: [], because: 'not yet due' };
      // Stepped only while the statement shows rent owing. A timer that came late asks the latest reminder whose time
      // came, and passes over those before it. One still waiting for the owner is withdrawn first: the new one says what
      // is owing now.
      const passed = rentPassedOver(life, event.at + 1, time_zone, timing);
      return {
        life: { ...life, ...passed, state: 'reminding', reminded: true }, effects: [...withdrawn, 'remind'],
        because: `the rent due on ${passed.due_on} is owing: its reminder ${String(passed.slot)}`,
      };
    }
    case 'rent':
      return stepRentFact(life, event, time_zone, timing);
    case 'no':
      return life.closed ? { life, effects: [], because: 'its tenancy is no longer chased' } : stepNo(life, event.cause);
    case 'take_over':
      return takeOver(life);
    case 'hand_back': {
      if (!life.handed_over) return { life, effects: [], because: 'the case is not handed over' };
      // Back where its schedule stands: a reminder whose time came while you held it is passed over, so nothing goes the
      // moment the case comes back; one still ahead stays.
      const held = life.state === 'escalated' || life.state === 'says_paid' || life.state === 'asks_time' || life.state === 'disputed'
        || life.state === 'repair';
      const next: RentCaseLife = {
        ...life, ...(life.next_at > event.at ? {} : rentPassedOver(life, event.at + 1, time_zone, timing)), handed_over: false,
        state: held ? 'watching' : life.state,
      };
      delete (next as { taken_over?: true }).taken_over;
      return { life: next, effects: life.closed ? [] : ['work_newest'], because: 'you handed the case back' };
    }
    case 'lead_answer':
    case 'lead_made':
      return { life, effects: [], because: 'a rent case is no lead' };
    case 'booking_made':
    case 'booking_held':
    case 'booking_ended':
      return { life, effects: [], because: 'a rent case keeps no booking' };
    case 'order':
      return { life, effects: [], because: 'a rent case is about no order' };
    case 'commitment':
    case 'errand_answer':
      return { life, effects: [], because: 'a rent case is about no errand' };
    case 'store_order':
      return { life, effects: [], because: 'a rent case is about no store order' };
    case 'invoice':
      return { life, effects: [], because: 'a rent case is about no invoice' };
    case 'tenant_request_done':
    case 'contractor_asked':
    case 'contractor_reply':
    case 'visit_cancelled':
    case 'visit_not_this':
      return { life, effects: [], because: 'a rent case is no tenant\'s request' };
  }
};

/** D-410 slice 12e, its fourth part — when a rent case next acts: its next reminder's time; none while it is closed or
 *  handed over. */
export const rentCaseNextTimerAt = (life: RentCaseLife): number | undefined =>
  life.closed || life.handed_over ? undefined : life.next_at;

/** No quiet close. A reply actually sent answers a candidate. An unsupported request stays open
 * for the owner, including when the automation could not read it. Reuse 5c's held-run and notice rules. */
const stepHiringCase = (
  life: HiringCaseLife, event: AiAutomationCaseEvent, notice?: number,
): AiAutomationCaseStep<HiringCaseLife> => {
  if (event.kind === 'timer') return { life, effects: [], because: 'a candidate still needs an answer' };
  if (event.kind === 'message') {
    const next = life.closed ? { ...life, closed: false, reopened: life.reopened + 1 } : life;
    if (event.authenticated !== true || event.unread || next.handed_over) {
      return escalate(next, 'This candidate needs your reply.', ['surface', 'hand_over']);
    }
    return { life: next, effects: ['keep_going'], because: 'the candidate wrote' };
  }
  if (event.kind === 'reply_sent') {
    return { life: { ...life, closed: true }, effects: event.by === 'owner' ? ['withdraw', 'close'] : ['close'],
      because: 'the candidate received a reply' };
  }
  const step = stepBookingCase({ ...life, playbook: 'booking' }, event, BOOKING_TIMING, notice);
  const next: HiringCaseLife = { ...step.life, playbook: 'hiring', tracker: life.tracker };
  if (event.kind === 'booking_made' && !event.booking && (event.run_id === undefined || event.run_id === life.booking_run?.run_id)) {
    return escalate(next, 'The app did not identify the interview. Check your booking app before trying again.', ['surface', 'hand_over']);
  }
  return { ...step, life: next };
};

export const stepAiAutomationCase = (
  life: AiAutomationCaseLife, event: AiAutomationCaseEvent, settings: AiAutomationCaseStepSettings = {},
): AiAutomationCaseStep =>
  life.playbook === 'hiring' ? stepHiringCase(life, event, settings.booking_notice_ms)
  : life.playbook === 'sales'
    ? stepSalesCase(life, event, { required: settings.sales_required ?? SALES_REQUIRED_DEFAULT })
    : life.playbook === 'booking' ? stepBookingCase(life, event, BOOKING_TIMING, settings.booking_notice_ms)
      : life.playbook === 'order' ? stepOrderCase(life, event)
        : life.playbook === 'outreach' ? stepOutreachCase(life, event)
          : life.playbook === 'getting_paid' ? stepGettingPaidCase(life, event, settings.time_zone)
            : life.playbook === 'errand' ? stepErrandCase(life, event, settings.time_zone)
              // D-410 slice 12g — a comment on the owner's YouTube channel (ruling 35).
              : life.playbook === 'comment' ? stepCommentCase(life, event)
              : life.playbook === 'store_order' ? stepStoreOrderCase(life, event)
                : life.playbook === 'tenant_request' ? stepTenantRequestCase(life, event, TENANT_REQUEST_TIMING, settings.time_zone)
                  : life.playbook === 'rent' ? stepRentCase(life, event, settings.time_zone)
                    : stepSupportCase(life, event);

/** When a case's next timer comes due, by its playbook. */
export const aiAutomationCaseNextTimerAt = (life: AiAutomationCaseLife): number | undefined =>
  life.playbook === 'hiring' ? undefined : life.playbook === 'sales' ? salesCaseNextTimerAt(life)
    : life.playbook === 'booking' ? bookingCaseNextTimerAt(life)
      // D-410 part 5d — an order's case waits on no timer.
      : life.playbook === 'order' ? undefined
        : life.playbook === 'outreach' ? outreachCaseNextTimerAt(life)
          : life.playbook === 'getting_paid' ? gettingPaidCaseNextTimerAt(life)
            : life.playbook === 'errand' ? errandCaseNextTimerAt(life)
              // D-410 slice 12g — a comment's case closes after its quiet.
              : life.playbook === 'comment' ? commentCaseNextTimerAt(life)
              // D-410 slice 12d — nor does a store order's: reads move it.
              : life.playbook === 'store_order' ? undefined
                : life.playbook === 'tenant_request' ? tenantRequestCaseNextTimerAt(life)
                  : life.playbook === 'rent' ? rentCaseNextTimerAt(life) : supportCaseNextTimerAt(life);

/** D-410 part 5a — a case moved to another playbook at `at` (§7.4), as a support case that turns into an upsell: it
 *  starts at the new playbook's first state and keeps what every case keeps, its reopenings and corrections included.
 *  What was read stays with the case, and its rank never falls: both are kept apart from its life. A case moved into
 *  sales is quiet from the move, so it still closes if nobody writes again: later than 30 days after the last email,
 *  never sooner. Null when nothing moves: the case is already in that playbook, or the owner holds it, and a case the
 *  owner holds keeps its playbook. D-410 slice 12a — save an outreach case, which moves out on its person's reply even
 *  while the owner holds it, and stays theirs: its playbook only follows up the owner's message, so a reply left in it
 *  could be answered by nobody, not by a draft while they hold it, nor once they hand it back. */
export const switchAiAutomationCasePlaybook = (
  life: AiAutomationCaseLife, to: AiAutomationPlaybookId, at: number,
): AiAutomationCaseLife | null => {
  const keepsHold = life.playbook === 'outreach' && life.handed_over;
  if (life.playbook === to || (life.handed_over && !keepsHold)) return null;
  if (life.playbook === 'hiring' || to === 'hiring') return null;
  // D-410 part 5d — an order's case is its order's, and nothing moves into one: it is opened by the payment alone.
  if (life.playbook === 'order' || to === 'order') return null;
  // D-410 slice 12a — nothing moves into outreach: a case is one only from the owner's watch (ruling 29). An outreach
  // case moves out on its person's reply.
  if (to === 'outreach') return null;
  // D-410 slice 12b — an invoice's case is its invoice's: nothing moves into one, and its client's emails about it stay in
  // it, whatever they ask.
  if (life.playbook === 'getting_paid' || to === 'getting_paid') return null;
  // D-410 slice 12c — an errand's case is its commitment's: nothing moves into one, and a company's emails in it stay.
  if (life.playbook === 'errand' || to === 'errand') return null;
  // D-410 slice 12g — a comment's case is its thread's: opened by a read of its channel alone, and nothing moves into or
  // out of one, whatever a comment is placed as.
  if (life.playbook === 'comment' || to === 'comment') return null;
  // D-410 slice 12d — a store order's case is its order's: opened by a read alone, and nothing moves into one.
  if (life.playbook === 'store_order' || to === 'store_order') return null;
  // D-410 slice 12e — a tenant's request is its tenant's: nothing moves out of one, whatever their later emails are placed
  // as, and a case moves into one only on the contract its sender was found on (`switchToTenantRequestCase`).
  if (life.playbook === 'tenant_request' || to === 'tenant_request') return null;
  // D-410 slice 12e, its fourth part — a rent case is its tenancy's: opened on a live contract alone, nothing moves into
  // one, and its tenant's emails in it stay, whatever they ask (ruling 34).
  if (life.playbook === 'rent' || to === 'rent') return null;
  // D-410 part 5c, step 2b — a booking case that keeps a booking, or waits on its call, stays one: another playbook keeps
  // no booking, so the case would lose the one it made, and a later move or cancel would find none.
  if (life.playbook === 'booking' && (life.booking !== undefined || life.booking_run !== undefined)) return null;
  const base = {
    closed: life.closed, handed_over: keepsHold, reopened: life.reopened,
    ...(keepsHold && life.taken_over === true ? { taken_over: true as const } : {}),
    ...(life.corrections !== undefined ? { corrections: life.corrections } : {}),
  };
  return to === 'sales'
    ? { ...base, playbook: 'sales', state: 'inquiring', quiet_since: at }
    : to === 'booking'
      ? { ...base, playbook: 'booking', state: 'requested', quiet_since: at }
      : { ...base, playbook: 'support', state: 'open' };
};

/** D-410 slice 12e — a case taking a tenant's request's playbook (ruling 32's "Sender is a tenant"): its sender is a
 *  tenant on a live contract, found by their email once the sender's check passed, so it takes it whatever its triage
 *  said. It starts reported, bound to that contract, and keeps what every case keeps, as on any move (§7.4): what was
 *  read stays with the case, and its rank never falls. Null when nothing moves: it is a tenant's request already (it
 *  keeps its contract), its playbook keeps it (an order's, an invoice's, an errand's, a store order's or a rent case
 *  (slice 12e, its fourth part: its tenant's reply to a reminder stays in it), a booking that keeps one or waits on its
 *  call), or the owner holds it, save an outreach case, which moves on its person's
 *  reply and stays theirs, as on any move. Null too for an id that is no contract's. */
export const switchToTenantRequestCase = (life: AiAutomationCaseLife, contract_id: string): TenantRequestCaseLife | null => {
  if (!isTenantContractId(contract_id)) return null;
  const keepsHold = life.playbook === 'outreach' && life.handed_over;
  if (life.playbook === 'hiring' || life.playbook === 'tenant_request' || (life.handed_over && !keepsHold)) return null;
  if (life.playbook === 'order' || life.playbook === 'getting_paid' || life.playbook === 'errand'
    || life.playbook === 'store_order' || life.playbook === 'rent') {
    return null;
  }
  if (life.playbook === 'booking' && (life.booking !== undefined || life.booking_run !== undefined)) return null;
  return {
    playbook: 'tenant_request', state: 'reported', contract_id, closed: life.closed, handed_over: keepsHold,
    reopened: life.reopened,
    ...(keepsHold && life.taken_over === true ? { taken_over: true as const } : {}),
    ...(life.corrections !== undefined ? { corrections: life.corrections } : {}),
  };
};

/** D-410 ruling 33 — a processor's id for a dispute (Stripe's `du_…`): printable, with no spaces, at most 255 long. */
export const isAiAutomationDisputeId = (value: unknown): value is string =>
  typeof value === 'string' && /^[\x21-\x7e]{1,255}$/u.test(value);

/** The incident rank a `raise` effect leaves: at least Important. */
export const raisedIncidentRank = (rank: IncidentRank): IncidentRank =>
  rank === 'critical' ? 'critical' : 'important';

/** The owner's words for a support case's state (§7, for the case's header). */
export const SUPPORT_STATE_WORDS: Readonly<Record<SupportState, string>> = {
  open: 'Open',
  needs_info: 'Waiting on the customer',
  resolved: 'Resolved',
  escalated: 'Escalated to you',
};

/** D-410 part 5a — the owner's words for a sales case's state (§7.3, for the case's header). */
export const SALES_STATE_WORDS: Readonly<Record<SalesState, string>> = {
  inquiring: 'Asking',
  qualified: 'A lead',
  escalated: 'Escalated to you',
};

/** D-410 part 5c — the owner's words for a booking case's state (§7.5, for the case's header). */
/** D-410 part 5d — the owner's words for an order's case's state (§7.6, for the case's header). */
export const ORDER_STATE_WORDS: Readonly<Record<OrderState, string>> = {
  paid: 'Paid',
  made: 'Document made',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
  refunded: 'Refunded',
  disputed: 'Disputed',
  escalated: 'Escalated to you',
};

/** D-410 slice 12a — the owner's words for an outreach case's state (§7.5, for the case's header). */
export const OUTREACH_STATE_WORDS: Readonly<Record<OutreachState, string>> = {
  waiting: 'Waiting for a reply',
  replied: 'They replied',
  stopped: 'On your stop list',
  no_answer: 'No answer',
  escalated: 'Escalated to you',
  ended: 'Follow-ups ended',
};

/** D-410 slice 12b — the owner's words for a getting-paid case's state (§7.5, for the case's header). */
export const GETTING_PAID_STATE_WORDS: Readonly<Record<GettingPaidState, string>> = {
  sent: 'Not due yet',
  due: 'Reminding them',
  promised: 'They promised a date',
  says_paid: 'They say they paid',
  disputed: 'They dispute it',
  overdue: 'Overdue',
  paid: 'Paid',
  credited: 'Credited',
  carried_forward: 'Carried to a later invoice',
  escalated: 'Escalated to you',
};

/** D-410 slice 12c — the owner's words for an errand case's state (§7.5, for the case's header). */
export const ERRAND_STATE_WORDS: Readonly<Record<ErrandState, string>> = {
  noted: 'Waiting for its time',
  asked: 'Asked you',
  unpaid: 'Not paid yet',
  cancelling: 'Cancelling',
  kept: 'Kept',
  paid: 'Paid',
  cancelled: 'Cancelled',
  lapsed: 'Its date passed',
  ended: 'Closed in your commitments',
  escalated: 'Escalated to you',
};

/** D-410 slice 12g — the owner's words for a comment's case's state (for the case's header). */
export const COMMENT_STATE_WORDS: Readonly<Record<CommentState, string>> = {
  open: 'To answer',
  answered: 'Answered',
  escalated: 'With you',
};

/** D-410 slice 12d — the owner's words for a store order's state (§7.5, for the case's header). */
export const STORE_ORDER_STATE_WORDS: Readonly<Record<StoreOrderState, string>> = {
  paid: 'Paid, not sent yet',
  fulfilled: 'Sent',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
  refunded: 'Refunded',
};

/** D-410 slice 12e — the owner's words for a tenant's request's state (for the case's header). */
export const TENANT_REQUEST_STATE_WORDS: Readonly<Record<TenantRequestState, string>> = {
  reported: 'Reported',
  with_owner: 'With you',
  contractor_asked: 'Contractor asked',
  booked: 'Visit booked',
  done: 'Done',
};

/** D-410 slice 12e, its fourth part — the owner's words for a rent case's state (ruling 34, for the case's header). */
export const RENT_STATE_WORDS: Readonly<Record<RentState, string>> = {
  watching: 'Watching their statement',
  reminding: 'Reminding them',
  says_paid: 'They say they paid',
  asks_time: 'They ask for time',
  disputed: 'They dispute it',
  repair: 'They report a repair',
  ended: 'Tenancy ended',
  escalated: 'Escalated to you',
};

export const BOOKING_STATE_WORDS: Readonly<Record<BookingState, string>> = {
  requested: 'Asking for a time',
  booked: 'Booked',
  moved: 'Moved',
  cancelled: 'Cancelled',
  no_show: 'Did not come',
  done: 'Done',
  escalated: 'Escalated to you',
};

/** D-410 part 5c, step 3b — a kept booking read back: an app, an id and a start, or nothing. */
const bookingKeptOf = (value: unknown): AiAutomationBookingKept | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  return isAiAutomationBookingApp(raw.app) && typeof raw.id === 'string' && raw.id !== '' && raw.id.length <= 256
    && typeof raw.start === 'number' && Number.isSafeInteger(raw.start)
    ? { app: raw.app, id: raw.id, start: raw.start } : undefined;
};
const bookingRunOf = (value: unknown): AiAutomationBookingRun | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  if (typeof raw.run_id !== 'string' || raw.run_id === '' || raw.run_id.length > 256 || !isAiAutomationBookAction(raw.action)
    || !isAiAutomationBookingApp(raw.app)) return undefined;
  return {
    run_id: raw.run_id, action: raw.action, app: raw.app,
    ...(typeof raw.start === 'number' && Number.isSafeInteger(raw.start) ? { start: raw.start } : {}),
  };
};

/** A case's life read back from storage: anything malformed is a new support case's, open. */
export const parseAiAutomationCaseLife = (value: unknown): AiAutomationCaseLife => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return newSupportCaseLife();
  const raw = value as Record<string, unknown>;
  if (!isAiAutomationPlaybookId(raw.playbook) || typeof raw.closed !== 'boolean'
    || typeof raw.handed_over !== 'boolean' || !Number.isSafeInteger(raw.reopened)) {
    return newSupportCaseLife();
  }
  const time = (key: string): number | undefined =>
    typeof raw[key] === 'number' && Number.isSafeInteger(raw[key]) ? raw[key] as number : undefined;
  const flag = (key: string): boolean | undefined => (typeof raw[key] === 'boolean' ? raw[key] as boolean : undefined);
  const corrections = time('corrections');
  if (raw.playbook === 'sales') {
    if (!isSalesState(raw.state)) return newSupportCaseLife();
    const read_checked = Array.isArray(raw.read_checked)
      ? SALES_LEAD_VARIABLES.filter((name) => (raw.read_checked as unknown[]).includes(name)) : undefined;
    const qualified_at = time('qualified_at');
    const quiet_since = time('quiet_since');
    const lead_task_id = typeof raw.lead_task_id === 'string' && raw.lead_task_id !== '' && raw.lead_task_id.length <= 2048
      ? raw.lead_task_id : undefined;
    const lead_record = createdAs(raw.lead_record, 'id');
    const lead_run = createdAs(raw.lead_run, 'run_id');
    return {
      playbook: 'sales', state: raw.state, closed: raw.closed, handed_over: raw.handed_over,
      reopened: raw.reopened as number,
      ...(raw.handed_over === true && raw.taken_over === true ? { taken_over: true as const } : {}),
      ...(corrections !== undefined ? { corrections } : {}),
      ...(read_checked !== undefined && read_checked.length > 0 ? { read_checked } : {}),
      ...(qualified_at !== undefined ? { qualified_at } : {}),
      ...(quiet_since !== undefined ? { quiet_since } : {}),
      ...(isAiAutomationLeadAnswer(raw.lead) ? { lead: raw.lead } : {}),
      ...(lead_task_id !== undefined ? { lead_task_id } : {}),
      ...(lead_record !== undefined ? { lead_record } : {}),
      ...(lead_record === undefined && lead_run !== undefined ? { lead_run } : {}),
    };
  }
  // D-410 part 5d — an order's case: its state, its order, and the document made for it.
  if (raw.playbook === 'order') {
    if (!isOrderState(raw.state) || !isSellerOrderKey(raw.order_key)) return newSupportCaseLife();
    // D-410 slice 11 — its draft as read; one not of that shape is none, so its send asks.
    const draft = aiAutomationOrderDraftOf(raw.draft);
    return {
      playbook: 'order', state: raw.state, order_key: raw.order_key, closed: raw.closed, handed_over: raw.handed_over,
      reopened: raw.reopened as number,
      ...(raw.handed_over === true && raw.taken_over === true ? { taken_over: true as const } : {}),
      ...(corrections !== undefined ? { corrections } : {}),
      ...(isAiAutomationArtifactHash(raw.artifact_hash) ? { artifact_hash: raw.artifact_hash } : {}),
      ...(draft !== undefined ? { draft } : {}),
      ...(isAiAutomationDisputeId(raw.dispute_id) ? { dispute_id: raw.dispute_id } : {}),
    };
  }
  // D-410 slice 12a — an outreach case: its watch, its wait and its follow-ups.
  if (raw.playbook === 'outreach') {
    const waiting_since = time('waiting_since');
    const follow_ups = time('follow_ups');
    if (!isOutreachState(raw.state) || typeof raw.watch_id !== 'string' || raw.watch_id === '' || raw.watch_id.length > 256
      || waiting_since === undefined || follow_ups === undefined || follow_ups < 0) {
      return newSupportCaseLife();
    }
    return {
      playbook: 'outreach', state: raw.state, watch_id: raw.watch_id, waiting_since, follow_ups,
      closed: raw.closed, handed_over: raw.handed_over, reopened: raw.reopened as number,
      ...(raw.handed_over === true && raw.taken_over === true ? { taken_over: true as const } : {}),
      ...(corrections !== undefined ? { corrections } : {}),
      ...(flag('reminded') !== undefined ? { reminded: flag('reminded')! } : {}),
    };
  }
  // D-410 slice 12b — a getting-paid case: its invoice, its schedule and its reminders.
  if (raw.playbook === 'getting_paid') {
    const due_at = time('due_at');
    const next_at = time('next_at');
    const reminders = time('reminders');
    const slot = time('slot');
    if (!isGettingPaidState(raw.state) || aiAutomationInvoiceOf(raw.invoice_key) === null || due_at === undefined
      || next_at === undefined || reminders === undefined || reminders < 0 || slot === undefined || slot < 0) {
      return newSupportCaseLife();
    }
    return {
      playbook: 'getting_paid', state: raw.state, invoice_key: raw.invoice_key as string, due_at, reminders, slot, next_at,
      closed: raw.closed, handed_over: raw.handed_over, reopened: raw.reopened as number,
      ...(raw.handed_over === true && raw.taken_over === true ? { taken_over: true as const } : {}),
      ...(corrections !== undefined ? { corrections } : {}),
      ...(flag('reminded') !== undefined ? { reminded: flag('reminded')! } : {}),
    };
  }
  // D-410 slice 12e, its fourth part — a rent case: its tenancy, its day of the month, the month it works and its
  // reminders.
  if (raw.playbook === 'rent') {
    const due_day = time('due_day');
    const next_at = time('next_at');
    const reminders = time('reminders');
    const slot = time('slot');
    const due_on = typeof raw.due_on === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(raw.due_on)
      && gettingPaidDayAt(raw.due_on) !== null ? raw.due_on : undefined;
    if (!isRentState(raw.state) || !isTenantContractId(raw.contract_id) || due_day === undefined || !isRentDueDay(due_day)
      || due_on === undefined || next_at === undefined || reminders === undefined || reminders < 0 || slot === undefined
      || slot < 0 || slot > RENT_TIMING.reminders) {
      return newSupportCaseLife();
    }
    return {
      playbook: 'rent', state: raw.state, contract_id: raw.contract_id, due_day, due_on, slot, next_at, reminders,
      closed: raw.closed, handed_over: raw.handed_over, reopened: raw.reopened as number,
      ...(raw.handed_over === true && raw.taken_over === true ? { taken_over: true as const } : {}),
      ...(corrections !== undefined ? { corrections } : {}),
      ...(flag('reminded') !== undefined ? { reminded: flag('reminded')! } : {}),
    };
  }
  // D-410 slice 12d — a store order's case: its store and order, its name, when it was paid, and its open dispute.
  // D-410 slice 12g — a comment's case, its thread and its commenter whole, or none.
  if (raw.playbook === 'comment') {
    const author = commentAuthorOf(raw.author);
    const mark = commentReadMarkOf(raw);
    const video_title = commentVideoTitleOf(raw.video_title);
    const quiet_since = time('quiet_since');
    if (raw.youtube_channel_id !== undefined && (raw.discord !== undefined || !isYouTubeChannelId(raw.youtube_channel_id))) return newSupportCaseLife();
    if (raw.discord !== undefined && (!isDiscordCommentChannel(raw.discord) || !isDiscordSnowflake(raw.thread_id)
      || raw.video_id !== undefined || !isDiscordSnowflake(author?.channel_id))) return newSupportCaseLife();
    if (raw.reply_revision !== undefined && (typeof raw.reply_revision !== 'number'
      || !Number.isSafeInteger(raw.reply_revision) || raw.reply_revision < 1)) return newSupportCaseLife();
    if (!isCommentState(raw.state) || typeof raw.connection !== 'string' || !CONNECTION_NAME_REGEX.test(raw.connection)
      || !isYouTubeCommentId(raw.thread_id) || (raw.video_id !== undefined && !isYouTubeCommentId(raw.video_id))
      || author === null || mark === null) {
      return newSupportCaseLife();
    }
    return {
      playbook: 'comment', state: raw.state, connection: raw.connection, thread_id: raw.thread_id,
      ...(raw.reply_revision !== undefined ? { reply_revision: raw.reply_revision } : {}),
      ...(raw.youtube_channel_id !== undefined ? { youtube_channel_id: raw.youtube_channel_id } : {}),
      ...(raw.discord !== undefined ? { discord: raw.discord } : {}),
      ...(raw.video_id !== undefined ? { video_id: raw.video_id as string } : {}),
      ...(raw.video_id !== undefined && video_title !== undefined ? { video_title } : {}), author,
      read_to: mark.read_to, read_edge: mark.read_edge, posted: mark.posted,
      ...(quiet_since !== undefined ? { quiet_since } : {}),
      closed: raw.closed, handed_over: raw.handed_over, reopened: raw.reopened as number,
      ...(raw.handed_over === true && raw.taken_over === true ? { taken_over: true as const } : {}),
      ...(corrections !== undefined ? { corrections } : {}),
    };
  }
  if (raw.playbook === 'store_order') {
    const paid_at = time('paid_at');
    const dispute = raw.dispute === undefined ? undefined : storeOrderDisputeOf(raw.dispute);
    if (!isStoreOrderState(raw.state) || typeof raw.connection !== 'string' || !CONNECTION_NAME_REGEX.test(raw.connection)
      || !isStoreOrderId(raw.order_id) || !isStoreOrderName(raw.name) || paid_at === undefined || dispute === null) {
      return newSupportCaseLife();
    }
    const sent_at = time('sent_at');
    return {
      playbook: 'store_order', state: raw.state, connection: raw.connection, order_id: raw.order_id, name: raw.name,
      paid_at, ...(sent_at !== undefined ? { sent_at } : {}), closed: raw.closed, handed_over: raw.handed_over,
      reopened: raw.reopened as number,
      ...(raw.late_told === true ? { late_told: true as const } : {}),
      ...(dispute !== undefined ? { dispute } : {}),
      ...(raw.handed_over === true && raw.taken_over === true ? { taken_over: true as const } : {}),
      ...(corrections !== undefined ? { corrections } : {}),
    };
  }
  // D-410 slice 12c — an errand case: its commitment, its kind, its date and its asks.
  if (raw.playbook === 'errand') {
    const due_at = time('due_at');
    const next_at = time('next_at');
    const asks = time('asks');
    if (!isErrandState(raw.state) || !isAiAutomationErrandKind(raw.kind) || aiAutomationErrandOf(raw.commitment_key) === null
      || due_at === undefined || next_at === undefined || asks === undefined || asks < 0) {
      return newSupportCaseLife();
    }
    return {
      playbook: 'errand', state: raw.state, kind: raw.kind, commitment_key: raw.commitment_key as string, due_at, next_at,
      asks, closed: raw.closed, handed_over: raw.handed_over, reopened: raw.reopened as number,
      ...(raw.handed_over === true && raw.taken_over === true ? { taken_over: true as const } : {}),
      ...(corrections !== undefined ? { corrections } : {}),
    };
  }
  // D-410 slice 12e — a tenant's request: its contract, the repair's details read, and when it was reported.
  if (raw.playbook === 'tenant_request') {
    if (!isTenantRequestState(raw.state) || !isTenantContractId(raw.contract_id)) return newSupportCaseLife();
    const details_read = Array.isArray(raw.details_read)
      ? TENANT_REPAIR_DETAILS.filter((name) => (raw.details_read as unknown[]).includes(name)) : [];
    const reported_at = time('reported_at');
    // Part 3 — its contractor: when asked, whether they answered or the owner was told they had not, and the day.
    const contractor_asked_at = time('contractor_asked_at');
    const visit = tenantVisitOf(raw.visit);
    // Its seventh part — what a day from a new email replaced.
    const before_new_email = parseTenantBeforeNewEmail(raw.before_new_email);
    return {
      playbook: 'tenant_request', state: raw.state, contract_id: raw.contract_id, closed: raw.closed,
      handed_over: raw.handed_over, reopened: raw.reopened as number,
      ...(raw.handed_over === true && raw.taken_over === true ? { taken_over: true as const } : {}),
      ...(corrections !== undefined ? { corrections } : {}),
      ...(details_read.length > 0 ? { details_read } : {}),
      ...(reported_at !== undefined ? { reported_at } : {}),
      ...(contractor_asked_at !== undefined ? { contractor_asked_at } : {}),
      ...(raw.contractor_heard === true ? { contractor_heard: true as const } : {}),
      ...(raw.contractor_late_told === true ? { contractor_late_told: true as const } : {}),
      ...(visit && time('visit_check_at') !== undefined && {visit_check_at:time('visit_check_at')!}),
      ...((raw.repair_review === 'cancelled' || raw.repair_review === 'completion') && {repair_review:raw.repair_review}),
      ...(visit !== undefined ? { visit } : {}),
      ...(visit !== undefined && raw.visit_new_email === true ? { visit_new_email: true as const } : {}),
      ...(visit !== undefined && raw.visit_new_email === true && before_new_email !== undefined ? { before_new_email } : {}),
    };
  }
  // D-410 part 5c — a booking case: its state and when either side last wrote.
  if (raw.playbook === 'hiring' && isHiringTracker(raw.tracker)) {
    const booking = parseAiAutomationCaseLife({ ...raw, playbook: 'booking' });
    if (booking.playbook !== 'booking') return newSupportCaseLife();
    return { ...booking, playbook: 'hiring', tracker: raw.tracker };
  }
  if (raw.playbook === 'booking') {
    if (!isBookingState(raw.state)) return newSupportCaseLife();
    const quiet_since = time('quiet_since');
    const booking = bookingKeptOf(raw.booking);
    const booking_run = bookingRunOf(raw.booking_run);
    return {
      playbook: 'booking', state: raw.state, closed: raw.closed, handed_over: raw.handed_over, reopened: raw.reopened as number,
      ...(raw.handed_over === true && raw.taken_over === true ? { taken_over: true as const } : {}),
      ...(corrections !== undefined ? { corrections } : {}),
      ...(quiet_since !== undefined ? { quiet_since } : {}),
      ...(booking !== undefined ? { booking } : {}),
      ...(booking_run !== undefined ? { booking_run } : {}),
    };
  }
  if (!isSupportState(raw.state)) return newSupportCaseLife();
  const waiting_since = time('waiting_since');
  return {
    playbook: 'support', state: raw.state, closed: raw.closed, handed_over: raw.handed_over,
    reopened: raw.reopened as number,
    ...(raw.handed_over === true && raw.taken_over === true ? { taken_over: true as const } : {}),
    ...(waiting_since !== undefined ? { waiting_since } : {}),
    ...(flag('reminded') !== undefined ? { reminded: flag('reminded')! } : {}),
    ...(flag('reminder_sent') !== undefined ? { reminder_sent: flag('reminder_sent')! } : {}),
    ...(flag('fix_sent') !== undefined ? { fix_sent: flag('fix_sent')! } : {}),
    ...(corrections !== undefined ? { corrections } : {}),
    ...(flag('resolved_unconfirmed') !== undefined ? { resolved_unconfirmed: flag('resolved_unconfirmed')! } : {}),
  };
};

// ────────────────────────────────────────────────────────────────
// A case as the owner reads it, and taking it over (§7, §17; ruling 15)
// ────────────────────────────────────────────────────────────────

/** What became of an action in the automation's log (§8): `auto`, run on its own cell; for an ask, the owner's answer
 *  (`approved` as it was, `edited` then approved, `denied`), `expired` with no answer, or `withdrawn` (the owner answered
 *  in the thread, or took the case over); `failed` once it was let run; `refused` by its cell, a pause or the owner
 *  holding the case. Absent: an ask still waiting. D-410 slice 10 — `went`: Notify first told the owner it would go
 *  unless they stopped it, nobody did, and it ran when its time came (§4.1). That is no approval of the owner's: it
 *  teaches nothing, and it counts toward the automation's limits as what it did on its own. */
export const AI_AUTOMATION_ACTION_OUTCOMES = ['auto', 'approved', 'edited', 'denied', 'expired', 'withdrawn', 'failed', 'refused', 'went'] as const;
export type AiAutomationActionOutcome = typeof AI_AUTOMATION_ACTION_OUTCOMES[number];
export const isAiAutomationActionOutcome = (value: unknown): value is AiAutomationActionOutcome =>
  (AI_AUTOMATION_ACTION_OUTCOMES as readonly unknown[]).includes(value);

/** One entry of a case's log, as the owner reads it: ids, ranks and Recued's own words, nothing of the sender's. */
export interface AiAutomationCaseAction {
  readonly action_id: string;
  /** The owner's correction leaves the actual outcome in the log. */
  readonly corrected_at?: number;
  readonly tool_name: string;
  readonly turn_id: string;
  /** What its cell let it do: run on its own, ask, or refuse. */
  readonly decision: 'run' | 'ask' | 'refuse';
  /** What the grid decided, whole: both ranks, the term, the cell and the pieces that decided it (§8). Absent only for
   *  an entry whose decision cannot be read back. */
  readonly grid?: GridDecision;
  /** The held write its ask is, when it was held. */
  readonly hold_run_id?: string;
  readonly outcome?: AiAutomationActionOutcome;
  /** D-410 slice 10 — why it was withdrawn (`outcome: 'withdrawn'`): the owner answered in the thread or took the case
   *  over, or the customer wrote again before a reply waiting for its time went (§4.1). Absent on an entry withdrawn
   *  before why was kept, and on a reply kept as a draft in a case the owner holds. */
  readonly withdrawn_because?: ChatPlanWithdrawal;
  /** 2026-12-25 — a reply that failed (`outcome: 'failed'`) with nothing to prove it never went (D-207): it may have
   *  reached its customer, so it is never said to have failed. */
  readonly unconfirmed?: true;
  readonly decided_at: number;
  readonly settled_at?: number;
}

export interface AiAutomationWrongCallRequest {
  readonly automation_id: string;
  readonly action_id: string;
}
export interface AiAutomationWrongCallResult {
  readonly corrected_at: number;
  readonly ended: number;
}

/** Only a review of an action that ran can correct it. An unanswered ask still needs its usual decision. */
export const canCorrectAiAutomationAction = (action: AiAutomationCaseAction): boolean =>
  action.grid !== undefined && action.grid.action_rank >= 2 &&
  (action.outcome === 'auto' || action.outcome === 'went' || action.outcome === 'approved' || action.outcome === 'edited');

/** At most this many of a case's log entries come with it, newest first. */
export const AI_AUTOMATION_CASE_VIEW_ACTIONS = 50;

/** D-410 slice 4b — an entry of an AI automation's log, as its page lists it (§17.1): an entry of one of its cases'
 *  logs, with that case and the case's Chat, which the entry links to. */
export interface AiAutomationLogEntry extends AiAutomationCaseAction {
  readonly case_id: string;
  /** The case's Chat. Null: the case has none yet. */
  readonly chat_session_id: string | null;
  /** The case's name: its Chat's title as the owner knows it now, for an email's case the email's subject. It can be a
   *  stranger's words: shown as text and cut, never as a link or as Recued's own. Absent when it has none. */
  readonly case_name?: string;
}

/** Where the next page of an automation's log starts: after this entry, the oldest the last page showed. */
export interface AiAutomationLogCursor {
  readonly decided_at: number;
  readonly action_id: string;
}

/** `ai_automation.log.list`: an automation's log, newest first, a page at a time. */
export interface AiAutomationLogRequest {
  /** The automation's dish id. */
  readonly automation_id: string;
  readonly cursor?: AiAutomationLogCursor;
  /** D-410 slice 10 — only the entries a digest counted (§17.1): what went on its own, or the calls its grid refused,
   *  in its span, as the digest counts them. A server before it refuses the field. */
  readonly counted?: AiAutomationLogCounted;
}

/** The hour ending at the latest ownership alert and the highest count in an hour in the preceding 30 days. */
export interface AiAutomationRefusalAlert {
  readonly at: number;
  readonly count: number;
  readonly previous_peak: number;
}

export interface AiAutomationLogPage {
  readonly refusal_alert?: AiAutomationRefusalAlert;
  readonly entries: readonly AiAutomationLogEntry[];
  /** Absent: no older entry. */
  readonly next_cursor?: AiAutomationLogCursor;
}

/** At most this many entries come in a page of an automation's log. */
export const AI_AUTOMATION_LOG_PAGE = 50;

/** D-410 slice 4b — what each of a case's tools did, as its items name it. */
const ACTION_WHAT: Readonly<Record<string, string>> = {
  [AI_AUTOMATION_REPLY_TOOL]: 'A reply to the customer',
  // D-410 slice 12g, its second part, its third step — a reply under a comment on the owner's video (ruling 35).
  [AI_AUTOMATION_COMMENT_REPLY_TOOL]: 'A public reply',
  'work.create': 'A task for you',
  // D-410 part 5d — an order's two actions.
  'paid_document.generate': 'The document for the order',
  'paid_document.deliver': 'The document sent to the customer',
  // D-410 slice 12b — a getting-paid case's reminder, Recued's own send.
  [AI_AUTOMATION_PAYMENT_REMIND]: 'A payment reminder to the client',
  // D-410 slice 12e, its third part — a tenant's request's two, Recued's own sends (ruling 34).
  [AI_AUTOMATION_CONTRACTOR_REQUEST]: 'An email asking the contractor for a day',
  [AI_AUTOMATION_TENANT_VISIT]: 'The contractor\'s day told to the tenant',
};

/** 2026-12-24 — a reply its case kept as a draft for the owner, and what became of it: the owner holds the case, or its
 *  automation only drafts. The grid ranks it "look or draft" (§3.1). Nobody received it, so its entry never reads as a
 *  reply that went. */
const DRAFT_WHAT = 'A draft reply for you';
const DRAFT_BECAME: Readonly<Record<string, string>> = {
  [AI_AUTOMATION_REPLY_TOOL]: 'Nothing was sent',
  [AI_AUTOMATION_COMMENT_REPLY_TOOL]: 'Nothing was posted',
};

/** D-410 slice 10 — what a withdrawn entry says, by why. */
const WITHDRAWN_BECAUSE_WORDS: Readonly<Record<ChatPlanWithdrawal, string>> = {
  owner_answered: 'Withdrawn: you answered in the thread',
  taken_over: 'Withdrawn: you took the case over',
  newer_message: 'Withdrawn: the customer wrote again',
  goal_over: 'Withdrawn: Recued no longer works on the goal it was for',
  goal_moved_on: 'Withdrawn: the goal it was for no longer needed it',
};

/** D-410 slice 12b — the calls whose entry withdrawn with no why kept was withdrawn by the automation itself, never by
 *  the owner. A reminder keeps why whenever the owner's doing withdrew it. An order's document's ask holds no run, so the
 *  owner answering or taking its case over never withdraws it: its case closing, its document made another way, or a
 *  yes while paused does. */
const WITHDRAWN_WHY_ALWAYS_KEPT: Readonly<Record<string, true>> = {
  [AI_AUTOMATION_PAYMENT_REMIND]: true, 'paid_document.generate': true, 'paid_document.deliver': true,
  [AI_AUTOMATION_CONTRACTOR_REQUEST]: true, [AI_AUTOMATION_TENANT_VISIT]: true,
};

/** An entry that does not say why was withdrawn before why was kept, when those two were the only reasons, unless its
 *  call always keeps why; one whose why this app does not know came from a newer server, and is the automation's,
 *  never either of them. */
const withdrawnWords = (because: string | undefined, tool_name: string): string => {
  if (because === undefined) {
    return Object.hasOwn(WITHDRAWN_WHY_ALWAYS_KEPT, tool_name)
      ? 'Withdrawn by the automation' : 'Withdrawn: you answered in the thread or took the case over';
  }
  return Object.hasOwn(WITHDRAWN_BECAUSE_WORDS, because) ? WITHDRAWN_BECAUSE_WORDS[because as ChatPlanWithdrawal]
    : 'Withdrawn by the automation';
};

/** D-410 slice 4b — an entry in a case's log as its items say it (§17.1, §17.2): what the call was, and what became of
 *  it. A refusal says why it was not done: a pause, the owner holding the case (ruling 15), or its grid; a withdrawal,
 *  why it was withdrawn (slice 10). */
export const aiAutomationActionWords = (
  action: Pick<AiAutomationCaseAction, 'tool_name' | 'decision' | 'outcome' | 'grid' | 'withdrawn_because' | 'unconfirmed'>,
): { readonly what: string; readonly became: string } => {
  const drafted = action.grid?.action_rank === 1 && Object.hasOwn(DRAFT_BECAME, action.tool_name)
    ? DRAFT_BECAME[action.tool_name] : undefined;
  const what = drafted !== undefined ? DRAFT_WHAT
    : Object.hasOwn(ACTION_WHAT, action.tool_name) ? ACTION_WHAT[action.tool_name]! : `A call of ${action.tool_name}`;
  if (action.decision === 'refuse' || action.outcome === 'refused') {
    const why = action.grid?.paused === true ? 'the automation was paused'
      : action.grid?.held === true ? 'the case was yours' : 'its grid does not allow it';
    return { what, became: `Not done: ${why}` };
  }
  const failed = action.unconfirmed === true ? 'and Recued could not tell whether it went' : 'and it failed';
  if (action.decision === 'run') {
    return { what, became: action.outcome === 'failed' ? `Tried on its own, ${failed}`
      : action.outcome === 'withdrawn' ? withdrawnWords(action.withdrawn_because, action.tool_name) : drafted ?? 'Done on its own' };
  }
  switch (action.outcome) {
    case undefined: return { what, became: 'Waiting for your answer' };
    case 'approved': return { what, became: 'You approved it' };
    case 'edited': return { what, became: 'You changed it, then approved it' };
    case 'denied': return { what, became: 'You denied it' };
    case 'expired': return { what, became: 'Nobody answered it in time' };
    case 'withdrawn': return { what, became: withdrawnWords(action.withdrawn_because, action.tool_name) };
    case 'failed': return { what, became: `You approved it, ${failed}` };
    case 'auto': return { what, became: 'Done on its own' };
    case 'went': return { what, became: 'Done after you were told: nobody stopped it' };
  }
};

/** D-410 slice 10 — a call of a case's held for its time (Notify first, §4.1): it goes unless the owner stops it. */
export interface AiAutomationCaseWaiting {
  /** The held call: its plan's `hold.run_id`, and its log entry's `hold_run_id`. */
  readonly hold_run_id: string;
  /** `waiting`: for its time. `going`: its time came, nobody stopped it, and it is going now. */
  readonly state: 'waiting' | 'going';
  /** When it goes unless it is stopped. Absent until its notice is out, since its time counts from then (§4.1). */
  readonly goes_at?: number;
}

/** D-410 slice 10 — at most this many calls held for their time are listed at once, oldest first (§17.1). */
export const AI_AUTOMATION_WAITING_LIST_MAX = 100;

/** D-410 slice 10 — a call held for its time as the owner's day lists it (§4.1, §17, §17.1): of any automation, with
 *  what it does, its case, and its notice, which Stop and Stop all answer (`notification.submitAnswer`). */
export interface AiAutomationWaitingItem extends AiAutomationCaseWaiting {
  /** The automation's dish. */
  readonly automation_id: string;
  /** The automation as its owner named it: its dish's name, or its recipe's. Absent when neither can be read. */
  readonly automation_name?: string;
  readonly case_id: string;
  /** The case's Chat, where the call's card is, once it has one. */
  readonly chat_session_id: string | null;
  /** The case's name: its Chat's title as the owner knows it now. Absent when it has none. */
  readonly case_name?: string;
  /** What it does, as its ask says it ("Reply to an email"). */
  readonly what: string;
  /** Its notice, answered Stop, or Stop all, which stops every call of its automation's still waiting for its time.
   *  Absent until the notice is out, which starts its time (quiet hours hold it), and once it is going. */
  readonly notice_ask_id?: string;
}

/** `ai_automation.waiting.list` — every call held for its time that still waits or is going now, oldest first. */
export interface AiAutomationWaitingList {
  readonly items: readonly AiAutomationWaitingItem[];
  /** More wait than are listed (`AI_AUTOMATION_WAITING_LIST_MAX`): each is in its case. */
  readonly more?: true;
}

/** A case as the owner reads it (§7, §17): its header (the rank, where it stands in its playbook, whether it is handed
 *  over, and the variables its automation's pass has read) and its log. */
export interface AiAutomationCaseView {
  /** Omitted by older servers. An owner can report a cancellation only for this visit. */
  readonly visit_revision?: string;
  readonly case_id: string;
  /** The automation's dish. */
  readonly automation_id: string;
  /** D-410 slice 4b — the automation as its owner named it: its dish's name, or its recipe's. Absent when neither can
   *  be read (the dish is gone). */
  readonly automation_name?: string;
  /** The case's Chat, once it has one. */
  readonly chat_session_id: string | null;
  readonly rank: IncidentRank;
  readonly life: AiAutomationCaseLife;
  /** When the case's next timer comes due (a reminder, a close), if one runs. */
  readonly timer_at?: number;
  /** What the automation's pass has read in the case, each the newest value read (§7.1). */
  readonly variables: Readonly<Record<string, string | boolean>>;
  /** D-410 slice 4b — what it read could not be opened (the vault is locked): `variables` is empty for that reason, and
   *  the case's header says so rather than showing a case where nothing was read. */
  readonly variables_unread?: true;
  /** D-410 part 5e, step 2 — a sales case's price, as its automation's price recipe worked it out with the case's
   *  newest email, or why it has none (§3.9). Absent: its automation prices nothing, the case was worked before it did,
   *  or the vault is locked (`variables_unread`). */
  readonly price?: AiAutomationCasePrice;
  /** The ten most recent YouTube comments or Discord messages, oldest first. Only on the owner's case view. */
  readonly comments?: readonly {
    readonly by: 'commenter' | 'owner'; readonly name?: string; readonly text: string; readonly at: number;
    /** Provider ID of a question still awaiting a reply. Older servers omit it. */
    readonly unanswered_id?: string;
  }[];
  /** The case's log, newest first, at most {@link AI_AUTOMATION_CASE_VIEW_ACTIONS}. */
  readonly actions: readonly AiAutomationCaseAction[];
  /** D-410 slice 10 — its calls held for their time, oldest first, as their cards in its Chat show them: each goes
   *  unless the owner stops it. Absent when none waits, and from a server older than slice 10. */
  readonly waiting?: readonly AiAutomationCaseWaiting[];
  readonly created_at: number;
  readonly updated_at: number;
}

/** View flow includes cases without a Chat or a proposed action. Pages are newest first. */
export interface AutomationCaseCursor { readonly updated_at: number; readonly case_id: string }
export interface AutomationCasesRequest { readonly automation_id: string; readonly cursor?: AutomationCaseCursor }
export interface AutomationCasesPage {
  readonly cases: readonly (AutomationCaseCursor & { readonly name?: string })[];
  readonly next_cursor?: AutomationCaseCursor;
}
export interface AutomationEventCursor { readonly at: number; readonly position: number }
export interface AutomationHistoryRequest {
  readonly automation_id: string;
  readonly case_id: string;
  readonly cursor?: AutomationEventCursor;
}
export type AutomationCaseEvent = AutomationEventCursor & (
  | { readonly kind: 'mail' | 'comment' | 'owner_comment' }
  | { readonly kind: 'milestone'; readonly name: string; readonly unconfirmed: boolean }
  | { readonly kind: 'action' | 'outcome'; readonly action: AiAutomationCaseAction }
);
export interface AutomationHistoryPage {
  /** Current position only. No messages, variables, tool arguments or reconstructed historical settings. */
  readonly current: Pick<AiAutomationCaseView, 'case_id' | 'automation_id' | 'chat_session_id' | 'rank' | 'life'
    | 'timer_at' | 'waiting' | 'created_at' | 'updated_at'>;
  readonly pending: number;
  readonly events: readonly AutomationCaseEvent[];
  readonly next_cursor?: AutomationEventCursor;
}

/** Which case: by its id, or by its Chat. */
export type AiAutomationCaseRef = { readonly case_id: string } | { readonly chat_session_id: string };

/** The owner took a case over (ruling 15): what waited in it was withdrawn at once. */
export interface AiAutomationTakeOverResult {
  readonly case: AiAutomationCaseView;
  /** Its asks withdrawn from Approvals and every channel they reached. */
  readonly withdrawn: number;
  /** The replies among them, each kept in the case's Chat as a draft the owner sends, edits or drops. */
  readonly drafts: number;
  /** Its messages that still waited for their turn, withdrawn. */
  readonly dropped: number;
}

/** D-410 slice 4a, part 2's last step — every ask of one kind, approved at once (§15.5): the asks it approved, and
 *  those it did not because they no longer waited (answered on another channel or in another tab first, or
 *  withdrawn), which keep what became of them. By id, so a page clears only what was approved. */
export interface AiAutomationAsksApproveResult {
  readonly approved: readonly string[];
  readonly not_approved: readonly string[];
}

/** The owner handed a case back (ruling 15): the automation works the customer's newest unanswered message as a new
 *  one. Nothing withdrawn comes back on its own. */
export interface AiAutomationHandBackResult {
  readonly case: AiAutomationCaseView;
  /** False when there is nothing to work: no message waits for an answer, or the case is closed. */
  readonly working_newest: boolean;
}
