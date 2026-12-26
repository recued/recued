/** D-410 slice 9, the Automation page's half — an AI automation's own settings, on its own page (ruling 27).
 *
 *  Its grid first (§4): Recued's presets, each with what it would have done in the automation's rehearsal
 *  (`ai_automation.rehearsal.presets`), and Custom, the owner's own cells, each a list of the five. A choice that only
 *  tightens is kept at once; one that loosens a cell first says what each loosened cell allows, and is kept on the
 *  owner's word (Keep it). Every change goes as its line's do (`dishes.update`, through the page's `save`), so Recued's
 *  warning before a change that lets its records start a recipe (ruling 17) still comes first, and a change cancelled
 *  there changes nothing and says nothing.
 *
 *  Part 2, who it serves (§2): the new-sender floor, and the important and blocked lists, each entry an address or an
 *  @domain, added from a field and taken off by its Remove. By the same rule: a change that lets its AI do more (the
 *  floor off, a sender taken off either list) says so first, and anything else is kept at once.
 *
 *  Part 3, what it knows and reads (§6): its notes by the titles its turn lists them by (`ai_automation.knowledge.read`),
 *  each with its Remove, one of the owner's others to add, when they were last reviewed and Still correct; then each
 *  lookup Recued declares, a box each, with whether its app is installed. A note added, which it may quote to anyone,
 *  and a lookup allowed are said first; anything else is kept at once.
 *
 *  D-410 slice 10, part 4 — an email automation's limits (§4; ruling 11): where they start, the owner's or Recued's, with
 *  what its busiest hour and day of the last 30 raised them to (`ai_automation.limits.history`); a limit raised is said
 *  first, and a lower one kept at once. Then its AI line (§5; ruling 9, Q10): Recued's words, the owner's own or none,
 *  turning it off saying first that the EU requires it. A paid-documents automation has neither: its documents are
 *  counted by no limit, and no AI writes them. And when each Notify first cell tells the owner (§4.1; ruling 9), shown
 *  while its grid has one: a timing per cell, chosen as Custom's cells are and kept on Save, and the short wait's
 *  minutes, both kept at once, since they change when it acts, never what. A grid changed here keeps them. Each message
 *  its timings wait for says whether it is on and reaches the owner beyond the app (`ai_automation.notify_first.messages`),
 *  with Turn on where it is off; turning one on, or saving timings that wait for one that is off, first says what else
 *  it brings (§4.1).
 *
 *  A panel that owns its DOM, as the page's others do: the page places its host on each repaint and hands it the dish's
 *  settings as the server keeps them (`update`). Its body is drawn again on each change, and the owner's place on one
 *  of its controls is put back by the control's key. */
import {
  ACTION_RANKS, AI_AUTOMATION_GRID_CELL_WORDS, AI_AUTOMATION_GRID_CHOICES, AI_AUTOMATION_GRID_CHOICE_WORDS,
  AI_AUTOMATION_GRID_COLUMN_WORDS, AI_AUTOMATION_GRID_REHEARSAL_NOTE, AI_AUTOMATION_LIST_MAX, AI_AUTOMATION_SENDER_WORDS,
  AI_AUTOMATION_KNOWLEDGE_MAX, AI_AUTOMATION_KNOWS_WORDS,
  GRID_CELLS, INCIDENT_RANKS, aiAutomationAutoOn, aiAutomationCellAllows, aiAutomationGridAutoOnNote, aiAutomationGridLoosened,
  aiAutomationKnowsLoosened, aiAutomationListEntry,
  aiAutomationPresetRehearsalWords, aiAutomationSendersLoosened, gridCells, incidentRankWords,
  type AiAutomationKnowledgeRead, type AiAutomationKnowledgeRequest, type AiAutomationSenderList,
  type ActionRank, type AiAutomationGrid, type AiAutomationGridChoice, type AiAutomationPresetCounts,
  type AiAutomationRehearsalPresetsRequest, type DishAiAutomation, type GridCell, type GridCells, type GridRow,
  type IncidentRank, type SellerOffer,
  STORE_ORDER_SEND_WITHIN_DAYS_MAX, aiAutomationMoneyHundredths, isStoreOrderMoney, type StoreOrderMoney,
} from '@recued/contracts';
// D-410 slice 10, part 4 — its limits and its AI line, and when its Notify first cells tell the owner.
import {
  AI_AUTOMATION_AI_LINE_MAX, AI_AUTOMATION_AI_LINE_WORDS, AI_AUTOMATION_LIMITS_WORDS, AI_AUTOMATION_START_LIMITS,
  aiAutomationAiLine, aiAutomationAiLineTyped, aiAutomationLimitsLoosened, aiAutomationLimitsRaisedWords,
  aiAutomationLimitsStartWords, aiAutomationLimitsTyped,
  AI_AUTOMATION_NOTIFY_FIRST_TIMING_WORDS, AI_AUTOMATION_NOTIFY_FIRST_WORDS, NOTIFY_FIRST_TIMINGS,
  aiAutomationGridCellWords, aiAutomationNotifyFirstCells, aiAutomationNotifyFirstWaitTyped, aiAutomationNotifyFirstWaitWords,
  aiAutomationNotifyFirstWith, notifyFirstWaitMinutes,
  type AiAutomationLimits, type AiAutomationLimitsHistory, type AiAutomationLimitsHistoryRequest, type GridCellKey,
  type NotifyFirstTiming,
  AI_AUTOMATION_DAY_MESSAGE_WORDS, aiAutomationDayMessageBringsWords, aiAutomationDayMessagesUsed,
  aiAutomationDayMessageStateWords, type AiAutomationDayMessages, type AiAutomationDayMessageTiming,
} from '@recued/contracts';

// D-410 slice 12e, its fifth part — an email automation's tenants' setting: its requests, its contractors and its rent.
import {
  AI_AUTOMATION_GETTING_PAID_WORDS, AI_AUTOMATION_TENANT_WORDS, TENANT_RENT_DUE_DAY_DEFAULT, TENANT_RENT_DUE_DAY_MAX,
  TENANT_REPAIR_KINDS, TENANT_REPAIR_KIND_WORDS, isTenantContractorEmail, isTenantContractorName, isTenantContractorPhone,
  isTenantRentCurrency, parseAiAutomationTenantRequestsSetting, tenantRentDayWords, tenantRentDueDayOf,
  type AiAutomationTenantRequestsOffers, type AiAutomationTenantRequestsOffersRequest, type AiAutomationTenantRequestsSetting,
  type TenantRepairKind,
} from '@recued/contracts';

import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { nextAiAutomation, type AiAutomationChange } from './ai-automation-line.js';

/** On the panel: the dish's id. */
export const AI_AUTOMATION_SETTINGS_ATTR = 'data-recued-ai-automation-settings';
/** On its heading, which a link to its settings focuses. */
export const AI_AUTOMATION_SETTINGS_HEADING_ATTR = 'data-recued-ai-automation-settings-heading';
/** On each of the grid's choices (a radio): the choice. */
export const AI_AUTOMATION_GRID_CHOICE_ATTR = 'data-recued-ai-automation-grid-choice';
/** On each of Custom's cells (a list): `<incident rank>:<action rank>`. */
export const AI_AUTOMATION_GRID_CELL_ATTR = 'data-recued-ai-automation-grid-cell';
/** On the grid's buttons: `save`, `keep` or `cancel`. */
export const AI_AUTOMATION_GRID_ACTION_ATTR = 'data-recued-ai-automation-grid-action';
/** Part 2 — the new-sender floor's box. */
export const AI_AUTOMATION_SENDER_FLOOR_ATTR = 'data-recued-ai-automation-sender-floor';
/** …each list's block, and its field to add to it: `important` or `blocked`. */
export const AI_AUTOMATION_SENDER_LIST_ATTR = 'data-recued-ai-automation-sender-list';
export const AI_AUTOMATION_SENDER_ADD_ATTR = 'data-recued-ai-automation-sender-add';
/** …and its buttons: `add:<list>`, `remove:<list>:<entry>`, `keep` or `cancel`. */
export const AI_AUTOMATION_SENDER_ACTION_ATTR = 'data-recued-ai-automation-sender-action';
/** Part 3 — the block of its notes and that of its lookups: `notes` or `lookups`. */
export const AI_AUTOMATION_KNOWS_ATTR = 'data-recued-ai-automation-knows';
/** D-410 part 5d, step 4c — a paid-documents automation's: which orders it works, the offer it names, and the warning
 *  that another works the same orders. */
export const AI_AUTOMATION_ORDERS_ATTR = 'data-recued-ai-automation-orders';
/** D-410 slice 12d — a store-orders automation's own setting: its block, each of its fields (`days`, `currency`,
 *  `amount`), and its Save. */
export const AI_AUTOMATION_STORE_ORDERS_ATTR = 'data-recued-ai-automation-store-orders';
export const AI_AUTOMATION_STORE_ORDERS_FIELD_ATTR = 'data-recued-ai-automation-store-orders-field';
export const AI_AUTOMATION_STORE_ORDERS_SAVE_ATTR = 'data-recued-ai-automation-store-orders-save';
/** D-410 slice 12e, its fifth part — an email automation's tenants' setting: its block, each of its controls (`on`,
 *  `contractor:<kind>:<name|phone|email>`, `rent:from`, `rent:due_day`, `rent:currency`), and its Save. */
export const AI_AUTOMATION_TENANTS_ATTR = 'data-recued-ai-automation-tenants';
export const AI_AUTOMATION_TENANTS_FIELD_ATTR = 'data-recued-ai-automation-tenants-field';
export const AI_AUTOMATION_TENANTS_SAVE_ATTR = 'data-recued-ai-automation-tenants-save';
/** …on each kind's row of its contractors, naming the kind. */
export const AI_AUTOMATION_TENANTS_KIND_ATTR = 'data-recued-ai-automation-tenants-kind';
export const AI_AUTOMATION_OFFER_ATTR = 'data-recued-ai-automation-offer';
export const AI_AUTOMATION_ORDERS_SHARED_ATTR = 'data-recued-ai-automation-orders-shared';
/** …the list of the owner's other notes to add one from. */
export const AI_AUTOMATION_KNOWS_CHOOSE_ATTR = 'data-recued-ai-automation-knows-choose';
/** …each lookup's box: its op id. */
export const AI_AUTOMATION_KNOWS_LOOKUP_ATTR = 'data-recued-ai-automation-knows-lookup';
/** …and its buttons: `add`, `remove:<memory id>`, `gone`, `reviewed`, `keep`, `cancel` or `retry`. */
export const AI_AUTOMATION_KNOWS_ACTION_ATTR = 'data-recued-ai-automation-knows-action';
/** D-410 slice 10, part 4 — its limits' block, each of its two fields (`per_hour`, `per_day`), and its buttons: `save`,
 *  `recued`, `keep` or `cancel`. */
export const AI_AUTOMATION_LIMITS_ATTR = 'data-recued-ai-automation-limits';
export const AI_AUTOMATION_LIMIT_FIELD_ATTR = 'data-recued-ai-automation-limit-field';
export const AI_AUTOMATION_LIMITS_ACTION_ATTR = 'data-recued-ai-automation-limits-action';
/** …its AI line's block, its field, and its buttons: `save`, `recued`, `off`, `on`, `keep` or `cancel`. */
export const AI_AUTOMATION_AI_LINE_ATTR = 'data-recued-ai-automation-ai-line';
export const AI_AUTOMATION_AI_LINE_FIELD_ATTR = 'data-recued-ai-automation-ai-line-field';
export const AI_AUTOMATION_AI_LINE_ACTION_ATTR = 'data-recued-ai-automation-ai-line-action';
/** …when its Notify first cells tell the owner: its block, each cell's timing (its value the cell's key, `normal.4`),
 *  the short wait's field, and its buttons: `save`, `cancel`, `save-wait`, `recued`, `turn-on:<message>`,
 *  `turn-on-keep` or `turn-on-cancel`. */
export const AI_AUTOMATION_NOTIFY_FIRST_ATTR = 'data-recued-ai-automation-notify-first';
export const AI_AUTOMATION_NOTIFY_TIMING_ATTR = 'data-recued-ai-automation-notify-timing';
export const AI_AUTOMATION_NOTIFY_WAIT_ATTR = 'data-recued-ai-automation-notify-wait';
export const AI_AUTOMATION_NOTIFY_ACTION_ATTR = 'data-recued-ai-automation-notify-action';
/** …and each message its timings wait for, its line: `your_day` or `close_the_day`. */
export const AI_AUTOMATION_NOTIFY_MESSAGE_ATTR = 'data-recued-ai-automation-notify-message';

export const AI_AUTOMATION_SETTINGS_WORDS = {
  heading: 'Its settings',
  lead: 'Set for this automation alone.',
  gridHeading: 'Its grid',
  gridLead: 'What its AI may do on its own: each row is how much a case matters, each column how much an action does.',
  corner: 'Case',
  reading: 'Reading what it would have done…',
  unread: 'Recued could not read what each would have done in rehearsal.',
  customLead: 'Change any cell, then save the grid.',
  save: 'Save the grid',
  saving: 'Saving…',
  cancel: 'Cancel',
  keep: 'Keep it',
  loosens: (count: number): string => (count === 1
    ? 'This lets it do more on its own in one cell:'
    : `This lets it do more on its own in ${String(count)} cells:`),
  failed: 'Could not save its grid',
  readOnly: 'This page cannot change its settings.',
  sendersAsk: 'This lets its AI do more:',
  sendersFailed: 'Could not save who it serves',
  knowsFailed: 'Could not save what it knows and reads',
  // D-410 slice 12d — a store-orders automation acts on no order, so it has no grid to set.
  storeOrdersGrid: 'It acts on no order, so it has no grid to set: it follows each order of its store and tells you'
    + ' what needs you.',
  // …and its own setting (ruling 31).
  storeOrdersHeading: 'What it tells you',
  storeOrdersLead: 'It always tells you when an order is cancelled or refunded. It can also tell you when one is late, and'
    + ' rank a large one higher.',
  storeOrdersDays: 'Tell me when an order is not sent within this many days of its payment',
  storeOrdersDaysNote: 'Blank: it never tells you an order is late. From 1 to 60 days.',
  storeOrdersOver: 'An order over this total is at least Important',
  storeOrdersCurrency: 'Currency',
  storeOrdersAmount: 'Amount',
  storeOrdersOverNote: 'In one currency, such as GBP: an order in another is not compared. Blank: no total ranks an order.',
  storeOrdersStore: 'It follows the store this dish runs on: the Shopify connection in the dish\'s own settings.',
  storeOrdersInvalidDays: 'Days are a whole number from 1 to 60. Leave it blank for none.',
  storeOrdersInvalidAmount: 'A total is a currency, as three letters such as GBP, and an amount above 0 with at most two'
    + ' decimals, such as 250 or 250.50. Leave both blank for none.',
  storeOrdersSave: 'Save',
  storeOrdersFailed: 'Not saved',
  // D-410 slice 12e, its fifth part — an email automation's tenants' setting (rulings 32 and 34).
  tenantsHeading: 'Tenants',
  tenantsLead: 'With Rental Book, it can take your tenants\' requests and chase their rent, asking you before each email.',
  tenantsNoBook: 'Rental Book is not installed, so no email is found to be a tenant\'s, and no rent is chased. Install it to'
    + ' use this.',
  tenantsBookNotReady: 'Recued cannot read Rental Book right now: each email looks again.',
  tenantsContractors: 'Your contractors',
  tenantsContractorsNote: 'One for each kind of repair, each a name with a phone number, an email address, both or neither.'
    + ' A repair\'s notice names the one for its kind, and Recued emails only one with an email address, asking you each'
    + ' time first. Open a kind to name its contractor; leave it blank for none.',
  tenantsNobody: 'none named',
  tenantsName: 'Name',
  tenantsPhone: 'Phone',
  tenantsEmail: 'Email',
  tenantsRent: 'Remind tenants about rent',
  tenantsRentNote: 'On, 7 and 14 days after rent falls due each month, when a tenant\'s statement in Rental Book shows rent'
    + ' owing, it asks you before each reminder, which goes from the mailbox you choose, and reads what they reply. Off, as it'
    + ' starts, it chases no rent; turned off, its rent cases close, and a reminder waiting for your answer is withdrawn.',
  tenantsRentFromNote: 'A mailbox it reads and that can send: each tenant\'s reply comes back to it.',
  tenantsRentNoMailbox: 'None of the mailboxes it reads can both send and receive, so it can remind nobody. Connect one'
    + ' that can, and have it read it.',
  tenantsRentReading: 'Reading the mailboxes it reads…',
  tenantsRentUnread: 'Recued could not read the mailboxes it reads, so rent cannot be switched on here now.',
  tenantsRentHeld: {
    cannot_send: 'This mailbox cannot send, so its reminders wait.',
    not_read: 'A tenant\'s reply to this mailbox would go unread: it does not read it, or the mailbox receives no email.'
      + ' Its reminders wait.',
  },
  tenantsRentChasedBy: (name: string | undefined): string => `${name !== undefined ? `“${name}”` : 'Another automation'}`
    + ' chases rent already. Only one automation does, so this one reminds nobody while that one does.',
  tenantsDueDay: 'Rent falls due on',
  tenantsDueDayOption: (day: number): string => `the ${tenantRentDayWords(day)} of each month`,
  tenantsDueDayNote: `One day for every tenancy, a day every month has: the 1st to the ${tenantRentDayWords(TENANT_RENT_DUE_DAY_MAX)}.`,
  tenantsCurrency: 'Your currency',
  tenantsCurrencyNote: 'Three letters, such as GBP: every amount a reminder says is in it. Left blank, it is the currency you'
    + ' set in Rental Book with “Set the currency”.',
  tenantsInvalidName: (kind: string): string => `Your contractor for ${kind} needs a name, at most 80 characters.`,
  tenantsInvalidPhone: (kind: string): string => `The phone number for ${kind} is digits, spaces and + ( ) - ., at most 40`
    + ' characters. Leave it blank for none.',
  tenantsInvalidEmail: (kind: string): string => `The email address for ${kind} is one email address. Leave it blank for`
    + ' none.',
  tenantsInvalidCurrency: 'Your currency is its three letters, such as GBP. Leave it blank for the one you set in Rental Book.',
  tenantsInvalidSetting: 'Recued cannot keep this setting: choose the mailbox and the day again.',
  tenantsSave: 'Save',
  tenantsFailed: 'Not saved',
  ordersHeading: 'Which orders it works',
  ordersLead: 'Each order paid for a document offer it works becomes one of its cases.',
  ordersPick: 'Offer',
  ordersEvery: 'Every offer no other automation names',
  ordersGone: 'An offer no longer listed',
  ordersKept: 'The offer it names',
  ordersReading: 'Reading your offers…',
  ordersUnread: 'Recued could not read your offers: the one it names is kept.',
  ordersShared: (others: readonly string[], offer: string | undefined): string => {
    const named = others.map((name) => `“${name}”`);
    const who = named.length <= 1 ? named.join('') : `${named.slice(0, -1).join(', ')} and ${named.at(-1)!}`;
    return `${who} ${named.length === 1 ? 'works' : 'work'} ${offer !== undefined ? `“${offer}”` : 'every offer no automation names'}`
      + ' too. While more than one is switched over for the same orders, none of them works those orders: each is left to'
      + ' you. Name a different offer for one of them.';
  },
  ordersFailed: 'Could not save which orders it works',
} as const;

