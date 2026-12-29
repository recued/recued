/** D-410 slice 4b — an AI automation's What it does (§17.3; ruling 13): one page that reads every piece of it and sets
 *  none, each piece in a plain sentence that says where it is set and whether it holds for every automation. The
 *  pieces stay where each is set; this is the one place that reads them all.
 *
 *  The server works it out from the pieces as they stand (`ai_automation.what_it_does`), as it works out the Set up
 *  page's lines (D-405 P4), so it cannot drift from them. A piece it cannot read says so on its own line, and never reads
 *  as nothing set.
 *
 *  The server words every line and every heading here, so a newer server's lines show in an older app as they are. The
 *  app links the places it knows (`AiAutomationWhereSet.kind`) and shows any other place's words unlinked.
 *
 *  Each later slice adds the line for each piece it brings (§12's preamble): Notify first's timings, the digest and the
 *  limits (slices 9 and 10), learned rules (slice 7). The owner's recipes its records can start are read from its grid,
 *  the rules that are on and what their recipes make, each with how many of its records started it from slice 2's
 *  ledger (§6.1, §17.3; ruling 17).
 *
 *  The Set up page's line for each AI automation (`ai_automation.setup`, slice 4b's sixth step) is made from this page:
 *  whether it is switched on, whether it is in rehearsal, and its gaps, each line as the page says it.
 *
 *  Spec: D-410 §17.3, §12 (slice 4b). */
import {
  AI_AUTOMATION_LEARN_APPROVALS,
  AI_AUTOMATION_LEARNED_FOR_MS,
  GRID_PRESET_NAMES,
  gridPresetWords,
  type GridPresetName,
} from './ai-automation-grid.js';
import {
  AI_AUTOMATION_KNOWLEDGE_REVIEW_DAYS, AI_AUTOMATION_OUTREACH_WORDS, AI_AUTOMATION_START_LIMITS, aiAutomationAiLine, aiAutomationAutoOn, aiAutomationSentLine,
  AI_AUTOMATION_GETTING_PAID_WORDS, AI_AUTOMATION_ERRAND_WORDS,
  aiAutomationCanBeSales, aiAutomationCanBook, aiAutomationLimits, aiAutomationPlaybookPickOf, aiAutomationSalesRequired,
  type DishAiAutomation,
} from './ai-automation.js';
// D-410 part 5b, step 4 — where its leads go.
import { aiAutomationLeadCrmOf } from './ai-automation-lead-crm.js';
// D-410 part 5a — the playbook its cases follow.
import { aiAutomationLeadNeedsWords, aiAutomationPickDoes } from './ai-automation-playbook.js';
import { AI_AUTOMATION_BOOKING_NOTICE_HOURS_DEFAULT, type AiAutomationBookingSetting } from './ai-automation-booking.js';
import { BOOKING_APP_NAMES } from './booking-op-terms.js';
import { HIRING_TRACKERS, HIRING_PROCEDURE_WORDS } from './ai-automation-hiring.js';
// D-410 slice 12e, its fifth part — the tenants' setting: its requests, its rent, and Rental Book.
import {
  AI_AUTOMATION_TENANT_WORDS, tenantRentDueDayOf, type RentalBookState,
} from './ai-automation-tenant-request.js';
// D-410 ruling 17 — the owner's recipes its records can start.
import {
  AI_AUTOMATION_RECORD_START_STEPS, aiAutomationKindsWords, aiAutomationRecipeActsWords, aiAutomationRecipeStartWords,
  type AiAutomationRecipeStart, type AiAutomationRecordStarts,
} from './ai-automation-record-starts.js';
import type { ChatModelSourceId } from './chat.js';
// D-410 slice 10, part 4, step 4c-3 — when its Notify first cells tell the owner, the messages they wait for, and its
// limits, in its settings' own words.
import {
  AI_AUTOMATION_DAY_MESSAGE_NAMES, AI_AUTOMATION_LIMITS_WORDS, aiAutomationDayMessageStateWords, aiAutomationDayMessagesUsed,
  aiAutomationNotifyFirstCells, aiAutomationNotifyFirstTellsWords,
  type AiAutomationDayMessages, type AiAutomationLimitsHistory,
} from './ai-automation-settings.js';
import type { AiAutomationPromiseKind } from './ai-automation-promises.js';
import { MESSENGER_VENDOR_DECLARATIONS, MESSENGER_VENDOR_SLUGS } from './messenger-vendors.js';
import { WORK_ENTITY_KINDS, type WorkEntityKind } from './work-entities.js';

// ────────────────────────────────────────────────────────────────
// The page
// ────────────────────────────────────────────────────────────────

/** `ai_automation.what_it_does`: the automation, by its dish's id. */
export interface AiAutomationWhatItDoesRequest {
  readonly automation_id: string;
}

/** Where a piece is set: a place in the app, which the app links to when it knows it, and the words that name it.
 *  `automation_line`: the automation's line on the Automation page (its switch, its model, its pause and its
 *  triggers); `ai_models`: Settings → AI / Models (Pause AI); `notifications`: Settings → Approval & notifications
 *  (where asks and notices go); `automation`: another automation's own page (`automation_id`); `contracts`: the
 *  Contracts page, where a recipe's Always allow is turned off; `today`: Today's daily stream, where "Your day" and
 *  Close the day are set (D-410 slice 10, step 4c-3); `connections_mail`: Connections → Mail, where a mailbox read over
 *  IMAP has its sender check pinned, on its own page (D-410 ruling 28). */
export interface AiAutomationWhereSet {
  readonly kind: string;
  readonly words: string;
  readonly automation_id?: string;
}

/** The places this server names. An app links these, and shows any other kind's words as they are. */
export const AI_AUTOMATION_WHERE_KINDS = [
  'automation_line', 'ai_models', 'notifications', 'automation', 'contracts', 'today', 'connections_mail',
] as const;
export type AiAutomationWhereKind = typeof AI_AUTOMATION_WHERE_KINDS[number];

/** One piece, in a sentence. */
export interface AiAutomationWhatLine {
  /** What the line is about, the same on every server (`source`, `knowledge`, `lookups`, …). */
  readonly key: string;
  readonly text: string;
  readonly where?: AiAutomationWhereSet;
  /** The piece holds for every automation, not this one alone. */
  readonly shared?: true;
  /** Recued could not read the piece, and the line says so. */
  readonly unreadable?: true;
}

export interface AiAutomationWhatSection {
  /** `reads`, `on_its_own`, `always_asks`, `tells_you`, `others`, `missing`, `out_of_date`. */
  readonly key: string;
  readonly title: string;
  readonly lines: readonly AiAutomationWhatLine[];
}

export interface AiAutomationWhatItDoes {
  readonly automation_id: string;
  /** As its cases and its asks name it: its dish's name, else its recipe's. */
  readonly name: string;
  /** In order; a section with nothing to say is left out. */
  readonly sections: readonly AiAutomationWhatSection[];
}

// ────────────────────────────────────────────────────────────────
// The pieces, as the server reads them
// ────────────────────────────────────────────────────────────────

/** What each of Recued's presets would have done with the calls its log keeps. */
export interface AiAutomationPresetCounts {
  /** The calls read, newest first. */
  readonly read: number;
  /** Those that kept what each preset would have done (each one decided in rehearsal). */
  readonly total: number;
  /** The log holds older calls than those read. */
  readonly more: boolean;
  /** The calls each preset would have made without waiting for the owner's yes: its cell Auto, or Notify first, which
   *  goes unless the owner stops it (§4.1). */
  readonly on_its_own: Readonly<Record<GridPresetName, number>>;
}

/** D-410 slice 9 — its asks whose Why names a promise its notes do not state (§17.3), among the calls read: how many,
 *  and how often each kind of promise was among them (a reply that promised two counts toward both). */
export interface AiAutomationUnstatedAsks {
  readonly asks: number;
  readonly by_kind: Readonly<Partial<Record<AiAutomationPromiseKind, number>>>;
}

/** Another automation that works, or starts on, new emails to one of its mailboxes. */
export interface AiAutomationWhatOther {
  readonly automation_id: string;
  readonly name: string;
  /** The mailboxes both take, by address; `all`: every mailbox, as both take every one. */
  readonly mailboxes: readonly string[];
  readonly all: boolean;
}

