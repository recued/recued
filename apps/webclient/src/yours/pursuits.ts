import { PURSUIT_CLASS_ID, PURSUIT_DAYS, YOURS_PURSUIT_OUTLINE_RECENT_DAYS, isAssetDate, pursuitDays, pursuitDaysWords, pursuitHowOften, pursuitMilestoneIdeas,
  PURSUIT_RHYTHM_NEW, pursuitRhythm, pursuitRhythmSettings, type PursuitRhythm, pursuitProgressShown, RpcError, type PursuitProgressShown,
  pursuitAmountIn, pursuitTargetKind, readPursuitAmount, PURSUIT_OFF, type Asset, type AssetAnchor, type AssetPatch,
  type AssetReading, type BodyGoalProgress, type PursuitDay, type PursuitEnding, type PursuitHowOftenChoice, type PursuitTargetKind, type YoursPursuitOutline,
  type PursuitMilestoneWait, type YoursCommand, type YoursCommandResult, type YoursPursuitSchedule } from '@recued/contracts';
import { yoursCalendarDate } from './yours-dates.js';
import { goalProgressWords, goalTimeWords } from './body-goal-words.js';
import { changedAssetPatch } from './asset-provenance.js';
import { readingValueWords } from './reading-words.js';
import { NEWER_SERVER_COPY } from '../shell/rpc-error-copy.js';

/** D-342 — what the owner is working toward, as the Pursuits tab and its form read it. A
 * pursuit is an asset of the built-in Pursuit class; its own facts are its horizon, why and
 * where-I-am attributes, its target date and its progress reading. */
export const isPursuit = (asset: Pick<Asset, 'class_id'>): boolean => asset.class_id === PURSUIT_CLASS_ID;
/** A pursuit is active or ended; `lent` counts as active, as it does across Yours. */
export const pursuitActive = (asset: Pick<Asset, 'status'>): boolean => asset.status === 'active' || asset.status === 'lent';
/** The facts a pursuit's page shows in its Pursuit section, so its Facts list leaves them
 * out. Progress stays with the readings, where its history and updates are. */
export const PURSUIT_FACTS: ReadonlySet<string> = new Set(['attributes.horizon', 'attributes.why', 'attributes.where_i_am', 'attributes.ended_as', 'dates.target_on',
  /** 2026-11-30 — How often Recued brings it up; 2026-12-05, and on which days of the week. */
  'settings.how_often', 'settings.every_time', 'settings.days',
  /** 2026-12-26 (D-342 §109) — Ask me in the evening, said in its section as Asked in the evening. A new pursuit starts with
   *  it, so every one's Facts list had "Evening: true". */
  'settings.evening',
  /** 2026-12-08 (D-342 §47) — and whether it gets milestone ideas. */
  'settings.milestone_ideas',
  /** D-339 slice 15 — a goal on a Body, shown as its Goal. */
  'settings.goal',
  /** 2026-12-11 (D-342 §52, found by §53's e2e) — when the owner last ended a pause: the host's to read against its noes, shown
   *  nowhere (its page says whether it is paused). The Facts list showed it as "Pause lifted at", an instant in ms. */
  'settings.pause_lifted_at',
  /** 2026-12-11 (D-342 §56) — its target and whether it is a total or a best, both in its Target row. The target was in the
   *  Facts list too since 2026-12-02, and its kind would have been "Target kind: best". */
  'attributes.target', 'attributes.target_kind']);
export const PURSUIT_ENDING_WORDS: Readonly<Record<PursuitEnding, string>> = { reached: 'Reached', let_go: 'Let go' };
/** 2026-12-08 (D-342 §48; the owner: "some activities require travel time, so two hour gap is mostly not a good place to fill
 *  a suggestion, but then if the activity is horse back riding in user's own mansion stable with forest, that two hour gap
 *  is fillable") — where the owner does a pursuit, in their words: its place, kept as a thing's is (an `anchors` place), its
 *  name or else its address. The morning has read a thing's place as its `where` since D-325 (`sources.ts`), a pursuit's too. */
export const PURSUIT_PLACE_MAX = 200;
export const pursuitPlace = (asset: Pick<Asset, 'anchors'>): string | undefined => {
  const place = asset.anchors?.find((anchor) => anchor.kind === 'place');
  const words = place?.kind === 'place' ? (place.name ?? place.address)?.trim() : undefined;
  return words ? words : undefined;
};
/** 2026-11-30 (the owner: "it is a better way for user to see what to expect from model") — How often, as the form offers
 *  it, what the owner can expect of each, and what its page says of it (`pursuitHowOftenLine`).
 *  2026-12-16 (D-342 §84) — Daily and Weekly as the server's scale has them (`stepDueOn`): a step on the fifth of its days,
 *  or two weeks on, sooner as a date nears; once Pace judges a total, the pace in place of its own date. Monthly was
 *  already one a month, and no date or pace moves it. */
