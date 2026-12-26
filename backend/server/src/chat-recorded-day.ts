/** 2026-12-24 (D-347 §18; the owner: "fix") — what the owner said on a day, once that day is recorded.
 *
 *  A close's record takes the day's words off the list of what waits to be written down (D-343 §10.47): the record holds
 *  what they did, and a request of that day must not ride into later evenings. But a messenger's one conversation is told
 *  more than the day: "the trip may cost 1,250 euros" at noon, "from now on, don't ask about the gym" in the reply itself.
 *  The note that closed the evening was what kept such words, and it kept the evening with them: Recued's own steps as the
 *  owner's rules, and facts the record already has, 1.8 to 4.8 KB an evening, for good.
 *
 *  So an evening writes no note of its day. Its words wait here instead, for one small call that reads them and nothing
 *  else, and keeps what still matters after that day (`runChatTurn`'s closing step), each line with the day it was said.
 *
 *  In memory, as the waiting list is, and nothing is lost with it: the conversation records its statements as taken only
 *  once these are read, so a restart before that hands them back to the list, and the next evening's record takes them. */
import { UNFOLDED_MESSAGE_BYTES, UNFOLDED_MESSAGE_LIMIT, type ActedOnStatement, type RollingBrief, type SaidStatement } from './chat-rolling-brief.js';

/** How many conversations' words wait at once; the least recently added go first. */
const CONVERSATIONS_MAX = 256;
/** How many turns try to read them. A model that cannot answer this can write no note either, and would be asked again
 *  after every message. */
const TURNS_MAX = 3;
const WORDS = new Map<string, { readonly said: readonly SaidStatement[]; readonly failed: number }>();

/** What was said on a recorded day and is not read yet, oldest first. */
export const wordsToRead = (session_id: string): readonly SaidStatement[] => WORDS.get(session_id)?.said ?? [];

/** Keep what a close's record took off the waiting list, for the reading. Within the list's own limits, the newest kept. */
export const keepWordsToRead = (session_id: string, said: readonly SaidStatement[]): void => {
  const words = [...wordsToRead(session_id), ...said.filter(({ text }) => text.trim().length > 0)].slice(-UNFOLDED_MESSAGE_LIMIT);
  while (words.length > 1 && words.reduce((bytes, { text }) => bytes + text.length, 0) > UNFOLDED_MESSAGE_BYTES) words.shift();
  WORDS.delete(session_id);
  if (words.length === 0) return;
  WORDS.set(session_id, { said: words, failed: 0 });
  for (const oldest of WORDS.keys()) { if (WORDS.size <= CONVERSATIONS_MAX) break; WORDS.delete(oldest); }
};

/** They are read: whatever of them matters is in the note. */
export const clearWordsToRead = (session_id: string): void => { WORDS.delete(session_id); };
/** A turn could not read them: they wait for the next, unless this was the last to try. Whether they still wait. */
export const wordsNotRead = (session_id: string): boolean => {
  const words = WORDS.get(session_id);
  if (words === undefined || words.failed + 1 >= TURNS_MAX) { WORDS.delete(session_id); return false; }
  WORDS.set(session_id, { ...words, failed: words.failed + 1 });
  return true;
};
export const __clearWordsToRead = (): void => { WORDS.clear(); };

/** 2026-12-25 (D-347 §19) — whether a message that was acted on tells a day: its turn recorded one, or holds the record for
 *  their yes. A note written while it waits (the morning after) has it read as a day's words too: read as a request's, a
 *  "Ran 5 km" beside it would be kept for good. */
export const tellsADay = ({ actions }: Pick<ActedOnStatement, 'actions'>): boolean =>
  actions.some(({ words }) => /^episode\.record\b/u.test(words));

/** ⚠ Model-facing — see `chat-prompt-optimization-log.md` (2026-12-24, D-347 §18). Without its sentence on what they
 *  asked for, 13 of 20 days' requests ("Please move the plumber's call to Friday") were kept for good; with it, none. */