/** Every piece, as the server read it. `'unreadable'`: Recued could not read it. */
export interface AiAutomationWhatFacts {
  readonly automation_id: string;
  readonly name: string;
  readonly settings: DishAiAutomation;
  /** Its dish is switched on. */
  readonly dish_on: boolean;
  /** The new mail its triggers take: every mailbox (`all`), or these, by address; how many of its triggers take new
   *  mail, and how many of those are on; and whether a filter on one lets only some of it through. */
  readonly sources: {
    readonly all: boolean; readonly mailboxes: readonly string[]; readonly triggers: number; readonly triggers_on: number;
    readonly filtered: boolean;
  } | 'unreadable';
  /** D-410 ruling 28 — the mailboxes it works that are read over IMAP and whose server's check the owner has not pinned,
   *  by address: no sender there passes the sender check, so each reply to their mail asks (§2). Absent: not said. */
  readonly unpinned?: readonly string[] | 'unreadable';
  /** Its notes: how many it reads, and how many it was given that are deleted. */
  readonly knowledge: { readonly found: number; readonly deleted: number } | 'unreadable';
  /** Each lookup it may make (`reach.lookups`) that Recued declares, with whether the app it reads is installed
   *  (`undefined`: Recued could not read it). */
  readonly lookups: ReadonlyArray<{ readonly op_id: string; readonly installed: boolean | undefined }>;
  readonly hiring_ready?: boolean | 'unreadable';
  /** The apps whose reads the owner granted it by name (`reach.data`), by the app's name. */
  readonly data_apps: readonly string[];
  /** Whether where its AI runs is set up now. Undefined: not chosen, or not readable. */
  readonly model_set_up: boolean | undefined;
  readonly calls: AiAutomationPresetCounts | 'unreadable';
  /** The channels its asks reach beyond the app (`NotificationChannelName`s), as Settings → Approval & notifications
   *  has them. */
  readonly ask_channels: readonly string[] | 'unreadable';
  /** Pause AI (Settings → AI / Models; on until `ai_until`, or until the owner resumes it), and the server's pause:
   *  each holds every automation. */
  readonly paused_all: { readonly ai: boolean; readonly ai_until?: number; readonly server: boolean } | 'unreadable';
  readonly others: readonly AiAutomationWhatOther[] | 'unreadable';
  /** D-432 — the owner's automations without Recued's AI that start on new emails there: an email this one takes starts
   *  none of them. Absent: not said. */
  readonly held_back?: readonly AiAutomationWhatOther[] | 'unreadable';
  /** D-410 ruling 17 — the owner's recipes its records can start, each with whether it acts on its own or asks, and how
   *  many of the records it made have started it (§6.1). */
  readonly starts: AiAutomationRecordStarts | 'unreadable';
  /** D-410 slice 7, part 3 — how many live rules its approvals have taught it (ruling 24). Absent: not said. */
  readonly learned?: number | 'unreadable';
  /** D-410 slice 9 — its asks that named a promise its notes do not state, from its log (§17.3). Absent: not said. */
  readonly unstated?: AiAutomationUnstatedAsks | 'unreadable';
  /** D-410 slice 10, part 4, step 4c-3 — its busiest hour and day of the last 30, which raise its limits (§4; ruling
   *  11). Absent: not said. */
  readonly limits_history?: AiAutomationLimitsHistory | 'unreadable';
  /** …and the messages its Notify first cells wait for, each as the server has it, null where it cannot tell (§4.1).
   *  Absent: not said, as where none waits for one. */
  readonly messages?: AiAutomationDayMessages | 'unreadable';
  /** D-419 — a goal Recued works on may write emails for the owner, and answers what comes back to them. */
  readonly goals_write?: true;
  /** D-410 slice 12e, its fifth part — Rental Book, read while it takes tenants' requests. Absent: not said. */
  readonly rental_book?: RentalBookState | 'unreadable';
  readonly now: number;
  /** The owner's IANA zone, for the month a review is in. */
  readonly time_zone?: string;
}

/** At most this many of its calls, newest first, are read for what each preset would have done. */
export const AI_AUTOMATION_WHAT_CALLS_READ = 200;

/** The commenter’s identity is omitted from the thread read. People may still identify themselves in the text. */
export const aiAutomationCommentModelNote = (discord: boolean): string =>
  `The model reads the thread${discord ? '' : ', the title of its video'} and the notes you choose. Recued leaves out author names and channel IDs. People can still identify themselves in their comments.`;

/** What aliasing hides from the model, and what it does not (§18.1): said wherever where its AI runs is said. */
export const AI_AUTOMATION_ALIAS_NOTE =
  'Recued hides their email addresses, links and what it has on file from the model; the rest of what they wrote goes as they wrote it.';

/** Recued's lookups of the sender's own records (`SENDER_LOOKUPS`), in the owner's words: what each finds, and the app
 *  it reads. A lookup this table does not name is said by its app alone. */
export const AI_AUTOMATION_LOOKUP_OWNER_WORDS: Readonly<Record<string, { readonly finds: string; readonly app: string }>> = {
  'recued-core/shopify.order.search': { finds: 'their Shopify orders', app: 'Shopify' },
  'recued-core/shopify.customer.search': { finds: 'their Shopify customer record', app: 'Shopify' },
};

// ────────────────────────────────────────────────────────────────
// The words
// ────────────────────────────────────────────────────────────────

const SECTION_TITLES = {
  reads: 'What it reads',
  on_its_own: 'What it does on its own',
  always_asks: 'What always asks',
  tells_you: 'When it tells you',
  others: 'What else acts on its mail and records',
  missing: 'What is missing',
  out_of_date: 'What may be out of date',
} as const;
type SectionKey = keyof typeof SECTION_TITLES;
const SECTION_ORDER = Object.keys(SECTION_TITLES) as SectionKey[];

const MODEL_WORDS: Readonly<Record<ChatModelSourceId, string>> = {
  slot_1: 'your key in slot 1',
  slot_2: 'your key in slot 2',
  free_pool: 'the free pool',
};

const LINE: AiAutomationWhereSet = { kind: 'automation_line', words: 'its line on the Automation page' };
const AI_MODELS: AiAutomationWhereSet = { kind: 'ai_models', words: 'Settings → AI / Models' };
const NOTIFICATIONS: AiAutomationWhereSet = { kind: 'notifications', words: 'Settings → Approval & notifications' };
/** D-410 slice 10, step 4c-3 — "Your day" and Close the day, set on Today's daily stream. */
const TODAY: AiAutomationWhereSet = { kind: 'today', words: 'Today → Daily stream' };
/** D-410 ruling 28 — an IMAP mailbox's sender check, pinned on its page in Connections → Mail. */
const CONNECTIONS_MAIL: AiAutomationWhereSet = { kind: 'connections_mail', words: 'Connections → Mail, on the mailbox\'s page' };

/** Not switched over: today's rules, and no AI. */
const TODAYS_RULES: AiAutomationWhatLine = {
  key: 'switched_over', text: 'It keeps today\'s rules until you switch it over, so no email is handed to its AI.', where: LINE,
};

