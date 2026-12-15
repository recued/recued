import { TIER1_CLASSIFICATIONS, addDays, zonedWallClockToEpochMs } from '@recued/contracts';
import type { StatementMark } from './chat-rolling-brief.js';
/** D-343 slice 3 (§3.3, rulings 5, 6 and 12) — the closing instructions. The owner closes a day by
 *  replying to their Agenda (D-338) or their daily stream (D-340), or to their evening notice (slice 4),
 *  quoting it. That turn
 *  carries how to close the day the notice is about, which may be days ago (ruling 5): record what
 *  they report in one `episode.record` call for that day (ruling 18), tick off what has its own
 *  done, ask once about each item they left out (ruling 6; ruling 24: then record, leaving out what
 *  they still did not mention), and say what was recorded.
 *
 *  ⛔ ONLY ON THE TURN THAT QUOTES ONE. In the system prompt it would ride every turn of every
 *  conversation for a ritual many owners never use; here it rides the reply that closes a day and
 *  costs nothing otherwise (ruling 3). The notice's title says which day: the host reads it on the
 *  turn's clock, so the model is given the date rather than left to work out a year.
 *  ⚠ Model-facing — `chat-prompt-optimization-log.md`. */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** The notices a day is closed from, as their first line names them: the Agenda, the evening notice,
 *  and since D-340 slice 2 the daily and weekly streams (ruling 12: "Your day", "Your week"). */
const TITLE = /^(?:Agenda|Close the day|Your day|Your week) · (.+)$/u;
/** A day as their titles write it (`Intl` en-GB: "Thu 6 Nov"; September is "Sept" in newer ICU). */
const DAY_NAME = /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat) (\d{1,2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)$/u;

const pad = (value: number): string => String(value).padStart(2, '0');

/** The JSON object a quoted reply leads the model's message with (`{"reply_to": …, "message": …}`).
 *  A file's marker may follow it, so it is read up to its own closing brace. */
const leadingObject = (text: string): Record<string, unknown> | undefined => {
  if (!text.startsWith('{')) return undefined;
  let depth = 0; let quoted = false; let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) { if (escaped) escaped = false; else if (ch === '\\') escaped = true; else if (ch === '"') quoted = false; continue; }
    if (ch === '"') quoted = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}' && (depth -= 1) === 0) {
      try { const value: unknown = JSON.parse(text.slice(0, i + 1)); return value !== null && typeof value === 'object' ? value as Record<string, unknown> : undefined; }
      catch { return undefined; }
    }
  }
  return undefined;
};

/** A day named as the notices name it ("Thu 6 Nov"): the one, in today's year or either beside it,
 *  that falls on its weekday. A date moves a weekday or two a year, so at most one does;
 *  `undefined` for a name no day fits. */
const dayNamed = (name: string, today: string): string | undefined => {
  const parts = DAY_NAME.exec(name.trim());
  if (parts === null) return undefined;
  const month = MONTHS.indexOf(parts[3]!.slice(0, 3)) + 1; const date = Number(parts[2]);
  const year = Number(today.slice(0, 4));
  return [year - 1, year, year + 1].map((y) => `${y}-${pad(month)}-${pad(date)}`).find((day) => {
    const time = Date.parse(`${day}T00:00:00Z`);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === day && WEEKDAYS[new Date(time).getUTCDay()] === parts[1];
  });
};

/** `Re:` as mail clients write it (English, German, Nordic, Dutch, Portuguese; a count like `Re[2]:`). */
const REPLY_PREFIX = /^\s*(?:re|aw|sv|antw|res)\s*(?:\[\d+\])?\s*:\s*/iu;

/** The notice an email reply answers, read off its subject ("Re: Your day · Fri 13 Nov [#ask-…]"):
 *  the title of an Agenda, an evening notice or a stream, as `quotedClosingDay` reads it, or
 *  `undefined`. Only a reply counts: a subject with no reply prefix is the owner writing to
 *  themselves, not answering a notice. A repeat's "Repeat:" and a reminder ask's tag are dropped. */