export const PURSUIT_HOW_OFTEN_WORDS: Readonly<Record<PursuitHowOftenChoice, {
  choice: string; expect: string; fact: string;
  /** What it means with some days of the week left out, where that differs. */
  on_some_days?: string;
  /** Whether a date or the pace can bring its step sooner. */
  sooner?: true;
}>> = {
  daily: { choice: 'Daily', fact: 'a step after five days without it', on_some_days: 'a step after five of those days without it, two weeks at most',
    sooner: true,
    expect: 'A step comes once five of its days have passed since you last did it and since it last came up, two weeks at most. '
      + 'It comes sooner as a date nears, on each of its days at the end. Once Pace says On track, Behind or Far behind, that '
      + 'stands in for its own date: sooner while you are behind. Ask me in the evening asks on the same days.' },
  weekly: { choice: 'Weekly', fact: 'a step after two weeks without it', sooner: true,
    expect: 'A step comes once two weeks have passed since you last did it and since it last came up, and every week as a date '
      + 'gets close. Once Pace says On track, Behind or Far behind, that stands in for its own date: every week while you are '
      + 'behind. '
      + 'Ask me in the evening asks the same way.' },
  monthly: { choice: 'Monthly', fact: 'a step after a month without it',
    expect: 'A step comes only once a month has passed since you last did it and since it last came up, and Ask me in the evening asks the same way.' },
  // 2026-12-08 (D-342 §47; the owner: "as long as user is able to take it off") — the pursuit kept, and never brought up.
  off: { choice: 'Off', fact: 'no steps and no evening question',
    expect: 'Recued does not bring it up: no step in your morning suggestions, and Ask me in the evening does not ask. It stays here for you to record.' },
};
/** D-342 §109 — the same names on the form and the pursuit's page. */
export const PURSUIT_RHYTHM_WORDS: Readonly<Record<PursuitRhythm, { choice: string; expect: string }>> = {
  slowly: { choice: 'Slowly', expect: 'Every other week, and every week as a date gets close.' },
  steadily: { choice: 'Steadily', expect: 'Every week.' },
  as_much_as_possible: { choice: 'As much as possible', expect: 'Every day you have room for it.' },
  monthly: { choice: 'Once a month', expect: 'A month after the last time.' },
  off: { choice: 'Off', expect: "Recued doesn't bring it up. It stays here for you to record." },
};

/** 2026-12-16 (D-342 §84 slice 3; the owner: "wait until a few weeks of sessions are in, or unless user set it manually")
 *  — a milestone idea's wait on its page, as the server's `milestoneDue` has it. */
export const PURSUIT_MILESTONE_WAIT_WORDS: Readonly<Record<PursuitMilestoneWait, string>> = {
  milestone: 'None while a milestone is on its path',
  sessions: 'After sessions in three different weeks, or once you set a milestone',
  set: 'Once you set or take a milestone',
  break: 'After your next session',
};
/** 2026-12-16 (D-342 §84) — a pursuit's How often on its page: the choice, its days when not every day, what it means, and
 *  what brings its step sooner, as the server's `pursuitStepScale` has it: a date nearing; once its Pace judges a total
 *  (on track, behind or far behind), being behind or a milestone nearing, its own date going by the pace; and with its
 *  target reached, a milestone nearing only. */
export const pursuitHowOftenLine = (asset: Asset, schedule?: YoursPursuitSchedule, rhythms = false): string => {
  const choice = pursuitHowOften(asset.settings); const words = PURSUIT_HOW_OFTEN_WORDS[choice];
  const days = pursuitDays(asset.settings);
  const some = !everyPursuitDay(days) && choice !== PURSUIT_OFF;
  const rhythm = rhythms ? pursuitRhythm(asset.settings) : undefined;
  const label = rhythm ? PURSUIT_RHYTHM_WORDS[rhythm].choice : words.choice;
  const when = `${label}${some ? `, only on ${pursuitDaysWords(days)}` : ''}`;
  if (rhythm === 'steadily') return `${when}: a step every week`;
  if (rhythm === 'as_much_as_possible') return `${when}: a step every day you have room for it`;
  const own = schedule?.pursuit_id === asset.id ? schedule : undefined;
  const state = own?.pace?.state;
  const judged = state === 'on_track' || state === 'behind' || state === 'far_behind';
  const sooner = words.sooner !== true ? '' : judged ? ', sooner while behind or as a milestone nears'
    : own?.target_reached === true ? ', sooner as a milestone nears' : ', sooner as a date nears';
  return `${when}: ${some && words.on_some_days ? words.on_some_days : words.fact}${sooner}`;
};

/** 2026-12-05 (the owner: "is it better to use weekday range instead, eg: mon-fri, fri-sat? so there's no concern of weekend
 *  or every x day?") — what the form says of Days of week under its boxes. */
