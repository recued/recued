/** D-410 slice 4a, part 2 — a case's Chat says whether its AI automation works it, and the owner takes it over or hands
 *  it back from there (§7; ruling 15). Read with `ai_automation.case.get` by the Chat's id, and again when the server says
 *  the case changed; a Chat that is no case shows nothing, and a server without the call is asked no more.
 *
 *  D-410 slice 4b — the rest of the case's header (§7, §17.2): its rank, playbook and state, its automation (a link to
 *  the dish's own page), what the automation read in it, and its items: each entry of its log with what became of it,
 *  why it asked or was refused, and in rehearsal what each preset would have done. D-410 part 5e — a sales case's price,
 *  as its automation's price recipe worked it out, or why it has none (§3.9). Each list starts closed, so on a phone
 *  the conversation stays in view, and each stays open across the Chat's redraws once opened. */
import {
  HIRING_TRACKERS, isDiscordCommentChannel, isDiscordSnowflake, isYouTubeCommentId, type CommentCaseLife,
  AI_AUTOMATION_CASE_VIEW_ACTIONS, AI_AUTOMATION_PLAYBOOK_WORDS, BOOKING_APP_NAMES, BOOKING_STATE_WORDS, COMMENT_STATE_WORDS, ERRAND_STATE_WORDS, GETTING_PAID_STATE_WORDS, STORE_ORDER_STATE_WORDS, TENANT_REQUEST_STATE_WORDS, RENT_STATE_WORDS, GETTING_PAID_TIMING, ORDER_STATE_WORDS, OUTREACH_STATE_WORDS, OUTREACH_TIMING, SALES_STATE_WORDS, SUPPORT_STATE_WORDS, aiAutomationActionWords, aiAutomationAskRows,
  aiAutomationCasePriceWords, aiAutomationPresetsRow, aiAutomationReadRows, incidentRankWords,
  type AiAutomationBookingKept, type AiAutomationCaseAction, type AiAutomationCaseView, type AiAutomationCaseWaiting, type AiAutomationHandBackResult,
  type AiAutomationLogEntry,
  type AiAutomationPlaybookId, type AiAutomationTakeOverResult,
} from '@recued/contracts';
import { formatClientDateTime } from '@recued/ui-shared';
// D-410 slice 12e, its fifth part — a tenant's request's line and a rent case's, and the owner's Done.
import {
  RENT_TIMING, TENANT_REPAIR_DETAIL_WORDS, TENANT_REQUEST_TIMING, tenantRepairMissing,
  type AiAutomationTenantRequestDoneResult,
} from '@recued/contracts';
import { formatGoesAt } from '@recued/ui-shared/approval-card';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { AI_ACTION_CORRECTION_STYLES, correctionControl, type CorrectAction } from '../automation/ai-automation-correction.js';
import { serializeShellRoute } from '../shell/route.js';

export const CHAT_AI_CASE_ATTR = 'data-chat-ai-case';
/** On each of the bar's controls, naming it. The Chat keeps the owner's focus on the bar across a redraw by it. */
export const CHAT_AI_CASE_CONTROL_ATTR = 'data-chat-ai-case-control';
/** What the owner's last control did, or why it could not. */
export const CHAT_AI_CASE_SAID_ATTR = 'data-chat-ai-case-said';

/** Take over; withdraw what still waits in a case already the owner's (the same call); hand back. D-410 slice 12e, its
 *  fifth part — and Done, on a tenant's request. */
export type AiAutomationCaseControl = 'take-over' | 'withdraw' | 'hand-back' | 'done' | 'cancel-visit';

/** D-410 slice 4b — on the header's line of facts: the case's rank, playbook and state, and its automation. */
export const CHAT_AI_CASE_FACTS_ATTR = 'data-chat-ai-case-facts';
/** D-410 slice 12a, part 4 — on the header's line of an outreach case's follow-ups. */
export const CHAT_AI_CASE_FOLLOW_UPS_ATTR = 'data-chat-ai-case-follow-ups';
/** D-410 slice 12c, its fourth part — an errand's case's line: its day, and what it waits for. */
export const CHAT_AI_CASE_ERRAND_ATTR = 'data-chat-ai-case-errand';
/** D-410 slice 12c, its fourth part — an errand's case, as its header says it (ruling 30): a bill's due day or a
 *  renewal's, and what it waits for: its ask's time, the owner's answer, or the company's confirmation. A case that waits
 *  on nothing (closed, or held by the owner) says nothing: its state says what became of it. `day`: a calendar day as
 *  the owner reads it; `when`: an instant. */
export const aiCaseErrandWords = (
  view: Pick<AiAutomationCaseView, 'life'>, when: (at: number) => string, day: (at: number) => string,
): string => {
  const life = view.life;
  if (life.playbook !== 'errand' || life.closed || life.handed_over) return '';
  const date = life.kind === 'bill' ? `Due ${day(life.due_at)}.` : `Decide by ${day(life.due_at)}.`;
  switch (life.state) {
    case 'noted':
      return life.kind === 'bill'
        ? `${date} If no email says it was paid, you are asked ${when(life.next_at)} whether you paid it.`
        : `${date} You are asked ${when(life.next_at)} whether to keep it or cancel it.`;
    case 'asked':
      return life.kind === 'bill' ? `${date} You were asked whether you paid it.` : `${date} You were asked whether to keep it or cancel it.`;
    case 'unpaid':
      return `${date} Not paid yet, you said: you are asked again ${when(life.next_at)}.`;
    case 'cancelling':
      return `${date} You chose to cancel it: the case waits for the company's confirmation.`;
    default:
      return '';
  }
};

/** A calendar day as the owner reads it, in their browser's locale. */
const dayWords = (at: number): string => {
  try {
    return new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(at);
  } catch {
    return new Date(at).toDateString();
  }
};

/** D-410 slice 12e, its fifth part — a day on the calendar (`YYYY-MM-DD`) as the owner reads it, the same day wherever
 *  they are: a visit's day and a rent's due day are days where the owner is, not instants. One that is no such day is
 *  shown as it is. */
const calendarDayWords = (date: string): string => {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(date);
  if (parts === null) return date;
  const at = Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));
  try {
    return new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
      .format(at);
  } catch {
    return date;
  }
};