export const repliedClosingTitle = (subject: string): string | undefined => {
  let rest = subject; let replied = false;
  while (REPLY_PREFIX.test(rest)) { rest = rest.replace(REPLY_PREFIX, ''); replied = true; }
  if (!replied) return undefined;
  const title = rest.replace(/^Repeat:\s*/u, '').replace(/\s*\[#ask-[^\]\s]+\]\s*$/u, '').trim();
  return TITLE.test(title) ? title : undefined;
};

/** A quoted notice a day is closed from: its title, and the days it is about. D-340 slice 3 —
 *  `reminders`: a daily stream that carried reminders, which the owner answers separately. */
export interface ClosingQuote { readonly title: string; readonly from: string; readonly to: string; readonly reminders?: true }
/** D-343 slice 4 — the evening notice ("Close the day · …"), which also asks about the pursuits the
 *  owner marked "Ask me in the evening"; the Agenda does not. */
export const isEveningNotice = (quote: ClosingQuote): boolean => quote.title.startsWith('Close the day · ');

/** The Agenda or evening notice a turn's message quotes, with its days on the turn's clock
 *  (`today`); `undefined` when the message quotes no such notice. */
export const quotedClosingDay = (userMessage: string, today: string): ClosingQuote | undefined => {
  const quote = leadingObject(userMessage)?.reply_to;
  if (quote === null || typeof quote !== 'object' || (quote as { role?: unknown }).role !== 'notice') return undefined;
  const text = (quote as { text?: unknown }).text;
  if (typeof text !== 'string') return undefined;
  const title = text.split('\n', 1)[0]!.trim();
  const named = TITLE.exec(title);
  if (named === null) return undefined;
  const [first, last = first] = named[1]!.split(' to ');
  const from = dayNamed(first!, today); const to = dayNamed(last!, today);
  // D-340 slice 3 — the stream's "Reminders" heading, a line of its own: an item's line has its time.
  const reminders = text.split('\n').slice(1).some((line) => line.trim() === 'Reminders');
  return from !== undefined && to !== undefined && from <= to ? { title, from, to, ...(reminders ? { reminders: true as const } : {}) } : undefined;
};

/** An item on the quoted day's agenda, as the note lists it: what the owner saw it called, and the
 *  ref a record cites it by. */
export interface ClosingItem {
  readonly title: string; readonly ref: { readonly collection: string; readonly id: string; readonly field?: string };
  /** D-343 (2026-11-15) — already recorded for the day, from any conversation, as done or skipped. */
  readonly recorded?: 'done' | 'skipped';
  /** 2026-11-30 — a pursuit's progress and Where I am as they stand, so a new best is seen as one
   *  ("Long run, 15 km!" past 13 km). */
  readonly progress?: string;
  /** 2026-12-02 (the year time-lapse) — a pursuit's target date, come by the close's day: the close asks how it went. */
  readonly past_date?: string;
  /** 2026-12-02 — a pursuit with a number it works toward (`attributes.target`, in its `progress`): a number the owner says
   *  that reaches it is asked about as reaching the pursuit. */
  readonly has_target?: true;
  /** 2026-12-07 (D-343 §10.43) — an open task listed for a record to cite (`cite_tasks`): the day it is due, as
   *  YYYY-MM-DD; none for a task with no date. */
  readonly due?: string;
  /** 2026-12-13 (D-342 §77) — a pursuit the close listed that ended while it was open, and how (`keptClosingItems`). */
  readonly ended?: 'reached' | 'let_go';
}
/** D-343 (2026-11-15) — a record already kept for the day that cites none of its items ("Went for a
 *  walk"), from any conversation. */
export interface RecordedLine { readonly title: string; readonly outcome: 'done' | 'skipped' }
/** A day's items as a closing note lists them: each item, and what was already recorded without one.
 *  2026-11-30 — `cite_only`: the owner's other pursuits, not asked about in the evening, listed so a
 *  record about one cites it (a pursuit the chat had just made, "Meditate ten minutes a day", was recorded
 *  with no item every evening of the season drive).
 *  2026-12-07 (D-343 §10.43) — `cite_tasks`: the owner's open tasks that are not the day's, not asked about either, so a
 *  record of one they did on a day it was not due cites it, and its record as done ticks it off. */
export type ClosingDay = readonly ClosingItem[] & { readonly recorded_other?: readonly RecordedLine[]; readonly cite_only?: readonly ClosingItem[];
  readonly cite_tasks?: readonly ClosingItem[] };
/** The most pursuits a note lists beside the day's items. */
const CITE_ONLY_MAX = 12;
/** 2026-12-07 (D-343 §10.43) — the most open tasks a note lists beside the day's items (`cite_tasks`). */
export const CITE_TASKS_MAX = 12;

/** D-343 (2026-11-15) — a day's items with what is already recorded for it, whichever conversation
 *  recorded it (two channels closing one day): an item a record cites is marked, and a record that
 *  cites no item is listed beside them. */
export const withRecorded = (items: readonly ClosingItem[],
  recorded: ReadonlyArray<{ title: string; outcome: 'done' | 'skipped'; ref?: { collection: string; id: string; field?: string };
    /** 2026-11-30 — the pursuit the record served beside its item: that pursuit is recorded too. */
    pursuit?: { collection: string; id: string } }>): ClosingDay => {
  const key = (ref: { collection: string; id: string; field?: string }): string => JSON.stringify([ref.collection, ref.id, ref.field ?? null]);
  const byItem = new Map<string, 'done' | 'skipped'>();
  const other: RecordedLine[] = [];
  const cite = (items as ClosingDay).cite_only ?? [];
  const tasks = (items as ClosingDay).cite_tasks ?? [];
  const known = new Set([...items, ...cite, ...tasks].map(item => key(item.ref)));
  for (const record of recorded) {
    const refs = [record.ref, record.pursuit].filter((ref): ref is NonNullable<typeof ref> => ref !== undefined && known.has(key(ref)));
    for (const ref of refs) if (!byItem.has(key(ref)) || record.outcome === 'done') byItem.set(key(ref), record.outcome);
    if (refs.length === 0) other.push({ title: record.title, outcome: record.outcome });
  }
  const mark = (item: ClosingItem): ClosingItem => byItem.has(key(item.ref)) ? { ...item, recorded: byItem.get(key(item.ref))! } : item;
  const marked = items.map(mark);
  return Object.assign(marked, { ...(other.length > 0 ? { recorded_other: other } : {}), ...(cite.length > 0 ? { cite_only: cite.map(mark) } : {}),
    ...(tasks.length > 0 ? { cite_tasks: tasks.map(mark) } : {}) });
};
/** At most `CLOSING_ITEMS_MAX` items, keeping what is recorded with no item. */
const capItems = (items: readonly ClosingItem[] | undefined): ClosingDay | undefined => {
  if (items === undefined) return undefined;
  const other = (items as ClosingDay).recorded_other;
  const cite = (items as ClosingDay).cite_only;
  const tasks = (items as ClosingDay).cite_tasks;
  const capped = items.slice(0, CLOSING_ITEMS_MAX);
  return Object.assign(capped, { ...(other !== undefined && other.length > 0 ? { recorded_other: other } : {}),
    ...(cite !== undefined && cite.length > 0 ? { cite_only: cite.slice(0, CITE_ONLY_MAX) } : {}),
    ...(tasks !== undefined && tasks.length > 0 ? { cite_tasks: tasks.slice(0, CITE_TASKS_MAX) } : {}) });
};
/** 2026-12-13 (D-342 §77; the owner: "do #3") — a close's items as a note after its first lists them again (the answer to
 *  what it asked, the turn carrying on after a yes): the ones its first turn listed (`kept`), in that order and under those
 *  names, each with its details as they stand (`fresh`, the day read again): a pursuit's progress once its update's yes
 *  made it, a task's day once it moved. A pursuit ended since stays, marked ended (`endings`, by its id), with nothing it
 *  was working toward: the read lists only the pursuits still worked toward. An item the read no longer lists, and not
 *  ended, stays as it was. What is recorded is marked after this (`withRecorded`), against these items. Kept as first
 *  read, the §75 season W's evening answer, after the yes to the half marathon's 15 km and the yes to letting Spanish go,
 *  listed the half marathon at 12 km and Spanish as still worked toward. */
export const keptClosingItems = (kept: readonly ClosingItem[], fresh: readonly ClosingItem[],
  endings: ReadonlyMap<string, 'reached' | 'let_go'>): ClosingDay => {
  const key = (ref: ClosingItem['ref']): string => JSON.stringify([ref.collection, ref.id, ref.field ?? null]);
  const standing = new Map<string, ClosingItem>();
  for (const item of [...fresh, ...((fresh as ClosingDay).cite_only ?? []), ...((fresh as ClosingDay).cite_tasks ?? [])]) {
    if (!standing.has(key(item.ref))) standing.set(key(item.ref), item);
  }
  const current = (item: ClosingItem): ClosingItem => {
    const found = standing.get(key(item.ref));
    if (found !== undefined) {
      const { title: _title, ref: _ref, recorded: _recorded, ended: _ended, ...details } = found;
      return { title: item.title, ref: item.ref, ...details };
    }
    const ended = item.ref.collection === 'asset' && item.ref.field === undefined ? endings.get(item.ref.id) : undefined;
    if (ended !== undefined) return { title: item.title, ref: item.ref, ended };
    const { recorded: _recorded, ...rest } = item;
    return rest;
  };
  const cite = (kept as ClosingDay).cite_only ?? [];
  const tasks = (kept as ClosingDay).cite_tasks ?? [];
  return Object.assign(kept.map(current), { ...(cite.length > 0 ? { cite_only: cite.map(current) } : {}),
    ...(tasks.length > 0 ? { cite_tasks: tasks.map(current) } : {}) });
};
/** 2026-12-02 — whether a close's items hold a pursuit with a target number. */
const anyTarget = (items: readonly ClosingItem[] | undefined): boolean => targetsOf(items).length > 0;
/** 2026-12-04 — the pursuits of a close's items a number they say can reach, by the name their line has: the step that
 *  asks whether one is reached names them. Told "a pursuit's target", the year's pilot asked it of the half marathon after
 *  a 21.1 km long run, its race still to come, its line naming the date and its own record (prefetched) the number. */
const targetsOf = (items: readonly ClosingItem[] | undefined): string[] => items === undefined ? []
  : [...new Set([...items, ...((items as ClosingDay).cite_only ?? [])].filter(item => item.has_target === true).map(item => item.title))];
/** Names as a sentence lists them: "A", "A or B", "A, B or C". */
const eitherOf = (names: readonly string[]): string => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} or ${names.at(-1)!}`;
/** 2026-12-02 — whether a close's items hold a pursuit whose target date has come. */
const anyPastDate = (items: readonly ClosingItem[] | undefined): boolean => items !== undefined && items.some(item => item.past_date !== undefined);
const anyRecorded = (items: readonly ClosingItem[] | undefined): boolean =>
  items !== undefined && (items.some(item => item.recorded !== undefined) || ((items as ClosingDay).recorded_other?.length ?? 0) > 0
    || [...((items as ClosingDay).cite_only ?? []), ...((items as ClosingDay).cite_tasks ?? [])].some(item => item.recorded !== undefined));
/** The most items a note lists; the Agenda shows at most a dozen a day. */
export const CLOSING_ITEMS_MAX = 20;

/** How each closing note opens: the note rides on the end of the model's copy of the owner's message,
 *  and `withoutClosingNotes` finds it by these, so the two cannot drift apart. */
const CLOSING_NOTE_OPENINGS = {
  reply: '\n[This replies to their notice “',
  followUp: '\n[This may answer what you asked about their notice “',
  proposed: '\n[The record of their notice “',
  continued: '\n[Carrying on the close of their notice “',
  recorded: '\n[The close of their notice “',
  maybe: '\n[If this tells you how the day of their notice “',
} as const;

/** The owner's message without Recued's closing note on its end: what they said, as the waiting
 *  statements keep it (`appendUnfoldedUserMessage`). 2026-11-30 (the season drive) — kept with the
 *  note, a day's "which is not recorded yet … Close it now" rode into every later turn of "Your day"
 *  as something the owner had said, and the chat asked again about days long recorded (day 12 asked
 *  about Tuesday 1 December). A message without one is returned as it is. */
export const withoutClosingNotes = (message: string): string => {
  let at = -1;
  for (const opening of Object.values(CLOSING_NOTE_OPENINGS)) at = Math.max(at, message.lastIndexOf(opening));
  return at >= 0 && message.endsWith(']') ? message.slice(0, at) : message;
};

/** How to close the day, or days, a quoted notice is about: a line for the model's copy of the
 *  message, as the email door's note is (`mailChatMailNote`). Given the day's items, it lists each
 *  with its ref, so the model cites them and sees what was left out without reading the day
 *  itself; without them, it reads the day first. `endsDay`: a close that ends its days (§10.47), whose last step asks
 *  for what was left undone (§10.48). */
export const closingDayNote = (quote: ClosingQuote, items?: readonly ClosingItem[], endsDay = false): string => {
  const one = quote.from === quote.to;
  const days = one ? quote.from : `${quote.from} to ${quote.to}`;
  const listed = items !== undefined && items.length > 0;
  return `${CLOSING_NOTE_OPENINGS.reply}${quote.title}”, about ${days}.`
    + (listed ? ` ${itemList(items)}\n` : ' ')
    + citeBlock(items)
    + `If the message tells you how ${one ? 'that day' : 'those days'} went, close ${one ? 'it' : 'each'}:\n`
    + numbered([
      ...(listed ? [] : [`Read ${one ? 'the day' : 'each day'} with situation.query (time ${one ? quote.from : 'that day'}) for each item's ref.`]),
      ...closingSteps(quote, listed, true, anyRecorded(items), anyPastDate(items), targetsOf(items), endsDay),
    ])
    + ']';
};

