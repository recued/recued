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
  notes?: string };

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
    + 'saying in a few words why it is due today from its suggest_step: how long since I last did it (its days_since), or, '
    + 'with none, that it is a good day to start (for example "- Piano practice at 11:00: 8 days since your last session, '
    + 'and you are free from 10:30"). '
    // 2026-12-08 (D-342 §44; the owner: "will that added example steer model differently? … I am worry that the example is
    //   already an answer to a suggestion", then "go") — how much and what, by the step's purpose, with no case named: an
    //   example is an answer the model copies, and caps a stronger model at it. Replayed on pace-live-a's Saturday and
    //   tick-live-b's Friday (Qwen; a pianist aiming at Grade 8 at one level since March or since November, a hobbyist, an
    //   exam three weeks off, 46 and 47 days off), 4 to 6 answers an arm: after a long gap, an easy way back in 7 of 14 with
    //   these words, 10 of 14 with an example of the case ("after a long gap, a small, easy way back in", whose lines came
    //   back in stock words, "a short, easy restart", and once told of "the passages that felt rough yesterday", which no
    //   record said), about 3 of 16 with neither; without the purpose, "An hour on the Grade 5 pieces" after 46 days off. No
    //   hobbyist pushed and no normal day made bigger or smaller under any of them; nothing quoted back.
    + 'Shape each step from what I recorded, how long it has been and why I do it, as a good coach would for me today, so '
    + 'that I am likely to do it and it moves me toward why I do it: how much to do and what, not only when. '
    // 2026-12-05 (the owner: "go ahead with 1 and 2", of a teen's "Become a lawyer" set in grade 10: "reaching at the end
    //   will be a huge sucess") — a pursuit's part_of names the bigger pursuits it is part of (`sources.ts`). The morning
    //   was never told what Part of means, so a step on "Debate club" could not say it was toward becoming a lawyer.
    + 'A marked pursuit with part_of is part of those bigger pursuits, the nearest first: its line also says in a few words '
    + 'which one it works toward (for example "- Debate practice at 16:30: 7 days since your last session, toward becoming '
    + 'a lawyer"). '
    // 2026-12-07 (D-342 §42 slice 2; the owner: "a two hour out of 30 hour piano practice with 10 more days to Xmas, it is
    //   logical to push more right?", then "do slice 2") — what a marked pursuit's pace (`pursuit-pace.ts`) does to its line.
    //   Replayed on the season's mornings, each state as the host gives it: without words the pace sized no step and its
    //   offer never came. Told only "one line more", the offer came 0 of 3 and once after a bad night; its form in my own
    //   words came back as "my pace"; "<what is needed>" gave the amount left, not a rate; without "and only then" an
    //   offer came with no mark; without "one gentle step", a bad night got a bigger step and the offer.
    + 'A marked pursuit with pace has a number to reach by a day: pace gives what is left (to_go, in its unit), the '
    + 'days left, what they need a day or a week (needed), what my own numbers show I have done (so_far), and where '
    + 'that leaves me (state). On its line, after why it is due: on_track, nothing more, or that I am on track; behind '
    + 'or far_behind, make the step itself a little bigger than usual (such as a longer session, naming no length the '
    + 'read does not give) and say in a few words what is left and the days left; unknown, what the days left need, as '
    + 'needed gives it, never that I am behind; not_current, nothing of it. With offer_smaller, and only then, give a '
    + 'line of its own right after the step, as "- <the pursuit>: <needed> <its unit> a <day or week> by <its day> is '
    + 'more than twice your <so_far> so far; would you rather aim for less by then, or a later date?", for me to '
    + 'decide. Pace never adds a step, and after a bad night it changes nothing: one gentle step, with no bigger step '
    + 'and no offer. '
    // 2026-12-06 (D-342 §36; the owner: "so if the reason is I dont have the time/mood today, model can suggest again, but
    //   I hated it, model will suggest something else?", then "yes go ahead") — what came of a step decides the next.
    + 'Read what I said no to before you suggest: after a reason about the day (no time, not in the mood), the same can come '
    + 'again another day; after one about the thing itself (I hated it), suggest something else for that pursuit. A no with '
    + 'no reason means not now. A step I never answered (no_answer) comes again only in other words, or as another step. '
    // 2026-12-06 (D-342 §39; the owner: "yes go ahead", to milestones as dated parts) — a date on the path.
    + 'A pursuit with milestone is a dated checkpoint on the path of the pursuits it is part of: never a step of its own; '
    + 'when it is near (its milestone days_left), a step toward it may say so in a few words ("…, the LSAT in 5 weeks"). '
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
    + 'free until the 17:00 call"). Give each its own time: two in one gap only if both fit in it, one after the other. '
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
