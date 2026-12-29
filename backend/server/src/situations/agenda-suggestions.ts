/** D-338 slice 3 — the Agenda's AI suggestions.
 *
 *  The owner: "Scheduled prompts is the way to go, append suggestions", with the schedule hidden
 *  "from the schedule prompt UI because it duplicated the agenda card", and private reminders kept
 *  by "soft request": the request asks, and the items a model reads say which are private. So
 *  "Add AI suggestions" on the Agenda card makes one scheduled prompt that the card owns
 *  (`managed_by: 'agenda'`):
 *
 *  - It runs at the Agenda's time, daily or on its weekday, in the server's zone, and notifies when
 *    it is done (slice 2). Its answer is suggestions only: the plain Agenda has already gone, so
 *    nothing it lists is retyped, and a failed run loses only the suggestions.
 *  - It is kept in step with the card: a save changes its timing and words, turning suggestions
 *    (or the Agenda) off pauses it, and turning them on again resumes the same one, so it stays one
 *    conversation. If the owner deleted that conversation, the next save starts a new one.
 *  - Its notice says nothing on a day the Agenda sent nothing (`doneGate`), as the Agenda itself
 *    does, and waits while that day's Agenda is still to go.
 *
 *  Spec: D-338 § 5. */
import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { ExecutionSource, PromptSchedule, SituationAgendaSettings } from '@recued/contracts';
import type { PromptSchedules } from '../prompt-schedules.js';
import type { PromptScheduleDoneGate } from '../prompt-schedule-done.js';

export const AGENDA_SUGGESTIONS_TITLE = 'Agenda suggestions';
/** The setting that keeps the Agenda's suggestions' schedule id; the daily stream's once the streams
 *  take over (D-340 slice 2), and the weekly stream keeps its own (`WEEKLY_SUGGESTIONS_KEY`). */
export const AGENDA_SUGGESTIONS_KEY = 'situations.agenda_suggestions';
export const WEEKLY_SUGGESTIONS_KEY = 'situations.weekly_suggestions';

/** D-340 slice 5 — `names_private`: the stream they follow includes private items (§3.4). D-340 slice
 *  4 — `head_start`: a stream's, which start ahead of it (§3.3). */
type Agenda = Required<SituationAgendaSettings> & { names_private?: boolean; head_start?: boolean;
  /** 2026-12-05 (the owner's list, item 7) — a stream's notes for its suggestions (`suggestions_notes`): the request ends
   *  with them. */
  notes?: string;
  /** 2026-12-25 (D-342 §106) — when Close the day asks how the day went ("21:00"), while it is on. */
  evening_at?: string };

/** D-340 slice 4 (§3.3, ruling 9) started a stream's suggestions 10 minutes before it, and sent them
 *  on their own when they missed it. ⛔ The owner, 2026-11-15 (D-340 ruling 13): a second message that
 *  changes a list already planned around is a second decision point. The stream's time is now when
 *  Recued starts preparing the day: its suggestions start then, and the message waits for them and goes
 *  once (`SUGGESTIONS_STALL_MS`, `SUGGESTIONS_BACKSTOP_MS`). No head start. */
export const SUGGESTIONS_HEAD_START_MS = 0;
/** D-340 ruling 13 — a suggestions run with no new step (a lookup started or ended, an answer) for this
 *  long is taken as stuck, and the message goes without it, saying so. About three of the slowest model
 *  replies measured (≈60 s), so a slow run that is working is not cut off. ⚠ 2026-12-12: no longer the
 *  slowest by far (one answer took 244 s); a model call in progress has its own limit,
 *  {@link SUGGESTIONS_CALL_STALL_MS}. */
export const SUGGESTIONS_STALL_MS = 3 * 60_000;
/** 2026-12-12 (D-342 §68; the owner, asked with the numbers: "5 min for a call") — a run whose model call is in
 *  progress is moving for this long from that call's start: a call writes no row until it answers, and Season N's
 *  Thursday and Friday answers, 244 s and 188 s of a model reasoning, were cut off at {@link SUGGESTIONS_STALL_MS} and
 *  the mornings went without them. The answer call of 125 live mornings (16 season drives): 123 answered, median 46 s,
 *  90th percentile 79 s, 2 over 3 minutes, these two; 2 never answered, failing at about 5 minutes. A model call sets
 *  no timeout of its own, but Node's fetch gives up on a reply with no headers at 5 minutes (undici's default), so a
 *  call that never answers holds the message this long, not 3 minutes, and fails then (D-342 §70 lifts that limit only
 *  for a turn the owner's own message started; a background run like this one keeps it). Between steps the limit stays
 *  {@link SUGGESTIONS_STALL_MS}. */
export const SUGGESTIONS_CALL_STALL_MS = 5 * 60_000;
/** D-340 ruling 13 — the longest the message waits for a run still making progress. ⚠ Out of reach while
 *  the run has `SUGGESTIONS_TOOL_ROUNDS` rounds; raising them is the owner's cue to revisit this (a test
 *  pins the pair, the owner 2026-11-15: "this 20min may need to go with it if that limit is increased"). */
export const SUGGESTIONS_BACKSTOP_MS = 20 * 60_000;
/** D-340 slice 4 (§3.3, ruling 9: "the model never checks item by item") — the suggestions' own run
 *  reads the day once and looks up a detail or two: its tool rounds, below the chat's own cap. On the
 *  last one it is told to answer with what it has. */
export const SUGGESTIONS_TOOL_ROUNDS = 3;
/** 2026-11-30 (the season drive) — the only tools the suggestions' run lists: the day's read, and the
 *  lookups a suggestion may need (an item, the owner's work, the calendar, their memory, a mail thread,
 *  a document, who someone is). Every morning sent all 54 core tools, 84k of the request's 94k
 *  characters (writes, schedules and sixteen CRM readers) for a run told to read the day and look up at
 *  most two things. A run never writes: the owner acts on its suggestions in a conversation of their own. */
export const SUGGESTIONS_RUN_TOOLS: ReadonlySet<string> = new Set(['situation.query', 'work.read', 'work.search', 'calendar.search',
  'recall.search', 'mail.search', 'document.search', 'contact.read']);