/** "what is wrong, where and since when". */
const andWords = (words: readonly string[]): string =>
  words.length <= 1 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)!}`;

/** D-410 slice 12e, its fifth part — on a tenant's request's line, and on a rent case's. */
export const CHAT_AI_CASE_TENANT_ATTR = 'data-chat-ai-case-tenant';
export const CHAT_AI_CASE_RENT_ATTR = 'data-chat-ai-case-rent';

/** D-410 slice 12e, its fifth part — a tenant's request, as its header says it (rulings 32 and 34): what it still asks
 *  the tenant for, and when the repair comes to the owner all the same; the contractor asked, and when their silence is
 *  told to the owner; the visit booked, said even in a case the owner holds. A case held by the owner says nothing more,
 *  since its timers stop; nor does one closed, or with the owner: its state says what became of it. `when`: an instant;
 *  `day`: a calendar day as the owner reads it. */
export const aiCaseTenantRequestWords = (
  view: Pick<AiAutomationCaseView, 'life'>, when: (at: number) => string, day: (date: string) => string = calendarDayWords,
): string => {
  const life = view.life;
  if (life.playbook !== 'tenant_request' || life.closed) return '';
  if (life.repair_review === 'cancelled') return 'Visit cancelled. Arrange another visit or confirm the repair is done.';
  if (life.repair_review === 'completion') return 'The visit date has passed. Check whether the repair is done.';
  if (life.state === 'booked' && life.visit !== undefined) {
    const time = life.visit.time === undefined ? '' : `, at ${life.visit.time.replace('-', '–')}`;
    return `The contractor comes on ${day(life.visit.date)}${time}.`;
  }
  if (life.handed_over) return '';
  if (life.state === 'reported' && life.reported_at !== undefined) {
    const missing = tenantRepairMissing(life.details_read).map((name) => TENANT_REPAIR_DETAIL_WORDS[name]);
    if (missing.length === 0) return '';
    return `It asks the tenant ${andWords(missing)}. If they have not said it all by`
      + ` ${when(life.reported_at + TENANT_REQUEST_TIMING.owner_after_ms)}, the repair comes to you with what is known.`;
  }
  if (life.state === 'contractor_asked' && life.contractor_asked_at !== undefined) {
    const asked = `Recued asked the contractor for a day on ${when(life.contractor_asked_at)}.`;
    if (life.contractor_heard === true) return `${asked} They answered without a day Recued could read: you were told.`;
    if (life.contractor_late_told === true) return `${asked} They have not answered: you were told.`;
    return `${asked} If they have not answered by ${when(life.contractor_asked_at + TENANT_REQUEST_TIMING.contractor_late_ms)},`
      + ' you are told.';
  }
  return '';
};

/** D-410 slice 12e, its fifth part — a rent case, as its header says it (ruling 34): a reminder waiting for the owner's
 *  answer, or when the next is asked if rent is still owing then; and how many have gone, every month. A case that waits
 *  on nothing (closed, held by the owner, or theirs since the tenant wrote) says nothing: its state says what became of
 *  it. */
export const aiCaseRentWords = (
  view: Pick<AiAutomationCaseView, 'life'>, when: (at: number) => string, day: (date: string) => string = calendarDayWords,
): string => {
  const life = view.life;
  if (life.playbook !== 'rent' || life.closed || life.handed_over || (life.state !== 'watching' && life.state !== 'reminding')) {
    return '';
  }
  const of = String(RENT_TIMING.reminders);
  const gone = life.reminders === 0 ? '' : ` ${String(life.reminders)} ${life.reminders === 1 ? 'reminder has' : 'reminders have'} gone`
    + ' so far.';
  const rent = `the rent due on ${day(life.due_on)}`;
  if (life.reminded === true) return `Reminder ${String(life.slot)} of ${of}, for ${rent}, waits for your answer.${gone}`;
  return life.slot < RENT_TIMING.reminders
    ? `If ${rent} is still owing on ${when(life.next_at)}, you are asked to send reminder ${String(life.slot + 1)} of ${of}.${gone}`
    : `Both reminders for ${rent} are behind it. Next month's first is asked on ${when(life.next_at)}, if rent is owing then.${gone}`;
};

/** D-410 slice 12b, its fourth part — an invoice's case's reminders line. */
export const CHAT_AI_CASE_REMINDERS_ATTR = 'data-chat-ai-case-reminders';
/** D-410 part 5c, step 4c — on the header's line of a booking case's booking. */
export const CHAT_AI_CASE_BOOKING_ATTR = 'data-chat-ai-case-booking';
/** D-410 part 5e, step 4 — the owner's own quote in a case's price. */
export const CHAT_AI_CASE_QUOTE_ATTR = 'data-chat-ai-case-quote';
/** On the link to the case's automation: its dish's own page on the Automation page. */
export const CHAT_AI_CASE_AUTOMATION_ATTR = 'data-chat-ai-case-automation';
/** On the summary of each of the header's lists, naming it. The Chat keeps the owner's focus on the one they were on
 *  across a redraw. */
export const CHAT_AI_CASE_MORE_ATTR = 'data-chat-ai-case-more';
/** On each of the case's items: its log entry's id. */
export const CHAT_AI_CASE_ITEM_ATTR = 'data-chat-ai-case-item';

/** What the automation read in the case; what it did in it; the case's price. */
export type AiAutomationCaseMore = 'read' | 'items' | 'price' | 'comments';

/** D-410 part 5a — each playbook's states in the owner's words. */
const STATE_WORDS: Readonly<Record<AiAutomationPlaybookId, Readonly<Record<string, string>>>> = {
  support: SUPPORT_STATE_WORDS, sales: SALES_STATE_WORDS, booking: BOOKING_STATE_WORDS, order: ORDER_STATE_WORDS,
  outreach: OUTREACH_STATE_WORDS, getting_paid: GETTING_PAID_STATE_WORDS, errand: ERRAND_STATE_WORDS,
  store_order: STORE_ORDER_STATE_WORDS, tenant_request: TENANT_REQUEST_STATE_WORDS, rent: RENT_STATE_WORDS,
  // D-410 slice 12g — a comment's case.
  hiring: { requested: 'Process or interview', booked: 'Interview booked', moved: 'Interview moved', escalated: 'With you' },
  comment: COMMENT_STATE_WORDS,
};

/** The case's facts, as its header says them: "Important support case · Waiting on the customer", "Normal sales case ·
 *  A lead". A playbook or a state this app does not know says nothing rather than something wrong. */
export const aiCaseFacts = (view: Pick<AiAutomationCaseView, 'rank' | 'life'>): string => {
  const words = (table: Readonly<Record<string, string>>, key: string): string => (Object.hasOwn(table, key) ? table[key]! : '');
  const kind = [incidentRankWords(view.rank) ?? '', words(AI_AUTOMATION_PLAYBOOK_WORDS, view.life.playbook), 'case'].filter(Boolean).join(' ');
  if (view.life.playbook === 'comment' && view.life.closed) return `${kind} · Closed`;
  if (view.life.playbook === 'comment' && view.life.handed_over) return `${kind} · With you`;
  if (view.life.playbook === 'hiring' && view.life.closed) return `${kind} · Answered`;
  const state = Object.hasOwn(STATE_WORDS, view.life.playbook) ? words(STATE_WORDS[view.life.playbook]!, view.life.state) : '';
  return state !== '' ? `${kind} · ${state}` : kind;
};

