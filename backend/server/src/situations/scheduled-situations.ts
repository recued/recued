import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { recordFirstDigest } from './measures.js';
import { ASSET_LOAN_KIND, assetDateAt, calendarDayMs, dueDayIso, PURSUIT_CLASS_ID, PURSUIT_ENDINGS, pursuitIsMilestone, shiftAssetDate, dueSpan, zonedWallClockToEpochMs, type Task,
  type PursuitEnding,
  type ProactiveToday, type SituationAgendaSettings, type SituationAgendaStatus, type SituationCloseDaySettings, type SituationCloseDayStatus,
  type SituationCluster, type SituationDeliverySettings, type SituationDeliveryStatus, type SituationDigestLookAhead, type SituationItem,
  type SituationResult, type SituationStreamKind, type SituationStreamPreview, type SituationStreamSettings, type SituationStreamStatus,
  NOTIFICATION_DELIVERY_CHANNELS, type NotificationDeliveryChannel, occasionIsPrivate } from '@recued/contracts';
import type { NotificationSendArgs } from '../notification-handler.js';
import { dayTitle, dayWords } from './day-words.js';
import type { CalendarCollectionTable } from '../collections/calendar/calendar-table.js';
import type { SituationStore } from '../storage/situation-store.js';
import type { PromptSchedules } from '../prompt-schedules.js';
import { promptRanToItsEnd } from '../prompt-schedule-outcome.js';
import type { AssetReminderService } from './asset-reminder-service.js';
import type { AskDeliveryInput } from '@recued/notification';
import type { PromptSchedule, SituationRunTiming, SituationSuggestionsOutcome } from '@recued/contracts';
// D-410 slice 10, part 4 — the messages Notify first's cells wait for, as an automation's settings read them.
import type { AiAutomationDayMessage, AiAutomationDayMessagePart } from '@recued/contracts';
// D-410 slice 10 — the digest of what the AI automations did (§8).
import {
  AI_AUTOMATION_DIGEST_DEFAULT, OWNER_SETTINGS_WORDS, aiAutomationDigestLines, isAiAutomationDigestChoice, ownerSettingsSaid,
  type AiAutomationDigestChoice, type AiAutomationDigestEntry, type AiAutomationDigestSpan, type OwnerSettingsCount,
} from '@recued/contracts';
// D-410 slice 10, the digest's third step, its third part — its sentences' links to what each counted.
import { aiAutomationDigestMentions } from '@recued/contracts';
import { occasionWaitingForNext, pursuitCadence, pursuitDayOf, pursuitDays, pursuitDaysWords, pursuitMilestoneIdeas, pursuitPauseLiftedAt, pursuitStepRhythm, pursuitTargetKind, SITUATION_SUGGESTIONS_NOTES_MAX, type Asset, type YoursPursuitSchedule } from '@recued/contracts';
import { createPursuitDateAsks, createPursuitDateChecks, createPursuitEveningAsks, createPursuitRhythmChecks, dateAskDue } from './pursuit-evening-asks.js';
import { createPursuitMessages } from './pursuit-messages.js';
import { pursuitPausedUntil } from './pursuit-pause.js';
import { createPursuitMilestoneReviews, MILESTONE_REVIEW_HOLD_MS, milestoneCandidate, milestoneDue, pursuitFirstProgress } from './pursuit-milestones.js';
import { pursuitLastDone, pursuitMilestoneFacts, pursuitMilestonesAhead, pursuitNoDays, pursuitSchedule, pursuitSessions,
  pursuitStepScale } from './pursuit-schedule.js';
import { createPursuitStepOffers, pursuitDayMs, STEP_OFFER_HOLD_MS, stepAfterBreak, stepClauseOf, stepDueOn,
  type StepCandidate } from './pursuit-steps.js';
import { pursuitPace, pursuitTargetDone, pursuitTargetStanding, pursuitWholeOn } from './pursuit-pace.js';
import { OCCASION_NEXT_KIND } from './sources.js';
import { AGENDA_SUGGESTIONS_KEY, SUGGESTIONS_BACKSTOP_MS, SUGGESTIONS_CALL_STALL_MS, SUGGESTIONS_HEAD_START_MS, SUGGESTIONS_RUN_TOOLS, SUGGESTIONS_STALL_MS, SUGGESTIONS_TOOL_ROUNDS, WEEKLY_SUGGESTIONS_KEY, agendaSuggestionsPrompt, createAgendaSuggestions } from './agenda-suggestions.js';
import { claimPromptScheduleDone, DONE_TEXT_MAX_CHARS, promptScheduleDoneClaimed } from '../prompt-schedule-done.js';
import { isToolBudgetExhaustedAnswer } from '../chat-turn-budget.js';
import { answerOutsideApp } from '../chat-answer-outside-app.js';
import type { WorkEntityStore } from '../storage/work-entity-store.js';
import { createAssetOccurrenceStore } from '../storage/asset-occurrence-store.js';
import { createOccurrenceReminderStore } from '../storage/occurrence-reminder-store.js';
import { createProactiveHistoryStore } from '../storage/proactive-history-store.js';
import { createProactiveProposalStore } from '../storage/proactive-proposal-store.js';
import { calendarSeriesOccasionId } from './declared-occasions.js';
import { bookingInviteUid, occasionOwningEvent, occasionOwningInvite } from './occasion-calendar-sync.js';
import { createSituationDismissalStore } from '../storage/situation-dismissal-store.js';
import { releasedAtStop, settleWithin, STOP_GRACE_MS } from '../lifecycle/settle-within.js';
import type { SituationAccess } from './access.js';
import { ownerReadContext, type createSituationQuery, type SituationReadContext } from './query.js';
import { wholeSituationSnapshotAllowed } from './event-visibility.js';
import { occasionReminderOf, selectDayOfClusterItems, shouldSendDayOfCluster } from './notification-overlap-policy.js';
import { assetRenewal } from './asset-rule-timing.js';
import type { Collection } from '../collections/types.js';
import { isMirroredCollection } from '../collections/mirrored-collection.js';

export const DEFAULT_SITUATION_DELIVERY: Required<SituationDeliverySettings> = { frequency: 'weekly', weekday: 1, time: '08:00', day_of: true, look_ahead_days: 7 };
/** §15.7 amendment (2026-11-02) — the windows a digest may cover. Keyed by the contract's type,
 *  so a new length cannot be added there without being added here. */
const LOOK_AHEAD_DAYS: Readonly<Record<SituationDigestLookAhead, true>> = { 2: true, 3: true, 7: true, 14: true };
const isLookAhead = (value: unknown): value is SituationDigestLookAhead => typeof value === 'number' && Object.hasOwn(LOOK_AHEAD_DAYS, value);
/** A weekly digest covers at least a week: a shorter window leaves days no digest ever lists. */
const WEEKLY_MIN_LOOK_AHEAD = 7;
/** §15.7 amendment (2026-11-02, later) — the Agenda, off until the owner turns it on, and daily
 *  until they choose a week (2026-11-03). */
export const DEFAULT_SITUATION_AGENDA: Required<SituationAgendaSettings> = { enabled: false, time: '07:00', day: 'today', frequency: 'daily', weekday: 1, suggestions: false };
/** The Agenda's runs, daily and weekly alike. The Digest's status, send budget and retention
 *  leave them out, and the Agenda keeps its own, so the two never take each other's sends. */
const AGENDA_MODES = "('agenda','agenda_manual')";
/** D-343 slice 4 — Close the day, off until the owner turns it on, in the evening (§3.1). */
export const DEFAULT_SITUATION_CLOSE_DAY: Required<SituationCloseDaySettings> = { enabled: false, time: '21:00' };
/** Close the day's runs: kept apart from the Digest's and the Agenda's as theirs are from each other. */
const CLOSE_DAY_MODES = "('close_day','close_day_manual')";
/** D-340 slice 2 — the daily stream's runs and the weekly stream's, each a feature of its own. */
const STREAM_MODES = "('stream','stream_manual')";
const STREAM_WEEK_MODES = "('stream_week','stream_week_manual')";
/** Which feature a run is, by its mode: each keeps its own receipts, budget and retention. */
type RunFeature = 'digest' | 'agenda' | 'close_day' | 'stream' | 'stream_week' | AutomationDigestFeature;
const featureOf = (column: string): string =>
  `(CASE WHEN ${column} IN ${AGENDA_MODES} THEN 'agenda' WHEN ${column} IN ${CLOSE_DAY_MODES} THEN 'close_day'`
  + ` WHEN ${column} IN ${STREAM_MODES} THEN 'stream' WHEN ${column} IN ${STREAM_WEEK_MODES} THEN 'stream_week'`
  // D-410 slice 10 (§8) — the digest's own message, daily or weekly: each a feature of its own, so neither takes the old
  // Digest's sends, and each keeps its own last run.
  + ` WHEN ${column}='ai_automation_digest' THEN 'ai_automation_digest' WHEN ${column}='ai_automation_digest_week' THEN 'ai_automation_digest_week'`
  + ` ELSE 'digest' END)`;
/** D-410 slice 10 (§8, §17.1) — the digest's own message, by the stream whose time it keeps while that stream is off. */
type AutomationDigestFeature = 'ai_automation_digest' | 'ai_automation_digest_week';
const AUTOMATION_DIGEST_FEATURE: Readonly<Record<SituationStreamKind, AutomationDigestFeature>> =
  { daily: 'ai_automation_digest', weekly: 'ai_automation_digest_week' };
/** Where the digest's own message opens: the automations, each on its line. */
const AUTOMATION_DIGEST_LINK = '#automation/dishes';
/** D-340 slice 2 (§3.1) — a stream as it starts before anything is carried over: off, with the
 *  Agenda and Coming up checked, a week ahead, to every channel set up. */
export const DEFAULT_SITUATION_STREAM: SituationStreamSettings = { enabled: false, time: '07:30', day: 'today', weekday: 1,
  agenda: true, coming_up: true, look_ahead_days: 7, suggestions: false, suggestions_notes: '', due_today: false, include_private: false, reminders: false, channels: null };
/** D-340 §3.6 — a stream as the Agenda and Coming up carry over to it. With their defaults, a new server's: Due today each
 *  day, and Coming up on Mondays. */
const carriedStream = (kind: SituationStreamKind, agenda: Required<SituationAgendaSettings>, digest: Required<SituationDeliverySettings>): SituationStreamSettings => {
  const own = agenda.enabled && agenda.frequency === kind; const comingUp = digest.frequency === kind;
  const stream: SituationStreamSettings = { ...DEFAULT_SITUATION_STREAM, agenda: own, coming_up: comingUp, suggestions: own && agenda.suggestions,
    look_ahead_days: kind === 'weekly' && digest.look_ahead_days < WEEKLY_MIN_LOOK_AHEAD ? WEEKLY_MIN_LOOK_AHEAD : digest.look_ahead_days,
    due_today: kind === 'daily' && digest.day_of };
  if (own) return { ...stream, enabled: true, time: agenda.time, day: agenda.day, weekday: agenda.weekday };
  if (comingUp || stream.due_today) return { ...stream, enabled: true, time: digest.time, day: 'today', weekday: digest.weekday };
  return stream;
};
/** One listed thing: its record, and which of its dates. */
const refKey = ({ ref }: Pick<SituationItem, 'ref'>): string => JSON.stringify([ref.collection, ref.id, ref.field ?? null]);
/** Ruling 12 — the stream's message, by its day or its week. A reply that quotes it closes them. */
export const STREAM_DAY_TITLE = 'Your day'; export const STREAM_WEEK_TITLE = 'Your week';
const STREAM_FEATURE: Readonly<Record<SituationStreamKind, 'stream' | 'stream_week'>> = { daily: 'stream', weekly: 'stream_week' };
/** The evening notice's last line (§3.2). The model reads it in a quoted reply as the owner saw it. */
export const CLOSE_DAY_ASK = 'Reply to this with what you did.';
/** Ruling 21 — a day with nothing on still asks: the ritual keeps what was not planned too (ruling 7). */
export const CLOSE_DAY_NOTHING_ON = 'Nothing was on your agenda.';
/** A fuller day ends with a count and a link to Today. A week holds this many for each day. */
const AGENDA_MAX_LINES = 40;
/** D-338 — at most this many names on a day's birthdays or anniversaries line, then "and N more". */
const AGENDA_DATE_NAMES = 5;
/** "A", "A and B", "A, B and C", …, "A, B, C, D, E and 2 more". */
const namesLine = (names: readonly string[]): string => {
  const shown = names.slice(0, AGENDA_DATE_NAMES); const more = names.length - shown.length;
  const all = more > 0 ? [...shown, `${String(more)} more`] : shown;
  return all.length === 1 ? all[0]! : `${all.slice(0, -1).join(', ')} and ${all.at(-1)!}`;
};
const AGENDA_WEEK_DAYS = 7;
/** How many days before a trip a message tells of it again, when its passport check brought it up earlier. */
const TRIP_TOLD_AGAIN_DAYS = 7;
/** The most lines of one group the messages remember having told: the newest. */
const TOLD_LINES_KEPT = 60;
const HHMM = /^(?:[01]\d|2[0-3]):[0-5]\d$/u;
/** 2026-12-07 (D-343 §10.43) — the open tasks a close reads for its record to cite, and the days after it whose tasks come
 *  first (`closingTasks`). */