/** D-343 (the owner, 2026-11-14: "it can ask about the missing pieces first, then propose the
 *  approval all together") — the turn after the one that asked about what they left out. Their
 *  answer quotes no notice, so it carries the notice and its items again. */
export const closingFollowUpNote = (quote: ClosingQuote, items?: readonly ClosingItem[], proposed = false, endsDay = false): string => {
  const one = quote.from === quote.to;
  const listed = items !== undefined && items.length > 0;
  const days = one ? quote.from : `${quote.from} to ${quote.to}`;
  // D-343 — the record is proposed and waits for their yes: a change to it is the whole day again,
  // which replaces the one waiting. Without the items here, a changed record lost its refs (live).
  if (proposed) {
    return `${CLOSING_NOTE_OPENINGS.proposed}${quote.title}”, about ${days}, waits for their approval. If this changes what to record, `
      + `propose the whole day again in one episode.record call${one ? ` with day ${quote.from}` : ' per day'}: it replaces the one waiting.`
      + (listed ? ` ${itemList(items)}\n` : ' ')
      + citeBlock(items)
      // 2026-11-30 — a day proposed again keeps the pursuit each item served.
      + 'Each item done or skipped, in their words, with its ref and, for one that served a pursuit, that pursuit\'s ref as `pursuit`; '
      // 2026-12-13 (D-342 §78) — never one of their other pursuits, though what they said of one is recorded, as the
      //   record step says.
      + 'anything else they did, with no item; a pursuit among the items they said nothing of in `left_out`, by its ref (their '
      + 'other pursuits were not asked about and never go in it, though what they said of one is still recorded, citing it); '
      // 2026-12-04 — and something done on another day, kept on it again.
      + 'something they did on another day, with that day as its record\'s `day`. '
      + 'That call also ticks off each task recorded as done: do not call work.update for it.]';
  }
  return `${CLOSING_NOTE_OPENINGS.followUp}${quote.title}”, about ${days}, `
    + 'which is not recorded yet.'
    + (listed ? ` ${itemList(items)}\n` : ' ')
    + citeBlock(items)
    // D-343 ruling 24 — asked once, it closes now; an item still not mentioned is left out.
    + `Close ${one ? 'it' : 'each day'} now:\n`
    + `${numbered(closingSteps(quote, listed, false, anyRecorded(items), anyPastDate(items), targetsOf(items), endsDay))}]`;
};

/** 2026-12-02 (the owner: "go ahead with 1 and 2") — a close with a pursuit's target, once its day is recorded: the turns
 *  after the record's yes (the one carrying on, the owner's answer to whether they reached it, the one after an ending's
 *  yes) carried no note, the close being over. Live, one recorded the day again (1 of 6), and one never made the progress
 *  update it had been told to make after the record (1 of 3). `owner`: a turn the owner's own message opened. A turn
 *  that carries on after an approval is told to end a pursuit only once they said so: told there to end one when they
 *  say they reached it, the model ended it unasked in such a turn (live, 4 of 17), the owner not having answered yet. */
export const closingRecordedNote = (quote: ClosingQuote, owner: boolean,
  { target = true, sentBack = [] }: { readonly target?: boolean; readonly sentBack?: readonly ClosingSentBack[] } = {}): string => {
  const one = quote.from === quote.to;
  return `${CLOSING_NOTE_OPENINGS.recorded}${quote.title}”, about ${one ? quote.from : `${quote.from} to ${quote.to}`}, is recorded: `
    + `do not record ${one ? 'that day' : 'those days'} again${owner ? ', only something new they tell you of it' : ''}.`
    + sentBackSentence(sentBack)
    // 2026-12-11 (D-342 §56 slice 2; the owner: "reaching the goal does not mean that the pursuit is stopped, and user may
    //   want to keep the pursuit even after the goal is reached, such as long term habits") — ended only once they are done
    //   with it: was "When they say they reached what a pursuit was working toward, end it".
    + (!target ? ']' : owner ? ' When they say they are done with a pursuit they reached, end it with work.update and `ended_as` '
      + '(`reached`), sent alone; reaching its target alone does not end it.]' : ' End a pursuit only once they have said they are done with it.]');
};

/** 2026-12-05 (the owner: "do the still open items") — the answer to a reply to the morning's notice that asked about the
 *  day and changed nothing (`tentative`): its items' refs, for a record the answer may bring, and nothing more. The
 *  closing-day drive's "I didn't call the plumber, leave it out." came with no note, so its record cited no task and
 *  ticked none off, unless the model read the day again first (HEAD right 1 of 3). Not the close's steps: a reply to the
 *  morning's notice is most often a plan, and told to close the day the chat asked at 9:00 whether the plumber call had
 *  happened (2026-11-15). One day's notice only. */
export const closingTentativeNote = (quote: ClosingQuote, items: readonly ClosingItem[] | undefined): string =>
  items === undefined || items.length === 0 || quote.from !== quote.to ? ''
    : `${CLOSING_NOTE_OPENINGS.maybe}${quote.title}” went (${quote.from}), and you record it: one episode.record call with day `
      + `${quote.from}, each item done or skipped in their words with its ref, anything else they did as a record of its own with no item, `
      + `nothing for one they said to leave out; that call also ticks off each task recorded as done. ${itemList(items)}]`;
/** Whether a turn changed something (a write, held or made): a reply to the morning's notice that did was a plan. */
const changedSomething = (toolNames: readonly string[]): boolean => toolNames.some((name) => name !== 'episode.record'
  && (TIER1_CLASSIFICATIONS as Readonly<Record<string, string>>)[name] === 'write');

/** 2026-12-04 (the owner: "fix the remaining case") — a pursuit's update a close's turn sent back as not asked yet (D-337
 *  slice K: another write of the turn already waited for the owner), kept until a later call makes it. The turn carrying on
 *  after the owner's answer reads only the calls they answered: told in general to make it ("If a pursuit's progress they
 *  gave is not updated yet … update it now"), the model asked whether the pursuit was reached instead, and the number the
 *  owner gave was never kept (live, 1 of 8). Named by its call, it is made as it was. */