/** D-410 part 5c, step 4c — a booking case's booking, as its header says it (§7.5): the one it keeps, at its app, and
 *  a call its app's gate holds for the owner's answer. Only a booking case keeps either (a support or sales case's life
 *  declares neither), so any other case, or one that keeps neither, says nothing. */
export const aiCaseBookingWords = (view: Pick<AiAutomationCaseView, 'life'>, when: (at: number) => string): string => {
  const life = view.life;
  const app = (id: AiAutomationBookingKept['app']): string => (Object.hasOwn(BOOKING_APP_NAMES, id) ? BOOKING_APP_NAMES[id] : 'its app');
  const words: string[] = [];
  if (life.playbook === 'hiring') {
    words.push(`${HIRING_TRACKERS[life.tracker]} candidate. You make every hiring decision and approve every offer.`);
  }
  if (life.booking !== undefined) words.push(life.playbook === 'hiring'
    ? `Interview at ${app(life.booking.app)} on ${when(life.booking.start)}.`
    : `Its booking: ${when(life.booking.start)}, at ${app(life.booking.app)}.`);
  const run = life.booking_run;
  if (run !== undefined) {
    const at = app(run.app);
    words.push(run.action === 'cancel' ? `Cancelling its booking at ${at} waits for your answer.`
      : run.start === undefined ? `A booking at ${at} waits for your answer.`
        : run.action === 'move' ? `Moving its booking to ${when(run.start)}, at ${at}, waits for your answer.`
          : `Booking ${when(run.start)}, at ${at}, waits for your answer.`);
  }
  return words.join(' ');
};

/** D-410 slice 12a, part 4 — an outreach case's follow-ups, as its header says them (ruling 29): how many went, and when
 *  the next goes, or the case closes, if nobody replies. A case that waits on nothing (closed, held by the owner, or past
 *  waiting) says nothing: its state says what became of it. */
export const aiCaseFollowUpWords = (view: Pick<AiAutomationCaseView, 'life'>, when: (at: number) => string): string => {
  const life = view.life;
  if (life.playbook !== 'outreach' || life.closed || life.handed_over || life.state !== 'waiting') return '';
  const of = OUTREACH_TIMING.follow_ups;
  const went = life.follow_ups === 0 ? '' : `Follow-up ${String(life.follow_ups)} of ${String(of)} went ${when(life.waiting_since)}. `;
  if (life.reminded === true) return `${went}Follow-up ${String(life.follow_ups + 1)} of ${String(of)} is due.`;
  const next = when(life.waiting_since + OUTREACH_TIMING.follow_up_after_ms);
  return life.follow_ups >= of
    ? `${went}If they do not reply by ${next}, the case closes.`
    : `${went}If they do not reply, follow-up ${String(life.follow_ups + 1)} of ${String(of)} goes ${next}.`;
};

/** D-410 slice 12b, its fourth part — an invoice's case's reminders, as its header says them (§7.5): how many went, and
 *  when the next goes, or the case becomes the owner's as overdue, if it is still unpaid. A case that waits on nothing
 *  (closed, or held by the owner) says nothing: its state says what became of it. */
export const aiCaseReminderWords = (view: Pick<AiAutomationCaseView, 'life'>, when: (at: number) => string): string => {
  const life = view.life;
  if (life.playbook !== 'getting_paid' || life.closed || life.handed_over) return '';
  const of = String(GETTING_PAID_TIMING.reminders);
  const went = life.reminders === 0 ? '' : `Reminders sent: ${String(life.reminders)} of ${of}. `;
  if (life.reminded === true) return `${went}Reminder ${String(life.slot)} of ${of} is due.`;
  const next = when(life.next_at);
  return life.slot >= GETTING_PAID_TIMING.reminders
    ? `${went}If it is still unpaid ${next}, the case is yours, as overdue.`
    : `${went}If it is still unpaid, reminder ${String(life.slot + 1)} of ${of} goes ${next}.`;
};

/** The heading of the case's items: how many, and whether only the newest came. */
export const aiCaseItemsHeading = (view: Pick<AiAutomationCaseView, 'actions'>): string =>
  view.actions.length >= AI_AUTOMATION_CASE_VIEW_ACTIONS
    ? `What it did (the newest ${String(view.actions.length)})`
    : `What it did (${String(view.actions.length)})`;

/** One item's line: what it was, what became of it, and when it was decided. */
export const aiCaseItemLine = (action: AiAutomationCaseAction): { readonly what: string; readonly rest: string } => {
  const { what, became } = aiAutomationActionWords(action);
  return { what, rest: ` · ${became} · ${formatClientDateTime(action.decided_at, { includeSeconds: false })}` };
};

/** The most of a case's name a list's line says: an email's subject can run to 200 characters. */
export const AI_CASE_NAME_SAID_MAX = 100;

/** An entry where a list holds many cases': an automation's log, or the asks that taught a rule. Its item's line, and
 *  the case it is from by its name, which the case's own items need not say. The name can be a stranger's words, an
 *  email's subject: one line, cut and in quotes; `about` is '' for a case with none. `said` is all of it, for what
 *  names the entry's own controls. */
export const aiLogEntryLine = (
  entry: AiAutomationLogEntry,
): { readonly what: string; readonly rest: string; readonly about: string; readonly said: string } => {
  const { what, rest } = aiCaseItemLine(entry);
  const name = Array.from((entry.case_name ?? '').replace(/\s+/gu, ' ').trim());
  const about = name.length === 0 ? ''
    : name.length > AI_CASE_NAME_SAID_MAX ? `“${name.slice(0, AI_CASE_NAME_SAID_MAX).join('').trimEnd()}…”` : `“${name.join('')}”`;
  return { what, rest, about, said: `${what}${rest}${about === '' ? '' : ` · About ${about}`}` };
};

/** Which case the entry is from, on a line of its own: "About “Do you ship to Ireland?”". Text and never a link, whatever
 *  it reads like, and apart from the words around it, so a name written right to left turns nothing but itself. */
export const fillAiLogEntryAbout = (doc: Document, line: HTMLElement, about: string): void => {
  line.textContent = '';
  line.hidden = about === '';
  if (about === '') return;
  const lead = doc.createElement('span');
  lead.textContent = 'About ';
  const name = doc.createElement('bdi');
  name.textContent = about;
  line.appendChild(lead);
  line.appendChild(name);
};

type RecentComment = NonNullable<AiAutomationCaseView['comments']>[number];

