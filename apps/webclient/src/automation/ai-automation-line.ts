/** D-410 slice 4a, part 2 — an AI automation on its dish's line on the Automation page (§1, §1.2, §15.5, §17.1;
 *  rulings 14 and 15).
 *
 *  A dish whose recipe declares D-410 support gets a block under its line: whether it is switched over, where its AI
 *  runs, its own pause, and Switch over or Switch back. Nothing is chosen for the owner: a dish starts switched over
 *  with no model, and hands no email to an AI until the owner chooses where it runs (ruling 14). Each choice says
 *  where customers' emails go, and what aliasing hides and what it does not (§18.1). Switching back passes a warning
 *  that names what the dish's pre-approvals would let it do again (ruling 15). Every change is `dishes.update`
 *  with the dish's whole `ai_automation`, as the server keeps it, with only the changed field moved.
 *
 *  Pure markup and pure helpers: the page owns the state, the reads and the rpc; the controls speak the page's own
 *  actions (`AUTOMATION_ACTION_ATTR` with `AUTOMATION_RULE_ID_ATTR`), and the model list is a select the page reads
 *  on `change` (`AI_AUTOMATION_MODEL_ATTR`).
 *
 *  D-410 part 5a — what it answers (§7.4): Support, Sales, or both, its AI picking for each email; and, once a case can
 *  be sales, what a lead needs (§7.3). Each is read on `change` as the model list is (`AI_AUTOMATION_PLAYBOOK_ATTR`,
 *  `AI_AUTOMATION_LEAD_NEED_ATTR`), and kept on the dish only where it is not the default.
 *
 *  D-410 slice 10, part 4 — Auto (§1.1; the owner, 2026-12-11: "Yes, your call"): Switch Auto on is offered whenever it
 *  is switched over, behind its review (`ai_automation.auto.review`), and its confirm sends what that review showed
 *  (`ai_automation.auto.switch_on`); Turn off Auto says what it ends first (`ai_automation.auto.turn_off`). Neither is
 *  `dishes.update`: a save of the dish keeps Auto as it is. */

import {
  isFreePoolSource,
  AI_AUTOMATION_ALIAS_NOTE, aiAutomationCommentModelNote,
  HIRING_TRACKERS, HIRING_PROCEDURE_WORDS, type HiringTracker,
  AI_AUTOMATION_AUTO_NOTHING_MORE,
  AI_AUTOMATION_AUTO_REVIEW_MOVED,
  AI_AUTOMATION_LEAD_CRM_CREATES,
  AI_AUTOMATION_OUTREACH_WORDS,
  AI_AUTOMATION_GETTING_PAID_WORDS,
  // D-410 slice 12c, its fourth part — its errands' setting.
  AI_AUTOMATION_ERRAND_WORDS,
  GETTING_PAID_TIMING,
  aiAutomationSentLine,
  aiAutomationPaymentReminderSample,
  aiAutomationReplyWithAiLine,
  type AiAutomationReminderMailboxes,
  // D-410 slice 12e, its fifth part — its tenants' setting.
  type AiAutomationTenantRequestsSetting,
  AI_AUTOMATION_PLAYBOOK_PICK_WORDS,
  AI_AUTOMATION_PLAYBOOK_PICKS,
  SALES_LEAD_NEED_WORDS,
  SALES_LEAD_VARIABLES,
  SALES_REQUIRED_DEFAULT,
  aiAutomationLeadCrmOf,
  aiAutomationCanBeSales,
  aiAutomationPlaybookPickOf,
  aiAutomationSalesRequired,
  describeTriggerPreapprovalReach,
  isAiAutomationDiscountLimit,
  isAiAutomationLeadCrmCreate,
  isAiAutomationPlaybookPick,
  resolveFreePoolDataUse,
  type AiAutomationGrid,
  type AiAutomationLargestTotal,
  type AiAutomationLeadCrm,
  type AiAutomationPlaybookPick,
  type ChatModelSourceId,
  type DishAiAutomation,
  type StoreOrderMoney,
  type SalesLeadVariable,
  type TriggerPreapprovalKind,
  type TriggerPreapprovalView,
  AI_AUTOMATION_BOOKING_APP_IDS,
  BOOKING_APP_NAMES,
  type AiAutomationBookingSetting,
  type AiAutomationBookingTypes,
  type BookingFreeTimeReader,
  AI_AUTOMATION_BOOKING_NOTICE_HOURS,
  AI_AUTOMATION_BOOKING_NOTICE_HOURS_DEFAULT,
  type AiAutomationBookingNoticeHours,
  aiAutomationPickDoes,
  aiAutomationAutoColumnWords,
  aiAutomationAutoLimitsWords,
  aiAutomationAutoOn,
  aiAutomationAutoRehearsalWords,
  type AiAutomationAutoReview,
  // D-410 slice 10, part 4 — its limits, on its settings, and when its Notify first cells tell the owner.
  type AiAutomationLimits,
  type GridNotifyFirst,
} from '@recued/contracts';
import { e } from '@recued/ui-shared';

import { buildChatModelSourceOptions } from '../chat/model-routing.js';
import { aiAutomationPriceControls, type AiAutomationPriceView } from './ai-automation-price.js';
import { readLlmSlotDetail, type LlmConfigRecord } from '../settings/llm-availability.js';
import { serializeChatCasesAddress, serializeShellRoute } from '../shell/route.js';

/** The block under a dish's line. Value = dish_id. */
export const AI_AUTOMATION_LINE_ATTR = 'data-recued-ai-automation';
/** The model list, read on `change`. Value = dish_id. */
export const AI_AUTOMATION_MODEL_ATTR = 'data-recued-ai-automation-model';
/** D-410 part 5a — what it answers, read on `change`. Value = dish_id. */
export const AI_AUTOMATION_PLAYBOOK_ATTR = 'data-recued-ai-automation-playbook';
/** D-410 slice 12a, part 4 — on its page: whether a mail automation follows up the messages the owner watches and gives
 *  it (ruling 29), read on `change`. */
export const AI_AUTOMATION_FOLLOWS_UP_ATTR = 'data-recued-ai-automation-follows-up';
/** D-410 slice 12c, its fourth part — whether it takes on the owner's bills and renewals (ruling 30). */
export const AI_AUTOMATION_HANDLES_ERRANDS_ATTR = 'data-recued-ai-automation-handles-errands';
/** D-410 slice 12b, its fourth part — its invoice reminders: off, or on from a mailbox it reads. */
export const AI_AUTOMATION_REMINDS_INVOICES_ATTR = 'data-recued-ai-automation-reminds-invoices';
/** D-410 part 5a — a box of what a lead needs, read on `change`. Value = dish_id; the box's `value` is the reading. */
export const AI_AUTOMATION_LEAD_NEED_ATTR = 'data-recued-ai-automation-lead-need';
/** D-410 part 5b, step 4 — where its leads go, read on `change`. Value = dish_id; the list's value is the CRM's create
 *  (`AI_AUTOMATION_LEAD_CRMS`), or '' for a task in Recued. */
export const AI_AUTOMATION_LEAD_CRM_ATTR = 'data-recued-ai-automation-lead-crm';
/** …the owner's answer to "Does your CRM email new leads?": two radios read on `change`. Value = dish_id; a radio's value
 *  is 'yes' or 'no'. */
export const AI_AUTOMATION_LEAD_EMAILS_ATTR = 'data-recued-ai-automation-lead-emails';
/** …and the largest discount it offers, read on `change`. Value = dish_id. */
export const AI_AUTOMATION_DISCOUNT_LIMIT_ATTR = 'data-recued-ai-automation-discount-limit';
/** D-410 part 5c, step 4a — where a Booking automation books: the app, and what it books there. */
export const AI_AUTOMATION_BOOKING_APP_ATTR = 'data-recued-ai-automation-booking-app';
export const AI_AUTOMATION_HIRING_ATTR = 'data-recued-ai-automation-hiring';
export const AI_AUTOMATION_INTERVIEW_APP_ATTR = 'data-recued-ai-automation-interview-app';
export const AI_AUTOMATION_INTERVIEW_TYPE_ATTR = 'data-recued-ai-automation-interview-type';
export const AI_AUTOMATION_INTERVIEW_NOTICE_ATTR = 'data-recued-ai-automation-interview-notice';
export const AI_AUTOMATION_BOOKING_TYPE_ATTR = 'data-recued-ai-automation-booking-type';
/** D-410 part 5c, step 4b — its notice period. */
export const AI_AUTOMATION_BOOKING_NOTICE_ATTR = 'data-recued-ai-automation-booking-notice';
/** D-410 slice 4b — the block's links to its cases (the Chats list, filtered to it) and to its log (its dish's page).
 *  Value = dish_id. */
export const AI_AUTOMATION_CASES_LINK_ATTR = 'data-recued-ai-automation-cases-link';
export const AI_AUTOMATION_LOG_LINK_ATTR = 'data-recued-ai-automation-log-link';
/** D-410 slice 9 (ruling 27) — and to its settings, on its page. Value = dish_id. */
export const AI_AUTOMATION_SETTINGS_LINK_ATTR = 'data-recued-ai-automation-settings-link';
/** D-410 slice 9's other half, its last part (ruling 27) — on the block of what it answers, on its dish's page: the
 *  dish's id. */
export const AI_AUTOMATION_ANSWERS_ATTR = 'data-recued-ai-automation-answers';

/** D-410 slice 4b — where an automation's log is: its dish's page, at its log. */
export const aiAutomationLogHref = (dish_id: string): string => serializeShellRoute('automation', 'dishes', dish_id, 'log');
/** D-410 slice 9 (ruling 27) — where its settings are: its dish's page, at its settings. */
export const aiAutomationSettingsHref = (dish_id: string): string => serializeShellRoute('automation', 'dishes', dish_id, 'settings');

/** The page's actions on the block, each `<action>:dish` with the dish's id. */
export const AI_AUTOMATION_ACTIONS = {
  pause: 'ai-pause:dish',
  resume: 'ai-resume:dish',
  switchOver: 'ai-switch-over:dish',
  switchOverConfirm: 'ai-switch-over-confirm:dish',
  switchBack: 'ai-switch-back:dish',
  switchBackConfirm: 'ai-switch-back-confirm:dish',
  cancel: 'ai-cancel:dish',
  /** D-410 part 5b, step 4 — a CRM picked for its leads, saved once the owner says whether it emails new leads. */
  leadCrmConfirm: 'ai-lead-crm-confirm:dish',
  leadCrmCancel: 'ai-lead-crm-cancel:dish',
  /** D-410 part 5e, step 1 — its prices: the form opened, to choose or change the recipe; tried; kept; closed; the kept
   *  recipe taken away; and the largest total saved. */
  priceOpen: 'ai-price-open:dish',
  priceTry: 'ai-price-try:dish',
  priceSearch: 'ai-price-search:dish',
  priceKeep: 'ai-price-keep:dish',
  priceCancel: 'ai-price-cancel:dish',
  priceRemove: 'ai-price-remove:dish',
  largestTotalSave: 'ai-largest-total-save:dish',
  /** D-410 slice 10, part 4 — Auto: its review opened, and its switch; Turn off Auto opened, and confirmed. */
  autoOn: 'ai-auto-on:dish',
  autoOnConfirm: 'ai-auto-on-confirm:dish',
  autoOff: 'ai-auto-off:dish',
  autoOffConfirm: 'ai-auto-off-confirm:dish',
} as const;

// ────────────────────────────────────────────────────────────────
// Where its AI runs
// ────────────────────────────────────────────────────────────────

/** One place its AI may run: a configured key of the owner's, or the free pool. */
export interface AiAutomationModelChoice {
  readonly id: ChatModelSourceId;
  /** As the chat's model list names it ("Fast · anthropic"), and whose it is. */
  readonly label: string;
  /** Where customers' emails go, in plain words (ruling 14). */
  readonly goesTo: string;
  readonly commentsGoTo?: string;
}

