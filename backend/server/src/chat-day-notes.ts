/** 2026-12-24 (D-347 §17; the owner: "go with your recommendations") — what "Your day" keeps, by its day.
 *
 *  "Your day" (`APP_DAY_SESSION_ID`) is the app's one conversation for the morning's notice and the evening's close. What a
 *  turn there leaves for the next (its note, `chat-rolling-brief.ts`; results kept raw, `chat-turn-carry.ts`; the owner's
 *  words no note has taken yet) is about a day, and nothing ended it: in case 1's three recorded years the note grew from
 *  2.2 to 13.1 KB, all of it days long recorded, and the evening of 29 December 2029 still opened with "Record the day in one
 *  episode.record call with day 2027-01-16".
 *
 *  So here each belongs to its day, and once that day, or a later one, is recorded, a turn about a day after it opens
 *  without it. As a close's record already ends what was asked on its days (D-343 §10.47). What stays:
 *  - today's, for tonight's close, and a close's own for the rest of its turns, one after midnight too;
 *  - a day's that was never recorded, until a later one is;
 *  - everything, for a turn that carries an earlier one on after a held call was answered: it opens with that one's work.
 *
 *  ⛔ "Your day" only. A messenger's one conversation holds more than days (a trip's budget, a rule the owner set), and its
 *  note does not say which part is which. */
import { addDays, assetDateAt } from '@recued/contracts';
import type { ClosingStatements } from './chat-closing-day.js';
import { APP_DAY_SESSION_ID } from './chat-notices.js';
import { parseStoredCarry } from './chat-turn-carry.js';
import type { ChatStore } from './storage/chat-store.js';

/** How far on from a kept day a record is looked for: past it (two months with nothing recorded), what was kept stays. */
export const DAY_NOTES_LOOK_ON_DAYS = 62;

/** The turn a conversation's notes are read and saved for. */
export interface DayNotesTurn {
  /** The close it is, or carries on (`closingStatementsOf`): it is about that close's days when it ends them (`said_until`),
   *  and otherwise about today. */
  readonly closing?: Pick<ClosingStatements, 'quote' | 'said_until'>;
  /** It carries an earlier turn on, after the owner answered a call that one held. */
  readonly carries_on?: boolean;
  readonly now: number;
  readonly time_zone: string;
  /** Whether a day has a record of the owner's (`ClosingRecords.recorded`). */
  readonly recorded: (day: string) => boolean;
}

type Kept = 'getRollingBriefEnabled' | 'readSessionBrief' | 'writeSessionBrief' | 'readSessionCarry' | 'writeSessionCarry' | 'deleteSessionCarry';
export interface ChatNotes extends Pick<ChatStore, Kept> {
  /** Whether what was said at `at` (ms) is of a day that is over: "Your day" only. */
  readonly overAt?: (at: number) => boolean;
}

const dayIn = (json: string): string | undefined => {
  try {
    const { day } = JSON.parse(json) as { day?: unknown };
    return typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(day) ? day : undefined;
  } catch { return undefined; }
};

/** Which days are over for a turn: a day that is recorded, or that a later one recorded before the turn's own ends. */
const daysOf = (turn: DayNotesTurn) => {
  const dayAt = (at: number): string => assetDateAt(at, turn.time_zone);
  const today = dayAt(turn.now);
  const { from, to } = turn.closing?.said_until !== undefined ? turn.closing.quote : { from: today, to: today };
  const seen = new Map<string, boolean>();
  const recorded = (day: string): boolean => {
    const known = seen.get(day);
    if (known !== undefined) return known;
    // A read that fails ends nothing: the note stays, as before.
    let made = false;
    try { made = turn.recorded(day); } catch { made = false; }
    seen.set(day, made);
    return made;
  };
  /** Whether `day` is over for this turn: it, or a day between it and the turn's first, is recorded. */
  const over = (day: string): boolean => {
    if (turn.carries_on === true) return false;
    let each: string | null = day;
    for (let n = 0; each !== null && each < from && n <= DAY_NOTES_LOOK_ON_DAYS; n += 1) {
      if (recorded(each)) return true;
      each = addDays(each, 1);
    }
    return false;
  };
  return { dayAt, over, to };
};

/** 2026-12-24 (D-347 §18) — whether what was said at `at` (ms) is of a day over since, in any conversation: an evening leaves
 *  its day's figures out of the note, so a restart does not hand them back as missing (`restoreUnfoldedUserMessages`). */
export const saidOnOverDay = (turn: Omit<DayNotesTurn, 'closing' | 'carries_on'>): (at: number) => boolean => {
  const { dayAt, over } = daysOf(turn);
  return (at) => over(dayAt(at));
};

/** A conversation's notes as `turn` reads and saves them: the chat store's own, and in "Your day" by their day. A note is
 *  saved with its day (`day`, beside the note's own fields: no reader of a note takes it for one of them); one saved before
 *  this, or by an answer given without a model, is of the day it was saved on. */
export const chatNotesOf = (store: ChatStore, session_id: string, turn: DayNotesTurn): ChatNotes => {
  if (session_id !== APP_DAY_SESSION_ID) return store;
  const { dayAt, over, to } = daysOf(turn);
  /** The day of the note this turn opened with: what it saves is of that day still, when that is the later one (a morning's
   *  note, and yesterday closed after it). */
  let opened: string | undefined;
  return {
    getRollingBriefEnabled: () => store.getRollingBriefEnabled(),
    readSessionBrief: async (sid) => {
      const json = await store.readSessionBrief(sid);
      if (json === null) return null;
      const saved = store.sessionBriefSavedAt?.(sid) ?? null;
      const day = dayIn(json) ?? (saved === null ? undefined : dayAt(saved));
      if (day !== undefined && over(day)) { store.deleteSessionBrief(sid); opened = undefined; return null; }
      opened = day;
      return json;
    },
    writeSessionBrief: async (sid, json, now) => {
      const day = opened !== undefined && opened > to ? opened : to;
      await store.writeSessionBrief(sid, JSON.stringify({ ...(JSON.parse(json) as Record<string, unknown>), day }), now);
      opened = day;
    },
    ...(store.readSessionCarry && store.writeSessionCarry && store.deleteSessionCarry ? {
      readSessionCarry: async (sid: string): Promise<string | null> => {
        const json = await store.readSessionCarry!(sid);
        if (json === null) return null;
        let calls: ReturnType<typeof parseStoredCarry>;
        try { calls = parseStoredCarry(JSON.parse(json)); } catch { return json; }
        const kept = calls.filter((call) => !over(dayAt(call.completed_at)));
        if (kept.length === calls.length) return json;
        try {
          if (kept.length > 0) await store.writeSessionCarry!(sid, JSON.stringify(kept));
          else store.deleteSessionCarry!(sid);
        } catch { /* read without them all the same: the next turn leaves them out again */ }
        return kept.length > 0 ? JSON.stringify(kept) : null;
      },
      writeSessionCarry: (sid: string, json: string, now?: number) => store.writeSessionCarry!(sid, json, now),
      deleteSessionCarry: (sid: string) => { store.deleteSessionCarry!(sid); },
    } : {}),
    overAt: (at) => over(dayAt(at)),
  };
};