/** Build links only from the case's provider and channel. A message never supplies a URL. */
const commentLink = (doc: Document, life: CommentCaseLife, id: string, label: string): HTMLElement | undefined => {
  const { discord, video_id } = life;
  let url: URL;
  if (discord) {
    if (!isDiscordCommentChannel(discord) || !isDiscordSnowflake(id)) return undefined;
    url = new URL(`https://discord.com/channels/${discord.guild_id}/${discord.channel_id}/${id}`);
  } else {
    if (!isYouTubeCommentId(video_id) || !isYouTubeCommentId(id)) return undefined;
    url = new URL('https://www.youtube.com/watch');
    url.searchParams.set('v', video_id);
    url.searchParams.set('lc', id);
  }
  const link = doc.createElement('a');
  link.className = 'chat-ai-case-automation';
  link.setAttribute('href', url.href);
  link.setAttribute('target', '_blank');
  link.setAttribute('rel', 'noopener noreferrer');
  link.textContent = label;
  return link;
};

/** Limit the text in the summary's accessible name. The full question stays in the list. */
const commentPreview = (doc: Document, question: RecentComment): HTMLElement => {
  const line = doc.createElement('span');
  line.className = 'chat-ai-case-preview';
  const author = doc.createElement('bdi');
  author.textContent = question.name || 'Commenter';
  const text = doc.createElement('bdi');
  const words = Array.from(question.text.replace(/\s+/gu, ' ').trim());
  text.textContent = words.length > 160 ? words.slice(0, 160).join('') + '…' : words.join('');
  line.appendChild(author);
  line.appendChild(text);
  return line;
};

/** Each comment keeps the author's words separate from the link supplied by the case. */
const commentRows = (
  doc: Document, life: CommentCaseLife, comments: readonly RecentComment[], questions: readonly RecentComment[],
): HTMLElement => {
  const list = doc.createElement('dl');
  list.className = 'chat-ai-case-comments';
  for (const one of comments) {
    const row = doc.createElement('div');
    const header = doc.createElement('dt');
    const who = doc.createElement('span');
    const author = doc.createElement('bdi');
    author.textContent = one.by === 'owner' ? 'Your channel' : one.name || 'Commenter';
    const when = doc.createElement('span');
    when.textContent = formatClientDateTime(one.at, { includeSeconds: false });
    who.appendChild(author);
    who.appendChild(when);
    header.appendChild(who);
    if (one.unanswered_id && questions.includes(one)) {
      const link = commentLink(doc, life, one.unanswered_id, 'Unanswered ↗');
      const marker = link ?? doc.createElement('strong');
      marker.className = 'chat-ai-case-unanswered';
      if (link) {
        const source = life.discord ? 'message on Discord' : 'comment on YouTube';
        link.setAttribute('aria-label', `Open unanswered ${source} from ${author.textContent}`);
      } else marker.textContent = 'Unanswered';
      header.appendChild(marker);
    }
    const text = doc.createElement('dd');
    text.setAttribute('dir', 'auto');
    text.textContent = one.text;
    row.appendChild(header);
    row.appendChild(text);
    list.appendChild(row);
  }
  return list;
};

/** Rows as a list of terms, as an ask's card lays out why it asks; a price's as a receipt, its amounts to the right. */
const appendRows = (
  doc: Document, host: HTMLElement, rows: ReadonlyArray<{ readonly label: string; readonly value: string }>, price = false,
): void => {
  const list = doc.createElement('dl');
  list.className = price ? 'chat-ai-case-rows chat-ai-case-rows--price' : 'chat-ai-case-rows';
  for (const row of rows) {
    const line = doc.createElement('div');
    const label = doc.createElement('dt');
    label.textContent = row.label;
    const value = doc.createElement('dd');
    value.textContent = row.value;
    line.appendChild(label);
    line.appendChild(value);
    list.appendChild(line);
  }
  host.appendChild(list);
};

export interface AiAutomationCaseBar {
  /** Read this Chat's case again. Never repaints while the Chat renders: the bar repaints later, when what it shows
   *  changes. */
  refresh(sessionId: string | null): void;
  /** The server says a case changed (`ai_automation.case_changed`): read it again when it is the open Chat's. */
  changed(event: { readonly case_id: string; readonly chat_session_id?: string }): void;
  /** The bar for this Chat, or null when the Chat is no case (or the read has not answered). */
  build(doc: Document, sessionId: string | null): HTMLElement | null;
  /** D-410 slice 10 — this Chat's case's calls held for their time, as its last read listed them (`aiCaseWaiting`):
   *  none when the Chat is no case, or the read has not answered. */
  waiting(sessionId: string | null): readonly AiAutomationCaseWaiting[];
  dispose(): void;
}

const count = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

/** What the bar reads of a case. The Chat draws it while it renders, so an answer it cannot read is no case. */
const isCaseView = (value: unknown): value is AiAutomationCaseView => {
  if (value === null || typeof value !== 'object') return false;
  const view = value as { case_id?: unknown; life?: unknown; actions?: unknown };
  return typeof view.case_id === 'string' && view.life !== null && typeof view.life === 'object'
    && Array.isArray(view.actions);
};

/** The case's asks still waiting for the owner's answer, among the log entries its view carries: this many or more when
 *  it carries a full log. */
export const waitingAsks = (view: AiAutomationCaseView): { readonly count: number; readonly atLeast: boolean } => ({
  count: view.actions.filter((action) => action.decision === 'ask' && action.outcome === undefined).length,
  atLeast: view.actions.length >= AI_AUTOMATION_CASE_VIEW_ACTIONS,
});

/** D-410 slice 10 — the case's calls held for their time (Notify first, §4.1), as its view lists them. One this app
 *  cannot read is left out, so its card stays as any held write's rather than saying something wrong; an older server
 *  lists none. */
export const aiCaseWaiting = (view: Pick<AiAutomationCaseView, 'waiting'>): readonly AiAutomationCaseWaiting[] =>
  Array.isArray(view.waiting)
    ? view.waiting.filter((one: unknown): one is AiAutomationCaseWaiting => {
      if (one === null || typeof one !== 'object') return false;
      const item = one as { hold_run_id?: unknown; state?: unknown; goes_at?: unknown };
      return typeof item.hold_run_id === 'string' && (item.state === 'waiting' || item.state === 'going')
        && (item.goes_at === undefined || (typeof item.goes_at === 'number' && Number.isFinite(item.goes_at)));
    })
    : [];

/** When a call held for its time goes, as its card says it: "at 2:05 PM" on the day, else "on Tue, 8 Dec at 9:00 AM".
 *  Its notice's card and the tray say it alike (`formatGoesAt`). */
export const aiCaseGoesAt = (at: number, now: number): string => formatGoesAt(at, now);

/** D-410 slice 10 — a card whose call is held for its time, in words: its status, the line under its title, and its
 *  hint. It goes unless the owner stops it, so nobody is asked for a yes (§4.1); once its time came and nobody stopped
 *  it, it is going and nothing can stop it. */