/** The day a time falls on, as the owner reads dates. */
const dayOf = (at: number): string => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

/** How long after one of its cases changes what each preset would have done is read again. */
export const AI_AUTOMATION_SETTINGS_AGAIN_MS = 400;

export interface AiAutomationSettingsPanel {
  readonly dish_id: string;
  readonly host: HTMLElement;
  /** The dish's settings as the server keeps them now. */
  update(settings: DishAiAutomation | undefined): void;
  /** One of its cases changed: what each preset would have done, and its busiest hour and day, are read again, after a
   *  short wait. */
  changed(): void;
  /** Read again now (its page opened again). */
  refresh(): void;
  /** Move the owner to it, as a link to its settings does. */
  focusHeading(): void;
  reviewCell(incident: IncidentRank, action: ActionRank): void;
  /** Another write of its dish is in flight (`true`), or done: while it is, nothing here is kept, since each write is
   *  the dish's whole setting and two at once would lose one. */
  hold(on: boolean): void;
  /** A change is being kept. */
  hasInFlightWork(): boolean;
  dispose(): void;
}

const sameGrid = (a: AiAutomationGrid, b: AiAutomationGrid): boolean =>
  a.preset === b.preset && (a.preset !== 'custom' || JSON.stringify(a.cells) === JSON.stringify((b as typeof a).cells));

const withCell = (cells: GridCells, incident: IncidentRank, action: ActionRank, cell: GridCell): GridCells => {
  const row = [...cells[incident]] as GridCell[];
  row[action - 1] = cell;
  return { ...cells, [incident]: row as unknown as GridRow };
};

/** D-410 slice 12d — a store-orders automation's setting as typed: its days, and the total's currency and amount. */
export interface StoreOrdersTyped {
  readonly days: string;
  readonly currency: string;
  readonly amount: string;
}

/** …as it keeps it, for its fields. */
const storeOrdersTypedOf = (kept: DishAiAutomation['store_orders']): StoreOrdersTyped => ({
  days: kept?.send_within_days === undefined ? '' : String(kept.send_within_days),
  currency: kept?.important_over?.currency ?? '',
  amount: kept?.important_over?.amount ?? '',
});

/** …read: the days (blank: none) and the total (both blank: none), or which of them is not one. The amount is read with
 *  its thousands commas ("2,000") and kept with two decimals, as the server keeps it. */
export const readAiAutomationStoreOrdersTyped = (typed: StoreOrdersTyped):
  { readonly send_within_days: number | undefined; readonly important_over: StoreOrderMoney | undefined }
  | { readonly invalid: 'days' | 'amount' } => {
  const days = typed.days.trim();
  let send_within_days: number | undefined;
  if (days !== '') {
    if (!/^\d{1,2}$/u.test(days)) return { invalid: 'days' };
    send_within_days = Number(days);
    if (send_within_days < 1 || send_within_days > STORE_ORDER_SEND_WITHIN_DAYS_MAX) return { invalid: 'days' };
  }
  const code = typed.currency.trim().toUpperCase();
  const figure = typed.amount.trim().replace(/,(?=\d{3}(?:\D|$))/gu, '');
  if (code === '' && figure === '') return { send_within_days, important_over: undefined };
  const parts = /^(\d{1,12})(?:\.(\d{1,2}))?$/u.exec(figure);
  if (parts === null) return { invalid: 'amount' };
  const important_over = { currency: code, amount: `${String(Number(parts[1]))}.${(parts[2] ?? '').padEnd(2, '0')}` };
  if (!isStoreOrderMoney(important_over) || aiAutomationMoneyHundredths(important_over.amount) <= 0) return { invalid: 'amount' };
  return { send_within_days, important_over };
};

/** D-410 slice 12e, its fifth part — an email automation's tenants' setting as typed: whether it takes tenants' requests,
 *  each kind's contractor, and its rent: the mailbox it goes from (`''`: off), the day it falls due and the currency. */
export interface TenantRequestsTyped {
  readonly on: boolean;
  readonly contractors: Readonly<Record<TenantRepairKind, { readonly name: string; readonly phone: string; readonly email: string }>>;
  readonly rent_from: string;
  readonly due_day: string;
  readonly currency: string;
}

/** …as it keeps it, for its fields. */
export const tenantRequestsTypedOf = (kept: AiAutomationTenantRequestsSetting | undefined): TenantRequestsTyped => ({
  on: kept !== undefined,
  contractors: Object.fromEntries(TENANT_REPAIR_KINDS.map((kind) => {
    const contractor = kept?.contractors?.[kind];
    return [kind, { name: contractor?.name ?? '', phone: contractor?.phone ?? '', email: contractor?.email ?? '' }];
  })) as TenantRequestsTyped['contractors'],
  rent_from: kept?.rent?.from ?? '',
  due_day: String(kept?.rent === undefined ? TENANT_RENT_DUE_DAY_DEFAULT : tenantRentDueDayOf(kept.rent)),
  currency: kept?.rent?.currency ?? '',
});

/** …which of it is not one: a contractor's field, rent's currency, or (never from its own controls) the rest of it. */
export type TenantRequestsInvalid =
  | { readonly field: 'name' | 'phone' | 'email'; readonly kind: TenantRepairKind }
  | { readonly field: 'currency' | 'setting' };

/** …read: the setting it keeps (none: off), as the server keeps it, or the first field that is not one. A kind left
 *  blank names nobody; a phone number or an email address left blank is none; a currency left blank is Rental Book's. */
export const readAiAutomationTenantRequestsTyped = (typed: TenantRequestsTyped):
  { readonly setting: AiAutomationTenantRequestsSetting | undefined } | { readonly invalid: TenantRequestsInvalid } => {
  if (!typed.on) return { setting: undefined };
  const contractors: Record<string, { name: string; phone?: string; email?: string }> = {};
  for (const kind of TENANT_REPAIR_KINDS) {
    const name = typed.contractors[kind].name.trim();
    const phone = typed.contractors[kind].phone.trim();
    const email = typed.contractors[kind].email.trim();
    if (name === '' && phone === '' && email === '') continue;
    if (!isTenantContractorName(name)) return { invalid: { field: 'name', kind } };
    if (phone !== '' && !isTenantContractorPhone(phone)) return { invalid: { field: 'phone', kind } };
    if (email !== '' && !isTenantContractorEmail(email)) return { invalid: { field: 'email', kind } };
    contractors[kind] = { name, ...(phone !== '' ? { phone } : {}), ...(email !== '' ? { email } : {}) };
  }
  if (typed.rent_from !== '' && typed.currency.trim() !== '' && !isTenantRentCurrency(typed.currency)) {
    return { invalid: { field: 'currency' } };
  }
  const parsed = parseAiAutomationTenantRequestsSetting({
    ...(Object.keys(contractors).length > 0 ? { contractors } : {}),
    ...(typed.rent_from !== '' ? { rent: { from: typed.rent_from, due_day: Number(typed.due_day), currency: typed.currency } } : {}),
  });
  return 'error' in parsed ? { invalid: { field: 'setting' } } : { setting: parsed.setting };
};

/** …the same setting, however its keys were ordered: both read as the server keeps them. */
const sameTenantRequests = (a: AiAutomationTenantRequestsSetting | undefined, b: AiAutomationTenantRequestsSetting | undefined): boolean => {
  const canonical = (setting: AiAutomationTenantRequestsSetting | undefined): string => {
    if (setting === undefined) return 'none';
    const parsed = parseAiAutomationTenantRequestsSetting(setting);
    return JSON.stringify('setting' in parsed ? parsed.setting : setting);
  };
  return canonical(a) === canonical(b);
};

/** D-410 slice 10, part 4 — turning messages on, waiting on the owner's word: from a message's Turn on, or from Save
 *  the timings (`save`), whose timings are kept once they are on. */
interface MessageAsk {
  readonly timings: readonly AiAutomationDayMessageTiming[];
  readonly save: boolean;
}