/** What aliasing hides from the model, and what it does not (§18.1). Shown wherever the choice is made, and on the
 *  automation's What it does, whose server words it from the same contracts constant. */
export { AI_AUTOMATION_ALIAS_NOTE, aiAutomationCommentModelNote };

/** A source by its fixed name, for a choice no longer set up. */
const SOURCE_NAME: Readonly<Record<ChatModelSourceId, string>> = {
  slot_1: 'your key in slot 1',
  slot_2: 'your key in slot 2',
  free_pool: 'the free pool',
};

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
const asString = (value: unknown): string => (typeof value === 'string' ? value : '');

/** A free provider by name, and what it does with what it is sent in a few words ('' when nothing needs saying: one
 *  at an address of the owner's own keeps it there). */
const freeProviderTerms = (entry: Record<string, unknown>): { readonly name: string; readonly terms: string } => {
  const use = resolveFreePoolDataUse({ provider: asString(entry.provider), base_url: asString(entry.base_url) });
  const name = use.kind === 'known' ? use.label : (asString(entry.provider) || asString(entry.id) || 'a provider');
  if (use.kind === 'local') return { name, terms: '' };
  if (use.kind === 'unreviewed') return { name, terms: 'its terms are not checked' };
  const parts = [
    ...(use.terms.trains_on_input ? ['trains on what it is sent'] : []),
    ...(use.terms.human_review ? ['people may read it'] : []),
    ...(use.terms.no_sensitive_data ? ['its terms say not to send personal data'] : []),
  ];
  return { name, terms: parts.join(', ') };
};

/** The places its AI may run, from the server's model settings (`server.getLLMConfig`): each key of the owner's that
 *  is set up, then the free pool when it has an entry switched on. Empty when nothing is set up. */
export const aiAutomationModelChoices = (config: LlmConfigRecord | null): AiAutomationModelChoice[] =>
  buildChatModelSourceOptions(config).map((option): AiAutomationModelChoice => {
    if (option.id !== 'free_pool') {
      const slot = readLlmSlotDetail(config, option.id);
      const provider = slot?.provider || 'its provider';
      const model = slot?.model ?? '';
      const connected = !!asRecord(config?.[option.id])?.ai_connection_id;
      const destination = `${provider}${model !== '' ? ` (${model})` : ''}, ${connected ? 'using your connected account' : 'on your own key'}.`;
      return {
        id: option.id,
        label: connected ? option.label : `Your key: ${option.label}`,
        goesTo: `Customers' emails go to ${destination}`,
        commentsGoTo: `Comments go to ${destination}`,
      };
    }
    const entries = (Array.isArray(config?.free_pool) ? config.free_pool as unknown[] : [])
      .map(asRecord)
      .filter((entry): entry is Record<string, unknown> => entry !== null && entry.enabled !== false
        && !entry.ai_connection_status && isFreePoolSource(entry));
    const providers = entries.map(freeProviderTerms);
    const names = [...new Set(providers.map((p) => p.name))];
    const flagged = [...new Map(providers.filter((p) => p.terms !== '').map((p) => [p.name, p])).values()];
    const destination = `whichever free provider in your pool answers${names.length > 0 ? ` (${names.join(', ')})` : ''}.`
      + flagged.map((p) => ` ${p.name}: ${p.terms}.`).join('');
    return {
      id: 'free_pool',
      label: 'Free pool',
      goesTo: `Customers' emails go to ${destination}`,
      commentsGoTo: `Comments go to ${destination}`,
    };
  });

// ────────────────────────────────────────────────────────────────
// The change each control sends
// ────────────────────────────────────────────────────────────────

/** What a control changes. */
export type AiAutomationChange =
  | { readonly kind: 'model'; readonly model: ChatModelSourceId }
  | { readonly kind: 'pause' }
  | { readonly kind: 'resume' }
  /** D-410 part 5d, step 4b — with no model for an automation that runs none (paid documents). */
  | { readonly kind: 'switch-over'; readonly model?: ChatModelSourceId; readonly discordChannel?: string }
  /** Step 4c — the offer a paid-documents automation works; none: every document offer no other automation names. */
  | { readonly kind: 'paid-documents-offer'; readonly offer_id?: string }
  | { readonly kind: 'switch-back' }
  /** D-410 part 5a — what it answers, and what a lead needs. */
  | { readonly kind: 'playbook'; readonly playbook: AiAutomationPlaybookPick }
  /** D-410 slice 12a, part 4 — whether it follows up the messages the owner watches and gives it (ruling 29). */
  | { readonly kind: 'follows-up'; readonly on: boolean }
  // D-410 slice 12c, its fourth part — its errands on or off (ruling 30).
  | { readonly kind: 'handles-errands'; readonly on: boolean }
  /** D-410 slice 12b, its fourth part — whether it reminds clients about unpaid invoices, and from which mailbox (none:
   *  off). */
  | { readonly kind: 'reminds-invoices'; readonly from: string | undefined }
  /** D-410 slice 12e, its fifth part — its tenants' setting, whole: its contractors and its rent (none: it takes no
   *  tenants' requests, and chases no rent). */
  | { readonly kind: 'tenant-requests'; readonly setting: AiAutomationTenantRequestsSetting | undefined }
  | { readonly kind: 'lead-needs'; readonly required: readonly SalesLeadVariable[] }
  /** D-410 part 5b, step 4 — where its leads go (none: a task in Recued), and the largest discount it offers (none:
   *  no discount). */
  | { readonly kind: 'lead-crm'; readonly crm: { readonly create: string; readonly emails_new_leads: boolean } | undefined }
  | { readonly kind: 'discount-limit'; readonly limit: number | undefined }
  /** D-410 part 5c, step 4a — where a Booking automation books (none: nowhere, and it reads no free times). */
  | { readonly kind: 'booking'; readonly booking: AiAutomationBookingSetting | undefined }
  | { readonly kind: 'hiring'; readonly tracker: HiringTracker | undefined }
  | { readonly kind: 'interview'; readonly booking: AiAutomationBookingSetting | undefined }
  /** D-410 part 5c, step 4b — its notice period, in hours (24: the field goes, as Recued's own). */
  | { readonly kind: 'booking-notice'; readonly hours: AiAutomationBookingNoticeHours }
  /** D-410 part 5e, step 1 — the largest total it agrees to on its own (none: any). Its price recipe is kept by its own
   *  write (`ai_automation.price_source.set`), never here: the change sends it back as the server keeps it. */
  | { readonly kind: 'largest-total'; readonly largest: AiAutomationLargestTotal | undefined }
  /** D-410 slice 9 (ruling 27) — its grid, set on its own page: a preset, or the owner's own cells. Slice 10, part 4: a
   *  grid that names no Notify first settings keeps those it had, since a timing stays with its cell (§4.1). */
  | { readonly kind: 'grid'; readonly grid: AiAutomationGrid }
  /** …and who it serves: the new-sender floor on or off, and an important or blocked list, whole (an empty one goes). */
  | { readonly kind: 'new-sender-floor'; readonly on: boolean }
  | { readonly kind: 'sender-list'; readonly list: 'important' | 'blocked'; readonly entries: readonly string[] }
  /** …and what it knows and reads (part 3, §6): the notes of its knowledge set, whole (an empty set goes); its notes
   *  marked still correct `at` the change; and its lookups, whole, the data it was granted by name kept as it is (none
   *  left: no reach). A set chosen where there was none is reviewed `at` the change, every note in it chosen then; one
   *  added to a set, or taken off, keeps the set's date, since the others were not looked at again (ruling 14). */
  | { readonly kind: 'notes'; readonly memory_ids: readonly string[]; readonly at: number }
  | { readonly kind: 'notes-reviewed'; readonly at: number }
  | { readonly kind: 'lookups'; readonly lookups: readonly string[] }
  /** D-410 slice 10, part 4 — the limits it starts from (none: Recued's), and its AI line: the owner's own words, `''`
   *  for none, or Recued's in its voice (none). Whom it speaks for is kept as it is. */
  | { readonly kind: 'limits'; readonly limits: AiAutomationLimits | undefined }
  | { readonly kind: 'ai-line'; readonly line: string | undefined }
  /** …and its grid's Notify first settings, whole (none: Recued's timings and wait), its cells as they are (§4.1). */
  | { readonly kind: 'notify-first'; readonly notify_first: GridNotifyFirst | undefined }
  /** D-410 slice 12d — a store-orders automation's own setting (ruling 31): the days after its payment an order not yet
   *  sent is told, and the total over which one ranks at least Important (each none: left out). */
  | {
    readonly kind: 'store-orders';
    readonly send_within_days: number | undefined;
    readonly important_over: StoreOrderMoney | undefined;
  };

/** The dish's whole `ai_automation` after a change, for `dishes.update`, which replaces it. Built on what the server
 *  keeps (`current`, as `dishes.list` gave it), so a setting this app does not know is sent back as it was. A dish
 *  that never had one starts on the default preset, as a new dish does (`newDishAiAutomation`). */