/** Items in a sentence: "a", "a and b", "a, b and c". */
const listed = (items: readonly string[]): string =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)!}`;

const plural = (count: number, one: string, many: string): string => `${String(count)} ${count === 1 ? one : many}`;

/** D-410 slice 9 — what a note would cover, and what a reply promised, for each kind of promise (§17.3). */
const NOTE_ON: Readonly<Record<AiAutomationPromiseKind, string>> = {
  refund: 'refunds', change_owed: 'discounts and credits', booking: 'bookings', delivery: 'deliveries or jobs',
  other: 'what it may promise',
};
const PROMISED: Readonly<Record<AiAutomationPromiseKind, string>> = {
  refund: 'a refund', change_owed: 'a discount or credit', booking: 'a booking', delivery: 'a delivery or a job done',
  other: 'something',
};

/** D-410 slice 9 — the next step its log offers when its notes leave out what its replies promised (§17.3): "Add a note
 *  on refunds: 8 replies in its log promised a refund your notes do not state, so each asked you." */
const unstatedWords = (unstated: AiAutomationUnstatedAsks): string => {
  const kinds = (Object.entries(unstated.by_kind) as Array<[AiAutomationPromiseKind, number]>)
    .filter(([, count]) => count > 0).sort((a, b) => b[1] - a[1]);
  const replies = `${plural(unstated.asks, 'reply', 'replies')} in its log`;
  const each = unstated.asks === 1 ? 'it' : 'each';
  if (kinds.length === 1) {
    return `Add a note on ${NOTE_ON[kinds[0]![0]]}: ${replies} promised ${PROMISED[kinds[0]![0]]} your notes do not state, so`
      + ` ${each} asked you.`;
  }
  const times = kinds.map(([kind, count]) => `${PROMISED[kind]} ${count === 1 ? 'once' : `${String(count)} times`}`);
  return `Add notes on ${listed(kinds.map(([kind]) => NOTE_ON[kind]))}: ${replies} promised what your notes do not state,`
    + ` ${listed(times)}, so ${each} asked you.`;
};
/** D-410 slice 7, part 3 — how long a learned rule lasts, in days. */
const LEARNED_DAYS = Math.round(AI_AUTOMATION_LEARNED_FOR_MS / 86_400_000);

/** Records by kind, in the owner's words: "a task", "3 tasks and a note". */
const recordsWords = (records: Readonly<Partial<Record<WorkEntityKind, number>>>): string =>
  listed(WORK_ENTITY_KINDS.flatMap((kind) => {
    const count = records[kind] ?? 0;
    if (!Number.isInteger(count) || count < 1) return [];
    return [count === 1 ? `${/^[aeiou]/u.test(kind) ? 'an' : 'a'} ${kind}` : `${String(count)} ${kind}s`];
  }));

/** D-410 ruling 17 — one of the owner's recipes its records can start, in a sentence (§6.1): what starts it, whether it
 *  acts on its own or asks, and how many of the records it made have started it. */
const recipeStartWords = (recipe: AiAutomationRecipeStart): string => {
  const starts = aiAutomationRecipeStartWords(recipe);
  const acts = aiAutomationRecipeActsWords(recipe);
  const made = recordsWords(recipe.records);
  const one = Object.values(recipe.records).filter((count) => Number.isInteger(count) && count! > 0)
    .reduce((sum, count) => sum + count!, 0) === 1;
  return `${starts}${acts}${made === '' ? '' : ` So far, ${made} it made ${one ? 'has' : 'have'} started it.`}`;
};

/** A channel an ask reaches, in the owner's words. */
const channelWords = (channel: string): string => {
  if (channel === 'email') return 'email';
  if (channel === 'bridge') return 'the Browser Bridge';
  return MESSENGER_VENDOR_DECLARATIONS.find((declared) => declared.vendor === channel)?.display_name ?? channel;
};

/** The month a time is in, where the owner is ("August 2026"); in UTC when the zone cannot be read. */
const monthOf = (at: number, time_zone: string | undefined): string => {
  const format = (zone: string): string =>
    new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: zone }).format(new Date(at));
  try {
    return format(time_zone ?? 'UTC');
  } catch {
    return format('UTC');
  }
};

/** A time where the owner is ("15:30 on 4 December"); in UTC when the zone cannot be read. */
const timeOf = (at: number, time_zone: string | undefined): string => {
  const format = (zone: string): string => {
    const parts = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23', day: 'numeric', month: 'long', timeZone: zone,
    }).formatToParts(new Date(at));
    const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((each) => each.type === type)?.value ?? '';
    return `${part('hour')}:${part('minute')} on ${part('day')} ${part('month')}`;
  };
  try {
    return format(time_zone ?? 'UTC');
  } catch {
    return format('UTC');
  }
};

/** What Recued declines before its AI sees an email (the service's `declines`), as the owner reads it. */
const declinedWords = (settings: DishAiAutomation): string => {
  const blocked = settings.blocked?.length ?? 0;
  const left = ['your own mail', 'mail with no sender', 'automatic messages',
    ...(blocked > 0 ? [`mail from the ${plural(blocked, 'address or domain', 'addresses and domains')} on its blocked list`] : [])];
  return `It leaves alone ${listed(left)}: none of it reaches its AI.`;
};

/** D-410 part 5a — the playbook its cases follow (§7.4), and, when a case can be sales, what makes it a lead. */
const playbookWords = (settings: DishAiAutomation): string => {
  const pick = aiAutomationPlaybookPickOf(settings);
  const lead = `becomes a lead once its AI has read ${aiAutomationLeadNeedsWords(aiAutomationSalesRequired(settings))},`
    + ' from email that passed its sender check';
  switch (pick) {
    case 'support':
    case 'booking': return aiAutomationPickDoes(settings);
    case 'sales': return `${aiAutomationPickDoes(settings)} It ${lead}.`;
    // Part 5c, step 2b — where it books, booking is one of the places.
    case 'per_case': return `${aiAutomationPickDoes(settings)} A sales case ${lead}.`;
  }
};

/** D-410 part 5b, step 4 — what each lead asks, as its ask says it (`ai-automation/lead.ts`): where Create the lead
 *  makes it, and whether the CRM emails the person. Every lead asks until slice 10 makes one on the listed terms on its
 *  own (the owner's choice, 2026-12-05). */
const leadWords = (settings: DishAiAutomation): string => {
  const crm = settings.sales?.crm;
  if (crm === undefined) return 'Each lead asks you: Create the lead makes a task in Recued, one per person, or Not a lead.';
  const at = aiAutomationLeadCrmOf(crm.create);
  const vendor = at?.vendor ?? 'its CRM';
  const record = at?.record ?? 'lead';
  return `Each lead asks you: Create the lead makes a ${record} in ${vendor}${at !== undefined ? ` on your ${vendor} connection` : ''},`
    + ` one per person, or Not a lead.${crm.emails_new_leads ? ` ${at?.vendor ?? 'Its CRM'} emails new ${record}s, so the person`
    + ' gets an email.' : ''}`;
};

/** D-410 part 5b, step 4 — the discount it may offer (§7.3; §3.4, 8): none, so one a customer asks for is off the listed
 *  terms and their case is handed over; or the owner's limit, past which it is. */
const discountWords = (settings: DishAiAutomation): string => {
  const limit = settings.sales?.discount_limit;
  return limit === undefined
    ? 'It offers no discount: a customer asking for one is off your listed terms, so their case is handed to you.'
    : `Its AI may offer up to ${String(limit)}% off your listed prices. A customer asking for more is off your terms, so`
      + ' their case is handed to you, and a reply offering more, or a sum off, asks you first.';
};

/** D-410 part 5c, step 4c — what a Booking automation books, as its line names it: the app's own word for its type. */
const bookingTypeWords = (booking: AiAutomationBookingSetting): string =>
  booking.app === 'acuity' ? 'the appointment type' : 'the event type';

/** D-410 part 5c, step 4c — how its grid takes a booking (§7.5, steps 3b and 4b): only the sender's own, one per case,
 *  at a free time; a move or cancel for a sender who passed its check; Calendly's move is a cancel, then a booking. */
const bookingOnItsOwnWords = (booking: AiAutomationBookingSetting): string =>
  'Its grid decides when it books, moves or cancels a booking on its own, as Make a booking: only the sender\'s own, one'
  + ' per case, and only at one of your free times. Only a sender who passed its sender check has a booking moved or'
  + ' cancelled, and a booking for anyone else is left to you.'
  + (booking.app === 'calendly' ? ' Calendly cannot move a booking, so a move there is a cancel, which asks you, then a new'
    + ' booking.' : '');

/** "once", "3 times". */
const timesWords = (count: number): string => (count === 1 ? 'once' : `${String(count)} times`);

/** D-410 slice 10, part 4, step 4c-3 — the limits it acts on its own within, as its history has raised them, whose they
 *  are, and what goes past them (§4, §5; ruling 11); in rehearsal, as they will hold once Auto is on. A history Recued
 *  could not read leaves the numbers as they start, and says it may act more often than these. */
const limitsLine = (
  settings: DishAiAutomation, history: AiAutomationLimitsHistory | 'unreadable', autoOn: boolean,
): AiAutomationWhatLine => {
  const start = settings.limits ?? AI_AUTOMATION_START_LIMITS;
  const whose = settings.limits !== undefined ? 'your limits' : 'Recued\'s limits';
  const now = history === 'unreadable' ? start : aiAutomationLimits(settings, history);
  const raised = now.per_hour > start.per_hour || now.per_day > start.per_day;
  const acts = `${autoOn ? 'It acts' : 'Once Auto is on, it acts'} on its own up to ${timesWords(now.per_hour)} an hour and`
    + ` ${timesWords(now.per_day)} a day`;
  const theirs = raised
    ? `: its history raised ${whose}, ${timesWords(start.per_hour)} an hour and ${timesWords(start.per_day)} a day.`
    : `, ${whose}.`;
  return {
    key: 'limits',
    text: `${acts}${theirs}${history === 'unreadable' ? ` ${AI_AUTOMATION_LIMITS_WORDS.unread}` : ''} Past either, what it`
      + ' would do on its own waits for you: the first asks at once, and the rest of that hour in one ask when the hour is'
      + ` up. ${AI_AUTOMATION_LIMITS_WORDS.person}`,
    ...(history === 'unreadable' ? { unreadable: true as const } : {}),
  };
};

/** D-410 slice 4b — the automation's What it does, in the owner's words, from its pieces as the server read them. */
export const aiAutomationWhatItDoes = (facts: AiAutomationWhatFacts): AiAutomationWhatItDoes => {
  const lines: Record<SectionKey, AiAutomationWhatLine[]> = {
    reads: [], on_its_own: [], always_asks: [], tells_you: [], others: [], missing: [], out_of_date: [],
  };
  const { settings } = facts;

  // ── What it reads ──────────────────────────────────────────────
  if (!settings.switched_over) lines.missing.push(TODAYS_RULES);
  const sources = facts.sources;
  if (sources === 'unreadable') {
    lines.reads.push({ key: 'source', text: 'Recued could not read which mail it works.', where: LINE, unreadable: true });
  } else if (!facts.dish_on) {
    lines.missing.push({ key: 'source', text: 'It is switched off, so no new email reaches it.', where: LINE });
  } else if (sources.triggers === 0) {
    lines.missing.push({ key: 'source', text: 'It has no trigger that takes new email, so no new email reaches it.', where: LINE });
  } else if (sources.triggers_on === 0) {
    lines.missing.push({ key: 'source', text: 'None of its triggers is on, so no new email reaches it.', where: LINE });
  } else if (!sources.all && sources.mailboxes.length === 0) {
    lines.missing.push({
      key: 'source', text: 'Its triggers take no mailbox you have connected, so no new email reaches it.', where: LINE,
    });
  } else {
    const to = sources.all
      ? `every mailbox you connect${sources.mailboxes.length > 0 ? ` (now ${listed(sources.mailboxes)})` : ''}`
      : listed(sources.mailboxes);
    const works = `works each new email to ${to} as a case${sources.filtered ? ', when its triggers\' filters let it through' : ''}.`;
    lines.reads.push({
      key: 'source', text: settings.switched_over ? `It ${works}` : `Once you switch it over, it ${works}`, where: LINE,
    });
  }
  // D-410 ruling 28 — its mailboxes where no sender passes: read over IMAP, their server's check not pinned.
  const unpinned = facts.unpinned;
  if (unpinned === 'unreadable') {
    lines.reads.push({ key: 'unpinned', text: 'Recued could not read whether its mailboxes\' sender check is pinned.', unreadable: true });
  } else if (unpinned !== undefined && unpinned.length > 0) {
    const one = unpinned.length === 1;
    lines.missing.push({
      key: 'unpinned',
      text: `Each reply to mail at ${listed(unpinned)} asks you: ${one ? 'it is' : 'they are'} read over IMAP, and`
        + ` ${one ? 'its' : 'their'} server's check is not pinned, so Recued can confirm no sender there.`
        // Rental Book knows a tenant by their address, and only a confirmed sender counts (2026-12-24).
        + (settings.tenant_requests !== undefined ? ' It handles a tenant\'s email there as a stranger\'s.' : ''),
      where: CONNECTIONS_MAIL,
    });
  }
  lines.reads.push({ key: 'declined', text: declinedWords(settings) });
  lines.reads.push({ key: 'playbook', text: playbookWords(settings), where: LINE });
  // D-410 slice 12a, part 4 — the messages the owner watches and gives it (ruling 29).
  if (settings.follows_up === true) lines.reads.push({ key: 'follows_up', text: AI_AUTOMATION_OUTREACH_WORDS.does, where: LINE });
  // D-410 slice 12b, its fourth part — the owner's unpaid invoices it reminds clients about (§7.5).
  if (settings.reminds_invoices !== undefined) {
    lines.reads.push({ key: 'reminds_invoices', text: AI_AUTOMATION_GETTING_PAID_WORDS.does, where: LINE });
  }
  // D-410 slice 12c, its fourth part — the owner's bills and renewals it asks them about (ruling 30).
  if (settings.handles_errands === true) lines.reads.push({ key: 'handles_errands', text: AI_AUTOMATION_ERRAND_WORDS.does, where: LINE });
  if (settings.hiring) {
    const { tracker, interview } = settings.hiring;
    const name = HIRING_TRACKERS[tracker];
    lines.reads.push({ key: 'hiring', where: LINE,
      text: `It checks verified senders by email in ${name}. Only the match stays with the case. ${HIRING_PROCEDURE_WORDS}` });
    if (facts.hiring_ready !== true) lines.missing.push({ key: 'hiring_tracker', where: LINE,
      text: `Recued cannot confirm a usable ${name} connection. Until it can, these emails come to you.` });
    if (interview) lines.on_its_own.push({ key: 'interview', where: LINE,
      text: `Your grid governs interviews at ${BOOKING_APP_NAMES[interview.app]}. Only the interview type you selected is used.`
        + (interview.app === 'calendly' ? ' You handle moves because Calendly requires cancellation.' : '') });
    else lines.reads.push({ key: 'interview', where: LINE, text: 'Interview requests come to you until you choose an interview type.' });
    lines.always_asks.push({ key: 'hiring_decision', text: 'Ashby stage changes and offers always ask you first, including acceptance.' });
  }
  // D-410 slice 12e, its fifth part — tenants' requests and their rent (rulings 32 and 34), and Rental Book, without which
  // neither finds a tenant.
  const tenants = settings.tenant_requests;
  if (tenants !== undefined) {
    lines.reads.push({ key: 'tenant_requests', text: AI_AUTOMATION_TENANT_WORDS.does, where: LINE });
    if (tenants.rent !== undefined) {
      lines.reads.push({ key: 'rent', text: AI_AUTOMATION_TENANT_WORDS.rent_does(tenantRentDueDayOf(tenants.rent)), where: LINE });
    }
    if (facts.rental_book === 'unreadable') {
      lines.reads.push({ key: 'rental_book', text: 'Recued could not read whether Rental Book is installed.', unreadable: true });
    } else if (facts.rental_book === 'not_installed') {
      lines.missing.push({ key: 'rental_book', text: AI_AUTOMATION_TENANT_WORDS.no_rental_book });
    }
  }
  // D-410 part 5c, step 4c — where a Booking automation books, as its line sets it (step 4a): its free times there, or
  // nothing booked at all. Step 2b — picking per case, where it books is the owner's to add: none is nothing missing.
  const pick = aiAutomationPlaybookPickOf(settings);
  const booking = !aiAutomationCanBook(pick) ? undefined : settings.booking ?? (pick === 'booking' ? null : undefined);
  if (booking === null) {
    lines.missing.push({ key: 'booking', text: 'Where it books is not chosen, so it books nothing and reads no free times.', where: LINE });
  } else if (booking !== undefined) {
    lines.reads.push({
      key: 'booking',
      text: `${pick === 'per_case' ? 'In a booking case, it' : 'It'} reads your free times at ${BOOKING_APP_NAMES[booking.app]}`
        + ` for ${bookingTypeWords(booking)} chosen on its line,`
        + ' one day at a time: their start times alone, with no booking and no person in them.',
      where: LINE,
    });
  }

  const model = settings.model_source_id;
  if (model === undefined) {
    lines.missing.push({
      key: 'model', text: 'Where its AI runs is not chosen, so no email is handed to it.', where: LINE,
    });
  } else if (facts.model_set_up === false) {
    lines.missing.push({
      key: 'model',
      text: `Its AI runs on ${MODEL_WORDS[model]}, which is not set up now, so its emails cannot be worked.`,
      where: LINE,
    });
  } else {
    lines.reads.push({
      key: 'model',
      text: `Its AI runs on ${MODEL_WORDS[model]}, and customers' emails go there. ${AI_AUTOMATION_ALIAS_NOTE}`,
      where: LINE,
      ...(facts.model_set_up === undefined ? { unreadable: true as const } : {}),
    });
  }

  const knowledge = facts.knowledge;
  // D-410 slice 9 — the asks its log says a note would have answered (§17.3): none counted, or a log it could not read,
  // says nothing of them.
  const unstated = facts.unstated !== undefined && facts.unstated !== 'unreadable' && facts.unstated.asks > 0
    ? facts.unstated : undefined;
  const asked = unstated?.asks ?? 0;
  const deletedWords = (deleted: number): string => deleted === 0 ? ''
    : ` ${plural(deleted, 'note', 'notes')} it was given ${deleted === 1 ? 'is' : 'are'} deleted, and it reads ${deleted === 1 ? 'it' : 'them'} no more.`;
  if (knowledge === 'unreadable') {
    lines.reads.push({ key: 'knowledge', text: 'Recued could not read its notes.', unreadable: true });
  } else if (knowledge.found > 0) {
    lines.reads.push({
      key: 'knowledge',
      text: `It reads ${String(knowledge.found)} of your notes, and may quote them to any customer.`
        + deletedWords(knowledge.deleted),
    });
  } else {
    lines.missing.push({
      key: 'knowledge',
      text: 'It has none of your notes, so it answers from the email alone, and a reply that promises anything asks you'
        + ` every time.${deletedWords(knowledge.deleted)}`
        + (asked > 0 ? ` In its log, ${plural(asked, 'reply', 'replies')} asked you because of it.` : ''),
    });
  }
  // Slice 9 — notes it has that leave out what its replies promised: the next step its log offers (§17.3).
  if (knowledge !== 'unreadable' && knowledge.found > 0 && unstated !== undefined) {
    lines.missing.push({ key: 'knowledge_unstated', text: unstatedWords(unstated) });
  }

  const ready = facts.lookups.filter((lookup) => lookup.installed === true);
  const notInstalled = facts.lookups.filter((lookup) => lookup.installed === false);
  const unknown = facts.lookups.filter((lookup) => lookup.installed === undefined);
  const findsOf = (op_id: string): string => AI_AUTOMATION_LOOKUP_OWNER_WORDS[op_id]?.finds ?? 'their records';
  const appOf = (op_id: string): string => AI_AUTOMATION_LOOKUP_OWNER_WORDS[op_id]?.app ?? 'its app';
  if (ready.length > 0) {
    lines.reads.push({
      key: 'lookups',
      text: `It looks up the sender's own records, and only theirs: ${listed([...new Set(ready.map((lookup) => findsOf(lookup.op_id)))])}.`,
    });
  }
  if (notInstalled.length > 0) {
    const apps = [...new Set(notInstalled.map((lookup) => appOf(lookup.op_id)))];
    lines.missing.push({
      key: 'lookups_app',
      text: `It may look up ${listed([...new Set(notInstalled.map((lookup) => findsOf(lookup.op_id)))])}, but ${listed(apps)}`
        + ` ${apps.length === 1 ? 'is' : 'are'} not installed, so it cannot.`,
    });
  }
  if (unknown.length > 0) {
    lines.reads.push({
      key: 'lookups_unread',
      text: `It may look up ${listed([...new Set(unknown.map((lookup) => findsOf(lookup.op_id)))])}, but Recued could not`
        + ' read whether the app is installed.',
      unreadable: true,
    });
  }
  if (facts.lookups.length === 0 && !settings.hiring) {
    lines.missing.push({
      key: 'lookups',
      text: 'It looks up nothing of the sender\'s, such as their orders, so a question about one asks you.',
    });
  }
  if (facts.data_apps.length > 0) {
    lines.reads.push({ key: 'data', text: `It also reads data from ${listed(facts.data_apps)}, as you granted it.` });
  }

  // ── What it does on its own ────────────────────────────────────
  // D-410 slice 10, part 4 — once its owner switched Auto on, its grid decides; until then it rehearses.
  const autoOn = aiAutomationAutoOn(settings);
  lines.on_its_own.push(autoOn
    ? { key: 'auto', text: 'Auto is on: what its grid lets go goes without asking you, within its limits.' }
    : { key: 'rehearsal', text: 'Nothing yet: it is in rehearsal, so it drafts, and asks you before anything goes out.' });
  const grid = settings.grid;
  const decides = autoOn ? ': it decides what its AI does on its own.'
    : '. Once rehearsal ends, its grid decides what its AI does on its own.';
  lines.on_its_own.push({
    key: 'grid',
    text: grid.preset === 'custom' ? `Its grid is your own${decides}`
      : `Its grid is ${gridPresetWords(grid.preset)}, one of Recued's presets${decides}`,
  });
  const calls = facts.calls;
  if (calls === 'unreadable') {
    lines.on_its_own.push({ key: 'presets', text: 'Recued could not read its log.', unreadable: true });
  } else if (calls.read === 0) {
    lines.on_its_own.push({ key: 'presets', text: 'It has made no call yet, so its log cannot say what each preset would have done.' });
  } else if (calls.total === 0) {
    lines.on_its_own.push({
      key: 'presets', text: 'Its log kept no preset\'s choice for its calls, so it cannot say what each preset would have done.',
    });
  } else {
    const each = GRID_PRESET_NAMES.map((preset) => `${gridPresetWords(preset)} ${String(calls.on_its_own[preset])}`);
    lines.on_its_own.push({
      key: 'presets',
      text: `Of its ${calls.more ? `last ${String(calls.total)} calls` : plural(calls.total, 'call', 'calls')}, each preset`
        + ` would have made this many without waiting for your yes: ${listed(each)}.`,
    });
  }
  // D-410 slice 7, part 3 — its learned rules (ruling 24), which its page and Contracts list with the asks that taught
  // each.
  const learned = facts.learned;
  if (learned === 'unreadable') {
    lines.on_its_own.push({ key: 'learned', text: 'Recued could not read what it has learned.', unreadable: true });
  } else if (learned === 0) {
    lines.on_its_own.push({
      key: 'learned',
      text: `It has learned nothing yet. Where its grid says Ask until learned, an action you approve`
        + ` ${String(AI_AUTOMATION_LEARN_APPROVALS)} times within ${String(LEARNED_DAYS)} days is learned.`,
    });
  } else if (learned !== undefined) {
    lines.on_its_own.push({
      key: 'learned',
      text: `Your approvals have taught it ${plural(learned, 'rule', 'rules')}. ${autoOn ? '' : 'Once Auto is on, '}`
        + `${learned === 1 ? (autoOn ? 'It lets' : 'it lets') : (autoOn ? 'Each lets' : 'each lets')} one kind of action`
        + ` go without asking, until it lapses ${String(LEARNED_DAYS)} days after it was learned.`,
    });
  }
  lines.on_its_own.push({
    key: 'held',
    text: 'In a case you take over, or one it hands to you, it only drafts until you hand the case back.',
  });
  // D-410 part 5c, step 4c — how its grid takes a booking, and, on a grid of the owner's own, a booking for today.
  if (booking !== undefined && booking !== null) {
    lines.on_its_own.push({ key: 'booking', text: bookingOnItsOwnWords(booking) });
    if (grid.preset === 'custom') {
      lines.on_its_own.push({
        key: 'booking_today', text: 'Moving or cancelling a booking for today counts as Important at least, where your grid decides it.',
      });
    }
  }
  // D-410 slice 10, part 4, step 4c-3 — the line each reply it sends ends with, the owner's approved ones too (§5;
  // ruling 9, Q10). Turned off, nothing asks because of it, so it is no gap: said here, with why it is on by default.
  const aiLine = aiAutomationAiLine(settings);
  // 2026-12-24 — an email Recued words itself is not the AI's writing, and does not say so.
  const worded = settings.reminds_invoices !== undefined ? 'a payment reminder'
    : settings.tenant_requests !== undefined ? 'the one to your contractor' : undefined;
  lines.on_its_own.push(aiLine !== undefined
    ? {
      key: 'ai_line',
      text: `Each reply it sends ends with “${aiLine}”, ${settings.voice?.ai_line !== undefined ? 'your own words' : 'Recued\'s words'},`
        + ' so whoever reads it knows an AI wrote it.'
        + (worded !== undefined && settings.voice?.ai_line === undefined
          ? ` An email Recued words itself, such as ${worded}, ends with “${aiAutomationSentLine(settings) ?? ''}”` : ''),
    }
    : {
      key: 'ai_line',
      text: 'Its replies do not say an AI wrote them: its AI line is off. Since 2 August 2026, the EU\'s AI Act requires'
        + ' telling people they are dealing with an AI, unless it is obvious (Article 50(1)).',
    });

  // ── What always asks ───────────────────────────────────────────
  lines.always_asks.push({
    key: 'promises',
    text: 'A reply asks you every time when it promises something your notes do not state, names an amount or a date'
      + ' that neither your notes nor the case\'s emails hold, or cannot be read for what it promises. Its AI reads'
      + ' what a reply promises, and can miss a promise.',
    shared: true,
  });
  // D-410 part 5c, step 4c — a cancel, which cannot be undone (step 1), and on Recued's presets a booking for today,
  // which counts as Important at least (step 3b), where each of them asks.
  if (booking !== undefined && booking !== null) {
    lines.always_asks.push({ key: 'booking_cancel', text: 'Cancelling a booking asks you every time: a cancel cannot be undone.' });
    if (grid.preset !== 'custom') {
      lines.always_asks.push({
        key: 'booking_today',
        text: 'Moving or cancelling a booking for today asks you every time: it counts as Important at least, where each of'
          + ' Recued\'s presets asks.',
      });
    }
  }
  // D-410 part 5b, step 4 — where a case can be sales: each lead, and a discount.
  if (aiAutomationCanBeSales(aiAutomationPlaybookPickOf(settings))) {
    lines.always_asks.push({ key: 'lead', text: leadWords(settings), where: LINE });
    lines.always_asks.push({ key: 'discount', text: discountWords(settings), where: LINE });
  }

  // ── When it tells you ──────────────────────────────────────────
  // A lead asks (part 5b's first step), so it sends no notice of its own.
  lines.tells_you.push({
    key: 'notices',
    text: 'A case it hands to you, a case that becomes Critical, and emails it could not rate each send you a notice at once.',
    where: NOTIFICATIONS,
  });
  // D-410 part 5c, step 4c — a booking moved or cancelled inside its notice period (step 4b).
  if (booking !== undefined && booking !== null) {
    lines.tells_you.push({
      key: 'booking_notice',
      text: `A booking moved or cancelled less than ${String(booking.notice_hours ?? AI_AUTOMATION_BOOKING_NOTICE_HOURS_DEFAULT)}`
        + ' hours before it starts sends you a notice.',
      where: LINE,
    });
  }
  // D-410 slice 10, part 4, step 4c-3 — when its Notify first cells tell you (§4.1): a line for each timing they use.
  // A message they wait for that is off, or reaches you only in the app, is a gap, since what waits for it asks
  // instead; one Recued could not read says so.
  const messages = facts.messages;
  for (const { timing, text } of aiAutomationNotifyFirstTellsWords(grid, autoOn, messages === 'unreadable' ? undefined : messages)) {
    lines.tells_you.push({ key: `notify_first:${timing}`, text });
  }
  const waitedFor = aiAutomationDayMessagesUsed(aiAutomationNotifyFirstCells(grid).map((cell) => cell.timing));
  if (messages !== undefined) {
    const untold = messages === 'unreadable' ? waitedFor : waitedFor.filter((timing) => messages[timing] === null);
    if (untold.length > 0) {
      lines.tells_you.push({
        key: 'notify_first_messages',
        text: `Recued could not read whether ${listed(untold.map((timing) => AI_AUTOMATION_DAY_MESSAGE_NAMES[timing]))}`
          + ` ${untold.length === 1 ? 'is' : 'are'} on. While ${untold.length === 1 ? 'it is' : 'either is'} off, or`
          + ' reaches you only in the app, what waits for it asks you instead.',
        where: TODAY,
        unreadable: true,
      });
    }
    if (messages !== 'unreadable') {
      for (const timing of waitedFor) {
        const message = messages[timing];
        if (message !== null && (!message.on || !message.reaches)) {
          lines.missing.push({ key: `notify_first_message:${timing}`, text: aiAutomationDayMessageStateWords(timing, message), where: TODAY });
        }
      }
    }
  }
  // …and the limits it acts on its own within (§4; ruling 11).
  if (facts.limits_history !== undefined) lines.tells_you.push(limitsLine(settings, facts.limits_history, autoOn));
  const asks = aiAutomationAskLines(facts.ask_channels);
  lines.tells_you.push(asks.asks);
  if (asks.missing !== undefined) lines.missing.push(asks.missing);
  if (settings.paused === true) {
    lines.tells_you.push({
      key: 'pause',
      text: settings.paused_why !== undefined
        ? 'Recued paused it: a payout it made read back different from what Recued checked. New emails wait in their'
          + ' cases until you resume it.'
        : 'It is paused: new emails wait in their cases until you resume it.',
      where: LINE,
    });
  } else {
    lines.tells_you.push({ key: 'pause', text: 'It is not paused. Its own pause is on its line.', where: LINE });
  }
  lines.tells_you.push(aiAutomationPauseAllLine(facts.paused_all, facts.time_zone));

  // ── What else acts on its mail and records ─────────────────────
  const others = facts.others;
  if (others === 'unreadable') {
    lines.others.push({ key: 'automations', text: 'Recued could not read which other automations work its mail.', unreadable: true });
  } else {
    for (const other of others) {
      const where = other.all ? 'every mailbox' : listed(other.mailboxes);
      lines.others.push({
        key: `automation:${other.automation_id}`,
        text: `“${other.name}” works new emails to ${where} too. A new thread goes to the automation whose trigger is`
          + ' oldest, and stays with it.',
        where: { kind: 'automation', automation_id: other.automation_id, words: `“${other.name}”` },
      });
    }
  }
  // D-432 — and the owner's own that start on the same emails, by name: each stays still for one this automation takes.
  if (facts.held_back === 'unreadable') {
    // The line above says it already when those could not be read either.
    if (others !== 'unreadable') lines.others.push({ key: 'held_back', text: 'Recued could not read which other automations start on its mail.', unreadable: true });
  } else {
    for (const other of facts.held_back ?? []) {
      lines.others.push({
        key: `held_back:${other.automation_id}`,
        text: `“${other.name}” starts on new emails to ${other.all ? 'every mailbox' : listed(other.mailboxes)} too. One this`
          + ' automation takes does not start it.',
        where: { kind: 'automation', automation_id: other.automation_id, words: `“${other.name}”` },
      });
    }
  }
  // D-410 ruling 17 — the owner's recipes its records can start, before anything has run, each linked (§6.1). Such a
  // recipe acts as its own settings say, a pre-approved one included (ruling 15): the list makes the source seen.
  const starts = facts.starts;
  if (starts === 'unreadable') {
    lines.others.push({ key: 'makes', text: 'Recued could not read which of your recipes its records can start.', unreadable: true });
  } else if (starts.kinds.length === 0) {
    lines.others.push({ key: 'makes', text: 'Its grid lets it make no records, so none of your recipes starts on one.' });
  } else {
    lines.others.push({
      key: 'makes',
      text: `It can make ${aiAutomationKindsWords(starts.kinds)}.${starts.recipes.length === 0 ? ' None of your recipes starts on those now.' : ''}`,
    });
    for (const recipe of starts.recipes) {
      lines.others.push({
        key: `starts:${recipe.trigger_id}`,
        text: recipeStartWords(recipe),
        ...(recipe.dish_id !== undefined && recipe.dish_id !== ''
          ? { where: { kind: 'automation', automation_id: recipe.dish_id, words: `“${recipe.name}”` } }
          : {}),
      });
    }
    if (starts.deeper) {
      lines.others.push({
        key: 'starts_deeper',
        text: `Recued follows them ${String(AI_AUTOMATION_RECORD_START_STEPS)} recipes deep, and a recipe further along`
          + ' starts too: it is not named here.',
      });
    }
  }
  lines.others.push({
    key: 'stand_down',
    text: 'In a thread it holds, your other rules on that mail stand down, and so do the reply drafts Recued prepares,'
      + ' watch alerts and the email door\'s drafts.',
  });
  if (facts.goals_write === true) {
    lines.others.push({ key: 'goals', text: 'An answer to an email that one of your goals sent goes to that goal, not to this automation.' });
  }

  // ── What may be out of date ────────────────────────────────────
  if (knowledge !== 'unreadable' && knowledge.found > 0) {
    const reviewed = settings.knowledge?.reviewed_at;
    if (reviewed === undefined) {
      lines.out_of_date.push({
        key: 'knowledge_review',
        text: 'Its notes have never been marked reviewed, so Recued cannot say when you last checked them. Prices and'
          + ' policies in them may have changed.',
      });
    } else if (facts.now - reviewed > AI_AUTOMATION_KNOWLEDGE_REVIEW_DAYS * 24 * 60 * 60 * 1000) {
      lines.out_of_date.push({
        key: 'knowledge_review',
        text: `Its notes were last reviewed in ${monthOf(reviewed, facts.time_zone)}. Prices and policies in them may`
          + ' have changed.',
      });
    }
  }

  // D-410 slice 9 — its gaps by the asks its log says each caused, those with none last, each kept in its place among
  // its equals (§17.3).
  const caused: Readonly<Record<string, number>> = { knowledge: asked, knowledge_unstated: asked };
  lines.missing.sort((a, b) => (caused[b.key] ?? 0) - (caused[a.key] ?? 0));

  return {
    automation_id: facts.automation_id,
    name: facts.name,
    sections: SECTION_ORDER
      .filter((key) => lines[key].length > 0)
      .map((key) => ({ key, title: SECTION_TITLES[key], lines: lines[key] })),
  };
};