const CLOSING_TASKS_READ = 200;
const CLOSING_TASKS_SOON_DAYS = 14;
const isIsoWeekday = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 7;
/** A local date's ISO weekday, Monday=1. */
const isoWeekdayOf = (day: string): number => ((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
const shiftDays = (day: string, amount: number): string => shiftAssetDate(day, { amount: Math.abs(amount), unit: 'days' }, amount < 0 ? -1 : 1);
const ownerSource = { channel: 'chat', actor: 'user_self', user_id: 'owner', chat_session_id: 'scheduled-situations' } as const;
/** An asset's details, a trip's destination and days, and a pursuit's recorded days are read-time
 * context, not the situation: editing an attribute or a trip must not show a group again
 * as changed, and adding them to items must not make every saved group a new
 * revision. */
const CONTEXT_FIELDS: ReadonlySet<string> = new Set(['details', 'trip', 'context', 'recorded']);
const identity = (value: unknown): string => JSON.stringify(value, (key, field) => key === 'updated_at' || key === '__entity' || CONTEXT_FIELDS.has(key) ? undefined : field);
const withoutContext = (cluster: SituationCluster): SituationCluster =>
  ({ ...cluster, items: cluster.items.map(({ details: _details, trip: _trip, context: _context, recorded: _recorded, ...item }) => item) });
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
/** What a summary describes: the items and their values, not the verdicts a query
 * window gives them. Today and the brief read different windows, and a verdict
 * that moves with the window must neither hide a summary nor buy another one. */
const contentKey = (cluster: SituationCluster): string => hash(JSON.stringify(cluster.items
  .map(item => JSON.stringify([item.ref.collection, item.ref.id, item.ref.field ?? null, item.what.value, item.when.value, item.when_day ?? null,
    item.where.value?.key ?? null, item.who.value ?? null])).sort()));
/** What a trip, an event or an occasion is: the rest of its group belongs to it. */
const isEvent = (item: Pick<SituationItem, 'kind'>): boolean => ['booking', 'calendar', 'occasion'].includes(item.kind);
/** Something to do by its day, as the Agenda's "Due ·" is, or a date in Yours. */
const isToDo = (item: Pick<SituationItem, 'kind' | 'ref'>): boolean =>
  item.ref.collection === 'task' || item.ref.collection === 'commitment' || item.kind === 'asset_rule' || item.kind === ASSET_LOAN_KIND;
/** 2026-12-24 — a date in Yours that has none is a question ("When was it last done?"), which Yours asks. These messages
 * read "Check vehicle recall · Our blue car · date unknown", first and week after week. */
const isQuestion = (item: Pick<SituationItem, 'kind' | 'when' | 'reasons'>): boolean =>
  item.when.value === null && (item.kind === 'asset_rule' || item.reasons.includes('missing'));
/** D-340 §4 — a state shows on Today; these messages leave it out until the daily stream
 * gives it its own first section (D-340 slice 2). */
const isState = (item: Pick<SituationItem, 'kind'>): boolean => item.kind === 'asset_state';
/** How a line's date misses its group's own (§6.2), named by the event the group is about, as the query picks it: the
 * lines of every group run on together, so "this" would name nothing. A fit needs no words, nor does a group whose
 * event is not among its lines. 2026-12-24 — only an event: two things to do about one car or one meeting are not timed
 * for each other, and a line read "2027-01-15 · well before “Write to the council about the bins”". */
const missedBy = (item: SituationItem, cluster: SituationCluster, named: (anchor: SituationItem) => string): string => {
  if (item.reasons.includes('last_time')) return ' · from last time';
  const value = item.when.value; const span = cluster.span; const verdict = item.when.verdict;
  if (!value || !span || (verdict !== 'near' && verdict !== 'outside')) return '';
  const anchor = cluster.items.find(other => other !== item && Boolean(other.what.value) && other.when.value?.from === span.from && isEvent(other));
  const side = value.from > span.to ? 'after' : value.to < span.from ? 'before' : null;
  return anchor && side ? ` · ${verdict === 'near' ? 'shortly' : 'well'} ${side} ${named(anchor)}` : '';
};
interface RunRow { id: string; mode: string; day: string; at: number; state: string; attempts: number; text: string; delivered_to: string; mentions?: string;
  prepared_at?: number | null; suggestions?: string | null }
/** D-340 ruling 13 — a stream run's timing, for Today: none for a run before it. */
const timingOf = (row: RunRow): SituationRunTiming => ({ ...(typeof row.prepared_at === 'number' ? { prepared_at: row.prepared_at } : {}),
  ...(typeof row.suggestions === 'string' ? { suggestions: row.suggestions as SituationSuggestionsOutcome } : {}) });
/** D-338 §11 — a name in an Agenda's text and the record it opens in the app. */
type AgendaMention = { text: string; ref: { collection: string; id: string } };
/** D-410 slice 10 — the most links a message holds: the app drops every link of one that holds more
 *  (`safeMentions`, `apps/webclient/src/shell/text-with-mentions.ts`), so the digest's are left out rather than cost
 *  the Agenda's. */
const MESSAGE_MENTIONS_MAX = 100;
/** The names a run kept, for its Settings preview; none for a run before them or with none. */
const mentionsOf = (row: RunRow): { mentions?: AgendaMention[] } => {
  try {
    const list: unknown = JSON.parse(row.mentions ?? '[]');
    return Array.isArray(list) && list.length ? { mentions: list as AgendaMention[] } : {};
  } catch { return {}; }
};
/** The Digest's mailbox lines: each mail account that mirrors a mailbox, with its
 *  last good sync and whether it needs attention. An SMTP-only account syncs
 *  nothing, so it is not listed (`isMirroredCollection`). */
export const mailboxHealthOf = (collections: readonly Collection[], now: number) =>
  collections.filter(collection => collection.platform === 'mail' && isMirroredCollection(collection)).map(collection => {
    const health = collection.health(); return { name: collection.slug, last_success_at: health.last_indexed_at,
      needs_attention: health.error_count_24h > 0 || health.last_indexed_at === 0 || now - health.last_indexed_at > 86_400_000 || health.auth_state === 'expired' || health.auth_state === 'unauthorized' };
  });
/** D-340 ruling 13 — what a stream's message says in place of suggestions that did not come, in plain
 *  words: never an error's text. Suggestions that finish after it went are in Today and their
 *  conversation, never a notification of their own. */
export const SUGGESTIONS_MISSING = {
  stuck: 'Not ready this time: the AI stopped responding. If they finish, they will be in Today.',
  failed: 'Not made this time: the AI service did not respond.',
  unfinished: 'Not finished this time: the AI ran out of lookups.',
  approval: 'Waiting on your approval in Today.',
  not_started: 'Not made this time: they did not start.',
} as const;
type MissingSuggestions = keyof typeof SUGGESTIONS_MISSING;
/** D-410 slice 10 (§4.1) — one of Notify first's calls "Your day" carries: what it does, its case's name, the time it
 *  goes as the message says it, and its notice, an ask the message's one delivery carries. */
export interface StreamWaitingItem {
  readonly hold_run_id: string;
  readonly what: string;
  readonly case_name?: string;
  readonly goes_at: number;
  readonly ask: AskDeliveryInput['asks'][number];
}
/** What became of the message that carried them: not sent, reached the owner only in the app or nowhere, or reached
 *  them at `at`. */
export type StreamWaitingOutcome =
  | { readonly kind: 'not_sent' } | { readonly kind: 'not_reached' } | { readonly kind: 'reached'; readonly at: number };
/** D-410 slice 10 (§4.1) — Notify first's calls that wait for "Your day": read for the message, the oldest first and at
 *  most `room`, keeping nothing; kept as carried by it just before it goes, or none when one moved since it was read;
 *  told what became of it; and whether what it read still stands. */
export interface StreamWaitingToGo {
  read(room: number, at: number): Promise<{ readonly items: readonly StreamWaitingItem[]; readonly more: number }>;
  carry(items: readonly StreamWaitingItem[]): boolean;
  carried(items: readonly StreamWaitingItem[], outcome: StreamWaitingOutcome): Promise<void>;
  still(items: readonly StreamWaitingItem[]): boolean;
}
/** D-410 slice 10 — at most this many of Notify first's calls go in one "Your day"; the rest wait for the next. */
export const STREAM_WAITING_MAX = 10;
/** D-410 slice 10 (§8) — the digest, as the AI automation lends it. */
export interface StreamAutomationDigest {
  /** What each AI automation did in a span before `at`. */
  read: (span: AiAutomationDigestSpan, at: number) => readonly AiAutomationDigestEntry[] | Promise<readonly AiAutomationDigestEntry[]>;
  /** Whether the owner has an AI automation: with none, the digest is neither offered nor sent. */
  any: () => boolean;
  /** D-410 slice 10, its third step's second part (§8) — how many of the owner's own settings stand apart from Recued's
   *  proposals, said under what the automations did. Absent: not said. */
  settings?: () => OwnerSettingsCount;
}
/** D-410 slice 10 (§8, §11 Q3) — the setting that says where the digest goes: in "Your day", in "Your week", or nowhere.
 *  Not `digest`, which is the old Coming up message's. */
export const AI_AUTOMATION_DIGEST_SETTING = 'situations.ai_automation_digest';
/** The asks one delivery holds: its reminders' and what waits to go. */
const STREAM_ASKS_MAX = 20;

export const createScheduledSituations = (deps: {
  db: Database.Database; store: SituationStore; work: WorkEntityStore; query: ReturnType<typeof createSituationQuery>;
  timeZone: () => string; isVaultUnlocked: () => boolean; isQuiet: (at: number) => boolean;
  /** `quietHoursEndFor`: when a send set for this minute of day may go, if it
   *  falls inside quiet hours. Absent ⇒ each send waits only for its own time. */
  quietEnd?: (minute: number) => number | null;
  overview: () => Promise<Omit<ProactiveToday, 'situations' | 'occurrences'>>;
  send: (message: NotificationSendArgs) => Promise<{ delivered_to: readonly string[] }>;
  mailHealth?: () => Array<{ name: string; last_success_at: number; needs_attention: boolean }>;
  summarize?: (cluster: SituationCluster, authorize?: () => boolean) => Promise<string | undefined>;
  retainCited?: (clusters: readonly SituationCluster[]) => void;
  memoryAllowed?: (cluster: SituationCluster) => boolean;
  /** A person's name as the owner's contacts give it, for an id an item's `who` carries. */
  personName?: (id: string) => string | undefined;
  /** D-407 slice 2 — a person the owner keeps out of what Recued brings up (`contactExcludedFromProactive`): Today
   *  asks "When is the next one?" of no occasion with one, as the occasion source asks nothing of it either. */
  excludedPerson?: (id: string) => boolean;
  /** Whether a calendar event (by its record id) has fresh Meeting preparation notes, for the
   *  Agenda's "prep notes ready". Absent ⇒ the Agenda never says so. */
  prepNotesReady?: (calendarRecordId: string) => boolean;
  /** D-407 Q8 — the owner's calendars, by slug, so an event its own calendar marks private
   *  (`CanonicalEvent.marked_private`) is private here too. Absent ⇒ no event is. */
  calendars?: () => ReadonlyArray<{ slug: string; table: Pick<CalendarCollectionTable, 'getByRecordId'> }>;
  /** D-338 slice 3 — the scheduled prompts the Agenda's AI suggestions run as. Late, because the
   *  chat is composed first; absent ⇒ the suggestions are never set up. */
  promptSchedules?: () => PromptSchedules | undefined;
  /** D-340 slice 3 — the owner's reminders, which the daily stream carries when it is asked to. */
  reminders?: Pick<AssetReminderService, 'streamReminders' | 'sendWithStream' | 'streamLeadChannels'>;
  /** D-343 (2026-11-15) — keeps a message that went out (a stream's, the Agenda's, Close the day's) in
   *  the app's "Your day" conversation, as a notice the owner can reply to there. Late, because the
   *  chat is composed first; absent ⇒ nothing is kept. Never costs the send. */
  recordAppNotice?: () => ((notice: { title: string; text: string }) => Promise<void>) | undefined;
  /** D-340 ruling 13 — while a stream's message waits for its suggestions, it checks again this often
   *  rather than at the next minute's tick, so it goes within moments of them. Absent ⇒ the tick only. */
  suggestionsRecheckMs?: number;
  now?: () => number;
}) => {
  const now = deps.now ?? Date.now; let access: SituationAccess | undefined; let active: Promise<unknown> | undefined; let stopped = false;
  const occurrences = createAssetOccurrenceStore(deps.db); const points = createOccurrenceReminderStore(deps.db);
  const dismissals = createSituationDismissalStore(deps.db);
  // What an item's own reminder keeps private stays out of every message the brief
  // sends, as there: a sensitive asset, and an occasion the owner keeps private
  // (asset-reminder-service, occasion-clock-service; `occasionIsPrivate`, D-407 slice 3)
  // with the events of its yearly series; and an event its own calendar marks private
  // (D-407 Q8). Today, in the app, names them.
  // `gone` is what a record no longer on file counts as: a resolution's stored line
  // may outlive its record (a deleted occasion leaves none), so it is private there.
  const occasions = createProactiveHistoryStore(deps.db, createProactiveProposalStore(deps.db));
  // D-407 slice 4c (§4.2) — an occasion's own event is private as its occasion is, whatever the phone did to its marking.
  const ownerOf = occasionOwningEvent(deps.db);
  // D-407 slice 5 (§4.2, §10.1) — and the booking an emailed invite made, as the occasion that holds the invite's event.
  const ownerOfInvite = occasionOwningInvite(deps.db);
  const privateRecord = (ref: { collection: string; id: string }, gone = false): boolean => {
    if (ref.collection === 'asset') { const asset = deps.work.readAsset(ref.id); return asset ? asset.settings.sensitive === true : gone; }
    if (ref.collection === 'occasion') { const occasion = occasions.occasion(ref.id); return occasion ? occasionIsPrivate(occasion) : gone; }
    // An event's ref is `<calendar slug>:<record id>`, as the calendar source writes it. One
    // deleted since, or on a calendar since removed, counts as `gone` says, like the rest.
    if (ref.collection === 'calendar') {
      if (!deps.calendars) return false;
      const colon = ref.id.indexOf(':'); const slug = colon > 0 ? ref.id.slice(0, colon) : undefined;
      const row = slug === undefined ? null : deps.calendars().find(source => source.slug === slug)?.table.getByRecordId(ref.id.slice(colon + 1)) ?? null;
      if (!row) return gone;
      if (row.event.marked_private === true) return true;
      const owner = occasions.occasion(ownerOf(slug!, row.event.source_id) ?? '');
      if (owner) return occasionIsPrivate(owner);
      // D-407 slice 3 — an event of a yearly series follows the occasion the series declares, every year's.
      const series = occasions.occasion(calendarSeriesOccasionId(slug!, row));
      return series ? occasionIsPrivate(series) : false;
    }
    if (ref.collection === 'booking') {
      const booking = deps.work.readBooking(ref.id);
      // A booking no longer on file says nothing of the invite it came from: named, as every booking was before. Counted
      // as `gone`, every resolved booking's line (a trip over) read "a reminder in Yours".
      if (!booking) return false;
      const uid = bookingInviteUid(booking.source_extension_blob);
      const owner = uid === undefined ? null : occasions.occasion(ownerOfInvite(uid) ?? '');
      return owner ? occasionIsPrivate(owner) : false;
    }
    const row = ref.collection === 'commitment' ? occurrences.byCommitment(ref.id) : null;
    return row ? privateRecord({ collection: row.subject_kind === 'occasion' ? 'occasion' : 'asset', id: row.asset_id }, gone) : false;
  };
  /** An item is private when it, or a record it cites, is: a trip check cites the visas it lists. */
  const privateItem = (item: Pick<SituationItem, 'ref' | 'evidence'>, gone = false): boolean =>
    privateRecord(item.ref, gone) || item.evidence.some(ref => privateRecord(ref, gone));
  // D-338 — what the owner's notifications call a private item: the menu that holds it (the owner,
  // asked whether "Private reminder" told them anything: "Reminder in Yours", to match the menu).
  // A trip's passport check is in no list of Yours, only in Today (2026-12-24).
  const privateName = (item: Pick<SituationItem, 'kind'>): string => item.kind === 'travel_validity' ? 'trip check in Today' : 'reminder in Yours';
  const privateLine = (item: Pick<SituationItem, 'kind'>): string => privateName(item).replace(/^./u, first => first.toUpperCase());
  const named = (item: SituationItem, hides: (item: SituationItem) => boolean = privateItem): string =>
    hides(item) ? `a ${privateName(item)}` : `“${item.what.value}”`;
  /** D-340 slice 5 (§3.4) — what a message keeps private: every private item, unless the stream it
   *  goes in includes private items, which then names them in every part. */
  const hiderFor = (names = false) => (item: SituationItem, gone = false): boolean => !names && privateItem(item, gone);
  const dayOfAllowed =(cluster: SituationCluster): boolean => shouldSendDayOfCluster(cluster,
    id => deps.work.readCommitment(id)?.derivation === 'rule_emitted');
  deps.db.exec(`CREATE TABLE IF NOT EXISTS scheduled_situation_runs (
    id TEXT PRIMARY KEY, mode TEXT NOT NULL, day TEXT NOT NULL, at INTEGER NOT NULL, state TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0, text TEXT NOT NULL DEFAULT '', delivered_to TEXT NOT NULL DEFAULT '[]');
    CREATE TABLE IF NOT EXISTS scheduled_situation_seen (id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, sent_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS scheduled_situation_attempts (id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id TEXT NOT NULL, day TEXT NOT NULL, at INTEGER NOT NULL, mode TEXT NOT NULL, outcome TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS scheduled_situation_summaries (id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, summary TEXT NOT NULL);`);
  // D-338 §11 — the names an Agenda's text links in the app, kept with its run for Settings.
  if (!(deps.db.prepare('PRAGMA table_info(scheduled_situation_runs)').all() as { name: string }[]).some(column => column.name === 'mentions')) {
    deps.db.exec("ALTER TABLE scheduled_situation_runs ADD COLUMN mentions TEXT NOT NULL DEFAULT '[]'");
  }
  // 2026-12-24 — what of a group the overview told, line by line (`lines`), and what a day's note told (`note`).
  {
    const columns = new Set((deps.db.prepare('PRAGMA table_info(scheduled_situation_seen)').all() as { name: string }[]).map(column => column.name));
    for (const name of ['lines', 'note']) if (!columns.has(name)) deps.db.exec(`ALTER TABLE scheduled_situation_seen ADD COLUMN ${name} TEXT`);
  }
  // D-340 ruling 13 — when a stream run started preparing, and how its suggestions went.
  {
    const columns = new Set((deps.db.prepare('PRAGMA table_info(scheduled_situation_runs)').all() as { name: string }[]).map(column => column.name));
    if (!columns.has('prepared_at')) deps.db.exec('ALTER TABLE scheduled_situation_runs ADD COLUMN prepared_at INTEGER');
    if (!columns.has('suggestions')) deps.db.exec('ALTER TABLE scheduled_situation_runs ADD COLUMN suggestions TEXT');
  }
  // When the overview last listed each of its clusters. Only a trip's resolves, so
  // this is how retention tells a cluster that is over from one still shown. A
  // cluster from before the record began counts as listed then.
  const unrecorded = !deps.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='scheduled_situation_listed'").get();
  deps.db.exec('CREATE TABLE IF NOT EXISTS scheduled_situation_listed (id TEXT PRIMARY KEY, at INTEGER NOT NULL)');
  if (unrecorded) deps.db.prepare("INSERT OR IGNORE INTO scheduled_situation_listed(id,at) SELECT id,? FROM situations WHERE id LIKE 'situation-%'").run(now());
  const listed = deps.db.prepare('INSERT INTO scheduled_situation_listed(id,at) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET at=excluded.at');
  // What the owner chose. An older server stored a field it did not know as it came, so a
  // window that is not one of the choices reads as the default.
  const chosen = (): Required<SituationDeliverySettings> => {
    const value = { ...DEFAULT_SITUATION_DELIVERY, ...deps.store.readSetting<Partial<SituationDeliverySettings>>('situations.delivery', {}),
      frequency: deps.store.readSetting('digest.frequency', DEFAULT_SITUATION_DELIVERY.frequency) };
    return isLookAhead(value.look_ahead_days) ? value : { ...value, look_ahead_days: DEFAULT_SITUATION_DELIVERY.look_ahead_days };
  };
  // What the digest does. The frequency is also written alone (`yours.change` `settings.update`),
  // so a weekly digest is held to a week here, where every send and the status read it, and a
  // daily choice of fewer days comes back when the digest is daily again.
  const settings = (): Required<SituationDeliverySettings> => {
    const value = chosen();
    return value.frequency === 'weekly' && value.look_ahead_days < WEEKLY_MIN_LOOK_AHEAD ? { ...value, look_ahead_days: WEEKLY_MIN_LOOK_AHEAD } : value;
  };
  const setSettings = (patch: Partial<SituationDeliverySettings>): void => {
    const next = { ...chosen(), ...patch };
    if (!['daily', 'weekly', 'off'].includes(next.frequency) || !Number.isInteger(next.weekday) || next.weekday < 1 || next.weekday > 7
      || !/^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(next.time) || typeof next.day_of !== 'boolean' || !isLookAhead(next.look_ahead_days)) throw new Error('Choose a valid overview schedule');
    // Asked for outright, a weekly digest shorter than a week is refused rather than quietly
    // lengthened; a frequency changed alone keeps the window, which `settings` reads as above.
    if (patch.look_ahead_days !== undefined && next.frequency === 'weekly' && next.look_ahead_days < WEEKLY_MIN_LOOK_AHEAD)
      throw new Error(`A weekly digest looks at least ${WEEKLY_MIN_LOOK_AHEAD} days ahead`);
    deps.store.writeSetting('situations.delivery', next); deps.store.writeSetting('digest.frequency', next.frequency);
    deps.store.writeSetting('situations.schedule_changed_at', now());
  };
  // The Agenda's settings: each field as written, or its default when it is not one Recued accepts.
  // Settings saved before the weekly choice name no frequency, and read as daily.
  const agendaSettings = (): Required<SituationAgendaSettings> => {
    const stored = deps.store.readSetting<Partial<SituationAgendaSettings>>('situations.agenda', {});
    return { enabled: typeof stored.enabled === 'boolean' ? stored.enabled : DEFAULT_SITUATION_AGENDA.enabled,
      time: typeof stored.time === 'string' && HHMM.test(stored.time) ? stored.time : DEFAULT_SITUATION_AGENDA.time,
      day: stored.day === 'today' || stored.day === 'tomorrow' ? stored.day : DEFAULT_SITUATION_AGENDA.day,
      frequency: stored.frequency === 'daily' || stored.frequency === 'weekly' ? stored.frequency : DEFAULT_SITUATION_AGENDA.frequency,
      weekday: isIsoWeekday(stored.weekday) ? stored.weekday : DEFAULT_SITUATION_AGENDA.weekday,
      suggestions: typeof stored.suggestions === 'boolean' ? stored.suggestions : DEFAULT_SITUATION_AGENDA.suggestions };
  };
  /** D-338 — whether the Agenda lists `day` that morning or the evening before: a daily one lists
   *  every day so, and a weekly one the first day of its week (its weekday, or the day after when
   *  its week starts tomorrow). The "Due today" note leaves such a day to it. A weekly Agenda's
   *  other days keep their note: it listed them days before. */
  const agendaListsDay = (day: string): boolean => {
    const agenda = agendaSettings();
    if (!agenda.enabled) return false;
    if (agenda.frequency !== 'weekly') return true;
    const sent = agenda.day === 'today' ? day : shiftDays(day, -1);
    return ((new Date(`${sent}T00:00:00Z`).getUTCDay() + 6) % 7) + 1 === agenda.weekday;
  };
  // A save that names only some fields keeps the rest: a client from before the weekly choice
  // sends three, and a weekly agenda stays weekly.
  const setAgenda = (patch: Partial<SituationAgendaSettings>): void => {
    const next = { ...agendaSettings(), ...patch };
    if (typeof next.enabled !== 'boolean' || typeof next.time !== 'string' || !HHMM.test(next.time) || (next.day !== 'today' && next.day !== 'tomorrow')
      || (next.frequency !== 'daily' && next.frequency !== 'weekly') || !isIsoWeekday(next.weekday) || typeof next.suggestions !== 'boolean')
      throw new Error('Choose a valid agenda schedule');
    deps.store.writeSetting('situations.agenda', { enabled: next.enabled, time: next.time, day: next.day, frequency: next.frequency,
      weekday: next.weekday, suggestions: next.suggestions });
    deps.store.writeSetting('situations.agenda_changed_at', now());
  };
  // D-343 slice 4 — Close the day's settings, as the Agenda's are kept: each field as written, or its
  // default when it is not one Recued accepts.
  const closeDaySettings = (): Required<SituationCloseDaySettings> => {
    const stored = deps.store.readSetting<Partial<SituationCloseDaySettings>>('situations.close_day', {});
    return { enabled: typeof stored.enabled === 'boolean' ? stored.enabled : DEFAULT_SITUATION_CLOSE_DAY.enabled,
      time: typeof stored.time === 'string' && HHMM.test(stored.time) ? stored.time : DEFAULT_SITUATION_CLOSE_DAY.time };
  };
  const setCloseDay = (patch: Partial<SituationCloseDaySettings>): void => {
    const next = { ...closeDaySettings(), ...patch };
    if (typeof next.enabled !== 'boolean' || typeof next.time !== 'string' || !HHMM.test(next.time)) throw new Error('Choose a valid time to close the day');
    deps.store.writeSetting('situations.close_day', { enabled: next.enabled, time: next.time });
    deps.store.writeSetting('situations.close_day_changed_at', now());
  };
  // D-340 slice 2 — the streams (§3.1, ruling 11): the daily one and the weekly one, each its own
  // schedule. Each field as written, or its default when it is not one Recued accepts.
  const STREAMS_KEY = 'situations.streams';
  const storedStreams = (): Partial<Record<SituationStreamKind, Partial<SituationStreamSettings>>> | null =>
    deps.store.readSetting<Partial<Record<SituationStreamKind, Partial<SituationStreamSettings>>> | null>(STREAMS_KEY, null);
  /** Whether the streams took over from the Agenda and Coming up (§3.6): from then on they send, and
   *  the Agenda's and the Digest's own ticks do not. The server takes over when it starts. */
  const streamsActive = (): boolean => storedStreams() !== null;
  const isChannel = (value: unknown): value is NotificationDeliveryChannel =>
    typeof value === 'string' && (NOTIFICATION_DELIVERY_CHANNELS as readonly string[]).includes(value);
  const streamSettings = (kind: SituationStreamKind): SituationStreamSettings => {
    const stored = storedStreams()?.[kind] ?? {}; const base = DEFAULT_SITUATION_STREAM;
    const flag = (key: 'enabled' | 'agenda' | 'coming_up' | 'suggestions' | 'due_today' | 'include_private' | 'reminders'): boolean =>
      typeof stored[key] === 'boolean' ? stored[key] : base[key];
    const ahead = isLookAhead(stored.look_ahead_days) ? stored.look_ahead_days : base.look_ahead_days;
    return { enabled: flag('enabled'), time: typeof stored.time === 'string' && HHMM.test(stored.time) ? stored.time : base.time,
      day: stored.day === 'today' || stored.day === 'tomorrow' ? stored.day : base.day, weekday: isIsoWeekday(stored.weekday) ? stored.weekday : base.weekday,
      agenda: flag('agenda'), coming_up: flag('coming_up'),
      look_ahead_days: kind === 'weekly' && ahead < WEEKLY_MIN_LOOK_AHEAD ? WEEKLY_MIN_LOOK_AHEAD : ahead,
      suggestions: flag('suggestions'), due_today: kind === 'daily' && flag('due_today'), include_private: flag('include_private'),
      // 2026-12-05 (the owner's list, item 7) — the owner's notes for its AI suggestions.
      suggestions_notes: typeof stored.suggestions_notes === 'string' ? stored.suggestions_notes.slice(0, SITUATION_SUGGESTIONS_NOTES_MAX) : '',
      // D-340 slice 3 — the day's reminders go in a daily stream that lists that day.
      reminders: kind === 'daily' && stored.day !== 'tomorrow' && flag('reminders'),
      channels: Array.isArray(stored.channels) && stored.channels.length > 0 && stored.channels.every(isChannel) ? [...new Set(stored.channels)] : null };
  };
  /** 2026-12-14 (D-342 §79; the owner: "#1") — whether "Your week" leaves the pursuits to the mornings: while the daily
   *  stream sends with its AI suggestions, each morning offers a pursuit its step and its milestone idea. Live, both
   *  streams at 07:30 (their default) on a Monday, the two reads shared the marks (an offer held for an hour holds for
   *  any read in it), and "Your day" and "Your week" gave the same pursuits a step 2 of 2, at other times (piano at 10:00
   *  in one, 17:00 in the other), and the piano two milestone ideas. A step the week puts on a later day has nothing
   *  after it: that day's morning offers none (it was offered), and its evening asks once a How often. So the week
   *  reads no pursuit and offers none, and its answer settles no offer (`finishedSuggestions`); with no daily
   *  suggestions it does all three, as before. */
  const weekLeavesPursuits = (): boolean => { const daily = streamSettings('daily'); return daily.enabled && daily.agenda && daily.suggestions; };
  const streamChangedAt = (kind: SituationStreamKind): number => deps.store.readSetting<number>(`situations.stream_changed_at.${kind}`, 0);
  /** A save names what it changes and keeps the rest. A run whose time came before it is not caught
   *  up, as the Agenda's is not. */
  /** D-410 slice 10 (§8, §11 Q3) — `automations`: whether this stream's message holds the digest. `true` moves it here;
   *  `false` turns it off when it is here, and leaves it with the other stream's message when it is there. */
  const setStream = (kind: SituationStreamKind, patch: Partial<SituationStreamSettings>, automations?: boolean): void => {
    if (kind !== 'daily' && kind !== 'weekly') throw new Error('Choose the daily or the weekly stream');
    if (automations !== undefined && typeof automations !== 'boolean') throw new Error('Say whether it holds what your AI automations did');
    if (automations !== undefined && automationDigest === undefined) throw new Error('This server has no AI automations');
    if (!streamsActive()) throw new Error('This server has no streams yet');
    const merged: SituationStreamSettings = { ...streamSettings(kind), ...patch };
    // 2026-12-05 (the owner's list, item 7) — the notes, as words: trimmed, and no longer than the box holds.
    if (typeof merged.suggestions_notes !== 'string') throw new Error('Notes for the AI suggestions are words');
    const next: SituationStreamSettings = { ...merged, suggestions_notes: merged.suggestions_notes.trim() };
    if ((next.suggestions_notes ?? '').length > SITUATION_SUGGESTIONS_NOTES_MAX) {
      throw new Error(`Notes for the AI suggestions are at most ${String(SITUATION_SUGGESTIONS_NOTES_MAX)} characters`);
    }
    if (typeof next.enabled !== 'boolean' || typeof next.time !== 'string' || !HHMM.test(next.time) || (next.day !== 'today' && next.day !== 'tomorrow')
      || !isIsoWeekday(next.weekday) || [next.agenda, next.coming_up, next.suggestions, next.due_today, next.include_private, next.reminders].some(value => typeof value !== 'boolean')
      || !isLookAhead(next.look_ahead_days) || !(next.channels === null || (Array.isArray(next.channels) && next.channels.length > 0
        && next.channels.every(isChannel) && new Set(next.channels).size === next.channels.length)))
      throw new Error('Choose a valid stream schedule');
    if (kind === 'weekly' && next.look_ahead_days < WEEKLY_MIN_LOOK_AHEAD) throw new Error(`A weekly stream looks at least ${WEEKLY_MIN_LOOK_AHEAD} days ahead`);
    if (kind === 'weekly' && next.due_today) throw new Error('Due today goes with the daily stream');
    // D-340 slice 3 (§3.5) — reminders belong to a day, so they go in the daily stream, and only one
    // that lists that day: a stream that lists tomorrow goes the evening before.
    if (kind === 'weekly' && next.reminders) throw new Error('Reminders go with the daily stream');
    if (next.reminders && next.day === 'tomorrow') throw new Error('Reminders go with a stream that lists today');
    deps.store.writeSetting(STREAMS_KEY, { daily: streamSettings('daily'), weekly: streamSettings('weekly'), [kind]: next });
    deps.store.writeSetting(`situations.stream_changed_at.${kind}`, now());
    const was = automationDigestChoice();
    const choice: AiAutomationDigestChoice = automations === undefined ? was : automations ? kind : was === kind ? 'off' : was;
    // It moves to a stream only by that stream's Save, which marks the stream changed: its own message whose time came
    // before goes with the next one, as the stream's would.
    if (choice !== was) deps.store.writeSetting(AI_AUTOMATION_DIGEST_SETTING, choice);
  };
  // D-338 slice 3 — the state of a feature's own scheduled run at or after an instant (the Agenda's,
  // or a stream's): what its suggestions wait on, and say nothing after when it sent nothing. A Send
  // now is not one.
  const runSince = (mode: string) => (at: number): 'sent' | 'skipped' | 'pending' | undefined => {
    const row = deps.db.prepare('SELECT state FROM scheduled_situation_runs WHERE mode=? AND at>=? ORDER BY at DESC,rowid DESC LIMIT 1')
      .get(mode, at) as { state: string } | undefined;
    if (!row) return undefined;
    return row.state === 'sent' || row.state === 'uncertain' ? 'sent' : row.state === 'pending' || row.state === 'sending' ? 'pending' : 'skipped';
  };
  const suggestionsOf = (key: string, agendaRunSince: (at: number) => 'sent' | 'skipped' | 'pending' | undefined,
    streaming: () => boolean) => createAgendaSuggestions({
    db: deps.db, schedules: deps.promptSchedules ?? (() => undefined), key,
    readSetting: (name, fallback) => deps.store.readSetting(name, fallback),
    writeSetting: (name, value) => { deps.store.writeSetting(name, value); },
    timeZone: deps.timeZone, agendaRunSince, streaming });
  // The Agenda's suggestions, which are the daily stream's once the streams take over (D-340 §3.6:
  // they carry over with their conversation), and the weekly stream's own.
  const agendaSuggestions = suggestionsOf(AGENDA_SUGGESTIONS_KEY, at => runSince(streamsActive() ? 'stream' : 'agenda')(at), () => streamsActive());
  const weeklySuggestions = suggestionsOf(WEEKLY_SUGGESTIONS_KEY, runSince('stream_week'), () => true);
  const streamSuggestions: Readonly<Record<SituationStreamKind, typeof agendaSuggestions>> = { daily: agendaSuggestions, weekly: weeklySuggestions };
  /** A stream as the Agenda's settings word it: what its AI suggestions read, and its span. They
   *  come only with its Agenda. */
  // D-340 slice 4 — a stream's suggestions start ahead of it (`head_start`, §3.3).
  // 2026-12-05 (the owner's list, item 7) — and the owner's notes, which its request ends with.
  // 2026-12-25 (D-342 §106) — and when Close the day asks how the day went, for a step to be done by then.
  const asAgenda = (kind: SituationStreamKind, stream: SituationStreamSettings): Required<SituationAgendaSettings>
    & { names_private: boolean; head_start: true; notes: string; evening_at?: string } => {
    const evening_at = eveningAt();
    return { enabled: stream.enabled, time: stream.time, day: stream.day, frequency: kind, weekday: stream.weekday,
      suggestions: stream.agenda && stream.suggestions, names_private: stream.include_private, head_start: true,
      notes: stream.suggestions_notes ?? '', ...(evening_at !== undefined ? { evening_at } : {}) };
  };
  /** When Close the day goes, while it is on: none where quiet hours carry it to the next morning. */
  const eveningAt = (): string | undefined => {
    const { enabled, time } = closeDaySettings(); const { due, late } = dueTime({ time });
    return enabled && !late ? due : undefined;
  };
  // One feature's runs: the Digest's (its due-day notes and Send now included), the Agenda's,
  // Close the day's (D-343 slice 4), or a stream's (D-340 slice 2).
  const runsOf = (feature: RunFeature) => `${featureOf('mode')}='${feature}'`;
  const receipts = (feature: RunFeature) => {
    const named = feature === 'agenda' || feature === 'stream' || feature === 'stream_week';
    const row = deps.db.prepare(`SELECT * FROM scheduled_situation_runs WHERE ${runsOf(feature)} ORDER BY at DESC,rowid DESC LIMIT 1`).get() as RunRow | undefined;
    const sent = deps.db.prepare(`SELECT * FROM scheduled_situation_runs WHERE ${runsOf(feature)} AND state='sent' ORDER BY at DESC,rowid DESC LIMIT 1`).get() as RunRow | undefined;
    return { last_run: row ? { at: row.at, mode: row.mode, state: row.state, text: row.text, delivered_to: JSON.parse(row.delivered_to) as string[], ...(named ? mentionsOf(row) : {}), ...timingOf(row) } : null,
      last_sent: sent ? { at: sent.at, mode: sent.mode, text: sent.text, delivered_to: JSON.parse(sent.delivered_to) as string[], ...(named ? mentionsOf(sent) : {}), ...timingOf(sent) } : null,
      pending: (deps.db.prepare(`SELECT count(*) AS n FROM scheduled_situation_runs WHERE ${runsOf(feature)} AND state IN ('pending','sending')`).get() as { n: number }).n,
      uncertain: (deps.db.prepare(`SELECT count(*) AS n FROM scheduled_situation_runs WHERE ${runsOf(feature)} AND state='uncertain'`).get() as { n: number }).n };
  };
  const agendaStatus = (): SituationAgendaStatus => {
    const active = streamsActive(); const next = active ? null : nextAgenda();
    const conversation = active ? undefined : agendaSuggestions.conversation();
    return { settings: agendaSettings(), ...receipts('agenda'), ...(next === null ? {} : { next_at: next, time_zone: deps.timeZone() }),
      ...(conversation !== undefined ? { suggestions_session_id: conversation } : {}), close_day: closeDayStatus(),
      ...(active ? { streams: { daily: streamStatus('daily'), weekly: streamStatus('weekly'),
        // D-410 slice 10 (§8, §17.1) — where the digest goes, for Today to offer while there is an AI automation.
        ...(automationDigestOffered() ? { ai_automation_digest: automationDigestChoice() } : {}) } } : {}) };
  };
  const streamStatus = (kind: SituationStreamKind): SituationStreamStatus => {
    const next = nextStream(kind); const conversation = streamSuggestions[kind].conversation(); const settings = streamSettings(kind);
    return { settings, ...receipts(STREAM_FEATURE[kind]), ...(next === null ? {} : { next_at: next, time_zone: deps.timeZone() }),
      ...(conversation !== undefined ? { suggestions_session_id: conversation } : {}),
      // 2026-12-05 (the owner's list, item 7) — the request its AI suggestions run with, for the owner to read.
      suggestions_prompt: agendaSuggestionsPrompt(asAgenda(kind, settings)) };
  };
  const status = (): SituationDeliveryStatus => {
    if (streamsActive()) return { settings: settings(), ...receipts('digest'), streams: true };
    const next = nextDigest();
    return { settings: settings(), ...receipts('digest'), ...(next === null ? {} : { next_at: next, time_zone: deps.timeZone() }) };
  };
  const hhmm = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
  // When the digest is due on a day, and whose run that is. Shared by the tick that sends
  // it and the status that says when it next goes, so the two cannot disagree.
  const dueTime = (config: { time: string }): { due: string; late: boolean } => {
    // A time inside quiet hours goes out when they end: by its own time alone, an
    // evening time in a window past midnight never came round.
    const set = Number(config.time.slice(0, 2)) * 60 + Number(config.time.slice(3, 5));
    const end = deps.quietEnd?.(set) ?? null;
    return { due: end === null ? config.time : hhmm(end), late: end !== null && end < set };
  };
  const overviewRun = (config: SituationDeliverySettings, day: string, late: boolean, changedDay: string): string | null => {
    if (config.frequency === 'daily') return `overview:${day}`;
    if (config.frequency !== 'weekly') return null;
    // Carried past midnight, a weekly send goes the morning after its day, not
    // the morning of it.
    const sendDay = late ? shiftAssetDate(day, { amount: 1, unit: 'days' }, -1) : day;
    const weekday = isoWeekdayOf(sendDay);
    const weeklyDay = shiftAssetDate(sendDay, { amount: (weekday - config.weekday + 7) % 7, unit: 'days' }, -1);
    return weeklyDay >= changedDay ? `overview:${weeklyDay}` : null;
  };
  const changedDayIn = (zone: string): string => {
    const changedAt = deps.store.readSetting<number>('situations.schedule_changed_at', 0);
    return changedAt > 0 ? assetDateAt(changedAt, zone) : '0001-01-01';
  };
  /** §15.7 amendment — when a run set for `time` next goes, as `tickOnce` would send it: the
   *  first day from today whose run (`runFor`) is not done yet, at its due time, or now when that
   *  has passed. Inside quiet hours it waits for their end that day, else for the next day's
   *  run. Null when nothing can send. The Digest and the Agenda both read it. */
  const nextRunAt = (time: string, runFor: (day: string, late: boolean, zone: string) => string | null): number | null => {
    if (stopped || !access || !deps.isVaultUnlocked()) return null;
    const at = now(); const zone = deps.timeZone(); const today = assetDateAt(at, zone);
    const { due, late } = dueTime({ time });
    const done = deps.db.prepare("SELECT 1 FROM scheduled_situation_runs WHERE id=? AND state IN ('sent','skipped','uncertain')");
    const clock = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    for (let offset = 0; offset <= 8; offset++) {
      const day = shiftAssetDate(today, { amount: offset, unit: 'days' });
      const run = runFor(day, late, zone); if (!run || done.get(run)) continue;
      const dueAt = zonedWallClockToEpochMs(`${day}T${due}`, zone); if (dueAt === null) return null;
      const from = Math.max(dueAt, at); if (!deps.isQuiet(from)) return from;
      const minute = clock.format(from); const set = Number(minute.slice(0, 2)) * 60 + Number(minute.slice(3, 5));
      const end = deps.quietEnd?.(set) ?? null;
      if (end !== null && end > set) return zonedWallClockToEpochMs(`${day}T${hhmm(end)}`, zone);
    }
    return null;
  };
  const nextDigest = (): number | null => {
    const config = settings();
    if (config.frequency === 'off') return null;
    const changedDay = changedDayIn(deps.timeZone());
    return nextRunAt(config.time, (day, late) => overviewRun(config, day, late, changedDay));
  };
  /** The days a run lists, from `start` up to `end`. A daily run belongs to the day it goes
   *  (`slot`) and lists that day or the next; carried past midnight by quiet hours, it lists that
   *  morning's day either way. §15.7 amendment (2026-11-03): a weekly run belongs to the latest of
   *  its weekdays, counted from the day before when carried past midnight as the Digest's is, and
   *  lists seven days from that day or the next; carried past midnight, from that morning. */
  const agendaSpan = (agenda: Required<SituationAgendaSettings>, day: string, late: boolean): { slot: string; start: string; end: string } => {
    if (agenda.frequency === 'daily') {
      const start = agenda.day === 'tomorrow' && !late ? shiftDays(day, 1) : day;
      return { slot: day, start, end: shiftDays(start, 1) };
    }
    const sendDay = late ? shiftDays(day, -1) : day;
    const slot = shiftDays(sendDay, -((isoWeekdayOf(sendDay) - agenda.weekday + 7) % 7));
    const start = late || agenda.day === 'tomorrow' ? shiftDays(slot, 1) : slot;
    return { slot, start, end: shiftDays(start, AGENDA_WEEK_DAYS) };
  };
  // One agenda a day, keyed by the day it goes, as a daily digest is; a weekly one keyed by its
  // weekday until the next. A run whose time came before the owner last changed the Agenda is not
  // caught up: turned on in the evening, it starts with the next one rather than going at once.
  // One missed while the server was down still goes, a day's later that day and a week's later
  // that week, and lists only the days still to come.
  const agendaRun = (day: string, late: boolean, zone: string): { id: string; from: string; end: string } | null => {
    const agenda = agendaSettings(); const span = agendaSpan(agenda, day, late); const weekly = agenda.frequency === 'weekly';
    // When it fell due: a weekly time carried past midnight, the morning after its weekday.
    const dueAt = zonedWallClockToEpochMs(`${weekly && late ? shiftDays(span.slot, 1) : span.slot}T${dueTime(agenda).due}`, zone);
    if (dueAt === null || dueAt < deps.store.readSetting<number>('situations.agenda_changed_at', 0)) return null;
    return { id: weekly ? `agenda_week:${span.slot}` : `agenda:${span.slot}`, from: span.start > day ? span.start : day, end: span.end };
  };
  const nextAgenda = (): number | null => {
    const agenda = agendaSettings();
    return agenda.enabled ? nextRunAt(agenda.time, (day, late, zone) => agendaRun(day, late, zone)?.id ?? null) : null;
  };
  /** D-343 slice 4 — the evening notice for a day goes on that day, keyed by the day it closes.
   *  Carried past midnight by quiet hours it goes the next morning, still about the day before. A
   *  run whose time came before the owner last changed Close the day is not caught up: turned on at
   *  22:00, it starts the next evening, as the Agenda does. */
  const closeDayRun = (day: string, late: boolean, zone: string): { id: string; day: string } | null => {
    const dueAt = zonedWallClockToEpochMs(`${day}T${dueTime(closeDaySettings()).due}`, zone);
    if (dueAt === null || dueAt < deps.store.readSetting<number>('situations.close_day_changed_at', 0)) return null;
    const closes = late ? shiftDays(day, -1) : day;
    return { id: `close_day:${closes}`, day: closes };
  };
  const nextCloseDay = (): number | null => {
    const closing = closeDaySettings();
    return closing.enabled ? nextRunAt(closing.time, (day, late, zone) => closeDayRun(day, late, zone)?.id ?? null) : null;
  };
  const closeDayStatus = (): SituationCloseDayStatus => {
    const next = nextCloseDay();
    return { settings: closeDaySettings(), ...receipts('close_day'), ...(next === null ? {} : { next_at: next, time_zone: deps.timeZone() }) };
  };
  /** D-340 slice 2 — a stream's runs, as the Agenda's are: one a day keyed by the day it goes, a
   *  weekly one by its weekday until the next; not caught up when its time came before the owner
   *  last changed it, or before the streams took over. */
  const streamRun = (kind: SituationStreamKind, day: string, late: boolean, zone: string): { id: string; slot: string; from: string; end: string } | null => {
    const stream = streamSettings(kind); const span = agendaSpan(asAgenda(kind, stream), day, late);
    const dueAt = zonedWallClockToEpochMs(`${kind === 'weekly' && late ? shiftDays(span.slot, 1) : span.slot}T${dueTime(stream).due}`, zone);
    if (dueAt === null || dueAt < streamChangedAt(kind)) return null;
    return { id: `${STREAM_FEATURE[kind]}:${span.slot}`, slot: span.slot, from: span.start > day ? span.start : day, end: span.end };
  };
  /** D-340 slice 4 (§3.3) — the stream run that suggestions due at `due_at` start ahead of: the one on
   *  the day the stream goes, or the morning after when quiet hours carry its time past midnight. */
  const streamRunAhead = (kind: SituationStreamKind, due_at: number): { id: string; from: string; end: string } | null => {
    const zone = deps.timeZone(); const { late } = dueTime(streamSettings(kind));
    const day = assetDateAt(due_at + SUGGESTIONS_HEAD_START_MS, zone);
    return streamRun(kind, late ? shiftDays(day, 1) : day, late, zone);
  };
  /** D-340 slice 4 — what reads a scheduled run's answer, and the server's public address for "Talk it
   *  over": the chat is composed after the scheduler, so it is bound once it is. */
  let answers: { readAnswer(session_id: string, message_id: string): Promise<{ role: string; content: string } | undefined>;
    publicBaseUrl?(): string | null } | undefined;
  /** 2026-11-30 (the owner: "add the wait to the morning suggestions too") — when the wait of a suggestions
   *  run that waits out a pause of its AI source ends, by its turn: the run is then calling again, so the
   *  message waiting for it counts from there (`suggestionsGate`). Kept in memory: a restart ends the run. */
  const pauseWaits = new Map<string, number>();
  const notePauseWait = (turn_id: string, until: number): void => {
    for (const [turn, end] of pauseWaits) if (end < now() - 86_400_000) pauseWaits.delete(turn);
    pauseWaits.set(turn_id, until);
  };
  /** 2026-12-12 (D-342 §68; the owner: "5 min for a call") — when a suggestions run's latest model call started, by its
   *  turn: a call writes no row until it answers, so the message waiting for it counts a call in progress from its start
   *  ({@link SUGGESTIONS_CALL_STALL_MS}). Kept in memory, as {@link pauseWaits}: a restart ends the run. */
  const modelCalls = new Map<string, number>();
  const noteModelCall = (turn_id: string, started: number): void => {
    for (const [turn, at] of modelCalls) if (at < now() - 86_400_000) modelCalls.delete(turn);
    modelCalls.set(turn_id, started);
  };
  /** A stream's suggestions' latest run, finished with an answer: never a Run now, which the owner
   *  started in the app, nor one that ran out of its rounds before it finished. */
  const finishedSuggestions = async (kind: SituationStreamKind): Promise<{ text: string; session_id: string; schedule_id: string;
    turn_id: string; due_at: number } | null> => {
    const schedule_id = streamSuggestions[kind].scheduleId(); const schedules = deps.promptSchedules?.();
    if (!schedule_id || !schedules || !answers) return null;
    try {
      const schedule = await schedules.get(schedule_id);
      const outcome = schedule.last_outcome; const turn_id = schedule.last_turn_id;
      if (!promptRanToItsEnd(outcome) || !turn_id || !outcome?.message_id) return null;
      const run = deps.db.prepare('SELECT occurrence_id, due_at FROM chat_prompt_occurrences WHERE schedule_id=? AND turn_id=?')
        .get(schedule_id, turn_id) as { occurrence_id: string; due_at: number } | undefined;
      if (!run || run.occurrence_id.startsWith(`${schedule_id}:manual:`)) return null;
      const answer = await answers.readAnswer(schedule.session_id, outcome.message_id);
      if (!answer || answer.role !== 'assistant' || !answer.content.trim() || isToolBudgetExhaustedAnswer(answer.content)) return null;
      const text = answer.content.trim();
      // 2026-12-14 (D-342 §79) — a week that leaves the pursuits to the mornings offered no step, so its words settle none:
      //   the offers held in its hour are a morning's (an offer's window is a time, not a run). Live, its answer, which gave
      //   no step, settled that morning's two as left out, and they would have come again the next morning. (A milestone
      //   idea is kept only from words that give one, which a week that read no pursuit has none of.)
      const settles = kind !== 'weekly' || !weekLeavesPursuits();
      // 2026-12-01 — a step this run offered stands only if its suggestions carry it (`PursuitStepOffers.settle`): one a full
      // morning left out comes again the next morning it is due, rather than a week or a month on.
      if (settles) try {
        // 2026-12-16 (D-342 §84) — and by a milestone ahead on its path, for a line naming no word of its own.
        const ahead = (id: string): string[] => {
          const asset = deps.work.readAsset(id);
          return asset ? pursuitMilestonesAhead(asset, (part) => deps.work.listAssetChildren(part)).map((milestone) => milestone.name) : [];
        };
        for (const settled of stepOffers.settle(text, (id) => deps.work.readAsset(id)?.name, run.due_at - 60_000, run.due_at + STEP_OFFER_HOLD_MS, ahead)) {
          // By id: a pursuit's name may be private.
          if (settled.outcome !== 'carried') console.info(`[situations] the suggestions left out the step offered on pursuit ${settled.id}: `
            + 'offered again the next morning it is due');
        }
      } catch (error) { console.warn('[situations] the suggestions\' step offer was not settled', error); }
      // 2026-12-02 (the year time-lapse) — the milestone idea they gave the pursuit this run offered for a review, kept for
      //   its next review, a season on, to give a different one (`PursuitMilestoneReviews.said`).
      try {
        milestoneReviews.said(text, (id) => deps.work.readAsset(id)?.name, run.due_at - 60_000, run.due_at + MILESTONE_REVIEW_HOLD_MS);
      } catch (error) { console.warn('[situations] the suggestions\' milestone idea was not kept', error); }
      // The message and the Today card both show them as plain text, cut: the app's links as words, before that.
      return { text: answerOutsideApp(text), session_id: schedule.session_id, schedule_id, turn_id, due_at: run.due_at };
    } catch { return null; }
  };
  /** D-340 slice 4 (§3.3) — what a stream's run (`ahead`) carries of them: the run they started ahead
   *  of, not sent on its own already, nor carried by an earlier message. */
  const suggestionsFor = async (kind: SituationStreamKind, ahead: string) => {
    const run = await finishedSuggestions(kind);
    if (!run || streamRunAhead(kind, run.due_at)?.id !== ahead) return null;
    try { if (promptScheduleDoneClaimed(deps.db, run.schedule_id, run.turn_id)) return null; } catch { return null; }
    return run;
  };
  /** D-340 slice 4 (§3.3) — for Today: the daily stream's suggestions for the stream that goes today
   *  (they start ahead of it), whatever carried them, with their conversation. */
  const todaySuggestions = async (): Promise<{ text: string; session_id: string; day: string } | undefined> => {
    if (!streamsActive()) return undefined;
    const stream = streamSettings('daily');
    if (!stream.agenda || !stream.suggestions) return undefined;
    const run = await finishedSuggestions('daily'); const zone = deps.timeZone(); const today = assetDateAt(now(), zone);
    if (!run || assetDateAt(run.due_at + SUGGESTIONS_HEAD_START_MS, zone) !== today) return undefined;
    const chars = Array.from(run.text);
    return { text: chars.length > DONE_TEXT_MAX_CHARS ? `${chars.slice(0, DONE_TEXT_MAX_CHARS).join('')}…` : run.text,
      session_id: run.session_id, day: today };
  };
  /** D-410 slice 10 (§4.1) — Notify first's calls that wait for "Your day", and (step 2d) those that wait for Close the
   *  day, bound once the AI automation composes. */
  let waitingToGo: StreamWaitingToGo | undefined;
  let closingWaitingToGo: StreamWaitingToGo | undefined;
  /** D-410 slice 10 (§8) — the digest, bound once the AI automation composes. */
  let automationDigest: StreamAutomationDigest | undefined;
  /** Where the digest goes, the owner's choice: daily by default, and so while what is kept is not one of its choices. */
  const automationDigestChoice = (): AiAutomationDigestChoice => {
    const kept = deps.store.readSetting<unknown>(AI_AUTOMATION_DIGEST_SETTING, AI_AUTOMATION_DIGEST_DEFAULT);
    return isAiAutomationDigestChoice(kept) ? kept : AI_AUTOMATION_DIGEST_DEFAULT;
  };
  /** Whether the digest is offered: once the AI automation composes, while the owner has one. Not offered when that
   *  cannot be read, so neither Today nor the tick is held by it. */
  const automationDigestOffered = (): boolean => {
    if (automationDigest === undefined) return false;
    try { return automationDigest.any(); } catch (error) {
      console.warn('[situations] Whether you have an AI automation could not be read', error); return false;
    }
  };
  /** Whether a stream's delivery to `channels` reaches the owner on a channel of theirs besides the app. */
  const reachesOwner = async (channels: readonly NotificationDeliveryChannel[] | null): Promise<boolean> =>
    deps.reminders !== undefined && (await deps.reminders.streamLeadChannels(channels)).length > 0;
  /** D-410 slice 10 (§4.1) — whether "Your day" goes and reaches the owner beyond the app: the streams taken over, the
   *  daily one on, and its delivery reaching a channel of theirs besides the app. */
  const dayMessageReaches = async (): Promise<boolean> => {
    if (!streamsActive()) return false;
    const stream = streamSettings('daily');
    return stream.enabled && await reachesOwner(stream.channels);
  };
  /** D-343 §3.1 — where Close the day goes: the daily stream's channels once the streams took over, else every channel
   *  that is set up (null). */
  const closeDayChannels = (): NotificationDeliveryChannel[] | null => streamsActive() ? streamSettings('daily').channels : null;
  /** D-410 slice 10, step 2d (§4.1) — whether Close the day goes and reaches the owner beyond the app: on, and its
   *  delivery reaching a channel of theirs besides the app. */
  const closeDayMessageReaches = async (): Promise<boolean> => closeDaySettings().enabled && await reachesOwner(closeDayChannels());
  /** D-410 slice 10, part 4 (§4.1) — each message as an automation's settings read it: on or off; whether its delivery
   *  reaches the owner beyond the app, on or not, so the settings can say what turning it on does; its time; and what
   *  else it brings: "Your day"'s parts that are on (suggestions only with the Agenda, as it sends them), Close the day's
   *  none. The two `…Reaches` above are both, as the gate asks. */
  const dayMessageState = async (timing: 'your_day' | 'close_the_day'): Promise<AiAutomationDayMessage> => {
    if (timing === 'close_the_day') {
      const settings = closeDaySettings();
      return { on: settings.enabled, reaches: await reachesOwner(closeDayChannels()), time: settings.time, brings: [] };
    }
    const active = streamsActive(); const stream = streamSettings('daily');
    const brings: AiAutomationDayMessagePart[] = [
      ...(stream.agenda ? ['agenda' as const] : []), ...(stream.coming_up ? ['coming_up' as const] : []),
      ...(stream.due_today ? ['due_today' as const] : []), ...(stream.reminders ? ['reminders' as const] : []),
      ...(stream.agenda && stream.suggestions ? ['suggestions' as const] : []),
      // D-410 slice 10 (§8) — and the digest, when it goes daily.
      ...(automationDigest !== undefined && automationDigestChoice() === 'daily' ? ['automations' as const] : []),
    ];
    return { on: active && stream.enabled, reaches: active && await reachesOwner(stream.channels), time: stream.time, brings };
  };
  /** D-340 slice 3 — whether the daily stream will carry the owner's reminders still to go today: on,
   *  with Reminders, and its run for today still to come or still being sent. A run that settled
   *  (sent, skipped, given up) holds nothing more: a reminder due after it goes on its own. */
  const holdsReminders = (): boolean => {
    if (!streamsActive()) return false;
    const stream = streamSettings('daily');
    if (!stream.enabled || !stream.reminders) return false;
    const zone = deps.timeZone(); const day = assetDateAt(now(), zone);
    const run = streamRun('daily', day, dueTime(stream).late, zone);
    if (!run) return false;
    const state = (deps.db.prepare('SELECT state FROM scheduled_situation_runs WHERE id=?').get(run.id) as { state: string } | undefined)?.state;
    return state === undefined || state === 'pending' || state === 'sending';
  };
  const nextStream = (kind: SituationStreamKind): number | null => {
    const stream = streamSettings(kind);
    return streamsActive() && stream.enabled ? nextRunAt(stream.time, (day, late, zone) => streamRun(kind, day, late, zone)?.id ?? null) : null;
  };
  const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
  /** D-340 §3.6 — once, when the server starts: the streams take over from the Agenda and Coming up,
   *  each carrying over what the owner had, and from then on only the streams send.
   *  - The daily stream takes a daily Agenda's time and day, and a daily Coming up becomes its part;
   *    with no daily Agenda, Coming up's time is its time. Due today stays with it.
   *  - A weekly Agenda or Coming up becomes the weekly stream, the Agenda's weekday and time first.
   *  - AI suggestions carry over with their Agenda, and their conversation with them.
   *  - Each goes to every channel set up, as before, and neither is caught up the day it takes over.
   *  - A stream that folds in a Coming up that went at another time says so in its first message. */
  const takeOverStreams = (): void => {
    if (streamsActive()) return;
    const agenda = agendaSettings(); const digest = settings();
    const daily = carriedStream('daily', agenda, digest); const weekly = carriedStream('weekly', agenda, digest); const at = now();
    if (daily.agenda && daily.coming_up && digest.time !== daily.time) {
      deps.store.writeSetting('situations.stream_fold_note.daily', `Coming up now arrives with your Agenda at ${daily.time}.`);
    }
    if (weekly.agenda && weekly.coming_up && (digest.time !== weekly.time || digest.weekday !== weekly.weekday)) {
      deps.store.writeSetting('situations.stream_fold_note.weekly',
        `Coming up now arrives with your weekly Agenda, on ${WEEKDAY_NAMES[weekly.weekday - 1]!} at ${weekly.time}.`);
    }
    // A weekly Agenda's suggestions were kept under the Agenda's key: they are the weekly stream's now.
    if (weekly.suggestions) {
      deps.store.writeSetting(WEEKLY_SUGGESTIONS_KEY, deps.store.readSetting(AGENDA_SUGGESTIONS_KEY, {}));
      deps.store.writeSetting(AGENDA_SUGGESTIONS_KEY, {});
    }
    deps.store.writeSetting(STREAMS_KEY, { daily, weekly });
    deps.store.writeSetting('situations.stream_changed_at.daily', at); deps.store.writeSetting('situations.stream_changed_at.weekly', at);
  };
  /** 2026-12-24 (D-343 §10.65) — whether "Your day" and Close the day are as Recued starts them, for the app's one question
   *  after a pursuit is added: the daily stream as a new server has it, Close the day never saved, no ideas set up in "Your
   *  week" (which leaves the pursuits to the mornings once they offer them), and no AI automation, whose digest and waiting
   *  calls go by these messages' time and place. */
  const messagesAsStarted = (): boolean => {
    if (automationDigestOffered()) return false;
    const daily = streamSettings('daily'); const weekly = streamSettings('weekly');
    const started = carriedStream('daily', DEFAULT_SITUATION_AGENDA, DEFAULT_SITUATION_DELIVERY);
    return (Object.keys(started) as Array<keyof SituationStreamSettings>).every(key => JSON.stringify(daily[key]) === JSON.stringify(started[key]))
      && !(weekly.enabled && weekly.agenda && weekly.suggestions)
      && deps.store.readSetting<number>('situations.close_day_changed_at', 0) === 0;
  };
  const pursuitMessages = createPursuitMessages({ db: deps.db, store: deps.store, timeZone: deps.timeZone, asStarted: messagesAsStarted,
    daily: () => streamSettings('daily'), setDaily: patch => { setStream('daily', patch); },
    closing: closeDaySettings, setClosing: setCloseDay, goesAt: time => dueTime({ time }).due,
    next: () => ({ morning: nextStream('daily'), evening: nextCloseDay() }) });
  const collect = async (from: number, to: number, surface: 'today' | 'digest' | 'push', context: SituationReadContext): Promise<SituationResult> => {
    const opted = surface === 'digest' && deps.store.readSetting<string>('last_time.choice', 'unasked') === 'on';
    let leftOut = 0;
    const readContext: SituationReadContext = { ...context, last_time_opted_in: opted,
      // Nor is what its own reminder tells counted as still open: "1 more item", and it was the birthday just told.
      ...(surface === 'push' ? { projectClusterItems: items => {
        const kept = selectDayOfClusterItems(items.filter(item => !dismissals.hides(item, now()) && !isState(item) && !isQuestion(item)),
          id => deps.work.readCommitment(id)?.derivation === 'rule_emitted');
        leftOut += items.length - (kept?.length ?? 0); return kept;
      } } : {}),
      // Out before the group is cut to its few, or a question would take the place of something with a day; and out of
      // the count of what is still open, which Today would not show either.
      ...(surface === 'digest' ? { projectClusterItems: items => {
        const kept = items.filter(item => !dismissals.hides(item, now()) && !isState(item) && !isQuestion(item));
        leftOut += items.length - kept.length; return kept;
      } } : {}) };
    const result = await deps.query({ time: { from, to }, surface, include_last_time: opted }, readContext);
    result.omitted -= leftOut;
    // Each cluster asks again with its own date, place and people. The general
    // week cannot answer whether a near miss fits this particular trip.
    for (const cluster of result.clusters) {
      const when = cluster.span ?? { from, to }; const place = cluster.items.find(item => item.where.value)?.where.value;
      const people = [...new Set(cluster.items.flatMap(item => item.who.value ?? []))];
      const second = await deps.query({ time: when, subjects: cluster.subjects.length ? cluster.subjects : cluster.items.map(item => item.ref),
        ...(place ? { place } : {}), ...(people.length ? { people } : {}), surface, include_last_time: opted }, readContext);
      const refreshed = second.clusters.find(row => row.id === cluster.id);
      if (refreshed) Object.assign(cluster, refreshed);
    }
    // §15.4 — what the owner dismissed stays off the surfaces that interrupt them.
    const at = now();
    result.clusters = result.clusters.flatMap(cluster => {
      const items = cluster.items.filter(item => !dismissals.hides(item, at));
      return items.length ? [items.length === cluster.items.length ? cluster : { ...cluster, items }] : [];
    });
    return result;
  };
  const today = async (input: { now: number; before: number }): Promise<ProactiveToday> => {
    if (!deps.isVaultUnlocked()) throw new Error('Unlock Recued to open Today');
    if (!Number.isSafeInteger(input.now) || !Number.isSafeInteger(input.before) || input.before <= input.now
      || input.before - input.now > 14 * 86_400_000) throw new Error('Invalid Today window');
    const situations = await collect(input.now, input.before - 1, 'today', ownerReadContext);
    const questionIds = new Set(occurrences.all().filter(row => row.question).flatMap(row => row.commitment_id ? [row.commitment_id] : []));
    situations.clusters = situations.clusters.flatMap(cluster => {
      // D-407 slice 2 — "When is the next one?" has a section of its own, with its answer (`occasions_waiting`).
      const items = cluster.items.filter(item => !questionIds.has(item.ref.id) && item.kind !== OCCASION_NEXT_KIND
        && !(item.kind === 'asset_rule' && item.reasons.includes('missing') && item.when.value === null));
      return items.length ? [{ ...cluster, items }] : [];
    });
    // Canonical commitments are returned by reference, never a second lifecycle
    // in a reminder row. The client decides its own local-day group.
    const visibleOccurrences: ProactiveToday['occurrences'] = [];
    const history = createProactiveHistoryStore(deps.db, createProactiveProposalStore(deps.db));
    for (const row of occurrences.all()) {
      if (!row.commitment_id) continue;
      if (row.subject_kind === 'occasion') {
        const commitment = deps.work.readCommitment(row.commitment_id); const occasion = history.occasion(row.asset_id);
        if (!commitment || commitment.lifecycle_state !== 'pending' || !occasion || occasion.source_active === false) continue;
        // The query already applied contact marks, date/place suppressions and
        // source permissions; this is a link to that same visible obligation.
        if (!situations.clusters.some(cluster => cluster.items.some(item => item.ref.collection === 'commitment' && item.ref.id === commitment.id))) continue;
        visibleOccurrences.push({ id: row.id, asset_id: row.asset_id, asset_name: occasion.title, subject_kind: 'occasion', question: false,
          reminders_started: points.control(row.id).last_notified_on !== null, commitment, ...(occasion.sphere ? { sphere: occasion.sphere } : {}) }); continue;
      }
      const commitment = deps.work.readCommitment(row.commitment_id); const asset = deps.work.readAssetEffective(row.asset_id);
      if (!commitment || commitment.lifecycle_state !== 'pending' || !asset) continue;
      // §15.7 (2026-10-24) — a renewal says so, and whether the owner acknowledged its latest reminder.
      const rule = asset.rules.find(item => item.id === row.rule_id); const renewal = rule ? assetRenewal(asset, rule) : null;
      visibleOccurrences.push({ id: row.id, asset_id: row.asset_id, asset_name: asset.name, question: row.question,
        reminders_started: points.control(row.id).last_notified_on !== null, commitment,
        ...(asset.sphere_override ?? asset.sphere ? { sphere: asset.sphere_override ?? asset.sphere } : {}),
        ...(renewal?.current === row.cycle ? { renewal, ...(points.acknowledged(row.id) ? { acknowledged: true as const } : {}) } : {}) });
    }
    const summaries: Record<string, string> = {};
    for (const cluster of situations.clusters) {
      const cached = deps.db.prepare('SELECT fingerprint,summary FROM scheduled_situation_summaries WHERE id=?').get(cluster.id) as { fingerprint: string; summary: string } | undefined;
      if (cached?.fingerprint === contentKey(cluster)) summaries[cluster.id] = cached.summary;
    }
    // An item names people by id (§6.2); Today shows the names.
    const ids = new Set(situations.clusters.flatMap(cluster => cluster.items.flatMap(item => item.who.value ?? [])));
    const people = deps.personName ? Object.fromEntries([...ids].flatMap(id => { const name = deps.personName!(id); return name ? [[id, name]] : []; })) : undefined;
    // D-407 slice 2 — the occasions waiting for their next date, each with the day it last happened.
    const day = assetDateAt(input.now, deps.timeZone());
    const occasions_waiting = history.occasions(10_000).flatMap(occasion => {
      const last = occasion.muted || occasion.source_active === false || occasion.people.some(id => deps.excludedPerson?.(id) === true)
        ? undefined : occasionWaitingForNext(occasion, day);
      return last === undefined ? [] : [{ id: occasion.id, title: occasion.title, last_on: last }];
    });
    return { ...await deps.overview(), situations, occurrences: visibleOccurrences, occasions_waiting,
      ...(Object.keys(summaries).length ? { summaries } : {}), ...(people ? { people } : {}) };
  };
  type DigestMode = 'overview' | 'day_of' | 'manual';
  /** What the Digest says for one of its modes on `day`: Coming up (`overview`), Due today
   *  (`day_of`) or a Send now (`manual`). D-340 slice 2: also a stream's Coming up and Due today.
   *  The groups that changed since they were last sent (a due-day note at most two, and only what it
   *  may interrupt for), what was resolved, what is still open, and the mailboxes' health. Null when
   *  there is nothing to say; the resolutions it walked past are then handled. Unless `dryRun` (a
   *  preview, which asks no model and marks nothing), it keeps the groups it read and asks a model for
   *  each one's summary, as the Digest always has. `unchanged` reads the window again before the
   *  send, since grants can change during a model call, and `commit` marks what was sent once it went.
   *  2026-12-25 — `ahead` holds a due-day note's groups with nothing on that day, such as a passport too
   *  old for a trip weeks later: they go under Coming up, never under "Due today" (`leaveAhead`: the same
   *  message has a Coming up, which tells them, and `saidAbove` keeps it from saying again what Due today
   *  said). `tail`: what is still open, and the mailboxes, said once in a message. */
  const digestPart = async (mode: DigestMode, day: string, lookAheadDays: number, context: SituationReadContext,
    options: { dryRun?: boolean; leaveOut?: (item: SituationItem) => boolean; leaveAhead?: boolean; saidAbove?: (item: SituationItem) => boolean;
      resolutions?: false; namesPrivate?: boolean } = {})
    : Promise<{ lines: string[]; items: number; ahead: { lines: string[]; items: number }; tail: string[]; says: (item: SituationItem) => boolean;
      unchanged: () => Promise<boolean>; commit: (sendAt: number, runId: string) => void } | null> => {
    const { dryRun = false, leaveOut, saidAbove = () => false } = options; const hides = hiderFor(options.namesPrivate);
    const zone = deps.timeZone(); const at = now();
    const clock = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const from = dueSpan(calendarDayMs(day)!, zone).start;
    // A due-day note covers its day; a digest, scheduled or sent now, the days the owner chose.
    const endDay = shiftAssetDate(day, { amount: mode === 'day_of' ? 1 : lookAheadDays, unit: 'days' });
    const to = dueSpan(calendarDayMs(endDay)!, zone).start - 1;
    // Scheduled pushes leave questions in Yours; clock asks remain the
    // occurrence service's responsibility, outside every inference budget.
    const read = async (readContext: SituationReadContext): Promise<SituationResult> => {
      const result = await collect(from, to, mode === 'day_of' ? 'push' : 'digest', readContext);
      result.clusters = result.clusters.flatMap(cluster => {
        const items = cluster.items.filter(item => !isState(item) && !isQuestion(item) && !leaveOut?.(item));
        return items.length ? [{ ...cluster, items }] : [];
      });
      return result;
    };
    const result = await read(context);
    if (!dryRun) for (const cluster of result.clusters) {
      const current = deps.store.get(cluster.id);
      deps.store.save({ ...current?.snapshot, id: cluster.id, state: current?.snapshot.state === 'resolved' ? 'new' : current?.snapshot.state ?? 'new', cluster: withoutContext(cluster),
        urgency: cluster.items.some(item => item.consequence === 'floor') ? 'floor' : mode === 'day_of' ? 'day_of' : 'routine' },
      { source: 'scheduled-situations' }, at);
      listed.run(cluster.id, at);
    }
    // What is kept of a group once told, so the same is not told twice. A trip whose passport check brought it up weeks
    // ahead is told once more in the week before it: told early alone, that week's message left the flight itself out.
    const lastWeek = dueSpan(calendarDayMs(shiftDays(day, TRIP_TOLD_AGAIN_DAYS))!, zone).start;
    const told = (cluster: SituationCluster): string => hash(identity(cluster)
      + (cluster.span && cluster.span.from >= lastWeek && cluster.items.some(item => item.kind === 'travel_validity') ? ' ahead' : ''));
    const dayOf = (item: SituationItem): string | undefined => item.when_day ?? (item.when.value ? assetDateAt(item.when.value.from, zone) : undefined);
    const isOver = (item: SituationItem): boolean => item.when.value !== null && item.when.value.to < Math.min(from, at);
    // 2026-12-24 — each line is remembered by what it says and where its day stands: ahead of these days, in them, or
    // over. A group is told again whenever anything in it moves, so a car's legal check stood in every week's message.
    const lineOf = (item: SituationItem): string => hash(JSON.stringify([item.ref.collection, item.ref.id, item.ref.field ?? null, item.what.value,
      item.when_day ?? item.when.value?.from ?? null])).slice(0, 16);
    const toldLine = (item: SituationItem): string => `${lineOf(item)}|${isOver(item) ? 'over' : (item.when.value?.from ?? 0) > to ? 'ahead' : 'now'}`;
    const kept = (id: string): { fingerprint: string; sent_at: number; lines: string[] | null; note: string[] } | undefined => {
      const row = deps.db.prepare('SELECT fingerprint,sent_at,lines,note FROM scheduled_situation_seen WHERE id=?').get(id) as
        { fingerprint: string; sent_at: number; lines: string | null; note: string | null } | undefined;
      return row && { ...row, lines: row.lines === null ? null : JSON.parse(row.lines) as string[], note: JSON.parse(row.note ?? '[]') as string[] };
    };
    /** The lines the overview has not told yet: all of a trip's or an event's once anything in it changed, since the rest
     * of the group is about it; any other group's one by one. */
    const newsOf = (cluster: SituationCluster): SituationItem[] => {
      const row = kept(cluster.id); const print = told(cluster);
      if (!row) return cluster.items;
      if (row.lines === null || cluster.items.some(isEvent)) return row.fingerprint === print ? [] : cluster.items;
      return cluster.items.filter(item => !row.lines!.includes(toldLine(item)));
    };
    /** Whether a day's note says a group. What is due that day it names on that day, though "Your week" named it days
     * before; not when the overview said it that morning or the evening before, as beside an Agenda (D-338 §9). A group
     * with nothing on the day itself, such as a trip's passport check, is told once by either. */
    const onItsDay = (cluster: SituationCluster): boolean => {
      const row = kept(cluster.id); const print = told(cluster);
      if (!row) return true;
      if (row.note.includes(print)) return false;
      const today = cluster.items.filter(item => item.when.value !== null && item.when.value.from >= from && item.when.value.from <= to);
      if (!today.length) return row.fingerprint !== print;
      return !(row.sent_at >= from - 12 * 3_600_000
        && today.every(item => row.lines?.some(line => line.startsWith(`${lineOf(item)}|`)) ?? row.fingerprint === print));
    };
    const news = new Map(result.clusters.map(cluster => [cluster, (mode === 'day_of' ? onItsDay(cluster) ? cluster.items : [] : newsOf(cluster)).filter(item => !saidAbove(item))]));
    const changed = result.clusters.filter(cluster => news.get(cluster)!.length > 0);
    // Meaningful resolutions are changes too. A trip ends with its source
    // span; its independent unresolved commitments keep their own identities.
    // Its own clusters only: their ids share a prefix, so they sort together.
    if (!dryRun) walk: for (let cursor = 'situation-'; ;) {
      const page = deps.store.walk(cursor, 500); if (!page.length) break;
      for (const entry of page) {
        if (!entry.snapshot.id.startsWith('situation-')) break walk;
        if (entry.snapshot.state !== 'resolved' && entry.snapshot.cluster.span && entry.snapshot.cluster.span.to < at
          && entry.snapshot.cluster.items.some(item => ['booking', 'calendar'].includes(item.kind))) {
          deps.store.save({ ...entry.snapshot, state: 'resolved' }, { source: 'scheduled-situations' }, at);
        }
      }
      cursor = page.at(-1)!.snapshot.id; if (page.length < 500) break;
    }
    const resolved: import('@recued/contracts').SituationRevision[] = [];
    let handledRevision = deps.store.readSetting<number>('situations.last_sent_revision', 0);
    // Walk in feed order and keep unsent resolutions behind the cursor. A
    // busy week cannot hide a resolution beyond an arbitrary first page. A stream's Due today says
    // none: they are Coming up's, and its cursor stays where it was.
    while (options.resolutions !== false && resolved.length < 5) {
      const page = deps.store.revisionsAfter(handledRevision, 1000); if (!page.length) break;
      for (const revision of page) {
        handledRevision = revision.revision;
        if (revision.after.state === 'resolved' && revision.after.id.startsWith('situation-')
          && wholeSituationSnapshotAllowed(revision.after, context.grants, context) && (deps.memoryAllowed?.(revision.after.cluster) ?? true)) resolved.push(revision);
        if (resolved.length === 5) break;
      }
      if (page.length < 1000) break;
    }
    const isAhead = (cluster: SituationCluster): boolean => {
      const days = cluster.items.flatMap(item => dayOf(item) ?? []);
      return mode === 'day_of' && days.length > 0 && days.every(on => on > day);
    };
    const allowed = changed.filter(cluster => mode !== 'day_of' || dayOfAllowed(cluster));
    const later = new Set(options.leaveAhead ? [] : allowed.filter(isAhead).slice(0, 2));
    const shown = [...allowed.filter(cluster => !isAhead(cluster)).slice(0, mode === 'day_of' ? 2 : 5), ...later];
    if (!dryRun && mode !== 'day_of') deps.retainCited?.(shown);
    if (!shown.length && !resolved.length) {
      if (!dryRun) deps.store.writeSetting('situations.last_sent_revision', handledRevision);
      return null;
    }
    const due = { lines: [] as string[], items: 0 }; const ahead = { lines: [] as string[], items: 0 }; const saidHere = new Set<string>();
    for (const cluster of shown) {
      if (deps.memoryAllowed?.(cluster) === false) continue;
      const said = news.get(cluster)!; const { lines } = later.has(cluster) ? ahead : due;
      let summary: string | undefined;
      const fingerprint = contentKey(cluster);
      const cached = deps.db.prepare('SELECT fingerprint,summary FROM scheduled_situation_summaries WHERE id=?').get(cluster.id) as { fingerprint: string; summary: string } | undefined;
      if (cached?.fingerprint === fingerprint) summary = cached.summary;
      else if (deps.summarize && !dryRun) {
        const currentContext = access!.context(ownerSource, null);
        if (!wholeSituationSnapshotAllowed({ id: cluster.id, state: 'new', cluster, urgency: 'routine' }, currentContext.grants, currentContext)) continue;
        try { summary = await deps.summarize(cluster, () => {
          // A stop starts no model call: the brief goes without the summary.
          if (stopped || !deps.isVaultUnlocked()) return false;
          const latest = access!.context(ownerSource, null);
          return wholeSituationSnapshotAllowed({ id: cluster.id, state: 'new', cluster, urgency: 'routine' }, latest.grants, latest)
            && (deps.memoryAllowed?.(cluster) ?? true);
        }); } catch { /* Values remain usable without a model. */ }
        if (summary) deps.db.prepare('INSERT INTO scheduled_situation_summaries(id,fingerprint,summary) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET fingerprint=excluded.fingerprint,summary=excluded.summary').run(cluster.id, fingerprint, summary);
      }
      // A model's summary of a group may name what its lines keep private, or what an earlier message told.
      if (summary && said.length === cluster.items.length && !cluster.items.some(item => hides(item))) lines.push(summary);
      for (const item of said) {
        const on = dayOf(item);
        const when = on === undefined ? 'no date' : `${isOver(item) && isToDo(item) ? 'was due ' : ''}${dayWords(on, day)}`;
        lines.push(hides(item) ? privateLine(item)
          : `${item.what.value} · ${when}${missedBy(item, cluster, anchor => named(anchor, hides))}${item.basis === 'inferred' ? ' · Recued’s guess' : ''}`);
        saidHere.add(refKey(item));
      }
      (later.has(cluster) ? ahead : due).items += said.length;
    }
    for (const revision of resolved) {
      const first = revision.after.cluster.items[0];
      const into = mode === 'day_of' ? ahead : due;
      into.lines.push(`Resolved · ${first && hides(first, true) ? `a ${privateName(first)}` : first?.what.value ?? 'Situation'}`);
      into.items += 1;
    }
    const tail: string[] = [];
    const open = result.omitted + result.clusters.reduce((sum, cluster) => sum + cluster.items.filter(item => !saidAbove(item)).length - (shown.includes(cluster) ? news.get(cluster)!.length : 0), 0);
    if (open) tail.push(`Still open: ${open} more item${open === 1 ? '' : 's'}. Open Today for the rest.`);
    if (result.partial?.length) tail.push(`Not fully checked: ${result.partial.map(collection => `${collection.replaceAll('_', ' ')}s`).join(', ')}. There were more than one read can hold, so some may be missing.`);
    const mailShown = context.grants.isVerbOpGranted('core.mail.get') && context.grants.isCollectionReadGranted('mail');
    if (mailShown) {
      for (const mailbox of deps.mailHealth?.() ?? []) tail.push(`${mailbox.name}: ${mailbox.last_success_at > 0 ? `last successful mail sync ${dayWords(assetDateAt(mailbox.last_success_at, zone), day)}, ${clock.format(mailbox.last_success_at)}` : 'mail has not synced yet'}${mailbox.needs_attention ? ' · needs attention' : ''}`);
    }
    return { ...due, ahead, tail, says: item => saidHere.has(refKey(item)),
      // The source and sphere grants may change during an optional model call.
      // Re-read before I/O; never release a stale wider payload.
      unchanged: async () => {
        const fresh = await read(access!.context(ownerSource, null));
        const finalContext = access!.context(ownerSource, null);
        return !(identity(fresh) !== identity(result)
          || (mode === 'day_of' && shown.some(cluster => !dayOfAllowed(cluster)))
          || (mailShown && (!finalContext.grants.isVerbOpGranted('core.mail.get') || !finalContext.grants.isCollectionReadGranted('mail')))
          || resolved.some(revision => !wholeSituationSnapshotAllowed(revision.after, finalContext.grants, finalContext) || deps.memoryAllowed?.(revision.after.cluster) === false));
      },
      commit: (sendAt, runId) => {
        for (const cluster of shown) {
          const row = kept(cluster.id); const print = told(cluster);
          const all = (before: readonly string[], now: readonly string[]): string => JSON.stringify([...new Set([...before, ...now])].slice(-TOLD_LINES_KEPT));
          deps.db.prepare(`INSERT INTO scheduled_situation_seen(id,fingerprint,sent_at,lines,note) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
            fingerprint=excluded.fingerprint,sent_at=excluded.sent_at,lines=excluded.lines,note=excluded.note`)
            .run(cluster.id, print, sendAt, all(row?.lines ?? [], cluster.items.map(toldLine)), all(row?.note ?? [], mode === 'day_of' ? [print] : []));
        }
        deps.store.writeSetting('situations.last_sent_at', sendAt);
        deps.store.writeSetting('situations.last_sent_revision', handledRevision);
        deps.store.measure('scheduled.push', 1, { mode, clusters: shown.length }, sendAt, runId);
        if (mode !== 'manual') recordFirstDigest(deps.store, shown, sendAt);
      } };
  };
  const digestTick = async (manual = false): Promise<void> => {
    if (stopped || !access || !deps.isVaultUnlocked()) return;
    const at = now(); const zone = deps.timeZone(); const day = assetDateAt(at, zone); const config = settings();
    const clock = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const minute = clock.format(at);
    const { due, late } = dueTime(config);
    if (!manual && minute < due) return;
    if (!manual && deps.isQuiet(at)) return;
    const overview = overviewRun(config, day, late, changedDayIn(zone));
    const tasks: Array<{ id: string; mode: string }> = manual ? [{ id: `manual:${randomUUID()}`, mode: 'manual' }] : [
      ...(overview ? [{ id: overview, mode: 'overview' }] : []),
      ...(config.day_of ? [{ id: `day_of:${day}`, mode: 'day_of' }] : []),
    ];
    if (!manual) {
      const pending = deps.db.prepare("SELECT * FROM scheduled_situation_runs WHERE state IN ('pending','sending') ORDER BY at DESC,rowid DESC").all() as RunRow[];
      for (const mode of ['overview', 'day_of']) {
        const allowed = mode === 'overview' ? config.frequency !== 'off' : config.day_of;
        const sameMode = pending.filter(row => row.mode === mode);
        const retry = allowed ? sameMode[0] : undefined;
        if (retry) {
          const index = tasks.findIndex(task => task.mode === mode);
          if (index < 0) tasks.push({ id: retry.id, mode }); else tasks[index] = { id: retry.id, mode };
        }
        // A delayed overview is regenerated from the current window. Earlier
        // known failures coalesce; an unknown send remains a visible receipt.
        for (const older of sameMode.filter(row => row.id !== retry?.id)) deps.db.prepare("UPDATE scheduled_situation_runs SET state=? WHERE id=?")
          .run(older.state === 'sending' ? 'uncertain' : 'superseded', older.id);
      }
    }
    for (const { mode, id } of tasks) {
      if (stopped || !deps.isVaultUnlocked() || (!manual && deps.isQuiet(now()))) return;
      // D-338 — a day the Agenda lists that morning or the evening before is left to it: the note
      // would repeat what the Agenda already lists.
      if (mode === 'day_of' && agendaListsDay(day)) continue;
      const previous = deps.db.prepare('SELECT * FROM scheduled_situation_runs WHERE id=?').get(id) as RunRow | undefined;
      if (previous && ['sent', 'skipped', 'uncertain'].includes(previous.state)) continue;
      const budget = (deps.db.prepare(`SELECT count(*) AS n FROM scheduled_situation_attempts WHERE day=? AND mode!='manual' AND ${runsOf('digest')}`).get(day) as { n: number }).n;
      if (!manual && budget >= 2) continue;
      // An interrupted send is allowed one clearly marked repeat. Its second
      // uncertainty remains visible in Settings until the owner sends again.
      if (previous?.state === 'sending' && previous.attempts >= 2) {
        deps.db.prepare("UPDATE scheduled_situation_runs SET state='uncertain' WHERE id=?").run(id); continue;
      }
      const part = await digestPart(mode as DigestMode, day, config.look_ahead_days, access.context(ownerSource, null));
      if (!part) {
        deps.db.prepare("INSERT INTO scheduled_situation_runs(id,mode,day,at,state) VALUES(?,?,?,?,'skipped') ON CONFLICT(id) DO UPDATE SET state='skipped',at=excluded.at,day=excluded.day")
          .run(id, mode, day, at); continue;
      }
      const lines = [...previous?.state === 'sending' ? ['Repeating once because the previous delivery could not be confirmed.'] : [], ...part.lines,
        ...part.lines.length && part.ahead.lines.length ? ['', 'Coming up'] : [], ...part.ahead.lines, ...part.tail];
      const text = lines.join('\n').slice(0, 12_000);
      if (!(await part.unchanged())) continue;
      if (stopped || !deps.isVaultUnlocked() || (!manual && deps.isQuiet(now()))) return;
      const sendAt = now(); const sendDay = assetDateAt(sendAt, zone);
      const attempt = deps.db.transaction(() => {
        const used = (deps.db.prepare(`SELECT count(*) AS n FROM scheduled_situation_attempts WHERE day=? AND mode!='manual' AND ${runsOf('digest')}`).get(sendDay) as { n: number }).n;
        if (!manual && used >= 2) return null;
        deps.db.prepare("INSERT INTO scheduled_situation_runs(id,mode,day,at,state,text,attempts) VALUES(?,?,?,?,'sending',?,1) ON CONFLICT(id) DO UPDATE SET state='sending',text=excluded.text,attempts=attempts+1,at=excluded.at,day=excluded.day")
          .run(id, mode, sendDay, sendAt, text);
        return Number(deps.db.prepare("INSERT INTO scheduled_situation_attempts(run_id,day,at,mode,outcome) VALUES(?,?,?,?,'sending')").run(id, sendDay, sendAt, mode).lastInsertRowid);
      })();
      if (attempt === null) continue;
      let delivered: readonly string[] = [];
      // D-338 — "Due today", not "Today": that is the screen's name.
      try { delivered = (await deps.send({ title: mode === 'day_of' && part.lines.length ? 'Due today' : 'Coming up', text, ui_link_url: '#today' })).delivered_to; }
      catch { deps.db.prepare("UPDATE scheduled_situation_attempts SET outcome='uncertain' WHERE id=?").run(attempt); continue; }
      if (!delivered.length) {
        deps.db.prepare("UPDATE scheduled_situation_attempts SET outcome='not_delivered' WHERE id=?").run(attempt);
        deps.db.prepare("UPDATE scheduled_situation_runs SET state='pending' WHERE id=?").run(id); continue;
      }
      deps.db.transaction(() => {
        deps.db.prepare("UPDATE scheduled_situation_attempts SET outcome='delivered' WHERE id=?").run(attempt);
        deps.db.prepare("UPDATE scheduled_situation_runs SET state='sent',delivered_to=? WHERE id=?").run(JSON.stringify(delivered), id);
        part.commit(sendAt, id);
      })();
    }
  };
  /** §15.7 amendment (2026-11-02, later) — the Agenda's lines for its days, from `from` up to `end`,
   *  in time order, all-day first: everything Today would show on each, recurring events
   *  included, and repeated whether or not it changed. Read through the same gated query as the
   *  Digest, whole: every group and every item (`everyItem`). What the owner dismissed stays off,
   *  as it does on every surface that interrupts them, and what an item's own reminder keeps
   *  private reads "Reminder in Yours". On the day it goes, what has already ended is left out:
   *  the query drops what is over (`valid_until`) before anything relates to it. An open task
   *  whose time has passed is not over, so it stays. Amended 2026-11-03: a week goes a day at a
   *  time, each under its date, and a day with nothing on is left out. Something that lasts
   *  several days is on each of them. D-343 slice 4: a day being closed (`throughTheDay`) keeps
   *  what is already over, so the evening notice lists the whole day. */
  const agendaLines = async (from: string, end: string, context: SituationReadContext,
    options: { throughTheDay?: true; namesPrivate?: boolean; leaveOut?: (item: SituationItem) => boolean } = {}): Promise<{ lines: string[]; mentions: AgendaMention[]; items: number }> => {
    const zone = deps.timeZone(); const at = now(); const hides = hiderFor(options.namesPrivate);
    const startOf = (day: string) => dueSpan(calendarDayMs(day)!, zone).start;
    const result = await deps.query({ time: { from: startOf(from), to: startOf(end) - 1 }, surface: 'today' },
      { ...context, everyItem: true, ...(options.throughTheDay ? { throughTheDay: true } : {}) });
    const questions = new Set(occurrences.all().filter(row => row.question).flatMap(row => row.commitment_id ? [row.commitment_id] : []));
    const clock = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const items = result.clusters.flatMap(cluster => deps.memoryAllowed?.(cluster) === false ? [] : cluster.items)
      .filter(item => item.when.value && !isState(item) && !questions.has(item.ref.id) && !dismissals.hides(item, at) && !options.leaveOut?.(item)
        // The evening's answer records what was done, and a return is recorded on the thing's own page.
        && !(options.throughTheDay && item.kind === ASSET_LOAN_KIND));
    const several = shiftDays(from, 1) < end; const lines: string[] = []; const mentions: AgendaMention[] = []; let itemCount = 0;
    for (let day = from; day < end; day = shiftDays(day, 1)) {
      const start = startOf(day); const stop = startOf(shiftDays(day, 1));
      const seen = new Set<string>(); const rows: Array<{ allDay: boolean; at: number; line: string; title: string; rank?: number; mentions?: AgendaMention[] }> = [];
      // D-338 — the day's birthdays and anniversaries from the owner's contacts go on one line each
      // (the owner: "one line for two pieces: birthday: ... anniversaries: ...(only if have)"). Every
      // contact's dates are in the Agenda, and a line each opened the day with them.
      // In the app each name opens its contact (D-338 §11: "make the names clickable").
      const dates = { birthday: [] as AgendaMention[], anniversary: [] as AgendaMention[] };
      for (const item of items) {
        const when = item.when.value!; const key = JSON.stringify([item.ref.collection, item.ref.id, item.ref.field ?? null]);
        // On the day: a point inside it, or a span that overlaps it. The query's own window
        // reaches back for what is overdue, and a line belongs to its own day only.
        const point = when.from === when.to;
        if (seen.has(key) || (point ? when.from < start || when.from >= stop : when.from >= stop || when.to <= start)) continue;
        seen.add(key);
        const allDay = item.when_day !== undefined || (!point && when.from <= start && when.to >= stop);
        if (item.ref.collection === 'contact' && (item.kind === 'birthday' || item.kind === 'anniversary') && !hides(item)) {
          // The contact source titles it `<name> · <kind>`.
          const title = item.what.value ?? ''; const suffix = ` · ${item.kind}`;
          dates[item.kind].push({ text: title.endsWith(suffix) ? title.slice(0, -suffix.length) : title,
            ref: { collection: 'contact', id: item.ref.id } }); continue;
        }
        // A task or a commitment with a day and no time is due that day; an event, an occasion or a
        // date in Yours stays "All day" (the owner, 2026-11-14, on "All day · Call the plumber").
        // 2026-12-24 — "When is the next one?" is on no day: asked with no label, where its words are shown.
        const label = [OCCASION_NEXT_KIND, ASSET_LOAN_KIND].includes(item.kind) && !hides(item) ? '' : allDay ? (item.ref.collection === 'task' || item.ref.collection === 'commitment' ? 'Due ·' : 'All day ·')
          : when.from < start ? `Until ${clock.format(when.to)} ·` : clock.format(when.from);
        // A calendar item's id is `<calendar>:<record id>`; its prep notes are keyed by the record id.
        const prepared = item.ref.collection === 'calendar' && deps.prepNotesReady?.(item.ref.id.slice(item.ref.id.indexOf(':') + 1)) === true;
        const title = hides(item) ? privateLine(item)
          : `${item.what.value}${prepared ? ' · prep notes ready' : ''}${item.basis === 'inferred' ? ' · Recued’s guess' : ''}`;
        rows.push({ allDay, at: allDay ? start : when.from, line: label ? `${label} ${title}` : title, title });
      }
      for (const [rank, kind, one, many] of [[0, 'birthday', 'Birthday', 'Birthdays'], [1, 'anniversary', 'Anniversary', 'Anniversaries']] as const) {
        // One a person: two people of one name are both there.
        const people = [...new Map(dates[kind].map(person => [person.ref.id, person])).values()].sort((a, b) => a.text.localeCompare(b.text));
        if (people.length) rows.push({ allDay: true, at: start, rank, title: many, mentions: people.slice(0, AGENDA_DATE_NAMES),
          line: `${people.length === 1 ? one : many}: ${namesLine(people.map(person => person.text))}` });
      }
      if (!rows.length) continue;
      itemCount += rows.length;
      // All-day first, the day's birthdays and anniversaries leading them.
      rows.sort((a, b) => Number(b.allDay) - Number(a.allDay) || (a.rank ?? 2) - (b.rank ?? 2) || a.at - b.at || a.title.localeCompare(b.title));
      if (several) lines.push(...lines.length ? [''] : [], dayTitle(day));
      lines.push(...rows.slice(0, AGENDA_MAX_LINES).map(row => row.line));
      mentions.push(...rows.slice(0, AGENDA_MAX_LINES).flatMap(row => row.mentions ?? []));
      if (rows.length > AGENDA_MAX_LINES) lines.push(`And ${rows.length - AGENDA_MAX_LINES} more${several ? ' that day' : ''}. Open Today for the rest.`);
    }
    return { lines, mentions, items: itemCount };
  };
  // 2026-11-30 (the owner: "yea build how often") — the day each pursuit was last asked about in an evening notice.
  const eveningAsked = createPursuitEveningAsks(deps.db);
  /** The day the owner last did a pursuit: its newest session recorded done, or the progress they last entered, on it or on
   *  a part counted in it (2026-12-05, `pursuitPartsCounted`), or a task for either they marked done (2026-12-06). */
  const lastDoneDay = (asset: Asset): string | undefined => {
    const at = pursuitLastDone((scope, limit) => occasions.listedEpisodes(scope, limit), asset, (id) => deps.work.listAssetChildren(id),
      (ids) => deps.work.listPursuitTasks(ids));
    return at !== undefined ? assetDateAt(at, deps.timeZone()) : undefined;
  };
  /** D-342 §109 — a dated no ends the run, even if no evening notice went out during
   *  the pause. As in pursuitPausedUntil, work or lifting the pause can bring it back early.
   *  Count the evening it comes back, excluding any earlier evenings covered by a late entry. */
  const rhythmResetDay = (asset: Asset): string | undefined => {
    const done = lastDoneDay(asset);
    const pause = occasions.listedEpisodes({ subject: { collection: 'asset', id: asset.id } }, 500)
      .find(episode => episode.declined === true && typeof episode.until === 'string');
    if (!pause?.until || (done !== undefined && done > assetDateAt(pause.when.from, deps.timeZone()))) return done;
    const liftedAt = pursuitPauseLiftedAt(asset.settings);
    const lifted = liftedAt !== undefined && pause.updated_at <= liftedAt ? assetDateAt(liftedAt, deps.timeZone()) : undefined;
    const through = shiftDays(lifted && lifted < pause.until ? lifted : pause.until, -1);
    return done !== undefined && done > through ? done : through;
  };
  /** 2026-11-30 — whether the evening of `day` asks about a pursuit marked Ask me in the evening; all of a day it was
   *  asked, so a reply to that evening's notice asks what it asked while no later evening has asked about it again
   *  (`eveningAsked` keeps the last). 2026-12-05 — only on one of its Days of week (`settings.days`, every day when
   *  unset). 2026-12-16 (D-342 §84; the owner: "go with your proposal") — on its step's days: one the morning offered a
   *  step that day, or one whose step has fallen due by the morning's own scale (`stepDueOn`), whether or not the morning
   *  gave it, an evening's ask counted as one (`asked_on`). Until then a daily one was asked every evening of its days,
   *  and a weekly or monthly one its How often after the later of the day it was last done and the day an evening last
   *  asked, whatever the morning did, so a morning that left it alone still ended in its question. */
  /** 2026-12-08 (D-342 §51) — the day a pursuit comes up again, as of `day`, when the owner said no to it until then. */
  const pausedUntil = (asset: Asset, day: string): string | undefined => pursuitPausedUntil(
    occasions.listedEpisodes({ subject: { collection: 'asset', id: asset.id } }, 500), day, (at) => assetDateAt(at, deps.timeZone()), lastDoneDay(asset),
    pursuitPauseLiftedAt(asset.settings));
  const eveningAsks = (asset: Asset, day: string): boolean => {
    if (asset.settings.evening !== true) return false;
    const asked = eveningAsked.asked(asset.id);
    if (asked === day) return true;
    if (!pursuitDays(asset.settings).includes(pursuitDayOf(day))) return false;
    // 2026-12-08 (D-342 §47) — none while its How often is Off; an evening that asked already keeps what it asked.
    const how = pursuitCadence(asset.settings);
    if (how === undefined) return false;
    // 2026-12-08 (D-342 §51) — nor while it is paused.
    if (pausedUntil(asset, day) !== undefined) return false;
    const offered = stepOffers.offered(asset.id);
    if (offered !== undefined && assetDateAt(offered, deps.timeZone()) === day) return true;
    const asked_on = asked !== undefined ? calendarDayMs(asked) ?? undefined : undefined;
    return stepDueOn({ ...stepCandidateOf(asset), ...(asked_on !== undefined ? { asked_on } : {}) }, offered, deps.timeZone())
      <= (calendarDayMs(day) ?? -Infinity);
  };
  const activePursuits = (): Asset[] => deps.work.listAssets({ asset_class: { id: PURSUIT_CLASS_ID, match: 'only' }, limit: 200 })
    .filter(asset => asset.deleted_at == null && (asset.status === 'active' || asset.status === 'lent'));
  // 2026-12-02 (the year time-lapse) — the evening that asked how a pursuit went once its target date came.
  const dateAsked = createPursuitDateAsks(deps.db);
  // 2026-12-16 (D-342 §84 slice 4) — and the evening that asked whether a date still stands, two noes running having ended
  //   its last weeks.
  const dateChecks = createPursuitDateChecks(deps.db);
  const rhythmChecks = createPursuitRhythmChecks(deps.db);
  /** The day (a `pursuitDayMs`) an evening last asked whether the date of this pursuit or milestone stands. */
  const checkedOn = (id: string): number | undefined => { const check = dateChecks.asked(id); return check ? calendarDayMs(check.day) ?? undefined : undefined; };
  /** The target date the evening of `day` asks how a pursuit went by, if that evening asks: once the date has come, any
   *  pursuit still worked toward, whether or not it is asked about in the evening. */
  const pastDateOf = (asset: Asset, day: string): string | undefined => {
    const target = asset.dates.target_on; const asked = dateAsked.asked(asset.id);
    // 2026-12-08 (D-342 §47) — none while its How often is Off: its page says no evening question. An evening that asked
    //   keeps, for a reply, what it asked.
    if ((pursuitCadence(asset.settings) === undefined || pausedUntil(asset, day) !== undefined) && asked?.day !== day) return undefined;
    if (typeof target !== 'string') return undefined;
    if (dateAskDue(target, asked, day)) return target;
    // 2026-12-21 (D-342 §93; the owner: "fix the milestone date question too") — a milestone whose date has gone by is
    //   asked again, on each evening its pursuit is asked about, until it is reached, moved or let go: a checkpoint past
    //   its date is not one to keep on with. Was asked once, on its day: the pursuits demo's case 1 had "Climbing the stairs
    //   at work without getting out of breath" (6 March) and "A place on the certificate course at Coolock" (3 April) still
    //   "ahead" at the end of May. Each evening's notice had asked; the owner's reply had not said, and the close, though its
    //   facts marked the date come, asked only about the day's calendar items.
    if (pursuitIsMilestone(asset) && asset.belongs_to !== undefined && target < day) {
      const of = deps.work.readAsset(asset.belongs_to);
      if (of && of.deleted_at == null && (of.status === 'active' || of.status === 'lent') && eveningAsks(of, day)) return target;
    }
    return undefined;
  };
  /** 2026-12-16 (D-342 §84 slice 4; the spec: "Two noes running in the every-due-day stretch end it: the close asks once
   *  whether the date still stands (kept, moved, or let go)") — the dates the evening of `day` asks whether they still
   *  stand: each one two noes running ended the last weeks of for a pursuit still worked toward (`pursuitStepScale`'s
   *  `ended`), by the pursuit or milestone it is the date of, while it is still to come (on its day the evening asks how
   *  it went), once a date (an evening that asked keeps it, for a reply), none while that pursuit is paused or Off. */
  const dateChecksDue = (day: string): Array<{ id: string; name: string; private: boolean; target_on: string }> => {
    const due = new Map<string, { id: string; name: string; private: boolean; target_on: string }>();
    for (const asset of activePursuits()) {
      if (pursuitIsMilestone(asset)) continue;
      for (const ended of stepFactsOf(asset).candidate.scale?.ended ?? []) {
        const check = dateChecks.asked(ended.of);
        const again = check !== undefined && check.day === day && check.target_on === ended.target_on;
        if (!again && (ended.target_on <= day || check?.target_on === ended.target_on || pursuitCadence(asset.settings) === undefined
          || pausedUntil(asset, day) !== undefined)) continue;
        const of = ended.of === asset.id ? asset : deps.work.readAsset(ended.of);
        if (of == null || due.has(of.id)) continue;
        due.set(of.id, { id: of.id, name: of.name, private: of.settings.sensitive === true, target_on: ended.target_on });
      }
    }
    return [...due.values()].sort((a, b) => a.target_on.localeCompare(b.target_on) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  };
  /** D-342 §3, D-343 §3.2 — the owner's active pursuits the evening of `day` asks about ("Ask me in the evening",
   *  `settings.evening`, as often as its How often), by name. A private one is named only as "a pursuit in Yours". */
  const eveningAssets = (day: string) => activePursuits().filter(asset => eveningAsks(asset, day))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const eveningName = (asset: Asset) => ({ id: asset.id, name: asset.name, private: asset.settings.sensitive === true });
  /** 2026-12-27 (D-343 §10.67) — the things of the owner's that the records of `day` are about, each done, or skipped when no
   *  record of that day says done. */
  const recordedFor = (day: string): ReadonlyMap<string, 'done' | 'skipped'> => {
    const zone = deps.timeZone(); const told = new Map<string, 'done' | 'skipped'>();
    const from = zonedWallClockToEpochMs(day, zone); const until = zonedWallClockToEpochMs(shiftDays(day, 1), zone);
    for (const { outcome, subjects } of from === null || until === null ? [] : occasions.ownerRecordsIn(from, until)) {
      if (outcome !== 'done' && outcome !== 'skipped') continue;
      for (const { collection, id } of subjects) if (collection === 'asset' && told.get(id) !== 'done') told.set(id, outcome);
    }
    return told;
  };
  const eveningPursuits = (day = assetDateAt(now(), deps.timeZone())) => eveningAssets(day).map(eveningName);
  /** 2026-11-30 — every pursuit still worked toward, for a close of `day`: whether that evening asks about it (as often as
   *  its How often), and its progress and Where I am as they stand ("progress 13 km; where I am: Longest run so far: 13 km").
   *  2026-12-02 — and the target date it asks how the pursuit went by (`past_date`): asked about that evening. */
  /** 2026-12-15 (D-342 §80) — and a milestone's pursuit, the one whose path it is on (`milestone_of`), by name, private or not:
   *  a milestone the owner says they reached or did ends as reached, and that pursuit goes on. */
  /** 2026-12-16 (D-342 §84 slice 4) — and the date the notice of `day` asked whether it still stands (`date_asked`), of a
   *  pursuit or milestone, for the close to act on what the owner says of it. */
  const closingPursuits = (day = assetDateAt(now(), deps.timeZone())): Array<{ id: string; name: string; private: boolean; evening: boolean;
    progress?: string; past_date?: string; has_target?: true; early_target?: true; milestone_of?: { name: string; private: boolean };
    date_asked?: string; rhythm_asked?: 'weekly' | 'slowly'; morning_step?: string }> => {
    const pursuits = activePursuits();
    const question = rhythmChecks.asked(day, pursuits);
    // 2026-12-22 (D-343 §10.54; the owner chose "Both") — the step this morning gave each, so a record of what
    //   the owner did "as this morning said" goes on the pursuit it was for. A daily Agenda for the day it goes only:
    //   one for tomorrow, or a week's, keeps its lines on the day it went, not the day of the step.
    const agenda = agendaSettings(); const mornings = agenda.frequency === 'daily' && agenda.day === 'today';
    const byId = new Map(pursuits.map(asset => [asset.id, asset]));
    return pursuits
      .map(asset => {
        const reading = asset.readings.progress;
        const where = typeof asset.attributes.where_i_am === 'string' ? asset.attributes.where_i_am.trim() : '';
        // 2026-12-02 — and the number it works toward (`attributes.target`).
        const target = typeof asset.attributes.target === 'string' ? asset.attributes.target.trim() : '';
        // 2026-12-04 (the owner: "marathon runners don't train on the accumulative target … 21.1km every few days or every
        //   week as a routine training practice, so it is not an add-up to the sum math") — a pursuit whose target date is
        //   still to come (its race, its exam) is reached on that day, and the evening of that day asks how it went
        //   (`past_date`): a number its practice reaches is no sign of it. Its line names the date, not the number, and no
        //   number asks whether it is reached. The year time-lapse asked "Have you reached what you were working toward?"
        //   after a 21.1 km long run, three weeks before the race.
        const ahead = typeof asset.dates.target_on === 'string' && asset.dates.target_on > day ? asset.dates.target_on : undefined;
        // 2026-12-11 (D-342 §56 slice 2; the owner: "reaching the goal does not mean that the pursuit is stopped") — a target
        //   reached says so, and no number is asked about as reaching it again: the pursuit goes on until they end it.
        const best = pursuitTargetKind(asset.attributes) === 'best';
        const history = target !== '' && best ? deps.work.assetReadingHistory(asset.id, 'progress', 10_000) : [];
        const standing = target !== '' ? pursuitTargetStanding(asset, history) : undefined;
        // 2026-12-24 (D-342 §104) — a long distance run before is not reached on its own evening until they say so.
        const reached = ahead === undefined && pursuitTargetDone(asset, history, calendarDayMs(day) ?? now());
        // 2026-12-20 (D-342 §92; the owner: "for something simple like 5km … the goal is reachable in a month rather than the
        //   set 5 months … current may not really allow natural early completion?", then "go ahead with the early finish fix
        //   too") — and a number its date is still to come for, not yet reached: its line names it beside the date, and one
        //   the owner says that reaches it before then is asked about as reached early unless the day itself is the goal
        //   (`early_target`, the close's step). Was the date alone, above: "Run 5 km without stopping" by a birthday six weeks
        //   off, reached, was asked nothing (0 of 133 requests). Reached already, the date alone as before: a race's long run
        //   at its distance is not to read "reached" weeks before it.
        const early = ahead !== undefined && standing !== undefined && standing.reached !== true;
        // 2026-12-11 (D-342 §56 slice 4) — a best named as one, with the way it gets better, as the host reads it: "best 10.2 s,
        //   lower is better". A total as before: "progress 12 km".
        const number = reading && Number.isFinite(reading.value) ? `${String(reading.value)}${reading.unit ? ` ${reading.unit}` : ''}` : undefined;
        const parts = [...(number === undefined ? [] : best ? [`best ${number}${standing ? `, ${standing.way === 'down' ? 'lower' : 'higher'} is better` : ''}`]
          : [`progress ${number}`]),
          ...(ahead !== undefined ? [...(early ? [`target ${target}`] : []), `target date ${ahead}, asked about then`]
            : target ? [`target ${target}${reached ? ', reached' : ''}`] : []),
          ...(where ? [`where I am: ${where}`] : [])];
        const past_date = pastDateOf(asset, day);
        const of = pursuitIsMilestone(asset) && asset.belongs_to !== undefined ? byId.get(asset.belongs_to) : undefined;
        const check = dateChecks.asked(asset.id);
        // A reply may come after a later evening replaced eveningAsked's last day.
        const offered = question?.asset.id === asset.id;
        const given = mornings ? stepOffers.lastGiven(asset.id) : undefined;
        const morning = given !== undefined && assetDateAt(given.at, deps.timeZone()) === day ? stepClauseOf(given.line)
          : undefined;
        return { id: asset.id, name: asset.name, private: asset.settings.sensitive === true, evening: offered || eveningAsks(asset, day) || past_date !== undefined,
          ...(parts.length > 0 ? { progress: parts.join('; ') } : {}), ...(past_date !== undefined ? { past_date } : {}),
          ...(target && ahead === undefined && !reached ? { has_target: true as const } : {}),
          ...(early ? { early_target: true as const } : {}),
          ...(of !== undefined ? { milestone_of: { name: of.name, private: of.settings.sensitive === true } } : {}),
          ...(check !== undefined && check.day === day ? { date_asked: check.target_on } : {}),
          ...(offered ? { rhythm_asked: question.slower } : {}),
          ...(morning !== undefined ? { morning_step: morning } : {}) };
      })
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  };
  /** 2026-12-07 (D-343 §10.43; the owner: "go ahead", to "Close the day ticks off only tasks on that day's list") — the
   *  owner's open tasks a close of `day` lists beside its own items, for a record of one they did on a day it was not due
   *  to cite: those due by a fortnight after it, soonest first (the overdue and the day's own among them, which the close
   *  finds among its items), then those with no date, newest first, then the rest, soonest first. A task for a private
   *  pursuit says so. Read from the first `CLOSING_TASKS_READ` open ones by due date, those with no date last. */
  const closingTasks = (day = assetDateAt(now(), deps.timeZone())): Array<{ id: string; name: string; private: boolean; due?: string }> => {
    const zone = deps.timeZone();
    const dueOn = (task: Task): string | undefined => task.due_at === undefined ? undefined : dueDayIso(task.due_at) ?? assetDateAt(task.due_at, zone);
    const soon = shiftDays(day, CLOSING_TASKS_SOON_DAYS);
    const rank = (due: string | undefined): number => due === undefined ? 1 : due <= soon ? 0 : 2;
    const sensitive = new Map<string, boolean>();
    const isPrivate = (task: Task): boolean => (task.pursuit_ids ?? []).some((id) => {
      if (!sensitive.has(id)) sensitive.set(id, deps.work.readAsset(id)?.settings.sensitive === true);
      return sensitive.get(id)!;
    });
    return deps.work.listTasks({ task_filter: { completion: 'open', sort: 'due_asc', due: { kind: 'all' } }, limit: CLOSING_TASKS_READ, time_zone: zone })
      .filter((task) => !task.done && task.deleted_at == null)
      .map((task) => ({ task, due: dueOn(task) }))
      .sort((a, b) => rank(a.due) - rank(b.due) || (a.due !== undefined && b.due !== undefined ? a.due.localeCompare(b.due) : 0)
        || (a.due === undefined && b.due === undefined ? b.task.created_at - a.task.created_at : 0) || a.task.id.localeCompare(b.task.id))
      .map(({ task, due }) => ({ id: task.id, name: task.title, private: isPrivate(task), ...(due !== undefined ? { due } : {}) }));
  };
  /** 2026-12-13 (D-342 §77) — how the owner ended those of these pursuits that ended (`ended_as`): a close keeps a pursuit
   *  it listed, marked ended, once it ends while the close is open, `closingPursuits` reading only those still worked toward. */
  const endedPursuits = (ids: readonly string[]): Array<{ id: string; ended_as: PursuitEnding }> => ids.flatMap((id) => {
    const asset = deps.work.readAsset(id);
    const ended = asset?.attributes.ended_as;
    return asset !== null && asset !== undefined && asset.class_id === PURSUIT_CLASS_ID && asset.deleted_at == null && asset.status === 'retired'
      && (PURSUIT_ENDINGS as readonly unknown[]).includes(ended) ? [{ id, ended_as: ended as PursuitEnding }] : [];
  });
  // 2026-11-30 (the owner: "it is a better way for user to see what to expect from model") — a pursuit's page says when
  //   it next comes up, from what the morning's offer and the evening's ask go by (`pursuit-schedule.ts`).
  const stepOffers = createPursuitStepOffers(deps.db);
  const milestoneReviews = createPursuitMilestoneReviews(deps.db);
  /** Whether the suggestions can offer a pursuit a step: a stream's suggestions run (the Agenda's before the streams), and
   *  for a private one, a stream of them that names private items. */
  const stepSuggestionsFor = (asset: Asset): 'on' | 'off' | 'private_off' => {
    const runs = streamsActive()
      ? (['daily', 'weekly'] as const).map(kind => streamSettings(kind)).filter(stream => stream.enabled && stream.agenda && stream.suggestions)
        .map(stream => stream.include_private)
      : agendaSettings().enabled && agendaSettings().suggestions ? [false] : [];
    if (runs.length === 0) return 'off';
    return asset.settings.sensitive === true && !runs.includes(true) ? 'private_off' : 'on';
  };
  /** When a pursuit still worked toward next comes up; none for anything else. */
  /** 2026-12-16 (D-342 §84) — a pursuit as the morning's scale reads it, for the evening and its page: when it was last
   *  done, its How often and Days of week, and what moves it off its floor (`pursuitStepScale`): its milestones ahead,
   *  its own date (from the day the steps first saw it: `dateSince`), and where it stands against its number. */
  const stepFactsOf = (asset: Asset): { candidate: StepCandidate; pace?: ReturnType<typeof pursuitPace>; target_reached: boolean } => {
    const zone = deps.timeZone(); const at = now();
    const last_done = pursuitLastDone((scope, limit) => occasions.listedEpisodes(scope, limit), asset, (id) => deps.work.listAssetChildren(id),
      (ids) => deps.work.listPursuitTasks(ids));
    const history = deps.work.assetReadingHistory(asset.id, 'progress', 10_000);
    const pace = pursuitPace(asset, { history, ...(last_done !== undefined ? { lastDone: last_done } : {}), now: at, timeZone: zone, unjudged: true });
    const target_reached = pursuitTargetDone(asset, history, pursuitDayMs(at, zone));
    const target_on = typeof asset.dates.target_on === 'string' ? asset.dates.target_on : undefined;
    // 2026-12-16 (D-342 §84 slice 4) — less a date two noes running ended the last weeks of, as the morning reads it.
    const scale = pursuitStepScale(asset, { parts: (id) => deps.work.listAssetChildren(id), ...(pace ? { pace } : {}), target_reached,
      date_since: stepOffers.dateSince(asset.id, target_on, pursuitDayMs(asset.created_at, zone), pursuitDayMs(at, zone)),
      noes: pursuitNoDays((scope, limit) => occasions.listedEpisodes(scope, limit), asset, zone), ...(last_done !== undefined ? { last_done } : {}),
      checked: checkedOn, now: at, time_zone: zone });
    const candidate: StepCandidate = { id: asset.id, ...pursuitStepRhythm(asset.settings), ...(last_done !== undefined ? { last_done } : {}), ...(scale !== undefined ? { scale } : {}) };
    // 2026-12-24 (D-342 §103) — and the day of its own date, for a best near enough to do the whole of it then.
    const whole_on = pursuitWholeOn(asset, { history, now: at, timeZone: zone, isBreak: (last, next) => stepAfterBreak(candidate, last, next),
      sessions: pursuitSessions((scope, limit) => occasions.listedEpisodes(scope, limit), asset, zone,
        (id) => deps.work.listAssetChildren(id), (ids) => deps.work.listPursuitTasks(ids)) });
    return { candidate: { ...candidate, ...(whole_on !== undefined ? { whole_on } : {}) }, ...(pace ? { pace } : {}), target_reached };
  };
  const stepCandidateOf = (asset: Asset): StepCandidate => stepFactsOf(asset).candidate;
  const pursuitScheduleOf = (asset: Asset): YoursPursuitSchedule | undefined => {
    if (asset.class_id !== PURSUIT_CLASS_ID || asset.deleted_at != null || !(asset.status === 'active' || asset.status === 'lent')) return undefined;
    const zone = deps.timeZone(); const at = now();
    // 2026-12-16 (D-342 §84) — when it was last done, where it stands against its number, and its scale, as the morning
    //   and the evening read them (`stepFactsOf`).
    const facts = stepFactsOf(asset);
    const last_done = facts.candidate.last_done;
    const offered = stepOffers.offered(asset.id); const asked = eveningAsked.asked(asset.id);
    // 2026-12-06 (D-342 §40) — as the morning reads it: from the first sign of the pursuit.
    // 2026-12-08 (D-342 §47) — none with its Milestone ideas off.
    // 2026-12-16 (D-342 §84 slice 3) — and what its next idea waits for, as the morning reads it (`pursuitMilestoneFacts`).
    const lastIdea = milestoneReviews.lastIdea(asset.id);
    const candidate = !pursuitMilestoneIdeas(asset.settings) ? undefined
      : milestoneCandidate(asset, Math.min(asset.created_at, pursuitFirstProgress(deps.work, asset)?.as_of ?? asset.created_at), day => calendarDayMs(day) ?? undefined,
        last_done, pursuitMilestoneFacts(asset, { episodes: (scope, limit) => occasions.listedEpisodes(scope, limit),
          parts: (id) => deps.work.listAssetChildren(id), tasks: (ids) => deps.work.listPursuitTasks(ids),
          progress: (id) => deps.work.assetReadingHistory(id, 'progress', 100), ...(last_done !== undefined ? { last_done } : {}),
          ...(lastIdea !== undefined ? { last_idea_at: lastIdea.said_at } : {}),
          ...(facts.candidate.scale !== undefined ? { scale: facts.candidate.scale } : {}),
          now: at, time_zone: zone }));
    const reviews = milestoneReviews.reviews();
    // 2026-12-07 (D-342 §42 slice 3; the owner: "do slice 3") — and where it stands against its number by its date, as the
    //   morning works it out (`pursuitPace`), on any day: the page says it whether or not a step comes up today.
    //   2026-12-11 (D-342 §56 decision 4) — and a best's: what is left and the days left.
    const pace = facts.pace;
    // 2026-12-11 (D-342 §56; the owner: "reaching the goal does not mean that the pursuit is stopped") — and whether its
    //   target is reached, which leaves it active.
    const target_reached = facts.target_reached;
    // 2026-12-08 (D-342 §51) — and the day it comes up again, when the owner said no to it until then.
    const paused_until = pausedUntil(asset, assetDateAt(at, zone));
    return pursuitSchedule({ asset, now: at, time_zone: zone, ...(last_done !== undefined ? { last_done } : {}), ...(pace ? { pace } : {}),
      ...(target_reached ? { target_reached } : {}),
      ...(paused_until !== undefined ? { paused_until } : {}), ...(facts.candidate.scale !== undefined ? { scale: facts.candidate.scale } : {}),
      ...(facts.candidate.whole_on !== undefined ? { whole_on: facts.candidate.whole_on } : {}),
      ...(offered !== undefined ? { offered } : {}), ...(asked !== undefined ? { asked } : {}),
      ...(candidate ? { milestone: milestoneDue(candidate, reviews.last(asset.id), reviews.newest) } : {}),
      suggestions: stepSuggestionsFor(asset), close_day: closeDaySettings().enabled });
  };
  /** D-343 slice 4 (§3.2) — the evening notice for `day`: "Close the day · Sat 7 Nov", the day's
   *  lines as the Agenda writes them, the whole day (what is over included), the pursuits asked
   *  about in the evening, and the one line that asks. Plain text, no model call (ruling 12). A
   *  day with nothing on still asks (ruling 21). In the app each pursuit's name opens it. */
  const closeDayNotice = async (day: string, context: SituationReadContext): Promise<{ title: string; text: string; mentions: AgendaMention[] }> => {
    // D-340 slice 5 — it goes where the daily stream goes, and names what that stream names.
    const names = streamsActive() && streamSettings('daily').include_private;
    const { lines, mentions } = await agendaLines(day, shiftDays(day, 1), context, { throughTheDay: true, namesPrivate: names });
    const evening = eveningAssets(day);
    const pursuits = evening.map(eveningName);
    // What this evening asks about: a weekly or monthly pursuit is then not asked again until its How often has passed.
    eveningAsked.note(pursuits.map(pursuit => pursuit.id), day);
    // 2026-12-27 (D-343 §10.67) — and how the day went for it, when its records say so already: "done! 25 min", told to the
    //   morning's message, is not asked for again in the evening.
    const told = recordedFor(day);
    const named = pursuits.map(pursuit => `${pursuit.private && !names ? 'a pursuit in Yours' : pursuit.name}`
      + (told.has(pursuit.id) ? ` (${told.get(pursuit.id)!})` : ''));
    // 2026-12-02 (the year time-lapse) — each pursuit whose target date has come, asked once how it went.
    const dated = activePursuits().flatMap(asset => {
      const target_on = pastDateOf(asset, day);
      return target_on === undefined ? [] : [{ id: asset.id, name: asset.name, private: asset.settings.sensitive === true, target_on }];
    }).sort((a, b) => a.target_on.localeCompare(b.target_on) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    dateAsked.note(dated.map(pursuit => ({ id: pursuit.id, target_on: pursuit.target_on })), day);
    const dateLines = dated.map(pursuit => `${pursuit.private && !names ? 'A pursuit in Yours' : pursuit.name}: its target date `
      + `${pursuit.target_on === day ? 'is today' : `was ${dayTitle(pursuit.target_on)}`}. How did it go?`);
    // 2026-12-16 (D-342 §84 slice 4) — each date two noes running ended the last weeks of, asked once whether it still stands.
    const checked = dateChecksDue(day);
    dateChecks.note(checked.map(check => ({ id: check.id, target_on: check.target_on })), day);
    const checkLines = checked.map(check => `${check.private && !names ? 'A pursuit in Yours' : check.name}: is ${dayTitle(check.target_on)} still the date?`);
    // D-342 §109 — once for this choice, on the fourth evening that asks, after its date questions.
    const dates = new Set([...dated, ...checked].map(p => p.id));
    const question = rhythmChecks.note(day, evening, dates, rhythmResetDay);
    const questions = [...dateLines, ...checkLines];
    if (question) {
      const { asset, slower } = question;
      const title = asset.settings.sensitive === true && !names ? 'A pursuit in Yours' : asset.name;
      const days = pursuitDaysWords(pursuitDays(asset.settings));
      questions.push(slower === 'slowly' ? `${title} comes up every week. Would every other week be better?`
        : `${title} comes up ${days === 'Every day' ? 'every day' : `on ${days}`}. Would once a week be better?`);
    }
    const text = [...lines.length ? lines : [CLOSE_DAY_NOTHING_ON],
      ...pursuits.length ? ['', `${pursuits.length === 1 ? 'Pursuit' : 'Pursuits'}: ${namesLine(named)}`] : [],
      ...questions.length ? ['', ...questions] : [], '', CLOSE_DAY_ASK].join('\n');
    const listed = pursuits.slice(0, AGENDA_DATE_NAMES);
    // The question may name one beyond the short list.
    if (question && !listed.some(p => p.id === question.asset.id)) listed.push(eveningName(question.asset));
    const linked = [...listed, ...[...dated, ...checked].filter((pursuit, n, all) => !pursuits.some(asked => asked.id === pursuit.id)
      && all.findIndex(other => other.id === pursuit.id) === n)]
      .flatMap(pursuit => pursuit.private && !names ? [] : [{ text: pursuit.name, ref: { collection: 'asset', id: pursuit.id } }]);
    return { title: `Close the day · ${dayTitle(day)}`, text, mentions: [...mentions, ...linked] };
  };
  /** One run of a day's message, the Agenda's, Close the day's (D-343 slice 4) or a stream's (D-340
   *  slice 2): built, then sent with the Digest's receipts — a run marked `sending` with its attempt
   *  counted before the send, one marked repeat after a send cut short, then uncertain — on a budget
   *  of its own (`feature`'s scheduled mode), so no feature spends another's two sends a day. `build`
   *  answers null for a run with nothing to send. A stream's message goes to its channels, reads
   *  again before it goes whether what it holds still stands (`unchanged`; the next tick builds it
   *  anew if not), and marks what it sent once it went (`commit`). */
  const sendDayMessage = async (id: string, mode: string, feature: 'agenda' | 'close_day' | 'stream' | 'stream_week' | AutomationDigestFeature,
    build: () => Promise<{ title: string; lines: string[]; mentions: AgendaMention[]; channels?: NotificationDeliveryChannel[] | null;
      unchanged?: () => Promise<boolean>; commit?: (sendAt: number) => void;
      /** D-410 slice 10 — where its notice opens, when not Today. */
      link?: string;
      /** D-340 ruling 13 — a stream run's timing, kept with it once it went. */
      timing?: SituationRunTiming;
      /** D-340 slice 3 — sends it some other way than `send`. `final`: what it handed on retries on its
       *  own, so this run is not sent again, and stays uncertain if nothing went at once. `stale`: what
       *  it holds changed, so the next tick builds it again. */
      deliver?: (message: { title: string; text: string; mentions: AgendaMention[] }) => Promise<{ delivered_to: readonly string[]; final?: boolean; stale?: boolean }>;
    } | null>): Promise<void> => {
    const manual = mode !== feature; const zone = deps.timeZone();
    const previous = deps.db.prepare('SELECT * FROM scheduled_situation_runs WHERE id=?').get(id) as RunRow | undefined;
    if (previous && ['sent', 'skipped', 'uncertain'].includes(previous.state)) return;
    const used = (day: string) => (deps.db.prepare('SELECT count(*) AS n FROM scheduled_situation_attempts WHERE day=? AND mode=?').get(day, feature) as { n: number }).n;
    if (!manual && used(assetDateAt(now(), zone)) >= 2) return;
    if (previous?.state === 'sending' && previous.attempts >= 2) {
      deps.db.prepare("UPDATE scheduled_situation_runs SET state='uncertain' WHERE id=?").run(id); return;
    }
    const built = await build();
    if (stopped || !deps.isVaultUnlocked() || (!manual && deps.isQuiet(now()))) return;
    if (built === null) {
      deps.db.prepare("INSERT INTO scheduled_situation_runs(id,mode,day,at,state) VALUES(?,?,?,?,'skipped') ON CONFLICT(id) DO UPDATE SET state='skipped',at=excluded.at,day=excluded.day")
        .run(id, mode, assetDateAt(now(), zone), now()); return;
    }
    const { title, mentions } = built; const lines = [...built.lines];
    if (previous?.state === 'sending') lines.unshift('Repeating once because the previous delivery could not be confirmed.');
    const text = lines.join('\n').slice(0, 12_000);
    if (built.unchanged && !(await built.unchanged())) return;
    if (stopped || !deps.isVaultUnlocked() || (!manual && deps.isQuiet(now()))) return;
    const sendAt = now(); const sendDay = assetDateAt(sendAt, zone);
    const attempt = deps.db.transaction(() => {
      if (!manual && used(sendDay) >= 2) return null;
      deps.db.prepare("INSERT INTO scheduled_situation_runs(id,mode,day,at,state,text,attempts,mentions) VALUES(?,?,?,?,'sending',?,1,?) ON CONFLICT(id) DO UPDATE SET state='sending',text=excluded.text,mentions=excluded.mentions,attempts=attempts+1,at=excluded.at,day=excluded.day")
        .run(id, mode, sendDay, sendAt, text, JSON.stringify(mentions));
      return Number(deps.db.prepare("INSERT INTO scheduled_situation_attempts(run_id,day,at,mode,outcome) VALUES(?,?,?,?,'sending')").run(id, sendDay, sendAt, mode).lastInsertRowid);
    })();
    if (attempt === null) return;
    let delivered: readonly string[] = []; let final = false;
    try {
      const result: { delivered_to: readonly string[]; final?: boolean } = built.deliver ? await built.deliver({ title, text, mentions })
        : await deps.send({ title, text, ui_link_url: built.link ?? '#today', ...(mentions.length ? { mentions } : {}),
          ...(built.channels ? { channels: built.channels } : {}) });
      delivered = result.delivered_to; final = result.final === true;
    } catch { deps.db.prepare("UPDATE scheduled_situation_attempts SET outcome='uncertain' WHERE id=?").run(attempt); return; }
    if (!delivered.length) {
      deps.db.prepare("UPDATE scheduled_situation_attempts SET outcome='not_delivered' WHERE id=?").run(attempt);
      deps.db.prepare('UPDATE scheduled_situation_runs SET state=? WHERE id=?').run(final ? 'uncertain' : 'pending', id); return;
    }
    deps.db.transaction(() => {
      deps.db.prepare("UPDATE scheduled_situation_attempts SET outcome='delivered' WHERE id=?").run(attempt);
      deps.db.prepare("UPDATE scheduled_situation_runs SET state='sent',delivered_to=? WHERE id=?").run(JSON.stringify(delivered), id);
      if (built.timing) deps.db.prepare('UPDATE scheduled_situation_runs SET prepared_at=?,suggestions=? WHERE id=?')
        .run(built.timing.prepared_at ?? null, built.timing.suggestions ?? null, id);
      built.commit?.(sendAt);
    })();
    try { await deps.recordAppNotice?.()?.({ title, text }); }
    catch (error) { console.warn(`[situations] "${title}" went out, but could not be kept in Your day`, error); }
  };
  const NO_WAITING = { items: [] as readonly StreamWaitingItem[], more: 0 };
  /** D-410 slice 10 (§4.1) — what waits for a day's message, at most `room` of it, its time read as if the message went
   *  at `at`: none without a list, and none when it cannot be read, which never costs the message. */
  const readWaiting = async (toGo: StreamWaitingToGo | undefined, room: number, at: number, message: string):
    Promise<{ readonly items: readonly StreamWaitingItem[]; readonly more: number }> =>
    toGo === undefined ? NO_WAITING : await toGo.read(room, at).catch((error: unknown) => {
      console.warn(`[situations] What waits to go could not be read for ${message}`, error); return NO_WAITING;
    });
  /** D-410 slice 10 (§8) — the digest's section of a stream's message, when its choice names that stream: what each AI
   *  automation did in the day or the week before `at`, and under it how many of the owner's own settings stand apart
   *  from Recued's proposals. None when no automation has anything to say, or when what they did cannot be read, which
   *  never costs the message. `automations`: how many have a line. */
  const readDigest = async (kind: SituationStreamKind, at: number, own = false):
    Promise<{ readonly lines: string[]; readonly automations: number; readonly mentions: readonly AgendaMention[] }> => {
    if (automationDigest === undefined || automationDigestChoice() !== (kind === 'daily' ? 'daily' : 'weekly')) {
      return { lines: [], automations: 0, mentions: [] };
    }
    const span: AiAutomationDigestSpan = kind === 'daily' ? 'day' : 'week';
    let lines: string[];
    let mentions: AgendaMention[];
    try {
      const entries = await automationDigest.read(span, at);
      lines = aiAutomationDigestLines(span, entries);
      // D-410 slice 10, its third step's third part (§17.1) — each sentence counted from an automation's log opens it,
      // showing what it counted in this span.
      mentions = aiAutomationDigestMentions(span, at, entries).map(({ text, ref }) => ({ text, ref: { ...ref } }));
    } catch (error) {
      console.warn(`[situations] What your AI automations did could not be read for ${own ? `its own ${kind} message` : `the ${kind} stream`}`, error);
      return { lines: [], automations: 0, mentions: [] };
    }
    return lines.length === 0 ? { lines, automations: 0, mentions: [] }
      : { lines: [...lines, ...settingsSaid(automationDigest)], automations: lines.length - 1, mentions };
  };
  /** D-410 slice 10, the digest's third step, its second part (§8; §3.4, 9; §3.8) — how many of the owner's own settings
   *  stand apart from Recued's proposals: nothing when every one is as Recued proposes, and a count that cannot be read
   *  said so, never as none. */
  const settingsSaid = (digest: StreamAutomationDigest): string[] => {
    if (digest.settings === undefined) return [];
    let count: OwnerSettingsCount;
    try {
      count = digest.settings();
    } catch (error) {
      console.warn('[situations] The settings you set apart from Recued\'s proposals could not be counted', error);
      return [OWNER_SETTINGS_WORDS.unreadable];
    }
    const said = ownerSettingsSaid(count);
    return said === undefined ? [] : [said];
  };
  /** D-410 slice 10 (§4.1) — a day message's "Waiting to go": each call's line, numbered after the message's `before`
   *  other asks as their buttons are, the one time they go, and how many more wait. */
  const waitingSection = (waiting: { readonly items: readonly StreamWaitingItem[]; readonly more: number }, before: number): string[] => {
    const clock = new Intl.DateTimeFormat('en-GB', { timeZone: deps.timeZone(), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const one = waiting.items.length === 1;
    return ['Waiting to go',
      ...waiting.items.map((item, index) => `${before + index + 1}. ${item.what}${item.case_name ? ` · ${item.case_name}` : ''}`),
      `${one ? 'It goes' : 'They go'} at ${clock.format(waiting.items[0]!.goes_at)} unless you stop ${one ? 'it' : 'them'}.`,
      ...(waiting.more > 0 ? [`And ${String(waiting.more)} more in Recued.`] : [])];
  };
  /** D-340 slice 3 — a day message sent in one ask delivery to its messengers and email, with the asks it carries, each
   *  with its buttons: the stream's reminders, and (D-410 slice 10) Notify first's calls waiting for it. The app's card,
   *  and a channel that takes no ask, get it as before. Handed on, it retries on its own. */
  const carryingDelivery = (carrier: NonNullable<typeof deps.reminders>,
    reminders: Parameters<AssetReminderService['sendWithStream']>[0]['reminders'],
    toGo: { readonly via: StreamWaitingToGo; readonly items: readonly StreamWaitingItem[] } | undefined,
    channels: NotificationDeliveryChannel[] | null) =>
    async ({ title, text, mentions }: { title: string; text: string; mentions: AgendaMention[] }):
      Promise<{ delivered_to: readonly string[]; final?: boolean; stale?: boolean }> => {
      // D-410 slice 10 — what waits to go is kept as this message's just before it goes; one moved since it was read
      // has the message built again.
      if (toGo && !toGo.via.carry(toGo.items)) return { delivered_to: [], stale: true };
      const carried = await carrier.sendWithStream({ reminders, lead: { title, text }, channels,
        ...(toGo ? { carried: toGo.items.map(item => item.ask) } : {}) });
      if (carried?.stale) {
        await toGo?.via.carried(toGo.items, { kind: 'not_sent' });
        return { delivered_to: [], stale: true };
      }
      // Their clocks start once it reached a channel the owner reads; one that reached only the app has each ask
      // instead (§4.1). A send that threw leaves them carried: each asks instead once its carry's time is up.
      await toGo?.via.carried(toGo.items, carried !== null && carried.delivered.length > 0
        ? { kind: 'reached', at: now() } : { kind: 'not_reached' });
      const rest = carried ? carried.other_channels : channels;
      const sent = rest !== null && rest.length === 0 ? { delivered_to: [] as readonly string[] }
        : await deps.send({ title, text, ui_link_url: '#today', ...(mentions.length ? { mentions } : {}), ...(rest !== null ? { channels: rest } : {}) });
      return { delivered_to: [...new Set([...carried?.delivered ?? [], ...sent.delivered_to])], final: carried !== null };
    };
  /** One Agenda run, titled with its day, or its first and last. A day with nothing on sends nothing. */
  const sendAgenda = (id: string, mode: 'agenda' | 'agenda_manual', from: string, end: string): Promise<void> =>
    sendDayMessage(id, mode, 'agenda', async () => {
      const { lines, mentions } = await agendaLines(from, end, access!.context(ownerSource, null));
      if (!lines.length) return null;
      const last = shiftDays(end, -1);
      return { title: `Agenda · ${last === from ? dayTitle(from) : `${dayTitle(from)} to ${dayTitle(last)}`}`, lines, mentions };
    });
  /** D-343 slice 4 — one evening notice, for the day it closes. It always has something to send.
   *  D-343 §3.1: once the streams take over, it goes to the daily stream's channels. D-410 slice 10, step 2d (§4.1):
   *  after its ask, Notify first's calls waiting for it, under "Waiting to go", their notices in its one delivery; only
   *  while it reaches the owner beyond the app, as "Your day" lists them. */
  const sendCloseDay = (id: string, mode: 'close_day' | 'close_day_manual', day: string): Promise<void> =>
    sendDayMessage(id, mode, 'close_day', async () => {
      const notice = await closeDayNotice(day, access!.context(ownerSource, null));
      const channels = closeDayChannels(); const carrier = deps.reminders;
      const toGo = closingWaitingToGo !== undefined && carrier !== undefined && await reachesOwner(channels) ? closingWaitingToGo : undefined;
      const waiting = await readWaiting(toGo, STREAM_WAITING_MAX, now(), 'Close the day');
      const carried = toGo !== undefined && waiting.items.length ? { via: toGo, items: waiting.items } : undefined;
      return { title: notice.title, lines: [...notice.text.split('\n'), ...carried ? ['', ...waitingSection(waiting, 0)] : []],
        mentions: notice.mentions, ...(streamsActive() ? { channels: streamSettings('daily').channels } : {}),
        ...(carried && carrier ? { deliver: carryingDelivery(carrier, [], carried, channels),
          // And what waits to go still waits as it was read.
          unchanged: async () => carried.via.still(carried.items) } : {}) };
    });
  /** D-340 §3.2, §4 — what holds on `day`, the daily stream's first part, a line each: the state's
   *  title, and until when if it ends that day. A private one only with Include private items (D-340
   *  slice 5), and what the owner dismissed stays off, as on every surface that interrupts them. */
  const stateLines = async (day: string, context: SituationReadContext, namesPrivate = false): Promise<string[]> => {
    const hides = hiderFor(namesPrivate);
    const zone = deps.timeZone(); const at = now();
    const start = dueSpan(calendarDayMs(day)!, zone).start; const stop = dueSpan(calendarDayMs(shiftDays(day, 1))!, zone).start;
    const result = await deps.query({ time: { from: start, to: stop - 1 }, surface: 'today' }, { ...context, everyItem: true });
    const clock = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const seen = new Set<string>(); const lines: string[] = [];
    for (const item of result.clusters.flatMap(cluster => deps.memoryAllowed?.(cluster) === false ? [] : cluster.items)) {
      const key = JSON.stringify([item.ref.collection, item.ref.id, item.ref.field ?? null]);
      if (!isState(item) || hides(item) || dismissals.hides(item, at) || seen.has(key)) continue;
      seen.add(key);
      const until = item.when.value?.to;
      lines.push(`${item.what.value}${until !== undefined && until > start && until < stop ? ` · until ${clock.format(until)}` : ''}`);
    }
    return lines;
  };
  /** D-340 §3.2 — a stream's message for its days, in this order: what holds today (daily, under no
   *  heading, ruling 10), the Agenda, what is due that day (daily, when it lists no Agenda), and Coming
   *  up for the days after the Agenda's (or from its day, with no Agenda), each but the first under its heading. A part with nothing in it is left out, and a message
   *  with none is not sent. "Your day · Sat 7 Nov" or "Your week · Mon 2 Nov to Sun 8 Nov" (ruling
   *  12). A Coming up folded into it from another time says so once (§3.6). `dryRun`, the preview,
   *  asks no model and marks nothing. */
  const streamMessage = async (kind: SituationStreamKind, span: { from: string; end: string }, context: SituationReadContext, dryRun: boolean,
    ahead: string | null, missing?: string, sendAt?: number) => {
    const stream = streamSettings(kind); const sections: string[][] = []; const mentions: AgendaMention[] = [];
    const counts = { states: 0, agenda: 0, due_today: 0, coming_up: 0, reminders: 0, suggestions: 0, waiting: 0, automations: 0 };
    const parts: Array<NonNullable<Awaited<ReturnType<typeof digestPart>>>> = [];
    if (kind === 'daily') {
      const states = await stateLines(span.from, context, stream.include_private);
      if (states.length) { sections.push(states); counts.states = states.length; }
    }
    // D-340 slice 4 (§3.2, §3.3) — the AI suggestions, when they finished before it went: under what
    // holds today, ending with "Talk it over", their conversation. A reply quoting them works too.
    const suggestions = stream.agenda && stream.suggestions && ahead !== null ? await suggestionsFor(kind, ahead) : null;
    if (suggestions) {
      const chars = Array.from(suggestions.text);
      const text = chars.length > DONE_TEXT_MAX_CHARS ? `${chars.slice(0, DONE_TEXT_MAX_CHARS).join('')}…` : suggestions.text;
      const base = answers?.publicBaseUrl?.();
      sections.push(['Suggestions', ...text.split('\n'), base
        ? `Talk it over: ${base.replace(/\/+$/u, '')}/#chat/session/${encodeURIComponent(suggestions.session_id)}`
        : 'Talk it over: reply to this message, or open Today in Recued.']);
      counts.suggestions = 1;
    }
    // D-340 ruling 13 — suggestions that did not come say so, where they would have been.
    const suggestionsAt = sections.length;
    // D-340 slice 3 (§3.1) — the day's reminders, by number, as their buttons are numbered: in the
    // daily stream that lists their day, the owner's, never one that went at once.
    const reminders = kind === 'daily' && stream.reminders && deps.reminders
      ? deps.reminders.streamReminders({ namesPrivate: stream.include_private, day: span.from }) : [];
    if (stream.agenda) {
      // D-407 Q9 — a birthday, or another occasion on the day, whose reminder this message carries is said there, not here too.
      const reminded = new Set(reminders.flatMap(reminder => { const row = occurrences.get(reminder.occurrence_id);
        return row?.subject_kind === 'occasion' ? [`${row.asset_id} ${row.rule_id}`] : []; }));
      const agenda = await agendaLines(span.from, span.end, context, { namesPrivate: stream.include_private, leaveOut: item => {
        const own = item.when_day !== undefined && item.ref.collection !== 'calendar' ? occasionReminderOf(item) : undefined;
        return own !== undefined && reminded.has(`${own.occasion_id} ${own.rule_id}`); } });
      if (agenda.lines.length) { sections.push(['Agenda', ...agenda.lines]); mentions.push(...agenda.mentions); counts.agenda = agenda.items; }
    }
    // §3.2 — Due today is redundant beside Reminders, as it is beside the Agenda.
    const due = kind === 'daily' && stream.due_today && !stream.agenda && !reminders.length
      ? await digestPart('day_of', span.from, 1, context, { dryRun, resolutions: false, namesPrivate: stream.include_private, leaveAhead: stream.coming_up }) : null;
    const dueLines = due?.lines.length ? [span.from === assetDateAt(now(), deps.timeZone()) ? 'Due today' : 'Due tomorrow', ...due.lines] : null;
    if (due) { parts.push(due); counts.due_today = due.items; }
    if (dueLines) sections.push(dueLines);
    if (reminders.length) {
      sections.push(['Reminders', ...reminders.flatMap((reminder, index) => [`${index + 1}. ${reminder.ask.message.title ?? 'Reminder'}`, reminder.ask.message.text])]);
      counts.reminders = reminders.length;
    }
    // D-410 slice 10 (§4.1) — Notify first's calls waiting for it, numbered after the reminders as their buttons are: as
    // many as one delivery holds beside them, at most ten, the rest waiting for the next. Never costs the message.
    // Only while it reaches the owner beyond the app: a call waiting for it asks instead while it does not (§4.1).
    const toGo = kind === 'daily' && waitingToGo !== undefined && await reachesOwner(stream.channels) ? waitingToGo : undefined;
    const waiting = await readWaiting(toGo, Math.min(STREAM_WAITING_MAX, STREAM_ASKS_MAX - reminders.length), sendAt ?? now(), 'the stream');
    if (waiting.items.length) { sections.push(waitingSection(waiting, reminders.length)); counts.waiting = waiting.items.length; }
    // D-410 slice 10 (§8) — the digest, in the stream its choice names: what the AI automations did since a day, or a
    // week, before it goes. Its count is the automations with a line, under its heading.
    const digest = await readDigest(kind, sendAt ?? now());
    if (digest.lines.length) {
      sections.push(digest.lines); counts.automations = digest.automations;
      // Its links come after the Agenda's, as its text does: the app finds each after the one before it.
      if (mentions.length + digest.mentions.length <= MESSAGE_MENTIONS_MAX) mentions.push(...digest.mentions);
    }
    if (stream.coming_up) {
      // The days after the Agenda's: what it lists is not repeated under Coming up in the same message,
      // including what the read brings in from before its window because it is not over yet.
      const zone = deps.timeZone(); const listed = { from: dueSpan(calendarDayMs(span.from)!, zone).start, to: dueSpan(calendarDayMs(span.end)!, zone).start };
      const onAgenda = (item: SituationItem): boolean => item.when.value !== null
        && (item.when.value.from === item.when.value.to ? item.when.value.from >= listed.from && item.when.value.from < listed.to
          : item.when.value.from < listed.to && item.when.value.to > listed.from);
      const coming = await digestPart('overview', stream.agenda ? span.end : span.from, stream.look_ahead_days, context,
        { dryRun, namesPrivate: stream.include_private, ...(stream.agenda ? { leaveOut: onAgenda } : {}), ...(due ? { saidAbove: due.says } : {}) });
      if (coming) { sections.push(['Coming up', ...coming.lines, ...coming.tail]); parts.push(coming); counts.coming_up = coming.items; }
      else dueLines?.push(...due!.tail);
    } else if (due?.ahead.lines.length) {
      sections.push(['Coming up', ...due.ahead.lines, ...due.tail]); counts.coming_up = due.ahead.items;
    } else dueLines?.push(...due!.tail);
    const last = shiftDays(span.end, -1);
    const title = kind === 'daily' ? `${STREAM_DAY_TITLE} · ${dayTitle(span.from)}` : `${STREAM_WEEK_TITLE} · ${dayTitle(span.from)} to ${dayTitle(last)}`;
    const note = deps.store.readSetting<string>(`situations.stream_fold_note.${kind}`, '');
    if (missing !== undefined && counts.suggestions === 0 && stream.agenda && stream.suggestions && sections.length > 0) {
      sections.splice(Math.min(suggestionsAt, sections.length), 0, ['Suggestions', missing]);
    }
    const lines = sections.length ? [...note ? [note, ''] : [], ...sections.flatMap((section, index) => [...index ? [''] : [], ...section])] : [];
    return { title, lines, mentions, counts, parts, note, reminders, suggestions,
      ...(toGo !== undefined && waiting.items.length ? { waiting: { via: toGo, items: waiting.items } } : {}) };
  };
  /** D-340 slice 2 — one run of a stream, to its channels. Once it went, its Coming up and Due today
   *  count as sent, and its fold note has been said. */
  const sendStream = (kind: SituationStreamKind, id: string, mode: string, span: { from: string; end: string }, ahead: string | null,
    missing?: MissingSuggestions, preparedAt?: number): Promise<void> =>
    sendDayMessage(id, mode, STREAM_FEATURE[kind], async () => {
      const message = await streamMessage(kind, span, access!.context(ownerSource, null), false, ahead,
        missing === undefined ? undefined : SUGGESTIONS_MISSING[missing]);
      if (!message.lines.length) return null;
      const channels = streamSettings(kind).channels; const carrier = deps.reminders;
      const asked = streamSettings(kind).agenda && streamSettings(kind).suggestions;
      const timing: SituationRunTiming = { ...(preparedAt !== undefined ? { prepared_at: preparedAt } : {}),
        ...(asked && (message.counts.suggestions > 0 || missing !== undefined) ? { suggestions: message.counts.suggestions > 0 ? 'included' as const : missing! } : {}) };
      return { title: message.title, lines: message.lines, mentions: message.mentions, channels, timing,
        // D-340 slice 3 — with reminders, or what waits to go, one ask delivery carries this message.
        ...((message.reminders.length || message.waiting) && carrier
          ? { deliver: carryingDelivery(carrier, message.reminders, message.waiting, channels) } : {}),
        // D-410 slice 10 — and what waits to go still waits as it was read.
        unchanged: async () => (await Promise.all(message.parts.map(part => part.unchanged()))).every(Boolean)
          && (message.waiting === undefined || message.waiting.via.still(message.waiting.items)),
        commit: sendAt => {
          for (const part of message.parts) part.commit(sendAt, id);
          if (message.note) deps.store.writeSetting(`situations.stream_fold_note.${kind}`, '');
          // D-340 slice 4 — carried inside it, the suggestions do not go again on their own.
          if (message.suggestions) claimPromptScheduleDone(deps.db, message.suggestions.schedule_id, message.suggestions.turn_id, 'included', sendAt);
        } };
    });
  /** D-340 §3.7 — a stream's next message as it would go now, for the preview on Today: the days of
   *  its next run (or, while it is off, the days it would list if it went now), how many lines each
   *  part holds, and its text. Nothing is sent, marked or asked of a model. */
  const streamPreview = async (kind: SituationStreamKind): Promise<SituationStreamPreview> => {
    if (!access || !deps.isVaultUnlocked()) throw new Error('Unlock Recued to preview your stream');
    const stream = streamSettings(kind); const zone = deps.timeZone(); const next = nextStream(kind);
    const day = assetDateAt(next ?? now(), zone);
    const span = agendaSpan(asAgenda(kind, next === null ? { ...stream, weekday: isoWeekdayOf(day) } : stream), day, false);
    // D-410 slice 10 — what waits to go, with the time it would go once this message went.
    const message = await streamMessage(kind, { from: span.start, end: span.end }, access.context(ownerSource, null), true,
      streamRun(kind, day, dueTime(stream).late, zone)?.id ?? null, undefined, next ?? undefined);
    return { title: message.title, counts: message.counts, text: message.lines.join('\n').slice(0, 12_000),
      ...(next === null ? {} : { next_at: next, time_zone: zone }) };
  };
  /** D-340 slice 2 — a stream's part of a tick, or its Send now: what it would list if it went now,
   *  today or tomorrow, and a week as if today were its weekday. As the Agenda's: a run still waiting
   *  from an earlier day or week is not sent late. */
  /** 2026-12-12 (D-342 §64; the owner: "do the latter", of still running the suggestions when a marked pursuit is due) —
   *  whether a stream's suggestions, run now, would offer a pursuit a step: their own read (`include_pursuits`, a private
   *  pursuit only while the stream names private items), taking nothing (`peekPursuitSteps`). D-338 §5's empty-day skip
   *  came before the suggestions offered steps, and a pursuit has no time, so a day with nothing on offered none: one kept
   *  to the weekend, with the weekends free, never came. */
  const stepDue = async (kind: SituationStreamKind, run: { from: string; end: string }, context: SituationReadContext): Promise<boolean> => {
    // 2026-12-14 (D-342 §79) — a week that leaves them to the mornings has none due: one with nothing on runs no suggestions.
    if (kind === 'weekly' && weekLeavesPursuits()) return false;
    const zone = deps.timeZone(); const startOf = (day: string) => dueSpan(calendarDayMs(day)!, zone).start;
    const result = await deps.query({ time: { from: startOf(run.from), to: startOf(run.end) - 1 }, surface: 'tool', include_pursuits: true,
      ...(streamSettings(kind).include_private ? { pursuits_name_private: true } : {}) }, { ...context, peekPursuitSteps: true });
    return result.clusters.some(cluster => cluster.items.some(item => item.suggest_step !== undefined));
  };
  /** D-340 ruling 13 (the owner, 2026-11-15) — whether a stream's message may go yet: at its time Recued
   *  starts preparing the day and its AI suggestions start too; the message waits while they make
   *  progress and goes once, with them inside or a line saying why they are missing. Read from the run's
   *  own records: its schedule's outcome, and when its conversation last had a row (a lookup started or
   *  ended, an answer); never a message's text. A day whose agenda lists nothing has none to wait for, unless a
   *  pursuit's step is due (D-342 §64): then it goes with them alone, or not at all if they are missing. */
  const suggestionsGate = async (kind: SituationStreamKind, run: { id: string; from: string; end: string }, dueAt: number):
    Promise<{ wait: true } | { missing?: MissingSuggestions }> => {
    const stream = streamSettings(kind);
    if (!stream.agenda || !stream.suggestions || !access) return {};
    if (await suggestionsFor(kind, run.id)) return {};
    // 2026-12-12 (D-342 §64) — none for a day the Agenda lists nothing for, unless a pursuit's step is due: they run then
    //   (`agendaRunGate`), and the message goes with them alone. Not looked for once the day's message is settled: it
    //   goes no more, and the look is a whole read, which every later tick of the day would make again.
    const context = access.context(ownerSource, null);
    if ((await agendaLines(run.from, run.end, context)).lines.length === 0) {
      const settled = (deps.db.prepare('SELECT state FROM scheduled_situation_runs WHERE id=?').get(run.id) as { state: string } | undefined)?.state;
      if (settled === 'sent' || settled === 'skipped' || settled === 'uncertain' || !await stepDue(kind, run, context)) return {};
    }
    const at = now(); const elapsed = at - dueAt;
    const stuck = (): { wait: true } | { missing: MissingSuggestions } => (elapsed >= SUGGESTIONS_STALL_MS ? { missing: 'stuck' } : { wait: true });
    if (elapsed >= SUGGESTIONS_BACKSTOP_MS) return { missing: 'stuck' };
    const schedule_id = streamSuggestions[kind].scheduleId(); const schedules = deps.promptSchedules?.();
    if (!schedule_id || !schedules) return {};
    try {
      const occurrence = deps.db.prepare(`SELECT turn_id, due_at FROM chat_prompt_occurrences WHERE schedule_id=? AND due_at>=?
        AND occurrence_id NOT LIKE ? ORDER BY due_at DESC LIMIT 1`).get(schedule_id, dueAt - 60_000, `${schedule_id}:manual:%`) as
        { turn_id: string | null; due_at: number } | undefined;
      if (!occurrence?.turn_id) return elapsed >= SUGGESTIONS_STALL_MS ? { missing: 'not_started' } : { wait: true };
      const schedule = await schedules.get(schedule_id);
      const status = schedule.last_turn_id === occurrence.turn_id ? schedule.last_outcome?.status : undefined;
      // Finished, yet nothing to carry: out of its rounds, or no answer.
      if (status !== undefined && promptRanToItsEnd(schedule.last_outcome)) return { missing: 'unfinished' };
      if (status === 'needs_approval' || status === 'needs_attention') return { missing: 'approval' };
      if (status === 'failed' || status === 'interrupted' || status === 'cancelled' || status === 'withdrawn') return { missing: 'failed' };
      // Queued or running: it is moving while its conversation gains rows, and while it waits out a pause
      // of its AI source, until it calls again.
      const last = (deps.db.prepare('SELECT MAX(ts) AS ts FROM chat_messages WHERE session_id=? AND turn_id=?')
        .get(schedule.session_id, occurrence.turn_id) as { ts: number | null } | undefined)?.ts ?? 0;
      const waited = pauseWaits.get(occurrence.turn_id) ?? 0;
      // 2026-12-12 (D-342 §68) — a model call started after its last row is still in progress: moving for
      //   SUGGESTIONS_CALL_STALL_MS from its start. Once a row follows it, the call has ended.
      const call = modelCalls.get(occurrence.turn_id);
      if (call !== undefined && call >= Math.max(last, waited)) return at - call >= SUGGESTIONS_CALL_STALL_MS ? { missing: 'stuck' } : { wait: true };
      return at - Math.max(dueAt, occurrence.due_at, last, waited) >= SUGGESTIONS_STALL_MS ? { missing: 'stuck' } : { wait: true };
    } catch { return stuck(); }
  };
  // D-340 ruling 13 — one recheck at a time, while a message waits for its suggestions; `stop` clears it.
  let recheck: ReturnType<typeof setTimeout> | undefined;
  const recheckSoon = (): void => {
    if (recheck !== undefined || stopped || deps.suggestionsRecheckMs === undefined) return;
    recheck = setTimeout(() => { recheck = undefined; void tick().catch(() => {}); }, deps.suggestionsRecheckMs);
    recheck.unref?.();
  };
  const streamTick = async (kind: SituationStreamKind, manual: boolean): Promise<void> => {
    if (stopped || !access || !deps.isVaultUnlocked() || !streamsActive()) return;
    const stream = streamSettings(kind); const at = now(); const zone = deps.timeZone(); const day = assetDateAt(at, zone);
    const feature = STREAM_FEATURE[kind];
    if (manual) {
      const span = agendaSpan(asAgenda(kind, { ...stream, weekday: isoWeekdayOf(day) }), day, false);
      // D-340 slice 4 — it carries the suggestions today's run would.
      await sendStream(kind, `${feature}_manual:${randomUUID()}`, `${feature}_manual`, { from: span.start, end: span.end },
        streamRun(kind, day, dueTime(stream).late, zone)?.id ?? null); return;
    }
    const { due, late } = dueTime(stream);
    const current = stream.enabled ? streamRun(kind, day, late, zone) : null;
    for (const older of deps.db.prepare("SELECT id,state FROM scheduled_situation_runs WHERE mode=? AND state IN ('pending','sending')").all(feature) as Array<Pick<RunRow, 'id' | 'state'>>) {
      if (older.id !== current?.id) deps.db.prepare('UPDATE scheduled_situation_runs SET state=? WHERE id=?').run(older.state === 'sending' ? 'uncertain' : 'superseded', older.id);
    }
    const clock = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    if (!current || clock.format(at) < due || deps.isQuiet(at)) return;
    // D-340 ruling 13 — one message: it waits for the suggestions while they make progress.
    const dueAt = zonedWallClockToEpochMs(`${day}T${due}`, zone);
    const gate = dueAt === null ? {} : await suggestionsGate(kind, current, dueAt);
    if ('wait' in gate) { recheckSoon(); return; }
    await sendStream(kind, current.id, feature, current, current.id, gate.missing, dueAt ?? undefined);
  };
  /** D-410 slice 10 (§8, §17.1) — the digest's own run, while the stream its choice names is off: at that stream's time,
   *  once a day or a week as that stream's own runs go, so one missed while the server was down goes later that day or
   *  week. One whose time came before that stream last changed goes with the next instead: turning "Your day" off after
   *  it carried the digest sends no second one that day. None while the owner has no AI automation. */
  const automationDigestRun = (day: string, zone: string): { id: string; kind: SituationStreamKind; feature: AutomationDigestFeature; due: string } | null => {
    const kind = automationDigestChoice();
    if (kind === 'off' || streamSettings(kind).enabled || !automationDigestOffered()) return null;
    const { due, late } = dueTime(streamSettings(kind));
    const run = streamRun(kind, day, late, zone);
    return run === null ? null : { id: `${AUTOMATION_DIGEST_FEATURE[kind]}:${run.slot}`, kind, feature: AUTOMATION_DIGEST_FEATURE[kind], due };
  };
  /** …and its part of a tick: a message of its own, to that stream's channels, opening the automations, only when one
   *  has anything to say. An earlier one still waiting is not sent late, as a stream's is not. */
  const automationDigestTick = async (): Promise<void> => {
    if (stopped || !access || !deps.isVaultUnlocked()) return;
    const at = now(); const zone = deps.timeZone();
    const current = automationDigestRun(assetDateAt(at, zone), zone);
    for (const feature of Object.values(AUTOMATION_DIGEST_FEATURE)) {
      for (const older of deps.db.prepare("SELECT id,state FROM scheduled_situation_runs WHERE mode=? AND state IN ('pending','sending')").all(feature) as Array<Pick<RunRow, 'id' | 'state'>>) {
        if (older.id !== current?.id) deps.db.prepare('UPDATE scheduled_situation_runs SET state=? WHERE id=?').run(older.state === 'sending' ? 'uncertain' : 'superseded', older.id);
      }
    }
    const clock = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    if (!current || clock.format(at) < current.due || deps.isQuiet(at)) return;
    await sendDayMessage(current.id, current.feature, current.feature, async () => {
      // Its heading is its title: "Your AI automations, the last 24 hours".
      const digest = await readDigest(current.kind, now(), true);
      const [title, ...lines] = digest.lines;
      return title === undefined ? null : {
        title, lines, mentions: digest.mentions.length <= MESSAGE_MENTIONS_MAX ? [...digest.mentions] : [],
        channels: streamSettings(current.kind).channels, link: AUTOMATION_DIGEST_LINK,
      };
    });
  };
  /** The Agenda's part of a tick, or its Send now. What a run lists is `agendaSpan`'s. An agenda
   *  still waiting from an earlier day, or from an earlier week or the other frequency, is not
   *  sent late: a known failure is superseded, an unknown send stays uncertain. */
  const agendaTick = async (manual: boolean): Promise<void> => {
    if (stopped || !access || !deps.isVaultUnlocked()) return;
    const agenda = agendaSettings(); const at = now(); const zone = deps.timeZone(); const day = assetDateAt(at, zone);
    const { due, late } = dueTime(agenda);
    if (manual) {
      // Send now lists what the agenda would if it went now: today or tomorrow, and a week as if
      // today were its weekday, so it shows all seven days on any day.
      const span = agendaSpan({ ...agenda, weekday: isoWeekdayOf(day) }, day, false);
      await sendAgenda(`agenda_manual:${randomUUID()}`, 'agenda_manual', span.start, span.end); return;
    }
    const current = agenda.enabled ? agendaRun(day, late, zone) : null;
    for (const older of deps.db.prepare("SELECT id,state FROM scheduled_situation_runs WHERE mode='agenda' AND state IN ('pending','sending')").all() as Array<Pick<RunRow, 'id' | 'state'>>) {
      if (older.id !== current?.id) deps.db.prepare('UPDATE scheduled_situation_runs SET state=? WHERE id=?').run(older.state === 'sending' ? 'uncertain' : 'superseded', older.id);
    }
    const clock = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    if (!current || clock.format(at) < due || deps.isQuiet(at)) return;
    await sendAgenda(current.id, 'agenda', current.from, current.end);
  };
  /** D-343 slice 4 — Close the day's part of a tick, or its Send now (today, at once). As the
   *  Agenda's: an evening notice still waiting from an earlier day is not sent late. */
  const closeDayTick = async (manual: boolean): Promise<void> => {
    if (stopped || !access || !deps.isVaultUnlocked()) return;
    const closing = closeDaySettings(); const at = now(); const zone = deps.timeZone(); const day = assetDateAt(at, zone);
    if (manual) { await sendCloseDay(`close_day_manual:${randomUUID()}`, 'close_day_manual', day); return; }
    const { due, late } = dueTime(closing);
    const current = closing.enabled ? closeDayRun(day, late, zone) : null;
    for (const older of deps.db.prepare("SELECT id,state FROM scheduled_situation_runs WHERE mode='close_day' AND state IN ('pending','sending')").all() as Array<Pick<RunRow, 'id' | 'state'>>) {
      if (older.id !== current?.id) deps.db.prepare('UPDATE scheduled_situation_runs SET state=? WHERE id=?').run(older.state === 'sending' ? 'uncertain' : 'superseded', older.id);
    }
    const clock = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    if (!current || clock.format(at) < due || deps.isQuiet(at)) return;
    await sendCloseDay(current.id, 'close_day', current.day);
  };
  /** D-338 — whether the Agenda's AI suggestions have anything to look at: the Agenda's own run for
   *  the time they fall due, and what it lists. A day it would send nothing for gets no run at all
   *  (no model call, nothing in their conversation); a run whose time came before the owner last
   *  changed the Agenda, or with the Agenda off, neither. Without the vault or the owner's access it
   *  cannot tell, and the run goes as before: its notice still waits on the Agenda (`agendaDoneGate`). */
  const agendaRunGate = async (schedule: PromptSchedule, due_at: number): Promise<'run' | 'skip'> => {
    if (schedule.managed_by !== 'agenda') return 'run';
    if (stopped || !access || !deps.isVaultUnlocked()) return 'run';
    if (streamsActive()) {
      // D-340 slice 2 — a stream's suggestions: its own run for the time they fall due, and what its
      // Agenda lists. The weekly stream's schedule is its own; every other is the daily one's.
      const kind: SituationStreamKind = weeklySuggestions.owns(schedule.schedule_id) ? 'weekly' : 'daily';
      const stream = streamSettings(kind);
      if (!stream.enabled || !stream.agenda) return 'skip';
      // D-340 slice 4 — they are for the stream run they start ahead of.
      const run = streamRunAhead(kind, due_at);
      if (!run) return 'skip';
      const settled = (deps.db.prepare('SELECT state FROM scheduled_situation_runs WHERE id=?').get(run.id) as { state: string } | undefined)?.state;
      if (settled === 'sent' || settled === 'uncertain') return 'run';
      if (settled === 'skipped' || settled === 'superseded') return 'skip';
      // 2026-12-12 (D-342 §64) — and on a day it lists nothing for, while a pursuit's step is due. Not before the streams
      //   (below): every server takes them over when it starts, and the Agenda's own suggestions' notice goes only beside
      //   an Agenda that went.
      const context = access.context(ownerSource, null);
      return (await agendaLines(run.from, run.end, context)).lines.length > 0 || await stepDue(kind, run, context) ? 'run' : 'skip';
    }
    const agenda = agendaSettings();
    if (!agenda.enabled) return 'skip';
    const zone = deps.timeZone(); const { late } = dueTime(agenda);
    // A time quiet hours carry past midnight goes the morning after, as the Agenda's tick has it.
    const day = assetDateAt(due_at, zone); const run = agendaRun(late ? shiftDays(day, 1) : day, late, zone);
    if (!run) return 'skip';
    const settled = (deps.db.prepare('SELECT state FROM scheduled_situation_runs WHERE id=?').get(run.id) as { state: string } | undefined)?.state;
    if (settled === 'sent' || settled === 'uncertain') return 'run';
    if (settled === 'skipped' || settled === 'superseded') return 'skip';
    return (await agendaLines(run.from, run.end, access.context(ownerSource, null))).lines.length > 0 ? 'run' : 'skip';
  };
  /** D-338 — the suggestions' schedule follows what it should be on the Agenda's own clock, with no
   *  save: a request a Recued update reworded, a server zone that moved. Its failure holds neither
   *  run; it is counted once a day (`agenda_suggestions.refresh_failed`) and tried again next tick. */
  const refreshSuggestions = async (): Promise<void> => {
    if (stopped || !deps.isVaultUnlocked()) return;
    try {
      // D-340 slice 2 — once the streams take over, each stream's suggestions follow that stream.
      if (!streamsActive()) await agendaSuggestions.refresh(agendaSettings());
      else for (const kind of ['daily', 'weekly'] as const) await streamSuggestions[kind].refresh(asAgenda(kind, streamSettings(kind)));
    } catch {
      deps.store.measure('agenda_suggestions.refresh_failed', 1, {}, now(), `agenda-suggestions-refresh-failed:${assetDateAt(now(), deps.timeZone())}`);
    }
  };
  type TickKind = 'tick' | 'digest' | 'agenda' | 'close_day' | 'stream_daily' | 'stream_weekly';
  const tickOnce = async (kind: TickKind): Promise<void> => {
    if (kind === 'tick') await refreshSuggestions();
    // Each feature runs on its own: a Digest that fails does not hold the day's Agenda, nor either
    // the evening notice. A Send now runs its own feature only. D-340 slice 2: once the streams take
    // over, they send in place of the Digest and the Agenda.
    try {
      if (streamsActive()) {
        try { if (kind === 'tick' || kind === 'stream_daily') await streamTick('daily', kind === 'stream_daily'); }
        finally {
          try { if (kind === 'tick' || kind === 'stream_weekly') await streamTick('weekly', kind === 'stream_weekly'); }
          // D-410 slice 10 (§8) — and the digest in a message of its own, while the stream its choice names is off.
          finally { if (kind === 'tick') await automationDigestTick(); }
        }
      } else {
        try { if (kind === 'tick' || kind === 'digest') await digestTick(kind === 'digest'); }
        finally { if (kind === 'tick' || kind === 'agenda') await agendaTick(kind === 'agenda'); }
      }
    } finally { if (kind === 'tick' || kind === 'close_day') await closeDayTick(kind === 'close_day'); }
  };
  /** Retention: an overview run or attempt older than `before` goes, except a run
   * still to retry, the last run and the last sent one that Settings shows (the Digest's
   * and the Agenda's each), and an uncertain run no later send of its own feature has
   * followed. A cluster still new that the overview
   * has not listed since `before` goes: if it comes back it is new again. What the
   * overview kept about a situation that is gone goes with it. */
  const prune = (before: number): { overview_runs: number; overview_attempts: number; overview_clusters: number; overview_cached: number } => {
    if (!Number.isSafeInteger(before)) throw new Error('Invalid overview retention');
    return deps.db.transaction(() => ({
      overview_clusters: deps.store.dropNew((deps.db.prepare(`SELECT s.id FROM situations s LEFT JOIN scheduled_situation_listed l ON l.id=s.id
        WHERE s.id LIKE 'situation-%' AND COALESCE(l.at,s.updated_at)<?`).all(before) as { id: string }[]).map(row => row.id)),
      overview_attempts: deps.db.prepare('DELETE FROM scheduled_situation_attempts WHERE at<?').run(before).changes,
      overview_runs: deps.db.prepare(`DELETE FROM scheduled_situation_runs WHERE at<? AND state NOT IN ('pending','sending')
        ${(['digest', 'agenda', 'close_day', 'stream', 'stream_week', 'ai_automation_digest', 'ai_automation_digest_week'] as const).map(feature => `
        AND rowid NOT IN (SELECT rowid FROM scheduled_situation_runs WHERE ${runsOf(feature)} ORDER BY at DESC,rowid DESC LIMIT 1)
        AND rowid NOT IN (SELECT rowid FROM scheduled_situation_runs WHERE ${runsOf(feature)} AND state='sent' ORDER BY at DESC,rowid DESC LIMIT 1)`).join('')}
        AND NOT (state='uncertain' AND NOT EXISTS (SELECT 1 FROM scheduled_situation_runs later WHERE later.state='sent' AND later.at>scheduled_situation_runs.at
          AND ${featureOf('later.mode')} = ${featureOf('scheduled_situation_runs.mode')}))`).run(before).changes,
      overview_cached: deps.db.prepare('DELETE FROM scheduled_situation_seen WHERE id NOT IN (SELECT id FROM situations)').run().changes
        + deps.db.prepare('DELETE FROM scheduled_situation_summaries WHERE id NOT IN (SELECT id FROM situations)').run().changes
        + deps.db.prepare('DELETE FROM scheduled_situation_listed WHERE id NOT IN (SELECT id FROM situations)').run().changes,
    }))();
  };
  const run = (kind: TickKind = 'tick'): Promise<void> => {
    if (active) return active as Promise<void>;
    const pending = tickOnce(kind); active = pending;
    void pending.finally(() => { if (active === pending) active = undefined; }).catch(() => {}); return pending;
  };
  /** ⛔ A STOP DOES NOT WAIT FOR THE SEND. A run reads the window twice, may
   *  ask a model for each group's summary and then sends through every channel
   *  (30 s a messenger, 30 to 120 s an email), and a drain step has 5 s while
   *  the process exits right after the drain anyway. Nothing is lost by it:
   *  `stopped` sends nothing more and starts no model call, and a run is marked
   *  `sending` with its attempt counted BEFORE its send, so a send cut short is
   *  found as `sending` by the first tick after the restart and repeated once,
   *  saying so ("Repeating once because the previous delivery could not be
   *  confirmed."), or shown as uncertain in Settings after a second try. A run
   *  stopped before its send marked nothing, and is built again then. */
  const stops = new AbortController();
  /** The tick, settled no later than `STOP_GRACE_MS` after `stop`: the
   *  interval that runs it waits for what it returns, inside the same drain
   *  step as `stop`. The run itself goes on. */
  const tick = (): Promise<void> => {
    // Stopped: no new run, and the one in progress is `stop`'s to wait for.
    if (stopped) return Promise.resolve();
    return releasedAtStop(run(), stops.signal, undefined);
  };
  return { bindAccess(value: SituationAccess) { access = value; }, today, status, settings, setSettings, agendaStatus, agendaSettings, setAgenda, prune, tick,
    // D-338 — the rule the Agenda and the digest hide a title by, lent to what a model reads.
    isPrivateItem: (item: Pick<SituationItem, 'ref' | 'evidence'>): boolean => privateItem(item),
    // D-340 slice 5 — whether the notice a reply quotes names private items: "Your day" and Close the
    // day by the daily stream's choice, "Your week" by the weekly one's.
    namesPrivateIn: (title: string): boolean => streamsActive() && (/^Your week · /u.test(title) ? streamSettings('weekly').include_private
      : /^(?:Your day|Close the day) · /u.test(title) && streamSettings('daily').include_private),
    // D-342 §5 — the suggestions' own run reads the owner's active pursuits beside the day: the
    // Agenda's, or either stream's once the streams take over.
    // 2026-12-14 (D-342 §79) — the weekly stream's only while the daily one sends no suggestions (`weekLeavesPursuits`).
    readsPursuits: (source: Parameters<typeof agendaSuggestions.isOwnRun>[0]): boolean =>
      agendaSuggestions.isOwnRun(source) || (weeklySuggestions.isOwnRun(source) && !weekLeavesPursuits()),
    // D-339 slice 6 — a Body's values reach a model's general read only for a stream's own
    // suggestions while that stream includes private items (D-340 §3.4); every other read sees names.
    showsWithheldValues: (source: Parameters<typeof agendaSuggestions.isOwnRun>[0]): boolean => streamsActive()
      && ((agendaSuggestions.isOwnRun(source) && streamSettings('daily').include_private)
        || (weeklySuggestions.isOwnRun(source) && streamSettings('weekly').include_private)),
    // D-338 slice 3 — after a save: the suggestions' schedule follows the Agenda's settings.
    syncAgendaSuggestions: () => agendaSuggestions.sync(agendaSettings()),
    // The done notices of either stream's suggestions wait on that stream's own run.
    agendaDoneGate: ((schedule, occurrence) => (weeklySuggestions.owns(schedule.schedule_id) ? weeklySuggestions : agendaSuggestions)
      .doneGate(schedule, occurrence)) as typeof agendaSuggestions.doneGate,
    agendaRunGate,
    // D-340 slice 2 — the streams: taking over from the Agenda and Coming up (once, at start), their
    // settings, status, preview and Send now, and their suggestions kept in step after a save.
    streamsActive, takeOverStreams, streamSettings, setStream, streamStatus, streamPreview, holdsReminders,
    // 2026-12-24 (D-343 §10.65) — the app's one question after a pursuit is added, and its yes.
    pursuitMessages,
    // D-410 slice 10 (§4.1) — Notify first's calls that wait for "Your day", or (step 2d) Close the day, which its
    // message carries; and whether each message goes, reaching the owner beyond the app.
    bindWaitingToGo: (toGo: StreamWaitingToGo, timing: 'your_day' | 'close_the_day' = 'your_day') => {
      if (timing === 'close_the_day') closingWaitingToGo = toGo; else waitingToGo = toGo;
    },
    // D-410 slice 10 (§8) — what the AI automations did, for the digest in "Your day" or "Your week", or its own message.
    bindAutomationDigest: (digest: StreamAutomationDigest) => { automationDigest = digest; },
    dayMessageReaches, closeDayMessageReaches,
    // Part 4 — and each as an automation's settings read it.
    dayMessageState,
    // Step 2d — when each next goes, as its status says it: a call that must go by a booking's time waits for one only
    // when it would go an hour after it, before that time.
    messageNextAt: (timing: 'your_day' | 'close_the_day'): number | null =>
      timing === 'your_day' ? nextStream('daily') : nextCloseDay(),
    // D-340 slice 4 — the suggestions inside the stream: what reads their answers, Today's copy of them,
    // and their run's own tool rounds (ruling 9).
    bindSuggestionAnswers: (reader: NonNullable<typeof answers>) => { answers = reader; }, todaySuggestions,
    suggestionsToolRounds: (source: Parameters<typeof agendaSuggestions.isOwnRun>[0]): number | undefined =>
      agendaSuggestions.isOwnRun(source) || weeklySuggestions.isOwnRun(source) ? SUGGESTIONS_TOOL_ROUNDS : undefined,
    // 2026-11-30 (the season drive) — their run opens fresh (no tail, brief, results kept raw or waiting
    // statements: yesterday's Body state read as today's), and lists only the reads it uses.
    suggestionsStartFresh: (source: Parameters<typeof agendaSuggestions.isOwnRun>[0]): boolean =>
      agendaSuggestions.isOwnRun(source) || weeklySuggestions.isOwnRun(source),
    suggestionsRunTools: (source: Parameters<typeof agendaSuggestions.isOwnRun>[0]): ReadonlySet<string> | undefined =>
      agendaSuggestions.isOwnRun(source) || weeklySuggestions.isOwnRun(source) ? SUGGESTIONS_RUN_TOOLS : undefined,
    // 2026-11-30 (the owner: "add the wait to the morning suggestions too") — and wait out a short pause of
    // their AI source, as a turn closing a day does, saying here when the wait ends.
    suggestionsPauseWait: (source: Parameters<typeof agendaSuggestions.isOwnRun>[0]): ((turn_id: string, until: number) => void) | undefined =>
      agendaSuggestions.isOwnRun(source) || weeklySuggestions.isOwnRun(source) ? notePauseWait : undefined,
    // 2026-12-12 (D-342 §68; the owner: "5 min for a call") — and say when each model call starts, the stream counting a
    //   call in progress as moving for SUGGESTIONS_CALL_STALL_MS.
    suggestionsModelCall: (source: Parameters<typeof agendaSuggestions.isOwnRun>[0]): ((turn_id: string, started: number) => void) | undefined =>
      agendaSuggestions.isOwnRun(source) || weeklySuggestions.isOwnRun(source) ? noteModelCall : undefined,
    sendStreamNow: (kind: SituationStreamKind) => run(kind === 'weekly' ? 'stream_weekly' : 'stream_daily'),
    closingPursuits,
    // 2026-12-07 (D-343 §10.43) — and the open tasks a close's record may cite.
    closingTasks,
    // 2026-12-13 (D-342 §77) — and how a pursuit a close listed ended, once it ends while the close is open.
    endedPursuits,
    syncStreamSuggestions: (kind: SituationStreamKind) => streamSuggestions[kind].sync(asAgenda(kind, streamSettings(kind))),
    // D-343 slice 4 — Close the day: its settings, status and Send now, the notice for today that
    // Today's "Close the day" opens (owner's own read), and the pursuits asked about in the evening.
    closeDaySettings, setCloseDay, closeDayStatus, sendCloseDayNow: () => run('close_day'),
    closeDayAt: (): string | undefined => { const { enabled, time } = closeDaySettings(); return enabled ? time : undefined; },
    closeDayNoticeToday: async (): Promise<{ title: string; text: string }> => {
      if (!access || !deps.isVaultUnlocked()) throw new Error('Unlock Recued to close the day');
      const { title, text } = await closeDayNotice(assetDateAt(now(), deps.timeZone()), access.context(ownerSource, null));
      return { title, text };
    },
    eveningPursuits,
    pursuitSchedule: pursuitScheduleOf,
    sendNow: () => run('digest'), sendAgendaNow: () => run('agenda'), async stop() {
      stopped = true; stops.abort();
      if (recheck !== undefined) { clearTimeout(recheck); recheck = undefined; }
      if (active) await settleWithin(active, STOP_GRACE_MS);
    } };
};
export type ScheduledSituations = ReturnType<typeof createScheduledSituations>;
