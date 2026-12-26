/** 2026-11-30 — which pursuit, if any, the morning suggestions look at for a milestone: an exam or graded test, a
 *  race or event to enter, a performance, a class at the next level.
 *
 *  The owner: "about the milestone, I think its good to have but the problem is I am afraid it will keep repeating
 *  or happen too frequently". The suggestions' run opens fresh every morning (D-340 §8) and keeps no memory of what
 *  it said, so "suggest it once" cannot be the model's to keep: a pursuit sitting at 100 lessons would be offered
 *  the same exam every morning. The host decides instead, and the model is told to suggest a milestone only for the
 *  pursuit it marks (`review_milestone`). Then: *"for piano, or long term ones, once a season or even a year at most
 *  makes more sense, for shorter goals, usually the dont have milestones or user will shedule on their own"*. So:
 *  - only a long-term pursuit: one with no target date, or one more than {@link MILESTONE_LONG_TERM_DAYS} days away.
 *    A goal due sooner is its own milestone, and its owner schedules what leads to it. Its horizon is the owner's free
 *    text, which nothing reads as logic (D-342 ruling 6), so the target date decides;
 *  - one pursuit at most once a season ({@link MILESTONE_REVIEW_PURSUIT_DAYS} days), and again only once its progress
 *    or Where I am has moved since it was last offered, or the owner has done it since (a session recorded done, or a
 *    progress entered). 2026-12-01: progress moves only when the owner gives a new number (D-342 rulings 3 and 12), so
 *    a pursuit they record sessions of and never restate ("did my piano practice", all year) had its one idea and none
 *    after;
 *  - only a pursuit whose progress has been on file a season ({@link MILESTONE_REVIEW_MIN_HISTORY_DAYS} days): a
 *    milestone is judged from how far, and how fast, the owner has come;
 *  - at most one pursuit in any {@link MILESTONE_REVIEW_ANY_DAYS} days, so several long ones spread out.
 *  Offered, it counts as reviewed whether or not a milestone fitted: the cap holds whatever the model said.
 *  {@link milestoneDue} says when a pursuit may next be offered; the pursuit's page reads it too.
 *  2026-12-16 (D-342 §84 slice 3; the owner: "wait until a few weeks of sessions are in, or unless user set it manually")
 *  — six recorded years gave an idea on the first Saturday, a week after the wedding was set, again after one not taken
 *  ("the May date has passed"), and Christmas ideas once Christmas was on the path: none now while a milestone is ahead
 *  on its path; the first once its sessions fall in three different weeks or a milestone is on its path; the next only
 *  once the owner set or took a milestone since the last idea; none on a break ({@link MilestoneFacts}).
 *  2026-12-24 (D-342 §101; the owner: "go with your recommendations") — an idea not taken is a "not now": the next comes a
 *  season on all the same, a different one ({@link PursuitMilestoneReviews.lastIdea}). Waiting for one set or taken since,
 *  a pursuit whose idea got no answer had its last: case 1's two wishes had none in all of 2029. */
import type Database from 'better-sqlite3';
import type { Asset, AssetReading, PursuitMilestoneWait } from '@recued/contracts';
import type { WorkEntityStore } from '../storage/work-entity-store.js';
import { lineNamesPursuit } from './pursuit-steps.js';

const DAY = 86_400_000;
/** The least time between two milestone reviews of one pursuit, whose progress must also have moved between them: a
 *  season (the owner: "once a season or even a year at most"). */
export const MILESTONE_REVIEW_PURSUIT_DAYS = 91;
/** The least time between any two milestone reviews: at most one pursuit a month. */
export const MILESTONE_REVIEW_ANY_DAYS = 30;
/** How long a pursuit's progress must have been on file before it is offered: a season. 2026-12-06 (D-342 §40): no longer
 *  read; a pursuit's first review comes {@link MILESTONE_FIRST_REVIEW_DAYS} after it was made. */
export const MILESTONE_REVIEW_MIN_HISTORY_DAYS = 91;
/** 2026-12-06 (D-342 §40; the owner, of a teen with no start of their own: "the first one comes from model") — how old a
 *  pursuit is before its first milestone review: a week, not a season of progress. */
export const MILESTONE_FIRST_REVIEW_DAYS = 7;
/** A pursuit whose target date is nearer than this is short: never offered. */
export const MILESTONE_LONG_TERM_DAYS = 365;
/** A review stays on its pursuit this long, so every read of the run that took it marks the same one. */
export const MILESTONE_REVIEW_HOLD_MS = 60 * 60_000;
/** The most of an idea kept (`milestoneIdeaIn`). */
export const MILESTONE_IDEA_MAX_CHARS = 160;