export const pursuitDaysHint = (rhythms = false): string =>
  `It comes up only on the days ticked${rhythms ? '' : ', and Daily counts only those'}. A step or the evening's question due on another day waits for the next of them.`;
/** Whether a pursuit comes up every day of the week, as it does with none ticked off. */
export const everyPursuitDay = (days: readonly PursuitDay[]): boolean => PURSUIT_DAYS.every((day) => days.includes(day));

/** 2026-12-11 (D-342 §52; the owner: "yes do the pause lift") — the day a paused pursuit comes up again, as its page says it
 *  (its step's, else its evening's), or `undefined` when it is not paused: its page then offers no End the pause. */
export const schedulePausedUntil = (schedule: YoursPursuitSchedule | undefined): string | undefined => {
  const step = schedule?.step; const evening = schedule?.evening;
  return (step && 'paused_until' in step ? step.paused_until : undefined) ?? (evening && 'paused_until' in evening ? evening.paused_until : undefined);
};
/** 2026-12-11 (D-342 §53; the owner: "yes go ahead with 1") — whether its page offers Pause: a pursuit not paused, that
 *  something brings up (its How often not Off, and not a milestone, which has no steps of its own). */
export const schedulePausable = (schedule: YoursPursuitSchedule | undefined): boolean => schedule !== undefined
  && schedulePausedUntil(schedule) === undefined
  && !('off' in schedule.step && (schedule.step.off === 'how_often_off' || schedule.step.off === 'milestone'));
/** 2026-11-30 (the owner: "it is a better way for user to see what to expect from model") — when a pursuit next comes up,
 *  as its page says it under How often, from the server's reckoning (`YoursPursuitSchedule`): a day by its date, the
 *  day it was last done or last came up beside it, and why none comes when none can. 2026-12-05 — a Daily one's evenings
 *  on its Days of week (`days`) only. */
export const pursuitScheduleRows = (schedule: YoursPursuitSchedule | undefined, days: readonly PursuitDay[] = PURSUIT_DAYS): Array<[label: string, value: string]> => {
  if (!schedule) return [];
  const { today } = schedule; const date = (day: string): string => (day === today ? 'today' : yoursCalendarDate(day));
  /** The later of the day it was last done and the day it last came up, as "last done …" or "last …". */
  const since = (last: string | undefined, came: string): string => {
    const done = schedule.last_done_on;
    if (last !== undefined && (done === undefined || last >= done)) return ` · last ${came} ${date(last)}`;
    return done !== undefined ? ` · last done ${date(done)}` : '';
  };
  const rows: Array<[string, string]> = [];
  const step = schedule.step;
  rows.push(['Next step', 'off' in step
    ? step.off === 'milestone' ? 'None: a milestone is a date on the path, not a habit'
      : step.off === 'how_often_off' ? 'None: How often is Off'
      : step.off === 'no_suggestions' ? 'None while no stream sends you suggestions' : 'None: it is private, and your suggestions leave private pursuits out'
    // 2026-12-08 (D-342 §51) — paused until the day the owner's no names.
    : step.paused_until !== undefined ? `Paused until ${yoursCalendarDate(step.paused_until)}${step.from > step.paused_until ? `, then from ${yoursCalendarDate(step.from)}` : ''}`
      : `${step.from <= today ? 'Due now' : `From ${yoursCalendarDate(step.from)}`}${since(step.last_on, 'came up')}`]);
  const evening = schedule.evening;
  if (evening) rows.push(['Asked in the evening', 'off' in evening ? evening.off === 'how_often_off' ? 'None: How often is Off' : 'None while Close the day is off'
    : 'every_evening' in evening ? everyPursuitDay(days) ? 'Every evening' : `Every evening on ${pursuitDaysWords(days)}`
      : evening.paused_until !== undefined ? `Paused until ${yoursCalendarDate(evening.paused_until)}${evening.from > evening.paused_until ? `, then from ${yoursCalendarDate(evening.from)}` : ''}`
      : evening.last_on === today ? `Asked today · next from ${yoursCalendarDate(evening.from)}`
        : `${evening.from <= today ? 'This evening' : `From ${yoursCalendarDate(evening.from)}`}${since(evening.last_on, 'asked')}`]);
  const milestone = schedule.milestone;
  // 2026-12-16 (D-342 §84 slice 3) — what it waits for besides the day, as the morning reads it; with none, the day, and
  //   what the one after waits for: a season, or, from a server before 2026-12-24 (§101), a milestone the owner sets or
  //   takes. A wait this page does not know, from a newer server, is still a wait.
  if (milestone) rows.push(['Milestone idea', milestone.waits !== undefined ? (PURSUIT_MILESTONE_WAIT_WORDS[milestone.waits] as string | undefined) ?? 'Not yet'
    : `${milestone.once_moved ? 'Once you do it, or your progress or Where I am moves' : milestone.from <= today ? 'Can come now' : ''}`
      + `${milestone.from > today ? `${milestone.once_moved ? ', from ' : 'From '}${yoursCalendarDate(milestone.from)}` : ''}`
      + (milestone.then === 'set' ? ', then the next once you set or take a milestone' : ', then at most once a season')]);
  return rows;
};