export const mountAiAutomationSettingsPanel = (options: {
  readonly document: Document;
  readonly dish_id: string;
  /** The automation as its line calls it, for the controls' names. */
  readonly called: string;
  readonly settings: DishAiAutomation | undefined;
  /** What each preset would have done. Absent: not shown. */
  readonly readPresets?: (request: AiAutomationRehearsalPresetsRequest) => Promise<AiAutomationPresetCounts>;
  /** Keep a change, as the page keeps its line's; it settles once the page has read the dish again. Absent: the page
   *  cannot change it, and the panel only shows it. */
  readonly save?: (change: AiAutomationChange) => Promise<void>;
  /** Part 3 — what it knows and reads: its notes by title, the owner's others, and its lookups. Absent: not shown. */
  readonly readKnowledge?: (request: AiAutomationKnowledgeRequest) => Promise<AiAutomationKnowledgeRead>;
  /** D-410 part 5d, step 4c — what it works, when it is not email: paid documents. Its settings are then its grid and
   *  which orders it works: an order's case has no sender's mail, no notes and no lookups. D-410 slice 12d — or a store's
   *  orders: it acts on no order, so it has no grid to set, only its own settings. */
  readonly works?: 'paid_documents' | 'store_orders' | 'comments' | 'discord';
  /** Step 4c — the seller's offers, for the orders it works (`server.seller.getOverview`). Absent: the offer it names
   *  is shown and kept, with no list. */
  readonly readOffers?: () => Promise<readonly Pick<SellerOffer, 'offer_id' | 'kind' | 'display_name' | 'state'>[]>;
  /** Step 4c — the other automations it shares its orders with now, as their lines name them
   *  (`paidDocumentClaimShared`): read at each paint, so a change to any dish says so. */
  readonly shared?: () => readonly string[];
  /** D-410 slice 10, part 4 — its busiest hour and day of the last 30, which its limits follow
   *  (`ai_automation.limits.history`). Absent: its limits show as they start, without what its history raised them to. */
  readonly readLimitsHistory?: (request: AiAutomationLimitsHistoryRequest) => Promise<AiAutomationLimitsHistory>;
  /** …the messages its Notify first cells wait for: whether "Your day" and Close the day are on and reach the owner
   *  beyond the app (`ai_automation.notify_first.messages`). Absent: its settings say only that what waits for one that
   *  is off asks instead. */
  readonly readMessages?: () => Promise<AiAutomationDayMessages>;
  /** …and turning one on, as Today's settings do (`yours.change`). Absent: none is offered. */
  readonly turnOnMessage?: (timing: AiAutomationDayMessageTiming) => Promise<void>;
  /** D-410 slice 12e, its fifth part — what an email automation's tenants' setting offers
   *  (`ai_automation.tenant_requests.offers`): Rental Book, and the mailboxes its rent reminders may go from. Absent: its
   *  form shows the mailbox it keeps, with no list, and says nothing of Rental Book. */
  readonly readTenantOffers?: (request: AiAutomationTenantRequestsOffersRequest) => Promise<AiAutomationTenantRequestsOffers>;
  /** …and another automation's name, as its line names it, for the one that chases rent instead. */
  readonly automationName?: (automation_id: string) => string | undefined;
  /** The time a set of notes chosen, or marked still correct, is reviewed at. */
  readonly now?: () => number;
  readonly againMs?: number;
}): AiAutomationSettingsPanel => {
  const { dish_id } = options;
  const doc = options.document;
  const W = AI_AUTOMATION_SETTINGS_WORDS;
  const node = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
    const element = doc.createElement(tag);
    if (className !== undefined) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };
  const put = (parent: HTMLElement, ...children: HTMLElement[]): void => { for (const child of children) parent.appendChild(child); };

  const host = node('section', 'automation-detail-section ai-settings');
  host.setAttribute(AI_AUTOMATION_SETTINGS_ATTR, dish_id);
  host.setAttribute('aria-label', W.heading);
  const heading = node('h3', 'ai-settings-heading', W.heading);
  heading.tabIndex = -1;
  heading.setAttribute(AI_AUTOMATION_SETTINGS_HEADING_ATTR, '');
  const body = node('div', 'ai-settings-body');
  put(host, heading, node('p', 'ai-settings-lead', W.lead), body);

  let settings = options.settings;
  /** The grid the owner is choosing, not yet kept. */
  let draft: AiAutomationGrid | null = null;
  let reviewing: { readonly key: string; readonly text: string } | undefined;
  let confirming = false;
  let saving = false;
  let error: string | null = null;
  /** Part 2 — a change to who it serves waiting on the owner's word, with what it lets its AI do, and the control the
   *  owner goes back to; why one was not kept; what the owner typed into each list's field, and why it was not added. */
  let sendersAsk: { readonly change: AiAutomationChange; readonly said: readonly string[]; readonly back: string } | null = null;
  let sendersError: string | null = null;
  const typed: Record<AiAutomationSenderList, string> = { important: '', blocked: '' };
  const addError: Partial<Record<AiAutomationSenderList, string>> = {};
  /** Part 3 — what it knows and reads as last read; a change to it waiting on the owner's word; why one was not kept;
   *  and the note chosen to add. */
  let knows: AiAutomationKnowledgeRead | 'reading' | 'unread' | 'unavailable' = options.readKnowledge === undefined ? 'unavailable' : 'reading';
  let knowsReading = false;
  let knowsAgain = false;
  let knowsAsk: { readonly change: AiAutomationChange; readonly said: readonly string[]; readonly back: string } | null = null;
  let knowsError: string | null = null;
  let chosen = '';
  /** Step 4c — the seller's document offers as last read, and why the offer chosen was not kept. */
  let offers: ReadonlyArray<{ readonly offer_id: string; readonly display_name: string }> | 'reading' | 'unread' | 'unavailable' =
    options.works === 'paid_documents' && options.readOffers !== undefined ? 'reading' : 'unavailable';
  let offersError: string | null = null;
  /** The automations it shared its orders with when last drawn. */
  let sharedShown = '[]';
  /** D-410 slice 10, part 4 — its busiest hour and day as last read, which its limits follow; the numbers typed and not
   *  kept, and whether they were not numbers it can keep; a raise waiting on the owner's word; why one was not kept. */
  let history: AiAutomationLimitsHistory | 'reading' | 'unread' | 'unavailable' =
    options.readLimitsHistory === undefined || options.works !== undefined ? 'unavailable' : 'reading';
  let historyReading = false;
  let historyAgain = false;
  let limitsTyped: { readonly per_hour: string; readonly per_day: string } | null = null;
  /** D-410 slice 12d — a store-orders automation's setting as typed (null: as kept), which of it is not one, and why a
   *  save failed. */
  let storeTyped: StoreOrdersTyped | null = null;
  let storeInvalid: 'days' | 'amount' | null = null;
  let storeError: string | null = null;
  /** D-410 slice 12e, its fifth part — an email automation's tenants' setting as typed (null: as kept), what of it is not
   *  one, why a save failed; and what its setting offers as last read. */
  let tenantTyped: TenantRequestsTyped | null = null;
  let tenantInvalid: TenantRequestsInvalid | null = null;
  let tenantError: string | null = null;
  let tenantOffers: AiAutomationTenantRequestsOffers | 'reading' | 'unread' | 'unavailable' =
    options.readTenantOffers === undefined || options.works !== undefined ? 'unavailable' : 'reading';
  let tenantOffersReading = false;
  let tenantOffersAgain = false;
  /** …and the kinds whose contractor the owner opened, kept open across redraws. */
  const tenantOpen = new Set<TenantRepairKind>();
  let limitsInvalid = false;
  let limitsAsk: { readonly limits: AiAutomationLimits | undefined; readonly said: readonly string[] } | null = null;
  let limitsError: string | null = null;
  /** …and its AI line as typed and not kept; one too long; turning it off waiting on the owner's word; why one was not
   *  kept. */
  let lineTyped: string | null = null;
  let lineLong = false;
  let lineAsk = false;
  let lineError: string | null = null;
  /** …and when its Notify first cells tell the owner: the timings chosen and not kept, each differing from its cell's;
   *  the short wait as typed and not kept, and whether it was not one it can keep; why one was not kept. */
  let timingsDraft: Readonly<Partial<Record<GridCellKey, NotifyFirstTiming>>> | null = null;
  let waitTyped: string | null = null;
  let waitInvalid = false;
  let notifyError: string | null = null;
  /** …and the messages its timings wait for as last read, and how many reads were begun (the last begun is the one
   *  kept); turning some on waiting on the owner's word, with whether the timings chosen are saved after (Save the
   *  timings); why one was not turned on, said under that ask, which stays for it. */
  let messages: AiAutomationDayMessages | 'reading' | 'unread' | 'unavailable' =
    options.readMessages === undefined || options.works !== undefined ? 'unavailable' : 'reading';
  let messageReads = 0;
  let messageAsk: MessageAsk | null = null;
  let messageError: string | null = null;
  const now = options.now ?? Date.now;
  let counts: AiAutomationPresetCounts | 'reading' | 'unread' | 'unavailable' = options.readPresets === undefined ? 'unavailable' : 'reading';
  let reading = false;
  let readAgain = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  /** Another write of its dish is in flight, and the control the owner was on when it began: a control held is disabled,
   *  which loses the focus, so they are put back on it once the write is done. */
  let held = false;
  let heldFocus: string | null = null;
  /** Something is being kept: this panel's change, or another write of its dish. */
  const acting = (): boolean => saving || held;

  const kept = (): AiAutomationGrid => settings?.grid ?? { preset: 'balanced' };
  const canChange = (): boolean => options.save !== undefined && settings !== undefined;
  const keyOf = (element: Element | null): string | null => element?.getAttribute?.('data-focus-key') ?? null;

  /** The grid as shown: the one being chosen, else the one kept. Custom's cells are lists while it is shown. */
  const shown = (): AiAutomationGrid => draft ?? kept();

  const paint = (focusKey?: string | null): void => {
    if (disposed) return;
    const focused = focusKey !== undefined ? focusKey : (host.contains(doc.activeElement) ? keyOf(doc.activeElement) : null);
    body.textContent = '';
    /** Each control drawn, by its key, for putting the owner back on it. */
    const made = new Map<string, HTMLElement>();
    const keyed = <T extends HTMLElement>(element: T, key: string): T => {
      element.setAttribute('data-focus-key', key);
      made.set(key, element);
      return element;
    };
    // Every public reply asks. A grid here would suggest that changing a cell could authorize a post.
    if ((options.works === 'comments' || options.works === 'discord')) {
      const notes = knowsBlock(keyed, acting() || !canChange());
      put(body, node('p', 'ai-settings-note', 'Every public reply needs your approval. Approving one never authorizes another.'),
        notes ?? node('p', 'ai-settings-note', 'Notes are unavailable on this server.'));
      if (focused !== null) (made.get(focused) ?? made.get('knows:heading'))?.focus({ preventScroll: true });
      return;
    }
    // A store follows orders without acting on them. Its own settings alone.
    if (options.works === 'store_orders') {
      put(body, node('p', 'ai-settings-note', W.storeOrdersGrid), storeOrdersBlock(keyed, acting() || !canChange()));
      if (focused !== null) (made.get(focused) ?? made.get('store:days'))?.focus({ preventScroll: true });
      return;
    }
    const grid = shown();
    const locked = acting() || !canChange();
    const block = node('div', 'ai-settings-block');
    put(block, node('h4', undefined, W.gridHeading), node('p', 'ai-settings-note', W.gridLead));

    // The choices: each preset with what it would have done, then Custom.
    const choices = node('fieldset', 'ai-settings-choices');
    choices.setAttribute('aria-label', `${W.gridHeading}: ${options.called}`);
    for (const choice of AI_AUTOMATION_GRID_CHOICES) {
      const label = node('label', 'ai-settings-choice');
      const radio = node('input');
      radio.type = 'radio';
      radio.name = `ai-grid-${dish_id}`;
      radio.value = choice;
      radio.checked = grid.preset === choice;
      radio.disabled = locked;
      radio.setAttribute(AI_AUTOMATION_GRID_CHOICE_ATTR, choice);
      keyed(radio, `choice:${choice}`);
      radio.addEventListener('change', () => { if (radio.checked) choose(choice); });
      const words = node('span', 'ai-settings-choice-words');
      const name = node('strong', undefined, AI_AUTOMATION_GRID_CHOICE_WORDS[choice].name);
      put(words, name, node('span', 'ai-settings-note', ` ${AI_AUTOMATION_GRID_CHOICE_WORDS[choice].does}`));
      if (choice !== 'custom' && counts !== 'unavailable') {
        const said = counts === 'reading' ? W.reading : counts === 'unread' ? W.unread : aiAutomationPresetRehearsalWords(counts, choice);
        put(words, node('span', 'ai-settings-rehearsal', said));
      }
      put(label, radio, words);
      put(choices, label);
    }
    put(block, choices);

    // The cells, as lists while Custom is shown.
    const editing = grid.preset === 'custom' && canChange();
    const cells = gridCells(grid);
    const table = node('table', 'ai-settings-grid');
    const head = node('thead');
    const headRow = node('tr');
    put(headRow, node('th', undefined, W.corner));
    for (const action of ACTION_RANKS) {
      const th = node('th', undefined, `${String(action)} ${AI_AUTOMATION_GRID_COLUMN_WORDS[action]}`);
      th.setAttribute('scope', 'col');
      put(headRow, th);
    }
    put(head, headRow);
    const rows = node('tbody');
    for (const incident of INCIDENT_RANKS) {
      const tr = node('tr');
      const th = node('th', undefined, incidentRankWords(incident));
      th.setAttribute('scope', 'row');
      put(tr, th);
      for (const action of ACTION_RANKS) {
        const cell = cells[incident][action - 1];
        const td = node('td');
        td.setAttribute('data-label', `${String(action)} ${AI_AUTOMATION_GRID_COLUMN_WORDS[action]}`);
        const changed = cell !== gridCells(kept())[incident][action - 1];
        if (changed) td.className = 'ai-settings-changed';
        if (editing) {
          const select = node('select');
          select.setAttribute(AI_AUTOMATION_GRID_CELL_ATTR, `${incident}:${String(action)}`);
          keyed(select, `cell:${incident}:${String(action)}`);
          select.setAttribute('aria-label', `${incidentRankWords(incident)} cases, ${AI_AUTOMATION_GRID_COLUMN_WORDS[action]}`);
          select.disabled = locked;
          for (const option of GRID_CELLS) {
            const item = node('option', undefined, AI_AUTOMATION_GRID_CELL_WORDS[option]);
            item.value = option;
            item.selected = option === cell;
            put(select, item);
          }
          select.addEventListener('change', () => { setCell(incident, action, select.value as GridCell); });
          put(td, select);
        } else {
          td.textContent = AI_AUTOMATION_GRID_CELL_WORDS[cell];
          td.tabIndex = -1;
          keyed(td, `cell:${incident}:${String(action)}`);
        }
        const key = `cell:${incident}:${String(action)}`;
        if (reviewing?.key === key) {
          const note = node('span', 'ai-settings-review', reviewing.text);
          note.id = `ai-grid-review-${dish_id}`;
          made.get(key)?.setAttribute('aria-describedby', note.id);
          put(td, note);
        }
        put(tr, td);
      }
      put(rows, tr);
    }
    put(table, head, rows);
    const scroller = node('div', 'ai-settings-grid-wrap');
    put(scroller, table);
    put(block, scroller);

    const button = (action: 'save' | 'keep' | 'cancel', text: string, onClick: () => void, disabled = false): HTMLButtonElement => {
      const element = node('button', `ai-settings-button${action === 'keep' ? ' ai-settings-primary' : ''}`, text);
      element.type = 'button';
      element.setAttribute(AI_AUTOMATION_GRID_ACTION_ATTR, action);
      keyed(element, `action:${action}`);
      if (disabled || acting()) element.setAttribute('aria-disabled', 'true');
      if (acting()) element.setAttribute('aria-busy', 'true');
      element.addEventListener('click', () => { if (!acting() && !disabled) onClick(); });
      return element;
    };

    if (editing && !confirming) {
      const changedAny = draft !== null && !sameGrid(draft, kept());
      put(block, node('p', 'ai-settings-note', W.customLead));
      const actions = node('div', 'ai-settings-actions');
      put(actions, button('save', saving ? W.saving : W.save, () => { saveOrConfirm(); }, !changedAny));
      if (draft !== null) put(actions, button('cancel', W.cancel, () => { cancel(); }));
      put(block, actions);
    }

    // What a loosening change allows, before it is kept.
    if (confirming && draft !== null) {
      const loosened = aiAutomationGridLoosened(kept(), draft);
      const confirm = node('div', 'ai-settings-confirm');
      confirm.setAttribute('role', 'group');
      confirm.setAttribute('aria-label', W.loosens(loosened.length));
      const list = node('ul', 'ai-settings-loosened');
      for (const change of loosened) {
        const item = node('li');
        put(item,
          node('strong', undefined, `${incidentRankWords(change.incident)} · ${AI_AUTOMATION_GRID_COLUMN_WORDS[change.action]}: `
            + `${AI_AUTOMATION_GRID_CELL_WORDS[change.from]} → ${AI_AUTOMATION_GRID_CELL_WORDS[change.to]}. `),
          node('span', undefined, aiAutomationCellAllows(change)));
        put(list, item);
      }
      const actions = node('div', 'ai-settings-actions');
      put(actions, button('keep', saving ? W.saving : W.keep, () => { void keep(draft!); }), button('cancel', W.cancel, () => { cancel(); }));
      // D-410 slice 10, part 4 — with Auto on, the note says when a loosened cell starts to act: it waits for no Auto.
      const note = aiAutomationAutoOn(settings)
        ? aiAutomationGridAutoOnNote(options.works === 'paid_documents' ? 'paid_documents' : undefined) : AI_AUTOMATION_GRID_REHEARSAL_NOTE;
      put(confirm, node('p', 'ai-settings-confirm-title', W.loosens(loosened.length)), list, node('p', 'ai-settings-note', note),
        actions);
      put(block, confirm);
    }

    if (error !== null) {
      const problem = node('p', 'ai-settings-error', `${W.failed}: ${error}`);
      problem.setAttribute('role', 'alert');
      put(block, problem);
    }
    if (!canChange() && settings !== undefined) put(block, node('p', 'ai-settings-note', W.readOnly));
    put(body, block);
    if (options.works === 'paid_documents') {
      put(body, ordersBlock(keyed, locked));
    } else {
      // D-410 slice 10, part 4 — when its Notify first cells tell the owner, under the grid that has them; its limits
      // beside them, since all say what it does on its own; its AI line last.
      const notifyShown = notifyFirstBlock(keyed, locked);
      if (notifyShown !== null) put(body, notifyShown);
      put(body, limitsBlock(keyed, locked));
      put(body, sendersBlock(keyed, locked));
      const knowsShown = knowsBlock(keyed, locked);
      if (knowsShown !== null) put(body, knowsShown);
      put(body, aiLineBlock(keyed, locked));
      // D-410 slice 12e, its fifth part — its tenants' requests and their rent, last: what else it takes on.
      put(body, tenantsBlock(keyed, locked));
    }

    // The owner is put back on the control they were on. One that went leaves them on its list's field (a sender
    // removed), on the list of notes to add, Still correct or a lookup (one of what it knows), on the first of its limits
    // or on its AI line's field, on the first of its Notify first timings, else on the grid's choice now shown.
    if (focused !== null) {
      const removed = /^sender:remove:(important|blocked):/u.exec(focused)?.[1];
      const knowsBack = focused.startsWith('knows:')
        ? made.get('knows:choose') ?? made.get('knows:reviewed')
          ?? [...made.entries()].find(([key]) => key.startsWith('knows:lookup:'))?.[1]
        : undefined;
      const limitsBack = focused.startsWith('limits:') ? made.get('limits:per_hour') : undefined;
      const lineBack = focused.startsWith('line:') ? made.get('line:field') : undefined;
      const notifyBack = focused.startsWith('notify:')
        ? [...made.entries()].find(([key]) => key.startsWith('notify:timing:'))?.[1] ?? made.get('notify:wait')
        : undefined;
      // D-410 slice 12e, its fifth part — a tenants' field that went (rent turned off, or the box) leaves them on the box.
      const tenantsBack = focused.startsWith('tenant:') ? made.get('tenant:rent:from') ?? made.get('tenant:on') : undefined;
      (made.get(focused) ?? (removed !== undefined ? made.get(`sender:add-input:${removed}`) : undefined) ?? knowsBack
        ?? limitsBack ?? lineBack ?? notifyBack ?? tenantsBack ?? made.get(`choice:${shown().preset}`))?.focus({ preventScroll: true });
    }
  };

  /** Part 3 — what it knows and reads (§6): its notes, each with its Remove, those it can no longer read, when they were
   *  last reviewed with Still correct, and one of the owner's others to add; then each lookup Recued declares, a box
   *  each, saying when its app is not installed. A change that lets its AI do more is said under its own list first.
   *  Not shown where it cannot be read at all (an older server). */
  const knowsBlock = (keyed: <T extends HTMLElement>(element: T, key: string) => T, locked: boolean): HTMLElement | null => {
    if (knows === 'unavailable') return null;
    const K = AI_AUTOMATION_KNOWS_WORDS;
    const block = node('div', 'ai-settings-block');
    const title = node('h4', undefined, K.heading);
    title.tabIndex = -1;
    keyed(title, 'knows:heading');
    const comments = (options.works === 'comments' || options.works === 'discord');
    put(block, title, node('p', 'ai-settings-note', comments
      ? `Choose notes to help draft ${options.works === 'discord' ? 'Discord' : 'YouTube'} replies, such as opening hours or delivery policies.` : K.lead));
    const button = (action: string, text: string, onClick: () => void, primary = false, full = false): HTMLButtonElement => {
      const element = node('button', `ai-settings-button${primary ? ' ai-settings-primary' : ''}`, text);
      element.type = 'button';
      element.setAttribute(AI_AUTOMATION_KNOWS_ACTION_ATTR, action);
      keyed(element, `knows:${action}`);
      const off = action === 'retry' ? false : locked || full;
      if (off) element.setAttribute('aria-disabled', 'true');
      if (acting() && action !== 'retry') element.setAttribute('aria-busy', 'true');
      element.addEventListener('click', () => {
        if (action === 'retry') onClick();
        else if (!acting() && canChange() && !full) onClick();
      });
      return element;
    };
    if (typeof knows !== 'object') {
      put(block, node('p', 'ai-settings-note', knows === 'reading' ? K.reading : K.unread));
      if (knows === 'unread') put(block, button('retry', K.retry, () => { knows = 'reading'; paint('knows:heading'); readKnows(); }));
      return block;
    }
    const read = knows;
    const ids = settings?.knowledge?.memory_ids ?? [];
    const gone = ids.filter((memory_id) => read.gone.includes(memory_id));
    const listed = ids.filter((memory_id) => !read.gone.includes(memory_id));
    const ask = (kind: 'notes' | 'lookups'): HTMLElement | null => {
      const asked = knowsAsk?.change;
      if (knowsAsk === null || asked === undefined || (asked.kind === 'lookups' ? 'lookups' : 'notes') !== kind) return null;
      const box = node('div', 'ai-settings-confirm');
      box.setAttribute('role', 'group');
      box.setAttribute('aria-label', W.sendersAsk);
      const said = node('ul', 'ai-settings-loosened');
      for (const line of knowsAsk.said) put(said, node('li', undefined, line));
      const actions = node('div', 'ai-settings-actions');
      put(actions, button('keep', saving ? W.saving : W.keep, () => { void keepKnows(asked); }, true),
        button('cancel', W.cancel, () => { cancelKnows(); }));
      put(box, node('p', 'ai-settings-confirm-title', W.sendersAsk), said, actions);
      return box;
    };

    // Its notes.
    const notes = node('div', 'ai-settings-list');
    notes.setAttribute(AI_AUTOMATION_KNOWS_ATTR, 'notes');
    put(notes, node('p', 'ai-settings-list-name', K.notes), node('p', 'ai-settings-note', comments ? 'Only add information you would share publicly. A reply can quote these notes.' : K.notesNote));
    if (listed.length === 0) {
      put(notes, node('p', 'ai-settings-note', comments ? 'No notes yet. Its AI has only the thread to go on.' : K.none));
    } else {
      const entries = node('ul', 'ai-settings-entries');
      for (const memory_id of listed) {
        const named = titleIn(read, memory_id);
        const item = node('li');
        const remove = button(`remove:${memory_id}`, K.remove, () => {
          changeKnows({ kind: 'notes', memory_ids: ids.filter((one) => one !== memory_id), at: now() }, 'knows:choose');
        });
        remove.setAttribute('aria-label', `${K.remove} “${named}” from its notes`);
        put(item, node('span', 'ai-settings-entry', named), remove);
        put(entries, item);
      }
      put(notes, entries);
    }
    if (gone.length > 0) {
      const row = node('div', 'ai-settings-row');
      put(row, node('p', 'ai-settings-note', K.gone(gone.length)), button('gone', K.takeGoneOff, () => {
        changeKnows({ kind: 'notes', memory_ids: ids.filter((one) => !gone.includes(one)), at: now() }, 'knows:choose');
      }));
      put(notes, row);
    }
    if (ids.length > 0) {
      const reviewed = settings?.knowledge?.reviewed_at;
      const row = node('div', 'ai-settings-row');
      put(row, node('p', 'ai-settings-note', reviewed === undefined ? K.reviewedNever : K.reviewedOn(dayOf(reviewed))),
        button('reviewed', K.stillCorrect, () => { changeKnows({ kind: 'notes-reviewed', at: now() }, 'knows:reviewed'); }));
      put(notes, row, node('p', 'ai-settings-note', K.reviewedNote));
    }
    const others = read.others.filter((note) => !ids.includes(note.memory_id));
    if (!others.some((note) => note.memory_id === chosen)) chosen = '';
    if (others.length === 0) {
      put(notes, node('p', 'ai-settings-note', listed.length === 0 ? K.noNotes : K.noOthers));
    } else {
      const full = ids.length >= AI_AUTOMATION_KNOWLEDGE_MAX;
      const add = node('div', 'ai-settings-add');
      const select = node('select');
      select.disabled = locked;
      select.setAttribute(AI_AUTOMATION_KNOWS_CHOOSE_ATTR, '');
      select.setAttribute('aria-label', K.choose);
      keyed(select, 'knows:choose');
      const none = node('option', undefined, K.choose);
      none.value = '';
      put(select, none);
      for (const note of others) {
        const option = node('option', undefined, note.title);
        option.value = note.memory_id;
        option.selected = note.memory_id === chosen;
        put(select, option);
      }
      select.addEventListener('change', () => { chosen = select.value; });
      put(add, select, button('add', K.add, () => { addNote(); }, false, full));
      put(notes, add);
      if (full) put(notes, node('p', 'ai-settings-note', K.full(AI_AUTOMATION_KNOWLEDGE_MAX)));
    }
    const notesAsk = ask('notes');
    put(block, notes, ...(notesAsk !== null ? [notesAsk] : []));

    if (!comments) {
      // Its lookups: each box as it would be while a change to them waits on the owner's word.
      const lookups = node('div', 'ai-settings-list');
      lookups.setAttribute(AI_AUTOMATION_KNOWS_ATTR, 'lookups');
      put(lookups, node('p', 'ai-settings-list-name', K.lookups), node('p', 'ai-settings-note', K.lookupsNote));
      const allowed = knowsAsk?.change.kind === 'lookups' ? knowsAsk.change.lookups : settings?.reach?.lookups ?? [];
      for (const lookup of read.lookups) {
        const label = node('label', 'ai-settings-check');
        const box = node('input');
        box.type = 'checkbox';
        box.checked = allowed.includes(lookup.op_id);
        box.disabled = locked;
        box.setAttribute(AI_AUTOMATION_KNOWS_LOOKUP_ATTR, lookup.op_id);
        keyed(box, `knows:lookup:${lookup.op_id}`);
        box.addEventListener('change', () => {
          const kept = settings?.reach?.lookups ?? [];
          const next = read.lookups.map((one) => one.op_id)
            .filter((op_id) => (op_id === lookup.op_id ? box.checked : kept.includes(op_id)));
          changeKnows({ kind: 'lookups', lookups: next }, `knows:lookup:${lookup.op_id}`);
        });
        put(label, box, node('span', undefined, K.lookup(lookup.finds)));
        put(lookups, label);
        if (lookup.installed !== true) {
          put(lookups, node('p', 'ai-settings-note', lookup.installed === false ? K.notInstalled(lookup.app) : K.installUnread));
        }
      }
      const lookupsAsk = ask('lookups');
      put(block, lookups, ...(lookupsAsk !== null ? [lookupsAsk] : []));
    }

    if (knowsError !== null) {
      const problem = node('p', 'ai-settings-error', `${W.knowsFailed}: ${knowsError}`);
      problem.setAttribute('role', 'alert');
      put(block, problem);
    }
    return block;
  };

  /** A note's title as last read, or, for one not read yet (added elsewhere a moment ago), the owner's words for it. */
  const titleIn = (read: AiAutomationKnowledgeRead, memory_id: string): string =>
    [...read.notes, ...read.others].find((note) => note.memory_id === memory_id)?.title ?? AI_AUTOMATION_KNOWS_WORDS.someNote;

  /** Part 3 — a change to what it knows and reads: kept at once when it lets its AI do no more, else said first. */
  const changeKnows = (change: AiAutomationChange, back: string): void => {
    if (settings === undefined || typeof knows !== 'object') return;
    const read = knows;
    knowsError = null;
    const next = nextAiAutomation(settings, change) as unknown as DishAiAutomation;
    const said = aiAutomationKnowsLoosened(
      { notes: settings.knowledge?.memory_ids ?? [], lookups: settings.reach?.lookups ?? [] },
      { notes: next.knowledge?.memory_ids ?? [], lookups: next.reach?.lookups ?? [] },
      {
        publicReplies: (options.works === 'comments' || options.works === 'discord'),
        note: (memory_id) => titleIn(read, memory_id),
        lookup: (op_id) => read.lookups.find((one) => one.op_id === op_id)?.finds ?? 'more of the sender\'s records',
      },
    );
    if (said.length === 0) {
      void keepKnows(change, back);
      return;
    }
    knowsAsk = { change, said, back };
    paint('knows:keep');
  };

  /** Part 3 — the note chosen, added to its notes. Its Add is not pressed while they are full or a change is being kept,
   *  and the list offers no note they hold. */
  const addNote = (): void => {
    if (settings === undefined || chosen === '') return;
    changeKnows({ kind: 'notes', memory_ids: [...(settings.knowledge?.memory_ids ?? []), chosen], at: now() }, 'knows:choose');
  };

  const keepKnows = async (change: AiAutomationChange, back = knowsAsk?.back ?? 'knows:heading'): Promise<void> => {
    if (options.save === undefined || acting() || disposed) return;
    saving = true;
    knowsError = null;
    paint();
    try {
      await options.save(change);
      if (disposed) return;
      knowsAsk = null;
    } catch (thrown) {
      if (disposed) return;
      // Cancelled in Recued's warning before a change that lets its records start a recipe: nothing changed.
      if ((thrown as { code?: unknown } | null)?.code === 'aborted') knowsAsk = null;
      else knowsError = classifyRpcError(thrown).copy;
    } finally {
      saving = false;
    }
    paint(knowsAsk !== null ? 'knows:keep' : back);
  };

  const cancelKnows = (): void => {
    const back = knowsAsk?.back ?? 'knows:heading';
    knowsAsk = null;
    knowsError = null;
    paint(back);
  };

  /** Part 3 — what it knows and reads, read; once read, a failure keeps what was read before. */
  /** D-410 part 5d, step 4c — which orders it works: every document offer no other automation names, or the one it
   *  names; and, while another works the same orders, that none of them does. Kept at once: it changes which orders
   *  become its cases, never what its AI may do in one. */
  const ordersBlock = (keyed: <T extends HTMLElement>(element: T, key: string) => T, locked: boolean): HTMLElement => {
    const block = node('div', 'ai-settings-block');
    block.setAttribute(AI_AUTOMATION_ORDERS_ATTR, dish_id);
    put(block, node('h4', undefined, W.ordersHeading), node('p', 'ai-settings-note', W.ordersLead));
    const named = settings?.paid_documents?.offer_id ?? '';
    const listed = Array.isArray(offers) ? offers : [];
    const label = node('label', 'ai-settings-field');
    const select = keyed(node('select'), 'orders:offer');
    select.setAttribute(AI_AUTOMATION_OFFER_ATTR, dish_id);
    select.setAttribute('aria-label', `${W.ordersPick}: ${options.called}`);
    select.disabled = locked;
    const option = (value: string, text: string): HTMLOptionElement => {
      const element = node('option', undefined, text);
      element.value = value;
      element.selected = value === named;
      return element;
    };
    put(select, option('', W.ordersEvery), ...listed.map((offer) => option(offer.offer_id, offer.display_name)));
    if (named !== '' && !listed.some((offer) => offer.offer_id === named)) {
      put(select, option(named, Array.isArray(offers) ? W.ordersGone : W.ordersKept));
    }
    select.addEventListener('change', () => { void keepOffer(select.value === '' ? undefined : select.value); });
    put(label, node('span', undefined, W.ordersPick), select);
    put(block, label);
    if (offers === 'reading') put(block, node('p', 'ai-settings-note', W.ordersReading));
    if (offers === 'unread') put(block, node('p', 'ai-settings-note', W.ordersUnread));
    const shared = options.shared?.() ?? [];
    sharedShown = JSON.stringify(shared);
    if (shared.length > 0) {
      const offer = named === '' ? undefined : listed.find((each) => each.offer_id === named)?.display_name ?? W.ordersKept.toLowerCase();
      const warning = node('p', 'ai-settings-shared', W.ordersShared(shared, offer));
      warning.setAttribute('role', 'note');
      warning.setAttribute(AI_AUTOMATION_ORDERS_SHARED_ATTR, dish_id);
      put(block, warning);
    }
    if (offersError !== null) {
      const problem = node('p', 'ai-settings-error', `${W.ordersFailed}: ${offersError}`);
      problem.setAttribute('role', 'alert');
      put(block, problem);
    }
    return block;
  };
  const keepOffer = async (offer_id: string | undefined): Promise<void> => {
    if (options.save === undefined || acting() || disposed) return;
    saving = true;
    offersError = null;
    paint();
    try {
      await options.save({ kind: 'paid-documents-offer', ...(offer_id !== undefined ? { offer_id } : {}) });
    } catch (thrown) {
      if (!disposed && (thrown as { code?: unknown } | null)?.code !== 'aborted') offersError = classifyRpcError(thrown).copy;
    } finally {
      saving = false;
    }
    paint('orders:offer');
  };
  /** Step 4c — the seller's document offers, as many as are not archived, by name. */
  const readOffers = (): void => {
    if (disposed || options.readOffers === undefined || options.works !== 'paid_documents') return;
    void options.readOffers().then(
      (all) => {
        offers = all.filter((offer) => offer.kind === 'document' && offer.state !== 'archived')
          .map((offer) => ({ offer_id: offer.offer_id, display_name: offer.display_name }))
          .sort((a, b) => a.display_name.localeCompare(b.display_name));
      },
      () => { if (!Array.isArray(offers)) offers = 'unread'; },
    ).finally(() => { if (!disposed) paint(); });
  };
  const readKnows = (): void => {
    // Step 4c — a paid-documents automation reads no notes: an order's case has none. Slice 12d — nor does a store order's.
    if (disposed || options.readKnowledge === undefined || knows === 'unavailable' || (options.works !== undefined && options.works !== 'comments' && options.works !== 'discord')) return;
    if (knowsReading) {
      knowsAgain = true;
      return;
    }
    knowsReading = true;
    void options.readKnowledge({ automation_id: dish_id }).then(
      (fresh) => { knows = fresh; },
      (thrown: unknown) => {
        // An older server says nothing of it; a failure says so, and keeps what was read before.
        if (classifyRpcError(thrown).code === 'unknown_method') knows = 'unavailable';
        else if (typeof knows !== 'object') knows = 'unread';
      },
    ).finally(() => {
      knowsReading = false;
      if (disposed) return;
      paint();
      if (knowsAgain) {
        knowsAgain = false;
        readKnows();
      }
    });
  };

  /** Part 2 — who it serves (§2): the new-sender floor, then each list with what is on it, a way to take each off, and
   *  a field to add one; and a change that lets its AI do more, said before it is kept. */
  const sendersBlock = (keyed: <T extends HTMLElement>(element: T, key: string) => T, locked: boolean): HTMLElement => {
    const S = AI_AUTOMATION_SENDER_WORDS;
    const block = node('div', 'ai-settings-block');
    put(block, node('h4', undefined, S.heading), node('p', 'ai-settings-note', S.lead));
    const button = (action: string, text: string, onClick: () => void, primary = false): HTMLButtonElement => {
      const element = node('button', `ai-settings-button${primary ? ' ai-settings-primary' : ''}`, text);
      element.type = 'button';
      element.setAttribute(AI_AUTOMATION_SENDER_ACTION_ATTR, action);
      keyed(element, `sender:${action}`);
      if (locked) element.setAttribute('aria-disabled', 'true');
      if (acting()) element.setAttribute('aria-busy', 'true');
      element.addEventListener('click', () => { if (!acting() && canChange()) onClick(); });
      return element;
    };
    // The floor, as it would be while a change to it waits on the owner's word.
    const pending = sendersAsk?.change.kind === 'new-sender-floor' ? sendersAsk.change.on : undefined;
    const floorOn = pending ?? settings?.new_sender_floor === true;
    const label = node('label', 'ai-settings-check');
    const floor = node('input');
    floor.type = 'checkbox';
    floor.checked = floorOn;
    floor.disabled = locked;
    floor.setAttribute(AI_AUTOMATION_SENDER_FLOOR_ATTR, '');
    keyed(floor, 'sender:floor');
    floor.addEventListener('change', () => { changeSenders({ kind: 'new-sender-floor', on: floor.checked }, 'sender:floor'); });
    put(label, floor, node('span', undefined, S.floor));
    put(block, label, node('p', 'ai-settings-note', floorOn ? S.floorOn : S.floorOff));
    for (const list of ['important', 'blocked'] as const) {
      const name = list === 'important' ? S.important : S.blocked;
      const entries = settings?.[list] ?? [];
      const box = node('div', 'ai-settings-list');
      box.setAttribute(AI_AUTOMATION_SENDER_LIST_ATTR, list);
      put(box, node('p', 'ai-settings-list-name', name), node('p', 'ai-settings-note', list === 'important' ? S.importantNote : S.blockedNote));
      if (entries.length === 0) {
        put(box, node('p', 'ai-settings-note', S.none));
      } else {
        const listed = node('ul', 'ai-settings-entries');
        for (const entry of entries) {
          const item = node('li');
          const remove = button(`remove:${list}:${entry}`, S.remove, () => {
            changeSenders({ kind: 'sender-list', list, entries: entries.filter((one) => one !== entry) }, `sender:add-input:${list}`);
          });
          remove.setAttribute('aria-label', `${S.remove} ${entry} from ${name.toLowerCase()}`);
          put(item, node('span', 'ai-settings-entry', entry), remove);
          put(listed, item);
        }
        put(box, listed);
      }
      const add = node('div', 'ai-settings-add');
      const input = node('input');
      input.type = 'text';
      input.value = typed[list];
      input.disabled = locked;
      input.setAttribute('autocomplete', 'off');
      input.setAttribute(AI_AUTOMATION_SENDER_ADD_ATTR, list);
      input.setAttribute('aria-label', `${S.add} to ${name.toLowerCase()}`);
      keyed(input, `sender:add-input:${list}`);
      /** Why the last one typed was not added, until the owner types again: taken off without a repaint, which would
       *  move their caret. */
      let problemShown: HTMLElement | undefined;
      input.addEventListener('input', () => {
        typed[list] = input.value;
        if (addError[list] === undefined) return;
        delete addError[list];
        problemShown?.remove();
      });
      input.addEventListener('keydown', (event) => {
        if ((event as KeyboardEvent).key !== 'Enter') return;
        event.preventDefault();
        addTo(list, input.value);
      });
      put(add, input, button(`add:${list}`, S.add, () => { addTo(list, input.value); }));
      put(box, add, node('p', 'ai-settings-note', S.addHint));
      const problem = addError[list];
      if (problem !== undefined) {
        problemShown = node('p', 'ai-settings-error', problem);
        problemShown.setAttribute('role', 'alert');
        put(box, problemShown);
      }
      put(block, box);
    }
    if (sendersAsk !== null) {
      const ask = node('div', 'ai-settings-confirm');
      ask.setAttribute('role', 'group');
      ask.setAttribute('aria-label', W.sendersAsk);
      const said = node('ul', 'ai-settings-loosened');
      for (const line of sendersAsk.said) put(said, node('li', undefined, line));
      const actions = node('div', 'ai-settings-actions');
      const asked = sendersAsk.change;
      put(actions, button('keep', saving ? W.saving : W.keep, () => { void keepSenders(asked); }, true),
        button('cancel', W.cancel, () => { cancelSenders(); }));
      put(ask, node('p', 'ai-settings-confirm-title', W.sendersAsk), said, actions);
      put(block, ask);
    }
    if (sendersError !== null) {
      const problem = node('p', 'ai-settings-error', `${W.sendersFailed}: ${sendersError}`);
      problem.setAttribute('role', 'alert');
      put(block, problem);
    }
    return block;
  };

  /** Part 2 — a change to who it serves: kept at once when it lets its AI do no more, else said first. */
  const changeSenders = (change: AiAutomationChange, back: string): void => {
    if (settings === undefined) return;
    sendersError = null;
    const said = aiAutomationSendersLoosened(settings, nextAiAutomation(settings, change) as unknown as DishAiAutomation);
    if (said.length === 0) {
      void keepSenders(change, back);
      return;
    }
    sendersAsk = { change, said, back };
    paint('sender:keep');
  };

  /** Part 2 — one typed into a list's field: an address or an @domain, added; one there already, nothing; anything
   *  else, said, and left as typed. Its field is disabled and its Add not pressed while anything is being kept. */
  const addTo = (list: AiAutomationSenderList, value: string): void => {
    if (settings === undefined) return;
    const entry = aiAutomationListEntry(value);
    const entries = settings[list] ?? [];
    typed[list] = value;
    if (entry === null) {
      addError[list] = AI_AUTOMATION_SENDER_WORDS.invalid;
    } else if (entries.includes(entry)) {
      typed[list] = '';
      delete addError[list];
    } else if (entries.length >= AI_AUTOMATION_LIST_MAX) {
      addError[list] = AI_AUTOMATION_SENDER_WORDS.full(AI_AUTOMATION_LIST_MAX);
    } else {
      delete addError[list];
      changeSenders({ kind: 'sender-list', list, entries: [...entries, entry] }, `sender:add-input:${list}`);
      return;
    }
    paint(`sender:add-input:${list}`);
  };

  const keepSenders = async (change: AiAutomationChange, back = sendersAsk?.back ?? 'sender:floor'): Promise<void> => {
    if (options.save === undefined || acting() || disposed) return;
    saving = true;
    sendersError = null;
    paint();
    try {
      await options.save(change);
      if (disposed) return;
      sendersAsk = null;
      if (change.kind === 'sender-list') typed[change.list] = '';
    } catch (thrown) {
      if (disposed) return;
      // Cancelled in Recued's warning before a change that lets its records start a recipe: nothing changed.
      if ((thrown as { code?: unknown } | null)?.code === 'aborted') sendersAsk = null;
      else sendersError = classifyRpcError(thrown).copy;
    } finally {
      saving = false;
    }
    paint(sendersAsk !== null ? 'sender:keep' : back);
  };

  const cancelSenders = (): void => {
    const back = sendersAsk?.back ?? 'sender:floor';
    sendersAsk = null;
    sendersError = null;
    paint(back);
  };

  /** D-410 slice 10, part 4 — its limits (§4; ruling 11): two fields, where they start (the owner's, else Recued's), what
   *  its history raised them to, and one person's backstop, which stays as it is. A raise is said first. */
  const limitsBlock = (keyed: <T extends HTMLElement>(element: T, key: string) => T, locked: boolean): HTMLElement => {
    const L = AI_AUTOMATION_LIMITS_WORDS;
    const block = node('div', 'ai-settings-block');
    block.setAttribute(AI_AUTOMATION_LIMITS_ATTR, '');
    put(block, node('h4', undefined, L.heading), node('p', 'ai-settings-note', L.lead));
    if (!aiAutomationAutoOn(settings)) put(block, node('p', 'ai-settings-note', L.rehearsal));
    const button = (action: string, text: string, onClick: () => void, primary = false): HTMLButtonElement => {
      const element = node('button', `ai-settings-button${primary ? ' ai-settings-primary' : ''}`, text);
      element.type = 'button';
      element.setAttribute(AI_AUTOMATION_LIMITS_ACTION_ATTR, action);
      keyed(element, `limits:${action}`);
      if (locked) element.setAttribute('aria-disabled', 'true');
      if (acting()) element.setAttribute('aria-busy', 'true');
      element.addEventListener('click', () => { if (!acting() && canChange()) onClick(); });
      return element;
    };
    const start = settings?.limits ?? AI_AUTOMATION_START_LIMITS;
    const fields = node('div', 'ai-settings-limits');
    /** Why the numbers were not kept, until the owner types again: taken off without a repaint, which would move their
     *  caret. */
    let invalidShown: HTMLElement | undefined;
    for (const which of ['per_hour', 'per_day'] as const) {
      const label = node('label', 'ai-settings-field');
      const input = node('input');
      input.type = 'text';
      input.setAttribute('inputmode', 'numeric');
      input.setAttribute('autocomplete', 'off');
      input.value = limitsTyped?.[which] ?? String(start[which]);
      input.disabled = locked;
      input.setAttribute(AI_AUTOMATION_LIMIT_FIELD_ATTR, which);
      keyed(input, `limits:${which}`);
      input.addEventListener('input', () => {
        const typed = limitsTyped ?? { per_hour: String(start.per_hour), per_day: String(start.per_day) };
        limitsTyped = { ...typed, [which]: input.value };
        if (!limitsInvalid) return;
        limitsInvalid = false;
        invalidShown?.remove();
      });
      input.addEventListener('keydown', (event) => {
        if ((event as KeyboardEvent).key !== 'Enter') return;
        event.preventDefault();
        saveLimits();
      });
      put(label, node('span', undefined, which === 'per_hour' ? L.perHour : L.perDay), input);
      put(fields, label);
    }
    put(block, fields);
    put(block, node('p', 'ai-settings-note', `${aiAutomationLimitsStartWords(settings ?? {})} ${L.rises}`));
    const raised = typeof history === 'object' ? aiAutomationLimitsRaisedWords(settings ?? {}, history) : undefined;
    const historySaid = history === 'reading' ? L.reading : history === 'unread' ? L.unread : raised;
    if (historySaid !== undefined) put(block, node('p', 'ai-settings-note', historySaid));
    put(block, node('p', 'ai-settings-note', L.person));
    if (limitsInvalid) {
      invalidShown = node('p', 'ai-settings-error', L.invalid);
      invalidShown.setAttribute('role', 'alert');
      put(block, invalidShown);
    }
    if (limitsAsk === null) {
      const actions = node('div', 'ai-settings-actions');
      put(actions, button('save', saving ? W.saving : L.save, () => { saveLimits(); }));
      if (settings?.limits !== undefined) put(actions, button('recued', L.useRecued, () => { changeLimits(undefined); }));
      put(block, actions);
    } else {
      const ask = node('div', 'ai-settings-confirm');
      ask.setAttribute('role', 'group');
      ask.setAttribute('aria-label', L.raises);
      const said = node('ul', 'ai-settings-loosened');
      for (const line of limitsAsk.said) put(said, node('li', undefined, line));
      const actions = node('div', 'ai-settings-actions');
      const asked = limitsAsk.limits;
      put(actions, button('keep', saving ? W.saving : W.keep, () => { void keepLimits(asked); }, true),
        button('cancel', W.cancel, () => { cancelLimits(); }));
      put(ask, node('p', 'ai-settings-confirm-title', L.raises), said, actions);
      put(block, ask);
    }
    if (limitsError !== null) {
      const problem = node('p', 'ai-settings-error', `${L.failed}: ${limitsError}`);
      problem.setAttribute('role', 'alert');
      put(block, problem);
    }
    return block;
  };

  /** D-410 slice 12d — a store-orders automation's own setting (ruling 31): the days after its payment an order not yet
   *  sent is told, and the total over which one ranks at least Important, each blank for none; Save, or Enter in any
   *  field. Which store it follows is its dish's, said last. */
  const storeOrdersBlock = (keyed: <T extends HTMLElement>(element: T, key: string) => T, locked: boolean): HTMLElement => {
    const block = node('div', 'ai-settings-block');
    block.setAttribute(AI_AUTOMATION_STORE_ORDERS_ATTR, '');
    put(block, node('h4', undefined, W.storeOrdersHeading), node('p', 'ai-settings-note', W.storeOrdersLead));
    const typed = storeTyped ?? storeOrdersTypedOf(settings?.store_orders);
    /** Why it was not kept, until the owner types again: taken off without a repaint, which would move their caret. */
    let invalidShown: HTMLElement | undefined;
    const field = (which: keyof StoreOrdersTyped, words: string, mode: string): HTMLElement => {
      const label = node('label', 'ai-settings-field');
      const input = node('input');
      input.type = 'text';
      input.setAttribute('inputmode', mode);
      input.setAttribute('autocomplete', 'off');
      input.value = typed[which];
      input.disabled = locked;
      input.setAttribute(AI_AUTOMATION_STORE_ORDERS_FIELD_ATTR, which);
      keyed(input, `store:${which}`);
      input.addEventListener('input', () => {
        storeTyped = { ...(storeTyped ?? storeOrdersTypedOf(settings?.store_orders)), [which]: input.value };
        if (storeInvalid === null) return;
        storeInvalid = null;
        invalidShown?.remove();
      });
      input.addEventListener('keydown', (event) => {
        const key = event as KeyboardEvent;
        if (key.key !== 'Enter' || key.isComposing === true) return;
        event.preventDefault();
        void saveStoreOrders();
      });
      put(label, node('span', undefined, words), input);
      return label;
    };
    const days = node('div', 'ai-settings-limits');
    put(days, field('days', W.storeOrdersDays, 'numeric'));
    // Its currency and amount, named together as the total they set.
    const over = node('div', 'ai-settings-limits');
    over.setAttribute('role', 'group');
    over.setAttribute('aria-label', W.storeOrdersOver);
    put(over, field('currency', W.storeOrdersCurrency, 'text'), field('amount', W.storeOrdersAmount, 'decimal'));
    put(block, days, node('p', 'ai-settings-note', W.storeOrdersDaysNote),
      node('p', 'ai-settings-note', W.storeOrdersOver), over, node('p', 'ai-settings-note', W.storeOrdersOverNote));
    if (storeInvalid !== null) {
      invalidShown = node('p', 'ai-settings-error', storeInvalid === 'days' ? W.storeOrdersInvalidDays : W.storeOrdersInvalidAmount);
      invalidShown.setAttribute('role', 'alert');
      put(block, invalidShown);
    }
    const actions = node('div', 'ai-settings-actions');
    const save = node('button', 'ai-settings-button', saving ? W.saving : W.storeOrdersSave);
    save.type = 'button';
    save.setAttribute(AI_AUTOMATION_STORE_ORDERS_SAVE_ATTR, '');
    keyed(save, 'store:save');
    if (locked) save.setAttribute('aria-disabled', 'true');
    if (acting()) save.setAttribute('aria-busy', 'true');
    save.addEventListener('click', () => { void saveStoreOrders(); });
    put(actions, save);
    put(block, actions);
    if (storeError !== null) {
      const problem = node('p', 'ai-settings-error', `${W.storeOrdersFailed}: ${storeError}`);
      problem.setAttribute('role', 'alert');
      put(block, problem);
    }
    put(block, node('p', 'ai-settings-note', W.storeOrdersStore));
    return block;
  };

  /** …saved as typed: what is not a setting is said, and the owner stays in the field they were in; the setting it has
   *  already changes nothing; another goes as one change, both fields together. */
  const saveStoreOrders = async (): Promise<void> => {
    if (settings === undefined || options.save === undefined || acting() || !canChange() || disposed) return;
    const read = readAiAutomationStoreOrdersTyped(storeTyped ?? storeOrdersTypedOf(settings.store_orders));
    storeError = null;
    if ('invalid' in read) {
      storeInvalid = read.invalid;
      paint();
      return;
    }
    storeInvalid = null;
    const kept = settings.store_orders;
    if (read.send_within_days === kept?.send_within_days
      && read.important_over?.currency === kept?.important_over?.currency
      && read.important_over?.amount === kept?.important_over?.amount) {
      storeTyped = null;
      paint();
      return;
    }
    // Its fields are shut while it saves, which drops the owner's focus: they are put back where they saved from.
    const back = host.contains(doc.activeElement) ? keyOf(doc.activeElement) ?? 'store:days' : null;
    saving = true;
    paint();
    try {
      await options.save({ kind: 'store-orders', ...read });
      if (disposed) return;
      storeTyped = null;
    } catch (thrown) {
      if (disposed) return;
      storeError = classifyRpcError(thrown).copy;
    } finally {
      saving = false;
    }
    paint(back);
  };

  /** D-410 slice 12e, its fifth part — an email automation's tenants' setting (rulings 32 and 34): whether it takes
   *  tenants' requests, the note naming both states; then, taking them, its contractors, a kind a row, each field blank
   *  for none; and its rent: off (as it starts) or on from a mailbox it reads, one that cannot be chosen saying why, with
   *  the day it falls due and the owner's currency; another automation that chases rent instead. Save, or Enter in any
   *  field. Rental Book not installed is said first: without it, nothing finds a tenant. */
  const tenantsBlock = (keyed: <T extends HTMLElement>(element: T, key: string) => T, locked: boolean): HTMLElement => {
    const block = node('div', 'ai-settings-block');
    block.setAttribute(AI_AUTOMATION_TENANTS_ATTR, '');
    put(block, node('h4', undefined, W.tenantsHeading), node('p', 'ai-settings-note', W.tenantsLead));
    const offers = typeof tenantOffers === 'object' ? tenantOffers : undefined;
    if (offers?.rental_book === 'not_installed') put(block, node('p', 'ai-settings-error', W.tenantsNoBook));
    else if (offers?.rental_book === 'not_ready') put(block, node('p', 'ai-settings-note', W.tenantsBookNotReady));
    const typed = tenantTyped ?? tenantRequestsTypedOf(settings?.tenant_requests);
    /** Why it was not kept, until the owner changes it: taken off without a repaint, which would move their caret. */
    let invalidShown: HTMLElement | undefined;
    const change = (next: (now: TenantRequestsTyped) => TenantRequestsTyped, repaint: boolean): void => {
      tenantTyped = next(tenantTyped ?? tenantRequestsTypedOf(settings?.tenant_requests));
      if (tenantInvalid !== null) {
        tenantInvalid = null;
        invalidShown?.remove();
      }
      if (repaint) paint();
    };
    const control = <T extends HTMLInputElement | HTMLSelectElement>(element: T, key: string): T => {
      element.disabled = locked;
      element.setAttribute(AI_AUTOMATION_TENANTS_FIELD_ATTR, key);
      return keyed(element, `tenant:${key}`);
    };
    const text = (key: string, words: string, value: string, type: 'text' | 'tel' | 'email', invalid: boolean,
      typedAs: (value: string) => (now: TenantRequestsTyped) => TenantRequestsTyped): HTMLElement => {
      const label = node('label', 'ai-settings-field');
      const input = control(node('input'), key);
      input.type = type;
      input.setAttribute('autocomplete', 'off');
      input.value = value;
      if (invalid) input.setAttribute('aria-invalid', 'true');
      input.addEventListener('input', () => { change(typedAs(input.value), false); });
      input.addEventListener('keydown', (event) => {
        const key = event as KeyboardEvent;
        if (key.key !== 'Enter' || key.isComposing === true) return;
        event.preventDefault();
        void saveTenants();
      });
      put(label, node('span', undefined, words), input);
      return label;
    };
    // Whether it takes tenants' requests: shown and hidden at once, kept on Save.
    const check = node('label', 'ai-settings-check');
    const box = control(node('input'), 'on');
    box.type = 'checkbox';
    box.checked = typed.on;
    box.addEventListener('change', () => { change((now) => ({ ...now, on: box.checked }), true); });
    put(check, box, node('span', undefined, AI_AUTOMATION_TENANT_WORDS.setting));
    put(block, check, node('p', 'ai-settings-note', AI_AUTOMATION_TENANT_WORDS.setting_note));
    const invalid = tenantInvalid;
    if (typed.on) {
      put(block, node('p', 'ai-settings-list-name', W.tenantsContractors), node('p', 'ai-settings-note', W.tenantsContractorsNote));
      // A kind a row, closed until the owner opens it, saying whom it names: most owners name a few. One whose field is
      // not one is opened, so what is said is in view. The rows sit in one list, a line between each.
      const rows = node('div', 'ai-settings-contractors');
      for (const kind of TENANT_REPAIR_KINDS) {
        const words = TENANT_REPAIR_KIND_WORDS[kind];
        const bad = invalid !== null && 'kind' in invalid && invalid.kind === kind ? invalid.field : undefined;
        const set = node('details', 'ai-settings-contractor');
        set.setAttribute(AI_AUTOMATION_TENANTS_KIND_ATTR, kind);
        set.open = tenantOpen.has(kind) || bad !== undefined;
        set.addEventListener('toggle', () => { if (set.open) tenantOpen.add(kind); else tenantOpen.delete(kind); });
        const summary = keyed(node('summary'), `tenant:kind:${kind}`);
        const whom = (name: string): string => ` · ${name.trim() !== '' ? name.trim() : W.tenantsNobody}`;
        const named = node('span', 'ai-settings-contractor-named', whom(typed.contractors[kind].name));
        put(summary, node('span', 'ai-settings-contractor-kind', `${words.charAt(0).toUpperCase()}${words.slice(1)}`), named);
        const fields = node('div', 'ai-settings-contractor-fields');
        for (const [field, label, type] of [
          ['name', W.tenantsName, 'text'], ['phone', W.tenantsPhone, 'tel'], ['email', W.tenantsEmail, 'email'],
        ] as const) {
          put(fields, text(`contractor:${kind}:${field}`, label, typed.contractors[kind][field], type, bad === field,
            (value) => (now) => {
              // Its row says the name as it is typed, without a redraw that would move the owner's caret.
              if (field === 'name') named.textContent = whom(value);
              return { ...now, contractors: { ...now.contractors, [kind]: { ...now.contractors[kind], [field]: value } } };
            }));
        }
        put(set, summary, fields);
        put(rows, set);
      }
      put(block, rows);
      // Its rent: off, or on from a mailbox it reads, as an invoice's reminders choose theirs.
      const rent = node('div', 'ai-settings-tenant-rent');
      const from = typed.rent_from;
      const boxes = offers?.mailboxes ?? [];
      const chosen = from === '' ? undefined : boxes.find((each) => each.slug === from);
      const choose = node('label', 'ai-settings-field');
      const select = control(node('select'), 'rent:from');
      const option = (value: string, words: string, selected: boolean, disabled: boolean): void => {
        const each = node('option', undefined, words);
        each.value = value;
        each.selected = selected;
        each.disabled = disabled;
        select.appendChild(each);
      };
      const P = AI_AUTOMATION_GETTING_PAID_WORDS;
      option('', P.off, from === '', false);
      for (const each of boxes) {
        option(each.slug, `${P.on_from(each.address)}${each.held !== undefined ? ` (${P.held_short[each.held]})` : ''}`,
          each.slug === from, each.held !== undefined && each.slug !== from);
      }
      // The one chosen, while the mailboxes are read or when they could not be: by its name, so the choice still says it.
      if (from !== '' && chosen === undefined) option(from, P.on_from(from), true, false);
      const usable = boxes.some((each) => each.held === undefined);
      // Off, it can be switched on only from a mailbox that may be chosen; on, it can always be switched off.
      if (from === '' && !usable) select.disabled = true;
      select.addEventListener('change', () => { change((now) => ({ ...now, rent_from: select.value }), true); });
      put(choose, node('span', undefined, W.tenantsRent), select);
      put(rent, choose);
      const warnings = [
        ...(offers !== undefined && from === '' && !usable ? [W.tenantsRentNoMailbox] : []),
        ...(chosen?.held !== undefined ? [W.tenantsRentHeld[chosen.held]] : []),
      ];
      const notes = [
        ...(tenantOffers === 'reading' ? [W.tenantsRentReading] : tenantOffers === 'unread' || tenantOffers === 'unavailable'
          ? [W.tenantsRentUnread] : []),
        // Said before rent is switched on here too: on, this one would remind nobody.
        ...(offers?.rent_chased_by !== undefined ? [W.tenantsRentChasedBy(options.automationName?.(offers.rent_chased_by))] : []),
      ];
      for (const words of warnings) put(rent, node('p', 'ai-settings-error', words));
      for (const words of notes) put(rent, node('p', 'ai-settings-note', words));
      put(rent, node('p', 'ai-settings-note', `${W.tenantsRentNote} ${W.tenantsRentFromNote}`));
      if (from !== '') {
        const due = node('label', 'ai-settings-field');
        const day = control(node('select'), 'rent:due_day');
        for (let each = 1; each <= TENANT_RENT_DUE_DAY_MAX; each += 1) {
          const item = node('option', undefined, W.tenantsDueDayOption(each));
          item.value = String(each);
          item.selected = String(each) === typed.due_day;
          day.appendChild(item);
        }
        day.addEventListener('change', () => { change((now) => ({ ...now, due_day: day.value }), false); });
        put(due, node('span', undefined, W.tenantsDueDay), day);
        put(rent, due, node('p', 'ai-settings-note', W.tenantsDueDayNote),
          text('rent:currency', W.tenantsCurrency, typed.currency, 'text', invalid?.field === 'currency',
            (value) => (now) => ({ ...now, currency: value })),
          node('p', 'ai-settings-note', W.tenantsCurrencyNote));
      }
      put(block, rent);
    }
    if (invalid !== null) {
      const kind = 'kind' in invalid ? TENANT_REPAIR_KIND_WORDS[invalid.kind] : '';
      invalidShown = node('p', 'ai-settings-error', invalid.field === 'name' ? W.tenantsInvalidName(kind)
        : invalid.field === 'phone' ? W.tenantsInvalidPhone(kind) : invalid.field === 'email' ? W.tenantsInvalidEmail(kind)
          : invalid.field === 'currency' ? W.tenantsInvalidCurrency : W.tenantsInvalidSetting);
      invalidShown.setAttribute('role', 'alert');
      put(block, invalidShown);
    }
    const actions = node('div', 'ai-settings-actions');
    const save = node('button', 'ai-settings-button', saving ? W.saving : W.tenantsSave);
    save.type = 'button';
    save.setAttribute(AI_AUTOMATION_TENANTS_SAVE_ATTR, '');
    keyed(save, 'tenant:save');
    if (locked) save.setAttribute('aria-disabled', 'true');
    if (acting()) save.setAttribute('aria-busy', 'true');
    save.addEventListener('click', () => { void saveTenants(); });
    put(actions, save);
    put(block, actions);
    if (tenantError !== null) {
      const problem = node('p', 'ai-settings-error', `${W.tenantsFailed}: ${tenantError}`);
      problem.setAttribute('role', 'alert');
      put(block, problem);
    }
    return block;
  };

  /** …saved as typed: what is not a setting is said, and the owner stays where they were; the setting it has already
   *  changes nothing; another goes whole, as one change. */
  const saveTenants = async (): Promise<void> => {
    if (settings === undefined || options.save === undefined || acting() || !canChange() || disposed) return;
    const read = readAiAutomationTenantRequestsTyped(tenantTyped ?? tenantRequestsTypedOf(settings.tenant_requests));
    tenantError = null;
    if ('invalid' in read) {
      tenantInvalid = read.invalid;
      paint();
      return;
    }
    tenantInvalid = null;
    if (sameTenantRequests(read.setting, settings.tenant_requests)) {
      tenantTyped = null;
      paint();
      return;
    }
    // Its fields are shut while it saves, which drops the owner's focus: they are put back where they saved from.
    const back = host.contains(doc.activeElement) ? keyOf(doc.activeElement) ?? 'tenant:save' : null;
    saving = true;
    paint();
    try {
      await options.save({ kind: 'tenant-requests', setting: read.setting });
      if (disposed) return;
      tenantTyped = null;
    } catch (thrown) {
      if (disposed) return;
      tenantError = classifyRpcError(thrown).copy;
    } finally {
      saving = false;
    }
    paint(back);
  };

  /** …and what its setting offers, read when the panel opens, again when it is opened again or the setting changes. An
   *  older server says nothing of it; a failure says so, and keeps what was read before. */
  const readTenantOffers = (): void => {
    const reader = options.readTenantOffers;
    if (disposed || reader === undefined || tenantOffers === 'unavailable') return;
    if (tenantOffersReading) {
      tenantOffersAgain = true;
      return;
    }
    tenantOffersReading = true;
    void reader({ automation_id: dish_id }).then(
      (fresh) => { tenantOffers = fresh; },
      (thrown: unknown) => {
        if (classifyRpcError(thrown).code === 'unknown_method') tenantOffers = 'unavailable';
        else if (typeof tenantOffers !== 'object') tenantOffers = 'unread';
      },
    ).finally(() => {
      tenantOffersReading = false;
      if (disposed) return;
      paint();
      if (tenantOffersAgain) {
        tenantOffersAgain = false;
        readTenantOffers();
      }
    });
  };

  /** Part 4 — the limits typed: numbers it cannot keep are said; the ones it starts from already change nothing
   *  (Recued's typed as they are stay Recued's); others go as any change to its limits does. */
  const saveLimits = (): void => {
    if (settings === undefined) return;
    const start = settings.limits ?? AI_AUTOMATION_START_LIMITS;
    const typed = limitsTyped ?? { per_hour: String(start.per_hour), per_day: String(start.per_day) };
    const limits = aiAutomationLimitsTyped(typed.per_hour, typed.per_day);
    limitsError = null;
    // Not kept: the owner stays where they were, in the field they pressed Enter in to put it right, or on Save.
    if (limits === null) {
      limitsInvalid = true;
      paint();
      return;
    }
    limitsInvalid = false;
    if (limits.per_hour === start.per_hour && limits.per_day === start.per_day) {
      limitsTyped = null;
      paint();
      return;
    }
    changeLimits(limits);
  };

  /** Part 4 — a change to its limits (none: Recued's): kept at once unless either limit it acts within rises, as its
   *  history has them, which is said first. */
  const changeLimits = (limits: AiAutomationLimits | undefined): void => {
    if (settings === undefined) return;
    limitsError = null;
    const said = aiAutomationLimitsLoosened(settings, limits === undefined ? {} : { limits },
      typeof history === 'object' ? history : undefined);
    if (said.length === 0) {
      void keepLimits(limits);
      return;
    }
    limitsAsk = { limits, said };
    paint('limits:keep');
  };

  const keepLimits = async (limits: AiAutomationLimits | undefined): Promise<void> => {
    if (options.save === undefined || acting() || disposed) return;
    saving = true;
    limitsError = null;
    paint();
    try {
      await options.save({ kind: 'limits', limits });
      if (disposed) return;
      limitsAsk = null;
      limitsTyped = null;
    } catch (thrown) {
      if (disposed) return;
      // Cancelled in Recued's warning before a change that lets its records start a recipe: nothing changed.
      if ((thrown as { code?: unknown } | null)?.code === 'aborted') limitsAsk = null;
      else limitsError = classifyRpcError(thrown).copy;
    } finally {
      saving = false;
    }
    paint(limitsAsk !== null ? 'limits:keep' : 'limits:per_hour');
  };

  const cancelLimits = (): void => {
    limitsAsk = null;
    limitsError = null;
    paint('limits:save');
  };

  /** D-410 slice 10, part 4 — its AI line (§5; ruling 9, Q10): the line its replies end with, in a field, and whose
   *  words it is (Recued's, the owner's own, or none); Use Recued's words, and Turn it off or on. Turning it off says
   *  first that the EU requires it; anything else is kept at once. */
  const aiLineBlock = (keyed: <T extends HTMLElement>(element: T, key: string) => T, locked: boolean): HTMLElement => {
    const A = AI_AUTOMATION_AI_LINE_WORDS;
    const block = node('div', 'ai-settings-block');
    block.setAttribute(AI_AUTOMATION_AI_LINE_ATTR, '');
    put(block, node('h4', undefined, A.heading), node('p', 'ai-settings-note', A.lead));
    const button = (action: string, text: string, onClick: () => void, primary = false): HTMLButtonElement => {
      const element = node('button', `ai-settings-button${primary ? ' ai-settings-primary' : ''}`, text);
      element.type = 'button';
      element.setAttribute(AI_AUTOMATION_AI_LINE_ACTION_ATTR, action);
      keyed(element, `line:${action}`);
      if (locked) element.setAttribute('aria-disabled', 'true');
      if (acting()) element.setAttribute('aria-busy', 'true');
      element.addEventListener('click', () => { if (!acting() && canChange()) onClick(); });
      return element;
    };
    const line = aiAutomationAiLine(settings ?? {});
    const whose: 'recued' | 'own' | 'off' = line === undefined ? 'off' : settings?.voice?.ai_line === undefined ? 'recued' : 'own';
    const wrap = node('div', 'ai-settings-line');
    const input = node('input');
    input.type = 'text';
    input.setAttribute('maxlength', String(AI_AUTOMATION_AI_LINE_MAX));
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('aria-label', `${A.heading}: ${options.called}`);
    input.value = lineTyped ?? line ?? '';
    input.disabled = locked;
    input.setAttribute(AI_AUTOMATION_AI_LINE_FIELD_ATTR, '');
    keyed(input, 'line:field');
    let longShown: HTMLElement | undefined;
    input.addEventListener('input', () => {
      lineTyped = input.value;
      if (!lineLong) return;
      lineLong = false;
      longShown?.remove();
    });
    input.addEventListener('keydown', (event) => {
      if ((event as KeyboardEvent).key !== 'Enter') return;
      event.preventDefault();
      saveLine();
    });
    put(wrap, input);
    put(block, wrap, node('p', 'ai-settings-note', whose === 'off' ? A.off : whose === 'own' ? A.own : A.recued));
    if (lineLong) {
      longShown = node('p', 'ai-settings-error', A.long);
      longShown.setAttribute('role', 'alert');
      put(block, longShown);
    }
    if (!lineAsk) {
      const actions = node('div', 'ai-settings-actions');
      put(actions, button('save', saving ? W.saving : A.save, () => { saveLine(); }));
      if (whose === 'own') put(actions, button('recued', A.useRecued, () => { void keepLine(undefined); }));
      put(actions, whose === 'off'
        ? button('on', A.turnOn, () => { void keepLine(undefined); })
        : button('off', A.turnOff, () => { askLineOff(); }));
      put(block, actions);
    } else {
      const ask = node('div', 'ai-settings-confirm');
      ask.setAttribute('role', 'group');
      ask.setAttribute('aria-label', A.offAsk);
      const actions = node('div', 'ai-settings-actions');
      put(actions, button('keep', saving ? W.saving : A.turnOff, () => { void keepLine(''); }, true),
        button('cancel', A.offCancel, () => { cancelLineOff(); }));
      put(ask, node('p', 'ai-settings-confirm-title', A.offAsk), node('p', 'ai-settings-note', A.offWhy), actions);
      put(block, ask);
    }
    if (lineError !== null) {
      const problem = node('p', 'ai-settings-error', `${A.failed}: ${lineError}`);
      problem.setAttribute('role', 'alert');
      put(block, problem);
    }
    return block;
  };

  /** Part 4 — the AI line typed: too long is said; the line its replies carry already changes nothing; nothing typed is
   *  turning it off, asked first; anything else is kept at once. */
  const saveLine = (): void => {
    if (settings === undefined) return;
    lineError = null;
    const typed = lineTyped ?? aiAutomationAiLine(settings) ?? '';
    if (typed.trim().length > AI_AUTOMATION_AI_LINE_MAX) {
      lineLong = true;
      paint('line:field');
      return;
    }
    lineLong = false;
    const next = aiAutomationAiLineTyped(settings, typed);
    if (next === null) {
      lineTyped = null;
      paint('line:field');
      return;
    }
    if (next === '') {
      askLineOff();
      return;
    }
    void keepLine(next);
  };

  const askLineOff = (): void => {
    lineAsk = true;
    lineError = null;
    paint('line:keep');
  };

  const cancelLineOff = (): void => {
    lineAsk = false;
    lineError = null;
    paint('line:off');
  };

  const keepLine = async (line: string | undefined): Promise<void> => {
    if (options.save === undefined || acting() || disposed) return;
    saving = true;
    lineError = null;
    paint();
    try {
      await options.save({ kind: 'ai-line', line });
      if (disposed) return;
      lineAsk = false;
      lineTyped = null;
    } catch (thrown) {
      if (disposed) return;
      // Cancelled in Recued's warning before a change that lets its records start a recipe: nothing changed.
      if ((thrown as { code?: unknown } | null)?.code === 'aborted') lineAsk = false;
      else lineError = classifyRpcError(thrown).copy;
    } finally {
      saving = false;
    }
    paint(lineAsk ? 'line:keep' : 'line:field');
  };

  /** D-410 slice 10, part 4 — when its Notify first cells tell the owner (§4.1; ruling 9), shown while its grid has one:
   *  each cell's timing, chosen as Custom's cells are (Save the timings, or Cancel), what each timing does, and the short
   *  wait's minutes while a cell uses it. Both are kept at once: they change when it acts, never what. Null: its grid has
   *  no Notify first cell. */
  const notifyFirstBlock = (
    keyed: <T extends HTMLElement>(element: T, key: string) => T, locked: boolean,
  ): HTMLElement | null => {
    const N = AI_AUTOMATION_NOTIFY_FIRST_WORDS;
    const grid = kept();
    const cells = aiAutomationNotifyFirstCells(grid);
    if (cells.length === 0) return null;
    const block = node('div', 'ai-settings-block');
    block.setAttribute(AI_AUTOMATION_NOTIFY_FIRST_ATTR, '');
    put(block, node('h4', undefined, N.heading), node('p', 'ai-settings-note', N.lead));
    if (!aiAutomationAutoOn(settings)) put(block, node('p', 'ai-settings-note', N.rehearsal));
    const button = (action: string, text: string, onClick: () => void, primary = false): HTMLButtonElement => {
      const element = node('button', `ai-settings-button${primary ? ' ai-settings-primary' : ''}`, text);
      element.type = 'button';
      element.setAttribute(AI_AUTOMATION_NOTIFY_ACTION_ATTR, action);
      keyed(element, `notify:${action}`);
      if (locked) element.setAttribute('aria-disabled', 'true');
      if (acting()) element.setAttribute('aria-busy', 'true');
      element.addEventListener('click', () => { if (!acting() && canChange()) onClick(); });
      return element;
    };
    const chosen = (key: GridCellKey, timing: NotifyFirstTiming): NotifyFirstTiming => timingsDraft?.[key] ?? timing;
    const list = node('div', 'ai-settings-timings');
    for (const cell of cells) {
      const label = node('label', `ai-settings-field${chosen(cell.key, cell.timing) !== cell.timing ? ' ai-settings-changed' : ''}`);
      const select = node('select');
      select.setAttribute(AI_AUTOMATION_NOTIFY_TIMING_ATTR, cell.key);
      keyed(select, `notify:timing:${cell.key}`);
      select.disabled = locked;
      for (const timing of NOTIFY_FIRST_TIMINGS) {
        const option = node('option', undefined, AI_AUTOMATION_NOTIFY_FIRST_TIMING_WORDS[timing].name);
        option.value = timing;
        option.selected = timing === chosen(cell.key, cell.timing);
        put(select, option);
      }
      select.addEventListener('change', () => { setTiming(cell.key, select.value as NotifyFirstTiming); });
      put(label, node('span', undefined, aiAutomationGridCellWords(cell.incident, cell.action)), select);
      put(list, label);
    }
    put(block, list);
    const words = node('ul', 'ai-settings-timing-words');
    for (const timing of NOTIFY_FIRST_TIMINGS) {
      const item = node('li');
      put(item, node('strong', undefined, AI_AUTOMATION_NOTIFY_FIRST_TIMING_WORDS[timing].name),
        node('span', undefined, `: ${AI_AUTOMATION_NOTIFY_FIRST_TIMING_WORDS[timing].does}`));
      put(words, item);
    }
    put(block, words);
    const used = new Set(cells.map((cell) => chosen(cell.key, cell.timing)));
    // Step 4c-2b — each message its timings wait for as the server has it, a line each; not read, the rule they follow.
    const D = AI_AUTOMATION_DAY_MESSAGE_WORDS;
    const read = messages;
    const waitedFor = aiAutomationDayMessagesUsed(used);
    const ask = messageAskShown();
    /** Turning messages on, said first: what else each brings; then Turn it on, or Turn it on and save, and Cancel. */
    const askBlock = (shownAsk: MessageAsk, state: AiAutomationDayMessages): HTMLElement => {
      const confirm = node('div', 'ai-settings-confirm');
      const lead = shownAsk.save ? D.chosenOff(shownAsk.timings) : D.turnOn(shownAsk.timings[0]!);
      confirm.setAttribute('role', 'group');
      confirm.setAttribute('aria-label', lead);
      if (shownAsk.save) put(confirm, node('p', 'ai-settings-confirm-title', lead));
      for (const timing of shownAsk.timings) {
        put(confirm, node('p', 'ai-settings-message-brings', aiAutomationDayMessageBringsWords(timing, state[timing]!)));
      }
      const actions = node('div', 'ai-settings-actions');
      put(actions,
        button('turn-on-keep', saving ? W.saving : shownAsk.save ? D.keepAndSave(shownAsk.timings.length) : D.keep,
          () => { void turnOnMessages(shownAsk); }, true),
        button('turn-on-cancel', W.cancel, () => { cancelTurnOn(); }));
      put(confirm, actions);
      // One that could not be turned on, said under the ask that stays for it.
      if (messageError !== null) {
        const problem = node('p', 'ai-settings-error', messageError);
        problem.setAttribute('role', 'alert');
        put(confirm, problem);
      }
      return confirm;
    };
    if (waitedFor.length > 0) {
      if (typeof read === 'object' && waitedFor.every((timing) => read[timing] !== null)) {
        for (const timing of waitedFor) {
          const message = read[timing]!;
          const line = node('div', 'ai-settings-message');
          line.setAttribute(AI_AUTOMATION_NOTIFY_MESSAGE_ATTR, timing);
          const said = node('p', 'ai-settings-note', aiAutomationDayMessageStateWords(timing, message));
          said.tabIndex = -1;
          keyed(said, `notify:message:${timing}`);
          put(line, said);
          if (message.on && !message.reaches) {
            const where = node('a', undefined, D.where);
            where.href = D.whereHref;
            keyed(where, `notify:where:${timing}`);
            put(line, where);
          } else if (!message.on && ask === null && options.turnOnMessage !== undefined && canChange()) {
            put(line, button(`turn-on:${timing}`, D.turnOn(timing), () => { askTurnOn(timing); }));
          }
          put(block, line);
          if (ask !== null && !ask.save && ask.timings[0] === timing) put(block, askBlock(ask, read));
        }
      } else {
        put(block, node('p', 'ai-settings-note', N.messages));
        if (read === 'unread') put(block, node('p', 'ai-settings-note', D.unread));
      }
    }
    if (ask !== null && ask.save && typeof read === 'object') {
      put(block, askBlock(ask, read));
    } else if (timingsDraft !== null && ask === null) {
      const actions = node('div', 'ai-settings-actions');
      put(actions, button('save', saving ? W.saving : N.save, () => { saveTimings(); }, true),
        button('cancel', W.cancel, () => { cancelTimings(); }));
      put(block, actions);
    }
    if (used.has('short_wait')) {
      const label = node('label', 'ai-settings-field ai-settings-wait');
      const input = node('input');
      input.type = 'text';
      input.setAttribute('inputmode', 'numeric');
      input.setAttribute('autocomplete', 'off');
      input.value = waitTyped ?? String(notifyFirstWaitMinutes(grid));
      input.disabled = locked;
      input.setAttribute(AI_AUTOMATION_NOTIFY_WAIT_ATTR, '');
      keyed(input, 'notify:wait');
      /** Why the minutes were not kept, until the owner types again: taken off without a repaint, which would move their
       *  caret. */
      let invalidShown: HTMLElement | undefined;
      input.addEventListener('input', () => {
        waitTyped = input.value;
        if (!waitInvalid) return;
        waitInvalid = false;
        invalidShown?.remove();
      });
      input.addEventListener('keydown', (event) => {
        if ((event as KeyboardEvent).key !== 'Enter') return;
        event.preventDefault();
        saveWait();
      });
      put(label, node('span', undefined, N.wait), input);
      put(block, label, node('p', 'ai-settings-note', `${aiAutomationNotifyFirstWaitWords(grid)} ${N.waitRange}`));
      if (waitInvalid) {
        invalidShown = node('p', 'ai-settings-error', N.invalid);
        invalidShown.setAttribute('role', 'alert');
        put(block, invalidShown);
      }
      const actions = node('div', 'ai-settings-actions');
      put(actions, button('save-wait', saving ? W.saving : N.saveWait, () => { saveWait(); }));
      if (grid.notify_first?.wait_minutes !== undefined) {
        put(actions, button('recued', N.useRecued, () => { void keepNotifyFirst('wait', null); }));
      }
      put(block, actions);
    }
    if (notifyError !== null) {
      const problem = node('p', 'ai-settings-error', `${N.failed}: ${notifyError}`);
      problem.setAttribute('role', 'alert');
      put(block, problem);
    }
    return block;
  };

  /** Part 4 — a cell's timing chosen: held with the others chosen until Save the timings; chosen back to its own, it is
   *  not held. */
  const setTiming = (key: GridCellKey, timing: NotifyFirstTiming): void => {
    const cell = aiAutomationNotifyFirstCells(kept()).find((one) => one.key === key);
    if (cell === undefined) return;
    const { [key]: _was, ...others } = timingsDraft ?? {};
    const next: Partial<Record<GridCellKey, NotifyFirstTiming>> = timing === cell.timing ? others : { ...others, [key]: timing };
    timingsDraft = Object.keys(next).length === 0 ? null : next;
    notifyError = null;
    // Step 4c-2b — turning messages on was asked about the timings as they were.
    messageAsk = null;
    messageError = null;
    paint(`notify:timing:${key}`);
  };

  const cancelTimings = (): void => {
    timingsDraft = null;
    notifyError = null;
    paint('notify:cancel');
  };

  /** Part 4 — a timing chosen and not kept goes once its cell is no longer Notify first, or once its cell is kept so. */
  const pruneTimings = (): void => {
    if (timingsDraft === null) return;
    const cells = new Map(aiAutomationNotifyFirstCells(kept()).map((cell) => [cell.key, cell.timing]));
    const left = Object.fromEntries(Object.entries(timingsDraft)
      .filter(([key, timing]) => cells.has(key as GridCellKey) && cells.get(key as GridCellKey) !== timing));
    timingsDraft = Object.keys(left).length === 0 ? null : left as Partial<Record<GridCellKey, NotifyFirstTiming>>;
  };

  /** Part 4 — the short wait typed: minutes it cannot keep are said; the minutes it has already change nothing (Recued's
   *  typed as they are stay Recued's); others are kept at once. Not kept, the owner stays where they were, as with its
   *  limits. */
  const saveWait = (): void => {
    if (settings === undefined) return;
    notifyError = null;
    const has = notifyFirstWaitMinutes(kept());
    const minutes = aiAutomationNotifyFirstWaitTyped(waitTyped ?? String(has));
    if (minutes === null) {
      waitInvalid = true;
      paint();
      return;
    }
    waitInvalid = false;
    if (minutes === has) {
      waitTyped = null;
      paint();
      return;
    }
    void keepNotifyFirst('wait', minutes);
  };

  /** Part 4 — its Notify first settings kept, through `dishes.update` as the rest of its settings: the timings chosen, or
   *  the wait (null: Recued's), each with the other as it is. */
  const keepNotifyFirst = async (part: 'timings' | 'wait', minutes: number | null = null): Promise<void> => {
    if (options.save === undefined || acting() || disposed || settings === undefined) return;
    const notify_first = part === 'timings'
      ? aiAutomationNotifyFirstWith(kept(), { timings: timingsDraft ?? {} })
      : aiAutomationNotifyFirstWith(kept(), { wait_minutes: minutes });
    saving = true;
    notifyError = null;
    paint();
    try {
      await options.save({ kind: 'notify-first', notify_first });
      if (disposed) return;
      if (part === 'timings') timingsDraft = null;
      else waitTyped = null;
    } catch (thrown) {
      if (disposed) return;
      // Cancelled in Recued's warning before a change that lets its records start a recipe: nothing changed.
      if ((thrown as { code?: unknown } | null)?.code !== 'aborted') notifyError = classifyRpcError(thrown).copy;
    } finally {
      saving = false;
    }
    paint(part === 'timings' ? 'notify:save' : 'notify:wait');
  };

  /** Step 4c-2b — turning messages on, as asked, for those whose state is read: none left, none is asked. */
  const messageAskShown = (): MessageAsk | null => {
    const read = messages;
    if (messageAsk === null || typeof read !== 'object') return null;
    const timings = messageAsk.timings.filter((timing) => read[timing] !== null);
    return timings.length === 0 ? null : { timings, save: messageAsk.save };
  };

  /** Step 4c-2b — Save the timings: the chosen timings that wait for a message that is off turn it on, said first
   *  (§4.1); otherwise, or where whether it is on cannot be read, they are kept at once. */
  const saveTimings = (): void => {
    const read = messages;
    const chosenTimings = Object.values(timingsDraft ?? {}).filter((timing): timing is NotifyFirstTiming => timing !== undefined);
    const off = typeof read !== 'object' || options.turnOnMessage === undefined ? []
      : aiAutomationDayMessagesUsed(chosenTimings).filter((timing) => read[timing]?.on === false);
    if (off.length === 0) {
      void keepNotifyFirst('timings');
      return;
    }
    messageAsk = { timings: off, save: true };
    notifyError = null;
    messageError = null;
    paint('notify:turn-on-keep');
  };

  /** Step 4c-2b — a message's Turn on: what else it brings, said first. */
  const askTurnOn = (timing: AiAutomationDayMessageTiming): void => {
    messageAsk = { timings: [timing], save: false };
    messageError = null;
    paint('notify:turn-on-keep');
  };

  const cancelTurnOn = (): void => {
    const was = messageAsk;
    messageAsk = null;
    messageError = null;
    paint(was !== null && !was.save ? `notify:turn-on:${was.timings[0]!}` : 'notify:save');
  };

  /** Step 4c-2b — a message turned on here is on, whatever an older read says: a read begun before it is out of date. */
  const markOn = (timing: AiAutomationDayMessageTiming): void => {
    messageReads += 1;
    const read = messages;
    const message = typeof read === 'object' ? read[timing] : null;
    if (typeof read === 'object' && message !== null) messages = { ...read, [timing]: { ...message, on: true } };
  };

  /** Step 4c-2b — the messages asked about turned on (§4.1), one at a time, as Today's settings turn each on; one already
   *  on is not written again. Then, for Save the timings, the timings, as `keepNotifyFirst` keeps them; then each
   *  message read again, before anything else can be asked. One that could not be turned on is said, the timings are
   *  not kept, and the ask stays for those still off. */
  const turnOnMessages = async (ask: MessageAsk): Promise<void> => {
    const turnOn = options.turnOnMessage;
    if (turnOn === undefined || acting() || disposed || settings === undefined) return;
    saving = true;
    notifyError = null;
    messageError = null;
    paint();
    let failing: AiAutomationDayMessageTiming | null = null;
    const turned: AiAutomationDayMessageTiming[] = [];
    try {
      for (const timing of ask.timings) {
        const read = messages;
        if (typeof read !== 'object' || read[timing]?.on !== true) {
          failing = timing;
          await turnOn(timing);
          failing = null;
          markOn(timing);
        }
        turned.push(timing);
      }
      if (ask.save && options.save !== undefined) {
        await options.save({ kind: 'notify-first', notify_first: aiAutomationNotifyFirstWith(kept(), { timings: timingsDraft ?? {} }) });
        if (!disposed) timingsDraft = null;
      }
    } catch (thrown) {
      if (!disposed) {
        if (failing !== null) messageError = `${AI_AUTOMATION_DAY_MESSAGE_WORDS.failed(failing)}: ${classifyRpcError(thrown).copy}`;
        // Cancelled in Recued's warning before a change that lets its records start a recipe: nothing changed.
        else if ((thrown as { code?: unknown } | null)?.code !== 'aborted') notifyError = classifyRpcError(thrown).copy;
      }
    }
    await readMessages();
    saving = false;
    if (disposed) return;
    const left = ask.timings.filter((timing) => !turned.includes(timing));
    messageAsk = failing !== null && left.length > 0 ? { timings: left, save: ask.save } : null;
    paint(failing !== null ? 'notify:turn-on-keep'
      : ask.save && timingsDraft !== null ? 'notify:save' : `notify:message:${ask.timings[0]!}`);
  };

  /** A choice of the grid: a preset that only tightens is kept at once; one that loosens a cell asks first. Custom
   *  starts from the cells it has. */
  const choose = (choice: AiAutomationGridChoice): void => {
    reviewing = undefined;
    error = null;
    if (choice === 'custom') {
      const now = kept();
      draft = now.preset === 'custom' ? null : { preset: 'custom', cells: gridCells(now) };
      confirming = false;
      paint(`choice:custom`);
      return;
    }
    const next: AiAutomationGrid = { preset: choice };
    if (sameGrid(next, kept())) {
      draft = null;
      confirming = false;
      paint();
      return;
    }
    draft = next;
    if (aiAutomationGridLoosened(kept(), next).length === 0) {
      void keep(next);
      return;
    }
    confirming = true;
    paint('action:keep');
  };

  const setCell = (incident: IncidentRank, action: ActionRank, cell: GridCell): void => {
    reviewing = undefined;
    const base = draft ?? kept();
    const next: AiAutomationGrid = { preset: 'custom', cells: withCell(gridCells(base), incident, action, cell) };
    draft = sameGrid(next, kept()) ? null : next;
    confirming = false;
    error = null;
    paint();
  };

  const saveOrConfirm = (): void => {
    if (draft === null) return;
    reviewing = undefined;
    if (aiAutomationGridLoosened(kept(), draft).length === 0) {
      void keep(draft);
      return;
    }
    confirming = true;
    paint('action:keep');
  };

  const cancel = (): void => {
    reviewing = undefined;
    draft = null;
    confirming = false;
    error = null;
    paint(`choice:${kept().preset}`);
  };

  const keep = async (grid: AiAutomationGrid): Promise<void> => {
    if (options.save === undefined || acting() || disposed) return;
    saving = true;
    error = null;
    paint();
    try {
      await options.save({ kind: 'grid', grid });
      if (disposed) return;
      draft = null;
      confirming = false;
    } catch (thrown) {
      if (disposed) return;
      // Cancelled in Recued's warning before a change that lets its records start a recipe: nothing changed.
      if ((thrown as { code?: unknown } | null)?.code === 'aborted') {
        draft = null;
        confirming = false;
      } else {
        error = classifyRpcError(thrown).copy;
      }
    } finally {
      saving = false;
    }
    paint(confirming ? 'action:keep' : `choice:${shown().preset}`);
  };

  const read = (): void => {
    if (disposed || options.readPresets === undefined || counts === 'unavailable') return;
    if (reading) {
      readAgain = true;
      return;
    }
    reading = true;
    void options.readPresets({ automation_id: dish_id }).then(
      (fresh) => { counts = fresh; },
      (thrown: unknown) => {
        const classified = classifyRpcError(thrown);
        // An older server says nothing of it; a failure says so, and keeps what was read before.
        if (classified.code === 'unknown_method') counts = 'unavailable';
        else if (typeof counts !== 'object') counts = 'unread';
      },
    ).finally(() => {
      reading = false;
      if (disposed) return;
      paint();
      if (readAgain) {
        readAgain = false;
        read();
      }
    });
  };

  /** D-410 slice 10, part 4 — its busiest hour and day, read again as its cases change, as what each preset would have
   *  done is: an older server says nothing of them, and a failure keeps what was read before. */
  const readHistory = (): void => {
    if (disposed || options.readLimitsHistory === undefined || history === 'unavailable') return;
    if (historyReading) {
      historyAgain = true;
      return;
    }
    historyReading = true;
    void options.readLimitsHistory({ automation_id: dish_id }).then(
      (fresh) => { history = fresh; },
      (thrown: unknown) => {
        if (classifyRpcError(thrown).code === 'unknown_method') history = 'unavailable';
        else if (typeof history !== 'object') history = 'unread';
      },
    ).finally(() => {
      historyReading = false;
      if (disposed) return;
      paint();
      if (historyAgain) {
        historyAgain = false;
        readHistory();
      }
    });
  };

  /** Step 4c-2b — the messages its timings wait for, read as the page opens and after one is turned on: an older server
   *  says nothing of them, and a failure keeps what was read before. The last read begun is the one kept. */
  const readMessages = async (): Promise<void> => {
    const reader = options.readMessages;
    if (disposed || reader === undefined || messages === 'unavailable') return;
    messageReads += 1;
    const begun = messageReads;
    try {
      const fresh = await reader();
      if (begun === messageReads) messages = fresh;
    } catch (thrown) {
      if (begun !== messageReads) return;
      if (classifyRpcError(thrown).code === 'unknown_method') messages = 'unavailable';
      else if (typeof messages !== 'object') messages = 'unread';
    }
  };
  const readMessagesShown = (): void => { void readMessages().then(() => { if (!disposed) paint(); }); };

  paint();
  read();
  readHistory();
  readKnows();
  readOffers();
  readMessagesShown();
  readTenantOffers();

  return {
    dish_id,
    host,
    update(next) {
      // Step 4c — and whom it shares its orders with, which another dish's change moves.
      if (JSON.stringify(next) === JSON.stringify(settings) && JSON.stringify(options.shared?.() ?? []) === sharedShown) return;
      if (JSON.stringify(next?.grid) !== JSON.stringify(settings?.grid)) reviewing = undefined;
      const notesBefore = JSON.stringify(settings?.knowledge?.memory_ids ?? []);
      const tenantsBefore = JSON.stringify(settings?.tenant_requests ?? null);
      const timingsBefore = JSON.stringify(timingsDraft);
      settings = next;
      // Slice 10, part 4 — a timing chosen here and not kept holds only while its cell is Notify first and not so kept;
      // turning messages on for timings that changed is no longer asked, unless it is being done.
      pruneTimings();
      if (messageAsk?.save === true && !saving && JSON.stringify(timingsDraft) !== timingsBefore) messageAsk = null;
      // Part 3 — its notes changed (here or elsewhere): their titles are read again.
      if (JSON.stringify(settings?.knowledge?.memory_ids ?? []) !== notesBefore) readKnows();
      // D-410 slice 12e, its fifth part — its tenants' setting changed: who chases rent, and the mailbox it names, again.
      if (JSON.stringify(settings?.tenant_requests ?? null) !== tenantsBefore) readTenantOffers();
      if (draft !== null && sameGrid(draft, kept())) {
        draft = null;
        confirming = false;
      }
      paint();
    },
    changed() {
      if (disposed || timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        read();
        readHistory();
      }, options.againMs ?? AI_AUTOMATION_SETTINGS_AGAIN_MS);
    },
    refresh() {
      read();
      readHistory();
      readKnows();
      readOffers();
      readMessagesShown();
      readTenantOffers();
    },
    hold(on) {
      if (on === held || disposed) return;
      if (on) heldFocus = host.contains(doc.activeElement) ? keyOf(doc.activeElement) : null;
      held = on;
      if (on) {
        paint();
        return;
      }
      const back = heldFocus;
      heldFocus = null;
      paint(back !== null && !host.contains(doc.activeElement) ? back : undefined);
    },
    focusHeading() { heading.focus({ preventScroll: false }); },
    reviewCell(incident, action) {
      if (disposed || acting() || !canChange() || options.works === 'comments'
        || options.works === 'discord' || options.works === 'store_orders') {
        heading.focus();
        return;
      }
      // Show the proposed change alongside any other draft edits. Only Save changes the automation.
      const cells = gridCells(shown());
      const key = `cell:${incident}:${String(action)}`;
      const cell = cells[incident][action - 1];
      if (cell === 'ask_every_time' || cell === 'not_allowed') {
        // Looking at an already strict preset should leave the preset and any pending edits alone.
        const pending = gridCells(kept())[incident][action - 1] !== cell;
        reviewing = { key, text: pending ? 'This change is in your draft. Save to apply.'
          : cell === 'not_allowed' ? 'Already blocked.' : 'Already asks every time.' };
      } else {
        draft = { preset: 'custom', cells: withCell(cells, incident, action, 'ask_every_time') };
        reviewing = { key, text: 'Proposed for all cases in this cell. Save to apply.' };
        confirming = false;
        error = null;
      }
      paint(key);
      doc.activeElement?.scrollIntoView?.({ block: 'center' });
    },
    hasInFlightWork: () => saving,
    dispose() {
      disposed = true;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      host.remove();
    },
  };
};