/** 2026-12-02 (the owner: "yes go ahead", of the year time-lapse's findings) — the milestone idea a morning gave the
 *  pursuit it offered for a review, so its next review can give a different one. The year gave the piano "Look into a
 *  Grade 2 piano exam" at all four of its reviews, a season apart: a run opens fresh (D-340 §8) and keeps nothing it
 *  said. The line suggests looking into something, as the request asks, and names the pursuit (or is the only one that
 *  suggests anything to look into); kept is what it suggests, before its time and its reasons ("Look into a Grade 2
 *  piano exam"), so the day's details do not ride on to a morning a season later. */
export const milestoneIdeaIn = (text: string, name: string): string | undefined => {
  // Live (2026-12-02): "Consider looking into a Grade 2 piano exam …" and "Piano: 100 lessons in … — look into booking a
  //   Grade 2 exam for late summer": the phrase anywhere in the line, what it suggests after it.
  const LOOK = /\blook(?:ing)? into\s+/iu;
  const lines = text.split('\n').map((line) => line.trim().replace(/^[-•*]\s*/u, '')).filter((line) => LOOK.test(line));
  const line = lines.find((each) => lineNamesPursuit(each, name)) ?? (lines.length === 1 ? lines[0] : undefined);
  if (line === undefined) return undefined;
  const after = line.slice(line.search(LOOK)).replace(LOOK, '');
  const what = after.split(/: | — | – | - |; |, as |, because | at \d{1,2}[:.]\d{2}\b/u)[0]!.trim().replace(/[.,;:]+$/u, '');
  return what.length > 0 ? `Look into ${what}`.slice(0, MILESTONE_IDEA_MAX_CHARS) : undefined;
};

/** A pursuit the suggestions read: what its progress and Where I am say (`signature`), since when its progress has
 *  been on file (`since`, ms), its target date (`target_at`, ms), if it has one, and when the owner last did it
 *  (`last_done`, ms: `pursuitLastDone`), if ever. */
export interface MilestoneCandidate extends MilestoneFacts {
  readonly id: string;
  readonly signature: string;
  readonly since: number;
  readonly target_at?: number;
  readonly last_done?: number;
}
/** 2026-12-16 (D-342 §84 slice 3) — what a pursuit's next milestone idea waits for (`pursuitMilestoneFacts`): the different
 *  weeks its sessions on record fall in (`session_weeks`, `pursuitSessionWeeks`), whether a milestone is still ahead on
 *  its path (`milestone_ahead`), when the newest milestone on its path was made (`milestone_set_at`, ms, ended or not),
 *  when its last idea was given (`last_idea_at`, ms, {@link PursuitMilestoneReviews.lastIdea}), and whether it is on a
 *  break (`on_break`, `stepAfterBreak`). */
export interface MilestoneFacts {
  readonly session_weeks: number;
  readonly milestone_ahead?: boolean;
  readonly milestone_set_at?: number;
  readonly last_idea_at?: number;
  readonly on_break?: boolean;
}
/** The different weeks of sessions a pursuit's first milestone idea waits for. */
export const MILESTONE_FIRST_IDEA_WEEKS = 3;
/** A pursuit's last milestone review: when, and what its progress and Where I am said then. */
export interface MilestoneReview { readonly reviewed_at: number; readonly signature: string }
/** When a pursuit may next be offered for a milestone review (`at`, ms), and whether its progress or Where I am must move,
 *  or the owner do it, first (`once_moved`). 2026-12-16 (D-342 §84 slice 3) — and what else it waits for (`waits`). */
export interface MilestoneDue { readonly at: number; readonly once_moved: boolean; readonly waits?: PursuitMilestoneWait }

/** 2026-11-30 (the owner: "100 lessons in two years would be nice") — a pursuit's first progress on file, the oldest of
 *  its history; none when it has no progress. */
export const pursuitFirstProgress = (work: Pick<WorkEntityStore, 'assetReadingHistory'>, asset: Asset): AssetReading | undefined =>
  asset.readings.progress ? work.assetReadingHistory(asset.id, 'progress', 10_000).at(-1) ?? asset.readings.progress : undefined;
/** What a pursuit's progress and Where I am say: its milestone review is due again only once this has moved. */
const progressSignature = (asset: Asset): string | undefined => {
  const progress = asset.readings.progress; const where = asset.attributes.where_i_am;
  return progress || (typeof where === 'string' && where.trim()) ? JSON.stringify([progress?.value ?? null, progress?.unit ?? null,
    typeof where === 'string' ? where.trim() : null]) : undefined;
};
/** A pursuit as its milestone review reads it, its progress on file since `since` (ms) and last done at `last_done`
 *  (ms), if ever; none for one with neither a progress nor a Where I am, which has nothing to judge a milestone from. */