export const RECORDED_DAY_INSTRUCTION =
  'The user told you how a day of theirs went, and that day is now recorded: the record keeps what they did, skipped and '
  + 'put off, and you can read it whenever you need it. `pending_user_statements` is what they said on that day, oldest '
  + 'first.\n\n'
  + 'Some of it may matter after that day: a wish or a rule for the days to come, or an amount, a date or a name they gave '
  + 'for something still ahead. Copy each such thing into `keep`, in their own words, digits and all. What only tells how '
  + 'the day went is in the record: leave it out. What they asked you for that day (a change, a task, a reminder, a '
  + 'question) you did or answered then: leave that out too, its dates and names with it. `carried_forward` is what you '
  + 'kept before: do not repeat it. Most days leave nothing, and then `keep` is empty.\n\n'
  + 'Emit ONLY the JSON object, no prose around it.';

/** The reading's packet. ⛔ Its fields are the note's own names on purpose: those the PII egress aliases
 *  (`ROLLING_BRIEF_ALIASED_FIELDS`), an enumeration a new name would go out raw of. */
export const buildRecordedDayPrompt = (input: { readonly said: readonly string[]; readonly kept: readonly string[] }): string =>
  JSON.stringify({
    pending_user_statements: input.said,
    ...(input.kept.length > 0 ? { carried_forward: { constraints: input.kept } } : {}),
    emit: { keep: 'string[] — what still matters after that day, in the user\'s own words; empty when nothing does' },
  });

/** The fields of a small reading's reply, parsed or as text. 2026-12-25 (D-347 §19) — also where the model wrapped them in
 *  the packet's own `emit`, as it does for a note (`parseBrief`): 16 of 140 such replies, right in all else. */
export const emittedFields = (raw: unknown, names: string): Record<string, unknown> | null => {
  let value = raw;
  if (typeof value === 'string') { try { value = JSON.parse(value); } catch { return null; } }
  if (value === null || typeof value !== 'object') return null;
  const fields = value as Record<string, unknown>;
  const emit = fields['emit'];
  return !(names in fields) && emit !== null && typeof emit === 'object' ? emit as Record<string, unknown> : fields;
};
/** The lines of one such field; `null` for one that holds anything else. */
export const linesOf = (value: unknown): string[] | null =>
  !Array.isArray(value) || value.some((line) => typeof line !== 'string') ? null
    : (value as string[]).map((line) => line.trim()).filter((line) => line.length > 0);
/** What the reading kept; `null` for a reply that is not one. */
export const parseRecordedDay = (raw: unknown): string[] | null => linesOf(emittedFields(raw, 'keep')?.['keep']);

const SAID_ON = / \(said on [^()]+\)$/u;
const plain = (text: string): string => text.replace(SAID_ON, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** A line with the day it was said. "Lunch at Mam's tomorrow" is kept for good, and means nothing without it; and of two
 *  lines that disagree, a budget and a new one, it tells the later. The day of the message the line is in; else the last. */
const saidOn = (line: string, said: readonly SaidStatement[], zone: string): string => {
  const { at } = said.find(({ text }) => plain(text).includes(plain(line))) ?? said.at(-1) ?? {};
  return at === undefined ? line : `${line} (said on ${new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short',
    year: 'numeric', timeZone: zone }).format(at).replace(',', '')})`;
};

/** The lines a list does not have yet, told by their words alone. */
export const newLines = (has: readonly string[], lines: readonly string[]): string[] => {
  const known = new Set(has.map(plain));
  return lines.filter((line) => { const key = plain(line); if (known.has(key)) return false; known.add(key); return true; });
};

/** What a conversation with no note yet is about, once such words are all it keeps: a note needs its `intent`. */
export const RECORDED_DAY_INTENT = 'Keep in mind what they said on earlier days';

/** The note with what the reading kept: theirs for good, as anything they state (`constraints`), and nothing else of it
 *  changed. `null` when there is nothing to save. */
export const noteWithRecordedDay = (note: RollingBrief | null, keep: readonly string[], said: readonly SaidStatement[], zone: string): RollingBrief | null => {
  const added = newLines(note?.constraints ?? [], keep).map((line) => saidOn(line, said, zone));
  if (added.length === 0) return null;
  return note === null ? { intent: RECORDED_DAY_INTENT, constraints: added, pending: [], findings: [], completed: [] }
    : { ...note, constraints: [...note.constraints, ...added] };
};