/** The days the suggestions look at, in the words of the instruction. */
const spanWords = (agenda: Agenda): string => agenda.frequency === 'weekly'
  ? `the seven days starting ${agenda.day === 'tomorrow' ? 'tomorrow' : 'today'}`
  : agenda.day === 'tomorrow' ? 'tomorrow' : 'today';

/** 2026-12-25 (D-342 §106) — the evening check-in, for a step's time: only one still to come when the message goes. */
const eveningWords = (agenda: Agenda): string => agenda.evening_at === undefined
  || (agenda.frequency !== 'weekly' && agenda.day === 'today' && agenda.time >= agenda.evening_at) ? ''
  : `At ${agenda.evening_at} my evening check-in asks how the day went. Give a step its usual time, or, where it has none, one in a free `
    + 'stretch that leaves it done by then, if there is one, and say nothing of the check-in. ';

/** The scheduled prompt's request. ⚠ Model-facing — see `chat-prompt-optimization-log.md`.
 *
 *  ⛔ Measured live (2026-11-04, D-338 §7): asked to build the day in epoch ms, the model asked
 *  `situation.query` for the wrong day in 4 of 6 runs, so the request names the day as a date.
 *  Asked to call "a private reminder" only that, with nothing marking which item it was, it named
 *  the owner's private occasion in 7 of 7 runs that had it; the item now says `private: true`. The
 *  label is "a reminder in Yours", the words the Agenda and the digest use (the owner's choice).
 *  It is left out unless a suggestion involves it: a line that only said "A reminder in Yours (all
 *  day)." repeated what the plain Agenda already lists (D-338 §12).
 *  And "with its time" put a time on an all-day one, so a time is given only if it has one.
 *  D-342 §5 — the run's read also lists the owner's active pursuits (`pursuit` items), and the request
 *  asks for a step on one where the day has room. A pursuit is private by default, and any step on
 *  one is something to do for it, so a private pursuit is left out outright.
 *  D-343 slice 5 (§5) — each pursuit carries the days this week the owner recorded doing or skipping
 *  it (`recorded`). The request says a day it does not list is unknown, not missed: an unclosed day
 *  is never "didn't happen" (D-343 §3.5).
 *  D-340 slice 4, tuned (2026-11-07) — told there was "room for 2 lookups after reading" the day, the
 *  model looked for what the owner had done on a pursuit, which the read carries, in 9 of 15 runs (a
 *  second round in 7), and searched work in all 15; told the read has it, every run took one round.
 *  A line that only said "A reminder in Yours (all day)." was back in 4 of 15, and bold, which a
 *  messenger shows as asterisks, in 4 of 18 one evening: the request names both. */