export const aiCaseWaitingWords = (
  waiting: Pick<AiAutomationCaseWaiting, 'state' | 'goes_at'>, now: number,
): { readonly status: string; readonly scope: string; readonly hint: string } => {
  if (waiting.state === 'going') {
    return {
      status: 'Going ahead', scope: 'Nobody stopped it, so it is going',
      hint: 'Nobody stopped it in its time, so Recued is doing it now, and Chat will say when it is done.',
    };
  }
  if (waiting.goes_at === undefined) {
    return {
      status: 'Waiting to go', scope: 'Goes unless you stop it',
      hint: 'It goes unless you stop it: its time starts once Recued has told you. Stop it, or let it go now, with '
        + 'exactly these details.',
    };
  }
  const at = aiCaseGoesAt(waiting.goes_at, now);
  return {
    status: 'Waiting to go', scope: `Goes ${at} unless you stop it`,
    hint: `It goes ${at} unless you stop it. Stop it, or let it go now, with exactly these details.`,
  };
};

/** Where the case stands, for the owner. */
export const aiCaseStatus = (view: AiAutomationCaseView): string => {
  if (view.life.playbook === 'comment') {
    if (view.life.discord) {
      if (view.life.closed) return 'A new Discord reply can reopen this case.';
      return view.life.handed_over ? 'You have this case. Recued can still draft a reply here.'
        : 'You review every reply before it appears in the selected Discord channel.';
    }
    if (view.life.closed) return 'A new comment can reopen this YouTube thread.';
    return view.life.handed_over
      ? 'You have this thread. Recued can draft here while you reply on YouTube.'
      : 'You review each reply before it appears publicly on YouTube.';
  }
  if (view.life.playbook === 'hiring') {
    if (view.life.closed) return 'Answered. The candidate’s next email reopens this case.';
    return view.life.handed_over ? 'This candidate needs your reply.' : 'Recued can answer process questions and arrange interviews.';
  }
  const closed = view.life.closed ? ' It is closed: the customer\'s next email opens it again.' : '';
  return view.life.handed_over
    ? `This case is yours: its AI automation only drafts here, and you send.${closed}`
    : `An AI automation works this case.${closed}`;
};

/** What taking it over did (ruling 15). `alreadyYours`: the owner withdrew what still waited in a case already theirs.
 *  `where` names the case's Chat as the reader sees it: this Chat in it, its Chat from an ask (D-410 slice 4a, part 2). */
export const tookOverWords = (
  result: Pick<AiAutomationTakeOverResult, 'withdrawn' | 'drafts' | 'dropped'>, alreadyYours: boolean,
  where: 'this Chat' | 'its Chat' = 'this Chat',
): string => {
  const parts: string[] = [];
  if (result.withdrawn > 0) {
    const drafts = result.drafts === 0 ? ''
      : result.drafts === 1 ? `, and the reply among them is kept in ${where} as a draft`
        : `, and the ${String(result.drafts)} replies among them are kept in ${where} as drafts`;
    parts.push(`${count(result.withdrawn, 'ask', 'asks')} withdrawn${drafts}`);
  }
  if (result.dropped > 0) {
    parts.push(`${count(result.dropped, 'email', 'emails')} it had not worked yet ${result.dropped === 1 ? 'is' : 'are'} yours to answer`);
  }
  if (parts.length === 0) return alreadyYours ? 'Nothing was waiting any more.' : 'Taken over. Nothing was waiting.';
  return `${alreadyYours ? 'Done' : 'Taken over'}: ${parts.join('. ')}.`;
};

/** D-410 slice 12e, its fifth part — what Done did (ruling 32), said of the request as it was: closed, and a contractor
 *  asked or booked is the owner's to tell, since Recued tells them nothing. */
export const requestDoneWords = (before: Pick<AiAutomationCaseView, 'life'> | undefined): string =>
  before?.life.playbook === 'tenant_request' && (before.life.state === 'contractor_asked' || before.life.state === 'booked')
    ? 'Done: the request is closed. Recued does not tell the contractor: let them know it is no longer needed.'
    : 'Done: the request is closed.';

/** What handing it back did (ruling 15). */
export const handedBackWords = (result: Pick<AiAutomationHandBackResult, 'working_newest' | 'case'>): string =>
  result.case.life.playbook === 'comment'
    ? result.working_newest ? 'Recued will check the newest unanswered comment the next time it reads this channel.'
      : 'Recued will check the next comment in this thread.'
    : result.case.life.playbook === 'hiring'
    ? result.working_newest ? 'Recued is checking the candidate’s newest email.' : 'Recued will check the candidate’s next email.'
    : result.working_newest ? 'Handed back: it is working the customer\'s newest email.'
    : result.case.life.closed ? 'Handed back. It works the customer\'s next email, which opens the case again.'
      : 'Handed back: it works the customer\'s next email.';

const FAILED: Readonly<Record<AiAutomationCaseControl, string>> = {
  'take-over': 'Could not take it over',
  withdraw: 'Could not withdraw them',
  'hand-back': 'Could not hand it back',
  'cancel-visit': 'Could not record the cancellation',
  done: 'Could not mark it done',
};