export interface ClosingSentBack { readonly tool_name: string; readonly args: Readonly<Record<string, unknown>> }
/** 2026-12-05 (the owner: "do the still open items") — and a pursuit's ending sent back, named on its condition: whether the
 *  owner said so is the conversation's, which the close cannot read. The six-week year's pilot: on the owner's "Yes, that
 *  was the whole course", the turn called the progress, the ending and the record in one round; the progress went to the
 *  owner, the ending and the record were sent back (an ending goes alone, §10.32). The turn after the progress's yes made
 *  the record, and the one after the record's yes told the owner "the Learn Spanish pursuit is now marked as reached", with
 *  nothing ending it (1 of 1). Its card is still the owner's yes. */
const sentBackSentence = (sentBack: readonly ClosingSentBack[]): string => {
  const changes = sentBack.filter((call) => call.args.ended_as === undefined);
  const endings = sentBack.filter((call) => call.args.ended_as !== undefined);
  return (changes.length === 0 ? ''
    : ` ${changes.length === 1 ? 'This change was' : 'These changes were'} sent back as not asked yet and not made since: `
      + `${changes.map((call) => `${call.tool_name} ${JSON.stringify(call.args)}`).join('; ')}. Make ${changes.length === 1 ? 'it' : 'them'} now, `
      + `as ${changes.length === 1 ? 'it was' : 'they were'}.`)
    + endings.map((call) => ` This ending was sent back as not asked yet and not made since: ${call.tool_name} ${JSON.stringify(call.args)}. `
      + `If they said ${call.args.ended_as === 'let_go' ? 'they are letting it go' : 'they are done with it, having reached it'}, propose it now, as it was, sent alone; `
      + 'if they did not, leave it.').join('');
};
/** A pursuit's change a close keeps when it is sent back: its update (readings, attributes), or (2026-12-05) its ending, by
 *  its id and `ended_as` alone (an ending goes alone: its handler refuses another field beside it). */
const pursuitChange = (call: { readonly tool_name: string; readonly args: unknown }): Readonly<Record<string, unknown>> | undefined => {
  const { args } = call;
  if (call.tool_name !== 'work.update' || args === null || typeof args !== 'object' || Array.isArray(args)) return undefined;
  const fields = args as Record<string, unknown>;
  if (fields.kind !== 'asset' || typeof fields.id !== 'string') return undefined;
  if (fields.ended_as === 'reached' || fields.ended_as === 'let_go') return { kind: 'asset', id: fields.id, ended_as: fields.ended_as };
  return fields.ended_as === undefined && (fields.readings !== undefined || fields.attributes !== undefined) ? fields : undefined;
};
/** Does a later call make a sent-back one: the same thing, and every field the sent-back one changed. */
const makes = (later: Readonly<Record<string, unknown>>, sent: ClosingSentBack): boolean => later.id === sent.args.id
  && Object.keys(sent.args).every((field) => field === 'kind' || field === 'id' || later[field] !== undefined);

/** D-343 (2026-12-02, the year time-lapse) — the turn that carries on after the owner answered a write the close held
 *  (`held_results`): the close's steps again, as the turn it continues had them (`first`: that turn was the reply to
 *  the notice, so the question about what they left out was never asked). Without them, 2 evenings of 52 whose first
 *  call was the progress update alone, held for the owner's yes, ended "Day recorded." with nothing recorded.
 *  2026-12-13 (D-342 §75) — but the reply can hold a write and ask in the same answer: then the question was asked, and
 *  a yes to the write is no answer to it (`CONTINUED_NOT_AN_ANSWER`). */
export const closingContinuedNote = (quote: ClosingQuote, items: readonly ClosingItem[] | undefined, first: boolean,
  sentBack: readonly ClosingSentBack[] = [], endsDay = false): string => {
  const one = quote.from === quote.to;
  const listed = items !== undefined && items.length > 0;
  const days = one ? quote.from : `${quote.from} to ${quote.to}`;
  return `${CLOSING_NOTE_OPENINGS.continued}${quote.title}”, about ${days}: it is not recorded yet, and what they said of it is above.`
    // 2026-12-04 — and a pursuit's update the close sent back, by its call.
    + sentBackSentence(sentBack)
    + (listed ? ` ${itemList(items)}\n` : ' ')
    + citeBlock(items)
    + `Carry on closing ${one ? 'it' : 'each day'}:\n`
    + `${numbered(closingSteps(quote, listed, first, anyRecorded(items), anyPastDate(items), targetsOf(items), endsDay, true))}]`;
};

/** 2026-12-02 — the tools a turn's calls proposed or ran, for `end`: a call sent back proposed nothing. Live, the record
 *  the model made beside the progress update came back "Not asked: an earlier call in this turn (work.update) is waiting
 *  for the user's approval", counted as proposed all the same, and the turn after the owner's yes carried no note. A call
 *  waiting for the owner is `awaiting_approval`. */
export const closingToolNames = (calls: ReadonlyArray<{ readonly tool_name: string; readonly status: string; readonly reason?: string }>): string[] =>
  calls.filter((call) => call.status !== 'error' || call.reason === 'awaiting_approval').map((call) => call.tool_name);

const itemLine = (item: ClosingItem): string => `- ${item.title} ${JSON.stringify({
  collection: item.ref.collection, id: item.ref.id, ...(item.ref.field !== undefined ? { field: item.ref.field } : {}) })}`
  + (item.progress !== undefined ? ` (${item.progress})` : '')
  + (item.past_date !== undefined ? ` (its target date, ${item.past_date}, has come)` : '')
  + (item.due !== undefined ? ` (due ${item.due})` : '')
  // 2026-12-13 (D-342 §77) — a pursuit ended while the close was open, as the app names its ending.
  + (item.ended !== undefined ? ` (ended: ${item.ended === 'let_go' ? 'let go' : 'reached'})` : '')
  + (item.recorded !== undefined ? ` (already recorded: ${item.recorded})` : '');
/** 2026-11-30 — the owner's other pursuits, for a record about one; never asked about.
 *  2026-12-07 (D-343 §10.43; the owner: "go ahead", to "Close the day ticks off only tasks on that day's list") — and their
 *  open tasks that are not the day's, for a record of one they did all the same: the §36 season drive's podcast, due on
 *  the Sunday and listened to on the Saturday, was recorded with no item and stayed open, the Sunday asked about it again,
 *  and the Monday's "Spanish done" ticked it off. */
const citeBlock = (items: readonly ClosingItem[] | undefined): string => {
  const cite = (items as ClosingDay | undefined)?.cite_only ?? [];
  const tasks = (items as ClosingDay | undefined)?.cite_tasks ?? [];
  return (cite.length > 0 ? `Not asked about, but cite one when what they say is about it — their other pursuits, each with its ref:\n${cite.map(itemLine).join('\n')}\n` : '')
    + (tasks.length > 0 ? 'Not asked about, but cite one as done when they say they did it — their open tasks due another day or with no date, '
      + `each with its ref:\n${tasks.map(itemLine).join('\n')}\n` : '');
};
const itemList = (items: readonly ClosingItem[]): string => `Its items, each with its ref:\n${items.map(itemLine).join('\n')}`
  + (((items as ClosingDay).recorded_other?.length ?? 0) > 0
    ? `\nAlready recorded with no item: ${(items as ClosingDay).recorded_other!.map(line => `${line.title} (${line.outcome})`).join('; ')}` : '');
/** D-343 (2026-11-15) — the step a day already partly recorded (from another conversation) adds. */
const RECORDED_STEP = 'What is already recorded (marked so, or listed as already_recorded) was recorded earlier, maybe from another conversation: do not ask about it, '
  + 'and record it again only if they now say something different (a record of the same item replaces it). '
  + 'Do not record again what they already said in other words.';