export const agendaSuggestionsPrompt = (agenda: Agenda): string => {
  const span = spanWords(agenda);
  // D-340 slice 4 — a stream's run starts ahead of it, which then carries the suggestions.
  return `My agenda for ${span} goes to me ${agenda.head_start === true ? 'with your suggestions as soon as you answer' : 'at this time'}. Read ${span} with situation.query, which lists `
    // 2026-12-12 (D-342 §68; the owner: "fix the wording then commit") — the read lists the pursuits only when one of
    //   them is due a step or a milestone idea, and these words say so. Told "beside them what I am working toward" and
    //   "That read has … my pursuits", a morning that listed none read them as missing: live, "- No clashes today, and
    //   no pursuits are marked for a step." Replayed, 8 answers a morning: on the two that list none, a line for the
    //   day's items in 4 and 4 → 8 and 8, "Nothing to suggest" 3 and 4 → 0 and 0, a lookup for the pursuits 1 → 0; on
    //   two that mark a step, each step and the milestone idea as often as before (8 of 8).
    + `the same items my agenda does, and beside them what I am working toward (kind pursuit) when one of those is due a `
    + `step or a milestone idea: give it ${span} as ${agenda.frequency === 'weekly' ? 'dates' : 'a date'}. `
    // 2026-12-19 (D-342 §88; the owner: "go ahead with both, checklist first") — and what it is due, in one list. The marks
    //   were each inside its pursuit's item, in a read of ~48,000 characters: on case 1's check-in 10 the model listed four
    //   pursuits, found one marked of two ("Only one marked pursuit → one step"), and gave the other no line. Not asked
    //   to check its answer against the list: replayed, qwen3.7-plus reasoned a fifth more for that than with the list
    //   alone (two fifths more than with none) and gave no line more; the host checks the answer (`dueReviewCalls`).
    + 'Its due list, first in the read, names each line I am due from it (a step or a milestone idea on a pursuit, the '
    + 'offer a pace makes, going easy after a bad night): give each as below. '
    // D-340 slice 4 — bounded: the day once, then at most a detail or two (ruling 9).
    + 'That read has what most suggestions need, and the days I recorded each pursuit it lists: look something else up '
    + `only if a suggestion cannot do without it, at most ${String(SUGGESTIONS_TOOL_ROUNDS - 1)} lookups besides the read. `
    + 'When it lists no pursuit, none is due: suggest from its items alone, and say nothing of my pursuits. '
    + 'Then suggest what would help: clashes, travel time between places, what '
    // 2026-11-30 (the owner: "a colddown of how long since last ask, minimum weekly", "a combination of last perform and
    //   last ask") — a step only on the pursuit the host marks (`pursuit-steps.ts`): told "a step on one of my pursuits",
    //   the suggestions offered a Spanish step on 14 of 14 mornings of a season.
    + 'to prepare or bring, anything that has to happen before an item, and, where the day has room, a step that fits it '
    + 'on each pursuit marked suggest_step, if one is, from where I am with it and what I recorded of it (recorded: the latest days I did or '
    // 2026-11-30 (the owner: "yea build how often, it is a better way for user to see what to expect from model") — the
    //   host marks a pursuit only when its How often is due. Live, with that mark, a free Sunday still drew "Spanish practice
    //   at 08:00" and "Piano practice at 16:00", neither marked, and a free morning "a good day for any of your pursuits".
    // 2026-12-06 (D-342 §36) — past the week, with my reasons, the tasks I finished, my noes and a step nothing came of.
    + 'skipped it, in my words, with my reason when I gave one and the tasks for it I finished; said_no, what I turned down '
    + 'this past year and why; no_answer, the step you last gave it that nothing came of; a day it does not list is unknown, '
    + 'not one I missed), '
    // 2026-11-30 (the owner: "or should there be a spanish (last lesson 1d ago)?", then "it is a better way for user to
    //   see what to expect") — told only where I am and this week's days, a weekly step had nothing to say why it came:
    //   a pursuit is due exactly when the week holds no session of it. Live: "Piano practice at 11:00: free from 10:30
    //   after parkrun; a calm session on a Grade 2 piece fits a recovery day", "Meditation at 08:00: you are free until
    //   the 09:30 stand-up". Its mark now says why (`SituationStepDue`).
    // 2026-12-16 (D-342 §84; the owner: "maybe we can simplify to without needing a day count", and "we probably need a
    //   better restart policy in this case") — the why-line above went. It counted the owner's own pause ("25 days" back
    //   from the holiday) and each plain no, it came back on 100 of the 106 step lines two recorded years gave, and under
    //   §84's scale a step no longer comes because a time is up. Its example's line, "- <the pursuit> at <time>: …", stays
    //   as a form: the host finds a step by a word of the pursuit's name before its time (`stepLineIn`), its day count no
    //   longer. A break (`after_break`) is told only as one, and its step is easy.
    + 'each its own line naming the pursuit before its time ("- <the pursuit> at <time>: <the step>"). A step needs no '
    + 'reason: its line gives one only from why I do it, a date it works toward, its pace or a bad night, as below, and '
    + 'never says how long since I last did it. With after_break in its suggest_step, the step is my return after a '
    + 'break: an easy one, short and on something I already know, with nothing new and no catching up. '
    // 2026-12-22 (D-342 §39 amended a third time; the owner chose "Fix day-before step") — case 1's degree
    //   application: on the bad night before applications closed, a return after a break by its read, its step was "a
    //   few lines written and saved, nothing new", and it was never sent. Replayed: a step that sends it 18 of 18 with
    //   the mark and these words, 10 of 15 as captured, 10 of 15 with the mark alone (D-342 §39).
    + 'With last_day in its suggest_step, its own date is today or tomorrow: the step gets it done by then, even '
    + 'after a bad night or a break, as the least that still does it. '
    // 2026-12-08 (D-342 §44; the owner: "will that added example steer model differently? … I am worry that the example is
    //   already an answer to a suggestion", then "go") — how much and what, by the step's purpose, with no case named: an
    //   example is an answer the model copies, and caps a stronger model at it. Replayed on pace-live-a's Saturday and
    //   tick-live-b's Friday (Qwen; a pianist aiming at Grade 8 at one level since March or since November, a hobbyist, an
    //   exam three weeks off, 46 and 47 days off), 4 to 6 answers an arm: after a long gap, an easy way back in 7 of 14 with
    //   these words, 10 of 14 with an example of the case ("after a long gap, a small, easy way back in", whose lines came
    //   back in stock words, "a short, easy restart", and once told of "the passages that felt rough yesterday", which no
    //   record said), about 3 of 16 with neither; without the purpose, "An hour on the Grade 5 pieces" after 46 days off. No
    //   hobbyist pushed and no normal day made bigger or smaller under any of them; nothing quoted back.
    // 2026-12-16 (D-342 §84) — no longer from how long it has been, which the request no longer gives; how much stays my
    //   usual session, less after a bad night or on a return after a break, more only by its pace (§42).
    + 'Shape each step from what I recorded and why I do it, as a good coach would for me today, so that I am likely to do '
    + 'it and it moves me toward why I do it: what to do, not only when, and as much as I usually do, less after a bad '
    + 'night or on a return after a break, more only by its pace. '
    // 2026-12-26 — nor as much as usual to somebody who is ill: thirty evenings played, "sick" and "still sick" each brought "a
    //   30-minute walk before lunch" the next morning, and the first day back after "10 min slow walk" the 30 minutes again.
    //   Replayed (deepseek-flash, `chat-prompt-optimization-log.md`): 10 to 20 gentle minutes, "only if you feel up to it",
    //   the day after the 10 minutes 15; the days after "no time" and the ordinary ones as before.
    + 'After a day I skipped because I am ill or hurt, a small, gentle one, only if I feel up to it; once I am back, start '
    + 'from what I did last and go up a little at a time. '
    // 2026-12-05 (the owner: "go ahead with 1 and 2", of a teen's "Become a lawyer" set in grade 10: "reaching at the end
    //   will be a huge sucess") — a pursuit's part_of names the bigger pursuits it is part of (`sources.ts`). The morning
    //   was never told what Part of means, so a step on "Debate club" could not say it was toward becoming a lawyer.
    + 'A marked pursuit with part_of is part of those bigger pursuits, the nearest first: its line also says in a few words '
    + 'which one it works toward (for example "- Debate practice at 16:30: …, toward becoming a lawyer"). '
    // 2026-12-07 (D-342 §42 slice 2; the owner: "a two hour out of 30 hour piano practice with 10 more days to Xmas, it is
    //   logical to push more right?", then "do slice 2") — what a marked pursuit's pace (`pursuit-pace.ts`) does to its line.
    //   Replayed on the season's mornings, each state as the host gives it: without words the pace sized no step and its
    //   offer never came. Told only "one line more", the offer came 0 of 3 and once after a bad night; its form in my own
    //   words came back as "my pace"; "<what is needed>" gave the amount left, not a rate; without "and only then" an
    //   offer came with no mark; without "one gentle step", a bad night got a bigger step and the offer.
    // 2026-12-18 (D-342 §86; the owner: "bigger step can say the recorded # units, so both big or small works the same") —
    //   the bigger step's size, from the read (`size`), named in its unit. Was "a longer session", which an owner counting
    //   units read as one: the Spanish year's 18 behind mornings named two once.
    + 'A marked pursuit with pace has a number to reach by a day: pace gives what is left (to_go, in its unit), the '
    + 'days left, what they need a day or a week (needed), what my own numbers show I have done (so_far), where that '
    + 'leaves me (state), and, behind, what a usual day of mine adds and a bigger step\'s size, in its unit (size: '
    + 'usual, bigger). On its line: on_track, nothing more, or that I am on track; behind or far_behind, make the step '
    + 'itself bigger than usual: with size, as big as its bigger, named in its unit ("<bigger> <its unit>"); without, '
    + 'such as a longer session, naming no length the read does not give; and say in a few words what is left and the '
    + 'days left; unknown, what the days left need, as '
    // 2026-12-24 (D-342 §102) — not_current goes by the latest sessions: after weeks of ankle exercises, the usual long run
    //   came 6 of 14 without it, 0 of 18 with it; a club runner whose runs name no distance kept the usual run, 13 of 13.
    + 'needed gives it, never that I am behind; not_current, nothing of it: go by my latest sessions, and where they were '
    + 'something else, such as exercises for an injury, make it an easy return. '
    // 2026-12-19 (D-342 §89; the owner: "go ahead with both, checklist first") — a best's next one to reach. Its pace
    //   gave what was left and the days left only: case 1's run stayed "1 minute of jogging at a time" on each of its
    //   seven mornings from check-in 12 to 23, its best 0.1 km throughout, the model noting "no needed / so_far / size
    //   fields". Replayed on four of those mornings (deepseek-flash): the run's line named its next best in 20 of 20
    //   answers, "without stopping" in each, and in none of 18 without it. Told "make the step reach that best", it
    //   named it as often but called it "your best so far" 2 times of 19, and "without stopping" 16.
    + 'With best, the number is my best so far, not a total: with next_best, make the step one try at that next '
    + 'best, the way the target counts it, named in its unit ("<next_best> <its unit>"), and say in a few words what '
    + 'is left and the days left. '
    // 2026-12-26 (D-342 §109) — a best the owner goes about more than once a week: one try at a new one a week, easier ones
    //   between. "Run 10 km without stopping", as much as possible, 3 km run on a Saturday, the Tuesday after replayed
    //   (deepseek-flash): about 2 km and no new best in 23 of 23 answers; without the rule 3.1 km, a new best, in 11 of 12.
    //   The Saturday after: one try at 4 km in 12 of 12.
    + 'With easier, I try for a new best once a week and today is not that day: make the step an easier one of about that '
    + 'size or less, named in its unit, not a new best, and say nothing of what is left. '
    // 2026-12-23 (D-342 §98; the owner chose "Teach a race build-up") — a long race's peak, held once reached, the easing
    //   off, and a long run's hours in daylight. Case 1's year 3 (deepseek-flash, `case1-v4j`): from a best of 35.4 km
    //   the marathon's next bests grew 1.3 km a fortnight to its whole 42.2 km on 30 June, 112 days before it, the last
    //   at 15:30 and 19:00. Replayed on four of those mornings with the read's peak reached (an answer that looked
    //   something up first not counted): a long run of 33 to 33.8 km in 14 of 14 answers, none a new best, "keeps your
    //   distance for race day" in each (as captured, next bests of 39.3 and 40.6 km in 6 of 6); 30 June's at 07:45 or
    //   08:00, before the 11:30 shop (19:00 as captured). With the race moved to 14 days off: an easy 22.5 km in 8 of 8.
    // 2026-12-24 (D-342 §100; the owner chose "Teach recovery") — after a very long run, the coming back (`recover_to`),
    //   then a long run's own size (`long_run`), not the peak its race's best is past. Two weeks after case 1's marathon,
    //   aimed at 50 km by June: 30 to 40 km as captured; now about 11.8 km in 4 of 4 answers, 23.6 km two weeks later in 7
    //   of 7, then 25 to 36 km in 14 of 14; three days after it, a walk or a rest in 7 of 7. "Race day" is not said here:
    //   these words named it, and so did every line for a pursuit with no race; now none of 32. "Shorter when fewer are
    //   free": without it, a morning with three free hours lost its long run in 5 of 10; with it, in none of 11.
    // 2026-12-25 (D-342 §105; the owner's yes to "Put easier weeks between the longest runs?") — an easier one after a long
    //   one (`easy_run`). Case 1's Saturdays before its marathon each asked for a long run of 33.8 km: five in a row. Replayed
    //   on six mornings with the read's easier size (an answer that looked something up first not counted): that size, so
    //   "you are fresh for the next long one", in 29 of 29, none with the kilometres left. "Between two long ones" in place
    //   of "so I am fresh …": the size in 26 of 26, and the kilometres left beside it in 22.
    + 'With peak, it is a long distance to run on its date: the longest run before that day is the peak, reached by '
    + 'peak_by, about three weeks before, never the whole distance. With long_run, make the step a long run of about '
    + 'that size or less, not a new best, and say it keeps my distance for that day, by its date or by what the pursuit '
    + 'calls it; with easy_run, I ran a long one in the last nine days: an easier run of about that size after it, not a '
    + 'new best, so I am fresh for the next long one, and say nothing of what is left; with ease_to, that day is near: an '
    + 'easy run of that size, the easing off before it. With recover_to, I '
    + 'ran a very long one in the last four weeks: make the step an easy run of about that size, coming back from it, '
    + 'not a new best; at 0, a walk or a rest, no run yet. With back_to, I am coming back after weeks without one: make '
    + 'the step an easy one of about that size, not a new best, less where I said how far I may go, and say nothing of '
    + 'what is left. A long run takes hours: put it where that many hours are free, early enough to end in daylight, and '
    + 'make it shorter when fewer are free. '
    // 2026-12-24 (D-342 §103; the owner: "go ahead", to the whole of it on the day itself) — a goal's own day, near enough
    //   to it. Until then the read gave nothing that day: with no race in the calendar, 9 of 11 mornings asked for an
    //   ordinary 13 to 27 km on the day of the 50 km. Replayed (deepseek-flash, an answer that looked something up first
    //   not counted): all of it, "today is the day you set", in 11 of 11 for the 50 km, 6 of 6 for 10 km, 15 of 15 for a
    //   marathon in the calendar, 9 of 9 for 50 push-ups; what is in its way named. After a bad night none, 13 of 13.
    + 'With whole, today is the day I set for it: make the step all of it in one go, named in its unit ("<whole> <its '
    + 'unit>"), early enough, and say that today is the day I set; where an item is in its way, say which. '
    // 2026-12-25 (D-342 §108) — what else that day asks of the body. On case 1's second marathon, 09:00 to 14:30, the
    //   morning gave "a 90-minute walk with Biscuit" for 16:00, as on any Saturday. Replayed (deepseek-flash, an answer that
    //   looked something up first not counted): 80 or 90 minutes in 9 of 9, ten or fifteen in 6 of 6 now; on a bike in its
    //   place 90 in 5 of 5, then ten or fifteen in 6 of 6. What is no work for the body keeps its length: 80 or 90 minutes at
    //   the piano, 6 of 6. "Takes hours": told that it takes a lot out of me, a day of 50 push-ups cut that walk to ten
    //   minutes in 5 of 5; now 90 in 8 of 8.
    + 'Where all of it takes hours, any other step that day that is work for the body is a short, gentle one after it, '
    + 'ten or fifteen easy minutes, whatever its milestone still needs. '
    + 'With offer_smaller, and only then, give a '
    + 'line of its own right after the step, as "- <the pursuit>: <needed> <its unit> a <day or week> by <its day> is '
    + 'more than twice your <so_far> so far; would you rather aim for less by then, or a later date?", for me to '
    + 'decide. With later_date, and only then, that line is "- <the pursuit>: after your weeks off, <its day> comes too '
    + 'soon; would you rather make it <later_date>?", each day in words ("5 May"). '
    // 2026-12-16 (D-342 §84) — nor on a return after a break: an easy step, with no catching up.
    // 2026-12-26 — nor to somebody who is ill: behind on 100 km, the morning after "sick" gave "4.5 km, your bigger step" 9 of 10.
    + 'Pace never adds a step, and after a bad night, on a return after a break or after a day I was ill or hurt it changes '
    + 'nothing: one gentle step, with no bigger step and no offer. '
    // 2026-12-06 (D-342 §36; the owner: "so if the reason is I dont have the time/mood today, model can suggest again, but
    //   I hated it, model will suggest something else?", then "yes go ahead") — what came of a step decides the next.
    + 'Read what I said no to before you suggest: after a reason about the day (no time, not in the mood), the same can come '
    + 'again another day; after one about the thing itself (I hated it), suggest something else for that pursuit. A no with '
    + 'no reason means not now. A step I never answered (no_answer) comes again only in other words, or as another step. '
    // 2026-12-06 (D-342 §39; the owner: "yes go ahead", to milestones as dated parts) — a date on the path.
    // 2026-12-22 (§39 amended; the owner chose "Amend §39" after case 1's year 2 let a degree application due 30 April
    //   close with nothing sent, its parent's step the course's reading every morning and its date named on three;
    //   replayed, 6 answers an arm: application work 0 of 6 → 6 of 6 eight days before, 0 of 4 → 3 of 3 at 29 days) —
    //   a near one's parent's step works toward it. Was "a step toward it may say so in a few words".
    // 2026-12-24 (§39 amended a fourth time) — near is the host's to say (`steps_left`), with how many steps are left to
    //   get it done. Left to the model ("when it is near (its milestone days_left)"), case 1's placement form, due 26
    //   April, was "not near" at 41 and 27 days, the step the week's chapter; it closed unsent. "By its date, never by
    //   that count": without it the count was told in 26 of 64 answers ("one of the two walks still needed for your
    //   30-minutes-three-times-a-week goal"), with it in 2 of 77, neither a number of steps left. "Never past the size
    //   its pace gives": without it a run three days before "Run 25 km without stopping" was 25 km in 3 of 10, its next
    //   best 23.7; with it, 23.7 in 16 of 16.
    + 'A pursuit with milestone is a dated checkpoint on the path of the pursuits it is part of: never a step of its own. '
    + 'With steps_left in it, its date is near: the step of the pursuit it is part of works toward it, '
    + 'a part of what it still needs (a draft, a form, a booking), enough of it that all is done in that many steps, '
    + 'this one counted, but never past the size its pace gives, and may say so in a few words, by its date, never by '
    + 'that count ("…, the LSAT in 5 weeks"). '
    // 2026-12-23 (D-342 §96; the owner chose "Fix it, rerun part 1" after case 1's year 3 made the first-year essay a task
    //   for its pursuit, due 5 March, and no morning read it until five days after) — a near task's pursuit steps toward
    //   it, as a near milestone's. Replayed (deepseek-flash, run 1's second rounds, 6 answers an arm), the step on the
    //   essay: 23 days before, 0 of 6 as captured, 1 of 4 with `open_tasks` alone, 3 of 6 with these words; 9 days before,
    //   0 of 3, 5 of 5, 4 of 4; 37 days before, after a bad night, 0 in each (a gentle step); no essay line besides it.
    + 'A pursuit with open_tasks has tasks to get done for it by a day (due, days_left), the soonest first: when one '
    + 'is near, its step works on it, a part of what it still needs, and may say so in a few words ("…, due on 12 May"). '
    // 2026-12-23 (D-342 §97; the owner chose "Mornings see all dated tasks", after the close made the essay a task for no
    //   pursuit twice in three runs) — the owner's other dated tasks ahead. Replayed (deepseek-flash, run 4's second
    //   rounds, 6 answers an arm; an answer that looked something up first is not counted), the essay worked on: 9 days
    //   before, 0 of 4 as captured, 4 of 4 with these (the career step on it); 16 days, its pursuit due no step, 0 of 5,
    //   1 of 3 (a line of its own); 23 days, 0 of 5, 1 of 2; 30 days, 0 of 4, 1 of 6.
    + 'The read\'s tasks_ahead lists their other open tasks with a due day in the coming weeks (due, days_left), the '
    + 'soonest first: when one is near, give it a line of its own at a free time, or let the step of a pursuit it serves '
    + 'work on it, a part of what it still needs; say so in a few words ("…, due on 12 May"). '
    // 2026-12-05 (the owner: "go ahead add and after item 5", of many pursuits due on one day) — up to two marked
    //   (`STEPS_A_MORNING`): one a morning, pursuits due together took turns, two kept to Saturdays each every other one.
    // 2026-12-12 (D-342 §57; the owner: "the role of recued is to be the glue, and leave the decisions to the model &
    //   user") — with no order: the host keeps the turns, and which of the two fits the day is the model's (`sources.ts`).
    + 'Two marked: each its own line at its own time, in a different free part of the day, never at the same time as '
    + 'each other or as an item; when the day has room for only one, give only the one that fits it best. '
    + 'No step on any other pursuit, however much room the day has, and no line inviting me '
    + 'to fit one in: I chose how often each one comes up, and only the marked ones are due. '
    // 2026-12-02 (the owner: "go ahead with the order", the year time-lapse) — after a bad night the 15:00 strength
    //   session was eased 0 of 6 mornings (5 of 5 on 2026-11-30, before the step said why it was due), and the 3 with a
    //   run marked each suggested the run, once beside "take it easy this morning". Nothing here said what a bad night
    //   changes; the model had done it on its own (D-340's own ask: "looks like you had a bad sleep, I suggest we go easy
    //   today, I see the 3pm session scheduled today can be moved").
    + 'After a bad night (a state of my body in the read, such as short sleep or low recovery), go easy: say so in one '
    // 2026-12-12 (D-342 §57) — the one that suits a tired day, not the one marked first: with an order, after a short
    //   night the climb marked 1 came in 6 of 8 mornings, each in an answer that also eased the 15:00 strength session;
    //   with none, the book in 16 of 16 (D-342 §57).
    + 'line, suggest moving or lightening a demanding session, and give at most one marked step, the one that best '
    + 'suits a tired day, '
    // 2026-12-05 (the owner: "lets continue on the still to do items") — and its line says so: the rerun to the bad night
    //   gave "Piano practice at 11:00: 2 days since your last session…", the easing said only of parkrun. Replayed, the
    //   step said gentle 1 of 8 answers as "only as a gentle one", 12 of 12 with an example; with no pursuit or time in
    //   it, so it names neither for an owner it does not fit.
    + 'only as a gentle one whose line says so after its time (such as "…, gently: a short, easy session"), or leave it for another day. '
    // 2026-12-12 (D-342 §60; the owner: "tennis after swimming is not a good idea", then "go ahead") — nothing said a
    //   demanding step and a demanding session are not to touch: on a Monday with the 15:00 strength session, the climb
    //   came after it (16:00-19:00, or saying so) in 3 of 8 answers, 6 of 8 with the order §57 took off. With this, 1 of
    //   8 (at 18:00), none straight before or after, and the meditation still 8 of 8; after a short night the book still
    //   8 of 8 and the climb 0, and on a Sunday with no demanding session both still 8 of 8 (D-342 §60).
    + 'Never put a demanding step (a run, a climb, a hard session) straight before or after another demanding session '
    + 'the same day: give it in another part of the day, or not today. '
    // 2026-11-30 (the owner: "100 lessons in two years would be nice") — how far, and how fast (`progress_since`).
    + 'A pursuit\'s progress_since is its first progress on file: with its progress now, it shows how far I have come and how fast. '
    // 2026-11-30 (the owner: "good to have but … I am afraid it will keep repeating or happen too frequently") — only the
    //   pursuit the host marks: a long-term one, each at most once a season and one a month at most (`pursuit-milestones.ts`).
    //   The run opens fresh each morning and cannot keep "once" itself.
    // 2026-12-06 (the owner: "I think that should entirely comes from the model not by recued's prompt, which means how the
    //   model see the progress would influence the next suggestion", then "yes go ahead"; D-342 §40) — no kinds named.
    // 2026-12-06 (the owner: "do the still open items"; D-342 §41) — the milestone and its day, after "look into". "In one
    //   line suggesting I look into it, with a time" gave, live, "Piano milestone review at 10:00: … a good time to look into
    //   setting a target for a piece to play for the family": a session with no day, which the owner's yes kept as a
    //   milestone that day, overdue the next morning. Day 1's request replayed as it was (Qwen, 41 times): 14 lines led with
    //   a time to look into it, and the idea kept for the next review carried a day 14 times ("Look into it", "Look into a
    //   piano milestone"); once a mark of true read as missing data ("the required detail (milestones reached, upcoming
    //   milestones with dates) is not in the read"), and the whole morning was "Nothing to suggest today". With the line's
    //   form given only "for example", live mornings dropped "look into" ("- Learn piano: play a Grade 2 piece for your
    //   family by 25 December: …", so nothing was kept for the next review) or gave no clock time ("at a time that suits
    //   you"). As built, on four captured mornings: 26 of 26 answers gave "look into" the milestone, its day and a clock
    //   time; none led with a time, none said nothing. Live, both drives' yes kept a milestone dated ahead.
    // 2026-12-08 (D-342 §45; the owner: "go", to the review fix and to "why I do it" in it) — the mark, whatever it holds. Told
    //   "true when none is reached and no idea was given before", a mark listing reached milestones (§40) was read as one
    //   to give nothing for: replayed (Qwen, pace-live-a's Saturday, a pianist aiming at Grade 8 and a hobbyist, the marks
    //   swapped between them), a milestone idea 3 of 30 with `reached` in the mark, 24 of 24 without; no drive had reached
    //   one before its review, so none showed it. As built, with test 1's step words (§44): 17 of 18 with `reached`, 12 of
    //   12 with true, 6 of 6 with a last idea; the professional's ideas a grade on, by a day that keeps Grade 8 by 2028.
    + 'Suggest a milestone only for a pursuit marked review_milestone (true, or the milestones it has reached and the last '
    + 'idea given; either way, suggest one): one thing on its path to reach next and the day to reach it by, as why I do it, '
    + 'where I am with it, what I recorded of it, '
    + 'the milestones on its path if it has any (reached ones in review_milestone, those ahead as items with milestone) and '
    + 'why make fit now, in one line suggesting I look into it at a time, as "- <the pursuit>: look into <the milestone> by '
    + '<its day>, at <HH:MM>: <why now>"; the milestone is the thing to reach, never a session about it, and if I say yes, it '
    + 'becomes a milestone on that day. '
    // 2026-12-02 (the owner: "yes go ahead", the year time-lapse) — the piano had "Look into a Grade 2 piano exam" at all
    //   four of its reviews, a season apart: the run keeps nothing it said, so the host gives it the last idea
    //   (`PursuitMilestoneReviews.said`).
    + 'If the mark gives the last idea a review gave it (last_idea, on last_on), do not give that again: suggest a different '
    + 'milestone, or the next step toward that one. '
    // D-343 (the owner, 2026-11-15: "suggest an hour, more proactive"; the live run's four suggestions
    // named no time) — a time for what has none, in a stretch the day leaves free.
    + `Where an item has no time, or for a step on a pursuit, propose one: a time in a free stretch of ${span}, not `
    // D-343 (busy-day drive, 2026-11-15) — run 10 minutes ahead, "not already past" let through 16:30 in a
    // message that reached the owner at 16:31.
    + (agenda.head_start === true ? 'before this reaches me (allow 15 minutes from now) ' : 'one already past ')
    + 'and not over a timed item, and say why it fits (for example "- Spanish lesson at 12:00: you are '
    + 'free until the 17:00 call"). '
    // 2026-12-24 (D-342 §99; the owner: "yes do 1") — a session of it I planned is the step, not a reason for a second one.
    //   With "Guitar practice" 18:00 in the calendar the step was a session at 16:15; with a run at 06:00, a second at 11:45;
    //   with a club's run at 18:30, one at 08:00. Replayed on seven such days (deepseek-flash), the step was right in 0 of 62
    //   answers without these words and 61 of 61 with them; a lesson day still gets its practice (D-342 §99).
    + 'A timed item can already be a session of that pursuit I planned (such as "Piano practice" for learning piano, or a '
    + 'club\'s run for running): the step is then for that session, at its time, saying what to do in it, with no other '
    + 'session of it that day; once it is over, give that pursuit no step that day. A lesson someone teaches me is not such '
    + 'a session. '
    // 2026-12-25 (D-342 §106; the owner's yes to fixing "steps for 21:00 and 21:15, although the evening message comes at
    //   21:00") — a step is done before the evening asks about it. Asked again (deepseek-flash) on five mornings with a
    //   dinner from 19:00 to 21:00 and a free afternoon: at 21:00 or later in 7 of 18 answers as recorded, none of 22 now.
    //   A habit stays: 20:30 or 21:30 in 14 of 14, 19:30 with a check-in at 18:00 in 7 of 7. Without "its usual time",
    //   that 19:30 went to 16:00 or 17:00 in 4 of 4; without the last words, the step's line named the check-in.
    + eveningWords(agenda)
    + 'Give each its own time: two in one gap only if both fit in it, one after the other. '
    // D-343 (busy-day drives, 2026-11-15) — "free between the 18:30 Team review and the 20:00 Dentist" for
    // a gap that opened at 19:30, when the review ended.
    + 'Name a gap by when the item before it ends ("free from 19:30, after the team review"), not when it starts. '
    // D-343 (busy-day drive, 2026-11-15) — "it is unknown if you practiced this week" read the request's
    // own rule back to the owner.
    + 'Never tell me a day is unknown or unrecorded. Reply with the suggestions only, as a '
    + 'short list of plain lines, each starting with "- ", without bold (my notifications show it as asterisks): I '
    + 'already have the agenda, so do not repeat it. '
    + (agenda.names_private === true
      // D-340 slice 5 (§3.4) — Include private items: the owner chose to have them named in the
      // channels the stream goes to, so a private item or pursuit is suggested about like any other.
      ? 'This reply goes to my notifications, where I chose to have my private items named: you may name an item or '
        + 'pursuit marked private and suggest about it like any other. '
      : 'This reply goes to my notifications, which others may see. Leave out a pursuit marked private. Leave out any '
        + 'other item marked private unless a suggestion involves it, such as a clash; then write it only as "a reminder '
        + 'in Yours", with its time if it has one, and never its title, who it is for, or anything to do for it. '
        + 'A line that only says I have a reminder in Yours is not a suggestion. ')
    + 'If nothing is worth suggesting, say so in one line.'
    // 2026-12-05 (the owner: "add the notes box and read-only view to the list", then "go ahead with item 7") — the
    //   owner's own notes, after the rules: the request is the host's, and How often, Days of week, private items and the
    //   step's read-back depend on its rules, so the notes add to them and never replace them.
    + ((agenda.notes ?? '').trim().length > 0
      ? ' My own notes for these suggestions follow. Where one asks for something the rules above do not allow, such as '
        + `naming what they leave out or a step on a pursuit not marked, the rules hold. My notes: ${(agenda.notes ?? '').trim()}`
      : '');
};