export const createAiAutomationCaseBar = (deps: {
  read: (sessionId: string) => Promise<AiAutomationCaseView | null>;
  takeOver: (caseId: string) => Promise<AiAutomationTakeOverResult>;
  handBack: (caseId: string) => Promise<AiAutomationHandBackResult>;
  correct?: CorrectAction;
  /** D-410 slice 12e, its fifth part — the owner's Done on a tenant's request. Absent: none is offered. */
  visitCancelled?: (caseId:string, revision:string) => Promise<AiAutomationTenantRequestDoneResult>;
  done?: (caseId: string) => Promise<AiAutomationTenantRequestDoneResult>;
  repaint: () => void;
}): AiAutomationCaseBar => {
  let shown: { readonly sessionId: string; readonly view: AiAutomationCaseView } | null = null;
  /** The Chat the bar was last asked for. */
  let current: string | null = null;
  let busy: { readonly sessionId: string; readonly control: AiAutomationCaseControl } | null = null;
  let said: { readonly sessionId: string; readonly text: string } | null = null;
  let unavailable = false;
  let disposed = false;
  let generation = 0;
  /** Slice 4b — the header's lists the owner opened, in the Chat open now: each stays open across its redraws. */
  let opened: { readonly sessionId: string; readonly more: Set<AiAutomationCaseMore> } | null = null;
  const disclosure = (doc: Document, sessionId: string, name: AiAutomationCaseMore, heading: string, preview?: RecentComment): HTMLElement => {
    const box = doc.createElement('details');
    box.className = 'chat-ai-case-more';
    if (opened?.sessionId === sessionId && opened.more.has(name)) box.setAttribute('open', '');
    box.addEventListener('toggle', () => {
      if (opened?.sessionId !== sessionId) opened = { sessionId, more: new Set() };
      if ((box as HTMLDetailsElement).open) opened.more.add(name); else opened.more.delete(name);
    });
    const summary = doc.createElement('summary');
    summary.setAttribute(CHAT_AI_CASE_MORE_ATTR, name);
    summary.textContent = heading;
    if (preview) summary.appendChild(commentPreview(doc, preview));
    box.appendChild(summary);
    return box;
  };
  const paint = (): void => { if (!disposed) deps.repaint(); };
  const show = (next: typeof shown): void => {
    if (JSON.stringify(next) === JSON.stringify(shown)) return;
    // What a control said was true of the case as the control left it. The case read since is the same when the
    // change was the control's own; anything else (the server handed it over, another Chat opened) ends it.
    said = null;
    shown = next;
    paint();
  };

  const act = (control: AiAutomationCaseControl, sessionId: string, caseId: string): void => {
    if (busy !== null) return;
    busy = { sessionId, control };
    said = null;
    paint();
    const done = (text: string, next?: unknown): void => {
      if (disposed) return;
      busy = null;
      said = { sessionId, text };
      // The case as the call left it, over any read that started before the server answered.
      if (isCaseView(next) && current === sessionId) { generation += 1; shown = { sessionId, view: next }; }
      paint();
    };
    // D-410 slice 12e, its fifth part — what Done says is of the request as the owner saw it.
    const before = shown?.sessionId === sessionId ? shown.view : undefined;
    const markDone = deps.done;
    if (control === 'cancel-visit') {
      if (!deps.visitCancelled || !before?.visit_revision || before.case_id !== caseId) return done('Reopen the current visit.');
      void deps.visitCancelled(caseId,before.visit_revision).then(result =>
        done('Visit marked cancelled. The repair is with you. No email sent.',result.case),
        (error:unknown) => done(FAILED[control] + ' · ' + classifyRpcError(error).copy));
      return;
    }
    const call = control === 'hand-back'
      ? deps.handBack(caseId).then((result) => { done(handedBackWords(result), result.case); })
      : control === 'done' && markDone !== undefined
        ? markDone(caseId).then((result) => { done(requestDoneWords(before), result.case); })
        : deps.takeOver(caseId).then((result) => { done(tookOverWords(result, control === 'withdraw'), result.case); });
    call.catch((error: unknown) => { done(`${FAILED[control]}: ${classifyRpcError(error).copy}`); });
  };

  const bar: AiAutomationCaseBar = {
    refresh(sessionId) {
      const request = ++generation;
      current = sessionId;
      // Slice 4b — another Chat opened: its case's lists start closed.
      if (opened !== null && opened.sessionId !== sessionId) opened = null;
      if (sessionId === null || unavailable) return;
      void deps.read(sessionId).then((view) => {
        if (disposed || request !== generation) return;
        show(isCaseView(view) ? { sessionId, view } : null);
      }, (error: unknown) => {
        if (disposed || request !== generation) return;
        // An older server has no such call: stop asking it. Anything else (a dropped socket) keeps what is shown, so
        // the owner can still take the case over, and the next change reads it again.
        if (classifyRpcError(error).code === 'unknown_method') {
          unavailable = true;
          show(null);
        }
      });
    },
    changed(event) {
      if (current === null || unavailable) return;
      if (event.chat_session_id === current || (shown?.sessionId === current && shown.view.case_id === event.case_id)) {
        bar.refresh(current);
      }
    },
    build(doc, sessionId) {
      if (shown === null || sessionId === null || shown.sessionId !== sessionId) return null;
      const { view } = shown;
      const yours = view.life.handed_over === true;
      const box = doc.createElement('div');
      box.className = 'chat-ai-case';
      box.setAttribute(CHAT_AI_CASE_ATTR, yours ? 'yours' : 'working');
      box.setAttribute('role', 'group');
      box.setAttribute('aria-label', 'Its AI automation');
      const status = doc.createElement('p');
      status.className = 'chat-ai-case-status';
      status.textContent = aiCaseStatus(view);
      box.appendChild(status);
      // Slice 4b — its rank, playbook and state, and the automation that works it, linked to the dish's own page.
      const facts = doc.createElement('p');
      facts.className = 'chat-ai-case-facts';
      facts.setAttribute(CHAT_AI_CASE_FACTS_ATTR, '');
      const factWords = doc.createElement('span');
      factWords.textContent = aiCaseFacts(view);
      facts.appendChild(factWords);
      const automation = doc.createElement('a');
      automation.className = 'chat-ai-case-automation';
      automation.setAttribute(CHAT_AI_CASE_AUTOMATION_ATTR, view.automation_id);
      automation.setAttribute('href', serializeShellRoute('automation', 'dishes', view.automation_id));
      automation.textContent = view.automation_name ?? 'Its automation';
      const by = doc.createElement('span');
      by.textContent = view.automation_name !== undefined ? ' · Automation: ' : ' · ';
      facts.appendChild(by);
      facts.appendChild(automation);
      box.appendChild(facts);
      if (view.life.playbook === 'comment') {
        const life = view.life;
        const provider = life.discord ? 'Discord' : 'YouTube';
        const comments = view.variables_unread ? [] : view.comments ?? [];
        // Use the server's order and answer markers. A reply can be last and still leave a newer question open.
        const questions = life.closed || life.state === 'answered' ? [] : comments.filter(one => one.by === 'commenter'
          && (life.discord ? isDiscordSnowflake(one.unanswered_id) : isYouTubeCommentId(one.unanswered_id)));
        const latest = questions.at(-1);
        const target = latest?.unanswered_id ?? life.thread_id;
        const label = target !== life.thread_id ? `Open follow-up on ${provider}`
          : life.discord ? 'Open message on Discord' : 'Open thread on YouTube';
        const link = commentLink(doc, life, target, label);
        if (link) {
          const separator = doc.createElement('span');
          separator.textContent = ' · ';
          facts.appendChild(separator);
          facts.appendChild(link);
        }
        if (comments.length) {
          const heading = `Recent ${life.discord ? 'messages' : 'comments'} on ${life.connection} (${String(comments.length)})`
            + (latest ? ` · ${String(questions.length)} unanswered` : '');
          const thread = disclosure(doc, sessionId, 'comments', heading, latest);
          thread.appendChild(commentRows(doc, life, comments, questions));
          box.appendChild(thread);
        }
      }
      // Part 5c, step 4c — a booking case's booking: the one it keeps, and a call that waits for the owner's answer.
      const booked = aiCaseBookingWords(view, (at) => formatClientDateTime(at, { includeSeconds: false, includeWeekday: true }));
      if (booked !== '') {
        const line = doc.createElement('p');
        line.className = 'chat-ai-case-booking';
        line.setAttribute(CHAT_AI_CASE_BOOKING_ATTR, '');
        line.textContent = booked;
        box.appendChild(line);
      }
      // D-410 slice 12a, part 4 — an outreach case's follow-ups: how many went, and when the next goes.
      const followUps = aiCaseFollowUpWords(view, (at) => formatClientDateTime(at, { includeSeconds: false, includeWeekday: true }));
      if (followUps !== '') {
        const line = doc.createElement('p');
        line.className = 'chat-ai-case-booking';
        line.setAttribute(CHAT_AI_CASE_FOLLOW_UPS_ATTR, '');
        line.textContent = followUps;
        box.appendChild(line);
      }
      // D-410 slice 12b, its fourth part — an invoice's case's reminders: how many went, and when the next goes.
      const reminders = aiCaseReminderWords(view, (at) => formatClientDateTime(at, { includeSeconds: false, includeWeekday: true }));
      if (reminders !== '') {
        const line = doc.createElement('p');
        line.className = 'chat-ai-case-booking';
        line.setAttribute(CHAT_AI_CASE_REMINDERS_ATTR, '');
        line.textContent = reminders;
        box.appendChild(line);
      }
      // D-410 slice 12c, its fourth part — an errand's case: its day, and what it waits for.
      const errand = aiCaseErrandWords(view, (at) => formatClientDateTime(at, { includeSeconds: false, includeWeekday: true }), dayWords);
      if (errand !== '') {
        const line = doc.createElement('p');
        line.className = 'chat-ai-case-booking';
        line.setAttribute(CHAT_AI_CASE_ERRAND_ATTR, '');
        line.textContent = errand;
        box.appendChild(line);
      }
      // D-410 slice 12e, its fifth part — a tenant's request: what it asks, its contractor, its visit; a rent case: its
      // reminders.
      for (const [attr, words] of [
        [CHAT_AI_CASE_TENANT_ATTR, aiCaseTenantRequestWords(view, (at) => formatClientDateTime(at, { includeSeconds: false, includeWeekday: true }))],
        [CHAT_AI_CASE_RENT_ATTR, aiCaseRentWords(view, (at) => formatClientDateTime(at, { includeSeconds: false, includeWeekday: true }))],
      ] as const) {
        if (words === '') continue;
        const line = doc.createElement('p');
        line.className = 'chat-ai-case-booking';
        line.setAttribute(attr, '');
        line.textContent = words;
        box.appendChild(line);
      }
      const pending = busy !== null && busy.sessionId === sessionId ? busy.control : null;
      const row = (control: AiAutomationCaseControl, label: string, busyLabel: string, hint: string): void => {
        const line = doc.createElement('p');
        line.className = 'chat-ai-case-row';
        const button = doc.createElement('button');
        button.type = 'button';
        button.className = 'wc-button';
        button.setAttribute(CHAT_AI_CASE_CONTROL_ATTR, control);
        // Not `disabled`: a disabled button drops the owner's focus, which the Chat keeps on the bar across its redraw.
        button.setAttribute('aria-disabled', String(pending !== null));
        button.textContent = pending === control ? busyLabel : label;
        button.addEventListener('click', () => { act(control, sessionId, view.case_id); });
        line.appendChild(button);
        const words = doc.createElement('span');
        words.className = 'chat-ai-case-hint';
        words.textContent = hint;
        line.appendChild(words);
        box.appendChild(line);
      };
      if (!yours) {
        // Short: on a phone it shares the Chat's top with the linked email. What holding the case means, the bar
        // says once it is the owner's.
        row('take-over', 'Take over', 'Taking over…', view.life.playbook === 'comment'
          ? 'Withdraws pending replies and keeps the drafts here.'
          : 'Withdraws what waits in the case; a reply stays here as a draft.');
      } else {
        row('hand-back', 'Hand back', 'Handing back…', view.life.playbook === 'comment'
          ? 'Recued checks the newest unanswered comment again. You still approve each public reply.'
          : view.life.playbook === 'hiring'
          ? 'Recued checks the candidate’s newest unanswered email for a process question or interview request.'
          : 'It then works the customer\'s newest unanswered email.');
        const asks = waitingAsks(view);
        if (asks.count > 0) {
          const many = asks.count > 1 || asks.atLeast;
          row('withdraw', many ? 'Withdraw them' : 'Withdraw it', 'Withdrawing…',
            `${asks.atLeast ? `${String(asks.count)} or more asks` : count(asks.count, 'ask', 'asks')} it made still ${many ? 'wait' : 'waits'} for your answer; withdrawn, ${many ? 'any reply among them' : 'a reply'} stays here as a draft.`);
        }
      }
      // D-410 slice 12e, its fifth part — a tenant's request the owner says is done, held by them or not (ruling 32): after
      // who works it, which is the case's own control.
      if (deps.done !== undefined && view.life.playbook === 'tenant_request' && !view.life.closed) {
        const contractor = view.life.state === 'contractor_asked' || view.life.state === 'booked';
        if (view.life.state === 'booked' && view.life.visit && view.visit_revision && deps.visitCancelled)
          row('cancel-visit','Visit was cancelled','Updating visit…',
            'Record the cancellation for ' + calendarDayWords(view.life.visit.date) + '. Withdraw pending notices and keep the repair open. No email will be sent.');
        row('done', 'Mark done', 'Marking done…', `Closes the request, and withdraws an email to its contractor or a visit's`
          + ` notice still waiting for you.${contractor ? ' Recued does not tell the contractor.' : ''} The tenant's next email`
          + ' opens it again, unless it says the repair is done.');
      }
      if (said !== null && said.sessionId === sessionId) {
        const note = doc.createElement('p');
        note.className = 'chat-ai-case-said';
        note.setAttribute(CHAT_AI_CASE_SAID_ATTR, '');
        note.setAttribute('role', 'status');
        note.textContent = said.text;
        box.appendChild(note);
      }
      // D-410 part 5e — a sales case's price, line by line, and when it was worked out; or why it has none, in the
      // owner's words (§3.9). A case its automation prices nothing shows no list.
      const priced = view.price !== undefined ? aiAutomationCasePriceWords(view.price) : undefined;
      if (view.price !== undefined && priced !== undefined) {
        const list = disclosure(doc, sessionId, 'price', priced.heading);
        if (priced.rows.length > 0) {
          appendRows(doc, list, [
            ...priced.rows, { label: 'Worked out', value: formatClientDateTime(view.price.at, { includeSeconds: false }) },
          ], true);
        }
        for (const reason of priced.why) {
          const why = doc.createElement('p');
          why.className = 'chat-ai-case-hint';
          why.textContent = reason;
          list.appendChild(why);
        }
        // Step 4 — the owner's own quote, as a reply puts it in: their words and layout, its lines kept.
        if (priced.quote !== undefined) {
          const said = doc.createElement('p');
          said.className = 'chat-ai-case-hint';
          said.textContent = 'Your quote, which a reply puts in as your recipe wrote it:';
          const quote = doc.createElement('p');
          quote.className = 'chat-ai-case-quote';
          quote.setAttribute(CHAT_AI_CASE_QUOTE_ATTR, '');
          quote.textContent = priced.quote;
          list.appendChild(said);
          list.appendChild(quote);
        }
        box.appendChild(list);
      }
      // Slice 4b — what it read in the case (§7.1). A case it could not open says so; one where nothing was read yet
      // shows no list.
      const read = aiAutomationReadRows(view.variables);
      if (read.length > 0 || view.variables_unread === true) {
        const list = disclosure(doc, sessionId, 'read', view.variables_unread === true ? 'What it read' : `What it read (${String(read.length)})`);
        if (view.variables_unread === true) {
          const locked = doc.createElement('p');
          locked.className = 'chat-ai-case-hint';
          locked.textContent = 'Unlock Recued to see what it read in this case.';
          list.appendChild(locked);
        } else {
          appendRows(doc, list, read);
        }
        box.appendChild(list);
      }
      // Slice 4b — its items, newest first (§17.1): what each was and what became of it, then why, as its ask said it,
      // and in rehearsal what each preset would have done.
      if (view.actions.length > 0) {
        const list = disclosure(doc, sessionId, 'items', aiCaseItemsHeading(view));
        const items = doc.createElement('ol');
        items.className = 'chat-ai-case-items';
        for (const action of view.actions) {
          const item = doc.createElement('li');
          item.setAttribute(CHAT_AI_CASE_ITEM_ATTR, action.action_id);
          const head = doc.createElement('p');
          head.className = 'chat-ai-case-item-head';
          const line = aiCaseItemLine(action);
          const what = doc.createElement('strong');
          what.textContent = line.what;
          const rest = doc.createElement('span');
          rest.textContent = line.rest;
          head.appendChild(what);
          head.appendChild(rest);
          item.appendChild(head);
          if (action.grid !== undefined) {
            const presets = aiAutomationPresetsRow(action.grid);
            appendRows(doc, item, [...aiAutomationAskRows(action.grid, { inCase: false }), ...(presets !== undefined ? [presets] : [])]);
          }
          const correction = correctionControl(doc, view.automation_id, action, `${line.what}${line.rest}`,
            { surface: 'chat', correct: deps.correct });
          if (correction) item.appendChild(correction);
          items.appendChild(item);
        }
        list.appendChild(items);
        box.appendChild(list);
      }
      return box;
    },
    waiting(sessionId) {
      return shown === null || sessionId === null || shown.sessionId !== sessionId ? [] : aiCaseWaiting(shown.view);
    },
    dispose() { disposed = true; },
  };
  return bar;
};