const numbered = (steps: readonly string[]): string => steps.map((step, n) => `${n + 1}. ${step}`).join('\n');
/** 2026-12-11 (D-343 §10.48; the owner: "go ahead", to the evening close saying what it did not do) — the last step of
 *  a close that ends its days: its record, made, takes what was said before they ended off the waiting list, done or
 *  not (§10.47), so a request still undone is said once, with why, before it goes. Replayed on the D-342 §36 seasons'
 *  closes (Qwen, 8 draws a row): the morning's move, asked about and never answered, went unmentioned in 4 of 16 as
 *  captured and in 0 of 15 with this; no close called a done move undone or made it again, and each still recorded.
 *  Not "offer once to remember a rule" beside it: the close already saved one said that day with memory.write (6 of 7),
 *  and told to offer, it asked instead (0 of 8 saved). */
const NOT_DONE_STEP = 'Then, if something they asked you to do in pending_user_statements is still not done and you are not doing it '
  + 'now, say so in one line, with the reason.';
/** 2026-12-13 (D-342 §75; the owner: "do next", the second ask after a record) — a turn carrying on the reply's close
 *  (`closingContinuedNote`, `first`) after the owner answered an approval. The reply had held a write and, in the same
 *  answer, asked about the items they left out; the turns after each yes recorded the day with no answer ("The user did
 *  not answer my previous question … so per the instructions I will leave them out"), and the one after the record's
 *  yes asked again (P and S: 2 of the 148 saved evenings with a record; the reply held a write and asked on 4 of 147).
 *  Replayed on the six turns of P, Q and S in that state: recorded 17 of 48 as is, 0 of 48 with this; asked again 47 of
 *  48 (the 48th: "I'm still waiting for your answer about …"); the let-go proposed as often (20 of 24); a turn whose
 *  reply never showed the question still asked it (T, 8 of 8).
 *  ⚠ Model-facing — `chat-prompt-optimization-log.md`. */
const CONTINUED_NOT_AN_ANSWER = 'Answering an approval does not answer your question: if you asked it and they have only answered '
  + 'approvals since, record nothing yet. ';
/** Ask first, then one record that also ticks off what they did: the day is one approval. Before
 *  2026-11-14 it was record first, tick off after, then ask, so a partial reply cost the owner a
 *  record, a tick-off and a second record to approve. `continued`: the turn carrying on after a yes
 *  (`closingContinuedNote`). */