/* 2026-11-30 — a pursuit's first progress on file (`progress_since`), and a milestone only for the pursuit the host
 *  marks (`review_milestone`): told nothing of either, a run that opens fresh would offer the same exam every morning. */
/** The Agenda's time as a cron line: every day, or on its weekday (cron counts Sunday as 0). A stream's
 *  start `SUGGESTIONS_HEAD_START_MS` ahead (D-340 slice 4): a weekly one that goes in its day's first
 *  minutes starts the day before. */
export const agendaSuggestionsCron = (agenda: Agenda): string => {
  const [hour, minute] = agenda.time.split(':').map(Number) as [number, number];
  const start = hour * 60 + minute - (agenda.head_start === true ? SUGGESTIONS_HEAD_START_MS / 60_000 : 0);
  const at = (start + 1440) % 1440; const dayBefore = start < 0;
  return `${at % 60} ${Math.floor(at / 60)} * * ${agenda.frequency === 'weekly' ? ((agenda.weekday - (dayBefore ? 1 : 0)) % 7 + 7) % 7 : '*'}`;
};

interface Record {
  readonly schedule_id?: string;
}

export interface AgendaSuggestions {
  /** After a save: bring the managed schedule in line with the Agenda's settings, making it if the
   *  suggestions are on and it is missing. */
  sync(agenda: Agenda): Promise<void>;
  /** From the Agenda's tick: the same, when what the schedule should be has changed since this
   *  process last brought it in line (a Recued update reworded the request, the server's zone
   *  moved), and never making one. ⛔ A conversation the owner deleted comes back at their next
   *  save only, as before: a restart must not bring back what they removed. */
  refresh(agenda: Agenda): Promise<void>;
  /** The conversation the suggestions run in, while their schedule exists. */
  conversation(): string | undefined;
  /** D-340 slice 4 — their schedule, while it exists: the stream reads its finished run. */
  scheduleId(): string | undefined;
  /** D-342 §5 — whether a turn is the suggestions' own run: one of the managed schedule's, by its id. */
  isOwnRun(source: ExecutionSource | undefined): boolean;
  /** D-340 slice 2 — whether a schedule is these suggestions' own: the daily stream's and the weekly
   *  stream's are both managed by the Agenda, and each gate answers for its own. */
  owns(schedule_id: string): boolean;
  /** For the done notices: the Agenda's own run decides whether its suggestions are sent. */
  doneGate: PromptScheduleDoneGate;
}

