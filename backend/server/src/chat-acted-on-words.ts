/** 2026-12-25 (D-347 §19; the owner: "go ahead") — what else the owner said in a message whose request was acted on.
 *
 *  A chat's note was given every waiting message of theirs as bare words, and took a finished request for a wish nobody
 *  had served yet (`ACTED_ON_BRIEF_GUIDANCE`). Told what came of each, it could leave the requests out, but then it left out
 *  what the same messages said beside them too: "We can spend 600 euros on the whole trip", "I'm in Cork from the 11th".
 *  Every wording of the note's own instruction gave up the one for the other: it writes a note of what was looked up, and
 *  weighs these messages beside it.
 *
 *  So the note writes nothing of such a message, and one small call beside it reads those messages and nothing else, as one
 *  reads a recorded day's words (`chat-recorded-day.ts`): what still holds after them goes into the note for good, each line
 *  with the day it was said, and what they asked for that nothing came of yet stays to do. Both are saved together
 *  (`runRollingBrief`), so no turn in between is without them; not read, the messages stay on the list for the next note. */
import type { ChatPriorToolCall } from '@recued/contracts';

import { emittedFields, linesOf, newLines, noteWithRecordedDay } from './chat-recorded-day.js';
import type { RollingBrief, SaidStatement } from './chat-rolling-brief.js';

/** A message that was acted on, as the main packet gives it: what was done for it, and what came of that. */
export interface ActedOnWords { readonly said: string; readonly at?: number;
  readonly actions?: ReadonlyArray<{ readonly action: string; readonly outcome: string }>;
  /** 2026-12-25 (D-347 §20) — and what they were answered (`answersForNote`). */
  readonly reply_given?: string }

/** ⚠ Model-facing — see `chat-prompt-optimization-log.md` (2026-12-25, D-347 §19). How they want it done stays too: a
 *  reading told only of rules, limits and facts dropped "polite, under 150 words, don't mention the rent" with the letter in
 *  11 of 24 notes, and the next change to it is made without them. Without the sentence on their no, a mail they had refused
 *  to send stood as still to do in 7 of 8 readings. 2026-12-25 (D-347 §20) — and the answer they got: of a message that asks
 *  for two things, one done and one answered in words ("Add a task to call Tom. And what's on tomorrow?"), the second stood
 *  as still to do in 30 of 30. */
export const ACTED_ON_WORDS_INSTRUCTION =
  'The user asked you for things, and you acted on them. `acted_on_user_statements` is what they said, each with what was '
  + 'done for it (`actions`) and how that ended (`outcome`), and the answer they got (`reply_given`).\n\n'
  + 'Copy into `keep`, in their own words, digits and all, everything in it that still counts once that is done: a rule or a '
  + 'wish for later, a limit or a budget, how they want it done or what to keep out of it (they may ask for more of it), '
  + 'where they will be, a fact about them or someone they know. Go through each message sentence by sentence. It is kept '
  + 'for good, so copy it even where an `action` holds it too. Leave out the request itself, with its dates and names, and '
  + 'what they told you only to have it done ("I paid the rent, tick that off"). So of "Add a task to call Bo on Friday. Bo '
  + 'hates mornings." keep "Bo hates mornings."; of "My flight is at 7 on the 3rd, book me a taxi to the airport" keep "My '
  + 'flight is at 7 on the 3rd"; of "Find me a hotel in Cork, no more than 90 a night, not by the station" keep "no more '
  + 'than 90 a night, not by the station"; of "Add a task to buy milk by Friday" nothing.\n\n'
  + 'Into `open` goes what they asked for that still has to be done: what no `action` did and `reply_given` does not answer, '
  + 'or what an `outcome` says failed or was not asked yet. What the owner said no to is settled, as is what was done, was '
  + 'answered or waits for their yes: never put that there. Mostly nothing is left, and then `open` is empty.\n\n'
  + 'Emit ONLY the JSON object, no prose around it.';

/** The reading's packet. ⛔ Its field is the note's own on purpose: one the PII egress aliases
 *  (`ROLLING_BRIEF_ALIASED_FIELDS`), an enumeration a new name would go out raw of.
 *
 *  2026-12-25 (D-347 §20) — and what the turn recalled goes along, as in the note's own call: once a recall's result is in a
 *  turn the egress refuses any packet without it, so the reading of such a turn never went out (5 of 38 live notes). */
export const buildActedOnWordsPrompt = (acted: readonly ActedOnWords[], recalled: readonly ChatPriorToolCall[] = []): string =>
  JSON.stringify({
    acted_on_user_statements: acted.map(({ said, actions, reply_given }) => ({ said, ...(actions !== undefined ? { actions } : {}),
      ...(reply_given !== undefined ? { reply_given } : {}) })),
    ...(recalled.length > 0 ? { recall_context: recalled } : {}),
    emit: {
      keep: 'string[] — what they said beside what they asked for, in their own words; empty when there is nothing',
      open: 'string[] — what they asked for that is still to do; empty when nothing is',
    },
  });

/** What the reading found: what is kept for good, and what is still to do. */
export interface ActedOnReading { readonly keep: readonly string[]; readonly open: readonly string[] }
/** `null` for a reply that is not one. */
export const parseActedOnWords = (raw: unknown): ActedOnReading | null => {
  const fields = emittedFields(raw, 'keep');
  const keep = linesOf(fields?.['keep']);
  const open = fields?.['open'] === undefined ? [] : linesOf(fields['open']);
  return keep === null || open === null ? null : { keep, open };
};

/** The note with what the reading found: theirs for good (`constraints`), and what is still to do (`pending`). */
export const noteWithActedOnWords = (note: RollingBrief, read: ActedOnReading, said: readonly SaidStatement[], zone: string): RollingBrief => {
  const kept = noteWithRecordedDay(note, read.keep, said, zone) ?? note;
  const open = newLines(kept.pending, read.open);
  return open.length === 0 ? kept : { ...kept, pending: [...kept.pending, ...open] };
};

const WORDS = new Intl.Segmenter(undefined, { granularity: 'word' });
const wordsOf = (text: string): readonly string[] =>
  [...WORDS.segment(text.toLowerCase())].filter(({ isWordLike }) => isWordLike === true).map(({ segment }) => segment);
/** How much of a line's words the text with the most of them has. */
const shareOf = (line: readonly string[], texts: readonly string[]): number =>
  Math.max(0, ...texts.map((text) => { const has = new Set(wordsOf(text)); return line.filter((word) => has.has(word)).length / line.length; }));
/** The rules a note's own call wrote, less those it took from a message that was acted on, or from what was done for it. It is
 *  told to write none, and yet copied the request of the very turn it closes, which it is also given as `user_request`:
 *  "Water the plants on Sunday 3 January", the task made a moment before (2 of 24 live chats). What else such a message says
 *  is the reading's to keep, so a line goes when at least half its words are found there, and no message that still waits
 *  (`open`) has as many of them. */
export const withoutActedOnLines = (lines: readonly string[], acted: readonly ActedOnWords[], open: readonly string[]): string[] => {
  const done = acted.map(({ said, actions }) => [said, ...(actions ?? []).map(({ action }) => action)].join('\n'));
  return lines.filter((line) => {
    const words = wordsOf(line); const from = words.length === 0 ? 0 : shareOf(words, done);
    return from < 0.5 || from <= shareOf(words, open);
  });
};