// ────────────────────────────────────────────────────────────────
// What every automation's page says alike
// ────────────────────────────────────────────────────────────────

/** Where its asks reach the owner (Settings → Approval & notifications), and, when no messenger is among them, that gap
 *  for What is missing. The same on every automation's page, whatever it works (D-410 part 5d, step 4d). */
export const aiAutomationAskLines = (
  channels: readonly string[] | 'unreadable',
): { readonly asks: AiAutomationWhatLine; readonly missing?: AiAutomationWhatLine } => {
  if (channels === 'unreadable') {
    return {
      asks: {
        key: 'asks', text: 'Its asks wait in Approvals and the tray. Recued could not read where else they reach you.',
        where: NOTIFICATIONS, unreadable: true,
      },
    };
  }
  const beyond = channels.filter((channel) => channel !== 'ui');
  const asks: AiAutomationWhatLine = {
    key: 'asks',
    text: `Its asks wait in Approvals and the tray${beyond.length > 0 ? `, and reach you by ${listed(beyond.map(channelWords))}` : ''}.`,
    where: NOTIFICATIONS,
  };
  if (beyond.some((channel) => (MESSENGER_VENDOR_SLUGS as readonly string[]).includes(channel))) return { asks };
  return {
    asks,
    missing: {
      key: 'messenger',
      text: `No messenger: its asks reach you only in the app${beyond.includes('email') ? ' and by email' : ''}.`,
      where: NOTIFICATIONS,
    },
  };
};