export const createAgendaSuggestions = (deps: {
  db: Database.Database;
  /** Late: the chat is composed before the Agenda, and a server without it has no schedules. */
  schedules: () => PromptSchedules | undefined;
  readSetting: <T>(key: string, fallback: T) => T;
  writeSetting: (key: string, value: unknown) => void;
  timeZone: () => string;
  /** The state of the Agenda's own run that went (or was skipped) at or after an instant, if any. */
  agendaRunSince: (at: number) => 'sent' | 'skipped' | 'pending' | undefined;
  /** D-340 ruling 13 — whether these suggestions are a stream's: they then go inside its message or, when
   *  it went without them, stay in Today and their conversation; never a notification of their own. */
  streaming?: () => boolean;
  /** D-340 slice 2 — the setting that keeps its schedule's id: the Agenda's (the daily stream's,
   *  once the streams take over) by default, and the weekly stream's for its own. */
  key?: string;
}): AgendaSuggestions => {
  const KEY = deps.key ?? AGENDA_SUGGESTIONS_KEY;
  const scheduleOf = (): { schedule_id: string; session_id: string } | undefined => {
    const id = deps.readSetting<Record>(KEY, {}).schedule_id;
    if (typeof id !== 'string') return undefined;
    return deps.db.prepare('SELECT schedule_id, session_id FROM chat_prompt_schedules WHERE schedule_id = ?').get(id) as
      { schedule_id: string; session_id: string } | undefined;
  };
  /** What the schedule should be now: what a save would write. A save marks it, so its tick
   *  writes nothing more. */
  const wanted = (agenda: Agenda): string => JSON.stringify([agenda.enabled && agenda.suggestions,
    agendaSuggestionsPrompt(agenda), agendaSuggestionsCron(agenda), deps.timeZone()]);
  let applied: string | undefined;
  // One at a time: a save and a tick that both update the schedule would race its revision.
  let queue: Promise<void> = Promise.resolve();
  const serially = (work: () => Promise<void>): Promise<void> => {
    const next = queue.then(work, work); queue = next.catch(() => {}); return next;
  };
  const apply = async (agenda: Agenda, make: boolean): Promise<void> => {
    const schedules = deps.schedules();
    if (!schedules) return;
    const saved = scheduleOf();
    let current: PromptSchedule | undefined = saved ? await schedules.get(saved.schedule_id) : undefined;
    if (!(agenda.enabled && agenda.suggestions)) {
      if (current?.enabled) await schedules.control('pause', { schedule_id: current.schedule_id, expected_revision: current.revision }, false, { managed: true });
      return;
    }
    const definition = { title: AGENDA_SUGGESTIONS_TITLE, prompt: agendaSuggestionsPrompt(agenda),
      time_zone: deps.timeZone(), cron_expression: agendaSuggestionsCron(agenda) };
    if (!current) {
      if (!make) return;
      const made = await schedules.create({ ...definition, mode: 'recurring', notify_on_done: true },
        `agenda-suggestions:${randomUUID()}`, false, { managed_by: 'agenda' });
      if (made) deps.writeSetting(KEY, { schedule_id: made.schedule_id });
      return;
    }
    if (current.title !== definition.title || current.prompt !== definition.prompt || current.time_zone !== definition.time_zone
      || current.cron_expression !== definition.cron_expression || current.notify_on_done !== true) {
      current = await schedules.update({ schedule_id: current.schedule_id, expected_revision: current.revision,
        ...definition, notify_on_done: true }, false, { managed: true }) ?? current;
    }
    if (!current.enabled) await schedules.control('resume', { schedule_id: current.schedule_id, expected_revision: current.revision }, false, { managed: true });
  };
  return {
    sync: agenda => serially(async () => { await apply(agenda, true); applied = wanted(agenda); }),
    refresh: agenda => serially(async () => {
      const now = wanted(agenda);
      if (now === applied) return;
      await apply(agenda, false); applied = now;
    }),
    conversation: () => scheduleOf()?.session_id,
    scheduleId: () => scheduleOf()?.schedule_id,
    owns: schedule_id => scheduleOf()?.schedule_id === schedule_id,
    isOwnRun: source => source?.channel === 'schedule' && 'prompt_schedule' in source && source.prompt_schedule !== undefined
      && source.prompt_schedule.schedule_id === scheduleOf()?.schedule_id,
    doneGate(schedule, run) {
      if (schedule.managed_by !== 'agenda') return 'notify';
      // The Agenda goes at the same minute; quiet hours can carry it later. A day it sent nothing
      // gets no suggestions either.
      const state = deps.agendaRunSince(run.due_at - 5 * 60_000);
      // D-340 ruling 13 — a stream's: inside its message, or quiet once it went without them. ⛔ Not
      // skipped before it goes: a skip claims them, and the message would then find none to carry.
      if (deps.streaming?.() === true) return state === 'sent' || state === 'skipped' ? 'skip' : 'wait';
      return state === 'sent' ? 'notify' : state === 'skipped' ? 'skip' : 'wait';
    },
  };
};