export const nextAiAutomation = (current: DishAiAutomation | undefined, change: AiAutomationChange): Record<string, unknown> => {
  const base: Record<string, unknown> = current !== undefined
    ? { ...(current as unknown as Record<string, unknown>) }
    : { switched_over: false, grid: { preset: 'balanced' } };
  switch (change.kind) {
    case 'model': return { ...base, model_source_id: change.model };
    case 'pause': return { ...base, paused: true };
    case 'resume': return { ...base, paused: false };
    case 'switch-over': return { ...base, switched_over: true,
      ...(change.discordChannel ? { discord_channel_id: change.discordChannel } : {}), ...(change.model !== undefined ? { model_source_id: change.model } : {}) };
    case 'switch-back': return { ...base, switched_over: false };
    case 'store-orders': {
      // On what it keeps, so a field this app does not know goes back as it was; none left: the setting goes.
      const { store_orders: was, ...rest } = base;
      const next: Record<string, unknown> = { ...(was !== null && typeof was === 'object' ? was as Record<string, unknown> : {}) };
      delete next.send_within_days;
      delete next.important_over;
      if (change.send_within_days !== undefined) next.send_within_days = change.send_within_days;
      if (change.important_over !== undefined) next.important_over = change.important_over;
      return Object.keys(next).length === 0 ? rest : { ...rest, store_orders: next };
    }
    case 'paid-documents-offer': {
      const { paid_documents: _was, ...rest } = base;
      return change.offer_id === undefined ? rest : { ...rest, paid_documents: { offer_id: change.offer_id } };
    }
    case 'playbook': {
      const { playbook: _was, ...rest } = base;
      return { ...rest, ...aiAutomationPlaybookSettings(change.playbook, undefined) };
    }
    case 'follows-up': {
      const { follows_up: _was, ...rest } = base;
      return change.on ? { ...rest, follows_up: true } : rest;
    }
    case 'handles-errands': {
      const { handles_errands: _was, ...rest } = base;
      return change.on ? { ...rest, handles_errands: true } : rest;
    }
    case 'reminds-invoices': {
      const { reminds_invoices: _was, ...rest } = base;
      return change.from === undefined ? rest : { ...rest, reminds_invoices: { from: change.from } };
    }
    case 'tenant-requests': {
      const { tenant_requests: _was, ...rest } = base;
      return change.setting === undefined ? rest : { ...rest, tenant_requests: change.setting };
    }
    case 'lead-needs': {
      const required = SALES_LEAD_VARIABLES.filter((name) => change.required.includes(name));
      return withSales(base, 'required',
        sameReadings(required, SALES_REQUIRED_DEFAULT) || required.length === 0 ? undefined : required);
    }
    case 'lead-crm': return withSales(base, 'crm', change.crm);
    case 'discount-limit': return withSales(base, 'discount_limit', change.limit);
    case 'hiring': {
      const { hiring: _was, ...rest } = base;
      return change.tracker === undefined ? rest : { ...rest, hiring: { ...current?.hiring, tracker: change.tracker } };
    }
    case 'interview': {
      if (!current?.hiring) return base;
      const { interview: _was, ...rest } = current.hiring;
      return { ...base, hiring: change.booking === undefined ? rest : { ...rest, interview: change.booking } };
    }
    case 'booking': {
      const { booking: _was, ...rest } = base;
      return change.booking === undefined ? rest : { ...rest, booking: change.booking };
    }
    case 'booking-notice': {
      const booking = asRecord(base.booking);
      if (booking === null) return base;
      const { notice_hours: _was, ...kept } = booking;
      return { ...base, booking: change.hours === AI_AUTOMATION_BOOKING_NOTICE_HOURS_DEFAULT ? kept : { ...kept, notice_hours: change.hours } };
    }
    case 'largest-total': return withSales(base, 'largest_total', change.largest);
    case 'grid': {
      const kept = asRecord(base.grid)?.notify_first;
      return {
        ...base,
        grid: change.grid.notify_first === undefined && kept !== undefined ? { ...change.grid, notify_first: kept } : change.grid,
      };
    }
    case 'notify-first': {
      const { notify_first: _was, ...grid } = asRecord(base.grid) ?? { preset: 'balanced' };
      return { ...base, grid: change.notify_first === undefined ? grid : { ...grid, notify_first: change.notify_first } };
    }
    case 'new-sender-floor': {
      const { new_sender_floor: _was, ...rest } = base;
      return change.on ? { ...rest, new_sender_floor: true } : rest;
    }
    case 'sender-list': {
      const { [change.list]: _was, ...rest } = base;
      return change.entries.length > 0 ? { ...rest, [change.list]: [...change.entries] } : rest;
    }
    case 'notes': {
      const { knowledge, ...rest } = base;
      if (change.memory_ids.length === 0) return rest;
      const was = asRecord(knowledge);
      const chosenWhole = !Array.isArray(was?.memory_ids) || was.memory_ids.length === 0;
      return { ...rest, knowledge: { ...was, memory_ids: [...change.memory_ids], ...(chosenWhole ? { reviewed_at: change.at } : {}) } };
    }
    case 'notes-reviewed': {
      const knowledge = asRecord(base.knowledge);
      return knowledge === null ? base : { ...base, knowledge: { ...knowledge, reviewed_at: change.at } };
    }
    case 'lookups': {
      const { reach, ...rest } = base;
      const { lookups: _was, ...kept } = asRecord(reach) ?? {};
      const next = change.lookups.length > 0 ? { ...kept, lookups: [...change.lookups] } : kept;
      return Object.keys(next).length === 0 ? rest : { ...rest, reach: next };
    }
    case 'limits': {
      const { limits: _was, ...rest } = base;
      return change.limits === undefined ? rest
        : { ...rest, limits: { per_hour: change.limits.per_hour, per_day: change.limits.per_day } };
    }
    case 'ai-line': {
      const { voice, ...rest } = base;
      const { ai_line: _was, ...kept } = asRecord(voice) ?? {};
      if (change.line !== undefined) return { ...rest, voice: { speaks_for: 'business', ...kept, ai_line: change.line } };
      return Object.keys(kept).length === 0 ? rest : { ...rest, voice: kept };
    }
  }
};

/** The settings with one field of `sales` set, or taken away (undefined). What else `sales` holds (a newer server's
 *  setting) goes back as it came; a `sales` left empty goes. */
const withSales = (base: Record<string, unknown>, key: string, value: unknown): Record<string, unknown> => {
  const { sales, ...rest } = base;
  const { [key]: _was, ...kept } = asRecord(sales) ?? {};
  const next = value === undefined ? kept : { ...kept, [key]: value };
  return Object.keys(next).length === 0 ? rest : { ...rest, sales: next };
};

const sameReadings = (a: readonly SalesLeadVariable[], b: readonly SalesLeadVariable[]): boolean =>
  a.length === b.length && a.every((name) => b.includes(name));

/** D-410 part 5a — the playbook settings a pick and its lead's needs come to: only what is not the default, so a dish
 *  left on Support, or on the recommended readings, carries neither (a server older than part 5a would refuse them).
 *  `leadNeeds` undefined: the readings are not part of the answer. Part 5b — and where its leads go and the largest
 *  discount it offers, as the switch-on form asks them: a CRM with the owner's answer, a limit; none is the default (a
 *  task in Recued, no discount), and neither goes with Support. */
export const aiAutomationPlaybookSettings = (
  playbook: unknown,
  leadNeeds: readonly unknown[] | undefined,
  sales: { readonly crm?: unknown; readonly discount_limit?: unknown } = {},
): {
  playbook?: AiAutomationPlaybookPick;
  sales?: {
    required?: SalesLeadVariable[];
    crm?: { create: string; emails_new_leads: boolean };
    discount_limit?: number;
  };
} => {
  if (!isAiAutomationPlaybookPick(playbook) || playbook === 'support') return {};
  // Part 5c — Booking takes no sales settings.
  if (!aiAutomationCanBeSales(playbook)) return { playbook };
  const required = SALES_LEAD_VARIABLES.filter((name) => leadNeeds?.includes(name) === true);
  const crm = asRecord(sales.crm);
  const next = {
    ...(required.length > 0 && !sameReadings(required, SALES_REQUIRED_DEFAULT) ? { required } : {}),
    ...(crm !== null && isAiAutomationLeadCrmCreate(crm.create) && typeof crm.emails_new_leads === 'boolean'
      ? { crm: { create: crm.create, emails_new_leads: crm.emails_new_leads } }
      : {}),
    ...(isAiAutomationDiscountLimit(sales.discount_limit) ? { discount_limit: sales.discount_limit } : {}),
  };
  return { playbook, ...(Object.keys(next).length > 0 ? { sales: next } : {}) };
};

/** D-410 part 5a — what it answers, in the owner's words: each pick, saying what it does. */
export const AI_AUTOMATION_PLAYBOOK_CHOICES: ReadonlyArray<{
  readonly value: AiAutomationPlaybookPick; readonly label: string; readonly does: string;
}> = AI_AUTOMATION_PLAYBOOK_PICKS.map((value) => ({ value, ...AI_AUTOMATION_PLAYBOOK_PICK_WORDS[value] }));

/** D-410 part 5a — what a lead can need, as its boxes say it. */
export const AI_AUTOMATION_LEAD_NEED_CHOICES: ReadonlyArray<{ readonly value: SalesLeadVariable; readonly label: string }> =
  SALES_LEAD_VARIABLES.map((value) => {
    const words = SALES_LEAD_NEED_WORDS[value];
    return { value, label: `${words.charAt(0).toUpperCase()}${words.slice(1)}` };
  });

/** D-410 part 5a — under the boxes: what makes a lead, where its readings come from, and why one box stays ticked; and
 *  (part 5b) that each lead asks the owner, whose answers the note on where its leads go names. */
export const AI_AUTOMATION_LEAD_NOTE = 'A sales case becomes a lead once its AI has read each one ticked from email that'
  + ' passed its sender check, and a lead needs at least one. Each lead asks you: Create the lead, or Not a lead.';

/** D-410 part 5b, step 4 — where its leads can go, as the list names each: a task in Recued, then each CRM Recued declares
 *  a create in, in contracts' order. */
export const AI_AUTOMATION_LEAD_CRM_CHOICES: ReadonlyArray<{ readonly value: string; readonly label: string }> = [
  { value: '', label: 'A task in Recued' },
  ...AI_AUTOMATION_LEAD_CRM_CREATES.flatMap((create) => {
    const crm = aiAutomationLeadCrmOf(create);
    return crm === undefined ? [] : [{ value: create, label: `A ${crm.record} in ${crm.vendor}` }];
  }),
];

type LeadCrmWords = Pick<AiAutomationLeadCrm, 'vendor' | 'record'>;

/** …what Create the lead does there, under the list. A create this app does not declare (a newer server's) is said to be
 *  one, and nothing more. */
export const aiAutomationLeadCrmNote = (create: string): string => {
  if (create === '') {
    return 'Create the lead makes a task in Recued, one per person: their later conversations join it while it is open.';
  }
  const crm = aiAutomationLeadCrmOf(create);
  return crm === undefined
    ? 'Its leads go to a CRM this app does not know. Update the app to see where.'
    : `Create the lead makes a ${crm.record} in ${crm.vendor} on your ${crm.vendor} connection, one per person: their later`
      + ` conversations are kept with it while it is there. Recued finds only the ${crm.record}s it made.`;
};

/** …the question a CRM's pick asks, and what its answer changes: today, what each lead's ask tells the owner. */
export const aiAutomationLeadEmailsQuestion = (crm: LeadCrmWords): string => `Does ${crm.vendor} email new ${crm.record}s?`;
export const aiAutomationLeadEmailsNote = (crm: LeadCrmWords): string =>
  `With a yes, each lead's ask tells you ${crm.vendor} will email the person when you create the ${crm.record}.`;
/** …and, on the switch-on form, what a CRM picked with that question unanswered is told. */
export const aiAutomationLeadEmailsMissing = (crm: LeadCrmWords): string =>
  `Say whether ${crm.vendor} emails new ${crm.record}s.`;

/** D-410 part 5b, step 4 — what the discount limit does, set or not (§7.3; §3.4 rule 8). */
export const aiAutomationDiscountNote = (limit: number | undefined): string =>
  limit === undefined
    ? 'None: a discount a customer asks for is off your listed terms, so their case is handed to you.'
    : `Its AI may offer up to ${String(limit)}% off your listed prices to anyone who asks for a discount. A reply offering`
      + ' more, or a sum off, asks you first.';
/** …and what a limit is, when one typed is not. */
export const AI_AUTOMATION_DISCOUNT_LIMIT_INVALID = 'A discount limit is a share of your listed prices above 0 and below'
  + ' 100, to one decimal place, such as 10 or 12.5.';

/** D-410 part 5b, step 4 — a discount limit as typed: none (blank), the limit, or null when it is not one. A trailing "%"
 *  and a decimal comma are read as written ("12,5 %"); as typed it has a decimal place at most, so "1,000" is no limit
 *  rather than 1. */
export const readAiAutomationDiscountLimit = (typed: string): { readonly limit: number | undefined } | null => {
  const text = typed.trim().replace(/\s*%$/u, '');
  if (text === '') return { limit: undefined };
  if (!/^\d{1,2}(?:[.,]\d)?$/u.test(text)) return null;
  const limit = Number(text.replace(',', '.'));
  return isAiAutomationDiscountLimit(limit) ? { limit } : null;
};

/** D-410 part 5b — the switch-on form's sales questions, in the block's words: where its leads go, each CRM with its
 *  question, and the largest discount it offers (`aiPlaybook.leadCrm` and `.discount` of the form's options). */
export const aiAutomationFormSales = (): {
  readonly leadCrm: ReadonlyArray<{
    readonly value: string; readonly label: string; readonly note: string;
    readonly emails?: { readonly question: string; readonly note: string; readonly missing: string };
  }>;
  readonly discount: {
    readonly read: (typed: string) => { readonly limit: number | undefined } | null;
    readonly note: (limit: number | undefined) => string;
    readonly invalid: string;
  };
} => ({
  leadCrm: AI_AUTOMATION_LEAD_CRM_CHOICES.map((choice) => {
    const crm = choice.value === '' ? undefined : aiAutomationLeadCrmOf(choice.value);
    return {
      ...choice,
      note: aiAutomationLeadCrmNote(choice.value),
      ...(crm !== undefined ? {
        emails: {
          question: aiAutomationLeadEmailsQuestion(crm),
          note: aiAutomationLeadEmailsNote(crm),
          missing: aiAutomationLeadEmailsMissing(crm),
        },
      } : {}),
    };
  }),
  discount: { read: readAiAutomationDiscountLimit, note: aiAutomationDiscountNote, invalid: AI_AUTOMATION_DISCOUNT_LIMIT_INVALID },
});