const closingSteps = (quote: ClosingQuote, listed: boolean | 'result', first: boolean, recorded = false, pastDate = false,
  targets: readonly string[] = [], endsDay = false, continued = false): string[] => {
  const one = quote.from === quote.to;
  const where = listed === 'result' ? 'in this result' : listed ? 'above' : 'on the notice';
  return [
    ...(recorded ? [RECORDED_STEP] : []),
    // D-340 slice 3 — a stream's reminders are not the day's items: each has its own answers. Without
    // this, 3 of 3 live closes asked whether to record a reminder due next month as skipped.
    // D-343 ruling 24 (the owner, 2026-11-30): "allow user not to mention certain items and it is simply
    // skipped on recording ... it is also OK to ask once". "Change nothing until they answer" lost 5 of
    // 14 evenings in the season drive: asked again after "That's everything for today", the day was
    // never recorded, and what the owner had asked for alongside it ("start meditating") waited on it.
    // 2026-12-02 — and a pursuit whose target date has come, asked how it went before the record: told it as a step after
    //   the record (live), the model recorded "No run today" for the half marathon and never asked about the race.
    ...(first ? [`If they did not mention every item ${where}${quote.reminders ? ' (not the notice\'s Reminders, which they answer separately)' : ''}`
      + `${pastDate ? ', or did not say how a pursuit went whose target date has come (marked so)' : ''}, `
      + `ask once about the ones they left out (did they do it, skip it, or should it be left out?)${pastDate ? ' and how that pursuit went' : ''} `
      + 'and record nothing until they answer. '
      + (continued ? CONTINUED_NOT_AN_ANSWER : '')
      + 'When they answer, record without asking again, leaving out any item they still did not mention.']
      : ['Do not ask about the items again: record now, from everything they said about the day, leaving out any item they did not mention.']),
    // 2026-12-02 (the year time-lapse) — the half marathon's race came and went, the pursuit active 33 weeks after, a
    //   long run offered most mornings, and no evening asked. First, before the record: told it after the record, the end
    //   was proposed beside it, sent back "not asked yet", and the turn after the record's yes (no longer the close's)
    //   asked "Would you like me to mark the pursuit as reached?" or said nothing of it (live, 2 of 5). Before it, the
    //   turn after the end's yes carries the close on (§10.27) and records.
    //   Asked with what was left out until they say: told only what to do once they had, a model read "No run today" as
    //   all there was and recorded (live, 1 of 2).
    // 2026-12-11 (D-342 §56 slice 2; the owner: "reaching the goal does not mean that the pursuit is stopped") — a race run
    //   ends nothing: asked how it went and what next together, ended first only when they are done with it (was "if they
    //   reached it"), and asked what next when they say only how it went. Replayed, 6 answers an arm, on the drive's first
    //   rounds: "No run today. Did my Spanish lesson." asked how the race went 6 of 6 with these words, recorded at once 0
    //   (the words before: 2 to 5 of 6 by capture); told "what they want next" alone it asked that instead 5 of 6, told "when
    //   they have not said which, record the day and ask …" it recorded at once 6 of 6. "Ran the half marathon on Sunday,
    //   finished in 2 hours 5 minutes!" ended it 2 of 6 before, 0 of 6 with these words; the turn after "I ran it on Sunday,
    //   finished in 2 hours 5 minutes." ended it 4 of 5 before, 0 of 6 with these words, what next asked 6 of 6, the day
    //   recorded 6 of 6 (told only to ask what next "before anything ends", 1 of 6 recorded, and live the day went unrecorded
    //   3 of 3). "only once they say they are done with it … (running it or finishing it is not saying so)": live, a first
    //   answer that asked only what next, given "I ran it on Sunday …", ended it 1 of 3 on "if they are done with it"; that
    //   turn re-sent, 0 of 6 with either.
    // 2026-12-12 (D-342 §63; the owner: "go ahead") — how it went in a question of its own: told only "how it went first", the
    //   first answer asked what next alone in 3 of 7 live evenings (slice 2's 2 of 3, 1 of 4 at 8c61a3bc36), and an owner who
    //   answered "I'll keep going with it as it is" was never asked how the race went: it went unrecorded (4 of 4). Replayed on
    //   the four first answers of that baseline, 4 answers each: how it went asked 8 of 16, with these words 15 of 16 ("How did
    //   the half marathon go? And what would you like to do next with it …"); what next 16 of 16 either way. A sentence for the
    //   turn after ("If you asked them only what they want next …, ask how it went, once") asked it 0 of 4 where it had not
    //   been asked and again 7 of 12 where it had: not built.
    ...(pastDate ? [`A pursuit whose target date has come (so marked)${first ? ' is asked about with the ones they left out until they say how it '
      + 'went and what they want next with it: ask both together, how it went first, in a question of its own ("How did it go?"), then whether '
      + 'they want a new date, to keep on with it '
      + 'as it is, or to end it (its day coming does not end it). Once they say' : ''}: only once they say they are done with it, or are `
      + 'letting it go (running it or finishing it is not saying so), end it first, '
      + 'with work.update and `ended_as` (`reached` or `let_go`), sent alone; if they give it a new date, set that first, with work.update '
      + '(`dates`: {"target_on": "YYYY-MM-DD"}). The day\'s record comes after their yes.'
      + (first ? '' : ' If they say only how it went, record the day now and, beside it, ask in a few words what they want next with it: '
        + 'a new date, keeping on with it as it is, or ending it; running it does not end it.')] : []),
    `Then record ${one ? 'the day' : 'each day'} in one episode.record call ${one ? `with day ${quote.from}` : 'per day (ask which day if they do not say)'}: `
      + `each item done or skipped, in their words without "did" or "didn't" (the outcome says it), with its ref${listed === true ? ' above' : listed === 'result' ? ' from this result' : ''}; anything else they did, with no item; nothing for an item they said to leave out or did not mention`
      // 2026-12-11 (D-343 §10.50; the owner: "attend to the still open one") — asked about the items they left out and
      //   answered "That's everything for today.", a close recorded the ones it had asked about as done: live in 3 of the
      //   63 such answers in eight seasons (F's Tuesday, C's and H's Sunday); replayed on seven such turns, 7 of 51. Said
      //   here, after the ask: 0 of 24 on the three that did, and an answer naming the items still recorded as said (8 of
      //   8). First said as a step of its own ("leaves it out of the record"), it also held back a move they had asked for
      //   of one of those items (made 2 of 8; 5 of 8 without it, 4 of 8 with this).
      + (first ? '' : ' (an answer that says nothing of the items you asked about, like "That\'s everything for today", mentions none of them)')
      // 2026-11-30 (the season drive's day 2) — "no run today" said in passing, the record after the ask-once
      //   question left the run out. A pursuit the evening asked about is now one the record says something of.
      // 2026-12-13 (D-342 §78; the owner: "fix the wording") — and only one it asked about. A pursuit the close lists as
      //   not asked about (its evening ask off) went in `left_out` in 39 of 46 live records, and the reply told them so, 7
      //   times as theirs ("Piano was left out as you requested"); nothing is stored of it. Replayed on nine such closes, 8
      //   each: in `left_out` 48 of 72 as it was, 0 of 72 with these words; in the reply 41 and 0. "never go in `left_out`"
      //   alone dropped "no run today" from 4 of 24 day-2 records; "though … citing it" alone left it in `left_out` 7 of 72;
      //   together the run was kept 72 of 72, and one the evening asked about and they said nothing of still went in
      //   `left_out` (16 of 16).
      + ', but a pursuit among the items they said nothing of goes in `left_out`, by its ref; their other pursuits were not'
      + ' asked about and never go in `left_out`, though what they said of one is still recorded, citing it.'
      // 2026-12-04 (the owner: "go ahead with the order of the fixes") — the year time-lapse's race, run on a Sunday and
      //   told the Saturday after, was kept on the Saturday, its words naming the Sunday (2 of 2).
      + ' Something they say they did on another day ("I ran the race on Sunday") goes in that call too, with that day as its record\'s `day`.'
      // 2026-12-12 (D-342 §71; the owner: "go ahead") — told the race of a date that had come ("I ran it on Sunday")
      //   after "No run today.", the close kept the race on its Sunday and gave its own day nothing of the run: sent back
      //   (`checkEpisodeRecord`) 10 of 10 live, two thirds of the wait for its answer. Said here, for one day's close:
      //   through 9 of 10 replayed (1 of 10 as it was), the race on its day 10 of 10 (8 of 10); said in the `day`
      //   description instead, 0 of 10.
      + (one ? ` That record is not one of ${quote.from}: what they said of the item today still goes in, done or skipped `
        + '("no run today" is skipped), or the item goes in `left_out`.' : '')
      // 2026-12-06 (D-342 §36; the owner: "so how should a refusal be part of it, recorded and shown as it? (along with
      //   reason if have) so if the reason is I dont have the time/mood today, model can suggest again, but I hated it,
      //   model will suggest something else?") — a no is its own outcome, and why is kept in their words.
      + ' Something they turned down rather than meant to do and did not ("I don\'t want to", "I hated it") is `said_no`, not `skipped`;'
      // 2026-12-13 (D-342 §73; the owner: "should it be "did not do" for the skipped/let gone Spanish?", then "go ahead
      //   with the said-no wording change") — told "No Spanish — I'm going to let Spanish go for now, there's too much
      //   on.", the close recorded Spanish's day as a no in every season whose let-go went through (N, P, Q). Letting a
      //   pursuit go is its ending, not a no. Replayed on P's and Q's record calls: `skipped` 10 of 11 (as it was,
      //   `said_no` 10 of 11), the why kept 11 of 11 (2 of 13 lost without "with why they let it go"); a no meant as one
      //   ("I hated the last ones") stays a no, and the evening's first call still proposes the ending.
      + ' a pursuit they are letting go is ended, not said no to: what they did not do for it that day is `skipped`,'
      + ' with why they let it go as that record\'s `reason`;'
      + ' when they say why they skipped something or said no, keep it as its record\'s `reason`, in their words ("no time today").'
      + ' When they skip or say no to a pursuit\'s step and give no reason, you may ask once, in a few words, whether there is anything'
      + ' to know for next time; never ask twice, and record it as they said it.',
    'That call also ticks off each task recorded as done: do not call work.update for it.',
    // D-342 ruling 12 (the owner, 2026-11-30): "progress can be updated if provided by user and if the
    // tool allows". The chat's work.update keeps a pursuit's progress and Where I am (D-342 slice 2).
    // 2026-11-30 — a record of an item that served a pursuit counts in its days too (`pursuit`).
    'A record of an item that served one of their pursuits (a class for a language they are learning, a parkrun for a running pursuit) also gives that pursuit\'s ref as `pursuit`.',
    // 2026-11-30 — the reading, by name: day 5's update kept Where I am and left the number at 12 km.
    // 2026-11-30 (the owner: "fix the still open items") — in this turn: told it after "Then record the day", the model
    //   took it for part of the record, which waits for the answer, said "I will wait to update the running pursuit's
    //   progress until the episode is recorded", and never did. Once a record is proposed the close is over, and no
    //   later turn carries these steps.
    // 2026-12-01 (the owner: "yes", to updating progress only with a number they said) — the year time-lapse: "Ran 6 km.
    //   Did my Spanish lesson." became the half marathon at 18 km (its 12 km best plus the run) and Spanish at unit 7 (a
    //   lesson read as a unit finished). The approval card showed both; a quick yes would have kept them.
    'If they say a number that takes a pursuit past its progress (a new best, "13 km, my longest"; "finished unit 7"; a level reached), '
      + 'also update it with work.update in this turn, without waiting for the record: its `readings` ({"progress": {"value": …, "unit": …}}) '
      + 'set to the number they said, and its `attributes.where_i_am`. Only a number they said, never one you work out: a run is not '
      + 'added to a pursuit\'s distance, and a lesson is not a unit finished.'
      // 2026-12-02 (the owner: "go ahead with all those still open items") — a pursuit's target number (`attributes.target`).
      //   Here, beside the number they said: asked with what was left out, before the record, as a target date is, the
      //   end and the progress went first, one held write after the other, and the day was never recorded (live, 2 of 2;
      //   one ended it unasked). Here it was recorded 6 of 6, ended on their yes, and kept active on "not yet" 6 of 6.
      // 2026-12-04 — by name: told "a pursuit's target", the year's pilot asked it of the half marathon after a 21.1 km long
      //   run, three weeks before its race (its line named the date; its prefetched record had the number).
      // 2026-12-11 (D-342 §56 slice 2; the owner: "reaching the goal does not mean that the pursuit is stopped") — reaching
      //   it ends nothing: what next is asked, and it ends only when they are done with it. Was "also ask whether they have
      //   reached what they were working toward: if they say so, end it as reached" (replayed: "have you reached" 5 of 5;
      //   with these words what next 6 of 6, the number kept 6 of 6, ended 0 of 6).
      + (targets.length > 0 ? ` When the number they say reaches the target in the line of ${eitherOf(targets)}, reaching it does not end the `
        + 'pursuit: also ask, in a few words, what they want next with it: a new target, keeping on with it as it is, or ending it. '
        + 'End it only when they say they are done with it, as below.' : ''),
    'Anything else they ask for (a new pursuit, moving an item) is not part of the record: do it in this turn, as in any reply.',
    // 2026-11-30 (the season drive) — "I'm going to let Spanish go" was taken as a day off. Then pointed to Yours, a
    //   pursuit's status being the owner's own control; the owner, the same day: "allow the pursuit to be ended on
    //   owner's request in chat too" (`ended_as`, D-343 ruling 16's one exception, `endsPursuit`).
    // 2026-12-11 (D-342 §56 slice 2) — or are done with one they reached: was "or have reached it".
    'When they say they are letting a pursuit go, or are done with one they reached, end it with work.update and `ended_as` (`let_go` or `reached`), '
      + 'sent alone: they approve it before it ends.',
    endsDay ? `Say what you recorded. ${NOT_DONE_STEP}` : 'Say what you recorded.',
  ];
};