/** 2026-12-07 (D-342 §42 slice 3; the owner: "do slice 3") — where a pursuit stands against its number by its date, in the
 *  numbers the morning reads (`YoursPursuitSchedule.pace`, the server's): "Far behind: 28 hours to go in 10 days, about 2.8
 *  a day; 0.2 a day so far". A number older than the owner's last sessions gives none, so the line asks for a new one. */
export const pursuitPaceWords = (pace: NonNullable<YoursPursuitSchedule['pace']>): string => {
  if (pace.state === 'not_current') return 'Update your progress to see it: the number on file is older than your last sessions';
  const left = pace.days_left === 1 ? 'by tomorrow' : pace.days_left <= 14 ? `in ${String(pace.days_left)} days` : `in ${goalTimeWords(pace.days_left / 7)}`;
  const line = `${String(pace.to_go ?? 0)} ${pace.unit} to go ${left}${pace.needed ? `, about ${String(pace.needed.value)} a ${pace.needed.per}` : ''}`
    + `${pace.so_far ? `; ${String(pace.so_far.value)} a ${pace.so_far.per} so far` : ''}`;
  const state = pace.state === 'on_track' ? 'On track' : pace.state === 'behind' ? 'Behind' : pace.state === 'far_behind' ? 'Far behind' : '';
  return state ? `${state}: ${line}` : line;
};

/** 2026-12-07 (D-342 §43; the owner: "go") — how a pursuit has gone, on its own page and for the owner alone: "15 sessions
 *  since Sep 1, 2026 · 4 in the last 2 weeks · 5 declined, 3 skipped". Its counts are the server's (`YoursPursuitOutline`). */
export const pursuitOutlineWords = (outline: YoursPursuitOutline): string => {
  const weeks = YOURS_PURSUIT_OUTLINE_RECENT_DAYS / 7;
  const done = outline.sessions > 0
    ? [`${String(outline.sessions)} ${outline.sessions === 1 ? 'session' : 'sessions'}${outline.since ? ` since ${yoursCalendarDate(outline.since)}` : ''}`,
      `${outline.recent > 0 ? String(outline.recent) : 'none'} in the last ${weeks === 1 ? 'week' : `${String(weeks)} weeks`}`]
    : ['No sessions yet'];
  const not = [...(outline.declined > 0 ? [`${String(outline.declined)} declined`] : []), ...(outline.skipped > 0 ? [`${String(outline.skipped)} skipped`] : [])];
  return [...done, ...(not.length > 0 ? [not.join(', ')] : [])].join(' · ');
};

const words = (value: unknown): string => typeof value === 'string' ? value.trim() : '';
const targetOn = (asset: Asset): string | null => { const on = asset.dates.target_on; return typeof on === 'string' && isAssetDate(on) ? on : null; };
const progressOf = (asset: Asset): AssetReading | null => asset.readings.progress ?? null;
/** 2026-12-02 (the owner: "go ahead with all those still open items") — the number a pursuit works toward, in the owner's
 *  words (`attributes.target`, "21.1 km"), and its number when it is in the progress's unit, as the form saves it. */
const targetWords = (asset: Asset): string => words(asset.attributes.target);
/** 2026-12-11 (D-342 §56) — and in the same unit spelt another way, as the server reads it: "21.1 km" against kilometres,
 *  "20 Units" against unit (`pursuitAmountIn`). Was: only a unit written the same. One in another size of its measure
 *  ("26.2 mi" against km, "30 h" against minutes) is shown as written: the owner's own numbers, not 42.164928 of them. */