// ────────────────────────────────────────────────────────────────
// Switching back: what its pre-approvals open (ruling 15)
// ────────────────────────────────────────────────────────────────

/** Each pre-approval of the dish that would decide again once it is switched back, in the owner's words: its own
 *  description, and whom it reaches when it says. Only live ones of the dish's recipe count. */
export const preapprovalsOpened = (
  views: ReadonlyArray<{ readonly kind: TriggerPreapprovalKind; readonly view: TriggerPreapprovalView }>,
  recipe_id: string,
): string[] => {
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const { kind, view } of views) {
    if (view.state !== 'live' || view.recipe_id !== recipe_id || seen.has(view.id)) continue;
    seen.add(view.id);
    const reach = describeTriggerPreapprovalReach(view.reach, kind);
    lines.push(reach === undefined ? view.description : `${view.description} ${reach}`);
  }
  return lines;
};

// ────────────────────────────────────────────────────────────────
// The block
// ────────────────────────────────────────────────────────────────

/** What the switch-back warning has read of the dish's pre-approvals. */
export type AiAutomationPreapprovalRead =
  | { readonly state: 'reading' }
  | { readonly state: 'read'; readonly lines: readonly string[] }
  | { readonly state: 'failed' };

/** D-410 slice 10, part 4 — what an Auto panel has read of its review (`ai_automation.auto.review`). `moved`: a switch
 *  was refused because what it would do changed since the owner read it, so this is the review read again. `newer`: the
 *  server has no Auto to review. */
export type AiAutomationAutoRead =
  | { readonly state: 'reading'; readonly moved?: true }
  | { readonly state: 'read'; readonly review: AiAutomationAutoReview; readonly moved?: true }
  | { readonly state: 'failed'; readonly newer?: true };

export type AiAutomationOpen =
  | { readonly kind: 'switch-over'; readonly model: ChatModelSourceId | '' }
  | { readonly kind: 'switch-back'; readonly preapprovals: AiAutomationPreapprovalRead }
  | { readonly kind: 'auto-on'; readonly review: AiAutomationAutoRead }
  | { readonly kind: 'auto-off'; readonly review: AiAutomationAutoRead };

/** D-410 slice 10, part 4 — whether a panel still fits its dish as the page last read it. An Auto panel does not once
 *  Auto is already as its confirm would leave it (switched on or off from elsewhere), nor once its dish is switched
 *  back: its line would show neither its controls nor the panel's question. */
export const aiAutomationOpenFits = (open: AiAutomationOpen, settings: DishAiAutomation | undefined): boolean =>
  open.kind === 'auto-on' ? settings?.switched_over === true && !aiAutomationAutoOn(settings)
    : open.kind === 'auto-off' ? aiAutomationAutoOn(settings)
      : true;

/** What an automation works, when it is not email: paid documents (D-410 part 5d), or a store's orders (slice 12d). */
export type AiAutomationLineWorks = 'paid_documents' | 'store_orders' | 'comments' | 'discord';

const publicReplies = (works?: AiAutomationLineWorks) => works === 'comments' || works === 'discord';

export interface AiAutomationLineView {
  readonly discordChannel?: string;
  readonly dish_id: string;
  /** D-410 part 5d, step 4b — what it works, when it is not email: paid documents, whose cases are paid orders. It runs
   *  no model (its document's AI mode is its dish's own setting), so it has none to choose, and its cases no Chat.
   *  D-410 slice 12d — or a store's orders: it runs no model either, its cases have no Chat, and it acts on no order,
   *  so it has no Auto to switch. */
  readonly works?: AiAutomationLineWorks;
  /** The dish as its line calls it, for the controls' names. */
  readonly called: string;
  /** What the server keeps; undefined for a dish made before its recipe declared support. */
  readonly settings: DishAiAutomation | undefined;
  /** Where it may run: the choices, still being read, or not readable (an older server, a failed read). */
  readonly models: readonly AiAutomationModelChoice[] | 'reading' | 'unavailable';
  readonly open: AiAutomationOpen | null;
  readonly busy: boolean;
  /** The page can write the dish (`dishes.update`). */
  readonly canChange: boolean;
  /** D-410 slice 10, part 4 — the page can switch its Auto on and off (`ai_automation.auto.*`). */
  readonly autoSwitch?: boolean;
  /** D-410 part 5b, step 4 — a CRM the owner picked for its leads and has not saved: it is saved once they say whether
   *  it emails new leads, so its question starts unanswered. */
  readonly leadCrmPick?: { readonly create: string; readonly emails: boolean | null };
  /** …and a discount limit typed that is not one, as it was typed. */
  readonly discountTyped?: string;
  /** D-410 part 5c, step 4a — an app the owner picked for its bookings and has not yet saved: it is saved with what it
   *  books there. */
  readonly bookingPick?: { readonly app: BookingFreeTimeReader };
  /** …and what that app (or the one it books on) can book, as read for the page. */
  readonly bookingTypes?: 'reading' | AiAutomationBookingTypes;
  readonly interviewPick?: { readonly app: BookingFreeTimeReader };
  readonly interviewTypes?: 'reading' | AiAutomationBookingTypes;
  /** D-410 slice 12b, its fourth part — the mailboxes its invoice reminders may go from, as read for the page
   *  (`ai_automation.invoice_reminders.mailboxes`); and the name of the automation that reminds instead, when another
   *  does. Absent: the page cannot read them, and only Off can be chosen. */
  readonly reminderMailboxes?: 'reading' | 'unavailable' | AiAutomationReminderMailboxes;
  readonly remindedBy?: string;
  /** D-410 part 5e, step 1 — its prices: the form and what the owner typed (`ai-automation-price.ts`). Absent, the page
   *  cannot try a price recipe (a server without `ai_automation.price_source.*`), and the block shows the kept one. */
  readonly price?: AiAutomationPriceView;
}

/** Where the block stands, for its chip and its sentence. */
export type AiAutomationLineState = 'today' | 'choose-model' | 'model-gone' | 'paused' | 'rehearsal' | 'auto';

export const aiAutomationLineState = (view: Pick<AiAutomationLineView, 'settings' | 'models' | 'works'>): AiAutomationLineState => {
  const settings = view.settings;
  if (settings === undefined || !settings.switched_over) return 'today';
  if (publicReplies(view.works) && settings.paused === true) return 'paused';
  if (view.works === undefined || publicReplies(view.works)) {
    if (settings.model_source_id === undefined) return 'choose-model';
    if (Array.isArray(view.models) && !view.models.some((choice) => choice.id === settings.model_source_id)) return 'model-gone';
  }
  // D-410 slice 10, part 4 — Auto on: its grid decides, past rehearsal. A pause still says paused first.
  return settings.paused === true ? 'paused' : aiAutomationAutoOn(settings) ? 'auto' : 'rehearsal';
};

/** The states in which no AI can work its emails until the owner acts: its line counts under Needs you. */
export const AI_AUTOMATION_NEEDS_YOU: ReadonlySet<AiAutomationLineState> = new Set(['choose-model', 'model-gone']);

const STATE_CHIP: Readonly<Record<AiAutomationLineState, string>> = {
  today: "Today's rules",
  'choose-model': 'Needs you',
  'model-gone': 'Needs you',
  paused: 'Paused',
  rehearsal: 'In rehearsal',
  auto: 'Auto on',
};

/** Its chip's words. D-410 slice 12d — a store-orders automation switched over is Following: it acts on no order, so it
 *  is never in rehearsal nor on Auto. */
const chipWords = (state: AiAutomationLineState, works?: AiAutomationLineWorks): string =>
  publicReplies(works) && (state === 'rehearsal' || state === 'auto') ? 'Asks every time'
    : works === 'store_orders' && (state === 'rehearsal' || state === 'auto') ? 'Following' : STATE_CHIP[state];

/** D-410 slice 8 — what differed in a payout that read back different, in the owner's words. */
const PAYOUT_DIFFERS_WORDS: Readonly<Record<string, string>> = {
  amount: 'the amount', currency: 'the currency', payee: 'the payee', settles: 'what it paid for',
};

/** Why it is paused: Recued's reason when Recued paused it (§3.6, §17), else the owner's pause. */
const pausedSentence = (settings: DishAiAutomation | undefined): string => {
  const why = settings?.paused_why;
  if (why?.cause !== 'payout_differs') return 'Paused: new emails wait in their cases until you resume it.';
  const differs = (why.differs ?? []).map((difference) => PAYOUT_DIFFERS_WORDS[difference] ?? difference);
  const listed = differs.length <= 1 ? differs.join('') : `${differs.slice(0, -1).join(', ')} and ${differs.at(-1)!}`;
  return `Recued paused it: a payout it made read back different from what Recued checked${listed !== '' ? ` (${listed})` : ''}.`
    + ' Look at the payout at the vendor, then resume it. New emails wait in their cases until you do.';
};

/** D-410 part 5d, step 4b — a paid-documents automation's sentences: its cases are paid orders. */
const PAID_DOCUMENTS_SENTENCES: Readonly<Record<'today' | 'paused' | 'rehearsal' | 'auto', string>> = {
  today: "On today's rules: you make and send each paid document yourself, as now.",
  paused: 'Paused: paid orders wait in their cases until you resume it.',
  rehearsal: 'It works each paid order as a case. In rehearsal it asks you before making each document, and every time'
    + ' before sending one.',
  // D-410 slice 10, part 4 — sending one still asks every time.
  auto: 'It works each paid order as a case. With Auto on, its grid decides whether it asks you before making each'
    + ' document, and it asks you every time before sending one.',
};

/** D-410 slice 12d — a store-orders automation's sentences: its cases are its store's orders, and it acts on none, so
 *  Auto changes nothing it does. */
const STORE_ORDERS_SENTENCES: Readonly<Record<'today' | 'paused', string>> = {
  today: "On today's rules: run it to see your store's orders paid and not yet sent.",
  paused: 'Paused: its store\'s orders are not read until you resume it, and then it catches up.',
};

/** …and what it does switched over: a late order told only when its settings name the days. */
const storeOrdersFollowing = (settings: DishAiAutomation | undefined): string => {
  const days = settings?.store_orders?.send_within_days;
  return 'It follows each order of its store as a case, and tells you when one is cancelled or refunded'
    + (days === undefined ? '' : `, or not sent within ${String(days)} ${days === 1 ? 'day' : 'days'} of its payment`)
    + '. It acts on no order.';
};

const stateSentence = (state: AiAutomationLineState, settings: DishAiAutomation | undefined, works?: AiAutomationLineWorks): string => {
  if (works === 'discord') {
    switch (state) {
      case 'today': return 'Run it to read recent messages. Switch over to draft replies in one Discord channel.';
      case 'paused': return 'Checks for new Discord messages are paused.';
      case 'choose-model': return 'Choose a model to draft Discord replies.';
      case 'model-gone': return 'Choose an available model to work through waiting Discord messages.';
      default: return 'It drafts replies in the Discord channel you chose. You review every reply in Chat.';
    }
  }
  if (works === 'comments') {
    switch (state) {
      case 'today': return 'Run it to list recent YouTube comments. Switch over to have its AI draft public replies for your approval.';
      case 'paused': return 'It has stopped checking YouTube for new comments. Resume it to check again.';
      case 'choose-model': return 'Choose where its AI runs. New comments wait until you do.';
      case 'model-gone': return 'The selected AI model is no longer set up. Choose another to work through waiting comments.';
      case 'rehearsal':
      case 'auto': return 'It drafts replies to comments on your YouTube videos. You review each reply in Chat before it goes public.';
    }
  }
  if (works === 'store_orders' && (state === 'rehearsal' || state === 'auto')) return storeOrdersFollowing(settings);
  if (works !== undefined && (state === 'today' || state === 'paused' || state === 'rehearsal' || state === 'auto')) {
    return works === 'store_orders' ? STORE_ORDERS_SENTENCES[state as 'today' | 'paused'] : PAID_DOCUMENTS_SENTENCES[state];
  }
  switch (state) {
    case 'today': return "On today's rules: it runs as it did, and hands no email to an AI.";
    case 'choose-model': return 'Choose where its AI runs. Until you do, no email is handed to it.';
    case 'model-gone': return `Its AI runs on ${SOURCE_NAME[settings!.model_source_id!]}, which is not set up now, so its emails cannot be worked. Choose another, or set it up again.`;
    case 'paused': return pausedSentence(settings);
    case 'rehearsal': return 'Its AI works each new email as a case. In rehearsal it drafts, and asks you before anything goes out.';
    case 'auto': return 'Its AI works each new email as a case. With Auto on, what its grid lets go goes without asking you,'
      + ' within its limits.';
  }
};