export const milestoneCandidate = (asset: Asset, since: number, dayMs: (day: string) => number | undefined,
  last_done: number | undefined, facts: MilestoneFacts): MilestoneCandidate | undefined => {
  // 2026-12-06 (D-342 §40) — one with neither a progress nor a Where I am is offered too: the teen who has not started is
  //   the one a first idea is for. Its signature is then empty. 2026-12-16 (§84 slice 3) — once its sessions fall in three
  //   weeks or a milestone is on its path (`milestoneDue`): a week after it was made, the model had nothing to go on.
  const signature = progressSignature(asset) ?? '';
  const target = asset.dates.target_on; const target_at = typeof target === 'string' ? dayMs(target) : undefined;
  return { ...facts, id: asset.id, signature, since, ...(target_at !== undefined ? { target_at } : {}), ...(last_done !== undefined ? { last_done } : {}) };
};
/** 2026-11-30 — when a pursuit may next be offered for a milestone review: a season after its progress went on file and
 *  after its own last review, and a month after any pursuit's last (`newest`, ms); with the same progress and Where I am
 *  as at its last review, only once they move or the owner does it (2026-12-01). `null` for one never offered: its target
 *  date then within a year. */
export const milestoneDue = (candidate: MilestoneCandidate, last: MilestoneReview | undefined, newest: number | undefined): MilestoneDue | null => {
  // 2026-12-06 (the owner: "yes go ahead", to ideas from the model; D-342 §40) — the first a week after the pursuit was made,
  //   then once a season, whether or not anything moved: the model is given its last idea, what was done and the path, and a
  //   stuck pursuit's one idea and silence after it was the gap.
  const at = Math.max(candidate.since + MILESTONE_FIRST_REVIEW_DAYS * DAY,
    last !== undefined ? last.reviewed_at + MILESTONE_REVIEW_PURSUIT_DAYS * DAY : -Infinity,
    newest !== undefined ? newest + MILESTONE_REVIEW_ANY_DAYS * DAY : -Infinity);
  if (candidate.target_at !== undefined && candidate.target_at - at < MILESTONE_LONG_TERM_DAYS * DAY) return null;
  // 2026-12-16 (D-342 §84 slice 3) — none over a milestone on its path; the first after a few weeks of sessions or a
  //   milestone on it; none on a break. 2026-12-24 (§101) — the next a season after the last (`at`), taken or not: was once
  //   the owner set or took one since it (`set`).
  const waits: PursuitMilestoneWait | undefined = candidate.milestone_ahead === true ? 'milestone'
    : candidate.last_idea_at === undefined && candidate.milestone_set_at === undefined
      && candidate.session_weeks < MILESTONE_FIRST_IDEA_WEEKS ? 'sessions' : undefined;
  const also = waits ?? (candidate.on_break === true ? 'break' : undefined);
  return { at, once_moved: false, ...(also !== undefined ? { waits: also } : {}) };
};

/** 2026-12-16 (D-342 §84 slice 3) — a kept idea without its day: the day was the model's, never the owner's, and a review
 *  given it said "the May date has passed" (year 6 c28) of an idea the owner never took. The request asks for "look into
 *  <the milestone> by <its day>", so the last "by" before a day goes, with what follows it ("… by 25 December, free after
 *  the party"); an idea with no day ("by ear", "by May's recital") stands. */
const IDEA_DAY = new RegExp(String.raw`^(.*\S)\s+by\s+(?:(?:the|a|an|early|mid|late|next|this|end|start|beginning|of|new)[\s-]+){0,5}`
  + String.raw`(?:\d|(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|`
  + String.raw`sept?|oct|nov|dec|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tues?|wed|thu(?:rs?)?|fri|sat|sun|spring|summer|`
  + String.raw`autumn|fall|winter|christmas|easter|weekend|week|month|year)(?=$|[\s,.;:!?)\u2013\u2014-]))`, 'isu');
export const milestoneIdeaWithoutDay = (idea: string): string => IDEA_DAY.exec(idea)?.[1]?.replace(/[\s,;:.\u2013\u2014-]+$/u, '') ?? idea;