const targetIn = (target: string, unit: string): number | undefined => {
  const words = target.trim();
  if (/^\d+(?:\.\d+)?$/u.test(words)) return Number(words);
  const amount = readPursuitAmount(words);
  return amount && pursuitAmountIn(1, amount.unit, unit) === 1 ? amount.value : undefined;
};
// Only totals in the reading's unit have a meaningful fraction. A best can
// improve in either direction, and a Body goal has its own progress words.
export const pursuitTotal = (asset: Asset) => {
  const reading = progressOf(asset);
  if (!reading || reading.value < 0 || pursuitTargetKind(asset.attributes) === 'best') return;
  const total = targetIn(targetWords(asset), reading.unit);
  if (total !== undefined && Number.isFinite(total) && total > 0)
    return { value: reading.value, total, unit: reading.unit };
};
/** §7 — each level by target date, a pursuit with none after those with one, then by name. */
const byTarget = (a: Asset, b: Asset): number => {
  const x = targetOn(a); const y = targetOn(b);
  if (x !== y) return x === null ? 1 : y === null ? -1 : x < y ? -1 : 1;
  return a.name.localeCompare(b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
};

export interface PursuitRow { asset: Asset; depth: number }
/** §7 — the active pursuits as a tree by parent. One whose parent is not an active pursuit
 * here (ended, not a pursuit, or not on file) is a root. Parents cannot form a loop on the
 * server; a loop that reached this list is still shown, from its first member by order. */
export const pursuitTree = (assets: readonly Asset[]): PursuitRow[] => {
  const active = assets.filter(asset => isPursuit(asset) && pursuitActive(asset)).sort(byTarget);
  const ids = new Set(active.map(asset => asset.id));
  const children = new Map<string, Asset[]>();
  for (const asset of active) if (asset.belongs_to && ids.has(asset.belongs_to)) {
    const siblings = children.get(asset.belongs_to); if (siblings) siblings.push(asset); else children.set(asset.belongs_to, [asset]);
  }
  const rows: PursuitRow[] = []; const seen = new Set<string>();
  const walk = (asset: Asset, depth: number) => {
    if (seen.has(asset.id)) return; seen.add(asset.id); rows.push({ asset, depth });
    for (const child of children.get(asset.id) ?? []) walk(child, depth + 1);
  };
  for (const asset of active) if (!asset.belongs_to || !ids.has(asset.belongs_to)) walk(asset, 0);
  for (const asset of active) walk(asset, 0);
  return rows;
};
/** Ended pursuits, the most recently ended first. */
export const endedPursuits = (assets: readonly Asset[]): Asset[] => {
  const endedAt = (asset: Asset) => asset.field_sources.status?.at ?? asset.updated_at;
  return assets.filter(asset => isPursuit(asset) && !pursuitActive(asset)).sort((a, b) => endedAt(b) - endedAt(a) || a.name.localeCompare(b.name));
};
/** The active pursuits that end with this one: its parts, as the server's retirement walks
 * them (a part whose retirement is `part`, and that part's own parts). */
export const pursuitPartsEnding = (asset: Asset, assets: readonly Asset[]): Asset[] => {
  const parts: Asset[] = []; const seen = new Set([asset.id]);
  const walk = (id: string) => {
    for (const child of assets) if (child.belongs_to === id && !seen.has(child.id) && pursuitActive(child) && child.retirement === 'part') {
      seen.add(child.id); parts.push(child); walk(child.id);
    }
  };
  walk(asset.id); return parts;
};
/** How it ended (ruling 8). A pursuit that ended because the one it was part of did keeps no
 * ending of its own; the server marks that write as the retirement's. */
export const pursuitEndingWords = (asset: Asset): string => {
  const ending = asset.attributes.ended_as;
  if (ending === 'reached' || ending === 'let_go') return PURSUIT_ENDING_WORDS[ending];
  return asset.field_sources.status?.ref.startsWith('retirement:') ? 'Ended with the pursuit it was part of' : 'Ended';
};
/** §7 — what a pursuit says, in the owner's words, with the field each fact is kept in. A
 * line on the Pursuits tab gives the horizon, where they are, progress and the target date;
 * its page gives why in place of progress, which its readings show with their history. A
 * fact not given is left out. */
export const pursuitFacts = (asset: Asset, place: 'line' | 'page' = 'line',
  /** D-339 slice 15 — a goal on a Body: where it stands, in place of a typed progress, on both. */
  goal?: BodyGoalProgress,
  /** 2026-11-30 — on its page, when it next comes up (`pursuitScheduleRows`), under How often. */
  schedule?: YoursPursuitSchedule,
  /** 2026-12-07 (D-342 §43) — on its page, how it has gone so far (`pursuitOutlineWords`). */
  outline?: YoursPursuitOutline, rhythms = false): Array<[label: string, value: string, path?: string]> => {
  const progress = place === 'line' && !goal ? progressOf(asset) : null; const target = targetOn(asset);
  const why = place === 'page' ? words(asset.attributes.why) : '';
  // 2026-12-02 — the number it works toward: "12 of 21.1 km" beside progress in its unit, else on its own.
  const toward = goal ? '' : targetWords(asset); const towardNumber = progress && toward ? targetIn(toward, progress.unit) : undefined;
  // 2026-12-11 (D-342 §56) — a best named as one ("Best 10.2 s; target 9.65 s"): "10.2 of 9.65 s" reads as a total. On its
  //   page, a target reached says so: the pursuit goes on until the owner ends it.
  const best = toward !== '' && pursuitTargetKind(asset.attributes) === 'best';
  const reached = place === 'page' && schedule?.target_reached === true && schedule.pursuit_id === asset.id;
  const progressWords = !progress ? '' : towardNumber === undefined ? `${progress.value} ${progress.unit}`
    : best ? `Best ${progress.value} ${progress.unit}; target ${towardNumber} ${progress.unit}` : `${progress.value} of ${towardNumber} ${progress.unit}`;
  return [
    ...(words(asset.attributes.horizon) ? [['Horizon', words(asset.attributes.horizon), 'attributes.horizon'] as [string, string, string]] : []),
    ...(why ? [['Why', why, 'attributes.why'] as [string, string, string]] : []),
    // 2026-12-08 (D-342 §48) — on its page, where the owner does it.
    ...(place === 'page' && pursuitPlace(asset) ? [['Where you do it', pursuitPlace(asset)!, 'anchors'] as [string, string, string]] : []),
    ...(words(asset.attributes.where_i_am) ? [['Where I am', words(asset.attributes.where_i_am), 'attributes.where_i_am'] as [string, string, string]] : []),
    ...(goal ? [['Goal', goalProgressWords(goal), 'settings.goal'] as [string, string, string]] : []),
    ...(progress ? [['Progress', progressWords, 'readings.progress'] as [string, string, string]] : []),
    ...(toward && towardNumber === undefined ? [['Target', `${toward}${best ? ', a best' : ''}${reached ? ' · reached' : ''}`, 'attributes.target'] as [string, string, string]] : []),
    ...(target ? [['Target date', yoursCalendarDate(target), 'dates.target_on'] as [string, string, string]] : []),
    // 2026-12-07 (D-342 §42 slice 3) — on its page, where it stands against its number by that date, as the morning reads it.
    //   No field of its own: it is worked out from the target, the date and the progress, each with its own source.
    ...(place === 'page' && schedule?.pace && schedule.pursuit_id === asset.id ? [['Pace', pursuitPaceWords(schedule.pace)] as [string, string]] : []),
    // 2026-12-07 (D-342 §43) — and how it has gone so far, counted from what its History is made of; no field of its own.
    ...(place === 'page' && outline && outline.pursuit_id === asset.id ? [['So far', pursuitOutlineWords(outline)] as [string, string]] : []),
    // 2026-11-30 — on its page, How often and what to expect of it; 2026-12-05, with its Days of week when not every day.
    //   2026-12-16 (D-342 §84) — and what brings its step sooner (`pursuitHowOftenLine`).
    // A milestone has a date, never steps of its own. Older servers keep their existing page.
    ...(place === 'page' && (!rhythms || asset.settings.milestone !== true)
      ? [['How often', pursuitHowOftenLine(asset, schedule, rhythms), 'settings.how_often'] as [string, string, string]] : []),
    ...(place === 'page' && schedule?.pursuit_id === asset.id ? pursuitScheduleRows(schedule, pursuitDays(asset.settings)) : []),
    // 2026-12-08 (D-342 §47) — on its page, after when it next comes up, its Milestone ideas when the owner turned them off.
    ...(place === 'page' && !pursuitMilestoneIdeas(asset.settings) ? [['Milestone ideas', 'Off: no milestone ideas for it', 'settings.milestone_ideas'] as [string, string, string]] : []),
  ];
};

/** What "Part of" offers: every active pursuit but this one and any under it, ended ones'
 * parts included (the server refuses a loop), indented by depth, and the current parent even
 * when it is not one of them. */
export const pursuitPartChoices = (own: Asset | undefined, pursuits: readonly Asset[], parentName?: string): Array<[string, string]> => {
  const below = new Set(own ? [own.id] : []);
  for (let grew = true; grew;) {
    grew = false;
    for (const asset of pursuits) if (asset.belongs_to && below.has(asset.belongs_to) && !below.has(asset.id)) { below.add(asset.id); grew = true; }
  }
  const choices: Array<[string, string]> = [['', 'Nothing: it stands on its own'],
    ...pursuitTree(pursuits).filter(row => !below.has(row.asset.id)).map(({ asset, depth }): [string, string] => [asset.id, `${'– '.repeat(depth)}${asset.name}`])];
  if (own?.belongs_to && !choices.some(([id]) => id === own.belongs_to)) choices.push([own.belongs_to, parentName ?? 'Its current parent']);
  return choices;
};

export interface PursuitDraft {
  name: string; horizon: string; why: string; where_i_am: string; progress: string; unit: string; target_on: string;
  /** 2026-12-02 — the number it works toward, in the progress's unit (`attributes.target`, saved as "21.1 km"). */
  target: string;
  /** 2026-12-11 (D-342 §56) — whether that number adds up or is one best effort (`attributes.target_kind`), a total when unset. */
  target_kind: PursuitTargetKind;
  part_of: string; private: boolean; household: boolean;
  /** D-343 slice 4 — "Ask me in the evening" (`settings.evening`): Close the day lists it. */
  evening: boolean;
  /** 2026-11-30 — How often (`settings.how_often`), weekly when unset; 2026-12-08 (D-342 §47), or Off. */
  how_often: PursuitHowOftenChoice;
  /** Only when this server offers the new question. */
  rhythm?: PursuitRhythm;
  /** 2026-12-08 (D-342 §47) — Milestone ideas (`settings.milestone_ideas`), on when unset. */
  milestone_ideas: boolean;
  /** 2026-12-08 (D-342 §48) — Where you do it: its place (`pursuitPlace`), in the owner's words. */
  place: string;
  /** 2026-12-05 — Days of week (`settings.days`), Monday first; all seven when unset. */
  days: PursuitDay[];
}
export const pursuitDraft = (own?: Asset, partOf = '', { rhythms, closeDayOn }: { rhythms?: boolean; closeDayOn?: boolean } = {}): PursuitDraft => {
  const progress = own ? progressOf(own) : null;
  return { name: own?.name ?? '', horizon: words(own?.attributes.horizon), why: words(own?.attributes.why), where_i_am: words(own?.attributes.where_i_am),
    progress: progress ? String(progress.value) : '', unit: progress?.unit ?? '', target_on: own ? targetOn(own) ?? '' : '',
    target: own ? ((target) => { const number = targetIn(target, progress?.unit ?? ''); return number !== undefined ? String(number) : target; })(targetWords(own)) : '',
    target_kind: pursuitTargetKind(own?.attributes),
    part_of: own ? own.belongs_to ?? '' : partOf, private: own?.settings.sensitive === true, household: own?.audience === 'household',
    evening: own ? own.settings.evening === true : closeDayOn === true,
    how_often: pursuitHowOften(own?.settings), days: [...pursuitDays(own?.settings)],
    ...(rhythms && own?.settings.milestone !== true ? { rhythm: own ? pursuitRhythm(own.settings) : PURSUIT_RHYTHM_NEW } : {}),
    milestone_ideas: pursuitMilestoneIdeas(own?.settings), place: own ? pursuitPlace(own) ?? '' : '' };
};
export class PursuitFieldError extends Error {
  constructor(readonly field: keyof PursuitDraft, message: string) { super(message); this.name = 'PursuitFieldError'; }
}
/** The form as a create's input (no `own`), or as an edit's whole patch for `changedAssetPatch`
 * to reduce to what changed. A cleared fact is sent as null only when it had a value, and a
 * progress the owner left as it was keeps its reading, time and all, so it is not a new one. */
export const pursuitPatch = (draft: PursuitDraft, own: Asset | undefined, now: number): AssetPatch => {
  const name = draft.name.trim();
  if (!name) throw new PursuitFieldError('name', 'Say what you are working toward.');
  if (name.length > 200) throw new PursuitFieldError('name', 'Keep it under 200 characters.');
  const amount = draft.progress.trim(); const unit = draft.unit.trim();
  if (amount && !Number.isFinite(Number(amount))) throw new PursuitFieldError('progress', 'Enter progress as a number, such as 12.');
  if (amount && !unit) throw new PursuitFieldError('unit', 'Say what the number counts, such as books.');
  // 2026-12-02 — a unit with no progress yet counts the target, when there is one.
  if (!amount && unit && !draft.target.trim()) throw new PursuitFieldError('progress', 'Enter a number for this unit, or clear the unit.');
  if (draft.target_on && !isAssetDate(draft.target_on)) throw new PursuitFieldError('target_on', 'Choose a date, or leave it empty.');
  // 2026-12-08 (D-342 §48) — where they do it, as a thing's place is kept.
  const placeWords = draft.place.trim();
  if ([...placeWords].length > PURSUIT_PLACE_MAX) throw new PursuitFieldError('place', `Keep it under ${String(PURSUIT_PLACE_MAX)} characters.`);
  // 2026-12-05 — at least one day; all seven is every day, saved as none.
  if (!draft.days.some((day) => (PURSUIT_DAYS as readonly string[]).includes(day))) throw new PursuitFieldError('days', 'Tick at least one day.');
  const days = PURSUIT_DAYS.filter((day) => draft.days.includes(day));
  // 2026-12-02 — a target is a number in the progress's unit; one the chat wrote in other words stays as it is until changed.
  const toward = draft.target.trim(); const shownToward = pursuitDraft(own).target;
  if (toward && toward !== shownToward && !Number.isFinite(Number(toward))) throw new PursuitFieldError('target', 'Enter the number you are working toward, such as 21.1.');
  if (toward && toward !== shownToward && !unit) throw new PursuitFieldError('unit', 'Say what the number counts, such as km.');
  const target = !toward ? null : toward === shownToward && own ? targetWords(own) : `${Number(toward)} ${unit}`;
  const prior = own ? progressOf(own) : null;
  const progress: AssetReading | null = !amount ? null : prior && prior.value === Number(amount) && prior.unit === unit ? prior
    : { value: Number(amount), unit, as_of: now, evidence: [] };
  const attributes = Object.fromEntries([...(['horizon', 'why', 'where_i_am'] as const).flatMap((key): Array<[string, string | null]> => {
    const value = draft[key].trim();
    return value ? [[key, value]] : own && own.attributes[key] != null ? [[key, null]] : [];
  }), ...(target ? [['target', target]] : own && own.attributes.target != null ? [['target', null]] : []) as Array<[string, string | null]>,
  // 2026-12-11 (D-342 §56) — a best is said so; a total, the default, is not, and one that was a best says so no more.
  ...(target && draft.target_kind === 'best' ? [['target_kind', 'best']] : own && own.attributes.target_kind != null ? [['target_kind', null]] : []) as Array<[string, string | null]>]);
  // A box the owner did not change is not sent: saving it would mark its value as typed.
  // Compare a new pursuit with what the server keeps when no evening box is sent.
  const shown = pursuitDraft(own, '', { rhythms: draft.rhythm !== undefined });
  const timing = draft.rhythm === undefined
    ? draft.how_often !== shown.how_often ? { how_often: draft.how_often } : {}
    : !own || draft.rhythm !== shown.rhythm ? pursuitRhythmSettings(draft.rhythm, own?.settings) : {};
  const settings: Asset['settings'] = { ...timing, ...(draft.private !== shown.private ? { sensitive: draft.private } : {}),
    ...(draft.evening !== shown.evening ? { evening: draft.evening } : {}),
    ...(days.join() !== shown.days.join() ? { days: everyPursuitDay(days) ? null : days } : {}),
    ...(draft.milestone_ideas !== shown.milestone_ideas ? { milestone_ideas: draft.milestone_ideas } : {}) };
  // Null clears an earlier choice on edit. A new pursuit has nothing to clear.
  if (!own && settings.every_time === null) delete settings.every_time;
  if (!own) return { name, ...(Object.keys(attributes).length ? { attributes } : {}), ...(draft.target_on ? { dates: { target_on: draft.target_on } } : {}),
    ...(progress ? { readings: { progress } } : {}), ...(draft.part_of ? { belongs_to: draft.part_of } : {}),
    ...(Object.keys(settings).length ? { settings } : {}),
    ...(placeWords ? { anchors: [{ kind: 'place', name: placeWords }] } : {}),
    ...(draft.household ? { audience: 'household' } : {}) };
  // A new place replaces its place and keeps its other anchors; none left removes it.
  const anchors: AssetAnchor[] | undefined = placeWords === shown.place ? undefined
    : [...(own.anchors ?? []).filter((anchor) => anchor.kind !== 'place'), ...(placeWords ? [{ kind: 'place' as const, name: placeWords }] : [])];
  return { name, attributes, dates: { target_on: draft.target_on || null }, readings: { progress }, belongs_to: draft.part_of || null,
    ...(anchors ? { anchors } : {}),
    ...(Object.keys(settings).length ? { settings } : {}),
    ...(draft.household !== shown.household ? { audience: draft.household ? 'household' : 'owner' } : {}) };
};

/** The form already compared settings as the owner saw them. A second field-by-field
 *  comparison can drop half a choice, e.g. Weekly stays Weekly when switching to Steadily. */
export const changedPursuitPatch = ({ settings, ...facts }: AssetPatch, own: Asset): AssetPatch =>
  ({ ...changedAssetPatch(facts, own), ...(settings ? { settings } : {}) });

/** 2026-12-27 — what Save in a pursuit's Edit form sends. A changed Progress goes with the one this form showed: another
 *  saved meanwhile (the evening's answer, an AI app) comes back as `meanwhile`, to say at the field, with nothing written.
 *  The next save puts the owner's in its place. */
export const pursuitSaver = (own: Asset) => {
  let shown = pursuitProgressShown(own.readings.progress);
  return async (patch: AssetPatch, change: (input: YoursCommand) => Promise<YoursCommandResult>): Promise<YoursCommandResult | { meanwhile: string }> => {
    if (!patch.readings) return change({ action: 'asset.update', id: own.id, patch });
    try { return await change({ action: 'asset.update', id: own.id, patch, expected_progress: shown }); }
    catch (error) {
      if (!(error instanceof RpcError) || error.code !== 'resource_changed') throw error;
      // A server from before this refuses every Progress sent from here, and says to reload, which does not help.
      if (error.details?.progress === undefined) throw new Error(NEWER_SERVER_COPY);
      shown = error.details.progress as PursuitProgressShown;
      const next = patch.readings.progress ? 'Save again to put yours in its place.' : 'Save again to clear it.';
      return { meanwhile: shown ? `Progress is now ${readingValueWords(shown.value, shown.unit)}, saved while this form was open. ${next}`
        : `Progress was cleared while this form was open. ${next}` };
    }
  };
};