const MODELS_HREF = serializeShellRoute('settings', 'ai-models');

const actionButton = (action: string, view: AiAutomationLineView, label: string, ariaLabel: string, disabled = false): string =>
  `<button type="button" class="automation-button" data-recued-automation-action="${e(action)}" data-rule-id="${e(view.dish_id)}"
    aria-label="${e(ariaLabel)}"${disabled || view.busy ? ' aria-disabled="true"' : ''}${view.busy ? ' aria-busy="true"' : ''}>${e(label)}</button>`;

/** The model list: "Choose…" while nothing is chosen, each choice, and a choice no longer set up kept so the list
 *  never shows a model the dish does not run on. */
const modelSelect = (view: AiAutomationLineView, selected: ChatModelSourceId | '', choices: readonly AiAutomationModelChoice[]): string => {
  const options = [
    ...(selected === '' ? [`<option value="" selected>Choose…</option>`] : []),
    ...choices.map((choice) => `<option value="${e(choice.id)}"${choice.id === selected ? ' selected' : ''}>${e(choice.label)}</option>`),
    ...(selected !== '' && !choices.some((choice) => choice.id === selected)
      ? [`<option value="${e(selected)}" selected>${e(`${SOURCE_NAME[selected]} (not set up)`)}</option>`] : []),
  ];
  return `<label class="automation-ai-model">Where its AI runs
    <select ${AI_AUTOMATION_MODEL_ATTR}="${e(view.dish_id)}" aria-label="${e(`Where the AI of ${view.called} runs`)}"${view.busy || !view.canChange ? ' disabled' : ''}>
      ${options.join('')}
    </select></label>`;
};

/** Where the chosen model sends customers' emails, and what aliasing hides; or how to set one up. */
const modelNote = (selected: ChatModelSourceId | '', models: AiAutomationLineView['models'], works?: AiAutomationLineWorks): string => {
  if (models === 'reading') return '<p class="automation-ai-note">Reading where its AI can run…</p>';
  if (models === 'unavailable') {
    return '<p class="automation-ai-note">Recued could not read where its AI can run. Open this page again to choose.</p>';
  }
  if (models.length === 0) {
    return `<p class="automation-ai-note">No model is set up. <a href="${e(MODELS_HREF)}">Set one up in AI models</a>, then choose it here.</p>`;
  }
  const choice = models.find((candidate) => candidate.id === selected);
  if (publicReplies(works)) {
    const to = choice?.commentsGoTo ?? '';
    return `<p class="automation-ai-note">${e(to)} ${e(aiAutomationCommentModelNote(works === 'discord'))}</p>`;
  }
  return `<p class="automation-ai-note">${choice !== undefined ? `${e(choice.goesTo)} ` : ''}${e(AI_AUTOMATION_ALIAS_NOTE)}</p>`;
};

/** D-410 part 5b, step 4 — where its leads go, saying what Create the lead does there; and, with a CRM picked or kept,
 *  whether it emails new leads. A CRM picked and not saved asks that unanswered, with its own Save, which waits for an
 *  answer: nothing is sent until the owner gives one. A kept CRM's answer is sent as it changes. */
const leadCrmControls = (view: AiAutomationLineView, locked: boolean): string => {
  const saved = view.settings?.sales?.crm;
  const pick = view.leadCrmPick;
  const create = pick?.create ?? saved?.create ?? '';
  const crm = create === '' ? undefined : aiAutomationLeadCrmOf(create);
  const emails = pick !== undefined ? pick.emails : saved?.emails_new_leads ?? null;
  const known = AI_AUTOMATION_LEAD_CRM_CHOICES.some((choice) => choice.value === create);
  const options = [
    ...AI_AUTOMATION_LEAD_CRM_CHOICES.map((choice) =>
      `<option value="${e(choice.value)}"${choice.value === create ? ' selected' : ''}>${e(choice.label)}</option>`),
    ...(known ? [] : [`<option value="${e(create)}" selected>${e('A CRM this app does not know')}</option>`]),
  ];
  const question = crm === undefined ? '' : `<fieldset class="automation-ai-lead-needs" aria-label="${e(`${aiAutomationLeadEmailsQuestion(crm)} (${view.called})`)}"${locked ? ' disabled' : ''}>
      <legend>${e(aiAutomationLeadEmailsQuestion(crm))}</legend>
      ${(['yes', 'no'] as const).map((answer) => `<label class="automation-ai-lead-need"><input type="radio" name="${e(`ai-lead-emails-${view.dish_id}`)}" ${AI_AUTOMATION_LEAD_EMAILS_ATTR}="${e(view.dish_id)}" value="${answer}"${emails === (answer === 'yes') ? ' checked' : ''}>
        <span>${answer === 'yes' ? 'Yes' : 'No'}</span></label>`).join('')}
    </fieldset>
    <p class="automation-ai-note">${e(aiAutomationLeadEmailsNote(crm))}</p>`;
  const save = pick === undefined || crm === undefined ? '' : `<div class="automation-ai-actions">
      ${actionButton(AI_AUTOMATION_ACTIONS.leadCrmConfirm, view, view.busy ? 'Saving…' : `Send its leads to ${crm.vendor}`,
        `Send the leads of ${view.called} to ${crm.vendor}`, pick.emails === null)}
      ${actionButton(AI_AUTOMATION_ACTIONS.leadCrmCancel, view, 'Cancel', `Keep where the leads of ${view.called} go`)}
    </div>`;
  return `<label class="automation-ai-model">Where its leads go
    <select ${AI_AUTOMATION_LEAD_CRM_ATTR}="${e(view.dish_id)}" aria-label="${e(`Where the leads of ${view.called} go`)}"${locked ? ' disabled' : ''}>
      ${options.join('')}
    </select></label>
    <p class="automation-ai-note">${e(aiAutomationLeadCrmNote(create))}</p>
    ${question}${save}`;
};

/** D-410 part 5b, step 4 — the largest discount it offers, in percent of the listed prices: blank for none. One typed
 *  that is not a limit stays as typed, saying what a limit is; nothing is sent for it. While its dish is written it is
 *  read-only, not disabled, so the owner who pressed Enter in it is still there after. */
const discountControls = (view: AiAutomationLineView): string => {
  const saved = view.settings?.sales?.discount_limit;
  const typed = view.discountTyped;
  const noteId = `ai-discount-note-${view.dish_id}`;
  const state = !view.canChange ? ' disabled' : view.busy ? ' readonly aria-busy="true"' : '';
  return `<label class="automation-ai-model">Largest discount it offers
    <span class="automation-ai-discount"><input type="text" inputmode="decimal" autocomplete="off"
      ${AI_AUTOMATION_DISCOUNT_LIMIT_ATTR}="${e(view.dish_id)}" value="${e(typed ?? (saved !== undefined ? String(saved) : ''))}"
      placeholder="None" aria-label="${e(`The largest discount ${view.called} offers, in percent of your listed prices`)}"
      aria-describedby="${e(noteId)}"${typed !== undefined ? ' aria-invalid="true"' : ''}${state}>
      <span aria-hidden="true">% off your listed prices</span></span></label>
    <p class="automation-ai-note${typed !== undefined ? ' automation-ai-note--error' : ''}" id="${e(noteId)}"${typed !== undefined ? ' role="alert"' : ''}>
      ${e(typed !== undefined ? AI_AUTOMATION_DISCOUNT_LIMIT_INVALID : aiAutomationDiscountNote(saved))}</p>`;
};

/** D-410 part 5e, step 1 — its prices, under the discount limit: the recipe that works them out, tried before it is
 *  kept, and the largest total its AI agrees to on its own (`ai-automation-price.ts`). */
const priceControls = (view: AiAutomationLineView): string => aiAutomationPriceControls({
  dish_id: view.dish_id, called: view.called, busy: view.busy, canChange: view.canChange, canTry: view.price !== undefined,
  kept: view.settings?.sales?.price_source, largest: view.settings?.sales?.largest_total, price: view.price ?? {},
  button: (action, label, ariaLabel, disabled) => actionButton(action, view, label, ariaLabel, disabled),
  actions: {
    search: AI_AUTOMATION_ACTIONS.priceSearch,
    open: AI_AUTOMATION_ACTIONS.priceOpen, try: AI_AUTOMATION_ACTIONS.priceTry, keep: AI_AUTOMATION_ACTIONS.priceKeep,
    cancel: AI_AUTOMATION_ACTIONS.priceCancel, remove: AI_AUTOMATION_ACTIONS.priceRemove,
    largestSave: AI_AUTOMATION_ACTIONS.largestTotalSave,
  },
});

/** D-410 part 5c, step 4a — where a Booking automation books: the app, then what it books there, read from the app for
 *  the owner to choose (`ai_automation.booking.types`). An app picked is saved with what it books; until then nothing
 *  is sent. A setting this page cannot show among what the app lists (a type gone, or one it did not read) is shown as
 *  the one it books now. */