/** Pause AI (Settings → AI / Models) and the server's pause, which hold every automation, in a line. */
export const aiAutomationPauseAllLine = (
  pausedAll: AiAutomationWhatFacts['paused_all'], time_zone: string | undefined,
): AiAutomationWhatLine => {
  if (pausedAll === 'unreadable') {
    return { key: 'pause_all', text: 'Recued could not read whether Pause AI is on.', where: AI_MODELS, shared: true, unreadable: true };
  }
  if (pausedAll.server) return { key: 'pause_all', text: 'Recued is paused, so no automation works until it resumes.', shared: true };
  return {
    key: 'pause_all',
    text: !pausedAll.ai ? 'Pause AI holds it too, as it holds every automation.'
      : pausedAll.ai_until !== undefined
        ? `Pause AI is on until ${timeOf(pausedAll.ai_until, time_zone)}, so no automation works, this one`
          + ' included, unless you resume it first.'
        : 'Pause AI is on, so no automation works, this one included, until you resume it.',
    where: AI_MODELS,
    shared: true,
  };
};

/** D-410 slice 12g, part 4. The channel the sweep would read, and what happened on its last attempt.
 * No provider requests or raw provider errors on the owner's page. */
export type AiAutomationCommentChannel =
  | { readonly none: 'not_installed' | 'no_channel' | 'gone' | 'consent' }
  | {
    readonly connection: string;
    readonly shared: readonly string[];
    readonly read_to?: number;
    readonly failed?: 'none' | 'several' | 'read' | 'content' | 'access';
  };

