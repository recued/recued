import type { AssetCheckIdentity } from './asset-contents-check.js';
import type { Asset, AssetClassPreset, AssetCreateInput, AssetMileageInterval, AssetOdometer, AssetOdometerUnit, AssetPatch, AssetRule, Sphere } from './assets.js';
import type { AssetServiceMileageStatus } from './asset-rule-clock.js';
import type { Commitment } from './work-entities.js';
import type { SituationDismissal, SituationPursuitPace, SituationRef, SituationResult } from './situation.js';
import type { ContactInteractionChange, Episode, EpisodeInput, Occasion, OccasionInput, RetainedHistoryEvidence } from './proactive-history.js';
import type { AssetDocumentDetails } from './asset-documents.js';
import type { CalendarEventRef } from './calendar-event-rpc.js';

export * from './asset-return-date.js';

/** D-339 slice 15 adds `goal`: a body goal that looks reached, for the owner to mark (D-342 §17). */
export const PROACTIVE_PROPOSAL_KINDS = ['asset', 'link', 'merge', 'close', 'rule', 'schedule', 'occasion', 'last_done', 'trip', 'recall', 'completion', 'ranking', 'relation', 'habit', 'goal'] as const;
export type ProactiveProposalKind = typeof PROACTIVE_PROPOSAL_KINDS[number];
export type ProactiveProposalLane = 'likely_asset' | 'gift' | 'return' | 'pickup' | 'bundle';
export interface ProactiveProposal {
  id: string;
  key: string;
  kind: ProactiveProposalKind;
  title: string;
  explanation: string;
  state: 'proposed' | 'accepted' | 'dismissed' | 'retracted';
  payload: Record<string, unknown>;
  sources: SituationRef[];
  confidence: 'high' | 'medium' | 'low';
  lane?: ProactiveProposalLane;
  merchant?: string;
  subject?: SituationRef;
  origin: 'intake' | 'owner' | 'learner' | 'pack';
  result?: SituationRef;
  dismissal?: SituationDismissal | 'not_an_asset';
  created_at: number;
  updated_at: number;
  edited_at?: number;
  shown_at?: number;
}
export type ProactiveProposalInput = Pick<ProactiveProposal, 'key' | 'kind' | 'title' | 'explanation' | 'payload' | 'sources' | 'confidence' | 'origin'>
  & Partial<Pick<ProactiveProposal, 'lane' | 'merchant' | 'subject'>>;
export interface ProactiveSuppression {
  id: string;
  kind: 'person' | 'place' | 'date_range' | 'episode' | 'proposal_kind' | 'merchant';
  value?: string;
  from?: number;
  to?: number;
  created_at: number;
  /** A hidden or deleted episode's title, so its exclusion is listed by name. */
  label?: string;
  /** On a row that stands for one item of a hidden episode's evidence: that episode's
   *  id. It is listed with, and removed with, the episode's own row. */
  of?: string;
}
export interface YoursOccurrence {
  id: string;
  asset_id: string;
  subject_kind?: 'asset' | 'occasion';
  rule_id: string;
  /** The commitment's statement, or the subject and rule for a notice. */
  title: string;
  /** The day it falls due, when the clock knows one. */
  due_on: string | null;
  question: boolean;
  commitment: Commitment | null;
  current_ask_id: string | null;
  later_until: number | null;
  /** A forwarded proof can propose closing it (§5.3): an open action of an
   *  expiry or interval rule. Absent otherwise, and from an older server. */
  closes_by_proof?: true;
  /** §15.7 (2026-10-24) — an open renewal, such as a passport's: a later date closes it,
   *  so Due asks for that date (`occurrence.renewed`) instead of offering Done. `current`
   *  is the date it replaces. Absent otherwise, and from an older server. */
  renewal?: { field: string; current: string };
}
export interface YoursSourceControl { id: string; name: string; enabled: boolean; proposals: number }
/** D-342 — what the owner is working toward, kept as an asset of this built-in class. Its own
 *  facts are `attributes.horizon` / `why` / `where_i_am`, `dates.target_on` and
 *  `readings.progress`; the Pursuits tab lists them and the Assets tab leaves them out. */
/** 2026-12-06 (D-342 §35) — the most tasks a pursuit's page lists. */
export const YOURS_PURSUIT_TASKS_MAX = 50;
/** 2026-12-06 (D-342 §37) — a pursuit's History: the lines a page reads first, and the most one read gives. */
export const YOURS_PURSUIT_HISTORY_DEFAULT = 50;
export const YOURS_PURSUIT_HISTORY_MAX = 500;
/** 2026-12-06 (D-342 §37) — one line of a pursuit's History: a record Close the day kept, or a task for it that was done,
 *  when (`at`, ms) and, when it came through a part counted in the pursuit rather than the pursuit itself, that part. */
export type YoursPursuitHistoryEntry =
  | { kind: 'record'; at: number; episode: import('./proactive-history.js').Episode; through?: { id: string; name: string } }
  | { kind: 'task'; at: number; task: import('./work-entities.js').Task; through?: { id: string; name: string } };
export const PURSUIT_CLASS_ID = 'pursuit';
/** How a pursuit ended, kept on it as `attributes.ended_as` (D-342 ruling 8). A pursuit ended
 *  with its parent has none. */
export const PURSUIT_ENDINGS = ['reached', 'let_go'] as const;
export type PursuitEnding = typeof PURSUIT_ENDINGS[number];
/** 2026-11-30 (the owner: "yea build how often, it is a better way for user to see what to expect from model") — how
 *  often Recued brings a pursuit up (`settings.how_often`, the owner's own control): a step in the morning suggestions,
 *  and the evening's question when Ask me in the evening is on. Its due days come this many days apart, from the later of
 *  the owner's last session and the last time it came up, on its Days of week. Since 2026-12-16 the server picks which of
 *  them (D-342 §84): one in five, within two weeks (or one How often, where that is longer); more as a date nears, each
 *  one in its last stretch; twice the share while behind. The evening asks on the same days. Unset is weekly. */
export const PURSUIT_HOW_OFTEN = ['daily', 'weekly', 'monthly'] as const;
export type PursuitHowOften = typeof PURSUIT_HOW_OFTEN[number];
export const PURSUIT_HOW_OFTEN_DAYS: Readonly<Record<PursuitHowOften, number>> = { daily: 1, weekly: 7, monthly: 30 };
/** 2026-12-08 (D-342 §47; the owner: "whether a pursuit is off the shelf is entirely up to the user as long as user is able
 *  to take it off") — How often's last choice, Off: Recued does not bring the pursuit up, no step in the morning
 *  suggestions and no evening question, and it stays in Pursuits. Not one the chat sets: its `how_often` takes
 *  {@link PURSUIT_HOW_OFTEN}, and an approved write no other. */
export const PURSUIT_OFF = 'off';
/** How often as the pursuit's form offers it: {@link PURSUIT_HOW_OFTEN}, then Off. */
export const PURSUIT_HOW_OFTEN_CHOICES = [...PURSUIT_HOW_OFTEN, PURSUIT_OFF] as const;
export type PursuitHowOftenChoice = typeof PURSUIT_HOW_OFTEN_CHOICES[number];
/** A pursuit's How often: weekly when unset, or when it is not one of them. */
/** 2026-12-16 (D-342 §84 slice 3; the owner: "wait until a few weeks of sessions are in, or unless user set it manually")
 *  — what a pursuit's next milestone idea waits for besides its day: a milestone still ahead on its path (`milestone`:
 *  none over one); for its first, sessions on record in three different weeks or a milestone on its path (`sessions`);
 *  and the session that ends a break (`break`). `set`, from a server before 2026-12-24 (D-342 §101) only: after an idea,
 *  a milestone the owner set or took since. */
export type PursuitMilestoneWait = 'milestone' | 'sessions' | 'set' | 'break';
/** 2026-12-06 (the owner: "yes go ahead", to milestones as dated parts; D-342 §39) — a milestone: a pursuit marked
 *  `settings.milestone`, with its date in `dates.target_on`, a checkpoint on the path of the pursuit it is part of. It
 *  never gets a step or a milestone idea of its own; it is reached on its day, or when the owner says so. */
export const pursuitIsMilestone = (asset: { readonly class_id?: string | null; readonly settings?: Readonly<Record<string, unknown>> }): boolean =>
  asset.class_id === PURSUIT_CLASS_ID && asset.settings?.milestone === true;
/** 2026-12-06 (D-342 §39) — from this many days before a milestone's date until it, the pursuits of its tree come first
 *  among those due the same morning. */
export const MILESTONE_URGENT_DAYS = 42;
/** 2026-12-06 (D-342 §39) — one milestone on a pursuit's path, for its page: its date, whether it was reached, let go or
 *  is still ahead (the nearest ahead is `next`), and the part it is under when not the pursuit itself. */
export interface YoursPursuitMilestone {
  id: string; name: string; on?: string; status: 'reached' | 'let_go' | 'ended_with_parent' | 'ended' | 'ahead'; next?: true; through?: { id: string; name: string };
}
export const pursuitHowOften = (settings: Readonly<Record<string, unknown>> | undefined): PursuitHowOftenChoice => {
  const value = settings?.how_often;
  return typeof value === 'string' && (PURSUIT_HOW_OFTEN_CHOICES as readonly string[]).includes(value) ? value as PursuitHowOftenChoice : 'weekly';
};
/** 2026-12-08 (D-342 §47) — how often a pursuit comes up when it comes up at all: its How often, or `undefined` when it is
 *  Off. What a step and the evening's question go by. */
export const pursuitCadence = (settings: Readonly<Record<string, unknown>> | undefined): PursuitHowOften | undefined => {
  const how = pursuitHowOften(settings);
  return how === PURSUIT_OFF ? undefined : how;
};
/** 2026-12-26 (D-342 §109; the owner: "maybe that should be user's option to start slow, as much as possible or average
 *  pace? it matters for long term pursuits", then "it should be a per pursuit setting right?") — how the owner goes about a
 *  pursuit, the one question its form asks and the chat sets: `slowly`, only some of its due days, more as a date nears
 *  (§84's scale); `steadily`, every week; `as_much_as_possible`, every day; `monthly`; or `off`. One choice, kept in two
 *  settings: `how_often`, the days its steps come apart, and `every_time`, that each of those days brings one. A pursuit
 *  from before has no `every_time` and goes on as it did: slowly, a Daily one on every fifth of its days. */
export const PURSUIT_RHYTHMS = ['slowly', 'steadily', 'as_much_as_possible', 'monthly', 'off'] as const;
export type PursuitRhythm = typeof PURSUIT_RHYTHMS[number];
/** The one a new pursuit starts with, ticked in its form and set by the chat unless told another (the owner: "build it with
 *  steadily ticked"). */
export const PURSUIT_RHYTHM_NEW: PursuitRhythm = 'steadily';
/** How the owner goes about a pursuit, from its settings; slowly when they say nothing, as every pursuit did before. */
export const pursuitRhythm = (settings: Readonly<Record<string, unknown>> | undefined): PursuitRhythm => {
  const how = pursuitHowOften(settings);
  if (how === PURSUIT_OFF || how === 'monthly') return how;
  return settings?.every_time !== true ? 'slowly' : how === 'daily' ? 'as_much_as_possible' : 'steadily';
};
/** The two settings a choice is kept in, both always given, so one choice leaves nothing of another behind (`every_time`
 *  null: none). Slowly keeps a Daily one from before at every fifth of its days (`before`, the settings it has now). */