const bookingControls = (view: AiAutomationLineView, locked: boolean, pick: AiAutomationPlaybookPick | 'interview'): string => {
  const interview = pick === 'interview';
  const saved = interview ? view.settings?.hiring?.interview : view.settings?.booking;
  const pending = interview ? view.interviewPick : view.bookingPick;
  const app = pending?.app ?? saved?.app;
  // Part 5c, step 2b — picking per case, where it books is the owner's to add: none books nowhere.
  const perCase = pick === 'per_case';
  const appOptions = [
    `<option value=""${app === undefined ? ' selected' : ''}>${interview ? 'Off' : perCase ? 'Nowhere' : 'Choose an app'}</option>`,
    ...AI_AUTOMATION_BOOKING_APP_IDS.map((id) => `<option value="${e(id)}"${id === app ? ' selected' : ''}>${e(BOOKING_APP_NAMES[id])}</option>`),
  ];
  const appSelect = `<label class="automation-ai-model">${interview ? 'Interviews on' : 'Books on'}
    <select ${interview ? AI_AUTOMATION_INTERVIEW_APP_ATTR : AI_AUTOMATION_BOOKING_APP_ATTR}="${e(view.dish_id)}" aria-label="${e(`Where ${view.called} books${interview ? ' interviews' : ''}`)}"${locked ? ' disabled' : ''}>
      ${appOptions.join('')}
    </select></label>`;
  if (app === undefined) {
    return `${appSelect}<p class="automation-ai-note">${e(interview ? 'Until you choose an interview type, interview requests come to you.' : perCase
      ? 'Choose where it books to take bookings too: until then no email is a booking, and it reads no free times.'
      : 'Choose where it books: until then it books nothing and reads no free times.')}</p>`;
  }
  const name = BOOKING_APP_NAMES[app];
  const listed = interview ? view.interviewTypes : view.bookingTypes;
  const types = listed !== undefined && listed !== 'reading' && 'types' in listed && listed.app === app ? listed.types : undefined;
  const chosen = saved?.app === app ? saved.event_type : undefined;
  const known = chosen === undefined || (types ?? []).some((type) => type.id === chosen);
  const typeOptions = [
    `<option value=""${chosen === undefined ? ' selected' : ''}>${interview ? 'Choose an interview type' : 'Choose what it books'}</option>`,
    ...(types ?? []).map((type) => `<option value="${e(type.id)}"${type.id === chosen ? ' selected' : ''}>${e(type.name)}</option>`),
    ...(known ? [] : [`<option value="${e(chosen!)}" selected>${e('What it books now')}</option>`]),
  ];
  const note = listed === 'reading' ? `Reading what ${name} books…`
    : listed !== undefined && 'unavailable' in listed && listed.app === app ? listed.unavailable
      : chosen === undefined ? interview ? `Choose an interview type at ${name} to start booking interviews.`
        : `Choose what it books at ${name}: until then it books nothing.`
        : `${perCase ? 'In a booking case, it' : 'It'} reads your free times at ${name} for ${(types ?? []).find((type) => type.id === chosen)?.name ?? 'what it books'}, and books there through its grid.`;
  // Step 4b — once it books somewhere, its notice period.
  const hours = saved?.notice_hours ?? AI_AUTOMATION_BOOKING_NOTICE_HOURS_DEFAULT;
  const notice = saved === undefined || pending !== undefined ? '' : `<label class="automation-ai-model">Notice period
    <select ${interview ? AI_AUTOMATION_INTERVIEW_NOTICE_ATTR : AI_AUTOMATION_BOOKING_NOTICE_ATTR}="${e(view.dish_id)}" aria-label="${e(`The ${interview ? 'interview ' : ''}notice period of ${view.called}`)}"${locked ? ' disabled' : ''}>
      ${AI_AUTOMATION_BOOKING_NOTICE_HOURS.map((each) => `<option value="${String(each)}"${each === hours ? ' selected' : ''}>${String(each)} hours</option>`).join('')}
    </select></label>
    <p class="automation-ai-note">${e(interview ? `You hear about interview moves with less than ${String(hours)} hours’ notice.`
      : `A booking moved or cancelled less than ${String(hours)} hours before it tells you.`)}</p>`;
  return `${appSelect}
    <label class="automation-ai-model">${interview ? 'Interview type' : 'What it books'}
    <select ${interview ? AI_AUTOMATION_INTERVIEW_TYPE_ATTR : AI_AUTOMATION_BOOKING_TYPE_ATTR}="${e(view.dish_id)}" aria-label="${e(interview ? `Interview type for ${view.called} at ${name}` : `What ${view.called} books at ${name}`)}"${locked || types === undefined ? ' disabled' : ''}>
      ${typeOptions.join('')}
    </select></label>
    <p class="automation-ai-note">${e(note)}</p>
    ${notice}`;
};

/** D-410 part 5a — what it answers, saying what that does; and, once a case can be sales, what a lead needs, the last
 *  box ticked held, since a lead needs at least one. Part 5b, step 4 — then where its leads go and the discount limit. */
const playbookControls = (view: AiAutomationLineView): string => {
  const settings = view.settings;
  const pick = settings === undefined ? 'support' : aiAutomationPlaybookPickOf(settings);
  const required = settings === undefined ? SALES_REQUIRED_DEFAULT : aiAutomationSalesRequired(settings);
  const locked = view.busy || !view.canChange;
  const needs = !aiAutomationCanBeSales(pick) ? '' : `<fieldset class="automation-ai-lead-needs" aria-label="${e(`What a lead of ${view.called} needs`)}"${locked ? ' disabled' : ''}>
      <legend>A lead needs</legend>
      ${AI_AUTOMATION_LEAD_NEED_CHOICES.map(({ value, label }) => {
        const on = required.includes(value);
        return `<label class="automation-ai-lead-need"><input type="checkbox" ${AI_AUTOMATION_LEAD_NEED_ATTR}="${e(view.dish_id)}" value="${e(value)}"${on ? ' checked' : ''}${on && required.length === 1 ? ' disabled' : ''}>
        <span>${e(label)}</span></label>`;
      }).join('')}
    </fieldset>
    <p class="automation-ai-note">${e(AI_AUTOMATION_LEAD_NOTE)}</p>
    ${leadCrmControls(view, locked)}
    ${discountControls(view)}
    ${priceControls(view)}`;
  // On its page, under the heading What it answers, which says what the list is; the list keeps its own name.
  return `<label class="automation-ai-model">
    <select ${AI_AUTOMATION_PLAYBOOK_ATTR}="${e(view.dish_id)}" aria-label="${e(`What the AI of ${view.called} answers`)}"${locked ? ' disabled' : ''}>
      ${AI_AUTOMATION_PLAYBOOK_CHOICES.map((choice) => `<option value="${e(choice.value)}"${choice.value === pick ? ' selected' : ''}>${e(choice.label)}</option>`).join('')}
    </select></label>
    <p class="automation-ai-note">${e(aiAutomationPickDoes(settings ?? {}))}</p>
    ${pick === 'booking' ? bookingControls(view, locked, pick) : ''}
    ${needs}
    ${view.works === undefined ? hiringControls(view, locked) : ''}
    ${pick === 'per_case' ? `<div class="automation-ai-bookings">
      <p class="automation-ai-panel-title">Bookings</p>
      ${bookingControls(view, locked, pick)}
    </div>` : ''}`;
};

const hiringControls = (view: AiAutomationLineView, locked: boolean): string => {
  const selected = view.settings?.hiring?.tracker;
  return `<div class="automation-ai-hiring">
    <p class="automation-ai-panel-title">Hiring</p>
    <label class="automation-ai-model">Candidate tracker
      <select ${AI_AUTOMATION_HIRING_ATTR}="${e(view.dish_id)}" aria-label="Candidate tracker"${locked ? ' disabled' : ''}>
        <option value=""${selected === undefined ? ' selected' : ''}>Off</option>
        ${Object.entries(HIRING_TRACKERS).map(([key, name]) =>
          `<option value="${key}"${selected === key ? ' selected' : ''}>${e(name)}</option>`).join('')}
      </select>
    </label>
    <p class="automation-ai-note">When enabled, Recued checks each verified sender’s email address in the tracker.
      ${e(HIRING_PROCEDURE_WORDS)}</p>
    ${selected ? `<p class="automation-ai-note">Use one public process answer per line in your notes. You approve every Ashby stage change and offer.</p>
      ${bookingControls(view, locked, 'interview')}` : ''}
  </div>`;
};