export const aiAutomationCommentsWhatItDoes = (
  facts: Pick<AiAutomationWhatFacts, 'automation_id' | 'name' | 'settings' | 'dish_on' | 'model_set_up' | 'knowledge'
    | 'paused_all' | 'time_zone' | 'ask_channels' | 'now'> & {
    readonly channel: AiAutomationCommentChannel | 'unreadable';
    readonly discord?: boolean;
    readonly shared: readonly { readonly automation_id: string; readonly name: string }[];
    readonly display_name?: string;
  },
): AiAutomationWhatItDoes => {
  const { settings, channel, knowledge, discord } = facts;
  const provider = discord ? 'Discord' : 'YouTube';
  const { asks, missing } = aiAutomationAskLines(facts.ask_channels);
  const lines: Record<SectionKey, AiAutomationWhatLine[]> = {
    reads: [], others: [], missing: [], out_of_date: [],
    on_its_own: [
      { key: 'thread', text: discord
        ? 'It checks the selected Discord channel every few minutes for new text messages. Replies stay in the same case. It skips direct messages and other bots.'
        : 'Every few minutes it checks your videos for new comments. It follows each thread as a case and drafts replies in Chat.' },
      { key: 'answered', text: discord
        ? 'Only the Discord message shown on the approval card receives a reply. A case closes after 30 quiet days.'
        : 'Answering on YouTube withdraws pending replies when Recued sees your answer. After 30 quiet days a case closes. A new comment can reopen it.' },
    ],
    always_asks: [
      { key: 'public', text: 'You approve each public reply. Edit it in Chat or decline it. Recued never learns to post without asking, even with Auto on.' },
      { key: 'moderation', text: 'It leaves moderation to you. It cannot hide or delete comments or ban anyone.' },
    ],
    tells_you: [
      { key: 'critical', text: 'It alerts you when a case becomes Critical, including threats and legal claims.' },
      { key: 'open', text: `It tells you when a ${discord ? 'message' : 'comment'} needs an answer and it wrote none, for example because your notes do not say.` },
      asks, aiAutomationPauseAllLine(facts.paused_all, facts.time_zone),
    ],
  };
  if (!settings.switched_over || !facts.dish_on || settings.paused) {
    lines.missing.push({ key: 'off', where: LINE, text: !settings.switched_over
      ? (discord ? 'Switch over to confirm the channel to read.' : 'Switch over to follow new YouTube comments.') : !facts.dish_on ? 'Turn this dish on to follow new comments.'
        : 'Checks are paused. Resume to catch up on comments.' });
  }
  if (channel === 'unreadable') {
    lines.missing.push({ key: 'source', text: `Recued could not check the ${provider} connection.`, unreadable: true });
  } else if ('none' in channel) {
    lines.missing.push({ key: 'source', where: LINE, text: channel.none === 'not_installed'
      ? `Install or update the ${provider} pack.`
      : channel.none === 'consent' ? 'Set a channel ID on this dish and confirm it by switching over. If it changed, switch back first.'
      : channel.none === 'gone' ? `The selected ${provider} connection is gone. Choose another in the dish settings.`
        : `Connect a ${provider} account and choose its connection in the dish settings.` });
  } else {
    const name = facts.display_name || channel.connection;
    lines.reads.push({ key: 'source', where: LINE, text: `${provider} connection “${name}”.`
      + (discord ? ` Channel ${settings.discord_channel_id}.` : '')
      + (channel.read_to === undefined ? ' Waiting for the first check.' : ` Last check at ${timeOf(channel.read_to, facts.time_zone)}.`) });
    for (const other of facts.shared) {
      lines.missing.push({ key: `shared_${other.automation_id}`, text: `“${other.name}” also follows this ${discord ? 'channel' : 'connection'}. Only one automation can be active on it at a time.`,
        where: { kind: 'automation', automation_id: other.automation_id, words: other.name } });
    }
    if (channel.failed) {
      lines.missing.push({ key: 'check', where: LINE, text: channel.failed === 'read'
        ? `The last ${provider} check failed. Recued will try again on the next check.`
        : channel.failed === 'access' ? 'Use a Discord bot with access to the selected server text channel or public thread.'
        : channel.failed === 'content' ? 'Discord returned messages without text. Check Message Content Intent and the bot’s permission to read message history.'
        : `The connected account has ${channel.failed === 'none' ? 'no YouTube channel' : 'several YouTube channels'}. Choose an account with one channel.` });
    }
  }
  const model = settings.model_source_id;
  if (model === undefined || facts.model_set_up !== true) {
    lines.missing.push({ key: 'model', where: LINE, text: model === undefined ? 'Choose a model to rate comments and draft replies.'
      : facts.model_set_up === false ? `Set up ${MODEL_WORDS[model]} again or choose another model.`
        : 'Recued could not check the selected model.' });
  } else {
    lines.reads.push({ key: 'model', where: LINE, text: `Its AI uses ${MODEL_WORDS[model]}. ${aiAutomationCommentModelNote(discord === true)}` });
  }
  if (knowledge === 'unreadable') {
    lines.reads.push({ key: 'knowledge', text: 'Recued could not read its notes.', unreadable: true });
  } else {
    lines.reads.push({ key: 'knowledge', text: knowledge.found === 0 ? 'It has only the thread to go on. Add notes in its settings.'
      : `It may quote ${plural(knowledge.found, 'note', 'notes')} in public replies.` });
    if (knowledge.deleted) lines.missing.push({ key: 'deleted', text: `It can no longer read ${plural(knowledge.deleted, 'selected note', 'selected notes')}.` });
    const reviewed = settings.knowledge?.reviewed_at;
    if (knowledge.found && (reviewed === undefined || facts.now - reviewed > AI_AUTOMATION_KNOWLEDGE_REVIEW_DAYS * 86_400_000)) {
      lines.out_of_date.push({ key: 'knowledge', text: 'Review the notes in its settings before relying on them for public answers.' });
    }
  }
  if (missing) lines.missing.push(missing);
  return {
    automation_id: facts.automation_id, name: facts.name,
    sections: SECTION_ORDER.filter((key) => lines[key].length > 0)
      .map((key) => ({ key, title: SECTION_TITLES[key], lines: lines[key] })),
  };
};