export const AI_AUTOMATION_CASE_BAR_STYLES = `
${AI_ACTION_CORRECTION_STYLES}
.chat-ai-case { display:grid; grid-template-columns:minmax(0,1fr); gap:4px; margin:0 0 6px; padding:6px 8px; border:1px solid var(--border); border-radius:6px; font-size:13px; min-width:0; }
.chat-ai-case-status, .chat-ai-case-said, .chat-ai-case-facts, .chat-ai-case-booking { margin:0; color:var(--fg); min-width:0; overflow-wrap:anywhere; }
.chat-ai-case-facts { color:var(--muted); }
.chat-ai-case-automation { color:var(--accent); }
.chat-ai-case-more { min-width:0; }
.chat-ai-case-more > summary { cursor:pointer; min-height:24px; display:list-item; overflow-wrap:anywhere; }
.chat-ai-case-preview { display:flex; gap:8px; padding:4px 0; line-height:1.4; }
.chat-ai-case-preview bdi { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.chat-ai-case-preview bdi:first-child { max-width:35%; flex-shrink:0; font-weight:600; }
.chat-ai-case-more[open] .chat-ai-case-preview { display:none; }
.chat-ai-case-comments { margin:0; }
.chat-ai-case-comments > div { border-top:1px solid var(--border); padding:6px 0; }
.chat-ai-case-comments dt { display:flex; align-items:baseline; justify-content:space-between; gap:8px; }
.chat-ai-case-comments dt > span { display:flex; flex-wrap:wrap; align-items:baseline; gap:0 8px; min-width:0; color:var(--muted); font-size:12px; overflow-wrap:anywhere; }
.chat-ai-case-comments bdi { color:var(--fg); font-size:13px; font-weight:600; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.chat-ai-case-comments dd { margin:2px 0 0; overflow-wrap:anywhere; white-space:pre-wrap; }
.chat-ai-case-unanswered { flex:none; font-weight:600; color:var(--accent); line-height:24px; }
.chat-ai-case-more > dl, .chat-ai-case-more > ol, .chat-ai-case-more > p { margin-top:4px; max-height:40vh; overflow:auto; }
.chat-ai-case-rows { display:grid; grid-template-columns:minmax(0,1fr); gap:2px; margin:0; min-width:0; }
.chat-ai-case-rows > div { display:grid; grid-template-columns:minmax(64px,.3fr) minmax(0,1fr); gap:0 8px; min-width:0; }
.chat-ai-case-rows dt { color:var(--muted); min-width:0; overflow-wrap:anywhere; }
.chat-ai-case-rows dd { margin:0; min-width:0; overflow-wrap:anywhere; white-space:pre-wrap; }
.chat-ai-case-rows--price { max-width:34em; }
.chat-ai-case-rows--price > div { grid-template-columns:minmax(0,1fr) minmax(0,max-content); }
.chat-ai-case-rows--price dd { text-align:right; font-variant-numeric:tabular-nums; }
.chat-ai-case-items { list-style:none; margin:0; padding:0; display:grid; grid-template-columns:minmax(0,1fr); gap:8px; min-width:0; }
.chat-ai-case-items > li { min-width:0; padding-top:6px; border-top:1px solid var(--border); }
.chat-ai-case-item-head { margin:0 0 2px; min-width:0; overflow-wrap:anywhere; }
.chat-ai-case-row { display:flex; flex-wrap:wrap; align-items:center; gap:4px 8px; margin:0; min-width:0; }
.chat-ai-case-hint { flex:1 1 16em; min-width:0; color:var(--muted); overflow-wrap:anywhere; }
.chat-ai-case-quote { margin:0; max-width:34em; min-width:0; overflow-wrap:anywhere; white-space:pre-wrap; font-variant-numeric:tabular-nums; }
.chat-ai-case [aria-disabled="true"] { opacity:.6; cursor:progress; }
`;