/** D-410 part 5d, step 4b — a paid-documents automation's switch over: what it will do, and no model to choose. */
const paidDocumentsSwitchOverPanel = (view: AiAutomationLineView): string =>
  `<div class="automation-ai-panel" role="group" aria-label="${e(`Switch ${view.called} over to an AI automation`)}">
    <p class="automation-ai-panel-title">Switch over to an AI automation?</p>
    <ul class="automation-ai-panel-list">
      <li>It works each paid order as a case: it makes the document with this dish's template and mode, then asks you before sending it to the customer, until you approve three made from one template.</li>
      <li>In rehearsal it asks you before making each document too.</li>
      <li>Its pre-approvals stop deciding what it does: its grid decides instead.</li>
      ${view.settings?.paused === true ? '<li>It stays paused, as you left it, until you resume it.</li>' : ''}
    </ul>
    <div class="automation-ai-actions">
      ${actionButton(AI_AUTOMATION_ACTIONS.switchOverConfirm, view, view.busy ? 'Switching over…' : 'Switch over', `Switch ${view.called} over`)}
      ${actionButton(AI_AUTOMATION_ACTIONS.cancel, view, 'Cancel', `Keep ${view.called} on today's rules`)}
    </div>
  </div>`;

/** D-410 slice 12d — a store-orders automation's switch over: what it will do, and what it will not; no model to choose. */
const storeOrdersSwitchOverPanel = (view: AiAutomationLineView): string =>
  `<div class="automation-ai-panel" role="group" aria-label="${e(`Switch ${view.called} over to an AI automation`)}">
    <p class="automation-ai-panel-title">Switch over to an AI automation?</p>
    <ul class="automation-ai-panel-list">
      <li>It reads your store every few minutes, and follows each order paid from now on as a case.</li>
      <li>It tells you when an order is cancelled or refunded, and when one is not sent within the days you set in its settings.</li>
      <li>It acts on no order: it buys no label, sends no tracking and writes to no customer. It runs no AI model.</li>
      ${view.settings?.paused === true ? '<li>It stays paused, as you left it, until you resume it.</li>' : ''}
    </ul>
    <div class="automation-ai-actions">
      ${actionButton(AI_AUTOMATION_ACTIONS.switchOverConfirm, view, view.busy ? 'Switching over…' : 'Switch over', `Switch ${view.called} over`)}
      ${actionButton(AI_AUTOMATION_ACTIONS.cancel, view, 'Cancel', `Keep ${view.called} on today's rules`)}
    </div>
  </div>`;

const switchOverPanel = (view: AiAutomationLineView, open: Extract<AiAutomationOpen, { kind: 'switch-over' }>): string => {
  if (view.works === 'paid_documents') return paidDocumentsSwitchOverPanel(view);
  if (view.works === 'store_orders') return storeOrdersSwitchOverPanel(view);
  const models = view.models;
  const choosable = Array.isArray(models) && models.length > 0;
  return `<div class="automation-ai-panel" role="group" aria-label="${e(`Switch ${view.called} over to an AI automation`)}">
    <p class="automation-ai-panel-title">Switch over to an AI automation?</p>
    <ul class="automation-ai-panel-list">
      ${view.works === 'discord' ? `<li>${view.discordChannel
        ? `Allow Recued to read new messages in Discord channel <strong>${e(view.discordChannel)}</strong> every few minutes.`
        : 'Set the Discord channel ID in this dish’s settings before switching over.'}</li>
      <li>It sends message text to the model you choose. Only replies you approve are posted to that channel.</li>`
      : view.works === 'comments' ? `<li>It checks your YouTube channel every few minutes and opens a case for each new thread.</li>
      <li>You can edit or decline each draft. Only a reply you approve is posted publicly.</li>`
      : `<li>Its AI works each new email as a case. In rehearsal it drafts, and asks you before anything goes out.</li>
      <li>Its pre-approvals stop deciding what it does: its grid decides instead.</li>`}
      ${view.settings?.paused === true ? '<li>It stays paused, as you left it, until you resume it.</li>' : ''}
    </ul>
    ${choosable ? modelSelect(view, open.model, models) : ''}
    ${modelNote(open.model, models, view.works)}
    <div class="automation-ai-actions">
      ${actionButton(AI_AUTOMATION_ACTIONS.switchOverConfirm, view, view.busy ? 'Switching over…' : 'Switch over',
        `Switch ${view.called} over`, !choosable || open.model === '' || (view.works === 'discord' && !view.discordChannel))}
      ${actionButton(AI_AUTOMATION_ACTIONS.cancel, view, 'Cancel', `Keep ${view.called} on today's rules`)}
    </div>
  </div>`;
};

const switchBackPanel = (view: AiAutomationLineView, open: Extract<AiAutomationOpen, { kind: 'switch-back' }>): string => {
  const read = open.preapprovals;
  const preapprovals = read.state === 'reading'
    ? '<li>Reading what its pre-approvals let it do…</li>'
    : read.state === 'failed'
      ? '<li>Recued could not read its pre-approvals, so it cannot say what they would let it do.</li>'
      : read.lines.length === 0
        ? '<li>None of its triggers has a pre-approval.</li>'
        : `<li>Its pre-approvals decide again, outside any grid:<ul>${read.lines.map((line) => `<li>${e(line)}</li>`).join('')}</ul></li>`;
  return `<div class="automation-ai-panel" role="group" aria-label="${e(`Switch ${view.called} back to today's rules`)}">
    <p class="automation-ai-panel-title">Switch back to today's rules?</p>
    <ul class="automation-ai-panel-list">
      <li>${view.works === 'paid_documents'
        ? 'It stops working paid orders: every order paid from now on is left to you. Its cases and their open asks stay as they are.'
        : view.works === 'store_orders'
          ? 'It stops following its store\'s orders: none is read from now on, and nothing more is told. Its cases stay as they are.'
          : view.works === 'discord'
            ? 'It stops checking Discord. Its cases stay in Chat and pending replies can no longer post.'
          : view.works === 'comments'
            ? 'It stops checking YouTube for new comments. Its cases and pending approvals stay in Chat.'
            : 'Its AI stops working emails: any waiting for it, and any that comes in, are left for you. Its cases and their open asks stay as they are.'}</li>
      ${preapprovals}
    </ul>
    <div class="automation-ai-actions">
      ${actionButton(AI_AUTOMATION_ACTIONS.switchBackConfirm, view, view.busy ? 'Switching back…' : 'Switch back',
        `Switch ${view.called} back to today's rules`, read.state === 'reading')}
      ${actionButton(AI_AUTOMATION_ACTIONS.cancel, view, 'Cancel', `Keep ${view.called} switched over`)}
    </div>
  </div>`;
};

/** D-410 slice 10, part 4 — a rule it learned, as its page names one: what it lets go, and where. */
const learnedRuleItems = (review: AiAutomationAutoReview): string =>
  `<ul>${review.learned.map((rule) => `<li>${e(`${rule.what} (${rule.where})`)}</li>`).join('')}</ul>`;

/** What going back to rehearsal means for it, in its rehearsal sentence's words. */
const backToRehearsal = (view: AiAutomationLineView): string => view.works === 'paid_documents'
  ? 'It goes back to rehearsal: it asks you before making each document, and every time before sending one.'
  : view.works === 'store_orders'
    ? 'It goes back to rehearsal, which changes nothing it does: it acts on no order.'
    : 'It goes back to rehearsal: it drafts, and asks you before anything goes out.';

/** D-410 slice 10, part 4 — Auto's review, before its switch (§1.1; the owner, 2026-12-11): what its grid would have
 *  done with the calls it asked about in rehearsal, or that it made none; each column where it would act on its own,
 *  tell you first or learn; the rules it learned, which go at once; its limits; and the way back. Its switch sends what
 *  this review showed, so nothing is switched on while it reads, or after a read that failed. */
const autoOnPanel = (view: AiAutomationLineView, open: Extract<AiAutomationOpen, { kind: 'auto-on' }>): string => {
  const read = open.review;
  const moved = read.state !== 'failed' && read.moved === true
    ? `<p class="automation-ai-note" role="alert">${e(AI_AUTOMATION_AUTO_REVIEW_MOVED)}</p>` : '';
  let items: string;
  if (read.state === 'reading') items = '<li>Reading what Auto would let it do…</li>';
  else if (read.state === 'failed') {
    items = read.newer === true
      ? '<li>Switching Auto on needs a newer Recued server. Update your server, then try again.</li>'
      : '<li>Recued could not read what Auto would let it do, so it cannot be switched on from here. Cancel, then switch'
        + ' it on again to read it again.</li>';
  } else {
    const review = read.review;
    const columns = review.columns.flatMap((column) => aiAutomationAutoColumnWords(column));
    items = [
      `<li>${e(aiAutomationAutoRehearsalWords(review.rehearsal))}</li>`,
      ...(columns.length === 0 ? [AI_AUTOMATION_AUTO_NOTHING_MORE] : columns).map((line) => `<li>${e(line)}</li>`),
      ...(review.learned.length === 0 ? []
        : [`<li>The ${review.learned.length === 1 ? 'rule' : 'rules'} your approvals taught it ${review.learned.length === 1
          ? 'goes' : 'go'} at once:${learnedRuleItems(review)}</li>`]),
      `<li>${e(aiAutomationAutoLimitsWords(review.limits))}</li>`,
      '<li>Turn off Auto puts it back in rehearsal at once, and ends the rules it learned.</li>',
    ].join('');
  }
  return `<div class="automation-ai-panel" role="group" aria-label="${e(`Switch Auto on for ${view.called}`)}">
    <p class="automation-ai-panel-title">Switch Auto on?</p>
    ${moved}
    <ul class="automation-ai-panel-list">${items}</ul>
    <div class="automation-ai-actions">
      ${actionButton(AI_AUTOMATION_ACTIONS.autoOnConfirm, view, view.busy ? 'Switching on…' : 'Switch Auto on',
        `Switch Auto on for ${view.called}`, read.state !== 'read')}
      ${actionButton(AI_AUTOMATION_ACTIONS.cancel, view, 'Cancel', `Keep ${view.called} in rehearsal`)}
    </div>
  </div>`;
};

/** D-410 slice 10, part 4 — Turn off Auto, after saying what it ends (ruling 24): it rehearses from its next action,
 *  in a case it is working on now too, and the rules it learned end. Never held for its read: it only tightens. */
const autoOffPanel = (view: AiAutomationLineView, open: Extract<AiAutomationOpen, { kind: 'auto-off' }>): string => {
  const read = open.review;
  const rules = read.state === 'reading'
    ? '<li>Reading the rules it learned…</li>'
    : read.state === 'failed'
      ? '<li>Recued could not read the rules it learned: turning Auto off ends each of them.</li>'
      : read.review.learned.length === 0
        ? '<li>It has learned no rule, so none ends.</li>'
        : `<li>The ${read.review.learned.length === 1 ? 'rule' : 'rules'} your approvals taught it ${read.review.learned.length === 1
          ? 'ends' : 'end'}:${learnedRuleItems(read.review)}</li>`;
  return `<div class="automation-ai-panel" role="group" aria-label="${e(`Turn off Auto for ${view.called}`)}">
    <p class="automation-ai-panel-title">Turn off Auto?</p>
    <ul class="automation-ai-panel-list">
      <li>${e(backToRehearsal(view))} ${view.works === 'paid_documents' ? 'It starts with the next document it would make.'
        : 'It starts with its next action, in a case it is working on now too.'}</li>
      ${rules}
    </ul>
    <div class="automation-ai-actions">
      ${actionButton(AI_AUTOMATION_ACTIONS.autoOffConfirm, view, view.busy ? 'Turning off…' : 'Turn off Auto', `Turn off Auto for ${view.called}`)}
      ${actionButton(AI_AUTOMATION_ACTIONS.cancel, view, 'Cancel', `Keep Auto on for ${view.called}`)}
    </div>
  </div>`;
};

/** The block under a dish's line. */
/** D-410 slice 4b — its cases and its log (§17.1; §17.2 item 6), while it is switched over: a dish on today's rules
 *  has no case to open, and its Details still lists what it did before. Slice 9 (ruling 27) — and its settings, on its
 *  own page, which hold what it answers too: the line keeps its switch, its pause and its model. */
const links = (view: AiAutomationLineView): string => `<p class="automation-ai-links">
      ${view.works !== undefined && !publicReplies(view.works) ? '' /* D-410 part 5d, step 4b — an order's case has no Chat to list; slice 12d, nor a store order's. */ : `<a href="${e(serializeChatCasesAddress({ automationId: view.dish_id }))}" ${AI_AUTOMATION_CASES_LINK_ATTR}="${e(view.dish_id)}"
        aria-label="${e(`Its cases: ${view.called}`)}">Its cases <span aria-hidden="true">→</span></a>`}
      ${view.works === 'store_orders' ? '' /* D-410 slice 12d, its drive — its log lists what it decides in its cases, and a
        store-orders automation decides nothing in them: what it tells the owner is in their notifications. */
        : `<a href="${e(aiAutomationLogHref(view.dish_id))}" ${AI_AUTOMATION_LOG_LINK_ATTR}="${e(view.dish_id)}"
        aria-label="${e(`Its log: ${view.called}`)}">Its log <span aria-hidden="true">→</span></a>`}
      <a href="${e(aiAutomationSettingsHref(view.dish_id))}" ${AI_AUTOMATION_SETTINGS_LINK_ATTR}="${e(view.dish_id)}"
        aria-label="${e(`Its settings: ${view.called}`)}">Its settings <span aria-hidden="true">→</span></a>
    </p>`;

export const renderAiAutomationLine = (view: AiAutomationLineView): string => {
  const state = aiAutomationLineState(view);
  const settings = view.settings;
  const selected = settings?.model_source_id ?? '';
  const switchedOver = state !== 'today';
  const models = view.models;
  const open = view.open;
  const controls = !view.canChange || open !== null ? '' : switchedOver
    ? [
      // "its AI": a trigger's own Pause sits on the row below, and pauses something else. D-410 slice 12d — a
      // store-orders automation runs no AI: it pauses itself.
      view.works === 'store_orders'
        ? state === 'paused'
          ? actionButton(AI_AUTOMATION_ACTIONS.resume, view, view.busy ? 'Resuming…' : 'Resume it', `Resume ${view.called}`)
          : actionButton(AI_AUTOMATION_ACTIONS.pause, view, view.busy ? 'Pausing…' : 'Pause it', `Pause ${view.called}`)
        : state === 'paused'
          ? actionButton(AI_AUTOMATION_ACTIONS.resume, view, view.busy ? 'Resuming…' : 'Resume its AI', `Resume the AI of ${view.called}`)
          : actionButton(AI_AUTOMATION_ACTIONS.pause, view, view.busy ? 'Pausing…' : 'Pause its AI', `Pause the AI of ${view.called}`),
      // D-410 slice 10, part 4 — Auto, on or off as its dish keeps it, paused or not: a pause keeps it.
      // D-410 slice 12d — none for a store-orders automation: it acts on no order, so Auto would change nothing.
      ...(view.autoSwitch === true && view.works !== 'store_orders' && !publicReplies(view.works) ? [aiAutomationAutoOn(settings)
        ? actionButton(AI_AUTOMATION_ACTIONS.autoOff, view, 'Turn off Auto', `Turn off Auto for ${view.called}`)
        : actionButton(AI_AUTOMATION_ACTIONS.autoOn, view, 'Switch Auto on', `Switch Auto on for ${view.called}`)] : []),
      actionButton(AI_AUTOMATION_ACTIONS.switchBack, view, 'Switch back', `Switch ${view.called} back to today's rules`),
    ].join('')
    : actionButton(AI_AUTOMATION_ACTIONS.switchOver, view, 'Switch over', `Switch ${view.called} over to an AI automation`);
  return `<div class="automation-ai" ${AI_AUTOMATION_LINE_ATTR}="${e(view.dish_id)}" data-state="${e(state)}">
    <p class="automation-ai-head"><span class="automation-ai-title">AI automation</span>
      <span class="automation-ai-chip automation-ai-chip--${e(state)}">${e(chipWords(state, view.works))}</span>
      <span class="automation-ai-sentence">${e(stateSentence(state, settings, view.works))}</span></p>
    ${settings?.inbox ? `<p class="automation-ai-sentence">This watches only <strong>${e(settings.inbox.slug)}</strong>. Replacing that account stops new mail reaching it. <a href="#approvals">Open Approvals</a></p>` : ''}
    ${switchedOver ? links(view) : ''}
    ${switchedOver && open === null && (view.works === undefined || publicReplies(view.works))
      ? `${Array.isArray(models) && (models.length > 0 || selected !== '') ? modelSelect(view, selected, models) : ''}${modelNote(selected, models, view.works)}`
      : ''}
    ${controls !== '' ? `<div class="automation-ai-actions">${controls}</div>` : ''}
    ${open?.kind === 'switch-over' ? switchOverPanel(view, open) : ''}
    ${open?.kind === 'switch-back' ? switchBackPanel(view, open) : ''}
    ${open?.kind === 'auto-on' ? autoOnPanel(view, open) : ''}
    ${open?.kind === 'auto-off' ? autoOffPanel(view, open) : ''}
  </div>`;
};