/** D-410 part 5d, step 4d — for a paid-documents automation's page (`ai-automation-what-paid-documents.ts`). Slice 12d —
 *  and a store-orders automation's (`ai-automation-what-store-orders.ts`), with a time as its lines say one. */
export {
  LINE as AI_AUTOMATION_WHERE_LINE, NOTIFICATIONS as AI_AUTOMATION_WHERE_NOTIFICATIONS, SECTION_TITLES as AI_AUTOMATION_WHAT_TITLES,
  listed as aiAutomationListed, timeOf as aiAutomationTimeWords,
};

// ────────────────────────────────────────────────────────────────
// The Set up page's line
// ────────────────────────────────────────────────────────────────

/** D-410 slice 4b — the Set up page's line for one AI automation (§17.3; ruling 13): whether it is switched on, whether
 *  it is in rehearsal, and its gaps. Made from its What it does, so the two cannot disagree. */
export interface AiAutomationSetupLine {
  /** The recipe it runs. */
  readonly recipe_id: string;
  /** Its dish, whose own page holds its What it does. Absent: it has none, so it is not switched on. */
  readonly automation_id?: string;
  readonly name: string;
  /** `done`: switched on, with nothing missing or out of date, and every piece read. `todo`: not switched on, switched
   *  off, or something missing or out of date. `unknown`: nothing missing that Recued could read, and a piece it could
   *  not. An app reads any other value as `unknown`. */
  readonly state: string;
  /** In a sentence: "“Reply Desk” is switched on, in rehearsal." */
  readonly text: string;
  /** What is missing, what may be out of date, then each other piece Recued could not read, each as its What it does
   *  says it. */
  readonly gaps: readonly AiAutomationWhatLine[];
}