export const pursuitRhythmSettings = (rhythm: PursuitRhythm, before?: Readonly<Record<string, unknown>>): {
  how_often: PursuitHowOftenChoice; every_time: true | null } => ({
  how_often: rhythm === 'as_much_as_possible' ? 'daily' : rhythm === 'steadily' ? 'weekly'
    : rhythm !== 'slowly' ? rhythm : pursuitRhythm(before) === 'slowly' && pursuitHowOften(before) === 'daily' ? 'daily' : 'weekly',
  every_time: rhythm === 'steadily' || rhythm === 'as_much_as_possible' ? true : null,
});
/** What a pursuit's steps are counted by: the days between them, its Days of week, and whether each of those days brings
 *  one (`every_time`) or only a share of them. Everything that says when it comes up reads it here: the morning, the
 *  evening, its page and its breaks. A weekly one's when it is Off, which nothing then reads. */
export const pursuitStepRhythm = (settings: Readonly<Record<string, unknown>> | undefined): {
  every_days: number; days: readonly PursuitDay[]; every_time?: true } => {
  const rhythm = pursuitRhythm(settings);
  return { every_days: PURSUIT_HOW_OFTEN_DAYS[pursuitCadence(settings) ?? 'weekly'], days: pursuitDays(settings),
    ...(rhythm === 'steadily' || rhythm === 'as_much_as_possible' ? { every_time: true as const } : {}) };
};
/** 2026-12-08 (D-342 §47; the owner: "as long as user is able to take it off") — Milestone ideas (`settings.milestone_ideas`,
 *  the owner's own control): `false`, and the morning's milestone review passes the pursuit by; on when unset. */
export const pursuitMilestoneIdeas = (settings: Readonly<Record<string, unknown>> | undefined): boolean => settings?.milestone_ideas !== false;
/** 2026-12-11 (D-342 §52; the owner: "yes do the pause lift") — when the owner brought a paused pursuit back before its day
 *  (`settings.pause_lifted_at`, epoch ms): a no until a day written before then holds it off no longer. */
export const pursuitPauseLiftedAt = (settings: Readonly<Record<string, unknown>> | undefined): number | undefined => {
  const at = settings?.pause_lifted_at;
  return typeof at === 'number' && Number.isSafeInteger(at) && at > 0 ? at : undefined;
};
/** 2026-12-05 (the owner: "is it better to use weekday range instead, eg: mon-fri, fri-sat? so there's no concern of
 *  weekend or every x day?", then "any needs for month + days case?") — the days of the week a pursuit comes up on
 *  (`settings.days`, the owner's own control), beside its How often and for each of its choices: once its How often has
 *  passed it comes on the next of its days, a step in the morning suggestions and, with Ask me in the evening, the
 *  evening's question. A set of days, not a range, so Tue and Thu or Mon, Wed and Fri as well as Mon to Fri or Fri and
 *  Sat; no day of the month ("the first Saturday" is a repeating task's). Unset is every day. Monday first. */
export const PURSUIT_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type PursuitDay = typeof PURSUIT_DAYS[number];
/** Whether a value is a pursuit's Days of week as it is saved: one or more of them, none twice. */
export const isPursuitDays = (value: unknown): value is readonly PursuitDay[] =>
  Array.isArray(value) && value.length > 0 && new Set(value).size === value.length
  && value.every((day) => (PURSUIT_DAYS as readonly unknown[]).includes(day));