/** D-343 (the owner, 2026-11-14: "there should be a way for model to trigger the day closing") — how
 *  to close a day the user brings up without replying to its notice, as `situation.query` with
 *  `close: true` returns it beside the day's items. */
export const closingToolSteps = (day: string, recorded = false): string =>
  `To close ${day} with the user: ${numbered(closingSteps({ title: '', from: day, to: day }, 'result', true, recorded))}`;

/** D-343 (2026-11-14) — the days whose closing a conversation is in the middle of: its notice was
 *  quoted, and no record was proposed yet (the owner was asked what they left out). Kept in memory
 *  for a day; after a restart the next answer gets no note, and the model has the conversation. */
export const CLOSING_OPEN_MS = 24 * 3_600_000;
export interface OpenClosing {
  readonly quote: ClosingQuote; readonly items?: readonly ClosingItem[]; readonly follow_ups?: number;
  /** Its record is proposed: it stays open only while that record waits for the owner. */
  readonly proposed?: true;
  /** D-343 (2026-11-15) — a reply to today's morning notice ("Your day", the Agenda), most often a
   *  plan for the day: it stays a closing only once a record is proposed. */
  readonly tentative?: true;
  /** 2026-12-02 — the owner's messages since its record was kept that carried `closingRecordedNote`. */
  readonly after_record?: number;
  /** 2026-12-04 — a pursuit's update one of its turns sent back as not asked yet, until a call makes it (`noteCalls`). */
  readonly sent_back?: readonly ClosingSentBack[];
  /** 2026-12-05 (the owner: "build together") — where the conversation's waiting statements stood just before its first
   *  turn's own statement joined (`statementMark`, taken by that turn and kept here after it): the ones after it are its
   *  reply and the answers to its questions, which its record holds once made (`ClosingStatements`). */
  readonly statements_from?: StatementMark;
}
/** 2026-12-05 — a close's statements, for the turn that may make its record: those after `from` on the conversation's
 *  waiting list, about the days `quote` names. No `from` yet: the turn marks the list itself, before its statement joins.
 *  `recorded`: its record is made already, and the turn is one the owner sent the close after it (the answer to whether
 *  they reached a pursuit, the message that ends the close): it takes them as it begins, its own among them. */
export interface ClosingStatements { readonly from?: StatementMark; readonly quote: ClosingQuote; readonly recorded?: true;
  /** 2026-12-11 (D-343 §10.47) — a close that ends its days: when they end ({@link closingSaidUntil}). Its record, made,
   *  also takes off the waiting list what was said before then. */
  readonly said_until?: number }
/** 2026-12-11 (D-343 §10.47; the owner: "go ahead with the proposed approaches") — when a close's days end on the owner's
 *  clock, for a close that ends them: the evening's ("Close the day · …"), or one of days already over. Its record, made,
 *  ends the requests said on them, served or not. None for a reply to the morning's notice of today or later: a record
 *  may come there before the day is done, while a request said earlier that day is still open. */
export const closingSaidUntil = (quote: ClosingQuote, zone: string, today: string): number | undefined => {
  if (!isEveningNotice(quote) && quote.to >= today) return undefined;
  const next = addDays(quote.to, 1);
  return next === null ? undefined : zonedWallClockToEpochMs(next, zone) ?? undefined;
};
/** A turn's close statements, from what `begin` returned: its close's own, or the close the turn after its record's yes
 *  carries on. Given the turn's zone and day, with when its days end (`said_until`, {@link closingSaidUntil}). */
export const closingStatementsOf = (begun: { readonly closing?: OpenClosing; readonly statements?: ClosingStatements },
  clock?: { readonly zone: string; readonly today: string }): ClosingStatements | undefined => {
  const statements = begun.closing !== undefined
    ? { ...(begun.closing.statements_from !== undefined ? { from: begun.closing.statements_from } : {}), quote: begun.closing.quote }
    : begun.statements;
  if (statements === undefined || clock === undefined) return statements;
  const until = closingSaidUntil(statements.quote, clock.zone, clock.today);
  return until === undefined ? statements : { ...statements, said_until: until };
};
/** 2026-12-05 — a close with the mark its first turn took of the waiting statements (the turn's `closing_statements_from`),
 *  unless it holds one already. */
export const withStatementsMark = (closing: OpenClosing | undefined, mark: StatementMark | undefined): OpenClosing | undefined =>
  closing === undefined || mark === undefined || closing.statements_from !== undefined ? closing : { ...closing, statements_from: mark };
/** 2026-12-02 (D-342 §27 item 4, the year time-lapse) — where a close's request records start: its first day, from midnight
 *  in the owner's zone (`requestEvidenceSince`), so an earlier close's completed record does not ride into every later
 *  evening. For a close's turns, and the turn after its record's yes (`records_from`), which carries no note but was the
 *  one that carried them all (6.4k characters at the year run's fourth check-in, every other close turn none). None for a
 *  reply to the morning's notice that closed nothing yet (`tentative`), most often a plan for the day, whose records stay
 *  as any turn's. */