/** `ai_automation.setup`: a line for each AI automation, each recipe's in turn. */
export interface AiAutomationSetup {
  readonly automations: readonly AiAutomationSetupLine[];
}

export const AI_AUTOMATION_SETUP_STATES = ['done', 'todo', 'unknown'] as const;
export type AiAutomationSetupState = typeof AI_AUTOMATION_SETUP_STATES[number];

/** What a line is made from: the recipe, and its dish when it has one. The dish's `page` is its What it does; `null`
 *  when its settings could not be read; `'todays_rules'` when it keeps no AI settings, so it keeps today's rules. */
export interface AiAutomationSetupFacts {
  readonly recipe_id: string;
  readonly name: string;
  readonly dish?: {
    readonly automation_id: string;
    readonly dish_on: boolean;
    readonly page: AiAutomationWhatItDoes | null | 'todays_rules';
  };
}

/** The page's sections whose lines are gaps. */
const GAP_SECTIONS: readonly string[] = ['missing', 'out_of_date'];

/** D-410 slice 4b — an AI automation's line on the Set up page, from its What it does. */
export const aiAutomationSetupLine = (facts: AiAutomationSetupFacts): AiAutomationSetupLine => {
  const { recipe_id, name, dish } = facts;
  const named = `“${name}”`;
  if (dish === undefined) return { recipe_id, name, state: 'todo', text: `${named} is not switched on.`, gaps: [] };
  const base = { recipe_id, automation_id: dish.automation_id, name };
  if (dish.page === null) return { ...base, state: 'unknown', text: `Recued could not read the settings of ${named}.`, gaps: [] };
  const sections: readonly AiAutomationWhatSection[] = dish.page === 'todays_rules'
    ? [{ key: 'missing', title: SECTION_TITLES.missing, lines: [TODAYS_RULES] }]
    : dish.page.sections;
  const has = (section: string, key: string): boolean =>
    sections.some((each) => each.key === section && each.lines.some((line) => line.key === key));
  // Switched off, its line says so; its source's line would say it again.
  const gaps = sections.filter((section) => GAP_SECTIONS.includes(section.key)).flatMap((section) => section.lines)
    .filter((line) => dish.dish_on || line.key !== 'source');
  const unread = sections.filter((section) => !GAP_SECTIONS.includes(section.key))
    .flatMap((section) => section.lines.filter((line) => line.unreadable === true));
  const text = !dish.dish_on ? `${named} is switched off.`
    : !has('missing', 'switched_over') && has('on_its_own', 'rehearsal') ? `${named} is switched on, in rehearsal.`
      : !has('missing', 'switched_over') && has('on_its_own', 'auto') ? `${named} is switched on, with Auto on.`
        : `${named} is switched on.`;
  const state: AiAutomationSetupState = !dish.dish_on || gaps.length > 0 ? 'todo' : unread.length > 0 ? 'unknown' : 'done';
  return { ...base, state, text, gaps: [...gaps, ...unread] };
};