/** Self-scoped. A phone stacks each case rank's cells, each with its column's words. */
export const AI_AUTOMATION_SETTINGS_STYLES = `
.ai-settings [hidden] { display: none !important; }
.ai-settings { min-width: 0; }
.ai-settings-lead { margin: 0 0 12px; color: var(--muted, var(--fg-muted)); }
.ai-settings-body { display: grid; gap: 24px; min-width: 0; }
.ai-settings-block { display: grid; gap: 10px; min-width: 0; }
.ai-settings-review { display: block; margin-top: 4px; font-size: 12px; font-weight: 500; overflow-wrap: anywhere; }
.ai-settings-block > h4 { margin: 0; font-size: 13px; font-weight: 600; }
.ai-settings-note { margin: 0; font-size: 13px; color: var(--muted, var(--fg-muted)); overflow-wrap: anywhere; }
.ai-settings-choices { margin: 0; padding: 0; border: 0; min-width: 0; display: grid; gap: 6px; }
.ai-settings-choice { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: start; gap: 8px; min-height: 36px; cursor: pointer; }
.ai-settings-choice input { margin: 3px 0 0; }
.ai-settings-choice-words { display: grid; gap: 2px; min-width: 0; overflow-wrap: anywhere; }
.ai-settings-rehearsal { font-size: 12px; color: var(--muted, var(--fg-muted)); }
.ai-settings-grid-wrap { min-width: 0; overflow-x: auto; }
.ai-settings-grid { border-collapse: collapse; font-size: 13px; }
.ai-settings-grid th, .ai-settings-grid td { border: 1px solid var(--border); padding: 4px 8px; text-align: left; vertical-align: middle; }
.ai-settings-grid thead th { font-size: 12px; font-weight: 600; color: var(--muted, var(--fg-muted)); }
.ai-settings-grid tbody th { font-weight: 600; white-space: nowrap; }
.ai-settings-grid td.ai-settings-changed { background: var(--accent-weak, transparent); }
.ai-settings-grid select { font: inherit; font-size: 13px; color: var(--fg); background: var(--surface); border: 1px solid var(--border); border-radius: 6px; padding: 4px 6px; min-height: 32px; max-width: 100%; }
.ai-settings-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.ai-settings-button { box-sizing: border-box; min-height: 36px; border: 1px solid var(--border); border-radius: 6px; background: var(--surface); color: var(--fg); padding: 6px 10px; font: inherit; font-size: 13px; cursor: pointer; }
.ai-settings-button[aria-disabled="true"] { cursor: not-allowed; opacity: .65; }
.ai-settings-primary { border-color: var(--accent); background: var(--accent); color: var(--on-accent, #fff); }
.ai-settings-confirm { display: grid; gap: 8px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 8px; min-width: 0; }
.ai-settings-confirm-title { margin: 0; font-weight: 600; font-size: 13px; }
.ai-settings-loosened { margin: 0; padding-left: 18px; display: grid; gap: 6px; font-size: 13px; overflow-wrap: anywhere; }
.ai-settings-error { margin: 0; font-size: 13px; color: var(--danger, var(--fail)); overflow-wrap: anywhere; }
.ai-settings-field { display: grid; gap: 4px; min-width: 0; font-size: 13px; }
/* Scoped as its other lists are, so the page's own box rules do not widen it. */
.ai-settings .ai-settings-field > select { box-sizing: border-box; width: 100%; max-width: 24rem; min-width: 0; min-height: 36px; font: inherit;
  font-size: 13px; color: var(--fg); background: var(--surface); border: 1px solid var(--border); border-radius: 6px;
  padding: 6px 8px; }
.ai-settings-shared { margin: 0; font-size: 13px; padding: 8px 10px; border-left: 3px solid var(--danger, var(--fail));
  background: var(--surface-2, transparent); overflow-wrap: anywhere; }
.ai-settings-check { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: start; gap: 8px; min-height: 36px; cursor: pointer; font-size: 14px; }
.ai-settings-check input { margin: 3px 0 0; }
.ai-settings-list { display: grid; gap: 6px; min-width: 0; padding-top: 8px; border-top: 1px solid var(--border); }
.ai-settings-list-name { margin: 0; font-weight: 600; font-size: 13px; }
.ai-settings-entries { margin: 0; padding: 0; list-style: none; display: grid; gap: 4px; min-width: 0; }
.ai-settings-entries li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 8px; min-width: 0; }
.ai-settings-entry { min-width: 0; overflow-wrap: anywhere; font-size: 13px; }
.ai-settings-add { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; min-width: 0; }
/* Under .ai-settings, so the cap outranks the page's own max-width: 100% on everything in a dish's page. */
.ai-settings .ai-settings-add input, .ai-settings .ai-settings-add select { flex: 1 1 14rem; min-width: 0; max-width: 24rem; box-sizing: border-box; font: inherit; font-size: 13px; color: var(--fg); background: var(--surface); border: 1px solid var(--border); border-radius: 6px; padding: 6px 8px; min-height: 36px; }
.ai-settings-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 8px; min-width: 0; }
.ai-settings-row > p { flex: 1 1 12rem; }
/* D-410 slice 10, part 4 — its limits' two numbers side by side, and its AI line's field the width of a line. */
.ai-settings-limits { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: end; min-width: 0; }
.ai-settings .ai-settings-limits input, .ai-settings .ai-settings-line input { box-sizing: border-box; min-width: 0;
  font: inherit; font-size: 13px; color: var(--fg); background: var(--surface); border: 1px solid var(--border);
  border-radius: 6px; padding: 6px 8px; min-height: 36px; }
.ai-settings .ai-settings-limits input { width: 8rem; max-width: 100%; }
.ai-settings-line { min-width: 0; }
.ai-settings .ai-settings-line input { width: 100%; max-width: 32rem; }
/* …and when its Notify first cells tell the owner: a timing a row, one changed and not kept marked as Custom's cells
   are, and the short wait's minutes as narrow as a limit's. */
.ai-settings-timings { display: grid; gap: 8px; min-width: 0; }
.ai-settings .ai-settings-field.ai-settings-changed > select { border-color: var(--accent); background: var(--accent-weak, var(--surface)); }
.ai-settings-timing-words { margin: 0; padding-left: 18px; display: grid; gap: 2px; font-size: 13px; min-width: 0; }
.ai-settings .ai-settings-wait input { box-sizing: border-box; width: 8rem; max-width: 100%; min-width: 0; font: inherit;
  font-size: 13px; color: var(--fg); background: var(--surface); border: 1px solid var(--border); border-radius: 6px;
  padding: 6px 8px; min-height: 36px; }
/* …and each message its timings wait for, a line each with its Turn on or where it goes; what turning it on brings,
   said first, in the page's text colour. */
.ai-settings-message { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; min-width: 0; }
.ai-settings-message > p { flex: 1 1 16rem; }
.ai-settings-message > a { display: inline-flex; align-items: center; min-height: 36px; font-size: 13px; color: var(--accent); }
.ai-settings-message-brings { margin: 0; font-size: 13px; overflow-wrap: anywhere; }
.ai-settings-block > h4:focus, .ai-settings-message > p:focus { outline: none; }
.ai-settings-block > h4:focus-visible, .ai-settings-message > p:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
/* D-410 slice 12e, its fifth part — its contractors, a kind a row: its name, phone and email side by side, stacked on a
   phone; rent's fields as narrow as their words. */
.ai-settings-contractors { min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr);
  border-bottom: 1px solid var(--border); }
.ai-settings-contractor { min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); border-top: 1px solid var(--border); }
.ai-settings-contractor > summary { cursor: pointer; padding: 8px 0; font-size: 13px; overflow-wrap: anywhere; }
.ai-settings-contractor-kind { font-weight: 600; }
.ai-settings-contractor-named { color: var(--muted, var(--fg-muted)); }
.ai-settings-contractor[open] > .ai-settings-contractor-fields { padding-bottom: 10px; }
.ai-settings-contractor-fields { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; min-width: 0; max-width: 48rem; }
.ai-settings .ai-settings-contractor-fields input, .ai-settings .ai-settings-tenant-rent input { box-sizing: border-box; width: 100%;
  min-width: 0; font: inherit; font-size: 13px; color: var(--fg); background: var(--surface); border: 1px solid var(--border);
  border-radius: 6px; padding: 6px 8px; min-height: 36px; }
.ai-settings .ai-settings-tenant-rent input { width: 8rem; max-width: 100%; }
.ai-settings-tenant-rent { display: grid; gap: 6px; min-width: 0; }
.ai-settings .ai-settings-contractor-fields input[aria-invalid="true"], .ai-settings .ai-settings-tenant-rent input[aria-invalid="true"] {
  border-color: var(--danger, var(--fail)); }
@media (max-width: 640px) {
  .ai-settings-contractor-fields { grid-template-columns: minmax(0, 1fr); }
  .ai-settings-contractor > summary { padding: 13px 0; }
  .ai-settings .ai-settings-contractor-fields input, .ai-settings .ai-settings-tenant-rent input { min-height: 44px; }
  .ai-settings-message > a { min-height: 44px; }
  .ai-settings-check { min-height: 44px; }
  .ai-settings .ai-settings-add input, .ai-settings .ai-settings-add select { min-height: 44px; max-width: none; }
  .ai-settings-choice { min-height: 44px; }
  .ai-settings-button { min-height: 44px; }
  .ai-settings .ai-settings-limits input, .ai-settings .ai-settings-line input, .ai-settings .ai-settings-wait input { min-height: 44px; }
  .ai-settings-grid, .ai-settings-grid tbody, .ai-settings-grid tr, .ai-settings-grid th, .ai-settings-grid td { display: block; }
  .ai-settings-grid thead { display: none; }
  .ai-settings-grid tr { border: 1px solid var(--border); border-radius: 8px; margin-bottom: 8px; padding: 6px 8px; }
  .ai-settings-grid th, .ai-settings-grid td { border: 0; padding: 4px 0; }
  .ai-settings-grid td { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); align-items: center; gap: 8px; }
  .ai-settings-review { grid-column: 1 / -1; }
  .ai-settings-grid td::before { content: attr(data-label); color: var(--muted, var(--fg-muted)); font-size: 12px; }
  .ai-settings-grid select { min-height: 44px; width: 100%; }
  .ai-settings .ai-settings-field > select { min-height: 44px; max-width: none; }
}
`;