/** D-410 slice 9's other half, its last part (ruling 27) — what it answers and its sales settings (§7.3, §7.4), on its
 *  own page: the block its dish's page shows after its settings while it is switched over, since its controls write
 *  only then. The controls its line had, which the page wires as it did there. */
export const renderAiAutomationAnswers = (view: AiAutomationLineView): string =>
  `<div class="automation-ai-answers" ${AI_AUTOMATION_ANSWERS_ATTR}="${e(view.dish_id)}">${playbookControls(view)}${followUpControls(view)}${invoiceControls(view)}${errandControls(view)}</div>`;

/** D-410 slice 12a, part 4 — a mail automation's follow-ups (ruling 29): whether it follows up the messages the owner
 *  watches and gives it, the note naming what on and off do. Off as a dish starts. */
const followUpControls = (view: AiAutomationLineView): string => {
  if (view.works !== undefined) return '';
  const locked = view.busy || !view.canChange;
  return `<div class="automation-ai-follow-ups">
    <p class="automation-ai-panel-title">Follow-ups</p>
    <label class="automation-ai-lead-need"><input type="checkbox" ${AI_AUTOMATION_FOLLOWS_UP_ATTR}="${e(view.dish_id)}"${
      view.settings?.follows_up === true ? ' checked' : ''}${locked ? ' disabled' : ''}>
      <span>${e(AI_AUTOMATION_OUTREACH_WORDS.setting)}</span></label>
    <p class="automation-ai-note">${e(AI_AUTOMATION_OUTREACH_WORDS.setting_note)}</p>
  </div>`;
};

/** D-410 slice 12c, its fourth part — a mail automation's errands (ruling 30): whether it asks the owner about the bills
 *  and renewals their packs record from their mail, the note naming what on and off do. Off as a dish starts. */
const errandControls = (view: AiAutomationLineView): string => {
  if (view.works !== undefined) return '';
  const locked = view.busy || !view.canChange;
  return `<div class="automation-ai-errands">
    <p class="automation-ai-panel-title">Errands</p>
    <label class="automation-ai-lead-need"><input type="checkbox" ${AI_AUTOMATION_HANDLES_ERRANDS_ATTR}="${e(view.dish_id)}"${
      view.settings?.handles_errands === true ? ' checked' : ''}${locked ? ' disabled' : ''}>
      <span>${e(AI_AUTOMATION_ERRAND_WORDS.setting)}</span></label>
    <p class="automation-ai-note">${e(AI_AUTOMATION_ERRAND_WORDS.setting_note)}</p>
  </div>`;
};

/** D-410 slice 12b, its fourth part — a mail automation's invoice reminders (§7.5): one choice naming each state, Off (as
 *  a dish starts) or On from a mailbox it reads, one that cannot be chosen saying why; what holds the one chosen; another
 *  automation that reminds instead; and what a client reads, each reminder as it goes, with its AI line. */
const invoiceControls = (view: AiAutomationLineView): string => {
  if (view.works !== undefined) return '';
  const words = AI_AUTOMATION_GETTING_PAID_WORDS;
  const from = view.settings?.reminds_invoices?.from;
  const read = view.reminderMailboxes ?? 'unavailable';
  const boxes = typeof read === 'object' ? read.mailboxes : [];
  const chosen = from === undefined ? undefined : boxes.find((box) => box.slug === from);
  const option = (value: string, text: string, selected: boolean, disabled: boolean): string =>
    `<option value="${e(value)}"${selected ? ' selected' : ''}${disabled ? ' disabled' : ''}>${e(text)}</option>`;
  const options = [
    option('', words.off, from === undefined, false),
    ...boxes.map((box) => option(box.slug,
      `${words.on_from(box.address)}${box.held !== undefined ? ` (${words.held_short[box.held]})` : ''}`,
      box.slug === from, box.held !== undefined && box.slug !== from)),
    // The one chosen, while the mailboxes are read or when they could not be: by its name, so the choice still says it.
    ...(from !== undefined && chosen === undefined ? [option(from, words.on_from(from), true, false)] : []),
  ].join('');
  const usable = boxes.some((box) => box.held === undefined);
  // Off, it can be switched on only from a mailbox that may be chosen; on, it can always be switched off.
  const locked = view.busy || !view.canChange || (from === undefined && !usable);
  const warnings = [
    ...(typeof read === 'object' && from === undefined && !usable ? [words.no_mailbox] : []),
    ...(chosen?.held !== undefined ? [words.held[chosen.held]] : []),
  ];
  const notes = [
    ...(read === 'reading' ? [words.reading] : read === 'unavailable' ? [words.unreadable] : []),
    ...(view.remindedBy !== undefined && from !== undefined ? [words.reminded_by(view.remindedBy)] : []),
  ];
  // Recued words a reminder itself, so it goes with the line of an email no AI wrote.
  const line = view.settings === undefined ? undefined : aiAutomationSentLine(view.settings);
  const samples = Array.from({ length: GETTING_PAID_TIMING.reminders }, (_, index) => {
    const sample = aiAutomationPaymentReminderSample(index + 1);
    return `<div class="automation-ai-reminder-text"><p class="automation-ai-reminder-subject">${e(sample.subject)}</p>
      <p class="automation-ai-reminder-body">${e(aiAutomationReplyWithAiLine(sample.body, line))}</p></div>`;
  }).join('');
  return `<div class="automation-ai-invoices">
    <p class="automation-ai-panel-title">Invoices</p>
    <label class="automation-ai-model"><span>${e(words.setting)}</span>
      <select ${AI_AUTOMATION_REMINDS_INVOICES_ATTR}="${e(view.dish_id)}"${locked ? ' disabled' : ''}>${options}</select></label>
    ${warnings.map((text) => `<p class="automation-ai-note automation-ai-note--error">${e(text)}</p>`).join('')}
    ${notes.map((text) => `<p class="automation-ai-note">${e(text)}</p>`).join('')}
    <p class="automation-ai-note">${e(`${words.setting_note} ${words.from_note}`)}</p>
    <details class="automation-ai-reminder-texts"><summary>${e(words.text)}</summary>
      <p class="automation-ai-note">${e(words.text_note)}</p>${samples}</details>
  </div>`;
};

/** Styles for the block, beside the grouped list's. */
export const AI_AUTOMATION_LINE_STYLES = `
.automation-ai { margin: 10px 0 0 16px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 10px; display: grid; gap: 8px; min-width: 0; }
.automation-ai-head { margin: 0; display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; font-size: 13px; min-width: 0; }
.automation-ai-title { font-weight: 600; }
.automation-ai-chip { border: 1px solid var(--border); border-radius: 999px; padding: 0 7px; font-size: 11px; color: var(--fg-muted); }
.automation-ai-chip--choose-model, .automation-ai-chip--model-gone { border-color: var(--danger); color: var(--danger); }
.automation-ai-chip--rehearsal { border-color: var(--accent); color: var(--accent); }
.automation-ai-chip--auto { border-color: var(--accent); background: var(--accent); color: var(--on-accent, #fff); }
.automation-ai-sentence { color: var(--fg-muted); overflow-wrap: anywhere; min-width: 0; }
.automation-ai-model { display: grid; gap: 4px; font-size: 12px; color: var(--fg-muted); max-width: 32rem; }
.automation-ai-model select { font: inherit; font-size: 13px; color: var(--fg); background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 6px 8px; min-height: 36px; max-width: 100%; }
.automation-ai-note { margin: 0; font-size: 12px; color: var(--fg-muted); overflow-wrap: anywhere; }
.automation-ai-lead-needs { margin: 0; padding: 0; border: 0; min-width: 0; display: flex; flex-wrap: wrap; gap: 4px 16px; font-size: 13px; }
.automation-ai-lead-needs legend { padding: 0; margin-bottom: 4px; font-size: 12px; color: var(--fg-muted); }
.automation-ai-lead-need { display: inline-flex; align-items: center; gap: 6px; min-height: 32px; }
.automation-ai-discount { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; color: var(--fg); font-size: 13px; }
.automation-ai-discount input { font: inherit; font-size: 13px; color: var(--fg); background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 6px 8px; min-height: 36px; width: 6rem; max-width: 100%; box-sizing: border-box; }
.automation-ai-discount input[aria-invalid="true"] { border-color: var(--danger); }
.automation-ai-note--error { color: var(--danger); }
.automation-ai-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.automation-ai-answers { display: grid; gap: 8px; min-width: 0; }
/* On its dish's page, whose own rule lets anything take the whole width: a list and a field keep their line's width. */
.automation-ai-answers .automation-ai-model, .automation-ai-answers .automation-ai-price input[type="text"] { max-width: 32rem; }
.automation-ai-links { margin: 0; display: flex; flex-wrap: wrap; gap: 4px 16px; font-size: 13px; }
.automation-ai-links a { display: inline-flex; align-items: center; gap: 4px; }
.automation-ai-panel { border-top: 1px solid var(--border); padding-top: 8px; display: grid; gap: 8px; }
.automation-ai-panel-title { margin: 0; font-weight: 600; font-size: 13px; }
.automation-ai-panel-list { margin: 0; padding-left: 18px; font-size: 13px; display: grid; gap: 4px; overflow-wrap: anywhere; }
.automation-ai-price { border-top: 1px solid var(--border); padding-top: 8px; display: grid; gap: 8px; min-width: 0; }
.automation-ai-hiring, .automation-ai-bookings, .automation-ai-follow-ups, .automation-ai-invoices, .automation-ai-errands { border-top: 1px solid var(--border); padding-top: 8px; display: grid; gap: 8px; min-width: 0; }
.automation-ai-reminder-texts { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; min-width: 0; font-size: 12px; }
.automation-ai-reminder-texts > summary { cursor: pointer; }
/* Its own margin: a gap on a <details> reaches its content only where the browser lays that content out as a grid. */
.automation-ai-reminder-text { border: 1px solid var(--border); border-radius: 8px; padding: 6px 8px; display: grid; gap: 4px; min-width: 0; margin-top: 6px; }
.automation-ai-reminder-subject { margin: 0; font-weight: 600; overflow-wrap: anywhere; }
.automation-ai-reminder-body { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.automation-ai-price input[type="text"] { font: inherit; font-size: 13px; color: var(--fg); background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 6px 8px; min-height: 36px; width: 100%; max-width: 32rem; box-sizing: border-box; }
.automation-ai-price .automation-ai-discount input[type="text"] { width: 8rem; }
.automation-ai-price .automation-ai-discount input[maxlength="3"] { width: 4.5rem; text-transform: uppercase; }
.automation-ai-price-inputs { margin: 0; padding: 0; border: 0; min-width: 0; display: grid; gap: 8px; }
.automation-ai-price-inputs legend { padding: 0; margin-bottom: 4px; font-size: 12px; color: var(--fg-muted); }
.automation-ai-price-tried { display: grid; gap: 4px; }
.automation-ai-price-agreed { display: grid; gap: 4px; margin-top: 4px; padding-top: 8px; border-top: 1px solid var(--border); min-width: 0; }
.automation-ai-price-quote { margin: 0; font-size: 13px; max-width: 32rem; min-width: 0; white-space: pre-wrap; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
@media (max-width: 640px) {
  .automation-ai { margin-left: 0; }
  .automation-ai-links a { min-height: 44px; }
  .automation-ai-model select { min-height: 44px; }
  .automation-ai-lead-needs { display: grid; grid-template-columns: 1fr 1fr; }
  .automation-ai-lead-need { min-height: 44px; }
  .automation-ai-discount input { min-height: 44px; }
  .automation-ai-price input[type="text"] { min-height: 44px; }
}
`;