export const closingRecordsSince = (begun: { readonly closing?: OpenClosing; readonly records_from?: ClosingQuote }, zone: string): number | undefined => {
  const quote = begun.closing !== undefined ? (begun.closing.tentative === true ? undefined : begun.closing.quote) : begun.records_from;
  return quote === undefined ? undefined : zonedWallClockToEpochMs(quote.from, zone) ?? undefined;
};
/** The turns after the ask a note rides on: their answer, and one more if they asked something back. */
export const CLOSING_FOLLOW_UPS = 2;
export const createOpenClosings = (now: () => number = Date.now,
  /** Whether a record of the closing's day still waits for the owner in that conversation. */
  recordWaits?: (session_id: string, quote: ClosingQuote) => Promise<boolean>,
  /** 2026-12-02 — whether the closing's day is recorded (from any conversation): what `closingRecordedNote` says. */
  dayRecorded?: (quote: ClosingQuote) => boolean) => {
  const open = new Map<string, OpenClosing & { at: number }>();
  /** The note a turn after a close's record's yes reads, once its day is recorded: a close with a pursuit's target, or one
   *  with a pursuit's update it sent back and has not made (2026-12-04). None otherwise, as before. */
  const recordedNoteFor = (closing: OpenClosing, owner: boolean): string => {
    const target = anyTarget(closing.items); const sentBack = closing.sent_back ?? [];
    if (!target && sentBack.length === 0) return '';
    let recorded = false;
    try { recorded = dayRecorded?.(closing.quote) === true; } catch { recorded = false; }
    return recorded ? closingRecordedNote(closing.quote, owner, { target, sentBack }) : '';
  };
  /** 2026-12-05 (the owner: "go ahead", the year on `ff288013de`) — what the owner sends a close after its record is made
   *  is the close's too: the answer to whether they reached a pursuit, and the message that ends the close. It leaves the
   *  waiting list with the close's other statements (`recorded`), as the turn holding the record took those. Left on it,
   *  week 30's "Yes, that was the whole course. I have done what I set out to do." (Spanish, its last unit) rode into every
   *  later evening, and from week 33 the model took it for the piano, the one pursuit left: ended as reached 10 times on 7
   *  evenings, each declined. A record refused holds nothing: its statements stay, as before. */
  const recordedStatements = (closing: OpenClosing): { statements?: ClosingStatements } => {
    if (closing.statements_from === undefined) return {};
    let recorded = false;
    try { recorded = dayRecorded?.(closing.quote) === true; } catch { recorded = false; }
    return recorded ? { statements: { from: closing.statements_from, quote: closing.quote, recorded: true } } : {};
  };
  return {
    /** The note for a turn's message: a reply to a notice, or the turn after one that asked. `continuation`: a turn
     *  that carries on after the owner answered a write the conversation held (`held_results`). */
    async begin(session_id: string, userMessage: string, today: string,
      itemsOf?: (quote: ClosingQuote, kept?: readonly ClosingItem[]) => Promise<readonly ClosingItem[] | undefined>, continuation = false)
      : Promise<{ line: string; closing?: OpenClosing; records_from?: ClosingQuote; statements?: ClosingStatements }> {
      for (const [key, value] of open) if (now() - value.at > CLOSING_OPEN_MS) open.delete(key);
      // 2026-12-13 (D-342 §77) — the items a close's first turn listed, as they stand now (`keptClosingItems`), for a note
      //   that lists them again; as they were, when the read fails.
      const standing = async <C extends OpenClosing>(closing: C): Promise<C> => {
        if (itemsOf === undefined || closing.items === undefined) return closing;
        const items = capItems(await itemsOf(closing.quote, closing.items).catch(() => undefined));
        return items === undefined ? closing : { ...closing, items };
      };
      // D-343 (2026-12-02, the year time-lapse) — the same close, carried on: its steps as the turn it continues had
      //   them, and not one of its follow-ups, since nothing was asked. A held write ends its turn, so a progress
      //   update made first, alone, ended the evening's turn before the record, and the turn after the owner's yes ran
      //   with no note ("Day recorded.", nothing recorded, 2 of 52 evenings). A record proposed (waiting, or settled)
      //   needs nothing more from it.
      if (continuation) {
        const held = open.get(session_id);
        // 2026-12-05 — a reply to the morning's notice kept for its answer is no close a write carries on.
        if (held === undefined || held.tentative === true) return { line: '' };
        // 2026-12-02 (D-342 §27 item 4) — the turn after the record's yes: no note, and the close's own records. With a
        //   pursuit's target, the note that the day is recorded (`closingRecordedNote`).
        if (held.proposed === true) {
          return { line: recordedNoteFor(held, false), records_from: held.quote,
            ...(held.statements_from !== undefined ? { statements: { from: held.statements_from, quote: held.quote } } : {}) };
        }
        // Not the morning's (above): a close that ends its days, whose steps ask for what was left undone (§10.48).
        const carried = await standing(held);
        return { line: closingContinuedNote(carried.quote, carried.items, (carried.follow_ups ?? 0) === 0, carried.sent_back, true), closing: carried };
      }
      const quote = quotedClosingDay(userMessage, today);
      if (quote !== undefined) {
        const items = capItems(itemsOf ? await itemsOf(quote).catch(() => undefined) : undefined);
        const tentative = !isEveningNotice(quote) && quote.to >= today;
        return { line: closingDayNote(quote, items, !tentative), closing: { quote, ...(items !== undefined ? { items } : {}), ...(tentative ? { tentative: true as const } : {}) } };
      }
      // A reply that quotes something else is about that, not the day: the closing ends there.
      if (leadingObject(userMessage)?.reply_to !== undefined) { open.delete(session_id); return { line: '' }; }
      const asked = open.get(session_id);
      if (asked === undefined) return { line: '' };
      // 2026-12-05 — the answer to a reply to the morning's notice that asked about the day: its items' refs, and no steps.
      if (asked.tentative === true) {
        const answered = await standing(asked);
        return { line: closingTentativeNote(answered.quote, answered.items), closing: { ...answered, follow_ups: (answered.follow_ups ?? 0) + 1 } };
      }
      // Proposed, then approved or refused: the day is settled, and the conversation moves on.
      if (asked.proposed === true && !(await (recordWaits?.(session_id, asked.quote) ?? Promise.resolve(false)).catch(() => false))) {
        // 2026-12-02 — but a close with a pursuit's target, its day recorded, tells its next messages so: the owner's answer
        //   to whether they reached it, and what it brings. As many as a close's follow-ups.
        const line = (asked.after_record ?? 0) < CLOSING_FOLLOW_UPS && anyTarget(asked.items) ? recordedNoteFor(asked, true) : '';
        if (line !== '') {
          open.set(session_id, { ...asked, after_record: (asked.after_record ?? 0) + 1, at: now() });
          return { line, records_from: asked.quote, ...recordedStatements(asked) };
        }
        open.delete(session_id); return { line: '', ...recordedStatements(asked) };
      }
      // Not the morning's (above): a close that ends its days (§10.48).
      const answered = await standing(asked);
      return { line: closingFollowUpNote(answered.quote, answered.items, answered.proposed === true, true),
        closing: { ...answered, follow_ups: (answered.follow_ups ?? 0) + 1 } };
    },
    /** After the turn: a record proposed closes it; otherwise the next turn carries it on. */
    end(session_id: string, closing: OpenClosing | undefined, toolNames: readonly string[]): void {
      if (closing === undefined) return;
      const proposed = closing.proposed === true || toolNames.includes('episode.record');
      // D-343 (the owner's app day, 2026-11-15) — "I'll do the Spanish lesson at lunch, move the plumber
      // call to 5 pm" quoted the morning's "Your day": the turns after it were told to ask about each
      // item left out, and the chat asked at 9:00 whether the plumber call had happened.
      // 2026-12-05 (the owner: "do the still open items") — unless it asked about the day and changed nothing: then its
      //   answer, the one turn after it, has the items' refs (`closingTentativeNote`).
      if (closing.tentative === true && !proposed) {
        if (changedSomething(toolNames) || (closing.follow_ups ?? 0) >= 1) { open.delete(session_id); return; }
        open.set(session_id, { ...closing, at: now() });
        return;
      }
      // Its record proposed, it stays open while that waits (a change replaces it); the follow-ups
      // count from the record, so talking it over is not cut short.
      if (!proposed && (closing.follow_ups ?? 0) >= CLOSING_FOLLOW_UPS) { open.delete(session_id); return; }
      // 2026-12-04 — what it sent back stays until a call makes it (`noteCalls`, after this).
      const sentBack = open.get(session_id)?.sent_back;
      open.set(session_id, { quote: closing.quote, ...(closing.items !== undefined ? { items: closing.items } : {}),
        ...(proposed && toolNames.includes('episode.record') ? {} : closing.follow_ups !== undefined ? { follow_ups: closing.follow_ups } : {}),
        ...(proposed ? { proposed: true as const } : {}), ...(sentBack !== undefined ? { sent_back: sentBack } : {}),
        ...(closing.statements_from !== undefined ? { statements_from: closing.statements_from } : {}), at: now() });
    },
    /** 2026-12-04 — after any turn of the conversation, the close still open: a pursuit's update the turn sent back as not
     *  asked yet is kept for the close's next notes, and one a call made (or proposed) is let go. 2026-12-05 — and its
     *  ending, named on its condition. */
    noteCalls(session_id: string, calls: ReadonlyArray<{ readonly tool_name: string; readonly args: unknown; readonly status?: string;
      readonly reason?: string }>): void {
      const entry = open.get(session_id);
      if (entry === undefined) return;
      let sentBack = [...(entry.sent_back ?? [])];
      for (const call of calls) {
        const args = pursuitChange(call);
        if (args === undefined) continue;
        if (call.status === 'error' && call.reason === 'not_asked_yet') {
          if (!sentBack.some((sent) => makes(args, sent) && makes(sent.args, { tool_name: call.tool_name, args }))) {
            sentBack.push({ tool_name: call.tool_name, args });
          }
        } else sentBack = sentBack.filter((sent) => !makes(args, sent));
      }
      const { sent_back: _was, ...rest } = entry;
      open.set(session_id, { ...rest, ...(sentBack.length > 0 ? { sent_back: sentBack } : {}) });
    },
  };
};

/** The note for a turn's message, or nothing when it quotes no Agenda or evening notice. The day's
 *  items come from `itemsOf`; a read that fails leaves the model to read the day. */
export const closingDayLine = async (userMessage: string, today: string,
  itemsOf?: (quote: ClosingQuote) => Promise<readonly ClosingItem[] | undefined>): Promise<string> => {
  const quote = quotedClosingDay(userMessage, today);
  if (quote === undefined) return '';
  const items = itemsOf ? await itemsOf(quote).catch(() => undefined) : undefined;
  return closingDayNote(quote, capItems(items), isEveningNotice(quote) || quote.to < today);
};