export interface PursuitMilestoneReviews {
  /** The pursuit to offer for a milestone review now, if any, recorded as reviewed at `at`. */
  take(candidates: readonly MilestoneCandidate[], at: number): string | undefined;
  /** Each pursuit's last review (`last`), and when the latest of all of them was (`newest`, ms). */
  reviews(): { last(id: string): MilestoneReview | undefined; readonly newest?: number };
  /** 2026-12-02 — the idea the suggestions gave the pursuit a review taken between `from` and `to` (ms) offered, kept
   *  as its last (`milestoneIdeaIn`); none when no review was taken then, or no line gives one. */
  said(text: string, nameOf: (id: string) => string | undefined, from: number, to: number): { readonly id: string; readonly idea: string } | undefined;
  /** The last idea a review of the pursuit gave, and when that review was taken (ms). */
  lastIdea(id: string): { readonly idea: string; readonly said_at: number } | undefined;
}

export const createPursuitMilestoneReviews = (db: Database.Database): PursuitMilestoneReviews => {
  db.exec(`CREATE TABLE IF NOT EXISTS pursuit_milestone_reviews (
    asset_id TEXT PRIMARY KEY, reviewed_at INTEGER NOT NULL, signature TEXT NOT NULL)`);
  const all = db.prepare('SELECT asset_id, reviewed_at, signature FROM pursuit_milestone_reviews');
  const save = db.prepare(`INSERT INTO pursuit_milestone_reviews (asset_id, reviewed_at, signature) VALUES (?, ?, ?)
    ON CONFLICT(asset_id) DO UPDATE SET reviewed_at=excluded.reviewed_at, signature=excluded.signature`);
  db.exec('CREATE TABLE IF NOT EXISTS pursuit_milestone_ideas (asset_id TEXT PRIMARY KEY, idea TEXT NOT NULL, said_at INTEGER NOT NULL)');
  const reviewedIn = db.prepare('SELECT asset_id, reviewed_at FROM pursuit_milestone_reviews WHERE reviewed_at BETWEEN ? AND ? ORDER BY reviewed_at DESC LIMIT 1');
  const keepIdea = db.prepare(`INSERT INTO pursuit_milestone_ideas (asset_id, idea, said_at) VALUES (?, ?, ?)
    ON CONFLICT(asset_id) DO UPDATE SET idea=excluded.idea, said_at=excluded.said_at`);
  const oneIdea = db.prepare('SELECT idea, said_at FROM pursuit_milestone_ideas WHERE asset_id=?');
  const read = () => {
    const rows = new Map((all.all() as Array<{ asset_id: string; reviewed_at: number; signature: string }>).map((row) => [row.asset_id, row]));
    const newest = [...rows.values()].reduce<{ asset_id: string; reviewed_at: number } | undefined>(
      (latest, row) => (latest === undefined || row.reviewed_at > latest.reviewed_at ? row : latest), undefined);
    return { rows, newest };
  };
  return {
    take: (candidates, at) => db.transaction((): string | undefined => {
      const { rows: reviews, newest } = read();
      // The run that took a review reads again: the same pursuit, while it is still one of them.
      if (newest !== undefined && at - newest.reviewed_at < MILESTONE_REVIEW_HOLD_MS) {
        return candidates.some((candidate) => candidate.id === newest.asset_id) ? newest.asset_id : undefined;
      }
      const due = candidates.filter((candidate) => {
        const next = milestoneDue(candidate, reviews.get(candidate.id), newest?.reviewed_at);
        // Its target date is read from now too: a long-term pursuit can become a short one.
        return next !== null && !next.once_moved && next.waits === undefined && at >= next.at
          && !(candidate.target_at !== undefined && candidate.target_at - at < MILESTONE_LONG_TERM_DAYS * DAY);
      });
      // Never offered first, the longest followed among them; then the one offered longest ago.
      const chosen = due.sort((a, b) => (reviews.get(a.id)?.reviewed_at ?? -Infinity) - (reviews.get(b.id)?.reviewed_at ?? -Infinity)
        || a.since - b.since || a.id.localeCompare(b.id))[0];
      if (chosen === undefined) return undefined;
      save.run(chosen.id, at, chosen.signature);
      return chosen.id;
    })(),
    reviews: () => {
      const { rows, newest } = read();
      return { last: (id: string) => rows.get(id), ...(newest !== undefined ? { newest: newest.reviewed_at } : {}) };
    },
    said: (text, nameOf, from, to) => {
      const review = reviewedIn.get(from, to) as { asset_id: string; reviewed_at: number } | undefined;
      if (review === undefined) return undefined;
      const name = nameOf(review.asset_id);
      const idea = name === undefined ? undefined : milestoneIdeaIn(text, name);
      if (idea === undefined) return undefined;
      keepIdea.run(review.asset_id, idea, review.reviewed_at);
      return { id: review.asset_id, idea };
    },
    lastIdea: (id) => oneIdea.get(id) as { idea: string; said_at: number } | undefined,
  };
};