/** A pursuit's Days of week, Monday first: every day when unset, or when it is not a set of them. */
export const pursuitDays = (settings: Readonly<Record<string, unknown>> | undefined): readonly PursuitDay[] => {
  const value = settings?.days;
  return isPursuitDays(value) ? PURSUIT_DAYS.filter((day) => value.includes(day)) : PURSUIT_DAYS;
};
/** The day of the week of a date (YYYY-MM-DD), as the owner's calendar has it. */
export const pursuitDayOf = (date: string): PursuitDay => PURSUIT_DAYS[(new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7]!;
/** Each day as Yours and the owner's card name it. */
export const PURSUIT_DAY_WORDS: Readonly<Record<PursuitDay, string>> = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
/** A pursuit's Days of week in words: "Every day" for all seven; three or more in a row as a run, the week read round so
 *  Sunday runs on to Monday ("Mon–Fri", "Sun–Thu"); the rest one by one ("Sat, Sun", "Mon, Wed, Fri"). */
export const pursuitDaysWords = (days: readonly PursuitDay[]): string => {
  const on = PURSUIT_DAYS.map((day) => days.includes(day));
  if (on.every(Boolean)) return 'Every day';
  if (!on.some(Boolean)) return '';
  // Start the round after a day it is off, so no run is cut at the week's end.
  const start = (on.lastIndexOf(false) + 1) % 7;
  const runs: number[][] = [];
  for (let step = 0; step < 7; step += 1) {
    const index = (start + step) % 7;
    if (!on[index]) continue;
    const run = runs.at(-1);
    if (run && (run.at(-1)! + 1) % 7 === index) run.push(index); else runs.push([index]);
  }
  return runs.flatMap((run) => run.length >= 3 ? [`${PURSUIT_DAY_WORDS[PURSUIT_DAYS[run[0]!]!]}–${PURSUIT_DAY_WORDS[PURSUIT_DAYS[run.at(-1)!]!]}`]
    : run.map((index) => PURSUIT_DAY_WORDS[PURSUIT_DAYS[index]!])).join(', ');
};
/** The first date (YYYY-MM-DD) on or after `date` that is one of `days`: `date` itself when it is one. */
export const nextPursuitDay = (days: readonly PursuitDay[], date: string): string => {
  const start = Date.parse(`${date}T00:00:00Z`);
  for (let ahead = 0; ahead < 7; ahead += 1) {
    const day = new Date(start + ahead * 86_400_000).toISOString().slice(0, 10);
    if (days.includes(pursuitDayOf(day))) return day;
  }
  return date;
};
/** D-342 — `only` reads pursuits alone, `exclude` every asset but them. */
export type YoursPursuitsFilter = 'only' | 'exclude';
/** D-343 slice 5 — a pursuit's activity, from the owner's closing records: the day they last recorded
 *  doing it (YYYY-MM-DD on the server's clock), and on how many days of the last 30 they did. A
 *  skipped record is not activity, and a day they recorded nothing about is unknown, so this is no
 *  streak (D-343 §3.5). */
export interface YoursPursuitActivity { last_on: string; days_30: number }
/** 2026-11-30 (the owner: "it is a better way for user to see what to expect from model") — when a pursuit next comes
 *  up, for its page, by the rules the morning suggestions and Close the day go by (`pursuit-schedule.ts`), in days on the
 *  owner's clock (YYYY-MM-DD). */
/** 2026-12-07 (D-342 §43; the owner, of a summary for each pursuit: "I do have concerns that it will backfire and steer model
 *  in unexpected way", then "go") — how a pursuit has gone, as its page says it: the days it was done (`sessions`; a day
 *  with two records, or a record and a task, counts once) since the first of them (`since`, YYYY-MM-DD on the owner's
 *  clock), those in the last two weeks (`recent`), the noes the owner gave it (`declined`, each record), and the days it
 *  was skipped and not done (`skipped`). By the morning's own reading of a record: a no is a no, a skip a skip, the rest
 *  done, and a task finished for it a day done. */
export interface YoursPursuitOutline { pursuit_id: string; sessions: number; since?: string; recent: number; declined: number; skipped: number }
/** The days `YoursPursuitOutline.recent` counts: today and the days before it, on the owner's clock. */
export const YOURS_PURSUIT_OUTLINE_RECENT_DAYS = 14;
export interface YoursPursuitSchedule {
  pursuit_id: string;
  /** The owner's day the rest is reckoned from. */
  today: string;
  /** The day they last did it: a session recorded done, or the progress they last entered. */
  last_done_on?: string;
  /** A step in the morning suggestions: the first day one can come (`from`, `today` when it is due) and the day one last
   *  came up (`last_on`); or why none can: no stream sends suggestions, or it is private and they leave private pursuits
   *  out. 2026-12-08 (D-342 §47) — or its How often is Off (`how_often_off`). 2026-12-08 (D-342 §51) — paused, the day the
   *  owner's no names (`paused_until`), and `from` none earlier. */
  step: { from: string; last_on?: string; paused_until?: string } | { off: 'no_suggestions' | 'private' | 'milestone' | 'how_often_off' };
  /** With Ask me in the evening: every evening (Daily; 2026-12-05, every evening of its Days of week, which the page reads
   *  off the pursuit), or the first evening that asks (`from`, `today` when this one does) and the last that did
   *  (`last_on`); or none while Close the day is off. Absent without Ask me in the evening. Each `from` is one of its
   *  Days of week. 2026-12-08 (D-342 §47) — none while its How often is Off (`how_often_off`). */
  evening?: { every_evening: true } | { from: string; last_on?: string; paused_until?: string } | { off: 'close_day_off' | 'how_often_off' };
  /** A milestone idea, for a long-term pursuit with progress or Where I am, in suggestions that can name it: the first
   *  day one can come (`from`, `today` when one can), and whether its progress or Where I am must move, or the owner do
   *  it, first (2026-12-01). Absent for a pursuit that gets none. 2026-12-16 (D-342 §84 slice 3) — and what it waits for
   *  besides the day (`waits`, {@link PursuitMilestoneWait}). The next comes a season on, whether or not they took it
   *  (2026-12-24, D-342 §101). `then`, from a server before that only: the next waits for a milestone they set or take. */
  milestone?: { from: string; once_moved?: true; waits?: PursuitMilestoneWait; then?: 'set' };
  /** 2026-12-07 (D-342 §42 slice 3; the owner: "do slice 3") — where it stands against a number to reach by a day, in the
   *  numbers the morning reads (`pursuitPace`), whether or not it comes up today. Never the morning's offer of a smaller
   *  goal. Absent for a pursuit with no such number, one already at it, or one whose day has come. 2026-12-11 (D-342 §56
   *  decision 4) — for a best, what is left and the days left, judged by no state (`unknown`), which the morning does not
   *  read. */
  pace?: Omit<SituationPursuitPace, 'offer_smaller'>;
  /** 2026-12-11 (D-342 §56; the owner: "reaching the goal does not mean that the pursuit is stopped, and user may want to
   *  keep the pursuit even after the goal is reached") — its progress is at or past its target: above it for a total, and
   *  for a best the way the target lies from its first progress. It stays active; a new target, keeping on as it is, or
   *  ending it are the owner's. Absent from an older server. 2026-12-24 (D-342 §104) — and for a distance longer than a half
   *  marathon until its date is past: it is run on its day, whatever was run before it. */
  target_reached?: true;
}
export type YoursAssetFilter = 'missing_facts' | 'overdue' | 'on_loan';
export type YoursAssetSphere = Sphere | 'unsorted';
/** Read-only projection of the displayed asset's rules and canonical tasks. */
export interface YoursAssetSummary {
  asset_id: string;
  open_tasks: number;
  active_rules: number;
  /** Earliest unsettled due day, including an overdue obligation. */
  next_due: { on: string; title: string; rule_id: string; commitment_id?: string;
    state: 'overdue' | 'today' | 'upcoming'; estimated: boolean } | null;
  missing: Array<{ path: `${'dates' | 'readings' | 'observations'}.${string}`;
    reason: 'unknown' | 'future' | 'unconfirmed' }>;
}
/** The household's Telegram group. D-325 §15.7 (2026-10-24) — it only receives:
 *  reminders are posted there without buttons and nothing sent back answers, so it
 *  names no owner or member ids. A selection saved before also carried those. */
export interface HouseholdTelegramSelection {
  connection_name: string; connection_enrolled_at: number; recipient: string; selected_at: number;
}
/** Every list only shows its tasks (D-325 §15.7, 2026-10-24). A selection saved before
 *  also carries a `mode`, which nothing reads; it stays as stored, since the tasks' scope
 *  is a hash of the selection and changing it would remove and post them again. */
export interface HouseholdHomeAssistantSelection {
  connection_name: string; connection_enrolled_at: number; base_url: string; entity_id: string; selected_at: number;
}
/** A to-do list a Home Assistant connection offers, so Settings can offer it by name
 *  instead of asking for its id (D-325 §15.7 amendment). `usable`: Recued can keep its
 *  tasks there, and `reason` says why not. Every list only shows them (2026-10-24). */
export interface HouseholdHomeAssistantList { entity_id: string; name: string; usable: boolean; reason?: string }
/** A "last time" class's measured dark run (§9) and the owner's bar for it (P11). */
export interface YoursRecallRate { class_id: string; scored: number; relevant: number; rate: number; minimum_rate: number | null; qualified: boolean }
/** §15.7 — what Settings → Privacy → Learning shows of "last time" (P21), read
 * without the refreshes a Yours snapshot runs. */
export interface YoursLearningStatus {
  last_time: 'unasked' | 'on' | 'off';
  /** The once-only question waits in the bell. */
  asked: boolean;
  classes: YoursRecallRate[];
}
/** D-339 slices 7b and 9 (2026-11-17) — one reading's recent days on the open asset's page, drawn as
 *  a sparkline beside it: a point a day (the day's last value, in the owner's zone), oldest first, in
 *  the reading's current unit, over the last `days` days, today included. Three lenses go with it
 *  (`backend/server/src/situations/asset-reading-trends.ts`), each absent when too few days hold it:
 *  - `usual`, what the latest is read against: the median ± the median absolute deviation of the
 *    days before the latest, over the asset's last `usual.days` (`baseline_days`), as the `baseline`
 *    transform and the Body's states compute it;
 *  - `trend`, which way the line goes (the `trend` transform): its change a week, in the reading's
 *    unit, and the days its points span;
 *  - `averages`, the mean of the last 7 and 30 days, each with the period before it when that holds
 *    enough days.
 *  An older server sends neither `days` (it drew 30) nor the slice-9 fields. */
export interface YoursReadingTrend {
  field: string;
  unit: string;
  days?: number;
  /** A point a day. `day` (D-339 slice 11) is the day it is for, as the server counted it: a Body's
   *  Records day, else the owner's day of `at`. A page that labels days uses it, since `at` (a Body
   *  day's start, in the zone it was recorded in) can fall on another day in the browser's zone.
   *  Absent from older servers. */
  points: Array<{ at: number; value: number; day?: string }>;
  usual?: { median: number; low: number; high: number; days?: number };
  trend?: { direction: 'rising' | 'falling' | 'steady'; per_week: number; days: number };
  averages?: Array<{ days: number; value: number; previous?: number }>;
}
/** D-339 slice 14 — a reading on a Body that has probably changed since it was measured:
 *  - `weight_moved`: a body measure (body fat, lean body mass, muscle mass, waist) whose weight has moved
 *    by at least the Body's `stale_weight_change_kg` since the day it was measured;
 *  - `too_old`: past its days (`stale_after_days` for a body measure, `stale_weight_days` for weight);
 *  - `growing`: a height measured more than `stale_height_days` ago, for someone under 18.
 *  `day` is the day it is for, `days_old` how long ago that was on the owner's clock. */
export interface YoursReadingStale {
  field: string;
  reason: 'weight_moved' | 'too_old' | 'growing';
  day: string;
  days_old: number;
  /** For `weight_moved`: the weight on that day, and the latest. */
  weight_then?: { value: number; unit: string };
  weight_now?: { value: number; unit: string };
}
export interface YoursAssetLoan {
  id: string;
  borrower: { contact_id: string; name: string | null };
  lent_at: number;
  due_on: string | null;
  included_parts?: YoursKitReservationPart[];
}

export interface YoursClosedAssetLoan extends YoursAssetLoan {
  closed_at: number;
  outcome: 'returned' | 'sold' | 'lost' | 'retired';
  return_check_id?: string;
  transfer_to?: Pick<YoursAssetLoan, 'id' | 'borrower'>;
}

export interface YoursOpenAssetLoan extends YoursAssetLoan {
  asset_id: string;
  due_state: 'overdue' | 'today' | 'upcoming' | 'undated';
}

export interface YoursAssetLend {
  action: 'asset.lend';
  id: string;
  borrower_id: string;
  due_on?: string;
  request_id: string;
  /** Required for webclient submissions. Compare the identity seen at selection inside the loan transaction. */
  expected?: { revision: string; borrower_label: string; borrower_email: string | null };
}

export interface YoursLoanResolutionRequest {
  action: 'asset.loan.resolve';
  id: string;
  asset_created_at: number;
  request_id: string;
}

export interface YoursAssetReservation {
  id: string;
  /** Only on the selected asset’s bookings, pickup and transfer reviews. */
  borrower_email?: string;
  borrower: YoursAssetLoan['borrower'];
  pickup_on: string;
  due_on: string;
  revision: number;
  blocked_by?: string;
  included_parts?: YoursKitReservationPart[];
  part_conflict?: string;
}

// A missing create is safe to replace only after the server has stopped its request.
export interface YoursReservationResolutionRequest {
  action: 'asset.reservation.resolve';
  id: string;
  asset_created_at: number;
  request_id: string;
  proposed_dates?: YoursAssetReservationDates;
  /** An uncertain edit has its own request ID, separate from the booking it changes. */
  reservation_id?: string;
}

export type YoursReservationResolution =
  | { state: 'stopped' }
  | { state: 'reserved'; reservation: YoursAssetReservation; unavailable?: string }
  | { state: 'cancelled' | 'checked_out'; reservation: YoursAssetReservation }
  | { state: 'moved'; reservation: YoursAssetReservation; asset: YoursKitReservationPart };

export interface YoursKitReservationPart extends AssetCheckIdentity {
  shared_serial?: true;
}

export interface YoursKitReservationReviewRequest extends YoursAssetReservationDates {
  asset_id: string;
  asset_created_at: number;
}

export interface YoursKitReservationReview {
  revision: string;
  kit: YoursAssetLendingAvailability;
  parts: Array<YoursKitReservationPart & { availability: YoursAssetLendingAvailability }>;
}

export type YoursKitPartHold =
  | ({ kind: 'reservation'; kit_id: string; kit_name: string } & YoursAssetReservationDates)
  | { kind: 'loan'; kit_id: string; kit_name: string; due_on: string | null };

export type YoursAssetReservationDates = Pick<YoursAssetReservation, 'pickup_on' | 'due_on'>;

export type YoursAssetLendingAvailability =
  | { asset_id: string; status: 'available' }
  | { asset_id: string; status: 'due_back'; due_on: string }
  | { asset_id: string; status: 'blocked'; reason: string };

export interface YoursAssetLendingSearch {
  dates: YoursAssetReservationDates;
  entries: YoursAssetLendingAvailability[];
  counts: Record<YoursAssetLendingAvailability['status'], number>;
}
type YoursAssetReservationEdit = YoursAssetReservationDates & { borrower_id: string };
type YoursAssetReservationRef = { id: string; reservation_id: string; expected_revision: number };

export interface YoursReservationMoveReviewRequest extends YoursAssetReservationRef {
  asset_created_at: number;
  search?: string;
  offset?: number;
}

export interface YoursMoveDestination {
  asset: YoursKitReservationPart;
  availability: YoursAssetLendingAvailability;
  parts: (YoursKitReservationPart & { availability: YoursAssetLendingAvailability })[];
  revision: string;
}

export interface YoursReservationMoveReview {
  source: YoursKitReservationPart;
  reservation: YoursAssetReservation;
  today: string;
  source_issue?: string;
  keep_issue?: string;
  choices: YoursMoveDestination[];
  total: number;
}

export type YoursReservationMoveResolution = { request_id: string } & (
  | { state: 'stopped' }
  | { state: 'unavailable'; destination: YoursKitReservationPart }
  | { state: 'reserved' | 'cancelled' | 'checked_out'; destination: YoursKitReservationPart;
      moved_revision: number; asset: YoursKitReservationPart; reservation: YoursAssetReservation }
);

export interface YoursAssetReservationMove extends YoursAssetReservationRef {
  action: 'asset.reservation.move';
  request_id: string;
  asset_created_at: number;
  target_asset_id: string;
  target_asset_created_at: number;
  /** Webclients bind the explicit allocation to the exact equipment shown. */
  review_revision?: string;
  parts_action?: 'keep' | 'replace' | 'none';
  /** Earlier callers may supply a kit-only review. */
  replacement_kit_revision?: string;
}

export interface YoursPickupReview {
  asset: YoursKitReservationPart;
  reservation: YoursAssetReservation;
  today: string;
  /** Parts booked at reservation time still go out, even after a kit is repacked. */
  detached: string[];
  staying: YoursKitReservationPart[];
  issues: Array<{ asset_id: string; reason: string; from_on?: string; through_on?: string }>;
  revision: string;
}

export interface YoursPickup extends YoursAssetReservationRef {
  action: 'asset.reservation.checkout';
  /** Required together for paired clients. */
  request_id?: string;
  asset_created_at?: number;
  review_revision?: string;
}

export interface YoursPickupCheck {
  action: 'asset.pickup.resolve';
  id: string;
  asset_created_at: number;
  request_id: string;
}

export type YoursPickupResolution = Pick<YoursPickupCheck, 'request_id' | 'asset_created_at'> & (
  | { state: 'stopped' }
  | { loan_id: string; reservation_id: string } & (
    | { state: 'current'; due_on: string | null }
    | { state: 'returned' | 'transferred' | 'closed' | 'unavailable' }
  )
);

export interface YoursDeletionReview {
  asset: YoursKitReservationPart;
  revision: string;
  today: string;
  loan?: YoursAssetLoan & { email?: string; kit?: YoursKitReservationPart };
  reservations: Array<YoursAssetReservation & { kit?: YoursKitReservationPart }>;
  children: Array<YoursKitReservationPart & { contract: boolean; attached: YoursKitReservationPart[] }>;
  parent?: YoursKitReservationPart;
  reminders: string[];
  blocks: YoursAssetLendingBlock[];
  repair?: string;
  paused: boolean;
  history: {
    loans: number; reservations: number; checks: number; readings: number; bindings: number;
    visits: number; appointments: number; repairs: number; attachments: number; notes: number; links: number;
    rules: number; pauses: number; blocks: number;
  };
  latest_visit?: YoursAssetServiceVisit;
  files: string[];
}

export interface YoursDeletionCheck {
  action: 'asset.delete.resolve';
  id: string;
  request_id: string;
}
export interface YoursDeletionSave extends Omit<YoursDeletionCheck, 'action'> {
  action: 'asset.delete.save';
  asset_created_at: number;
  review_revision: string;
}
export type YoursDeletionResolution = Pick<YoursDeletionCheck, 'id' | 'request_id'> & (
  | { state: 'stopped' }
  | { state: 'deleted'; asset_created_at: number; deleted_at: number; asset?: YoursKitReservationPart }
);

export interface YoursReturnReview {
  asset: YoursKitReservationPart;
  today: string;
  outgoing: YoursAssetLoan;
  outgoing_email?: string;
  reservation?: YoursAssetReservation;
  issues: YoursPickupReview['issues'];
  pause?: string;
  can_transfer: boolean;
  can_report: boolean;
  revision: string;
}

export interface YoursReturnCheck {
  action: 'asset.return.resolve';
  id: string;
  asset_created_at: number;
  request_id: string;
}

export interface YoursReturnSave extends Omit<YoursReturnCheck, 'action'> {
  action: 'asset.return.save';
  loan_id: string;
  review_revision: string;
}

export type YoursReturnResolution = Pick<YoursReturnCheck, 'request_id' | 'asset_created_at'> & (
  | { state: 'stopped' }
  | { state: 'saved'; loan_id: string; returned_at: number; borrower_email?: string }
);

export interface YoursAssetLoanTransferReviewRequest extends YoursAssetReservationRef {
  asset_created_at: number;
  loan_id: string;
}

export interface YoursAssetLoanTransferReview {
  revision: string;
  asset: YoursKitReservationPart;
  asset_name: string;
  today: string;
  outgoing: YoursAssetLoan;
  outgoing_email?: string;
  reservation: YoursAssetReservation;
  issues: YoursPickupReview['issues'];
  blocks: YoursAssetLendingBlock[];
  unavailable?: string;
}

export interface YoursAssetLoanTransfer extends YoursAssetLoanTransferReviewRequest {
  action: 'asset.reservation.transfer';
  request_id: string;
  review_revision: string;
  /** Attached kits require a checked return. Each separately booked part must be confirmed. */
  confirmed_parts: string[];
}

export interface YoursTransferCheck extends Omit<YoursPickupCheck, 'action'> {
  action: 'asset.transfer.resolve';
}

export const YOURS_LENDING_BLOCK_REASON_LIMIT = 240;

export interface YoursAssetLendingDates {
  from_on: string;
  through_on: string;
}

export interface YoursKitReturnReview {
  revision: string;
  loan_id: string;
  contents: import('./asset-contents-check.js').AssetContentsReview;
  reservations: YoursAssetReservation[];
  lending_paused?: true;
  repair_targets?: Array<import('./asset-contents-check.js').AssetCheckIdentity & {
    bookings: Array<Pick<YoursAssetReservation, 'id' | 'revision' | 'borrower' | 'pickup_on' | 'due_on'> & { asset_name: string }>;
  }>;
  kit_under_repair?: true;
}

export interface YoursCheckedKitReturn {
  id: string;
  loan_id: string;
  request_id: string;
  review_revision: string;
  /** The item explicitly confirmed alongside the report on the paired page. */
  reviewed_repair?: import('./asset-contents-check.js').AssetCheckIdentity;
  findings: import('./asset-contents-check.js').AssetContentsCheckRequest['findings'];
  repair?: YoursAssetDamageReport;
}

export const YOURS_REPAIR_NOTE_LIMIT = 1000;

interface YoursRepairAsset {
  asset_id: string;
  asset_created_at: number;
}

export interface YoursAssetDamageReport extends YoursRepairAsset {
  request_id: string;
  description: string;
  photo?: Pick<import('./file-lifecycle.js').FileAttachmentSelection, 'file_id' | 'selection_revision'>;
}

export interface YoursAssetRepairHold {
  id: string;
  description: string;
  reported_at: number;
  loan_id?: string;
  photo?: { file_id: string; filename: string };
  recheck?: { checked_at: number; note: string };
}

export interface YoursAssetRepairRecheck extends YoursRepairAsset {
  action: 'asset.repair.recheck';
  hold_id: string;
  note: string;
}

export interface YoursRepairReview {
  asset: YoursKitReservationPart;
  parent?: YoursKitReservationPart;
  today: string;
  hold?: YoursAssetRepairHold;
  loan?: YoursAssetLoan & { asset: YoursKitReservationPart; email?: string; can_return: boolean };
  bookings: Array<{
    asset: YoursKitReservationPart;
    reservation: YoursAssetReservation;
    /** Conflicts other than this item's repair, including on other booked parts. */
    remaining: YoursPickupReview['issues'];
  }>;
  can_attach_photo: boolean;
  revision: string;
}

export interface YoursRepairCheck extends YoursRepairAsset {
  action: 'asset.repair.resolve';
  request_id: string;
}

export type YoursRepairSave = YoursRepairAsset & {
  action: 'asset.repair.save';
  request_id: string;
  review_revision: string;
  note: string;
} & (
  | { mode: 'recheck'; hold_id: string }
  | { mode: 'report'; photo?: YoursAssetDamageReport['photo'] }
  | { mode: 'return' | 'keep'; loan_id: string; photo?: YoursAssetDamageReport['photo'] }
);

export type YoursRepairResolution = Pick<YoursRepairCheck, 'request_id' | 'asset_created_at'> & (
  | { state: 'stopped' }
  | { state: 'held' | 'cleared' | 'superseded' | 'unavailable'; mode: YoursRepairSave['mode']; hold_id: string;
      loan?: { id: string; state: 'open' | 'returned' | 'closed' | 'unavailable' } }
);

export interface YoursAssetRepairs {
  asset_id: string;
  today: string;
  can_report: boolean;
  can_attach_photo: boolean;
  active?: YoursAssetRepairHold;
  affected_reservations: Array<{ asset: YoursKitReservationPart; reservation: YoursAssetReservation }>;
  history: YoursAssetRepairHold[];
  next_offset?: number;
}

export interface YoursAssetLendingBlock extends YoursAssetLendingDates {
  id: string;
  revision: number;
  reason?: string;
}

interface YoursAssetLendingBlockAddress {
  asset_id: string;
  asset_created_at: number;
}

export interface YoursAssetLendingBlockReviewRequest extends YoursAssetLendingBlockAddress, YoursAssetLendingDates {
  /** Review removal of this exact block. No replacement days are proposed. */
  clear?: true;
  reason?: string;
  block?: Pick<YoursAssetLendingBlock, 'id' | 'revision'>;
}

export interface YoursBlockBooking extends YoursAssetReservation {
  /** The booked equipment, which may have retained a part after a move. */
  asset: YoursKitReservationPart;
  before_issue?: string;
  after_issue?: string;
  after_block?: YoursAssetLendingDates & { reason?: string };
}

export interface YoursAssetLendingBlockReview {
  revision: string;
  asset: YoursKitReservationPart;
  today: string;
  before?: YoursAssetLendingBlock;
  after?: YoursAssetLendingDates & { reason?: string };
  other_blocks: YoursAssetLendingBlock[];
  loan?: YoursAssetLoan & {
    asset: YoursKitReservationPart; overlaps_before: boolean; overlaps_after: boolean;
    other_block?: YoursAssetLendingBlock;
  };
  reservations: YoursBlockBooking[];
}

export interface YoursAssetLendingBlockSave extends YoursAssetLendingBlockReviewRequest {
  action: 'asset.lending_block.save';
  clear?: never;
  request_id: string;
  review_revision: string;
}

export interface YoursAssetLendingBlockClear extends YoursAssetLendingBlockAddress {
  action: 'asset.lending_block.clear';
  block_id: string;
  expected_revision: number;
  request_id: string;
  review_revision: string;
}

export interface YoursAssetLendingBlockResolve extends YoursAssetLendingBlockAddress {
  action: 'asset.lending_block.resolve';
  request_id: string;
}

/** The request is either stopped before delivery or reconciled with the current block. */
export type YoursLendingBlockResolution =
  | { request_id: string; state: 'stopped' }
  | { request_id: string; state: 'created' | 'updated' | 'cleared' | 'later_cleared' | 'later_changed' | 'ended';
      block_id: string; review: YoursAssetLendingBlockReview };

export interface YoursAssetLendingPauseReviewRequest {
  asset_id: string;
  asset_created_at: number;
  check_id: string;
}

export interface YoursAssetLendingPauseReview {
  revision: string;
  loan?: YoursAssetLoan;
  reservations: YoursAssetReservation[];
  missing_parts: Array<{ id: string; name: string; serial_number?: string }>;
}

export interface YoursAssetLendingPause {
  id: string;
  paused_at: number;
  missing_parts: YoursAssetLendingPauseReview['missing_parts'];
  resume_check_id?: string;
}

export interface YoursAssetLendingPauseSave extends YoursAssetLendingPauseReviewRequest {
  action: 'asset.lending.pause';
  request_id: string;
  review_revision: string;
}

export interface YoursAssetLendingResume extends YoursAssetLendingPauseReviewRequest {
  action: 'asset.lending.resume';
  pause_id: string;
}

export const YOURS_SERVICE_COST_MAX_MINOR_DIGITS = 24;

export interface YoursAssetServiceCost {
  /** Non-negative whole minor units, represented as digits for exact totals. */
  amount_minor: string;
  currency: string;
}

export interface YoursAssetServiceVisit {
  id: string;
  serviced_on: string;
  work_performed: string;
  receipt?: { file_id: string; filename: string };
  cost?: YoursAssetServiceCost;
  odometer?: AssetOdometer;
  revision?: number;
  last_correction?: { corrected_at: number; serviced_on: string; work_performed: string; cost?: YoursAssetServiceCost; odometer?: AssetOdometer };
}

export interface YoursAssetServiceLog {
  action: 'asset.service.log';
  asset_id: string;
  request_id: string;
  serviced_on: string;
  work_performed: string;
  receipt?: Pick<import('./file-lifecycle.js').FileAttachmentSelection, 'file_id' | 'selection_revision'>;
  cost?: YoursAssetServiceCost;
  odometer?: AssetOdometer;
}

export interface YoursAssetServiceCorrectionInput {
  asset_id: string;
  visit_id: string;
  expected_revision: number;
  request_id: string;
  serviced_on: string;
  work_performed: string;
  /** Omit to keep the saved cost. Send null to clear it. */
  cost?: YoursAssetServiceCost | null;
  /** Omit to keep the saved reading. Send null to clear it. */
  odometer?: AssetOdometer | null;
}

export interface YoursAssetServiceCorrectionReview {
  revision: string;
  due_dates: Array<{ rule_id: string; title: string; before: string | null; after: string | null }>;
  cost_change?: { before: YoursAssetServiceCost | null; after: YoursAssetServiceCost | null };
  mileage_targets?: Array<{ rule_id: string; title: string; unit: AssetOdometerUnit; before: number | null; after: number | null }>;
}

export interface YoursAssetServiceCorrection extends YoursAssetServiceCorrectionInput {
  action: 'asset.service.correct';
  review_revision: string;
}

export interface YoursServiceAppointmentRef extends CalendarEventRef {
  incarnation: string;
  calendar_id: string;
  record_id: string;
  received_at: number;
}

export interface YoursServiceAppointmentEvent {
  ref: YoursServiceAppointmentRef;
  title: string;
  calendar_name: string;
  start_at: number;
  is_all_day: boolean;
  lending_dates?: YoursAssetLendingDates;
  tentative?: true;
}

export interface YoursServiceAppointmentChoices {
  events: YoursServiceAppointmentEvent[];
  more?: true;
  unavailable_sources?: string[];
}

export type YoursServiceAppointment =
  | { state: 'booked'; event: YoursServiceAppointmentEvent; stale?: true }
  | { state: 'cancelled' | 'missing' | 'unavailable' };

export interface YoursServiceAppointmentChange {
  action: 'asset.service.appointment.set';
  asset_id: string;
  rule_id: string;
  expected_revision: string;
  event: YoursServiceAppointmentRef | null;
}

export interface YoursServiceDue {
  rule_id: string;
  title: string;
  due_on: string;
  appointment_revision?: string;
  appointment?: YoursServiceAppointment;
  mileage?: AssetServiceMileageStatus;
}

/** Calculated on the server for one asset. A rule and its current task have separate lifetimes. */
export interface YoursRuleReview {
  rule_id: string;
  revision: string;
  due_on: string | null;
  estimated?: true;
  needs_input?: true;
  task?: { id: string; state: Commitment['lifecycle_state'] };
  can_replace?: true;
}
export const YOURS_RULE_FIELDS = ['title', 'when', 'schedule', 'consequence', 'reaction', 'expiry_policy', 'enabled'] as const;
export type YoursRuleChanges = Partial<Pick<AssetRule, typeof YOURS_RULE_FIELDS[number]>>;
/** A preview never installs a preset or emits a reminder. An operation check
 * can resolve a lost reply even after another edit moved the record on. */
export interface YoursAssetEditRequest {
  id: string; patch: AssetPatch; request_id?: string;
  /** A reviewed scalar or identifying field, independent of the rest of Edit asset. */
  fact_field?: import('./asset-facts.js').AssetFactField;
  /** Record a date targets one existing field. An empty review patch reads that date and its tasks. */
  date_field?: { name: string; created_at: number; source_id: string; class_id: string | null };
}
export type YoursParentAsset = Pick<Asset, 'id' | 'created_at' | 'name' | 'serial_number'>;
export interface YoursParentSettings {
  audience: 'owner' | 'household';
  inherited_audience: boolean;
  places: string[];
  inherited_place: boolean;
}
/** Use an effective asset, with the parent's inherited fields already resolved. */
export const yoursParentSettings = (asset: Asset): YoursParentSettings => ({
  audience: asset.audience ?? 'owner', inherited_audience: !!asset.inherited_fields?.audience,
  places: [...asset.anchors.flatMap(a => a.kind === 'place' && a.name ? [a.name] : []),
    ...(asset.exact_address ? [asset.exact_address] : [])],
  inherited_place: !!(asset.inherited_fields?.anchors || asset.inherited_fields?.exact_address),
});
export interface YoursParentReview {
  asset: YoursParentAsset;
  from: YoursParentAsset | null;
  to: YoursParentAsset | null;
  before: YoursParentSettings;
  after: YoursParentSettings;
  affected: Array<{ asset: YoursParentAsset; audience_changed: boolean; place_changed: boolean }>;
  kit_holds: YoursKitPartHold[];
}
export interface YoursAssetEditReview {
  revision: string;
  fact_basis?: ReturnType<typeof import('./asset-facts.js').assetFactBasis>;
  parent_change?: YoursParentReview;
  /** The rule clock's calendar day for the date editor. */
  today?: string;
  /** The proposed fields or the selected date. Unrelated edits can proceed independently. */
  current: Array<{ path: string[]; value: unknown }>;
  audience: 'owner' | 'household';
  destinations: string[];
  expands_audience: boolean;
  retirement?: { parts: string[]; contracts: string[] };
  tasks: Array<{ title: string; due_on?: string; effect: 'pending' | 'fulfilled' | 'cancelled' | 'opens' | 'scheduled' | 'missing';
    field?: string; rule_id?: string }>;
}
export type YoursAssetEditResult = { saved: true } | { saved: false; review: YoursAssetEditReview };

export interface YoursSnapshot {
  /** Returned on request for the selected asset, including an empty rule list. */
  asset_rule_reviews?: YoursRuleReview[];
  assets: Asset[];
  repair_review?: YoursRepairReview;
  return_plan?: YoursReturnReview;
  deletion_review?: YoursDeletionReview;
  pickup_review?: YoursPickupReview | 'cancelled' | 'checked_out' | 'unavailable';
  reservation_move?: YoursReservationMoveReview;
  /** Loans on the exact asset being viewed. Older servers omit this field. */
  asset_loans?: {
    asset_id: string;
    can_lend: boolean;
    /** Present on servers that can check and stop an uncertain loan. */
    lend_revision?: string;
    /** Only for the open asset. Keep addresses out of list and history summaries. */
    current_borrower_email?: string;
    current: YoursAssetLoan | null;
    history: YoursClosedAssetLoan[];
    return_review?: YoursKitReturnReview;
    return_date_review?: import('./asset-return-date.js').YoursReturnDateReview;
    can_change_return_date?: true;
    reservations?: { today: string; can_reserve: boolean; can_edit?: true; can_move?: true; can_include_parts?: true; entries: YoursAssetReservation[] };
    kit_holds?: YoursKitPartHold[];
    transfer_reservation_id?: string;
    lending_blocks?: { today: string; can_block: boolean; entries: YoursAssetLendingBlock[]; current_loan_block_id?: string };
    /** The latest saved check can be used to pause lending. */
    pause_from_check_id?: string;
    lending_pause?: YoursAssetLendingPause;
  };
  /** Open loans for the current page of the On loan filter. */
  asset_open_loans?: YoursOpenAssetLoan[];
  /** Damage, affected reservations, and repair history for the selected asset. */
  asset_repairs?: YoursAssetRepairs;
  /** Present when the server can check reservation dates. Search entries cover the returned asset page. */
  asset_lending_availability?: { today: string; search?: YoursAssetLendingSearch };
  /** Service history and entry controls for the selected asset. */
  asset_service_visits?: {
    asset_id: string;
    can_log: boolean;
    can_attach_receipt: boolean;
    can_correct?: true;
    today: string;
    next_due: YoursServiceDue[];
    visits: YoursAssetServiceVisit[];
    /** Exact match for service_visit_id, even outside this page. Null means absent at read time. */
    requested_visit?: YoursAssetServiceVisit | null;
    next_offset?: number;
    /** Recorded costs across all pages. Omitted by servers that predate cost tracking. */
    cost_summary?: { totals: YoursAssetServiceCost[]; missing_count: number };
  };
  /** D-325 — host comparisons for the open asset only, using this read's saved
   * inputs. Absent on lists, plain facts and older servers. No rule verdicts. */
  reading_comparisons?: { asset_id: string; rules: Array<{ rule_id: string; comparison: import('./asset-fact-context.js').AssetReadingComparison }> };
  /** D-339 slice 7b — the open asset's readings with two or more days in the last 30. Absent on
   *  lists, for an asset with none, and from an older server. */
  reading_trends?: { asset_id: string; readings: YoursReadingTrend[] };
  /** D-339 slice 14 — the open Body's readings that have probably changed since they were measured.
   *  Absent for another asset, a Body with none, and from an older server. */
  reading_staleness?: { asset_id: string; readings: YoursReadingStale[] };
  /** D-339 slice 15 — the body goals this read shows, each worked out from its Body: on the Pursuits tab,
   *  a goal's own page, and a Body's page (the goals on it). */
  goal_progress?: import('./body-goals.js').BodyGoalProgress[];
  /** The server checks the unit and the reviewed values and merges independent edits. */
  body_edits?: true;
  /** D-339 slice 12a — on a Body's page: the owner's chats' switch for every Body's numbers, Off · Ask ·
   *  Allow. Absent for another asset, and from an older server, whose Body page then shows no switch. */
  body_numbers?: { chats: import('./body-numbers.js').BodyNumbersMode };
  /** §15.3 — the open asset's holder by name; `name` is null for a contact no longer
   *  on file. Absent for a list, an asset with no holder, and from an older server. */
  holder?: { contact_id: string; name: string | null };
  /** Summaries cover only assets on this page; older servers may omit them. */
  asset_summaries?: YoursAssetSummary[];
  related_assets: Asset[];
  /** Same-thing links and merge history are independent of physical parts. */
  asset_links?: import('./asset-links.js').AssetRecordLink[];
  asset_link_review?: import('./asset-links.js').AssetLinkReview;
  /** Matching assets before pagination, including search, attention and sphere filters. */
  total_assets: number;
  /** Echoes an applied filter. Unavailable assets or summaries are excluded and counted. */
  asset_filter?: { kind: YoursAssetFilter; unavailable: number };
  /** Echoes the applied resolved-sphere filter; older servers may omit it. */
  asset_sphere?: YoursAssetSphere;
  /** D-342 — echoes the applied pursuits filter. A server older than it ignores the request
   *  and omits this, and its list then holds every asset. */
  pursuits?: YoursPursuitsFilter;
  /** D-343 slice 5 (D-342 §7) — on a read that lists pursuits or opens one: when the owner last
   *  recorded working on each, from their closing records, by its id. A pursuit never recorded
   *  done has no entry. Absent from a server older than the slice, whose pursuit page then shows
   *  no history: its `episodes` are not the pursuit's. */
  pursuit_activity?: Record<string, YoursPursuitActivity>;
  /** 2026-11-30 — on a pursuit's own page while it is worked toward: when it next comes up. Absent from an older server,
   *  whose page then says only How often. */
  pursuit_schedule?: YoursPursuitSchedule;
  /** 2026-12-05 — this server brings a pursuit up only on its Days of week (`settings.days`, `pursuitDays`). Absent from an
   *  older server, which would store the days unread: the app then offers no Days of week. */
  pursuit_days?: true;
  /** 2026-12-08 (D-342 §47) — this server reads How often's Off (`settings.how_often: 'off'`) and Milestone ideas
   *  (`settings.milestone_ideas`). Absent from an older server, which would store either unread and go on bringing the
   *  pursuit up: the app then offers neither. */
  pursuit_off?: true;
  /** 2026-12-26 (D-342 §109) — this server reads how the owner goes about a pursuit (`settings.every_time`,
   *  `pursuitRhythm`). Absent from an older server, which would store it unread and bring the pursuit up on fewer days than
   *  its form says: the app then asks How often, as before. */
  pursuit_rhythms?: true;
  /** Close the day is on. A new pursuit then starts with Ask me in the evening ticked.
   *  Absent from older servers, where the box starts unticked. */
  close_day_on?: boolean;
  /** 2026-12-11 (D-342 §56) — this server reads a pursuit's target as a total or a best (`attributes.target_kind`). Absent
   *  from an older server, which would store it unread and pace a best as a total: the app then offers no choice. */
  pursuit_target_kinds?: true;
  /** 2026-12-06 (the owner: "a completed tasks contribute to the pursuit"; D-342 §35) — on a pursuit's own page: the tasks
   *  for it (`pursuit_id`), the open ones first (the soonest due first), then the done ones (the latest done first), at
   *  most {@link YOURS_PURSUIT_TASKS_MAX}. Absent from an older server, whose page then shows none. */
  pursuit_tasks?: import('./work-entities.js').Task[];
  /** Position in the same open-then-completed order as pursuit_tasks. */
  pursuit_task_page?: { offset: number; total: number };
  /** Fresh review of the active descendants affected by ending this pursuit. */
  pursuit_end_review?: { revision: string; parts: string[]; contracts: string[] };
  /** 2026-12-06 (the owner: "or pursuits if benefit more than one), and the history shows that?"; D-342 §37) — on a
   *  pursuit's own page: its History, newest first, each line once: what Close the day recorded of it or of a part
   *  counted in it (§34), and the tasks for either that were done, at most the read's `history_limit` (default
   *  {@link YOURS_PURSUIT_HISTORY_DEFAULT}). Absent from an older server, whose page then lists `episodes`. */
  pursuit_history?: YoursPursuitHistoryEntry[];
  /** 2026-12-06 (D-342 §37) — the History has more lines than this read gives. */
  pursuit_history_more?: true;
  /** 2026-12-07 (D-342 §43) — on a pursuit's own page: how it has gone so far, counted from everything its History is made
   *  of, never only the lines this read gives. For the owner alone: nothing a model reads carries it. Absent when nothing
   *  is recorded of it. */
  pursuit_outline?: YoursPursuitOutline;
  /** 2026-12-06 (D-342 §39) — on a pursuit's own page: its path, the milestones under it at any depth, each once, by date.
   *  Absent from an older server, and for a pursuit with none. */
  pursuit_path?: YoursPursuitMilestone[];
  /** 2026-12-06 (D-342 §39) — this server keeps milestones (`settings.milestone`) as dates, never as habits. Absent from an
   *  older server, which would give one a weekly step: the app then offers no Path. */
  pursuit_milestones?: true;
  classes: AssetClassPreset[];
  proposals: ProactiveProposal[];
  total_proposals: number;
  matching_proposals?: number;
  occurrences: YoursOccurrence[];
  /** The `+done` address of each mailbox whose mail can propose: forwarding the
   *  email that proves a renewal or service there, from that mailbox, proposes
   *  closing its open task. Absent from an older server. */
  proof_addresses?: string[];
  occasions: Occasion[];
  /** Revisions for the displayed occasion and individual reminders. A reminder can change independently
   * of a calendar move. An older server without these cannot guard edits from an open page. */
  occasion_context?: Record<string, { revision: string; rules: Record<string, string>;
    event?: { slug: string; source_id: string; adopted: boolean } }>;
  /** D-407 slice 3 — this server keeps each occasion's own privacy (`Occasion.private`, `occasionIsPrivate`).
   *  Absent from an older server, which stores the field unread: the app then offers no Private choice. */
  occasion_privacy?: true;
  /** D-407 slice 2 — this server keeps an occasion that comes back whenever the last one says (`Occasion.after_each`)
   *  and takes "When is the next one?" (`occasion.next`). Absent from an older server: the app offers neither. */
  occasion_next?: true;
  /** D-407 — this server sends an occasion's alert before its time (`Occasion.alert_minutes`). Absent from an older
   *  server: the app offers none. */
  occasion_alert?: true;
  /** D-407 slice 4 — this server writes an occasion's own calendar event (`Occasion.in_calendar`, the calendar in
   *  `settings.occasion_calendar`). Absent from an older server: the app offers neither. */
  occasion_calendar_events?: true;
  /** D-407 slice 4 — each occasion's own event as last written, by occasion id: absent where it has none. `error` says
   *  why the last write failed, and it is tried again. */
  occasion_events?: Record<string, { name: string; error?: string;
    /** D-407 slice 5 (U2) — the event is one the occasion holds but did not write, as a clinic's invite: its title and
     *  start, who sent it, and the title of the booking the same invite made. One appointment, never three records. */
    appointment?: { title: string; start_at: number; is_all_day: boolean; organizer?: string; booking?: string } }>;
  episodes: Episode[];
  /** Owner review context for each visible stored or assembled episode. */
  episode_context?: Record<string, YoursEpisodeContext>;
  /** Returned only for the requested write, including a save whose reply was lost. */
  /** Explicitly absent on servers that cannot check a missing save reply. */
  observation_check?: { request_id: string; saved: boolean; occupied?: import('./assets.js').AssetReading };
  /** The server guards the displayed document details and can resolve a missing save reply. */
  evidence_review_available?: true;
  attribute_reading_review?: {
    request_id: string; revision: string; occupied: boolean;
    tasks: Array<{ rule_id: string; title: string; effect: 'opens' | 'stays' | 'closes' }>;
  };
  episode_receipt?: { id: string };
  /** When a visible episode anchor is on a different page, this is the offset of the returned episode page. */
  episode_page_offset?: number;
  derived_episodes?: EpisodeInput[];
  recall_rates?: YoursRecallRate[];
  history_receipts?: Array<{ mailbox: string; cutoff: number; at: number; candidates: number }>;
  history_evidence?: RetainedHistoryEvidence[];
  /** A connection's `display_name` is what Settings calls it; absent from an older
   *  server, which leaves the connection's own name. */
  /** `telegram_connections`: the Telegram connections bound to a group, any of which
   *  can be the household's. */
  household?: { telegram: HouseholdTelegramSelection | null; telegram_connections: Array<{ name: string; enrolled_at: number; recipient: string; display_name?: string }>;
    /** The assets whose reminders reach the household, so Settings can name them
     *  (D-325 §15.7 amendment): the first few by name, and how many in all. Absent
     *  from an older server. */
    shared_assets?: { assets: Array<{ id: string; name: string }>; total: number };
    home_assistant?: { selection: HouseholdHomeAssistantSelection | null; connections: Array<{ name: string; enrolled_at: number; display_name?: string }>; issue: string | null; uncertain: number } };
  sources: YoursSourceControl[];
  suppressions: ProactiveSuppression[];
  /** Owner-only directory requested by Memory settings. Presence also supports atomic place.exclude. */
  memory_places?: Array<{ key: string; name: string; aliases: string[] }>;
  /** §15.4 — what the owner hid from Today and the brief, to restore. */
  situation_dismissals?: Array<{ key: string; scope: 'item' | 'kind'; code: Exclude<SituationDismissal, 'wrong'>; label: string; kind: string; until: number | null; at: number }>;
  intake: { emails_read: number; receipts_found: number; likely_assets: number; last_scan_at: number | null };
  unmatched_replies: Array<{ id: string; text: string; reason: string; created_at: number }>;
  subscriber_issues?: Array<{ subscriber_id: string; revision: number; run_id: string; state: string; at: number }>;
  subscribers?: Array<{ trigger_id: string; recipe_id: string; pattern: string; contract_id?: string }>;
  subscriber_contracts?: Array<{ id: string; name: string }>;
  /** Only on an asset page. Covers the installed source, this asset and the reviewed permissions, including absence. */
  writer_reviews?: Array<{ recipe_id: string; revision: string }>;
  observation_recipes?: Array<{ id: string; name: string; publisher: string; hash: string }>;
  /** D-404 slice E — on a thing's page (`asset_id`), the installed recipes that work on things of its
   *  type (a setting that takes a thing of it, a type of the same name included), by name. Absent on
   *  the list, and from an older server. */
  thing_recipes?: Array<{ id: string; name: string }>;
  observation_bindings?: Array<{ id: string; asset_id: string; actor_ref: string; source_ref: string; fields: string[]; enabled: boolean; available?: boolean; recipe_hash?: string }>;
  observation_handoffs?: Array<{ id: string; path: string; at: number;
    value: Asset['readings'][string] | Asset['observations'][string]; source: Asset['field_sources'][string] }>;
  phone_ready: boolean;
  settings: { digest: 'daily' | 'weekly' | 'off'; last_time: 'unasked' | 'on' | 'off'; measures: boolean;
    /** D-407 slice 4 (Q3) — the one calendar occasions put their events in, chosen once by the owner, never by the AI;
     *  `null` or absent: none chosen, so every occasion is Recued only. `keeps_private: false` once the calendar
     *  dropped an event's private marking: private occasions are not written there. */
    occasion_calendar?: OccasionCalendarChoice | null };
  situations?: SituationResult;
  delivery?: import('./situation.js').SituationDeliveryStatus;
  sphere_placements: Array<{ ref: SituationRef; sphere?: Sphere; reason: string; pinned: boolean; source?: string }>;
  sphere_sources?: Array<{ source: string; name: string; sphere?: Sphere }>;
  retirement_impact?: { parts: number; contracts: number; open_occurrences: number };
  asset_replacement?: import('./asset-replacement.js').AssetReplacementStatus;
  asset_contents_checks?: import('./asset-contents-check.js').AssetContentsCheckView;
  asset_contents_check?: import('./asset-contents-check.js').AssetContentsCheck;
}
export interface YoursReadRequest {
  /** Compare this other record with asset_id before linking or removing a link. */
  review_asset_link?: string;
  /** The parent picker also matches a unit serial and named place. */
  parent_picker?: true;
  asset_id?: string; /** 2026-12-06 (D-342 §37) — on a pursuit's page, how many History lines to read (1 to {@link YOURS_PURSUIT_HISTORY_MAX}). */ history_limit?: number; occasion_id?: string; episode_id?: string; contact_id?: string; trace_id?: string; include_derived?: boolean; search?: string; asset_filter?: YoursAssetFilter; asset_sphere?: YoursAssetSphere; pursuits?: YoursPursuitsFilter; offset?: number; limit?: number; proposal_offset?: number; proposal_kind?: ProactiveProposalKind; include_closed?: boolean; include_asset_summaries?: boolean; mark_shown?: boolean;
  /** D-339 slice 7b — with `asset_id`, the open asset's 30-day `reading_trends`, for its page. Asked for
   *  by the page alone, so no other read pays for it; an older server ignores it. */
  include_reading_trends?: boolean;
  /** Fetch clocks and reviewed edit versions only for the asset Rules view and its save checks. */
  include_asset_rule_reviews?: boolean;
  include_memory_places?: boolean;
  review_repair?: boolean;
  review_return?: boolean;
  review_deletion?: true;
  review_pickup?: string;
  review_return_date?: true;
  reservation_move?: YoursReservationMoveReviewRequest;
  /** Rank lending candidates by availability for this inclusive range. Applies to the asset list. */
  asset_lending_dates?: YoursAssetReservationDates;
  /** Request an ending review immediately before Reached or Let go. */
  review_pursuit_end?: boolean;
  /** A saved task id selects its page even when it sorts beyond the first page. */
  pursuit_task_id?: string;
  pursuit_task_offset?: number;
  pursuit_task_limit?: number;
  service_visit_offset?: number;
  /** Look up one logged visit by its original request ID on this asset without shifting the page. */
  service_visit_id?: string;
  repair_offset?: number;
  contents_check_offset?: number;
  contents_check_id?: string;
  /** On a contact's history, skip interactions already shown in Activity. */
  exclude_contact_interactions?: boolean;
  /** On the Episodes list, follow this stored episode if its date moved it away from the requested page. */
  episode_anchor?: string;
  /** Read one command's receipt and the exact history slot with the current asset. */
  attribute_reading_review?: import('./asset-fact-context.js').AssetAttributeReadingCommand;
  observation_check?: YoursAssetObservation;
  episode_request_id?: string }

export interface YoursEpisodeContext {
  revision: string;
  excluded: boolean;
  open_offers: number;
}
export interface YoursEpisodeChanges {
  title?: string;
  notes?: string;
  from?: number;
  to?: number;
  place?: string | null;
  people?: string[];
  sphere?: 'personal' | 'professional' | null;
}
export interface YoursSpherePlacement { sphere?: Sphere; reason: string; pinned: boolean; source?: string }
/** Owner UI controls. Grant creation remains in Contracts. These commands
 * cannot run recipes, mint grants, or accept a standing delegation. */
/** D-407 slice 4 (Q3) — the calendar occasions put their events in: a connected calendar's `slug` and `calendar_id` as
 *  `collection.calendar.event.destinations` lists it, and its name. */
export interface OccasionCalendarChoice { slug: string; calendar_id: string; name: string; keeps_private?: false }

/** Bind a manual sample to just the field the owner saw. An omitted field and
 * an explicitly unknown one differ, as do two identical manual revisions. */
export const assetObservationBasis = (asset: Asset, group: 'readings' | 'observations', field: string,
  tasks: readonly { id: string; rule_id: string; title: string }[] = []) => {
  const path = `${group}.${field}`;
  const exists = Object.hasOwn(asset[group], field);
  const rules = asset.rules.filter(({ enabled, when }) => enabled && (group === 'observations'
    ? when.kind === 'condition' && when.field === field
    : when.kind === 'objective' && when.field === field || when.kind === 'interval' && !!when.mileage && field === 'odometer'));
  return {
    group, field, created_at: asset.created_at, source_id: asset.source_id, class_id: asset.class_id ?? null,
    exists, value: exists ? asset[group][field] ?? null : null, source: asset.field_sources[path] ?? null,
    automatic_since: asset.automatic_updates?.[path] ?? null,
    tasks: tasks.filter(task => rules.some(rule => rule.id === task.rule_id)).map(({ id, title }) => ({ id, title }))
      .sort((a, b) => a.id < b.id ? -1 : a.id === b.id ? 0 : 1),
  };
};
// The Missing facts shortcuts can replace an invalid future value or
// confirm a possible condition at the instant originally observed.
export const observationTimeConflicts = (value: ReturnType<typeof assetObservationBasis>['value'], at: number,
  confirming: boolean, now: number) => !!value && value.as_of <= now && (at < value.as_of ||
    at === value.as_of && !(confirming && 'certainty' in value && value.certainty === 'conditional'));

/** 2026-12-27 — the Progress a pursuit's form showed, null for none. It goes with a changed one (`asset.update`'s
 *  `expected_progress`), so another saved meanwhile is told of and not written over. */
export type PursuitProgressShown = { value: number; unit: string } | null;
export const pursuitProgressShown = (reading: Asset['readings'][string] | undefined): PursuitProgressShown =>
  reading ? { value: reading.value, unit: reading.unit } : null;

export interface YoursAssetObservation {
  action: 'asset.observation.record';
  id: string;
  request_id: string;
  expected: ReturnType<typeof assetObservationBasis>;
  patch: Pick<AssetPatch, 'readings' | 'observations'>;
}

// Required at the webclient boundary. Internal setup can still enroll directly.
type WriterDecision = { expected_revision?: string; asset_created_at?: number; request_id?: string };

export type YoursCommand =
  | YoursAssetObservation
  | import('./asset-fact-context.js').AssetAttributeReadingCommand
  | import('./asset-fact-context.js').AssetAddEvidenceCommand
  | import('./asset-reading-history.js').AssetReadingCorrectionCommand
  | import('./asset-reading-history.js').AssetReadingCorrectionCheck
  | { action: 'asset.create'; input: Omit<AssetCreateInput, 'source'>; class_id?: string }
  | (YoursAssetEditRequest & { action: 'asset.edit'; request_id: string; expected_revision: string;
      confirm_retirement?: boolean; confirm_household?: boolean; confirm_tasks?: boolean })
  | { action: 'asset.update'; id: string; patch: AssetPatch; confirm_retirement?: boolean; pursuit_end_revision?: string; expected_progress?: PursuitProgressShown }
  /** 2026-12-11 (D-342 §53; the owner: "yes go ahead with 1") — a pause started on a pursuit's page: the no until a day the
   *  chat records (`episode.record`'s `until`), kept on today's record in the pursuit's name. `until` is the first day it may
   *  come up again, after today and within a year; `reason` is why, in their words. */
  | { action: 'pursuit.pause'; id: string; until: string; reason?: string }
  | ({ action: 'asset.replace' } & import('./asset-replacement.js').AssetReplacementRequest)
  | import('./asset-replacement.js').AssetReplacementResolutionRequest
  | { action: 'asset.contents.resolve'; asset_id: string; asset_created_at: number; request_id: string }
  | ({ action: 'asset.check_contents' } & import('./asset-contents-check.js').AssetContentsCheckRequest)
  | YoursAssetLend
  | YoursLoanResolutionRequest
  | import('./asset-return-date.js').YoursChangeReturnDate
  | import('./asset-return-date.js').YoursCheckReturnDate
  | YoursReturnSave
  | YoursReturnCheck
  | { action: 'asset.return'; id: string; loan_id: string; repair?: YoursAssetDamageReport }
  | ({ action: 'asset.return_with_check' } & YoursCheckedKitReturn)
  | ({ action: 'asset.repair.report' } & YoursAssetDamageReport)
  | YoursAssetRepairRecheck
  | ({ action: 'asset.reserve'; id: string; request_id: string; expected_asset_created_at?: number; kit_review_revision?: string } & YoursAssetReservationEdit)
  | YoursReservationResolutionRequest
  | ({ action: 'asset.reservation.edit'; request_id?: string; expected_asset_created_at?: number } & YoursAssetReservationRef & YoursAssetReservationEdit)
  | YoursAssetReservationMove
  | { action: 'asset.reservation.move.resolve'; request_id: string }
  | ({ action: 'asset.reservation.cancel' } & YoursAssetReservationRef)
  | YoursRepairSave
  | YoursRepairCheck
  | YoursPickup
  | YoursPickupCheck
  | YoursAssetLoanTransfer
  | YoursTransferCheck
  | YoursAssetLendingBlockSave
  | YoursAssetLendingBlockClear
  | YoursAssetLendingBlockResolve
  | YoursAssetLendingPauseSave
  | YoursAssetLendingResume
  | YoursAssetServiceLog
  | YoursAssetServiceCorrection
  | YoursServiceAppointmentChange
  /** D-339 slice 15 — set a goal on a Body's reading, or change the one it has (`pursuit_id`). The
   *  server takes the start and the unit from the Body; a new goal is a pursuit with the Body's privacy. */
  | { action: 'goal.set'; asset_id: string; reading: import('./body-goals.js').BodyGoalField; target?: number; pursuit_id?: string;
    name?: string; target_on?: string | null; why?: string | null; idempotency_key?: string;
    /** Required over RPC. Only send changed fields. Null means the owner saw no goal. */
    expected?: { unit: string; goal: { target: number; unit: string; target_on: string | null } | null }; replace_unit?: true }
  /** Omitted bounds are untouched. Null clears one end. Confirmation changes only the review date. */
  | { action: 'range.set'; asset_id: string; reading: import('./body-goals.js').BodyGoalField;
    low?: number | null; high?: number | null; intent?: 'remove' | 'confirm'; replace_unit?: true;
    expected?: { unit: string; range: import('./body-goals.js').BodyRange | null } }
  | { action: 'asset.automatic_updates'; id: string; path: string;
    expected: { value: Asset['readings'][string] | Asset['observations'][string]; source: Asset['field_sources'][string] } }
  | YoursDeletionSave
  | YoursDeletionCheck
  | { action: 'asset.delete'; id: string; confirmed: boolean }
  | { action: 'asset.evidence.resolve'; id: string; asset_created_at: number; request_id: string }
  | { action: 'asset.attribute_reading.resolve'; id: string; asset_created_at: number; request_id: string }
  | { action: 'asset.fact.resolve'; id: string; asset_created_at: number; request_id: string }
  | { action: 'asset.parent.resolve'; id: string; parent_id: string | null; request_id: string }
  | { action: 'asset.link'; id: string; parent_id: string | null }
  | import('./asset-links.js').AssetLinkChange
  | import('./asset-links.js').AssetLinkCheck
  | { action: 'asset.same_thing'; id: string; other_id: string; merge: boolean }
  | { action: 'class.save'; preset: AssetClassPreset; create?: boolean; request_id?: string }
  | { action: 'class.delete'; id: string; expected_version: number; expected_revision?: string }
  | { action: 'class.apply'; asset_id: string; class_id: string }
  | { action: 'proposal.create'; proposal: ProactiveProposalInput }
  | { action: 'proposal.edit'; id: string; title?: string; payload?: Record<string, unknown> }
  | { action: 'proposal.accept'; ids: string[] }
  | { action: 'proposal.dismiss'; id: string; code: SituationDismissal | 'not_an_asset'; correction?: { asset_id: string; patch: AssetPatch }; episode_correction?: EpisodeInput }
  | { action: 'proposal.delete'; id: string }
  | { action: 'source.set'; id: string; enabled: boolean }
  | { action: 'merchant.stop'; merchant: string }
  | { action: 'intake.forget'; confirmed: boolean }
  | { action: 'intake.scan' }
  | { action: 'occurrence.last_done'; id: string; on: string | null }
  | { action: 'occurrence.later'; id: string; until: number }
  | { action: 'occurrence.renewed'; id: string; on: string }
  | { action: 'occurrence.acknowledge'; id: string }
  | { action: 'rule.save'; asset_id: string; rule: AssetRule; creating?: true; confirm_floor_mute?: boolean;
      expected_mileage_service?: { serviced_on: string | null; mileage: AssetMileageInterval | null } }
  | { action: 'rule.edit'; asset_id: string; rule_id: string; expected_rule: AssetRule; expected_revision: string;
      changes: YoursRuleChanges; confirm_floor_mute?: boolean; confirm_task_cancel?: boolean;
      expected_mileage_service?: { serviced_on: string | null; mileage: AssetMileageInterval | null } }
  | { action: 'rule.mute'; asset_id: string; rule_id: string; expected_revision: string; muted: boolean; confirm_floor_mute?: boolean }
  | { action: 'rule.delete'; asset_id: string; rule_id: string; expected_revision: string; confirm_floor_delete?: boolean; confirm_task_cancel?: boolean }
  | { action: 'rule.replace_task'; asset_id: string; rule_id: string; expected_revision: string }
  | { action: 'suppression.save'; suppression: Omit<ProactiveSuppression, 'id' | 'created_at'> }
  | { action: 'suppression.delete'; id: string }
  | { action: 'sphere.source'; source: string; sphere: Sphere | null }
  | { action: 'sphere.item'; ref: SituationRef; sphere: Sphere | null }
  | { action: 'unmatched.dismiss'; id: string }
  | { action: 'occasion.save'; occasion: OccasionInput; expected_revision?: string; detach_event?: true; confirm_floor_mute?: boolean }
  | { action: 'occasion.delete'; id: string; expected_revision: string; confirm_floor_delete?: boolean }
  /** Only the selected rule changes. A null revision adds a new rule with a fresh ID. */
  | { action: 'occasion.rule'; id: string; rule: AssetRule; expected_rule: string | null; confirm_floor_mute?: boolean }
  | { action: 'occasion.mute'; id: string; rule_id: string; muted: boolean; expected_rule: string; confirm_floor_mute?: boolean }
  /** D-407 slice 5 (§4.1, Q4, Q5) — the *Occasion* tick on a calendar event: wraps a new occasion around the event, or
   *  with `occasion_id` makes the event the next one of an occasion waiting for its date. `private` is the tick's
   *  *Private*. On an event an occasion already holds, it changes that occasion's privacy only. The event itself is
   *  never written: it stays the calendar's (a clinic's invite), and the occasion follows it. Offered only where the
   *  event's snapshot carries `occasion` (`CalendarEventOccasion`). */
  | { action: 'occasion.adopt_event'; slug: string; source_id: string; occasion_id?: string; private: boolean }
  /** D-407 slice 5 — the tick taken off: the event is let go and stays in its calendar. An occasion the tick made goes
   *  with it; one it was the next of goes back to waiting for its next date. */
  | { action: 'occasion.release_event'; slug: string; source_id: string }
  /** D-407 slice 2 — "When is the next one?" answered: its date, or `null` for "No next one". */
  | { action: 'occasion.next'; id: string; on: string | null; expected_last_on?: string; expected_revision?: string;
    /** Its time of day, HH:mm, on the occasion's zone (else the server's); `null` makes it a day. Absent: as it was. */
    time?: string | null }
  | ContactInteractionChange
  | { action: 'episode.save'; episode: EpisodeInput; request_id?: string }
  | { action: 'episode.edit'; id: string; expected_revision: string; changes: YoursEpisodeChanges; proposal_id?: string; request_id: string }
  | { action: 'episode.delete'; id: string; suppress?: boolean }
  /** P44 — hide an episode where it is cited, stored or assembled: it is never shown
   *  or suggested from again (P17) until its exclusion is removed. */
  | { action: 'episode.hide'; id: string }
  | { action: 'recall.class'; class_id: string; minimum_rate: number }
  | { action: 'history.forget'; confirmed: boolean }
  /** An older webclient also sends the group's member ids, which are not read (D-325 §15.7, 2026-10-24). */
  | { action: 'household.telegram'; connection_name: string | null; connection_enrolled_at?: number }
  | { action: 'household.home_assistant'; connection_name: string | null; connection_enrolled_at?: number; entity_id?: string }
  | { action: 'place.save'; name: string; key?: string; aliases: string[] }
  | { action: 'place.exclude'; name: string }
  /** `from: 'today'` — the owner opened an item Today showed, which the learner counts
   *  as acting on its kind (D-325 §8). */
  | { action: 'navigation.open'; ref: SituationRef; from?: 'today' }
  /** §15.4 — a coded answer to an item Recued put in a cluster, from Today. */
  | { action: 'situation.dismiss'; ref: SituationRef; kind: string; code: SituationDismissal; label: string }
  | { action: 'situation.restore'; key: string }
  | { action: 'trip.save'; trip: import('./situation.js').TripDetails }
  | ({ action: 'binding.save'; asset_id: string; recipe_id: string; fields: string[]; expected_recipe_hash?: string } & WriterDecision)
  | ({ action: 'binding.disable'; asset_id: string; id: string } & WriterDecision)
  | { action: 'binding.resolve'; asset_id: string; asset_created_at: number; request_id: string }
  /** D-339 slice 19 — set up a Body's summary: `summarize-body-signals` enrolled as its writer for every reading and
   *  condition, at the installed version, and a dish of it switched on with the Body and that binding. Adding a Body
   *  does it by itself; this is for a Body added before, or one whose summary was enrolled for an older version. */
  | { action: 'body.summary.setup'; asset_id: string }
  /** D-339 slice 20 — set up a Wearable's sync check: `check-wearable-sync` enrolled as its writer, a dish of it
   *  switched on with the Wearable and that binding, and a schedule each day. Done by itself once the Wearable
   *  belongs to a Body; this is for one whose check is not ready. */
  | { action: 'wearable.check.setup'; asset_id: string }
  /** Check the selected library version before creating a live reference. */
  | { action: 'file.attach'; asset_id: string; record_id: string; selection_revision: string }
  /** The owner-entered document revision is one of the editable fields, not a version token. */
  | { action: 'file.details'; asset_id: string; link_id: string; record_id: string; expected_details: AssetDocumentDetails; details: AssetDocumentDetails }
  | { action: 'file.detach'; asset_id: string; link_id: string; record_id: string; expected_details: AssetDocumentDetails; expected_last_reference: boolean }
  | { action: 'delivery.update'; settings: Partial<import('./situation.js').SituationDeliverySettings> }
  | { action: 'delivery.send_now' }
  /** §15.7 amendment (2026-11-02, later) — the Agenda's settings and Send now. An older server
   *  refuses both as an unknown change; a client offers them only to a server that answers
   *  `yours.agenda`. */
  | { action: 'agenda.update'; settings: Partial<import('./situation.js').SituationAgendaSettings> }
  | { action: 'agenda.send_now' }
  /** D-343 slice 4 — Close the day's settings and Send now, and Today's "Close the day", which opens
   *  a conversation holding today's evening notice (`conversation` in the result). An older server
   *  refuses each as an unknown change; a client offers them only to a server that named them
   *  (`SituationAgendaStatus.close_day`, `ProactiveToday.close_day`). */
  | { action: 'close_day.update'; settings: Partial<import('./situation.js').SituationCloseDaySettings> }
  | { action: 'close_day.send_now' }
  | { action: 'close_day.open' }
  | { action: 'close_day.retry_reply'; id: string }
  | { action: 'close_day.review_reply'; id: string }
  /** D-340 slice 2 — a stream's settings, its Send now, and the preview of its next message (§3.7;
   *  `preview` in the result). An older server refuses each as an unknown change; a client offers
   *  them only to a server that named its streams (`SituationAgendaStatus.streams`). */
  | { action: 'stream.update'; stream: import('./situation.js').SituationStreamKind; settings: Partial<import('./situation.js').SituationStreamSettings>;
    /** D-410 slice 10 (§8, §11 Q3) — whether this stream's message holds what the AI automations did: `true` moves the
     *  digest to it, `false` turns the digest off when it is this stream's, and leaves it be when it is the other's.
     *  Sent only to a server that names `SituationStreamsStatus.ai_automation_digest`, so an older one is never sent it. */
    automations?: boolean }
  | { action: 'stream.send_now'; stream: import('./situation.js').SituationStreamKind }
  | { action: 'stream.preview'; stream: import('./situation.js').SituationStreamKind }
  /** 2026-12-24 (D-343 §10.65) — after a pursuit is added in the app: whether to ask, once ever, about a small idea in
   *  the morning and a short check-in in the evening (`pursuit_messages` in the result; none, and the app asks nothing);
   *  and the yes, which turns both on, sent to the one place the owner picked. An older server refuses both as an unknown
   *  change, and the app asks nothing. */
  | { action: 'pursuit_messages.offer'; id: string }
  | { action: 'pursuit_messages.turn_on'; id: string; morning: string; evening: string;
    channel: import('./notifications.js').NotificationDeliveryChannel }
  | { action: 'subscriber.reconciled'; subscriber_id: string; revision: number; run_id: string }
  | { action: 'subscriber.contract'; trigger_id: string; contract_id: string | null }
  | { action: 'settings.update'; digest?: 'daily' | 'weekly' | 'off'; last_time?: 'on' | 'off'; measures?: boolean;
    /** D-407 slice 4 — the calendar occasions put their events in; `null` for none (Recued only). */
    occasion_calendar?: Pick<OccasionCalendarChoice, 'slug' | 'calendar_id' | 'name'> | null };
export interface YoursCommandResult { message: string; id?: string; changed?: number; failed?: Array<{ id: string; reason: string; unavailable?: true }>;
  reading_correction?: import('./asset-reading-history.js').AssetReadingCorrectionResult;
  contents_resolution?: import('./asset-contents-check.js').AssetContentsResolution;
  evidence_resolution?: { status: 'stopped' } | {
    status: 'saved'; path: import('./asset-fact-context.js').AssetAddEvidenceCommand['path'];
    as_of: number; version_id: string; replaced: boolean;
  };
  attribute_reading_resolution?: { status: 'stopped' } | {
    status: 'saved'; field: string; reading: Omit<import('./assets.js').AssetReading, 'evidence'>;
  };
  writer_resolution?: 'saved' | 'disabled' | 'stopped';
  fact_resolution?: 'saved' | 'stopped';
  parent_resolution?: 'saved' | 'stopped';
  link_resolution?: import('./asset-links.js').AssetLinkResolution;
  replacement_resolution?: 'saved' | 'stopped';
  repair_resolution?: YoursRepairResolution;
  return_resolution?: YoursReturnResolution;
  deletion_resolution?: YoursDeletionResolution;
  pickup_resolution?: YoursPickupResolution;
  /** The loan started by this transfer, even if it has since ended. */
  transfer_resolution?: YoursPickupResolution;
  return_date_resolution?: import('./asset-return-date.js').YoursReturnDateResolution;
  loan_resolution?: 'stopped' | 'current' | 'closed';
  lending_block_resolution?: YoursLendingBlockResolution;
  reservation_move_resolution?: YoursReservationMoveResolution;
  reservation_resolution?: YoursReservationResolution;
  /** D-343 slice 4 — `close_day.open`: the conversation it made, and its notice, which the app's
   *  reply quotes. */
  conversation?: { session_id: string; message_id: string; title: string; text: string };
  /** D-340 slice 2 — `stream.preview`: the stream's next message as it would go now. */
  preview?: import('./situation.js').SituationStreamPreview;
  /** 2026-12-24 (D-343 §10.65) — `pursuit_messages.offer` and `.turn_on`. */
  pursuit_messages?: YoursPursuitMessages }
/** 2026-12-24 (D-343 §10.65; the owner: "go ahead") — the app's one question after a pursuit is added: a small idea in the
 *  morning ("Your day", with its Agenda and AI suggestions) and a short check-in in the evening (Close the day). The times
 *  it offers; once turned on, the times they have, and when each next goes. */
export interface YoursPursuitMessages {
  /** HH:MM in the server's zone. */
  morning: string;
  evening: string;
  time_zone: string;
  /** Turned on: when each next goes, quiet hours included. Absent when nothing can send. */
  morning_at?: number;
  evening_at?: number;
}
