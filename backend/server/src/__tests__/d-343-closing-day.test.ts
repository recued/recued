/** D-343 slice 3 (§3.3, rulings 5, 6 and 12) — the closing instructions ride the turn that replies
 *  to the owner's Agenda, or their evening notice, quoting it: record what they report in one
 *  `episode.record` call for the day the notice is about, tick off what has its own done, ask about
 *  what they left out, and say what was recorded. The host reads the day off the notice's title on
 *  the turn's clock. A turn that quotes nothing of the kind carries nothing.
 *
 *  ⛔ The packet is read off the AI call, through the real chat store, messenger bridge, notices,
 *  turn queue and orchestrator, as `d-338-notices.test.ts` reads it. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { createMiddlewareRegistry } from '@recued/middleware';
import { registerFirstPartyMiddlewares } from '@recued/middleware-recued';
import type { AIOutput, ChatMessage, ChatPlanRecord, SituationFact } from '@recued/contracts';
import { TIER1_TOOL_DESCRIPTORS } from '@recued/contracts';
import { planApproval } from '@recued/gateway';
import type { NotificationMessage } from '@recued/notification';
import { LLMError } from '@recued/llm';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';
import { createSqliteChatPlanStore } from '../storage/chat-plan-store.js';
import { ACTED_ON_ACTIONS_MAX, ACTED_ON_OUTCOME_WORDS, actedOnActionEntry, actedOnActions, remadeActedOnActions } from '../chat-turn-carry.js';
import { createChatOrchestrator } from '../chat-orchestrator.js';
import { withQueuedChatTurns } from '../chat-turn-queue.js';
import { handleSend } from '../chat-handler.js';
import { createChatMessengerBridge } from '../chat-messenger-bridge.js';
import {
  conversationHoldsNotices, createChatNotices, createNoticeConversationOpener, noticeQuoteText, WAITING_TO_GO_LEFT_OUT,
} from '../chat-notices.js';
import { createEmailCloseDay } from '../email-close-day.js';
import { CLOSING_ITEMS_MAX, DATE_STANDS_STEP, MILESTONE_AHEAD_STEP, closingContinuedNote, closingRecordedNote, dayRecordWaits, closingToolNames, closingDayLine, closingDayNote, closingFollowUpNote, createOpenClosings, quotedClosingDay, withoutClosingNotes, withRecorded, withStatementsMark } from '../chat-closing-day.js';
import { RECORDED_DAY_INSTRUCTION } from '../chat-recorded-day.js';
import { closingSaidUntil, closingStatementsOf, closingToolSteps, keptClosingItems, withDueAhead, type ClosingItem, type ClosingQuote } from '../chat-closing-day.js';
import { NETWORK_RETRY_DELAY_MS, SOURCE_PAUSE_WAIT_MS, sourcePauseWait } from '../chat-turn-executor.js';
import { notAskedYetMessage } from '../chat-carries-on.js';
import { __clearUnfoldedUserMessages, appendUnfoldedUserMessage, markStatementActedOn, peekActedOnUserStatements, peekUnfoldedUserMessages,
  remakeStatementActions, statementMark } from '../chat-rolling-brief.js';
import { createSituationQuery } from '../situations/query.js';
import { createSituationAccess } from '../situations/access.js';
import { createScheduledSituations } from '../situations/scheduled-situations.js';
import { createSituationStore } from '../storage/situation-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { createContractStore } from '../storage/contract-store.js';
import { autoRegisterRecuedBuiltinSources } from '../work-entity-source-boot.js';

// 2026-12-16 (D-342 §82) — the ask-once step's sentence that an item named in words said of another is mentioned.
const OTHER_ITEM = 'An item they name is mentioned, even in words they said of another ("we ran the parkrun" mentions the parkrun); '
  + 'one they do not name is left out, however likely it is that they did it. ';
// 2026-12-24 (D-343 §10.61) — what the record's call does to what it records as done: until then "ticks off each task", alone.
const CLOSES = 'That call also closes what it records as done (a task is ticked off, a bill or other commitment marked done, a booking completed): '
  + 'do not call work.update for it.';
// 2026-12-20 (D-342 §91) — a next target the owner names is the pursuit's own: beside "Anything else they ask for (a new
//   pursuit …)", and after the record's yes.
const NEXT_TARGET = 'A next target they give for one of their pursuits, even one they say they reached or are done with, is that '
  + 'pursuit\'s new target, not a new pursuit and not its end: set it on that pursuit with work.update, the number as `attributes.target` '
  + 'and its day, if they give one, as `dates` ({"target_on": "YYYY-MM-DD"}), both in the one call, with `title`, its new name, if its '
  + 'name says the old target.';
// 2026-12-23 (D-343 §10.57) — where they now stand, with no number: the progress step's last sentence.
const WHERE_THEY_STAND = ' If they say where they now stand with a pursuit or one of its milestones (a place won '
  + 'on a course, an application in, a training or a role they are on or start) and the pursuit\'s where I am '
  + 'does not say it, also update the pursuit with work.update in this turn, without waiting for the record: '
  + 'its `attributes.where_i_am` alone, set to where they stand now, from their words and with the dates it '
  + 'means (Accepted onto the night course, from 6 March 2028), not the story of their day; a milestone\'s '
  + 'news goes in the where I am of the pursuit it is a milestone of. A step they did, a day\'s practice or a '
  + 'lesson is not where they stand.';
// 2026-12-23 (D-343 §10.58) — a milestone their news leaves out of reach by its date: the step's sentence after it.
const MILESTONE_DATE = ' If where they now stand means a milestone of that pursuit can no longer be reached by '
  + 'its date (a role that only comes after a training starting later), also ask, beside the day\'s record and '
  + 'even before that date comes, whether to move it to a date you propose that fits, naming the milestone and '
  + 'the date; on their yes, move it with work.update (`dates`: {"target_on": "YYYY-MM-DD"}), sent alone.';
const quoting = (text: string, role = 'notice', after = ''): string =>
  `${JSON.stringify({ reply_to: { message_id: 'notice:1', role, text }, message: 'Did the run, skipped Spanish.' })}${after}`;

describe('D-343 (the owner, 2026-11-14; ruling 24, 2026-11-30) — ask once about what was left out, then one record', () => {
  const items = [{ title: 'Spanish lesson', ref: { collection: 'task', id: 't1' } }, { title: 'Learn guitar', ref: { collection: 'asset', id: 'a1' } }];
  const itemsOf = async () => items;
  const evening = quoting('Close the day · Sat 7 Nov\nDue · Spanish lesson\n\nPursuit: Learn guitar\n\nReply to this with what you did.');
  it('asks once and records nothing yet, then the plain answer carries the day and its items again and closes it', async () => {
    let at = 0; const open = createOpenClosings(() => at);
    const first = await open.begin('s1', evening, '2026-11-07', itemsOf);
    expect(first.line).toContain('ask once about the ones they left out');
    // D-343 ruling 24 — the ask holds the record only: what else they asked for goes ahead.
    expect(first.line).toContain(`record nothing until they answer. ${OTHER_ITEM}When they answer, record without asking again`);
    expect(first.line).not.toContain('change nothing');
    expect(first.line).toContain(CLOSES);
    open.end('s1', first.closing, []);
    // Their answer quotes nothing: it gets the notice and its refs again.
    at = 60_000; const answer = await open.begin('s1', 'Leave the guitar out.', '2026-11-07', itemsOf);
    expect(answer.line).toBe(closingFollowUpNote(first.closing!.quote, items, false, true));
    expect(answer.line).toContain('- Learn guitar {"collection":"asset","id":"a1"}');
    // D-343 ruling 24 — asked once: the answer closes the day, leaving out what is still not mentioned.
    expect(answer.line).toContain('Close it now:\n1. Do not ask about the items again: record now, from everything '
      + 'they said about the day and the days ahead, in their first reply as in this answer, leaving out any item '
      + 'they did not mention.');
    expect(answer.line).not.toMatch(/change nothing|Once you know how each item went|ask about it/u);
    // The record proposed: the closing is over, and the next message carries nothing.
    open.end('s1', answer.closing, ['episode.record']);
    expect((await open.begin('s1', 'Thanks!', '2026-11-07', itemsOf)).line).toBe('');
  });
  it('while its record waits, a change carries the items and replaces it; once settled, nothing', async () => {
    let waits = true; const open = createOpenClosings(() => 0, async () => waits);
    const first = await open.begin('s1', evening, '2026-11-07', itemsOf);
    open.end('s1', first.closing, ['episode.record']);
    const change = await open.begin('s1', 'Oh, and I went for a walk too.', '2026-11-07', itemsOf);
    expect(change.line).toContain('waits for their approval. If this changes what to record, propose the whole day again');
    expect(change.line).toContain('it replaces the one waiting');
    // 2026-12-04 — proposed again, something they did on another day keeps its day.
    //   2026-12-23 (D-343 §10.55) — or something that happened then.
    expect(change.line).toContain('; something they did, or that happened, on another day, with that day as its '
      + 'record\'s `day`. That call also closes what it records as done');
    expect(change.line).toContain('- Learn guitar {"collection":"asset","id":"a1"}');
    open.end('s1', change.closing, ['episode.record']);
    // Approved (or refused): nothing waits, so a thank-you carries nothing.
    waits = false;
    expect((await open.begin('s1', 'Thanks!', '2026-11-07', itemsOf)).line).toBe('');
  });
  it('takes a reply to today\'s morning notice as a plan, not a close, until a record is proposed', async () => {
    // D-343 (the owner's app day, 2026-11-15) — moving the plumber call from the morning's "Your day"
    // left the chat asking at 9:00 whether the plumber call had happened.
    const morning = quoting('Your day · Sat 7 Nov\nAgenda\nDue · Call the plumber\nDue · Spanish lesson');
    const open = createOpenClosings(() => 0, async () => true);
    const plan = await open.begin('s', morning, '2026-11-07', itemsOf);
    expect(plan.line).toContain('If the message tells you how that day went, close it');
    open.end('s', plan.closing, ['work.update']);
    expect((await open.begin('s', 'What do I still have left today?', '2026-11-07', itemsOf)).line).toBe('');
    // Its day reported from it, a record proposed: it is a close, carried on as one.
    const report = await open.begin('s', morning, '2026-11-07', itemsOf);
    open.end('s', report.closing, ['episode.record']);
    expect((await open.begin('s', 'Oh, and a walk too.', '2026-11-07', itemsOf)).line).not.toBe('');
    // 2026-12-05 (the owner: "do the still open items") — one that asked about the day and changed nothing stays for its
    //   answer, which has the items' refs and no steps; the closing-day drive's "I didn't call the plumber, leave it out."
    //   had no note, and its record cited no task (HEAD right 1 of 3).
    const asked = await open.begin('s2', morning, '2026-11-07', itemsOf);
    open.end('s2', asked.closing, ['request.dissection']);
    const answer = await open.begin('s2', 'I didn\'t call the plumber, leave it out.', '2026-11-07', itemsOf);
    expect(answer.line).toBe('\n[If this tells you how the day of their notice “Your day · Sat 7 Nov” went (2026-11-07), and you record it: one '
      + 'episode.record call with day 2026-11-07, each item done or skipped in their words with its ref, anything else they did as a record of its own with no item, '
      + 'nothing for one they said to leave out; '
      + 'that call also closes what it records as done (a task, a bill or other commitment, a booking). Its items, each with its ref:\n- Spanish lesson {"collection":"task","id":"t1"}\n'
      + '- Learn guitar {"collection":"asset","id":"a1"}]');
    expect(answer.line).not.toContain('ask once');
    expect(withoutClosingNotes(`I didn't call the plumber, leave it out.${answer.line}`)).toBe('I didn\'t call the plumber, leave it out.');
    // Its answer recorded nothing either: the next message has no note. One that records is a close, carried on as one.
    open.end('s2', answer.closing, []);
    expect((await open.begin('s2', 'Thanks.', '2026-11-07', itemsOf)).line).toBe('');
    const again = await open.begin('s3', morning, '2026-11-07', itemsOf);
    open.end('s3', again.closing, []);
    const recorded = await open.begin('s3', 'Leave the plumber out.', '2026-11-07', itemsOf);
    open.end('s3', recorded.closing, ['episode.record']);
    expect((await open.begin('s3', 'Oh, and a walk too.', '2026-11-07', itemsOf)).line).toContain('waits for their approval');
    // A write it held carries no close on: no note for the turn after its yes.
    const held = await open.begin('s4', morning, '2026-11-07', itemsOf);
    open.end('s4', held.closing, []);
    expect((await open.begin('s4', 'Approved: Change a thing you own.', '2026-11-07', itemsOf, true)).line).toBe('');
    // A morning notice about a day already past is a late close, as before.
    const late = createOpenClosings(() => 0);
    const past = await late.begin('s', morning, '2026-11-09', itemsOf);
    late.end('s', past.closing, []);
    expect((await late.begin('s', 'Leave the guitar out.', '2026-11-09', itemsOf)).line).not.toBe('');
  });
  it('ends on a reply that quotes something else, after two answers, or after a day', async () => {
    let at = 0; const open = createOpenClosings(() => at);
    const asked = async () => { const first = await open.begin('s', evening, '2026-11-07', itemsOf); open.end('s', first.closing, []); };
    await asked();
    expect((await open.begin('s', quoting('Due today\nRenew passport'), '2026-11-07', itemsOf)).line).toBe('');
    expect((await open.begin('s', 'Leave it out.', '2026-11-07', itemsOf)).line).toBe('');
    await asked();
    for (const n of [1, 2]) {
      const turn = await open.begin('s', `Answer ${String(n)}`, '2026-11-07', itemsOf);
      expect(turn.line).not.toBe(''); open.end('s', turn.closing, []);
    }
    expect((await open.begin('s', 'Answer 3', '2026-11-07', itemsOf)).line).toBe('');
    await asked(); at += 24 * 3_600_000 + 1;
    expect((await open.begin('s', 'Much later', '2026-11-07', itemsOf)).line).toBe('');
    // Another conversation never sees it.
    at = 0; await asked();
    expect((await open.begin('other', 'Leave it out.', '2026-11-07', itemsOf)).line).toBe('');
  });
  // 2026-12-02 (the year time-lapse) — the evening's first call was the progress update alone; held for the owner's
  //   yes, it ended the turn before the record, and the turn after the yes ran with no note: "Day recorded.", nothing
  //   recorded (2 of 52 evenings).
  // 2026-12-02 (the owner: "go ahead with 1 and 2") — a close with a pursuit's target, its day recorded: the turns after its
  //   record's yes carried no note, the close being over. Live, one recorded the day again after an ending's yes (1 of 6),
  //   and one never made the progress update it had sent after the record (1 of 3).
  it('tells the turns after a target close\'s record that the day is recorded, while its follow-ups last, and no other close', async () => {
    const toward = { title: 'Learn Spanish', ref: { collection: 'asset', id: 'p1' }, progress: 'progress 19 units; target 20 units',
      has_target: true as const };
    const itemsWith = async () => [toward];
    let recorded = true;
    const open = createOpenClosings(() => 0, async () => false, () => recorded);
    const first = await open.begin('s', evening, '2026-11-07', itemsWith);
    open.end('s', first.closing, ['episode.record']);
    const note = closingRecordedNote(first.closing!.quote, true);
    expect(note).toBe('\n[The close of their notice “Close the day · Sat 7 Nov”, about 2026-11-07, is recorded: do not record that day '
      // 2026-12-25 (D-343 §10.66) — nor is something they now want left out of it a second record.
      + 'again, only something new they tell you of it, or one they now want left out (`left_out`). When they say they are done with a pursuit '
      + 'they reached, end it with '
      + `work.update and \`ended_as\` (\`reached\`), sent alone; reaching its target alone does not end it. ${NEXT_TARGET}]`);
    // A turn that carries on after an approval: no ending until they said they are done with it (live: ended unasked, 4 of
    //   17). 2026-12-11 (D-342 §56 slice 2) — done with it, not reached it: reaching a target ends nothing.
    const carried = closingRecordedNote(first.closing!.quote, false);
    expect(carried).toBe('\n[The close of their notice “Close the day · Sat 7 Nov”, about 2026-11-07, is recorded: do not record that '
      + 'day again. End a pursuit only once they have said they are done with it.]');
    // The turn after the record's yes, the close's own records still.
    expect(await open.begin('s', 'Approved: Record your day.', '2026-11-07', itemsWith, true)).toEqual({ line: carried, records_from: first.closing!.quote });
    // The owner's answer, the turn after an ending's yes, one more message; then the close is over.
    expect((await open.begin('s', 'Yes, I finished the course.', '2026-11-07', itemsWith)).line).toBe(note);
    expect((await open.begin('s', 'Approved: Change a thing you own.', '2026-11-07', itemsWith, true)).line).toBe(carried);
    expect((await open.begin('s', 'Thanks!', '2026-11-07', itemsWith)).line).toBe(note);
    expect((await open.begin('s', 'Anything else on today?', '2026-11-07', itemsWith)).line).toBe('');
    // What the owner said is kept without it.
    expect(withoutClosingNotes(`Yes, I finished the course.${note}`)).toBe('Yes, I finished the course.');
    expect(withoutClosingNotes(`Approved: Change a thing you own.${carried}`)).toBe('Approved: Change a thing you own.');
    // Its record refused, the day not recorded: nothing, as before. Nor for a close with no target.
    recorded = false;
    const refused = await open.begin('s2', evening, '2026-11-07', itemsWith);
    open.end('s2', refused.closing, ['episode.record']);
    expect((await open.begin('s2', 'Denied: Record your day.', '2026-11-07', itemsWith, true)).line).toBe('');
    expect((await open.begin('s2', 'Why not?', '2026-11-07', itemsWith)).line).toBe('');
    recorded = true;
    const plain = await open.begin('s3', evening, '2026-11-07', itemsOf);
    open.end('s3', plain.closing, ['episode.record']);
    expect((await open.begin('s3', 'Approved: Record your day.', '2026-11-07', itemsOf, true)).line).toBe('');
    expect((await open.begin('s3', 'Thanks!', '2026-11-07', itemsOf)).line).toBe('');
    // A record that still waits for the owner keeps its own note.
    const waiting = createOpenClosings(() => 0, async () => true, () => true);
    const asked = await waiting.begin('s4', evening, '2026-11-07', itemsWith);
    waiting.end('s4', asked.closing, ['episode.record']);
    expect((await waiting.begin('s4', 'Add the walk too.', '2026-11-07', itemsWith)).line).toContain('waits for their approval');
  });

  // 2026-12-05 (the owner: "go ahead", the year on ff288013de) — week 30's answer to whether Spanish was reached came after
  //   the turn holding the record had taken the close's statements, and rode into every later evening: from week 33 the
  //   model proposed ending the piano 10 times. What the owner sends a close after its record is the close's too.
  it('gives the messages the owner sends a close after its record made the close\'s statements to take, and no other', async () => {
    const toward = { title: 'Learn Spanish', ref: { collection: 'asset', id: 'p1' }, progress: 'progress 19 units; target 20 units',
      has_target: true as const };
    const itemsWith = async () => [toward];
    let recorded = true;
    const open = createOpenClosings(() => 0, async () => false, () => recorded);
    const mark = { gen: 0, seq: 3 };
    // A close with a pursuit's target, its first turn's mark kept: the turn after the record's yes takes them on the record.
    const first = await open.begin('s', evening, '2026-11-07', itemsWith);
    open.end('s', withStatementsMark(first.closing, mark), ['episode.record']);
    const close = { from: mark, quote: first.closing!.quote };
    expect((await open.begin('s', 'Approved: Record your day.', '2026-11-07', itemsWith, true)).statements).toEqual(close);
    // The answer to whether they reached it, and the next, with the recorded note: taken as they begin.
    expect((await open.begin('s', 'Yes, that was the whole course.', '2026-11-07', itemsWith)).statements).toEqual({ ...close, recorded: true });
    expect((await open.begin('s', 'Approved: Change a thing you own.', '2026-11-07', itemsWith, true)).statements).toEqual(close);
    expect((await open.begin('s', 'Thanks!', '2026-11-07', itemsWith)).statements).toEqual({ ...close, recorded: true });
    // 2026-12-24 (D-347 §18) — the turn after another of the evening's yeses, which holds no record: the day's is made.
    expect((await open.begin('s', 'Approved: Move the plumber.', '2026-11-07', itemsWith, true, false)).statements).toEqual({ ...close, recorded: true });
    // Past its follow-ups, the message that ends it is the close's last; the next is no close's.
    expect(await open.begin('s', 'Anything else on today?', '2026-11-07', itemsWith)).toEqual({ line: '', statements: { ...close, recorded: true } });
    expect(await open.begin('s', 'And tomorrow?', '2026-11-07', itemsWith)).toEqual({ line: '' });
    // A close with no target: the message that ends it.
    const plain = await open.begin('s2', evening, '2026-11-07', itemsOf);
    open.end('s2', withStatementsMark(plain.closing, mark), ['episode.record']);
    expect(await open.begin('s2', 'That\'s everything for today.', '2026-11-07', itemsOf))
      .toEqual({ line: '', statements: { from: mark, quote: plain.closing!.quote, recorded: true } });
    // Its record refused, the day not recorded: it holds nothing, and nothing is taken.
    recorded = false;
    const other = await open.begin('s5', evening, '2026-11-07', itemsWith);
    open.end('s5', withStatementsMark(other.closing, mark), ['episode.record']);
    expect((await open.begin('s5', 'Approved: Move the plumber.', '2026-11-07', itemsWith, true, false)).statements).toEqual({ from: mark, quote: other.closing!.quote });
    const refused = await open.begin('s3', evening, '2026-11-07', itemsWith);
    open.end('s3', withStatementsMark(refused.closing, mark), ['episode.record']);
    expect(await open.begin('s3', 'Why not?', '2026-11-07', itemsWith)).toEqual({ line: '' });
    // A close that took no mark has none to take from.
    recorded = true;
    const unmarked = await open.begin('s4', evening, '2026-11-07', itemsOf);
    open.end('s4', unmarked.closing, ['episode.record']);
    expect(await open.begin('s4', 'Thanks!', '2026-11-07', itemsOf)).toEqual({ line: '' });
  });

  // 2026-12-04 (the owner: "fix the remaining case") — the progress sent back behind the record, named by its call until a
  //   call makes it. Told in general ("If a pursuit's progress they gave is not updated yet … update it now"), the turn
  //   after the record's yes asked whether the pursuit was reached, and the number was never kept (live, 1 of 8).
  it('names a pursuit\'s update a close sent back in its notes after, until a call makes it, a close with no target too', async () => {
    let recorded = false;
    const open = createOpenClosings(() => 0, async () => false, () => recorded);
    const progress = { kind: 'asset', id: 'p1', readings: { progress: { value: 20, unit: 'units' } }, attributes: { where_i_am: 'Finished unit 20' } };
    const sent = { tool_name: 'work.update', args: progress, status: 'error', reason: 'not_asked_yet' };
    const named = ' This change was sent back as not asked yet and not made since: work.update {"kind":"asset","id":"p1",'
      + '"readings":{"progress":{"value":20,"unit":"units"}},"attributes":{"where_i_am":"Finished unit 20"}}. Make it now, as it was.';
    // The reply: the record held, the progress sent back behind it, in a close with no target.
    const first = await open.begin('s', evening, '2026-11-07', itemsOf);
    open.end('s', first.closing, ['episode.record']);
    open.noteCalls('s', [{ tool_name: 'episode.record', args: {}, status: 'error', reason: 'awaiting_approval' }, sent]);
    recorded = true;
    // The turn after the record's yes: the day recorded, the change named, nothing of endings.
    const after = await open.begin('s', 'Approved: Record your day.', '2026-11-07', itemsOf, true);
    expect(after.line).toBe(closingRecordedNote(first.closing!.quote, false, { target: false, sentBack: [{ tool_name: 'work.update', args: progress }] }));
    expect(after.line).toBe('\n[The close of their notice “Close the day · Sat 7 Nov”, about 2026-11-07, is recorded: do not record that '
      + `day again.${named}]`);
    expect(withoutClosingNotes(`Approved: Record your day.${after.line}`)).toBe('Approved: Record your day.');
    // Made (proposed, waiting for the owner): let go, and the turn after that yes has nothing to say.
    open.noteCalls('s', [{ tool_name: 'work.update', args: progress, status: 'error', reason: 'awaiting_approval' }]);
    expect((await open.begin('s', 'Approved: Change a thing you own.', '2026-11-07', itemsOf, true)).line).toBe('');
    // Before the record: a turn carrying on names it too. A call changing another field of it does not make it; one sent
    // back twice is named once. 2026-12-05 — an ending sent back is named too, on its condition, by its `ended_as` alone.
    const s2 = await open.begin('s2', evening, '2026-11-07', itemsOf);
    open.end('s2', s2.closing, ['work.create']);
    open.noteCalls('s2', [sent, sent, { tool_name: 'work.update', args: { kind: 'asset', id: 'p1', attributes: { where_i_am: 'Unit 20' } }, status: 'ok' },
      // An ending is sent back before its handler could refuse it beside another field, so it may carry one.
      { tool_name: 'work.update', args: { kind: 'asset', id: 'p2', ended_as: 'reached', attributes: { where_i_am: 'Done' } }, status: 'error',
        reason: 'not_asked_yet' }]);
    const carried = await open.begin('s2', 'Approved: Add a task.', '2026-11-07', itemsOf, true);
    const ending = { kind: 'asset', id: 'p2', ended_as: 'reached' };
    expect(carried.line).toBe(closingContinuedNote(s2.closing!.quote, items, true, [{ tool_name: 'work.update', args: progress },
      { tool_name: 'work.update', args: ending }], true));
    expect(carried.line.split('This change was sent back as not asked yet').length).toBe(2);
    expect(carried.line).toContain(named);
    expect(carried.line).toContain(' This ending was sent back as not asked yet and not made since: work.update {"kind":"asset","id":"p2",'
      + '"ended_as":"reached"}. If they said they are done with it, having reached it, propose it now, as it was, sent alone; if they did not, leave it.');
    expect(carried.line).not.toContain('"where_i_am":"Done"');
    // Kept through the close's own turns: its next turn, that one's end rebuilding the close, names it still.
    open.end('s2', carried.closing, []);
    expect((await open.begin('s2', 'Approved: Add a task.', '2026-11-07', itemsOf, true)).line).toContain(named);
  });

  // 2026-12-05 (the owner: "do the still open items") — the six-week year's pilot: on "Yes, that was the whole course", the
  //   turn called the progress, the ending and the record in one round; the progress went to the owner, the ending and the
  //   record were sent back. The turn after the progress's yes made the record, and the one after the record's yes said the
  //   pursuit was "now marked as reached", with nothing ending it.
  it('names a pursuit\'s ending sent back on its condition, before the record and after it, until a call ends it', async () => {
    let recorded = false;
    const open = createOpenClosings(() => 0, async () => false, () => recorded);
    const ended = { kind: 'asset', id: 'p1', ended_as: 'reached' };
    const ask = ' This ending was sent back as not asked yet and not made since: work.update {"kind":"asset","id":"p1","ended_as":"reached"}. '
      + 'If they said they are done with it, having reached it, propose it now, as it was, sent alone; if they did not, leave it.';
    const first = await open.begin('s', evening, '2026-11-07', itemsOf);
    open.end('s', first.closing, []);
    // The owner's yes: the progress held, the ending and the record sent back behind it.
    const yes = await open.begin('s', 'Yes, that was the whole course.', '2026-11-07', itemsOf);
    open.end('s', yes.closing, ['work.update']);
    open.noteCalls('s', [
      { tool_name: 'work.update', args: { kind: 'asset', id: 'p1', readings: { progress: { value: 20, unit: 'units' } } }, status: 'error', reason: 'awaiting_approval' },
      { tool_name: 'work.update', args: ended, status: 'error', reason: 'not_asked_yet' },
      { tool_name: 'episode.record', args: { day: '2026-11-07', records: [] }, status: 'error', reason: 'not_asked_yet' }]);
    // The progress's yes: the turn carrying on names the ending, and only it (a record is no pursuit's change).
    const carried = await open.begin('s', 'Approved: Change a thing you own.', '2026-11-07', itemsOf, true);
    expect(carried.line).toContain('Carrying on the close of their notice');
    expect(carried.line).toContain(ask);
    expect(carried.line).not.toContain('This change was sent back');
    // It makes the record, held: the record's yes still names the ending, the day recorded.
    open.end('s', carried.closing, ['episode.record']);
    open.noteCalls('s', [{ tool_name: 'episode.record', args: { day: '2026-11-07', records: [] }, status: 'error', reason: 'awaiting_approval' }]);
    recorded = true;
    const after = await open.begin('s', 'Approved: Record your day.', '2026-11-07', itemsOf, true);
    expect(after.line).toBe(closingRecordedNote(first.closing!.quote, false, { target: false, sentBack: [{ tool_name: 'work.update', args: ended }] }));
    expect(after.line).toContain(ask);
    // A progress update of that pursuit does not end it; its ending, proposed, lets it go.
    open.noteCalls('s', [{ tool_name: 'work.update', args: { kind: 'asset', id: 'p1', attributes: { where_i_am: 'Done' } }, status: 'ok' }]);
    expect((await open.begin('s', 'Approved: Change a thing you own.', '2026-11-07', itemsOf, true)).line).toContain(ask);
    open.noteCalls('s', [{ tool_name: 'work.update', args: ended, status: 'error', reason: 'awaiting_approval' }]);
    expect((await open.begin('s', 'Approved: Change a thing you own.', '2026-11-07', itemsOf, true)).line).toBe('');
    // Let go: named so, on its own condition.
    const s3 = await open.begin('s3', evening, '2026-11-07', itemsOf);
    open.end('s3', s3.closing, ['work.create']);
    open.noteCalls('s3', [{ tool_name: 'work.update', args: { kind: 'asset', id: 'p9', ended_as: 'let_go' }, status: 'error', reason: 'not_asked_yet' }]);
    expect((await open.begin('s3', 'Approved: Add a task.', '2026-11-07', itemsOf, true)).line)
      .toContain('If they said they are letting it go, propose it now, as it was, sent alone; if they did not, leave it.');
  });

  it('carries the close into the turn after the owner answers a write it held, as the turn it continues had it', async () => {
    const open = createOpenClosings(() => 0, async () => false);
    const approved = 'Approved: Change a thing you own.';
    // The reply's own turn held a write: the question about what they left out was never asked, so the steps are
    // the reply's (ask once, or record), and the turn is not one of the close's follow-ups.
    const first = await open.begin('s1', evening, '2026-11-07', itemsOf);
    open.end('s1', first.closing, ['work.update']);
    const carried = await open.begin('s1', approved, '2026-11-07', itemsOf, true);
    expect(carried.line).toBe(closingContinuedNote(first.closing!.quote, items, true, [], true));
    expect(carried.line).toContain('Carrying on the close of their notice “Close the day · Sat 7 Nov”, about 2026-11-07: it is not recorded yet');
    expect(carried.line).toContain('- Learn guitar {"collection":"asset","id":"a1"}');
    expect(carried.line).toContain('ask once about the ones they left out');
    expect(carried.line).toContain('Then record the day in one episode.record call with day 2026-11-07');
    expect(withoutClosingNotes(`${approved}${carried.line}`)).toBe(approved);
    open.end('s1', carried.closing, []);
    // Still the reply's turn: the owner's answer after it is the close's first follow-up, and a second is allowed.
    const answer = await open.begin('s1', 'Leave the guitar out.', '2026-11-07', itemsOf);
    expect(answer.line).toBe(closingFollowUpNote(first.closing!.quote, items, false, true));
    open.end('s1', answer.closing, ['work.update']);
    // An answer's turn held a write: the turn after the yes records now, without asking again.
    const after = await open.begin('s1', approved, '2026-11-07', itemsOf, true);
    expect(after.line).toBe(closingContinuedNote(first.closing!.quote, items, false, [], true));
    expect(after.line).toContain('Do not ask about the items again: record now');
    open.end('s1', after.closing, ['episode.record']);
    // The record proposed, then answered: the turn after that answer carries nothing.
    expect((await open.begin('s1', 'Approved: Record your day.', '2026-11-07', itemsOf, true)).line).toBe('');
    // A conversation closing nothing: nothing.
    expect((await open.begin('other', approved, '2026-11-07', itemsOf, true)).line).toBe('');
  });
  // 2026-12-13 (D-342 §75; the owner: "do next") — the reply can hold a write and ask about what was left out in the same
  //   answer. The turns after each yes recorded the day with no answer, and the one after the record's yes asked again
  //   (2 of 148 saved evenings). Only the turn carrying on the reply's close is told a yes answers nothing it asked: not
  //   the reply, not the owner's answer, not the turn after a yes to an answer's write.
  it('tells the turn after a yes to the reply\'s write that a yes is no answer to its question, and no other turn', async () => {
    const open = createOpenClosings(() => 0, async () => false);
    const approved = 'Approved: Change a thing you own.';
    const notAnAnswer = 'Answering an approval does not answer your question';
    const first = await open.begin('s1', evening, '2026-11-07', itemsOf);
    expect(first.line).toContain('ask once about the ones they left out');
    expect(first.line).not.toContain(notAnAnswer);
    open.end('s1', first.closing, ['work.update']);
    const carried = await open.begin('s1', approved, '2026-11-07', itemsOf, true);
    // The words as replayed, in their place: after "record nothing until they answer", before what an answer brings.
    expect(carried.line).toContain('ask once about the ones they left out (did they do it, skip it, or should it be left out?) '
      + `and record nothing until they answer. ${OTHER_ITEM}Answering an approval does not answer your question: if you asked it and they `
      + 'have only answered approvals since, record nothing yet. When they answer, record without asking again, leaving out '
      + 'any item they still did not mention.');
    open.end('s1', carried.closing, []);
    const answer = await open.begin('s1', 'Leave the guitar out.', '2026-11-07', itemsOf);
    expect(answer.line).not.toContain(notAnAnswer);
    open.end('s1', answer.closing, ['work.update']);
    const after = await open.begin('s1', approved, '2026-11-07', itemsOf, true);
    expect(after.line).toContain('Do not ask about the items again: record now');
    expect(after.line).not.toContain(notAnAnswer);
    // A close of several days carries it on the same way, and so does one asking how a race went.
    const days = { title: 'Close the day · Fri 6 Nov to Sat 7 Nov', from: '2026-11-06', to: '2026-11-07' };
    expect(closingContinuedNote(days, items, true)).toContain(notAnAnswer);
    expect(closingDayNote(days, items)).not.toContain(notAnAnswer);
    const raced = { title: 'Run a half marathon', ref: { collection: 'asset', id: 'p1' }, past_date: '2026-11-01' };
    expect(closingContinuedNote(days, [raced], true)).toContain('and how that pursuit went and record nothing until they answer. '
      + `${OTHER_ITEM}${notAnAnswer}:`);
  });
  // 2026-12-16 (D-342 §82; the owner: "do redundant-question fix and commit") — told "I played at the New Year concert at
  //   Mum's today … That's the concert milestone done.", the turn after the milestone's yes asked whether they went to the
  //   concert ("They are distinct items."). The ask-once step says an item named in words said of another is mentioned;
  //   once asked, the steps ask nothing, and say nothing of it.
  it('tells the ask-once step that an item named in words said of another is mentioned, and no step after the ask (D-342 §82)', () => {
    const day = { title: 'Close the day · Sat 2 Jan', from: '2027-01-02', to: '2027-01-02' };
    const items = [
      { title: 'Big shop', ref: { collection: 'calendar', id: 'c1' } },
      { title: 'New Year concert at Mum\'s', ref: { collection: 'calendar', id: 'c2' } },
    ];
    expect(closingDayNote(day, items)).toContain(`and record nothing until they answer. ${OTHER_ITEM}When they answer`);
    expect(closingContinuedNote(day, items, true)).toContain(`and record nothing until they answer. ${OTHER_ITEM}Answering an approval`);
    // The sentence's opening, from the same constant: a fragment typed apart from it passes whatever the step says.
    const opening = OTHER_ITEM.slice(0, 30);
    expect(opening).toBe('An item they name is mentioned');
    expect(closingContinuedNote(day, items, false)).not.toContain(opening);
    expect(closingFollowUpNote(day, items)).not.toContain(opening);
  });
  // 2026-12-13 (D-342 §77; the owner: "do #3") — the §75 season W: after the yes to the half marathon's 15 km and the yes
  //   to letting Spanish go, the turns after listed the half marathon at 12 km and Spanish as worked toward, the items read
  //   once, at the reply. Each note after it reads them again, giving the ones the turn before listed (`kept`).
  it('lists the items again as they stand, read with those the turn before listed, and as they were when the read fails', async () => {
    const open = createOpenClosings(() => 0, async () => true);
    const kept: Array<readonly ClosingItem[] | undefined> = [];
    let standing: readonly ClosingItem[] = items; let fails = false;
    const reads = async (_quote: ClosingQuote, given?: readonly ClosingItem[]) => {
      kept.push(given);
      if (fails) throw new Error('the day could not be read');
      return standing;
    };
    const reply = await open.begin('s1', evening, '2026-11-07', reads);
    open.end('s1', reply.closing, ['work.update']);
    // The reply reads the day afresh: nothing to keep.
    expect(kept).toEqual([undefined]);
    // The guitar let go on the owner's yes: the turn carrying on reads the day again.
    standing = [items[0]!, { ...items[1]!, ended: 'let_go' }];
    const carried = await open.begin('s1', 'Approved: Change a thing you own.', '2026-11-07', reads, true);
    expect(kept[1]).toBe(reply.closing!.items);
    expect(carried.line).toBe(closingContinuedNote(reply.closing!.quote, standing, true, [], true));
    expect(carried.line).toContain('- Learn guitar {"collection":"asset","id":"a1"} (ended: let go)\n');
    expect(carried.closing!.items).toEqual(standing);
    open.end('s1', carried.closing, []);
    // The owner's answer: read again, keeping what the turn before listed; the lesson moved to the Sunday.
    standing = [{ ...items[0]!, due: '2026-11-08' }, { ...items[1]!, ended: 'let_go' }];
    const answer = await open.begin('s1', 'That\'s everything for today.', '2026-11-07', reads);
    expect(kept[2]).toEqual([items[0], { ...items[1], ended: 'let_go' }]);
    expect(answer.line).toBe(closingFollowUpNote(reply.closing!.quote, standing, false, true));
    expect(answer.line).toContain('- Spanish lesson {"collection":"task","id":"t1"} (due 2026-11-08)\n');
    open.end('s1', answer.closing, ['episode.record']);
    // Its record waiting, a change to it: a read that fails lists the items as the turn before had them.
    fails = true;
    const change = await open.begin('s1', 'Oh, and I went for a walk too.', '2026-11-07', reads);
    expect(kept).toHaveLength(4);
    expect(change.line).toBe(closingFollowUpNote(reply.closing!.quote, standing, true, true));
    // A reply to the morning's notice that asked about the day: its answer reads them again too.
    fails = false; standing = items;
    const morning = quoting('Your day · Sat 7 Nov\nAgenda\nDue · Call the plumber\nDue · Spanish lesson');
    const asked = await open.begin('s2', morning, '2026-11-07', reads);
    open.end('s2', asked.closing, []);
    standing = [{ ...items[0]!, recorded: 'done' }, items[1]!];
    const told = await open.begin('s2', 'I didn\'t call the plumber, leave it out.', '2026-11-07', reads);
    expect(kept.at(-1)).toBe(asked.closing!.items);
    expect(told.line).toContain('- Spanish lesson {"collection":"task","id":"t1"} (already recorded: done)\n');
  });
  // 2026-12-02 (live) — the record the model made beside the progress update came back "Not asked: an earlier call in this
  //   turn (work.update) is waiting for the user's approval", and counted as proposed.
  it('counts a record as proposed only when it waits for the owner or ran, never one sent back', async () => {
    const held = { tool_name: 'work.update', status: 'error', reason: 'awaiting_approval' };
    const notYet = { tool_name: 'episode.record', status: 'error', reason: 'not_asked_yet' };
    expect(closingToolNames([held, notYet, { tool_name: 'episode.record', status: 'error', reason: 'invalid_args' }])).toEqual(['work.update']);
    expect(closingToolNames([{ tool_name: 'episode.record', status: 'error', reason: 'awaiting_approval' }])).toEqual(['episode.record']);
    expect(closingToolNames([{ tool_name: 'episode.record', status: 'ok' }])).toEqual(['episode.record']);
    // 2026-12-25 (D-343 §10.66) — nor one that only takes something off the day: the evening is still to record.
    const leave = { left_out: [{ title: 'Swim' }] };
    for (const [args, names] of [[leave, []], [{ ...leave, records: [] }, []], [{ ...leave, records: [{ title: 'Ran 5 km', outcome: 'done' }] }, ['episode.record']]] as const) {
      expect(closingToolNames([{ tool_name: 'episode.record', status: 'error', reason: 'awaiting_approval', args }])).toEqual(names);
    }
    const open = createOpenClosings(() => 0, async () => false);
    const first = await open.begin('s1', evening, '2026-11-07', itemsOf);
    open.end('s1', first.closing, closingToolNames([held, notYet]));
    expect((await open.begin('s1', 'Approved: Change a thing you own.', '2026-11-07', itemsOf, true)).line)
      .toBe(closingContinuedNote(first.closing!.quote, items, true, [], true));
  });
});

describe('D-343 slice 3 — the day a quoted notice closes', () => {
  it('reads the Agenda’s or the evening notice’s day on the turn’s clock', () => {
    expect(quotedClosingDay(quoting('Agenda · Sat 7 Nov\n09:00 Run 5 km'), '2026-11-07'))
      .toEqual({ title: 'Agenda · Sat 7 Nov', from: '2026-11-07', to: '2026-11-07' });
    expect(quotedClosingDay(quoting('Close the day · Fri 6 Nov\n09:00 Run 5 km'), '2026-11-09'))
      .toEqual({ title: 'Close the day · Fri 6 Nov', from: '2026-11-06', to: '2026-11-06' });
    // An Agenda over several days.
    expect(quotedClosingDay(quoting('Agenda · Fri 6 Nov to Sun 8 Nov\nFri 6 Nov\n09:00 Run'), '2026-11-08'))
      .toEqual({ title: 'Agenda · Fri 6 Nov to Sun 8 Nov', from: '2026-11-06', to: '2026-11-08' });
    // The year that puts the day nearest today, on its weekday: New Year's Eve, closed after it.
    expect(quotedClosingDay(quoting('Agenda · Thu 31 Dec\nAll day · Party'), '2027-01-02')).toMatchObject({ from: '2026-12-31' });
    // Newer ICU writes September "Sept".
    expect(quotedClosingDay(quoting('Agenda · Tue 1 Sept\n09:00 Dentist'), '2026-09-02')).toMatchObject({ from: '2026-09-01' });
    // A file's marker after the quote.
    expect(quotedClosingDay(quoting('Agenda · Sat 7 Nov\n09:00 Run', 'notice', '\n[attached: receipt.pdf]'), '2026-11-07'))
      .toMatchObject({ from: '2026-11-07' });
  });
  it('reads nothing from any other quote or message', () => {
    for (const message of [
      quoting('Due today\nRenew passport'),
      quoting('Agenda · Mon 7 Nov\n09:00 Run'), // no Monday 7 November near 2026
      quoting('Agenda · Sun 8 Nov to Fri 6 Nov\n09:00 Run'), // ends before it starts
      quoting('Agenda · Sat 7 Nov\n09:00 Run', 'assistant'),
      quoting('Agenda · Sat 7 Nov\n09:00 Run', 'user'),
      'Agenda · Sat 7 Nov: did the run',
      '{"reply_to": "broken',
    ]) expect(quotedClosingDay(message, '2026-11-07'), message).toBeUndefined();
  });
  it('tells the model how to close the day, or each of several', () => {
    expect(closingDayNote({ title: 'Agenda · Sat 7 Nov', from: '2026-11-07', to: '2026-11-07' })).toBe(
      '\n[This replies to their notice “Agenda · Sat 7 Nov”, about 2026-11-07. If the message tells you how that day went, close it:\n'
      + '1. Read the day with situation.query (time 2026-11-07) for each item\'s ref.\n'
      + '2. If they did not mention every item on the notice, ask once about the ones they left out (did they do it, skip it, or should it be left out?) '
      + `and record nothing until they answer. ${OTHER_ITEM}When they answer, record without asking again, leaving out any item they still did not mention.\n`
      + '3. Then record the day in one episode.record call with day 2026-11-07: each item done or skipped, in their words without "did" or "didn\'t" (the outcome says it), with its ref; '
      + 'anything else they did, with no item, and as the `reason` of what it kept them from; how they felt or how the day went is never a record of its own; nothing for an item they said to leave out or did not mention, '
      + 'but a pursuit among the items they said nothing of, or said to leave out, goes in `left_out`, by its ref; '
      + 'their other pursuits were not asked about and never go in `left_out`, though what they said of one is still recorded, citing it. '
      + 'Something they say they did, or that happened, on another day ("I ran the race on Sunday", "I heard back from '
      + 'the club on Thursday") goes in that call too, with that day as its record\'s `day`. '
      + 'That record is not one of 2026-11-07: what they said of the item today still goes in, done or skipped ("no run today" is skipped), or the item goes in `left_out`. Something they turned down rather than meant to do and did not ("I don\'t want to", "I hated it") is `said_no`, not `skipped`, and so is one of their pursuits they put aside until a day ("no piano until we\'re back from Portugal on the 3rd"), with `until`; a pursuit they are letting go is ended, not said no to: what they did not do for it that day is `skipped`, with why they let it go as that record\'s `reason`;'
      + ' when they say why they skipped something or said no, keep the cause they give as its record\'s `reason`, in their words ("no time today"), not their no itself, also when the cause is something else they did that day, and for a no until a date, why it lasts until then. When they skip or say no to a pursuit\'s step and give no reason, you may ask once, in a few words, whether there is anything to know for next time; never ask twice, and record it as they said it.\n'
      + `4. ${CLOSES}\n`
      + '5. A record of an item that served one of their pursuits (a class for a language they are learning, a parkrun for a running pursuit) also gives that pursuit\'s ref as `pursuit`.\n'
      + '6. If they say a number that takes a pursuit past its progress (a new best, "13 km, my longest"; "finished unit 7"; a level reached), '
      + 'also update it with work.update in this turn, without waiting for the record: its `readings` ({"progress": {"value": …, "unit": …}}) '
      + 'set to the number they said, and its `attributes.where_i_am`. Only a number they said, never one you work out: a run is not '
      + 'added to a pursuit\'s distance, and a lesson is not a unit finished.' + WHERE_THEY_STAND + MILESTONE_DATE + '\n'
      + `7. Anything else they ask for (a new pursuit, moving an item) is not part of the record: do it in this turn, as in any reply. ${NEXT_TARGET}\n`
      + '8. When they say they are letting a pursuit go, or are done with one they reached, end it with work.update and `ended_as` (`let_go` or `reached`), '
      + 'sent alone: they approve it before it ends.\n'
      + '9. Say what you recorded.]');
    const several = closingDayNote({ title: 'Agenda · Fri 6 Nov to Sun 8 Nov', from: '2026-11-06', to: '2026-11-08' });
    expect(several).toContain('about 2026-11-06 to 2026-11-08. If the message tells you how those days went, close each:');
    expect(several).toContain('3. Then record each day in one episode.record call per day (ask which day if they do not say)');
    // D-342 §73: a pursuit let go is skipped that day, not said no to, in a close of several days too.
    expect(several).toContain('is `said_no`, not `skipped`, and so is one of their pursuits they put aside until a day ("no piano until we\'re back from Portugal on the 3rd"), with `until`; a pursuit they are letting go is ended, not said no to: what they did not do '
      + 'for it that day is `skipped`, with why they let it go as that record\'s `reason`; when they say why');
  });
  it('lists the day’s items with their refs when the host can read them, and the model reads none itself', async () => {
    const quote = { title: 'Agenda · Sat 7 Nov', from: '2026-11-07', to: '2026-11-07' };
    const items = [{ title: 'Run 5 km', ref: { collection: 'task', id: 't1' } },
      { title: 'Reminder in Yours', ref: { collection: 'asset', id: 'a1', field: 'rules.renew' } }];
    expect(closingDayNote(quote, items)).toBe(
      '\n[This replies to their notice “Agenda · Sat 7 Nov”, about 2026-11-07. Its items, each with its ref:\n'
      + '- Run 5 km {"collection":"task","id":"t1"}\n- Reminder in Yours {"collection":"asset","id":"a1","field":"rules.renew"}\n'
      + 'If the message tells you how that day went, close it:\n'
      + '1. If they did not mention every item above, ask once about the ones they left out (did they do it, skip it, or should it be left out?) '
      + `and record nothing until they answer. ${OTHER_ITEM}When they answer, record without asking again, leaving out any item they still did not mention.\n`
      + '2. Then record the day in one episode.record call with day 2026-11-07: each item done or skipped, in their words without "did" or "didn\'t" (the outcome says it), with its ref above; '
      + 'anything else they did, with no item, and as the `reason` of what it kept them from; how they felt or how the day went is never a record of its own; nothing for an item they said to leave out or did not mention, '
      + 'but a pursuit among the items they said nothing of, or said to leave out, goes in `left_out`, by its ref; '
      + 'their other pursuits were not asked about and never go in `left_out`, though what they said of one is still recorded, citing it. '
      + 'Something they say they did, or that happened, on another day ("I ran the race on Sunday", "I heard back from '
      + 'the club on Thursday") goes in that call too, with that day as its record\'s `day`. '
      + 'That record is not one of 2026-11-07: what they said of the item today still goes in, done or skipped ("no run today" is skipped), or the item goes in `left_out`. Something they turned down rather than meant to do and did not ("I don\'t want to", "I hated it") is `said_no`, not `skipped`, and so is one of their pursuits they put aside until a day ("no piano until we\'re back from Portugal on the 3rd"), with `until`; a pursuit they are letting go is ended, not said no to: what they did not do for it that day is `skipped`, with why they let it go as that record\'s `reason`;'
      + ' when they say why they skipped something or said no, keep the cause they give as its record\'s `reason`, in their words ("no time today"), not their no itself, also when the cause is something else they did that day, and for a no until a date, why it lasts until then. When they skip or say no to a pursuit\'s step and give no reason, you may ask once, in a few words, whether there is anything to know for next time; never ask twice, and record it as they said it.\n'
      + `3. ${CLOSES}\n`
      + '4. A record of an item that served one of their pursuits (a class for a language they are learning, a parkrun for a running pursuit) also gives that pursuit\'s ref as `pursuit`.\n'
      + '5. If they say a number that takes a pursuit past its progress (a new best, "13 km, my longest"; "finished unit 7"; a level reached), '
      + 'also update it with work.update in this turn, without waiting for the record: its `readings` ({"progress": {"value": …, "unit": …}}) '
      + 'set to the number they said, and its `attributes.where_i_am`. Only a number they said, never one you work out: a run is not '
      + 'added to a pursuit\'s distance, and a lesson is not a unit finished.' + WHERE_THEY_STAND + MILESTONE_DATE + '\n'
      + `6. Anything else they ask for (a new pursuit, moving an item) is not part of the record: do it in this turn, as in any reply. ${NEXT_TARGET}\n`
      + '7. When they say they are letting a pursuit go, or are done with one they reached, end it with work.update and `ended_as` (`let_go` or `reached`), '
      + 'sent alone: they approve it before it ends.\n'
      + '8. Say what you recorded.]');
    const message = quoting('Agenda · Sat 7 Nov\n07:00 Run 5 km');
    expect(await closingDayLine(message, '2026-11-07', async () => items)).toBe(closingDayNote(quote, items));
    // A day with more than a note lists, a read that fails, or none: the model reads the day itself.
    const many = Array.from({ length: 30 }, (_, n) => ({ title: `Item ${n}`, ref: { collection: 'task', id: `t${n}` } }));
    expect(await closingDayLine(message, '2026-11-07', async () => many)).toBe(closingDayNote(quote, many.slice(0, CLOSING_ITEMS_MAX)));
    expect(await closingDayLine(message, '2026-11-07', async () => { throw new Error('locked'); })).toBe(closingDayNote(quote));
    expect(await closingDayLine(message, '2026-11-07')).toBe(closingDayNote(quote));
    expect(await closingDayLine('Did the run.', '2026-11-07', async () => items)).toBe('');
  });
});

describe('D-343 slice 3 — the titles the Agenda goes out with are the ones closing reads', () => {
  it('reads the day of a daily Agenda and the days of a weekly one, as they are sent', async () => {
    // Monday 19 October 2026, the way d-325-agenda-rpc.test.ts sends it: the real scheduler and its
    // gated read, so a change to the Agenda's title cannot leave closing reading none.
    const at = Date.parse('2026-10-19T05:00:00Z');
    const briefing: SituationFact = { ref: { collection: 'calendar', id: 'work:briefing' }, title: 'Morning briefing', kind: 'calendar',
      basis: 'declared', when: { from: Date.parse('2026-10-19T09:00:00Z'), to: Date.parse('2026-10-19T09:30:00Z') },
      act_by: Date.parse('2026-10-19T09:00:00Z'), valid_until: Date.parse('2026-10-19T09:30:00Z'), people: [], subjects: [], related: [],
      evidence: [{ collection: 'calendar', id: 'work:briefing' }], updated_at: at, consequence: 'routine' };
    const db = new Database(':memory:'); ensureWorkEntitySchema(db);
    const work = createWorkEntityStore(db); autoRegisterRecuedBuiltinSources(work);
    const query = createSituationQuery({ now: () => at, sourceForCollection: (collection) => ({ verb_op: 'core.work-entity.read', collection }),
      sources: [{ id: 'calendar', collection: 'calendar', verb_op: 'core.work-entity.read', read: vi.fn(() => [briefing]) }] });
    const sent: Array<{ title?: string; text: string }> = [];
    const scheduled = createScheduledSituations({ db, work, store: createSituationStore(db), query, timeZone: () => 'UTC',
      isVaultUnlocked: () => true, isQuiet: () => false, now: () => at,
      overview: async () => ({ proposal_count: 0, newest_proposal: null, unmatched_replies: [], phone_ready: true }),
      send: async (message) => { sent.push(message); return { delivered_to: ['telegram'] }; } });
    scheduled.bindAccess(createSituationAccess({ contracts: createContractStore(db), query, now: () => at, isVaultUnlocked: () => true }));
    cleanups.push(async () => { await scheduled.stop(); db.close(); });

    scheduled.setAgenda({ enabled: true });
    await scheduled.sendAgendaNow();
    scheduled.setAgenda({ frequency: 'weekly', weekday: 1, day: 'today' });
    await scheduled.sendAgendaNow();

    // What a reply quoting each carries (`noticeQuoteText`: the title, then the text).
    const days = sent.map((message) => quotedClosingDay(quoting(`${message.title}\n${message.text}`), '2026-10-21'));
    expect(days).toEqual([{ title: 'Agenda · Mon 19 Oct', from: '2026-10-19', to: '2026-10-19' },
      { title: 'Agenda · Mon 19 Oct to Sun 25 Oct', from: '2026-10-19', to: '2026-10-25' }]);
  });
});

const signature = { server_kind: 'recued' as const, version: '1', instance_id: 'd-343' };
const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => { for (const close of cleanups.splice(0).reverse()) await close(); });

/** The owner's Telegram chat with Recued, its notices and its turns, on a Saturday evening in Dublin. */
const fixture = (situation?: { read: (raw: unknown, source: unknown) => Promise<unknown>; isPrivate: (item: { ref: { id: string } }) => boolean;
  eveningPursuits?: (source: unknown) => Array<{ title: string; ref: { collection: string; id: string }; private: boolean }>;
  closingPursuits?: (source: unknown, day?: string) => Array<{ title: string; ref: { collection: string; id: string }; private: boolean; evening: boolean; progress?: string;
    past_date?: string; has_target?: true; milestone_of?: { name: string; private: boolean }; date_asked?: string }>;
  closingTasks?: (source: unknown, day?: string) => Array<{ title: string; ref: { collection: string; id: string }; private: boolean; due?: string }>;
  /** 2026-12-13 (D-342 §77) — how a pursuit the close listed was ended, once the read no longer lists it. */
  endedPursuits?: (source: unknown, ids: readonly string[]) => Array<{ ref: { collection: string; id: string }; ended_as: 'reached' | 'let_go' }>;
  namesPrivateIn?: (title: string) => boolean;
  runPauseWait?: (source: unknown) => ((turn_id: string, until: number) => void) | undefined;
  runModelCall?: (source: unknown) => ((turn_id: string, started: number) => void) | undefined }, failing?: (attempt: number) => Error | undefined,
  /** 2026-12-05 (the owner: "go ahead") — the reply to a notice proposes its record (`episode.record`), held for the owner's
   *  approval as a chat write is (`awaiting_approval`), so its close is proposed; and the days recorded, as the closing
   *  records answer them. */
  closes?: { readonly recorded: (day: string) => boolean;
    /** 2026-12-06 (D-343 §10.42) — the plans a turn proposed, as the plan store lists them: what came of a held write. */
    readonly readTurnPlans?: (session_id: string, turn_id: string) => Promise<ReadonlyArray<ChatPlanRecord>>;
    /** 2026-12-06 — the server's time zone setting (Dublin unless given). */
    readonly timeZone?: string;
    /** 2026-12-13 (D-342 §77) — the turn whose request a continuation carries on, as the held-result store records it. */
    readonly requestRootTurnOf?: (turn_id: string) => string | undefined }) => {
  const db = new Database(':memory:'); ensureChatSchema(db);
  const key: Uint8Array = new Uint8Array(32).fill(53); const getKey = () => key;
  const store = createChatStore(db, getKey);
  store.createSession({ id: 's' });
  const calls: string[] = [];
  /** Every model call, a failed one included. */
  let attempts = 0;
  /** 2026-12-13 (D-342 §77) — the boiler task's asks, and the turns that made it again. */
  let boilerAsks = 0; let boilerRemakes = 0;
  const middlewareRegistry = createMiddlewareRegistry(); registerFirstPartyMiddlewares(middlewareRegistry);
  const catalog = closes === undefined ? [] : [{ name: 'episode.record', tier: 1, description: 'episode.record for the test.',
    arg_schema: { type: 'object', properties: {}, additionalProperties: false }, topic_tags: ['fixture'], concurrency_safe: false,
    classification: 'write' },
    // 2026-12-06 (D-343 §10.41) — a task the owner asks for in reply to the morning, held for their answer; and a read.
    { name: 'work.create', tier: 1, description: 'work.create for the test.',
      arg_schema: { type: 'object', properties: {}, additionalProperties: true }, topic_tags: ['fixture'], concurrency_safe: false,
      classification: 'write' },
    { name: 'calendar.list', tier: 1, description: 'calendar.list for the test.',
      arg_schema: { type: 'object', properties: {}, additionalProperties: true }, topic_tags: ['fixture'], concurrency_safe: true,
      classification: 'read' }] as never[];
  const raw = createChatOrchestrator({ chatStore: store, selfSignature: signature, middlewareRegistry,
    registry: { list: () => catalog, listByTier: () => catalog, getByName: (name) => catalog.find((t) => (t as { name: string }).name === name) ?? null,
      // 2026-12-06 (D-343 §10.41) — a task titled "wrong" is refused before it runs.
      dispatch: async (name, args) => closes !== undefined && name === 'work.create'
        && (args as { title?: unknown } | undefined)?.title === 'wrong'
        ? { ok: false, reason: 'invalid_args', detail: 'title: not a task this owner keeps' }
        // 2026-12-13 (D-342 §77) — the boiler task, behind the podcast task's card in its round, is sent back as the gate sends
        //   back a write behind one that waits (D-337 slice K); asked again later, it is held on a card of its own.
        : closes !== undefined && name === 'work.create' && (args as { title?: unknown } | undefined)?.title === 'Book the boiler service'
        ? ((boilerAsks += 1) === 1 ? { ok: false, reason: 'not_asked_yet', detail: notAskedYetMessage('work.create') }
          : { ok: false, reason: 'awaiting_approval', detail: 'plan_id=p-boiler. It was sent to the owner for approval and runs by itself once they approve it.',
            awaiting_plan_id: 'p-boiler' })
        : closes !== undefined && (name === 'episode.record' || name === 'work.create')
        ? { ok: false, reason: 'awaiting_approval', detail: 'plan_id=p-1. It was sent to the owner for approval and runs by itself once they approve it.',
          // 2026-12-06 (D-343 §10.42) — the task's card, as a held write names it (`ChatToolCall.awaiting_plan_id`).
          ...(name === 'work.create' ? { awaiting_plan_id: 'p-task' } : {}) }
        : { ok: true, result: {} }, subscribeRefresh: () => () => {} },
    executeAiCall: async (_tool, args) => {
      // 2026-12-24 (D-347 §18) — what was said on a day now recorded, read once for what still matters: nothing does here.
      if (String(args['llm.system_prompt']) === RECORDED_DAY_INSTRUCTION) return { body: { keep: [] } as unknown as AIOutput };
      attempts += 1;
      const failure = failing?.(attempts);
      if (failure !== undefined) throw failure;
      calls.push(String(args['llm.prompt']));
      // 2026-12-05 — the reply to a notice proposes its record, once.
      if (closes !== undefined) {
        const packet = JSON.parse(String(args['llm.prompt'])) as { user_message?: unknown; prior_tool_calls?: Array<{ tool_name: string }> };
        if (String(packet.user_message ?? '').includes('"reply_to"')
          && !(packet.prior_tool_calls ?? []).some((call) => call.tool_name === 'episode.record')) {
          return { body: { response: '', events: [], tool_calls: [{ tool: 'episode.record', args: {} }] } satisfies AIOutput };
        }
        // 2026-12-06 (D-343 §10.41) — "What is on Friday?" reads the calendar, once.
        if (String(packet.user_message ?? '').includes('What is on Friday?')
          && !(packet.prior_tool_calls ?? []).some((call) => call.tool_name === 'calendar.list')) {
          return { body: { response: '', events: [], tool_calls: [{ tool: 'calendar.list', args: { day: 'friday' } }] } satisfies AIOutput };
        }
        // 2026-12-13 (D-342 §77) — "Please add two tasks" proposes both in one round; the turn carrying the request on after
        //   the podcast task's yes makes the boiler task again, once, its arguments in another order.
        if (String(packet.user_message ?? '').includes('Please add two tasks')
          && !(packet.prior_tool_calls ?? []).some((call) => call.tool_name === 'work.create')) {
          return { body: { response: '', events: [], tool_calls: [{ tool: 'work.create', args: { kind: 'task', title: 'Listen to a Spanish podcast' } },
            { tool: 'work.create', args: { kind: 'task', title: 'Book the boiler service' } }] } satisfies AIOutput };
        }
        if (String(packet.user_message ?? '').includes('Approved: Add a task, the podcast.') && (boilerRemakes += 1) === 1) {
          return { body: { response: '', events: [], tool_calls: [{ tool: 'work.create', args: { title: 'Book the boiler service', kind: 'task' } }] } satisfies AIOutput };
        }
        // 2026-12-06 (D-343 §10.41) — "Please add a task" proposes it, once.
        if (String(packet.user_message ?? '').includes('Please add a task')
          && !(packet.prior_tool_calls ?? []).some((call) => call.tool_name === 'work.create')) {
          const title = String(packet.user_message).includes('the wrong one') ? 'wrong'
            : String(packet.user_message).includes('gas bill') ? 'Pay the gas bill' : 'Listen to a Spanish podcast';
          // 2026-12-06 — "by Friday at five": a time, as the task's due.
          const due = String(packet.user_message).includes('by Friday at five') ? { due_at: Date.UTC(2026, 10, 13, 17) } : {};
          return { body: { response: '', events: [], tool_calls: [{ tool: 'work.create', args: { kind: 'task', title, ...due } }] } satisfies AIOutput };
        }
      }
      return { body: { response: `answer ${calls.length}`, events: [], tool_calls: [] } satisfies AIOutput };
    },
    ...(closes !== undefined ? { getClosingRecords: () => ({ recorded: (day: string) => (closes.recorded(day) ? [{}] : []) }) as never } : {}),
    ...(closes?.readTurnPlans !== undefined ? { readTurnPlans: closes.readTurnPlans } : {}),
    ...(closes?.requestRootTurnOf !== undefined ? { requestRootTurnOf: closes.requestRootTurnOf } : {}),
    noticesHere: (sid) => conversationHoldsNotices(db, sid),
    now: () => Date.parse('2026-11-07T20:00:00Z'),
    serverTimeZone: () => closes?.timeZone ?? 'Europe/Dublin',
    resolveFileNames: (ids) => new Map(ids.map((id) => [id, 'route.png'])),
    // As the real access answers on a server whose streams name no private items (D-340 slice 5), and
    // for a turn that is no suggestions' own run (D-340 slice 4).
    ...(situation ? { getSituationAccess: () => ({ namesPrivateIn: () => false, toolRoundCap: () => undefined, ...situation }) as never } : {}),
  });
  const orchestrator = withQueuedChatTurns(raw, { db, store, getKey, pollMs: 5 });
  cleanups.push(() => { orchestrator.turnQueue!.close(); db.close(); });
  const bridge = createChatMessengerBridge({ db, store, getKey, pollMs: 5, minSendIntervalMs: 0 });
  cleanups.push(() => bridge.close());
  bridge.bind('telegram', 'chat-1', 'telegram:42', 's');
  bridge.register('telegram', { resolve: async () => ({ token: 'bot', recipient: 'chat-1', account: 'telegram:42' }),
    send: async () => ({ ok: true, vendor_message_id: 'posted' }) });
  const notices = createChatNotices({ db, chatStore: store, accountFor: async (vendor) => `${vendor}:42`, keyReady: () => true, signature });
  let posted = 800;
  /** The notice this call wrote, found by its id: two written in one millisecond sort by their random
   *  ids, so the last one listed can be the other. */
  const notify = async (message: NotificationMessage): Promise<ChatMessage> => {
    const before = new Set((await store.listMessages('s')).map((m) => m.id));
    const decoration = await notices.prepare({ vendor: 'telegram', recipient: 'chat-1', token: 'bot', message });
    await decoration!.sent(String((posted += 1)));
    const written = (await store.listMessages('s')).filter((m) => m.role === 'notice' && !before.has(m.id));
    expect(written).toHaveLength(1);
    return written[0]!;
  };
  const send = (message: string, submission_id: string, reply_to_message_id?: string, attachments?: Array<{ file_id: string; media_class: string }>,
    session_id = 's') => handleSend(
    { store, orchestrator, selfSignature: signature }, { session_id, message, submission_id, picker_state: { current: 'self' },
      ...(reply_to_message_id ? { reply_to_message_id } : {}), ...(attachments ? { attachments } : {}) });
  const settled = (count: number, session_id = 's', timeout = 1_000) => vi.waitFor(async () => expect(
    (await orchestrator.turnQueue!.snapshot(session_id)).turns.map((turn) => turn.status)).toEqual(Array.from({ length: count }, () => 'completed')), { timeout });
  /** The model's copy of the message, as round `n`'s packet carries it. */
  const notes = (n: number): string => (JSON.parse(calls[n]!) as { user_message: string }).user_message;
  /** D-343 slice 4 — Today's "Close the day": a conversation in the app holding the evening notice. */
  const openClosing = createNoticeConversationOpener({ chatStore: store, signature });
  /** What the chat last answered in the conversation. */
  const answer = async (session_id = 's') => (await store.listMessages(session_id)).filter((m) => m.role === 'assistant').at(-1)?.content;
  /** 2026-12-05 — round `n`'s whole packet. */
  const packet = (n: number): Record<string, unknown> => JSON.parse(calls[n]!) as Record<string, unknown>;
  return { db, store, orchestrator, raw, bridge, notify, send, settled, notes, packet, openClosing, answer, callCount: () => calls.length, attempts: () => attempts };
};

describe('D-343 slice 3 — a reply to the Agenda carries how to close its day', () => {
  it('an admitted email runs as an ordinary owner chat turn with the quoted day\'s closing instructions, once', async () => {
    const f = fixture();
    const emails = createEmailCloseDay({ db: f.db, getKey: () => new Uint8Array(32).fill(53),
      openNoticeConversation: () => f.openClosing, queue: () => f.orchestrator.turnQueue, readReply: async () => null });
    cleanups.push(() => emails.stop());
    const reply = { title: 'Agenda · Fri 6 Nov', quoted: 'Agenda · Fri 6 Nov\n07:00 Run 5 km', text: 'Did the run.',
      rfc_message_id: '<closing@example.test>', source: { slug: 'alerts', record_id: 'alerts:1' } };
    expect(await emails(reply)).toBe('opened');
    const receipt = f.db.prepare('SELECT session_id FROM email_close_day_replies').get() as { session_id: string };
    await f.settled(1, receipt.session_id);
    expect(f.notes(0)).toContain(closingDayNote({ title: 'Agenda · Fri 6 Nov', from: '2026-11-06', to: '2026-11-06' }, undefined, true));
    await emails.recover(true);
    expect(await emails(reply)).toBe('seen');
    expect(f.callCount()).toBe(1);
    expect((await f.store.listMessages(receipt.session_id)).filter(message => message.role === 'user')).toHaveLength(1);
  });

  it('adds the closing instructions to the turn that quotes it, and to no other', async () => {
    const f = fixture();
    const agenda = await f.notify({ title: 'Agenda · Fri 6 Nov', text: '07:00 Run 5 km\nAll day · Spanish lesson' });
    const reminder = await f.notify({ title: 'Due today', text: 'Renew passport' });
    await f.send('Ran it, skipped Spanish.', 'closing', agenda.id);
    await f.settled(1);
    expect(f.notes(0)).toContain(closingDayNote({ title: 'Agenda · Fri 6 Nov', from: '2026-11-06', to: '2026-11-06' }, undefined, true));
    // Quoting something else, or nothing, carries none.
    await f.send('Thanks, I will.', 'reminder', reminder.id);
    await f.send('What is on tomorrow?', 'plain');
    await f.settled(3);
    for (const n of [1, 2]) expect(f.notes(n)).not.toContain('episode.record');
  });
  // 2026-12-02 (the year time-lapse) — "Day recorded." with nothing recorded: the turn after the owner's yes to the
  //   progress update the reply made first, alone, ran with no note.
  it('carries the close into the turn after the owner answers a write the reply held, and only that close', async () => {
    const f = fixture();
    const evening = await f.notify({ title: 'Close the day · Sat 7 Nov', text: '07:00 Run 5 km\n\nReply to this with what you did.' });
    await f.send('Ran it, 13 km, my longest.', 'closing', evening.id);
    await f.settled(1);
    const quote = { title: 'Close the day · Sat 7 Nov', from: '2026-11-07', to: '2026-11-07' };
    expect(f.notes(0)).toContain(closingDayNote(quote, undefined, true));
    // The owner said yes to the progress update, which had waited for them: the turn that carries on.
    const held = [{ tool_name: 'work.update', tier: 1, args: { kind: 'asset', id: 'p1' }, status: 'ok', result: { updated: true } }] as never;
    await f.raw.runTurn({ session_id: 's', message: 'Approved: Change a thing you own.', picker_state: { current: 'self' }, held_results: held });
    await vi.waitFor(() => expect(f.callCount()).toBe(2));
    expect(f.notes(1)).toContain('Approved: Change a thing you own.');
    expect(f.notes(1).endsWith(closingContinuedNote(quote, undefined, true, [], true))).toBe(true);
    // Its answer recorded nothing: the owner's next message is still the close's, as its first follow-up.
    await f.send('That\'s everything.', 'answer');
    await vi.waitFor(() => expect(f.callCount()).toBe(3));
    expect(f.notes(2)).toContain(closingFollowUpNote(quote, undefined, false, true));
  });
  it('adds them after the files a reply carries', async () => {
    const f = fixture();
    const agenda = await f.notify({ title: 'Agenda · Fri 6 Nov', text: '07:00 Run 5 km' });
    await f.send('Ran it, here is the route.', 'closing', agenda.id, [{ file_id: 'file:0123456789abcdef0123456789abcdef', media_class: 'image' }]);
    await f.settled(1);
    expect(f.notes(0)).toContain('[files attached to this message: route.png (file:0123456789abcdef0123456789abcdef)]');
    expect(f.notes(0).endsWith(closingDayNote({ title: 'Agenda · Fri 6 Nov', from: '2026-11-06', to: '2026-11-06' }, undefined, true))).toBe(true);
  });
  it('lists the day’s items the turn may read, a private one named as the Agenda names it', async () => {
    const reads: Array<{ raw: unknown; source: unknown }> = [];
    const item = (collection: string, id: string, title: string, kind = 'task') => ({ ref: { collection, id }, kind, what: { value: title } });
    const f = fixture({
      read: async (raw, source) => {
        reads.push({ raw, source });
        return { clusters: [{ items: [item('task', 't1', 'Run 5 km'), item('asset', 'a1', 'Renew passport · Passport', 'asset_rule'),
          item('asset', 's1', 'Battery low · Hall alarm', 'asset_state'), item('asset', 'd1', 'Due back from Sam · Cordless drill', 'asset_loan')] },
        { items: [item('task', 't1', 'Run 5 km')] }], omitted: 0, ambiguous: [] };
      },
      isPrivate: (value) => value.ref.id === 'a1',
    });
    const agenda = await f.notify({ title: 'Agenda · Fri 6 Nov', text: '07:00 Run 5 km\nAll day · Reminder in Yours' });
    await f.send('Ran it.', 'closing', agenda.id);
    await f.settled(1);
    // Read on the turn's own authority, for the quoted day.
    expect(reads).toEqual([{ raw: { time: '2026-11-06' }, source: expect.objectContaining({ actor: 'user_self' }) }]);
    expect(f.notes(0)).toContain('Its items, each with its ref:\n- Run 5 km {"collection":"task","id":"t1"}\n'
      + '- Reminder in Yours {"collection":"asset","id":"a1"}\nIf the message tells you how that day went');
    expect(f.notes(0)).not.toContain('Battery low');
    // 2026-12-25 — nor a lent thing's return: no tool of the model's records one, so "he brought it back" would seem written down.
    expect(f.notes(0)).not.toContain('Cordless drill');
  });
  // 2026-12-21 (D-343 §10.52; case 1's part 2, check-in 33: "what became of the Big shop and the Interview with the
  //   centre — done, skipped, or should they be left out?", five days before the interview, recorded done) — what a
  //   reminder brought into the day's read ahead of its day is not the day's, as the notice leaves it off.
  it('leaves off what the read holds for a later day, keeping the day\'s, the overdue and the untimed', async () => {
    const at = (iso: string) => ({ value: { from: Date.parse(iso), to: Date.parse(iso) } });
    const task = (id: string, title: string, more: object = {}) => ({ ref: { collection: 'task', id }, kind: 'task',
      what: { value: title }, ...more });
    const read = async () => ({ clusters: [{ items: [
      { ref: { collection: 'calendar', id: 'c1' }, kind: 'calendar', what: { value: 'Run 5 km' },
        when: at('2026-11-06T12:00:00Z') },
      // A one-off occasion five days on: it reminds a week ahead, so the day's read has held it since the 4th.
      { ref: { collection: 'occasion', id: 'o1', field: 'rules.date' }, kind: 'occasion',
        what: { value: 'Interview with the centre' }, when: at('2026-11-11T19:00:00Z') },
      task('t1', 'Renew the car tax', { when: at('2026-11-04T14:00:00Z') }),
      // Due on the 7th: its day starts at UTC's midnight, which in New York is still the 6th.
      task('t3', 'Book the boiler service', { when_day: '2026-11-07', when: at('2026-11-07T00:00:00Z') }),
      task('t2', 'Ring Mam'),
    ] }], omitted: 0, ambiguous: [] });
    const closingTasks = () => [
      { title: 'Book the boiler service', ref: { collection: 'task', id: 't3' }, private: false, due: '2026-11-07' }];
    const zone = { recorded: () => false, timeZone: 'America/New_York' };
    const f = fixture({ read, isPrivate: () => false, closingTasks }, undefined, zone);
    const evening = await f.notify({ title: 'Close the day · Fri 6 Nov',
      text: '07:00 Run 5 km\n\nReply to this with what you did.' });
    await f.send('Ran it.', 'closing', evening.id);
    await f.settled(1);
    expect(f.notes(0)).toContain('Its items, each with its ref:\n- Run 5 km {"collection":"calendar","id":"c1"}\n'
      + '- Renew the car tax {"collection":"task","id":"t1"}\n- Ring Mam {"collection":"task","id":"t2"}\n'
      // A task it leaves off is one the close may still cite, done early (§10.43).
      + 'Not asked about, but cite one as done when they say they did it — their open tasks due another day or with no '
      + 'date, each with its ref:\n- Book the boiler service {"collection":"task","id":"t3"} (due 2026-11-07)\n'
      + 'If the message tells you how that day went');
    expect(f.notes(0)).not.toContain('Interview with the centre');
    // A notice that lists its reminders keeps them: they are answered apart.
    const g = fixture({ read, isPrivate: () => false }, undefined, zone);
    const day = await g.notify({ title: 'Agenda · Fri 6 Nov',
      text: '07:00 Run 5 km\n\nReminders\n1. Interview with the centre' });
    await g.send('Ran it.', 'closing', day.id);
    await g.settled(1);
    expect(g.notes(0)).toContain(
      '- Interview with the centre {"collection":"occasion","id":"o1","field":"rules.date"}\n');
  });
  it('reads every day of a weekly Agenda, and leaves a week it finds empty to the model', async () => {
    const reads: unknown[] = [];
    const f = fixture({ read: async (raw) => { reads.push(raw); return { clusters: [], omitted: 0, ambiguous: [] }; }, isPrivate: () => false });
    const agenda = await f.notify({ title: 'Agenda · Mon 2 Nov to Sun 8 Nov', text: 'Mon 2 Nov\n07:00 Run 5 km' });
    await f.send('Ran every day.', 'closing', agenda.id);
    await f.settled(1);
    expect(reads).toEqual([{ time: { first_day: '2026-11-02', last_day: '2026-11-08' } }]);
    expect(f.notes(0)).toContain(closingDayNote({ title: 'Agenda · Mon 2 Nov to Sun 8 Nov', from: '2026-11-02', to: '2026-11-08' }));
  });
  it('in the conversation Today opens, the reply to the evening notice lists the pursuits it asked about', async () => {
    const asked: unknown[] = [];
    const f = fixture({
      read: async () => ({ clusters: [{ items: [{ ref: { collection: 'calendar', id: 'work:run' }, kind: 'calendar', what: { value: 'Run 5 km' } }] }],
        omitted: 0, ambiguous: [] }),
      isPrivate: () => false,
      eveningPursuits: (source) => {
        asked.push(source);
        return [{ title: 'Learn Spanish', ref: { collection: 'asset', id: 'p1' }, private: false },
          { title: 'Run a marathon', ref: { collection: 'asset', id: 'p2' }, private: true }];
      },
    });
    const opened = await f.openClosing({ title: 'Close the day · Fri 6 Nov',
      text: '07:00 Run 5 km\n\nPursuits: Learn Spanish and a pursuit in Yours\n\nReply to this with what you did.' });
    await f.send('Ran it, and did 20 minutes of Spanish.', 'closing', opened.message_id, undefined, opened.session_id);
    await f.settled(1, opened.session_id);
    // The quote is the notice the app showed, read in its own conversation; the private pursuit is
    // listed as the evening notice names it.
    expect(JSON.parse(f.notes(0).split('\n', 1)[0]!)).toMatchObject({ reply_to: { message_id: opened.message_id, role: 'notice',
      text: 'Close the day · Fri 6 Nov\n07:00 Run 5 km\n\nPursuits: Learn Spanish and a pursuit in Yours\n\nReply to this with what you did.' } });
    expect(f.notes(0)).toContain('Its items, each with its ref:\n- Run 5 km {"collection":"calendar","id":"work:run"}\n'
      + '- Learn Spanish {"collection":"asset","id":"p1"}\n- Pursuit in Yours {"collection":"asset","id":"p2"}\nIf the message tells you how that day went');
    expect(asked).toEqual([expect.objectContaining({ actor: 'user_self' })]);
  });
  // D-340 slice 5 — a stream that includes private items named them, and the note follows it.
  it('names a private item and a private pursuit in the note when the quoted notice named them', async () => {
    const titles: string[] = [];
    const f = fixture({
      read: async () => ({ clusters: [{ items: [{ ref: { collection: 'asset', id: 'a1' }, kind: 'asset_rule', what: { value: 'Renew passport · Passport' } }] }],
        omitted: 0, ambiguous: [] }),
      isPrivate: () => true,
      eveningPursuits: () => [{ title: 'Run a marathon', ref: { collection: 'asset', id: 'p2' }, private: true }],
      namesPrivateIn: (title) => { titles.push(title); return true; },
    });
    const opened = await f.openClosing({ title: 'Close the day · Fri 6 Nov',
      text: 'All day · Renew passport · Passport\n\nPursuit: Run a marathon\n\nReply to this with what you did.' });
    await f.send('Renewed it.', 'closing', opened.message_id, undefined, opened.session_id);
    await f.settled(1, opened.session_id);
    expect(f.notes(0)).toContain('Its items, each with its ref:\n- Renew passport · Passport {"collection":"asset","id":"a1"}\n'
      + '- Run a marathon {"collection":"asset","id":"p2"}\nIf the message tells you how that day went');
    expect(titles).toEqual(['Close the day · Fri 6 Nov']);
  });
  // 2026-12-15 (D-342 §80; the owner: "go with #1") — a milestone whose date has come is listed as one, by the pursuit it is
  //   a milestone of, and ended as reached on the owner's word: the pursuits demo's third year recorded "That's the
  //   Christmas milestone done." as the day's outcome for the milestone, and never ended it.
  it('lists a milestone by its pursuit and has it ended as reached on their word, that pursuit going on (D-342 §80)', async () => {
    const closingPursuits = vi.fn((_source: unknown, _day?: string) => [
      { title: 'Play the piano again', ref: { collection: 'asset', id: 'p1' }, private: false, evening: true },
      { title: 'Carols for the family', ref: { collection: 'asset', id: 'm1' }, private: false, evening: true, past_date: '2026-11-07',
        milestone_of: { name: 'Play the piano again', private: false } },
      { title: 'Play at the recital', ref: { collection: 'asset', id: 'm2' }, private: false, evening: true, past_date: '2026-11-07',
        milestone_of: { name: 'Learn the violin', private: true } },
      { title: 'Sing at the wedding', ref: { collection: 'asset', id: 'm3' }, private: true, evening: true, past_date: '2026-11-07',
        milestone_of: { name: 'Learn to sing', private: false } }]);
    const f = fixture({ read: async () => ({ clusters: [], omitted: 0, ambiguous: [] }), isPrivate: () => false, closingPursuits });
    const evening = await f.notify({ title: 'Close the day · Sat 7 Nov', text: 'Pursuits: Play the piano again\n\nReply to this with what you did.' });
    await f.send('Played the carols after dinner. That\'s the carols milestone done.', 'closing', evening.id);
    await f.settled(1);
    const note = f.notes(0);
    expect(note).toContain('- Carols for the family {"collection":"asset","id":"m1"} (a milestone of Play the piano again) (its target date, 2026-11-07, has come)');
    expect(note).toContain('A milestone (marked "a milestone of" its pursuit) is a checkpoint on that pursuit\'s path, not a pursuit to keep on with: '
      + 'for it, saying they reached it or did it ("done" says so too) is saying they are done with it, so end the milestone first, as reached');
    expect(note).toContain('The pursuit it is a milestone of goes on: never end it, or ask whether to, because a milestone of it was reached.');
    // A private pursuit the close does not name stays unnamed, as its own line does, and so does a private milestone's.
    expect(note).toContain('- Play at the recital {"collection":"asset","id":"m2"} (a milestone of Pursuit in Yours)');
    expect(note).toContain('- Pursuit in Yours {"collection":"asset","id":"m3"} (a milestone of Pursuit in Yours)');
    expect(note).not.toContain('Learn the violin');
    expect(note).not.toContain('Learn to sing');
    // Every note of the close says it while the milestone is listed; a dated pursuit that is no milestone, or a milestone whose
    //   date is still to come, gets no such step.
    const day = { title: 'Close the day · Sat 7 Nov', from: '2026-11-07', to: '2026-11-07' };
    const carols = { title: 'Carols for the family', ref: { collection: 'asset', id: 'm1' }, past_date: '2026-11-07', milestone_of: 'Play the piano again' };
    for (const text of [closingDayNote(day, [carols]), closingFollowUpNote(day, [carols]), closingContinuedNote(day, [carols], true),
      closingContinuedNote(day, [carols], false)]) expect(text).toContain('A milestone (marked "a milestone of" its pursuit)');
    const raced = { title: 'Run a half marathon', ref: { collection: 'asset', id: 'p9' }, past_date: '2026-11-07' };
    const ahead = { title: 'Carols for the family', ref: { collection: 'asset', id: 'm1' }, milestone_of: 'Play the piano again' };
    expect(closingDayNote(day, [raced])).not.toContain('A milestone (marked');
    expect(closingDayNote(day, [ahead])).not.toContain('is a checkpoint on that pursuit\'s path');
    expect(closingDayNote(day, [ahead])).toContain('- Carols for the family {"collection":"asset","id":"m1"} (a milestone of Play the piano again)\n');
  });
  // 2026-12-25 (D-342 §107) — and one reached before its date: the pursuits demo's hundred hours, nine weeks early, were
  //   noted in the pursuit's where I am and the milestone stayed ahead.
  it('has a milestone reached before its date ended as reached too, also one it only cites, in every note of the close (D-342 §107)', () => {
    const day = { title: 'Close the day · Sat 7 Nov', from: '2026-11-07', to: '2026-11-07' };
    const piano = { title: 'Play the piano again', ref: { collection: 'asset', id: 'p1' } };
    const carols = { title: 'Carols for the family', ref: { collection: 'asset', id: 'm1' }, milestone_of: 'Play the piano again' };
    const notes = (items: ClosingItem[]): string[] => [closingDayNote(day, items), closingFollowUpNote(day, items),
      closingContinuedNote(day, items, true), closingContinuedNote(day, items, false)];
    const cited = (item: ClosingItem): ClosingItem[] => Object.assign([piano], { cite_only: [item] });
    for (const text of [...notes([piano, carols]), ...notes(cited(carols))]) {
      const step = text.split('\n').find((line) => line.includes('letting a pursuit go, or are done with one they reached'));
      expect(step?.endsWith(`they approve it before it ends.${MILESTONE_AHEAD_STEP}`)).toBe(true);
    }
    // Not with no milestone listed, nor for one whose date has come (§80 says it) or one ended while the close was open.
    for (const text of [...notes([piano]), ...notes([piano, { ...carols, past_date: '2026-11-07' }]),
      ...notes(cited({ ...carols, ended: 'reached' }))]) {
      expect(text).not.toContain(MILESTONE_AHEAD_STEP);
    }
  });
  // 2026-12-21 (D-342 §93; the owner: "fix the milestone date question too") — one not reached by its date takes a new date
  //   or is let go: the pursuits demo's case 1 answered "Not yet: climbing the stairs … is still ahead of me." on its day, and
  //   the close recorded it "as not done yet — still ahead of you" and asked nothing (replayed: 5 of 8 so, 0 of 8 with this).
  it('asks of a milestone not reached by its date for a new date or to let it go, and proposes one left to it (D-342 §93)', () => {
    const day = { title: 'Close the day · Sat 7 Nov', from: '2026-11-07', to: '2026-11-07' };
    const carols = { title: 'Carols for the family', ref: { collection: 'asset', id: 'm1' }, past_date: '2026-11-07', milestone_of: 'Play the piano again' };
    const said = 'One they have not reached by its date ("not yet", "still ahead") is not one to keep as it is, its date gone: beside the '
      + 'day\'s record, ask whether to give it a new date or let it go; when they leave the date to you, propose one that fits how they are '
      + 'getting on, with work.update (`dates`: {"target_on": "YYYY-MM-DD"}), sent alone, for their yes.';
    for (const text of [closingDayNote(day, [carols]), closingFollowUpNote(day, [carols]), closingContinuedNote(day, [carols], true),
      closingContinuedNote(day, [carols], false)]) {
      const step = text.split('\n').find((line) => line.includes('A milestone (marked'));
      expect(step?.endsWith(said)).toBe(true);
    }
    // A dated pursuit that is no milestone keeps its own choices, keeping on with it as it is among them.
    const raced = { title: 'Run a half marathon', ref: { collection: 'asset', id: 'p9' }, past_date: '2026-11-07' };
    expect(closingDayNote(day, [raced])).not.toContain('is not one to keep as it is');
    expect(closingContinuedNote(day, [raced], false)).toContain('keeping on with it as it is');
  });
  // 2026-12-16 (D-342 §84 slice 4; the spec: "Two noes running in the every-due-day stretch end it: the close asks once whether
  //   the date still stands (kept, moved, or let go), and the scale follows the answer.") — the evening notice asks it, once:
  //   the close marks the date it asked about, among the pursuits it cites, and acts on what the owner says of it.
  it('marks a date the notice asked whether it still stands, among those it cites, and acts only on what they say of it (D-342 §84 slice 4)', async () => {
    const closingPursuits = vi.fn((_source: unknown, _day?: string) => [
      { title: 'Play the piano again', ref: { collection: 'asset', id: 'p1' }, private: false, evening: true },
      { title: 'Play at Ciara\'s wedding', ref: { collection: 'asset', id: 'm1' }, private: false, evening: false, date_asked: '2026-11-14',
        milestone_of: { name: 'Play the piano again', private: false } }]);
    const f = fixture({ read: async () => ({ clusters: [], omitted: 0, ambiguous: [] }), isPrivate: () => false, closingPursuits });
    const evening = await f.notify({ title: 'Close the day · Sat 7 Nov',
      text: 'Pursuit: Play the piano again\n\nPlay at Ciara\'s wedding: is Sat 14 Nov still the date?\n\nReply to this with what you did.' });
    await f.send('Played the Canon twice. The wedding is still on.', 'closing', evening.id);
    await f.settled(1);
    const note = f.notes(0);
    expect(note).toContain('their other pursuits, each with its ref:\n- Play at Ciara\'s wedding {"collection":"asset","id":"m1"} (a milestone of Play the piano again)'
      + ' (the notice asked whether its date, 2026-11-14, still stands)\n');
    expect(note).toContain(DATE_STANDS_STEP);
    // Every note of the close says it while one is marked; none says it without.
    const day = { title: 'Close the day · Sat 7 Nov', from: '2026-11-07', to: '2026-11-07' };
    const piano = { title: 'Play the piano again', ref: { collection: 'asset', id: 'p1' } };
    const asked = Object.assign([piano], { cite_only: [{ title: 'Play at Ciara\'s wedding', ref: { collection: 'asset', id: 'm1' }, date_asked: '2026-11-14' }] });
    for (const text of [closingDayNote(day, asked), closingFollowUpNote(day, asked), closingContinuedNote(day, asked, true),
      closingContinuedNote(day, asked, false)]) expect(text).toContain(DATE_STANDS_STEP);
    expect(closingDayNote(day, [piano])).not.toContain('still stands');
  });
  it('lists every pursuit at an evening close: the evening ones asked about with their progress, the others to cite (2026-11-30)', async () => {
    // The season drive: a pursuit the chat had just made was recorded with no item every evening, and
    // "Long run, 15 km!" was not seen as past the 13 km the pursuit stood at.
    const closingPursuits = vi.fn((_source: unknown, _day?: string) => [
      { title: 'Run a half marathon', ref: { collection: 'asset', id: 'p1' }, private: false, evening: true, progress: 'progress 13 km; where I am: Longest run so far: 13 km',
        past_date: '2026-11-01', has_target: true as const },
      { title: 'Meditate ten minutes a day', ref: { collection: 'asset', id: 'p2' }, private: false, evening: false },
      { title: 'Learn Swedish', ref: { collection: 'asset', id: 'p3' }, private: true, evening: false, progress: 'progress 2 units' }]);
    const f = fixture({ read: async () => ({ clusters: [], omitted: 0, ambiguous: [] }), isPrivate: () => false, closingPursuits });
    const evening = await f.notify({ title: 'Close the day · Sat 7 Nov', text: 'Pursuits: Run a half marathon\n\nReply to this with what you did.' });
    await f.send('Long run, 15 km! Meditated too.', 'closing', evening.id);
    await f.settled(1);
    const note = f.notes(0);
    expect(note).toContain('- Run a half marathon {"collection":"asset","id":"p1"} (progress 13 km; where I am: Longest run so far: 13 km)'
      // 2026-12-02 — its target date, come: the close asks how it went.
      + ' (its target date, 2026-11-01, has come)');
    expect(note).toContain('or did not say how a pursuit went whose target date has come (marked so), ask once about the ones they left out');
    // 2026-12-02 — and, with a target number, whether a number that reaches it reaches the pursuit.
    expect(note).toContain('When the number they say reaches the target in the line of Run a half marathon, reaching it does not end the pursuit');
    // 2026-11-30 (How often) — asked for the pursuits of the day the notice closes, whose evening asked about a weekly
    // one or did not. (D-343 §10.25: the turn's lookup lists the owner's pursuits too, with no day.)
    expect(closingPursuits.mock.calls.map(([, day]) => day).filter((day) => day !== undefined)).toEqual(['2026-11-07']);
    expect(note).toContain('Not asked about, but cite one when what they say is about it — their other pursuits, each with its ref:\n'
      + '- Meditate ten minutes a day {"collection":"asset","id":"p2"}\n- Pursuit in Yours {"collection":"asset","id":"p3"}\n');
    // A private one the stream does not name keeps its name and its progress out.
    expect(note).not.toContain('Learn Swedish');
    expect(note).not.toContain('2 units');
    // The turn after it, still closing that day, lists them as the first did.
    await f.send('Oh, and Spanish too.', 'closing-2');
    await f.settled(2);
    expect(f.notes(1)).toContain('This may answer what you asked about their notice “Close the day · Sat 7 Nov”');
    expect(f.notes(1)).toContain('their other pursuits, each with its ref:\n- Meditate ten minutes a day {"collection":"asset","id":"p2"}');
    expect(f.notes(1)).toContain('- Run a half marathon {"collection":"asset","id":"p1"} (progress 13 km; where I am: Longest run so far: 13 km)');
  });
  // 2026-12-22 (D-343 §10.54; the owner chose "Both") — case 1's year 2, 22 April: "At 09:00, as this
  //   morning said, I asked my tutor … for a reference", the degree application's step, was recorded under
  //   Work that helps people, the day's other pursuit: the close listed the application to cite with nothing
  //   of the step that morning gave it.
  it('gives beside a pursuit the step this morning gave it, asked about or cited, and cites it past the cap',
    async () => {
      const pursuit = (id: string, title: string, evening: boolean, more: Record<string, unknown> = {}) => ({ title,
        ref: { collection: 'asset', id }, private: false, evening, ...more });
      const closingPursuits = vi.fn((_source: unknown, _day?: string) => [
        pursuit('p-climb', 'Get back into climbing', true, { morning_step: '12:30 — Climbing, gently: an easy hour' }),
        pursuit('p-work', 'Work that helps people', true, { morning_step: 'at 21:00: read the week\'s chapter' }),
        ...Array.from({ length: 12 }, (_, n) => pursuit(`p-${String(n)}`, `Other pursuit ${String(n + 1)}`, false)),
        pursuit('p-deg', 'Zz the degree application', false, { progress: 'target date 2028-04-30, asked about then',
          morning_step: 'at 09:00: email your tutor for the reference' }),
        pursuit('p-sv', 'Learn Swedish', false, { private: true, morning_step: 'at 18:00: one Swedish lesson' })]);
      const f = fixture({ read: async () => ({ clusters: [], omitted: 0, ambiguous: [] }), isPrivate: () => false,
        closingPursuits });
      const evening = await f.notify({ title: 'Close the day · Sat 7 Nov', text: 'Pursuits: Get back into climbing '
        + 'and Work that helps people\n\nReply to this with what you did.' });
      await f.send('At 09:00, as this morning said, I asked my tutor for a reference.', 'closing', evening.id);
      await f.settled(1);
      const note = f.notes(0);
      expect(note).toContain('- Get back into climbing {"collection":"asset","id":"p-climb"} (this morning\'s '
        + 'step: 12:30 — Climbing, gently: an easy hour)\n- Work that helps people {"collection":"asset",'
        + '"id":"p-work"} (this morning\'s step at 21:00: read the week\'s chapter)');
      // Cited, after its progress; kept past the twelve to cite, the last of the others giving it room.
      expect(note).toContain('- Zz the degree application {"collection":"asset","id":"p-deg"} (target date '
        + '2028-04-30, asked about then) (this morning\'s step at 09:00: email your tutor for the reference)');
      expect(note).toContain('- Other pursuit 11 {"collection":"asset","id":"p-10"}');
      expect(note).not.toContain('Other pursuit 12');
      // A private one the close does not name keeps its step out, as its name.
      expect(note).not.toContain('one Swedish lesson');
    });
  // 2026-12-13 (D-342 §77; the owner: "do #3") — the §75 season W's evening: after the yes to the half marathon's 15 km and
  //   the yes to letting Spanish go, the answer still listed the half marathon at 12 km and Spanish as worked toward.
  it('lists an evening close\'s items again on the answer as they stand: a pursuit\'s progress now, one ended since marked so', async () => {
    let km = 12; let spanishEnded = false;
    const closingPursuits = vi.fn((_source: unknown, _day?: string) => [
      ...(spanishEnded ? [] : [{ title: 'Learn Spanish', ref: { collection: 'asset', id: 'p-es' }, private: false, evening: true, progress: 'progress 6 units' }]),
      { title: 'Run a half marathon', ref: { collection: 'asset', id: 'p-run' }, private: false, evening: false, progress: `progress ${km} km` }]);
    const endedPursuits = vi.fn((_source: unknown, ids: readonly string[]) => spanishEnded && ids.includes('p-es')
      ? [{ ref: { collection: 'asset', id: 'p-es' }, ended_as: 'let_go' as const }] : []);
    const f = fixture({ read: async () => ({ clusters: [{ items: [{ ref: { collection: 'calendar', id: 'work:gym' }, kind: 'calendar',
      what: { value: 'Strength session' } }] }], omitted: 0, ambiguous: [] }), isPrivate: () => false, closingPursuits, endedPursuits });
    const evening = await f.notify({ title: 'Close the day · Sat 7 Nov', text: '15:00 Strength session\n\nPursuits: Learn Spanish\n\nReply to this with what you did.' });
    await f.send('Long run, 15 km. No Spanish, I\'m letting it go.', 'closing', evening.id);
    await f.settled(1);
    expect(f.notes(0)).toContain('Its items, each with its ref:\n- Strength session {"collection":"calendar","id":"work:gym"}\n'
      + '- Learn Spanish {"collection":"asset","id":"p-es"} (progress 6 units)\n');
    expect(f.notes(0)).toContain('- Run a half marathon {"collection":"asset","id":"p-run"} (progress 12 km)\n');
    expect(endedPursuits).not.toHaveBeenCalled();
    // The owner said yes to both: the 15 km kept, Spanish let go.
    km = 15; spanishEnded = true;
    await f.send('That\'s everything for today.', 'closing-2');
    await f.settled(2);
    expect(f.notes(1)).toContain('This may answer what you asked about their notice “Close the day · Sat 7 Nov”');
    expect(f.notes(1)).toContain('Its items, each with its ref:\n- Strength session {"collection":"calendar","id":"work:gym"}\n'
      + '- Learn Spanish {"collection":"asset","id":"p-es"} (ended: let go)\n');
    expect(f.notes(1)).toContain('their other pursuits, each with its ref:\n- Run a half marathon {"collection":"asset","id":"p-run"} (progress 15 km)\n');
    expect(f.notes(1)).not.toContain('6 units');
    // Asked only of the pursuit the read no longer listed.
    expect(endedPursuits.mock.calls.map(([, ids]) => ids)).toEqual([['p-es']]);
  });
  // 2026-12-07 (D-343 §10.43; the owner: "go ahead", to "Close the day ticks off only tasks on that day's list") — the §36
  //   season drive's podcast, due on the Sunday and listened to on the Saturday, was recorded with no item and stayed open.
  it('lists the owner\'s open tasks that are not the day\'s at an evening close, for a record of one done early to cite', async () => {
    const tasks = [
      // The day's own, which its read lists: not again.
      { title: 'Pay the gas bill', ref: { collection: 'task', id: 't0' }, private: false, due: '2026-11-07' },
      { title: 'Listen to a Spanish podcast', ref: { collection: 'task', id: 't1' }, private: false, due: '2026-11-08' },
      { title: 'Practise the speech', ref: { collection: 'task', id: 't2' }, private: true, due: '2026-11-09' },
      { title: 'Renew the gym membership', ref: { collection: 'task', id: 't3' }, private: false }];
    const closingTasks = vi.fn((_source: unknown, _day?: string) => tasks);
    const f = fixture({ read: async () => ({ clusters: [{ items: [{ ref: { collection: 'task', id: 't0' }, kind: 'task', what: { value: 'Pay the gas bill' } }] }],
      omitted: 0, ambiguous: [] }), isPrivate: () => false, closingTasks });
    const evening = await f.notify({ title: 'Close the day · Sat 7 Nov', text: 'Due · Pay the gas bill\n\nReply to this with what you did.' });
    await f.send('Paid the gas bill, and listened to a Spanish podcast.', 'closing', evening.id);
    await f.settled(1);
    const note = f.notes(0);
    expect(note).toContain('Its items, each with its ref:\n- Pay the gas bill {"collection":"task","id":"t0"}\n'
      + 'Not asked about, but cite one as done when they say they did it — their open tasks due another day or with no date, each with its ref:\n'
      + '- Listen to a Spanish podcast {"collection":"task","id":"t1"} (due 2026-11-08)\n- Renew the gym membership {"collection":"task","id":"t3"}\n'
      + 'If the message tells you how that day went');
    // A task for a private pursuit, under another name, could not be matched to anything they say: left out.
    expect(note).not.toContain('Practise the speech');
    expect(note).not.toContain('"t2"');
    expect(closingTasks.mock.calls.map(([, day]) => day)).toEqual(['2026-11-07']);
    // The turn after it, still closing that day, lists them as the first did.
    await f.send('That is all.', 'closing-2');
    await f.settled(2);
    expect(f.notes(1)).toContain('This may answer what you asked about their notice “Close the day · Sat 7 Nov”');
    expect(f.notes(1)).toContain('their open tasks due another day or with no date, each with its ref:\n'
      + '- Listen to a Spanish podcast {"collection":"task","id":"t1"} (due 2026-11-08)\n');
  });
  // 2026-12-24 (D-343 §10.61; the owner: "yes go ahead, close bills and bookings too") — "Paid the City Water bill", three
  //   days before it was due, was recorded with no item, and the bill stayed open.
  it('lists the bills and other commitments due in the fortnight after, by their day among the tasks, for a record of one kept early to cite', async () => {
    const at = (iso: string) => ({ value: { from: Date.parse(iso), to: Date.parse(iso) } });
    const item = (collection: string, id: string, value: string, more: Record<string, unknown> = {}) =>
      ({ ref: { collection, id }, kind: collection, what: { value }, when: {}, ...more });
    const rent = item('commitment', 'c0', 'Pay the rent', { when_day: '2026-11-07' });
    const read = vi.fn(async (raw: unknown) => ({ clusters: [{ items: (raw as { time: unknown }).time === '2026-11-07' ? [rent] : [
      // The day's own, which its read lists: not again.
      rent,
      item('commitment', 'c1', 'Send Anna the signed quote', { when_day: '2026-11-10' }),
      // With a time and no day of its own, its day on the owner's clock.
      item('mail_fact', 'm1', 'Bill: City Water', { kind: 'bill', when: at('2026-11-12T23:30:00Z') }),
      item('commitment', 'c2', 'Pay the clinic', { when_day: '2026-11-11' }),
      // One that takes place on its day cannot have been done before it, and the tasks are listed already.
      item('booking', 'b1', 'Haircut', { when: at('2026-11-09T10:00:00Z') }),
      item('mail_fact', 'm2', 'Reservation: Hotel Lumen', { kind: 'reservation', when: at('2026-11-14T15:00:00Z') }),
      item('calendar', 'e1', 'Interview with the centre', { when: at('2026-11-10T09:00:00Z') }),
      item('task', 't1', 'Listen to a Spanish podcast', { when_day: '2026-11-08' })] }], omitted: 0, ambiguous: [] }));
    const closingTasks = () => [
      { title: 'Listen to a Spanish podcast', ref: { collection: 'task', id: 't1' }, private: false, due: '2026-11-08' },
      { title: 'Practise the speech', ref: { collection: 'task', id: 't2' }, private: false, due: '2026-11-12' },
      { title: 'Renew the gym membership', ref: { collection: 'task', id: 't3' }, private: false }];
    const f = fixture({ read, isPrivate: (listed: { ref: { id: string } }) => listed.ref.id === 'c2', closingTasks }, undefined, { recorded: () => false, timeZone: 'Europe/Paris' });
    const evening = await f.notify({ title: 'Close the day · Sat 7 Nov', text: 'Due · Pay the rent\n\nReply to this with what you did.' });
    await f.send('Paid the rent, and the City Water bill.', 'closing', evening.id);
    await f.settled(1);
    expect(read.mock.calls.map(([raw]) => (raw as { time: unknown }).time)).toEqual(['2026-11-07', { first_day: '2026-11-08', last_day: '2026-11-21' }]);
    expect(f.notes(0)).toContain('Its items, each with its ref:\n- Pay the rent {"collection":"commitment","id":"c0"}\n'
      + 'Not asked about, but cite one as done when they say they did it — their open tasks, bills and other commitments due another day or with no date, '
      + 'each with its ref:\n- Listen to a Spanish podcast {"collection":"task","id":"t1"} (due 2026-11-08)\n'
      + '- Send Anna the signed quote {"collection":"commitment","id":"c1"} (due 2026-11-10)\n'
      + '- Practise the speech {"collection":"task","id":"t2"} (due 2026-11-12)\n'
      + '- Bill: City Water {"collection":"mail_fact","id":"m1"} (due 2026-11-13)\n'
      + '- Renew the gym membership {"collection":"task","id":"t3"}\n'
      + 'If the message tells you how that day went');
    // A private one, under another name, could not be matched to anything they say.
    expect(f.notes(0)).not.toContain('clinic');
  });
  it('closes the day all the same when what is due after it cannot be read, and reads nothing ahead for a reply to the Agenda', async () => {
    const day = { clusters: [{ items: [{ ref: { collection: 'task', id: 't0' }, kind: 'task', what: { value: 'Pay the gas bill' } }] }], omitted: 0, ambiguous: [] };
    const read = vi.fn(async (raw: unknown) => {
      if (typeof (raw as { time: unknown }).time !== 'string') throw new Error('the agenda is busy');
      return day;
    });
    const closingTasks = () => [{ title: 'Ring Mam', ref: { collection: 'task', id: 't1' }, private: false }];
    const f = fixture({ read, isPrivate: () => false, closingTasks });
    const evening = await f.notify({ title: 'Close the day · Sat 7 Nov', text: 'Due · Pay the gas bill\n\nReply to this with what you did.' });
    await f.send('Paid the gas bill.', 'closing', evening.id);
    await f.settled(1);
    expect(read).toHaveBeenCalledTimes(2);
    expect(f.notes(0)).toContain('Its items, each with its ref:\n- Pay the gas bill {"collection":"task","id":"t0"}\n'
      + 'Not asked about, but cite one as done when they say they did it — their open tasks due another day or with no date, each with its ref:\n'
      + '- Ring Mam {"collection":"task","id":"t1"}\n');
    const agenda = await f.notify({ title: 'Agenda · Fri 6 Nov', text: 'Due · Pay the gas bill' });
    await f.send('Paid it.', 'closing-2', agenda.id);
    await f.settled(2);
    expect(read.mock.calls.slice(2).map(([raw]) => (raw as { time: unknown }).time)).toEqual(['2026-11-06']);
  });
  it('names a task for a private pursuit when the notice names private items, and lists at most a dozen', async () => {
    const many = Array.from({ length: 20 }, (_, n) => ({ title: `Task ${String(n)}`, ref: { collection: 'task', id: `t${String(n)}` }, private: false,
      due: `2026-11-${String(8 + n).padStart(2, '0')}` }));
    const f = fixture({ read: async () => ({ clusters: [], omitted: 0, ambiguous: [] }), isPrivate: () => false, namesPrivateIn: () => true,
      closingTasks: () => [{ title: 'Practise the speech', ref: { collection: 'task', id: 'tp' }, private: true, due: '2026-11-08' }, ...many] });
    const evening = await f.notify({ title: 'Close the day · Sat 7 Nov', text: 'Reply to this with what you did.' });
    await f.send('Practised the speech.', 'closing', evening.id);
    await f.settled(1);
    const note = f.notes(0);
    expect(note).toContain('each with its ref:\n- Practise the speech {"collection":"task","id":"tp"} (due 2026-11-08)\n- Task 0 {"collection":"task","id":"t0"}');
    expect(note).toContain('- Task 10 {"collection":"task","id":"t10"} (due 2026-11-18)\n');
    expect(note).not.toContain('Task 11 ');
  });
  it('lists no tasks for a reply to the Agenda, whose close is not the evening\'s', async () => {
    const closingTasks = vi.fn(() => [{ title: 'Listen to a Spanish podcast', ref: { collection: 'task', id: 't1' }, private: false, due: '2026-11-08' }]);
    const f = fixture({ read: async () => ({ clusters: [], omitted: 0, ambiguous: [] }), isPrivate: () => false, closingTasks });
    const agenda = await f.notify({ title: 'Agenda · Fri 6 Nov', text: '07:00 Run 5 km' });
    await f.send('Ran it.', 'closing', agenda.id);
    await f.settled(1);
    expect(f.notes(0)).not.toContain('Listen to a Spanish podcast');
    expect(closingTasks).not.toHaveBeenCalled();
  });
  it('lists no pursuits for a reply to the Agenda, which does not ask about them', async () => {
    const eveningPursuits = vi.fn(() => [{ title: 'Learn Spanish', ref: { collection: 'asset', id: 'p1' }, private: false }]);
    const f = fixture({ read: async () => ({ clusters: [], omitted: 0, ambiguous: [] }), isPrivate: () => false, eveningPursuits });
    const agenda = await f.notify({ title: 'Agenda · Fri 6 Nov', text: '07:00 Run 5 km' });
    await f.send('Ran it.', 'closing', agenda.id);
    await f.settled(1);
    expect(f.notes(0)).not.toContain('Learn Spanish');
    expect(eveningPursuits).not.toHaveBeenCalled();
  });
  it('adds them to a reply on the messenger too, which quotes the Agenda by its message there', async () => {
    const f = fixture();
    await f.notify({ title: 'Agenda · Sat 7 Nov', text: '07:00 Run 5 km' });
    const source = { channel: 'messenger', actor: 'user_self', vendor: 'telegram', from: '42' } as const;
    await f.raw.runMessengerTurn({
      channel: { surface: 'messenger-telegram', onInbound: () => undefined, deliver: async () => undefined },
      sessionStore: f.raw.sessionStore,
      inbound: { session_id: 's', surface: 'messenger-telegram', text: 'Ran it.', from: '42', source, dispatch_depth: 0, ts: Date.now() },
      native_reply_to: '801', native_reply_context: await f.bridge.nativeReply('s', 'telegram', '801'),
    });
    expect(f.notes(0)).toContain(closingDayNote({ title: 'Agenda · Sat 7 Nov', from: '2026-11-07', to: '2026-11-07' }));
  });
});

describe('2026-11-30 (the season drive) — the owner\'s message without Recued\'s closing note on its end', () => {
  it('takes each kind of note off, and leaves a message without one as it is', () => {
    const quote = { title: 'Close the day · Tue 1 Dec', from: '2026-12-01', to: '2026-12-01' };
    const items = [{ title: 'Team stand-up', ref: { collection: 'calendar', id: 'c1' } }];
    const said = quoting('Close the day · Tue 1 Dec\n09:30 Team stand-up');
    expect(withoutClosingNotes(`${said}${closingDayNote(quote, items)}`)).toBe(said);
    expect(withoutClosingNotes(`${said}${closingDayNote(quote)}`)).toBe(said);
    expect(withoutClosingNotes(`That's everything for today.${closingFollowUpNote(quote, items)}`)).toBe("That's everything for today.");
    expect(withoutClosingNotes(`Add the walk too.${closingFollowUpNote(quote, items, true)}`)).toBe('Add the walk too.');
    for (const plain of ['Ran 10 km [my best]', 'See [the note]', said, '']) expect(withoutClosingNotes(plain)).toBe(plain);
  });
});

describe('2026-11-30 (the season drive) — a pursuit\'s progress and the other pursuits, as a closing note lists them', () => {
  const quote = { title: 'Close the day · Sat 7 Nov', from: '2026-11-07', to: '2026-11-07' };
  const run = { title: 'Run a half marathon', ref: { collection: 'asset', id: 'p1' }, progress: 'progress 13 km' };
  const meditate = { title: 'Meditate ten minutes a day', ref: { collection: 'asset', id: 'p2' } };
  it('marks a cite-only pursuit already recorded, keeps the list through a cap, and shows it on a note with no items', () => {
    const day = withRecorded(Object.assign([run], { cite_only: [meditate] }), [{ title: 'Meditated', outcome: 'done', ref: meditate.ref }]);
    expect((day as { cite_only?: unknown[] }).cite_only).toEqual([{ ...meditate, recorded: 'done' }]);
    // Recorded on a pursuit the note cites, it is not "recorded with no item".
    expect((day as { recorded_other?: unknown[] }).recorded_other).toBeUndefined();
    expect(closingDayNote(quote, day)).toContain('- Meditate ten minutes a day {"collection":"asset","id":"p2"} (already recorded: done)');
    expect(closingDayNote(quote, day)).toContain('What is already recorded (marked so, or listed as already_recorded)');
    const many = Object.assign(Array.from({ length: 30 }, (_, n) => ({ title: `Item ${String(n)}`, ref: { collection: 'task', id: `t${String(n)}` } })), { cite_only: [meditate] });
    expect(closingFollowUpNote(quote, many)).toContain('their other pursuits, each with its ref:\n- Meditate ten minutes a day');
    expect(closingFollowUpNote(quote, many, true)).toContain('their other pursuits, each with its ref:\n- Meditate ten minutes a day');
    expect(closingDayNote(quote, Object.assign([], { cite_only: [meditate] }))).toContain('their other pursuits, each with its ref:\n- Meditate ten minutes a day');
  });
  // 2026-12-07 (D-343 §10.43) — the owner's open tasks that are not the day's, listed for a record to cite.
  it('marks a listed task already recorded, and lists the tasks on every note of the close', () => {
    const podcast = { title: 'Listen to a Spanish podcast', ref: { collection: 'task', id: 't1' }, due: '2026-11-08' };
    const gym = { title: 'Renew the gym membership', ref: { collection: 'task', id: 't2' } };
    const day = withRecorded(Object.assign([run], { cite_tasks: [podcast, gym] }), [{ title: 'No podcast today', outcome: 'skipped', ref: podcast.ref }]);
    expect((day as { cite_tasks?: unknown[] }).cite_tasks).toEqual([{ ...podcast, recorded: 'skipped' }, gym]);
    // Recorded on a task the note lists, it is not "recorded with no item".
    expect((day as { recorded_other?: unknown[] }).recorded_other).toBeUndefined();
    const block = 'Not asked about, but cite one as done when they say they did it — their open tasks due another day or with no date, each with its ref:\n'
      + '- Listen to a Spanish podcast {"collection":"task","id":"t1"} (due 2026-11-08) (already recorded: skipped)\n'
      + '- Renew the gym membership {"collection":"task","id":"t2"}\n';
    expect(closingDayNote(quote, day)).toContain(block);
    expect(closingDayNote(quote, day)).toContain('What is already recorded (marked so, or listed as already_recorded)');
    expect(closingFollowUpNote(quote, day)).toContain(block);
    expect(closingFollowUpNote(quote, day, true)).toContain(block);
    expect(closingDayNote(quote, Object.assign([], { cite_tasks: [gym] }))).toContain('each with its ref:\n- Renew the gym membership {"collection":"task","id":"t2"}\n');
    expect(closingDayNote(quote, [run])).not.toContain('their open tasks');
  });
  // 2026-12-24 (D-343 §10.61) — a bill due soon keeps its place by day under the cap; one due after a dozen others has none.
  it('puts what is due after the day among the tasks by its day, at most a dozen in all', () => {
    const task = (id: string, due?: string) => ({ title: id, ref: { collection: 'task', id }, ...(due !== undefined ? { due } : {}) });
    const bill = (id: string, due?: string) => ({ title: id, ref: { collection: 'commitment', id }, ...(due !== undefined ? { due } : {}) });
    const ids = (items: ReadonlyArray<{ ref: { id: string } }>) => items.map((item) => item.ref.id);
    expect(ids(withDueAhead([task('a', '2026-11-08'), task('b', '2026-11-10'), task('c')], [bill('x', '2026-11-10'), bill('y', '2026-11-09'), bill('z')])))
      .toEqual(['a', 'y', 'b', 'x', 'z', 'c']);
    expect(ids(withDueAhead([], [bill('x', '2026-11-10')]))).toEqual(['x']);
    const many = Array.from({ length: 12 }, (_, n) => task(`t${String(n)}`, `2026-11-${String(8 + n).padStart(2, '0')}`));
    expect(ids(withDueAhead(many, [bill('soon', '2026-11-08'), bill('late', '2026-11-20')])))
      .toEqual(['t0', 'soon', ...Array.from({ length: 10 }, (_, n) => `t${String(n + 1)}`)]);
  });
  // 2026-12-02 (the year time-lapse) — the half marathon's race came and went, the pursuit active 33 weeks after, and no
  //   evening asked how it went.
  // 2026-12-02 (the owner: "go ahead with all those still open items") — a pursuit's target number (`attributes.target`).
  // 2026-12-13 (D-342 §77; the owner: "do #3") — what a note after the close's first lists: the items that turn listed, in
  //   its order and under its names, each with its details as read now; a pursuit ended since, marked so and nothing more.
  it('keeps the items the close listed, each as read now, a pursuit ended since marked with how and nothing it worked toward', () => {
    const quote = { title: 'Close the day · Sat 7 Nov', from: '2026-11-07', to: '2026-11-07' };
    const kept = Object.assign([
      { title: 'Strength session', ref: { collection: 'calendar', id: 'c1' }, recorded: 'done' as const },
      { title: 'Learn Spanish', ref: { collection: 'asset', id: 'p-es' }, progress: 'progress 6 units', past_date: '2026-11-01', has_target: true as const },
      { title: 'Call the plumber', ref: { collection: 'task', id: 't1' } },
      { title: 'Pursuit in Yours', ref: { collection: 'asset', id: 'p-x' }, recorded: 'skipped' as const },
    ], { cite_only: [{ title: 'Run a half marathon', ref: { collection: 'asset', id: 'p-run' }, progress: 'progress 12 km' },
      { title: 'Learn chess', ref: { collection: 'asset', id: 'p-chess' }, progress: 'progress 3 openings' }],
    cite_tasks: [{ title: 'Listen to a podcast', ref: { collection: 'task', id: 't2' }, due: '2026-11-09' }],
    recorded_other: [{ title: 'Went for a walk', outcome: 'done' as const }] });
    const fresh = Object.assign([
      // An item the day has now that the close did not list: not one it asks about.
      { title: 'Dinner with Sam', ref: { collection: 'calendar', id: 'c9' } },
      { title: 'Strength session at the gym', ref: { collection: 'calendar', id: 'c1' }, recorded: 'skipped' as const },
    ], { cite_only: [{ title: 'Run a half marathon', ref: { collection: 'asset', id: 'p-run' }, progress: 'progress 15 km' },
      { title: 'Meditate ten minutes a day', ref: { collection: 'asset', id: 'p-new' } }],
    // The plumber's call moved to the Sunday: an open task due another day now.
    cite_tasks: [{ title: 'Call the plumber', ref: { collection: 'task', id: 't1' }, due: '2026-11-08' }] });
    // An ending is for the pursuits the read no longer lists: one it lists is as it reads.
    const merged = keptClosingItems(kept, fresh, new Map([['p-es', 'let_go'], ['p-chess', 'reached'], ['p-run', 'reached']]));
    expect([...merged]).toEqual([
      // What is recorded is marked after this, against these items.
      { title: 'Strength session', ref: { collection: 'calendar', id: 'c1' } },
      { title: 'Learn Spanish', ref: { collection: 'asset', id: 'p-es' }, ended: 'let_go' },
      { title: 'Call the plumber', ref: { collection: 'task', id: 't1' }, due: '2026-11-08' },
      // Neither read nor ended (a read that left a private one out): as it was.
      { title: 'Pursuit in Yours', ref: { collection: 'asset', id: 'p-x' } },
    ]);
    expect(merged.cite_only).toEqual([{ title: 'Run a half marathon', ref: { collection: 'asset', id: 'p-run' }, progress: 'progress 15 km' },
      { title: 'Learn chess', ref: { collection: 'asset', id: 'p-chess' }, ended: 'reached' }]);
    expect(merged.cite_tasks).toEqual([{ title: 'Listen to a podcast', ref: { collection: 'task', id: 't2' }, due: '2026-11-09' }]);
    expect(merged.recorded_other).toBeUndefined();
    const note = closingFollowUpNote(quote, merged, false, true);
    expect(note).toContain('- Learn Spanish {"collection":"asset","id":"p-es"} (ended: let go)\n');
    expect(note).toContain('- Learn chess {"collection":"asset","id":"p-chess"} (ended: reached)\n');
    expect(note).toContain('- Run a half marathon {"collection":"asset","id":"p-run"} (progress 15 km)\n');
    expect(note).not.toContain('Dinner with Sam');
    expect(note).not.toContain('Meditate');
    // Ended, Spanish's target date and number are asked about no more: their steps go with them.
    expect(closingFollowUpNote(quote, kept, false, true)).toContain('whose target date has come');
    expect(closingFollowUpNote(quote, kept, false, true)).toContain('reaches the target in the line of Learn Spanish');
    expect(note).not.toContain('whose target date has come');
    expect(note).not.toContain('reaches the target');
  });
  // 2026-12-11 (D-342 §56 slice 2) — the chat's own description of an ending says the same: done with it, not reached.
  it('describes `ended_as` as done with it, a target reached ending nothing', () => {
    const endedAs = (TIER1_TOOL_DESCRIPTORS['work.update'].arg_schema as { properties: Record<string, { description?: string }> }).properties.ended_as;
    expect(endedAs?.description).toContain('`reached` when they are done with it, having reached what it worked toward');
    expect(endedAs?.description).toContain('Reaching a target alone does not end a pursuit.');
  });
  it('asks whether a pursuit is reached when the number they say reaches its target, only for a pursuit with one', () => {
    const toward = { ...run, progress: 'progress 20 km; target 21.1 km', has_target: true as const };
    // 2026-12-11 (D-342 §56 slice 2; the owner: "reaching the goal does not mean that the pursuit is stopped") — what next, not
    //   whether it is reached, and ended only once they are done with it.
    const ask = 'When the number they say reaches the target in the line of Run a half marathon, reaching it does not end the pursuit: also ask, '
      + 'in a few words, what they want next with it: a new target, keeping on with it as it is, or ending it. End it only when they say they '
      + 'are done with it, as below.';
    expect(closingDayNote(quote, [toward])).toContain('- Run a half marathon {"collection":"asset","id":"p1"} (progress 20 km; target 21.1 km)');
    expect(closingDayNote(quote, [toward])).toContain(ask);
    expect(closingFollowUpNote(quote, [toward])).toContain(ask);
    // Beside the progress step: it reads the number they said. Not in the ask-once step, nor before the record (see the step).
    expect(closingDayNote(quote, [toward])).toContain('and a lesson is not a unit finished. When the number they say reaches');
    expect(closingDayNote(quote, [toward])).toContain('If they did not mention every item above, ask once about the ones they left out');
    // A pursuit cited only, with a target, asks it too; none with a target, nothing.
    expect(closingDayNote(quote, Object.assign([meditate], { cite_only: [toward] }))).toContain(ask);
    expect(closingDayNote(quote, [run])).not.toContain('reaches the target in the line of');
    // 2026-12-04 — by name, each pursuit with one, and none else (the year's pilot asked it of the half marathon, its race
    //   still to come, told "a pursuit's target").
    const spanish = { title: 'Learn Spanish', ref: { collection: 'asset', id: 'p3' }, progress: 'progress 19 units; target 20 units', has_target: true as const };
    expect(closingDayNote(quote, [toward, spanish, run])).toContain('reaches the target in the line of Run a half marathon or Learn Spanish, reaching it');
    const raced = { ...run, progress: 'target date 2026-12-27, asked about then' };
    expect(closingDayNote(quote, [raced, spanish])).toContain('reaches the target in the line of Learn Spanish, reaching it');
    // 2026-12-11 (D-342 §56 slice 2) — a target reached says so and has no `has_target`: no number is asked about as reaching
    //   it again, and the step is not there for it.
    const done = { ...spanish, progress: 'progress 21 units; target 20 units, reached', has_target: undefined };
    expect(closingDayNote(quote, [done])).toContain('- Learn Spanish {"collection":"asset","id":"p3"} (progress 21 units; target 20 units, reached)');
    expect(closingDayNote(quote, [done])).not.toContain('reaches the target in the line of');
  });

  // 2026-12-20 (D-342 §92; the owner: "for something simple like 5km … the goal is reachable in a month rather than the set
  //   5 months … current may not really allow natural early completion?", then "go ahead with the early finish fix too") —
  //   "Run 5 km without stopping" by a birthday six weeks off, reached, was asked nothing (its line named the date alone).
  it('asks what next of a number reached before its target date, unless the day is the goal, and tells the turns after its record (D-342 §92)', async () => {
    const early = { title: 'Run 5 km without stopping', ref: { collection: 'asset', id: 'p5' },
      progress: 'best 4.1 km, higher is better; target 5 km; target date 2026-12-27, asked about then', early_target: true as const };
    const step = ' When the number they say reaches the target in the line of Run 5 km without stopping before its target date: '
      + 'if the pursuit is for an event on that date, such as a race (a marathon, a half marathon, a 10 km), an exam or a show, it is '
      + 'reached on that day, and a number before then is practice for it: ask nothing of it, as the evening of its date asks how it '
      + 'went. Otherwise, when that number is what it works toward (5 km without stopping, the last unit of a course, a sum saved), it '
      + 'is reached early, which does not end the pursuit: also ask, in a few words, what they want next with it: a new target, keeping '
      + 'on with it as it is, or ending it. End it only when they say they are done with it. Do not ask them whether a pursuit is for '
      + 'an event: tell it from its name and its line.';
    for (const note of [closingDayNote(quote, [early, run]), closingFollowUpNote(quote, [early]), closingContinuedNote(quote, [early], true),
      closingDayNote(quote, Object.assign([run], { cite_only: [early] }))]) expect(note).toContain(step);
    // After a target's own (§56 slice 2), each naming its own pursuits; the line as the host gives it.
    const spanish = { title: 'Learn Spanish', ref: { collection: 'asset', id: 'p3' }, progress: 'progress 19 units; target 20 units', has_target: true as const };
    const both = closingDayNote(quote, [early, spanish]);
    expect(both.indexOf(step)).toBeGreaterThan(both.indexOf('reaches the target in the line of Learn Spanish, reaching it'));
    expect(both).toContain(`- Run 5 km without stopping {"collection":"asset","id":"p5"} (${early.progress})`);
    // None for a close with no such pursuit, nor the tool's steps.
    for (const note of [closingDayNote(quote, [run, spanish]), closingDayNote(quote), closingToolSteps('2026-11-07')])
      expect(note).not.toContain('before its target date');
    // The turns after its record's yes are told what reaching it brings, as a target close's are.
    const itemsWith = async () => [early];
    const open = createOpenClosings(() => 0, async () => false, () => true);
    const first = await open.begin('s', quoting('Close the day · Sat 7 Nov\nPursuit: Run 5 km without stopping\n\nReply to this with what you did.'),
      '2026-11-07', itemsWith);
    open.end('s', first.closing, ['episode.record']);
    expect((await open.begin('s', 'Approved: Record your day.', '2026-11-07', itemsWith, true)).line).toBe(closingRecordedNote(first.closing!.quote, false));
    expect((await open.begin('s', 'Keep it as it is for now.', '2026-11-07', itemsWith)).line).toBe(closingRecordedNote(first.closing!.quote, true));
  });
  // 2026-12-23 (D-343 §10.57; the owner: "Build it, then rerun") — case 1's year 2: "I'm on the autumn training,
  //   from Tuesday the 3rd of October" went in as the day's chat, and the pursuit's Where I am kept "No idea where
  //   to start".
  it('updates Where I am when they say where they now stand, a milestone\'s news on its pursuit (D-343 §10.57)', () => {
    const career = { title: 'Work that helps people', ref: { collection: 'asset', id: 'p2' },
      progress: 'where I am: No idea where to start' };
    for (const note of [closingDayNote(quote, [career, run]), closingFollowUpNote(quote, [career]),
      closingContinuedNote(quote, [career], true), closingDayNote(quote), closingToolSteps('2026-11-07')]) {
      expect(note).toContain(WHERE_THEY_STAND);
      // The progress step's last sentence: after its number and before what is not part of the record.
      expect(note.indexOf(WHERE_THEY_STAND)).toBeGreaterThan(note.indexOf('and a lesson is not a unit finished.'));
      expect(note.indexOf(WHERE_THEY_STAND)).toBeLessThan(note.indexOf('Anything else they ask for'));
      // 2026-12-23 (D-343 §10.58) — and a milestone it leaves out of reach by its date: a date proposed, named.
      expect(note).toContain(WHERE_THEY_STAND + MILESTONE_DATE);
    }
  });

  // 2026-12-20 (D-342 §91; the owner: "fix and build yes") — the pursuits demo's birthday: "Run 5 km without stopping"
  //   reached on its date, "Next: 10 km, by … 10 June 2028." moved the date alone (told "if they give it a new date, set that
  //   first"); told the same with its date ahead, flash proposed a new "Run 10 km" pursuit 6 of 6.
  it('keeps a next target on the pursuit it is for, with its date, in every close and the owner\'s turns after its record (D-342 §91)', () => {
    const raced = { ...run, past_date: '2026-11-01' };
    // Every close's steps, whatever its items: the next target may be said of any pursuit, its date come or not.
    for (const note of [closingDayNote(quote, [raced]), closingDayNote(quote, [run]), closingDayNote(quote),
      closingFollowUpNote(quote, [raced]), closingContinuedNote(quote, [run], true), closingToolSteps('2026-11-07')]) {
      expect(note).toContain(`Anything else they ask for (a new pursuit, moving an item) is not part of the record: do it in this turn, as in any reply. ${NEXT_TARGET}`);
    }
    // After the record's yes, in a turn the owner opened (what next is often answered there), and only there.
    expect(closingRecordedNote(quote, true)).toContain(`reaching its target alone does not end it. ${NEXT_TARGET}]`);
    expect(closingRecordedNote(quote, false)).not.toContain('A next target they give');
    expect(closingRecordedNote(quote, true, { target: false })).not.toContain('A next target they give');
    // The date's step offers a new target too, and sets it with its date in one call; a close with no date come says nothing of it.
    expect(closingDayNote(quote, [raced])).toContain('then whether they want a new target or date, to keep on with it as it is, or to end it');
    expect(closingDayNote(quote, [raced])).toContain('if they give it a new target or date, set that first, with work.update (`attributes.target` '
      + 'for a target, `dates`: {"target_on": "YYYY-MM-DD"} for a date, both in the one call when they give both).');
    expect(closingFollowUpNote(quote, [raced])).toContain('ask in a few words what they want next with it: a new target or date, keeping on');
    expect(closingDayNote(quote, [run])).not.toContain('a new target or date');
  });

  it('marks a pursuit whose target date has come, asks how it went before the record, once; a note with none says nothing of dates', () => {
    const raced = { ...run, past_date: '2026-11-01' };
    const ask = '1. If they did not mention every item above, or did not say how a pursuit went whose target date has come (marked so), ask once '
      + 'about the ones they left out (did they do it, skip it, or should it be left out?) and how that pursuit went and record nothing until they answer.';
    // 2026-12-11 (D-342 §56 slice 2) — ended first only when they are done with it, not when they reached it.
    const then = 'only once they say they are done with it, or are letting it go (running it or finishing it is not saying so), end it first, with '
      + 'work.update and `ended_as` (`reached` or `let_go`), sent alone; if they give it a new target or date, set that first, with work.update '
      + '(`attributes.target` for a target, `dates`: {"target_on": "YYYY-MM-DD"} for a date, both in the one call when they give both). '
      + 'The day\'s record comes after their yes.';
    // Asked with what was left out until they say (live: told only what to do once they had, "No run today" was recorded as
    //   all there was); then the end, or the new date.
    //   2026-12-11 (D-342 §56 slice 2) — how it went and what next, asked together; and what next when they say only how it went.
    const step = 'A pursuit whose target date has come (so marked) is asked about with the ones they left out until they say how it went and what '
      + 'they want next with it: ask both together, how it went first, in a question of its own ("How did it go?"), then whether they want a new target or date, '
      + 'to keep on with it as it is, or to end it '
      + `(its day coming does not end it). Once they say: ${then}`;
    const answered = `A pursuit whose target date has come (so marked): ${then} If they say only how it went, record the day now and, beside it, `
      + 'ask in a few words what they want next with it: a new target or date, keeping on with it as it is, or ending it; running it does not end it.';
    expect(closingDayNote(quote, [raced])).toContain('- Run a half marathon {"collection":"asset","id":"p1"} (progress 13 km) (its target date, 2026-11-01, has come)');
    // Asked first, with what was left out: told it as a step after the record (live), the model recorded and never asked.
    expect(closingDayNote(quote, [raced])).toContain(ask);
    expect(closingDayNote(quote, [raced])).toContain(step);
    // Before the record (live: told after it, the end went beside the record, "not asked yet", and was then asked about
    //   or forgotten): the turn after the end's yes carries the close on and records.
    expect(closingDayNote(quote, [raced]).indexOf(step)).toBeLessThan(closingDayNote(quote, [raced]).indexOf('Then record the day'));
    expect(closingFollowUpNote(quote, [raced]).indexOf(answered)).toBeGreaterThan(-1);
    expect(closingFollowUpNote(quote, [raced]).indexOf(answered)).toBeLessThan(closingFollowUpNote(quote, [raced]).indexOf('Then record the day'));
    // Asked already: the answer's turn records and ends it, and does not ask again; the turn after a yes, as the turn it continues.
    expect(closingFollowUpNote(quote, [raced])).not.toContain('is asked about with the ones they left out');
    expect(closingFollowUpNote(quote, [raced])).not.toContain('how that pursuit went');
    expect(closingContinuedNote(quote, [raced], false)).not.toContain('how that pursuit went');
    expect(closingContinuedNote(quote, [raced], true)).toContain(ask);
    for (const note of [closingDayNote(quote, [run]), closingFollowUpNote(quote, [run])]) expect(note).not.toContain('target date');
  });
});

describe('2026-11-30 (the season drive) — a turn that closes a day waits out a short pause of its AI source, once', () => {
  // The drive's day 3: the owner's reply to Close the day met a paused source, the chat answered "Try again
  // after 21:02", and the owner, gone from Telegram, never sent it again. The day stayed unrecorded.
  const paused = (inMs: number) => new LLMError('AI_LLM_UNAVAILABLE', 'LLM server error (503): busy', { status: 503, retry_at: Date.now() + inMs }, true);
  const evening = { title: 'Close the day · Sat 7 Nov', text: 'Reply to this with what you did.' };
  it('waits until the pause ends, calls once more, and closes the day in that turn', async () => {
    const f = fixture(undefined, (attempt) => attempt === 1 ? paused(50) : undefined);
    const notice = await f.notify(evening);
    await f.send('Ran 5 km.', 'closing', notice.id);
    await f.settled(1, 's', 5_000);
    expect(f.attempts()).toBe(2);
    expect(f.notes(0)).toContain(closingDayNote({ title: 'Close the day · Sat 7 Nov', from: '2026-11-07', to: '2026-11-07' }, undefined, true));
    expect(await f.answer()).toBe('answer 1');
  });
  it('ends on a second pause as any turn does, and a turn that closes no day is not held at all', async () => {
    const twice = fixture(undefined, (attempt) => attempt <= 2 ? paused(50) : undefined);
    const notice = await twice.notify(evening);
    await twice.send('Ran 5 km.', 'closing', notice.id);
    await twice.settled(1, 's', 5_000);
    expect(twice.attempts()).toBe(2);
    expect(await twice.answer()).toMatch(/^The AI provider failed before answering\. Try again after /u);
    const plain = fixture(undefined, (attempt) => attempt === 1 ? paused(50) : undefined);
    await plain.send('What is on tomorrow?', 'plain');
    await plain.settled(1);
    expect(plain.attempts()).toBe(1);
    expect(await plain.answer()).toMatch(/^The AI provider failed before answering\. Try again after /u);
  });
  it('and so does a run the host names, the streams\' AI suggestions, saying when its wait ends', async () => {
    // The owner, 2026-11-30: "add the wait to the morning suggestions too". The host decides which runs
    // (`runPauseWait`); the stream waiting for them is told when the wait ends.
    const waits: Array<{ turn_id: string; until: number }> = [];
    const asked: unknown[] = [];
    const run = fixture({ read: async () => ({ items: [] }), isPrivate: () => false,
      runPauseWait: (source) => { asked.push(source); return (turn_id, until) => { waits.push({ turn_id, until }); }; } },
    (attempt) => attempt === 1 ? paused(50) : undefined);
    const before = Date.now();
    await run.send('My agenda for today goes to me with your suggestions as soon as you answer.', 'suggestions');
    await run.settled(1, 's', 5_000);
    expect(run.attempts()).toBe(2);
    expect(await run.answer()).toBe('answer 1');
    const [turn] = (await run.orchestrator.turnQueue!.snapshot('s')).turns;
    expect(waits).toEqual([{ turn_id: turn!.turn_id, until: expect.any(Number) }]);
    // Until the pause ends, and a second more.
    expect(waits[0]!.until).toBeGreaterThanOrEqual(before + 1_000);
    expect(waits[0]!.until).toBeLessThanOrEqual(Date.now() + 1_050);
    expect(asked).toHaveLength(1);
    // A run the host does not name ends on the pause, as before, and is told nothing.
    const other = fixture({ read: async () => ({ items: [] }), isPrivate: () => false, runPauseWait: () => undefined },
      (attempt) => attempt === 1 ? paused(50) : undefined);
    await other.send('My agenda for today goes to me with your suggestions as soon as you answer.', 'suggestions');
    await other.settled(1);
    expect(other.attempts()).toBe(1);
  });
  it('and says when each of its model calls starts: the first, the one after a pause, and a retry after a fast failure', async () => {
    // 2026-12-12 (D-342 §68; the owner: "5 min for a call") — a call writes no row until it answers, and the stream
    // waiting for the run counts a call in progress from its start. The host decides which runs (`runModelCall`).
    const told = (calls: Array<{ turn_id: string; started: number }>, asked: unknown[]) =>
      (source: unknown) => { asked.push(source); return (turn_id: string, started: number) => { calls.push({ turn_id, started }); }; };
    const ask = 'My agenda for today goes to me with your suggestions as soon as you answer.';
    // Its first call meets a pause and waits it out: the call after the wait says so too.
    const paused_calls: Array<{ turn_id: string; started: number }> = []; const paused_asked: unknown[] = [];
    const viaPause = fixture({ read: async () => ({ items: [] }), isPrivate: () => false, runPauseWait: () => () => {},
      runModelCall: told(paused_calls, paused_asked) }, (attempt) => attempt === 1 ? paused(50) : undefined);
    const before = Date.now();
    await viaPause.send(ask, 'suggestions');
    await viaPause.settled(1, 's', 5_000);
    expect(viaPause.attempts()).toBe(2);
    expect(await viaPause.answer()).toBe('answer 1');
    const [turn] = (await viaPause.orchestrator.turnQueue!.snapshot('s')).turns;
    expect(paused_calls.map((call) => call.turn_id)).toEqual([turn!.turn_id, turn!.turn_id]);
    // Each when it started: the second after the pause, and a second more.
    expect(paused_calls[0]!.started).toBeGreaterThanOrEqual(before);
    expect(paused_calls[1]!.started).toBeGreaterThanOrEqual(paused_calls[0]!.started + 1_000);
    expect(paused_asked).toHaveLength(1);
    // Its first call fails fast, before any answer, and is tried once more, a second later.
    const retried_calls: Array<{ turn_id: string; started: number }> = []; const retried_asked: unknown[] = [];
    const viaRetry = fixture({ read: async () => ({ items: [] }), isPrivate: () => false, runModelCall: told(retried_calls, retried_asked) },
      (attempt) => attempt === 1 ? new LLMError('AI_LLM_UNAVAILABLE', 'LLM call failed: fetch failed (UND_ERR_SOCKET: other side closed)') : undefined);
    await viaRetry.send(ask, 'suggestions');
    await viaRetry.settled(1, 's', 5_000);
    expect(viaRetry.attempts()).toBe(2);
    expect(await viaRetry.answer()).toBe('answer 1');
    const [retriedTurn] = (await viaRetry.orchestrator.turnQueue!.snapshot('s')).turns;
    expect(retried_calls.map((call) => call.turn_id)).toEqual([retriedTurn!.turn_id, retriedTurn!.turn_id]);
    // 2026-12-13 — a second later by the wall clock, less the 50 ms seven other timed checks in this tree allow
    //   (`STOP_GRACE_MS - 50`): the wait is a timer on the event loop's own millisecond clock and both starts are
    //   `Date.now()`, so under load a 1 s wait can read 999 ms. With the executor's pattern under load (a fast failure,
    //   then a 10 ms timer), 31 of 3,147 waits read short, none by more than 1 ms. The sweep at 349eb5527 failed here so
    //   (`expected …441 to be greater than or equal to …442`), as had a run of this file under load once before. The
    //   pause above waits the pause and a second more, its error made inside the call, so its check has that margin.
    expect(retried_calls[1]!.started).toBeGreaterThanOrEqual(retried_calls[0]!.started + NETWORK_RETRY_DELAY_MS - 50);
    // A run the host does not name says nothing.
    const other_asked: unknown[] = [];
    const other = fixture({ read: async () => ({ items: [] }), isPrivate: () => false,
      runModelCall: (source) => { other_asked.push(source); return undefined; } });
    await other.send(ask, 'suggestions');
    await other.settled(1);
    expect(other.attempts()).toBe(1);
    expect(other_asked).toHaveLength(1);
  });
  it('ends within a second when the turn is stopped while it waits, without calling the source again', async () => {
    // A stop, or a server shutting down, is not held for the rest of the pause.
    const warned: string[] = [];
    const warn = vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => { warned.push(args.map(String).join(' ')); });
    try {
      const f = fixture(undefined, (attempt) => attempt === 1 ? paused(60_000) : undefined);
      const notice = await f.notify(evening);
      await f.send('Ran 5 km.', 'closing', notice.id);
      await vi.waitFor(() => expect(warned.filter((line) => line.includes('waiting it out once'))).toHaveLength(1), { timeout: 3_000 });
      const [turn] = (await f.orchestrator.turnQueue!.snapshot('s')).turns;
      await f.orchestrator.turnQueue!.cancel('s', turn!.turn_id);
      await vi.waitFor(() => expect(warned.some((line) => line.includes('Conversation turn is no longer active'))).toBe(true), { timeout: 2_500 });
      expect(f.attempts()).toBe(1);
    } finally { warn.mockRestore(); }
  });
  it('waits only for a pause the failure names that ends within the limit', () => {
    const now = Date.now();
    const at = (inMs: number, details: Record<string, unknown> = { status: 503 }) =>
      new LLMError('AI_LLM_UNAVAILABLE', 'LLM server error (503): busy', { ...details, retry_at: now + inMs }, true);
    expect(sourcePauseWait(at(60_000), now)).toBe(61_000);
    expect(sourcePauseWait(at(SOURCE_PAUSE_WAIT_MS), now)).toBe(SOURCE_PAUSE_WAIT_MS + 1_000);
    expect(sourcePauseWait(at(SOURCE_PAUSE_WAIT_MS + 1), now)).toBeUndefined();
    // A source already paused when the turn began: no call was made, and the pause is the same.
    expect(sourcePauseWait(new LLMError('AI_LLM_UNAVAILABLE', 'AI_LLM_UNAVAILABLE: every source is cooling down',
      { cooldown_sources: ['slot_1'], retry_at: now + 30_000 }), now)).toBe(31_000);
    expect(sourcePauseWait(at(-5_000), now)).toBe(1_000);
    expect(sourcePauseWait(new LLMError('AI_LLM_UNAVAILABLE', 'LLM server error (503): busy', { status: 503 }, true), now)).toBeUndefined();
    expect(sourcePauseWait(new LLMError('AI_LLM_UNAVAILABLE', 'LLM call failed: fetch failed (UND_ERR_SOCKET: other side closed)'), now)).toBeUndefined();
    expect(sourcePauseWait(new Error('upstream 5xx'), now)).toBeUndefined();
  });
});

// 2026-12-05 (the owner: "build together", the year on all fixes) — the year's "Your day" kept its first eight evenings'
//   replies waiting all year (no fold of it was ever stored), and its 48th evening recorded five of those days again. A
//   close's record, made, holds what its turns said: they leave the waiting list, as a fold's capture would take them.
describe('2026-12-05 — a close\'s record, made, takes its statements off the waiting list', () => {
  const recordOf = (day: string, call: Record<string, unknown> = { records: [{ title: 'Ran 5 km', outcome: 'done' }] }) =>
    [{ tool_name: 'episode.record', tier: 1, args: { day, ...call },
      status: 'ok', result: { recorded: 1 }, started_at: 1, completed_at: 2 }] as never;
  const LEAVES = { records: [], left_out: [{ title: 'Swim' }] };
  const evening = { title: 'Close the day · Sat 7 Nov', text: '07:00 Run 5 km\n\nReply to this with what you did.' };
  const waiting = () => peekUnfoldedUserMessages('s');
  /** An owner's note, then the evening's close: its reply and the answer to its question, then the turn after the record's yes. */
  const close = async (f: ReturnType<typeof fixture>, day: string, before = true, quoted = evening, call?: Record<string, unknown>) => {
    __clearUnfoldedUserMessages();
    f.store.setRollingBriefEnabled(true);
    let n = 0;
    if (before) { await f.send('No calls before nine on Sundays, please.', 'earlier'); await f.settled(n += 1); }
    const notice = await f.notify(quoted);
    await f.send('Ran 5 km.', 'closing', notice.id);
    await f.settled(n += 1);
    // The close asked (the stub records nothing): the owner's answer is the close's too.
    await f.send('That\'s everything for today.', 'answer');
    await f.settled(n += 1);
    expect(waiting()).toHaveLength(n);
    await f.raw.runTurn({ session_id: 's', message: 'Approved: Record your day, Sat 7 Nov.', picker_state: { current: 'self' },
      held_results: recordOf(day, call) });
  };

  // 2026-12-11 (D-343 §10.47; the owner: "go ahead with the proposed approaches") — an evening close's record ends its day's
  //   requests too: what was said that day before the close leaves with the close's own. It stayed ("what came before
  //   stays"), and in the D-342 §36 season a request said that morning rode every later evening as pending.
  it('its reply, the answer to its question and what was said earlier that day leave the list once the turn holds its record made', async () => {
    const f = fixture();
    await close(f, '2026-11-07');
    expect(waiting()).toEqual([]);
    expect(f.store.readStatementsFoldedAt!('s')).not.toBeNull();
    // The owner's next message reads none of them.
    await f.send('What is on tomorrow?', 'next');
    await f.settled(4);
    expect(f.packet(f.callCount() - 1).pending_user_statements ?? []).toEqual([]);
  });

  it('a close of an earlier day keeps what was said after that day ended', async () => {
    const f = fixture();
    await close(f, '2026-11-06', true, { title: 'Close the day · Fri 6 Nov', text: '07:00 Run 5 km\n\nReply to this with what you did.' });
    // Said on the Saturday, before Friday's close began: not Friday's, so it stays. The close's reply and answer leave.
    expect(waiting()).toHaveLength(1);
    expect(waiting()[0]).toContain('No calls before nine on Sundays');
  });

  it('ends the days of an evening close, or of days already over, and not of a morning reply about today', () => {
    const until = (title: string, day: string, today: string) => closingSaidUntil({ title, from: day, to: day }, 'Europe/Dublin', today);
    // The evening's: when its day ends on the owner's clock, answered that evening or after midnight.
    expect(until('Close the day · Sat 7 Nov', '2026-11-07', '2026-11-07')).toBe(Date.UTC(2026, 10, 8));
    expect(until('Close the day · Sat 7 Nov', '2026-11-07', '2026-11-08')).toBe(Date.UTC(2026, 10, 8));
    // Midnight in Dublin in summer time.
    expect(until('Close the day · Thu 16 Jul', '2026-07-16', '2026-07-16')).toBe(Date.UTC(2026, 6, 16, 23));
    // A reply to the morning's notice about today may record before the day is done: no end. About days over: their end.
    expect(until('Agenda · Sat 7 Nov', '2026-11-07', '2026-11-07')).toBeUndefined();
    expect(until('Agenda · Fri 6 Nov', '2026-11-06', '2026-11-07')).toBe(Date.UTC(2026, 10, 7));
    // A turn's statements carry it when its clock is given, and the close carried on after its record's yes too.
    const quote = { title: 'Close the day · Sat 7 Nov', from: '2026-11-07', to: '2026-11-07' };
    const clock = { zone: 'Europe/Dublin', today: '2026-11-07' };
    expect(closingStatementsOf({ statements: { quote } }, clock)?.said_until).toBe(Date.UTC(2026, 10, 8));
    expect(closingStatementsOf({ closing: { quote } }, clock)?.said_until).toBe(Date.UTC(2026, 10, 8));
    expect(closingStatementsOf({ statements: { quote } })).not.toHaveProperty('said_until');
    expect(closingStatementsOf({}, clock)).toBeUndefined();
  });

  it('a record of another day takes nothing', async () => {
    const f = fixture();
    await close(f, '2026-11-01');
    expect(waiting()).toHaveLength(3);
  });

  // 2026-12-25 (D-343 §10.66) — a call that only takes something off the day is not the evening's record.
  it('nor does a call that only takes something off the day, and the turn after it still closes the evening', async () => {
    const f = fixture();
    await close(f, '2026-11-07', true, evening, LEAVES);
    expect(waiting()).toHaveLength(3);
    expect(f.notes(f.callCount() - 1)).toContain('Carry on closing it:');
    // The day recorded already, what the close was told is held by its records: the turn after the take-off's yes lets it go.
    const made = fixture(undefined, undefined, { recorded: () => true });
    __clearUnfoldedUserMessages(); made.store.setRollingBriefEnabled(true);
    const notice = await made.notify(evening);
    await made.send('Ran 5 km.', 'closing', notice.id); await made.settled(1);
    expect(waiting()).toHaveLength(1);
    await made.raw.runTurn({ session_id: 's', message: 'Approved: Change your day’s record, Sat 7 Nov.', picker_state: { current: 'self' },
      held_results: recordOf('2026-11-07', LEAVES) });
    expect(waiting()).toEqual([]);
  });

  it('a record of the day waits for the owner, not one that only takes something off it, one answered, or another day\'s', () => {
    const plan = (args: unknown, status = 'proposed', tool = 'episode.record') => ({ tool, args, status });
    const record = { day: '2026-11-07', records: [{ title: 'Ran 5 km', outcome: 'done' }] };
    expect(dayRecordWaits([plan({ day: '2026-11-07', ...LEAVES }), plan(record)], '2026-11-07')).toBe(true);
    for (const other of [plan({ day: '2026-11-07', ...LEAVES }), plan(record, 'cancelled'), plan({ ...record, day: '2026-11-06' }), plan(null),
      plan(record, 'proposed', 'work.update')]) expect(dayRecordWaits([other], '2026-11-07')).toBe(false);
  });

  it('a list it leaves empty records the fold, so a restart does not rebuild what the record holds', async () => {
    const f = fixture();
    await close(f, '2026-11-07', false);
    expect(waiting()).toEqual([]);
    expect(f.store.readStatementsFoldedAt!('s')).not.toBeNull();
    // A restart: the list is rebuilt from the conversation's saved messages after the mark, and holds none of them.
    __clearUnfoldedUserMessages();
    await f.send('What is on tomorrow?', 'next');
    await f.settled(3);
    expect(f.packet(f.callCount() - 1).pending_user_statements ?? []).toEqual([]);
  });

  // 2026-12-05 (the owner: "go ahead", the year on ff288013de) — week 30's "Yes, that was the whole course. I have done what I
  //   set out to do." answered whether Spanish was reached AFTER the turn holding the record had taken the close's
  //   statements: it rode into every later evening, and from week 33 the model proposed ending the piano 10 times.
  /** The evening's close as it runs: an owner's note, the reply (its record proposed, held), the owner's yes, then the
   *  answer to the question asked after the record. */
  const answered = async (recordMade: boolean, quoted = evening) => {
    let recorded = false;
    const f = fixture(undefined, undefined, { recorded: (day) => recorded && day === '2026-11-07' });
    __clearUnfoldedUserMessages();
    f.store.setRollingBriefEnabled(true);
    await f.send('No calls before nine on Sundays, please.', 'earlier');
    await f.settled(1);
    const notice = await f.notify(quoted);
    await f.send('Ran 5 km.', 'closing', notice.id);
    await f.settled(2);
    // The reply waits as the model read it, quoting the notice.
    expect(waiting()).toEqual(['No calls before nine on Sundays, please.', expect.stringContaining('"message":"Ran 5 km."')]);
    // The owner's yes: the turn after it holds the record made. Refused, the record was never made.
    recorded = recordMade;
    await f.raw.runTurn({ session_id: 's', message: 'Approved: Record your day, Sat 7 Nov.', picker_state: { current: 'self' },
      held_results: recordMade ? recordOf('2026-11-07')
        : [{ ...(recordOf('2026-11-07') as unknown as Array<Record<string, unknown>>)[0], status: 'error', reason: 'plan_cancelled', result: undefined }] as never });
    await f.send('Yes, that was the whole course. I have done what I set out to do.', 'answer');
    await f.settled(3);
    return f;
  };

  // 2026-12-06 (the owner: "yes take it"; D-343 §10.41) — live, a morning's "Please add a task …", made, stayed pending:
  //   the evening's close made the task a second time, a session moved was moved again, and a milestone kept was
  //   offered again.
  const NOTE = 'No calls before nine on Sundays, please.';
  const TASK = 'Please add a task: listen to a Spanish podcast this week.';
  // 2026-12-06 (the owner: "give the "acted on" entry what was actually done"; D-343 §10.42) — each with what its turn did.
  //   With no plan record read here, the task it held says it was held.
  const TASK_WORDS = 'work.create (Add a task) with kind: task, title: Listen to a Spanish podcast';
  const HELD_TASK = { said: TASK, actions: [{ action: TASK_WORDS, outcome: 'held for the owner\'s yes' }] };
  const actedOn = async (readTurnPlans?: (session_id: string, turn_id: string) => Promise<ReadonlyArray<ChatPlanRecord>>) => {
    const f = fixture(undefined, undefined, { recorded: () => false, ...(readTurnPlans !== undefined ? { readTurnPlans } : {}) });
    __clearUnfoldedUserMessages();
    f.store.setRollingBriefEnabled(true);
    await f.send(NOTE, 'note');
    await f.settled(1);
    await f.send(TASK, 'task');
    await f.settled(2);
    return f;
  };

  it('a request its own turn acted on (its write held for the owner\'s yes) is given as acted on, not pending; the fold still reads it', async () => {
    const f = await actedOn();
    // A question its turn answered with a read stays pending.
    await f.send('What is on Friday?', 'question');
    await f.settled(3);
    expect(f.packet(f.callCount() - 1).pending_user_statements).toEqual([NOTE]);
    expect(f.packet(f.callCount() - 1).acted_on_user_statements).toEqual([HELD_TASK]);
    // The owner's yes, then two later turns: the task's result, carried into them, marks neither.
    await f.raw.runTurn({ session_id: 's', message: 'Approved: Add a task.', picker_state: { current: 'self' },
      held_results: [{ tool_name: 'work.create', tier: 1, args: { kind: 'task', title: 'Listen to a Spanish podcast' }, status: 'ok',
        result: { task: { id: 'task-1' } }, started_at: 1, completed_at: 2 }] as never });
    await f.send('What is on today?', 'later');
    await f.settled(4);
    expect(f.packet(f.callCount() - 1).pending_user_statements).toEqual([NOTE, 'What is on Friday?']);
    expect(f.packet(f.callCount() - 1).acted_on_user_statements).toEqual([HELD_TASK]);
    await f.send('Thanks.', 'last');
    await f.settled(5);
    expect(f.packet(f.callCount() - 1).pending_user_statements).toEqual([NOTE, 'What is on Friday?', 'What is on today?']);
    expect(f.packet(f.callCount() - 1).acted_on_user_statements).toEqual([HELD_TASK]);
    // All of them wait for a fold to record them.
    expect(waiting()).toEqual([NOTE, TASK, 'What is on Friday?', 'What is on today?', 'Thanks.']);
  });

  it('a request whose write was refused before it ran stays pending', async () => {
    const f = fixture(undefined, undefined, { recorded: () => false });
    __clearUnfoldedUserMessages();
    f.store.setRollingBriefEnabled(true);
    await f.send('Please add a task: the wrong one.', 'refused');
    await f.settled(1);
    await f.send('What is on tomorrow?', 'next');
    await f.settled(2);
    expect(f.packet(f.callCount() - 1).pending_user_statements).toEqual(['Please add a task: the wrong one.']);
    expect(f.packet(f.callCount() - 1).acted_on_user_statements).toBeUndefined();
  });

  it('after a restart, the list rebuilt from the saved conversation keeps the request acted on', async () => {
    const f = await actedOn();
    __clearUnfoldedUserMessages();
    await f.send('What is on tomorrow?', 'question');
    await f.settled(3);
    expect(f.packet(f.callCount() - 1).pending_user_statements).toEqual([NOTE]);
    expect(f.packet(f.callCount() - 1).acted_on_user_statements).toEqual([HELD_TASK]);
  });

  // 2026-12-06 (the owner: "give the "acted on" entry what was actually done"; D-343 §10.42) — live (D-342 §41's drives), a
  //   milestone made on the owner's morning yes rode the evenings after as the owner's words alone, once the chat tail and
  //   the request's own records had let it go, and the turn after two evenings' records made it again.
  /** A plan store holding the task's card, as the turn that asked for it proposed it (`p-task`), and its answer. */
  const taskPlans = () => {
    const db = new Database(':memory:'); ensureChatSchema(db);
    const key = new Uint8Array(32).fill(7);
    createChatStore(db, () => key).createSession({ id: 's' });
    const plans = createSqliteChatPlanStore(db, () => key, () => 100);
    cleanups.push(() => { db.close(); });
    return {
      read: (session_id: string, turn_id: string) => plans.listForTurn(session_id, turn_id),
      // 2026-12-13 (D-342 §77) — and another card, by its own id.
      propose: async (turn_id: string, args: Record<string, unknown>, plan_id = 'p-task') => {
        const plan = planApproval.buildPlanProposal({ session_id: 's', turn_id, tool: 'work.create', tier: 1, classification: 'write',
          args, mintId: () => plan_id, now: () => 2 });
        await plans.put({ ...plan, hold: { run_id: `run-${plan_id}` } });
      },
      ran: async (turn_id: string, plan_id = 'p-task') => {
        await plans.resolve(plan_id, 'approved', 3);
        await plans.consumeForDispatch(plan_id, 4, turn_id);
        await plans.recordExecution!(plan_id, { status: 'completed', turn_id, run_id: `run-${plan_id}`, result_ref: `held-write:${plan_id}` });
      },
      declined: async () => { await plans.resolve('p-task', 'cancelled', 3); },
    };
  };
  const turnOf = async (f: Awaited<ReturnType<typeof actedOn>>, text: string) =>
    (await f.store.listMessages('s')).find((m) => m.role === 'user' && m.content === text)!.turn_id!;

  it('says what came of the write a request\'s turn held, read from its card: waiting, then done on the owner\'s yes, as it ran; after a restart too', async () => {
    const t = taskPlans();
    const f = await actedOn(t.read);
    // The card holds the arguments as they will run (the owner may change them there); a time among them reads on the
    //   owner's clock, the zone named.
    await t.propose(await turnOf(f, TASK), { kind: 'task', title: 'Listen to a Spanish podcast', due_on: '2026-11-13',
      remind_at: Date.UTC(2026, 10, 13, 9) });
    const ASKED = `${TASK_WORDS}, due_on: 2026-11-13, remind_at: Fri 13 Nov 2026 09:00 GMT`;
    await f.send('What is on Friday?', 'question');
    await f.settled(3);
    expect(f.packet(f.callCount() - 1).acted_on_user_statements).toEqual([{ said: TASK, actions: [{ action: ASKED, outcome: 'waiting for the owner\'s yes' }] }]);
    expect(f.packet(f.callCount() - 1).pending_user_statements).toEqual([NOTE]);
    await t.ran(await turnOf(f, TASK));
    await f.send('What is on today?', 'later');
    await f.settled(4);
    expect(f.packet(f.callCount() - 1).acted_on_user_statements).toEqual([{ said: TASK, actions: [{ action: ASKED, outcome: 'done, on the owner\'s yes' }] }]);
    // Rebuilt from the saved conversation (the call saved with the task turn's answer names its card), the same.
    __clearUnfoldedUserMessages();
    await f.send('Thanks.', 'last');
    await f.settled(5);
    expect(f.packet(f.callCount() - 1).acted_on_user_statements).toEqual([{ said: TASK, actions: [{ action: ASKED, outcome: 'done, on the owner\'s yes' }] }]);
  });

  // 2026-12-13 (D-342 §77; the owner: "do #3 then #2") — a write its turn sent back as not asked yet, made by the turn that
  //   carries the request on after the owner's yes: what came of it is that turn's card's.
  it('says what came of a write its turn sent back: not done, then the card the turn carrying the request on made; after a restart too', async () => {
    const t = taskPlans();
    const TWO = 'Please add two tasks: a Spanish podcast, and booking the boiler service.';
    const PODCAST = { action: TASK_WORDS, outcome: 'waiting for the owner\'s yes' };
    const BOILER_WORDS = 'work.create (Add a task) with kind: task, title: Book the boiler service';
    let request: string | undefined;
    const f = fixture(undefined, undefined, { recorded: () => false, readTurnPlans: t.read,
      requestRootTurnOf: (turn_id) => (turn_id === 'turn-boiler' ? request : undefined) });
    __clearUnfoldedUserMessages();
    f.store.setRollingBriefEnabled(true);
    await f.send(TWO, 'two');
    await f.settled(1, 's', 5_000);
    request = await turnOf(f, TWO);
    await t.propose(request, { kind: 'task', title: 'Listen to a Spanish podcast' });
    await f.send('What is on Friday?', 'question');
    await f.settled(2, 's', 5_000);
    // The boiler task was never put to the owner: not "held for the owner's yes".
    expect(f.packet(f.callCount() - 1).acted_on_user_statements).toEqual([{ said: TWO,
      actions: [PODCAST, { action: BOILER_WORDS, outcome: 'sent back as not asked yet, so it was not done' }] }]);
    // The owner's yes to the podcast task: the turn carrying the request on asks for the boiler task, on its own card.
    await t.ran(request);
    await f.raw.runTurn({ session_id: 's', message: 'Approved: Add a task, the podcast.', picker_state: { current: 'self' },
      queue_turn_id: 'turn-boiler', held_results: [{ tool_name: 'work.create', tier: 1, args: { kind: 'task', title: 'Listen to a Spanish podcast' },
        status: 'ok', result: { task: { id: 'task-1' } }, started_at: 1, completed_at: 2 }] as never });
    await t.propose('turn-boiler', { kind: 'task', title: 'Book the boiler service' }, 'p-boiler');
    await f.send('What is on today?', 'later');
    await f.settled(3, 's', 5_000);
    const DONE = { action: TASK_WORDS, outcome: 'done, on the owner\'s yes' };
    expect(f.packet(f.callCount() - 1).acted_on_user_statements).toEqual([{ said: TWO,
      actions: [DONE, { action: BOILER_WORDS, outcome: 'waiting for the owner\'s yes' }] }]);
    // Its yes: done, as it ran.
    await t.ran('turn-boiler', 'p-boiler');
    await f.send('Thanks.', 'thanks');
    await f.settled(4, 's', 5_000);
    expect(f.packet(f.callCount() - 1).acted_on_user_statements).toEqual([{ said: TWO,
      actions: [DONE, { action: BOILER_WORDS, outcome: 'done, on the owner\'s yes' }] }]);
    // Rebuilt from the saved conversation after a restart: the turn carrying the request on is read for it too.
    __clearUnfoldedUserMessages();
    await f.send('Anything else?', 'after-restart');
    await f.settled(5, 's', 5_000);
    expect(f.packet(f.callCount() - 1).acted_on_user_statements).toEqual([{ said: TWO,
      actions: [DONE, { action: BOILER_WORDS, outcome: 'done, on the owner\'s yes' }] }]);
  });

  it('says a held write the owner said no to was not done', async () => {
    const t = taskPlans();
    const f = await actedOn(t.read);
    await t.propose(await turnOf(f, TASK), { kind: 'task', title: 'Listen to a Spanish podcast' });
    await t.declined();
    await f.send('What is on Friday?', 'question');
    await f.settled(3);
    expect(f.packet(f.callCount() - 1).acted_on_user_statements).toEqual([{ said: TASK,
      actions: [{ action: TASK_WORDS, outcome: 'the owner said no, so it was not done' }] }]);
  });

  // 2026-12-06 (the owner: "yes do it"; then "may need to care for the sever & user timezone difference for this?") — a
  //   time a write carries, on the owner's clock as the server's zone setting gives it, the zone named.
  it('writes a time the request\'s write carries on the owner\'s clock, the zone named, and after a restart', async () => {
    const f = fixture(undefined, undefined, { recorded: () => false, timeZone: 'America/New_York' });
    __clearUnfoldedUserMessages();
    f.store.setRollingBriefEnabled(true);
    const ASK = 'Please add a task: pay the gas bill by Friday at five.';
    await f.send(ASK, 'task');
    await f.settled(1);
    const DUE = { said: ASK, actions: [{ action: 'work.create (Add a task) with kind: task, title: Pay the gas bill, due_at: Fri 13 Nov 2026 12:00 GMT-5',
      outcome: 'held for the owner\'s yes' }] };
    await f.send('What is on Friday?', 'question');
    await f.settled(2);
    expect(f.packet(f.callCount() - 1).acted_on_user_statements).toEqual([DUE]);
    __clearUnfoldedUserMessages();
    await f.send('Thanks.', 'later');
    await f.settled(3);
    expect(f.packet(f.callCount() - 1).acted_on_user_statements).toEqual([DUE]);
  });

  it('lists the writes a turn made for its message, in words, and how each ended there; a read or a write refused before it ran is none', () => {
    const classify = (tool: string) => (tool === 'calendar.list' ? 'read' : tool === 'mystery' ? undefined : 'write');
    expect(actedOnActions([
      { tool_name: 'calendar.list', status: 'ok', args: { day: 'friday' } },
      { tool_name: 'work.update', status: 'ok', args: { kind: 'task', id: 't1', title: 'Podcast' } },
      { tool_name: 'work.create', status: 'error', reason: 'awaiting_approval', awaiting_plan_id: 'p-1', args: { kind: 'task', title: 'Podcast' } },
      { tool_name: 'work.create', status: 'error', reason: 'invalid_args', args: { kind: 'task', title: 'wrong' } },
      { tool_name: 'calendar.update', status: 'error', reason: 'execution_error', args: { source_id: 'e1' } },
      { tool_name: 'episode.record', status: 'error', reason: 'not_asked_yet', args: { day: '2026-11-07' } },
      { tool_name: 'mystery', status: 'ok', args: {} },
    ], classify)).toEqual([
      { words: 'work.update (Change a task) with kind: task, id: t1, title: Podcast', ended: 'done' },
      { words: 'work.create (Add a task) with kind: task, title: Podcast', ended: 'held', plan_id: 'p-1' },
      { words: 'calendar.update (Change a calendar event) with source_id: e1', ended: 'failed' },
      // 2026-12-13 (D-342 §77) — sent back as not asked yet: never put to the owner, known by its tool and arguments.
      { words: expect.stringMatching(/^episode\.record \(Record your day, .*\) with day: 2026-11-07$/u), ended: 'not_asked',
        sent_back: { tool: 'episode.record', args_hash: planApproval.computePlanArgsHash({ day: '2026-11-07' }) } },
    ]);
    const many = Array.from({ length: ACTED_ON_ACTIONS_MAX + 3 }, (_, n) => ({ tool_name: 'work.update', status: 'ok', args: { id: `t${String(n)}` } }));
    expect(actedOnActions(many, classify)).toHaveLength(ACTED_ON_ACTIONS_MAX);
  });

  // 2026-12-13 (D-342 §77; the owner: "do #3 then #2") — the §75 season W: the evening's ending, sent back behind the progress
  //   update's card, proposed again by the turn after its yes and approved, read "held for the owner's yes" after.
  it('takes a write sent back as not asked yet for what the turn carrying its request on made of it, by tool and arguments', () => {
    const classify = (tool: string) => (tool === 'calendar.list' ? 'read' : 'write');
    const ending = { kind: 'asset', id: 'p-es', ended_as: 'let_go' };
    const [progress, sent] = actedOnActions([
      { tool_name: 'work.update', status: 'error', reason: 'awaiting_approval', awaiting_plan_id: 'p-run', args: { kind: 'asset', id: 'p-run' } },
      { tool_name: 'work.update', status: 'error', reason: 'not_asked_yet', args: ending }], classify);
    expect(sent).toMatchObject({ ended: 'not_asked', sent_back: { tool: 'work.update' } });
    expect(actedOnActionEntry(sent!).outcome).toBe('sent back as not asked yet, so it was not done');
    // The turn after the progress update's yes proposes the ending again, its arguments in another order: its card.
    const again = { tool_name: 'work.update', status: 'error', reason: 'awaiting_approval', awaiting_plan_id: 'p-end',
      args: { ended_as: 'let_go', id: 'p-es', kind: 'asset' } };
    expect(remadeActedOnActions([progress!, sent!], [{ tool_name: 'calendar.list', status: 'ok', args: {} }, again], classify, 'turn-2'))
      .toEqual([progress, { words: sent!.words, ended: 'held', plan_id: 'p-end', plan_turn_id: 'turn-2' }]);
    // Made with no card (it ran at once): done, and no card to read.
    expect(remadeActedOnActions([sent!], [{ tool_name: 'work.update', status: 'ok', args: ending }], classify, 'turn-2'))
      .toEqual([{ words: sent!.words, ended: 'done' }]);
    // Another pursuit's ending, another tool, a read with the same arguments, or sent back again: nothing changes.
    expect(remadeActedOnActions([sent!], [{ ...again, args: { ...ending, id: 'p-run' } }], classify, 'turn-2')).toBeUndefined();
    expect(remadeActedOnActions([sent!], [{ ...again, tool_name: 'work.create' }], classify, 'turn-2')).toBeUndefined();
    expect(remadeActedOnActions([sent!], [{ tool_name: 'calendar.list', status: 'ok', args: ending }], classify, 'turn-2')).toBeUndefined();
    expect(remadeActedOnActions([sent!], [{ tool_name: 'work.update', status: 'error', reason: 'not_asked_yet', args: ending }], classify, 'turn-2'))
      .toBeUndefined();
    // A try refused before it ran made nothing: the one after it, the same call, made it.
    expect(remadeActedOnActions([sent!], [{ tool_name: 'work.update', status: 'error', reason: 'invalid_args', args: again.args }, again],
      classify, 'turn-2')).toEqual([{ words: sent!.words, ended: 'held', plan_id: 'p-end', plan_turn_id: 'turn-2' }]);
    // Tried twice there, the first failing: both tries, as the request's own turn lists its tries.
    expect(remadeActedOnActions([progress!, sent!], [{ tool_name: 'work.update', status: 'error', reason: 'execution_error', args: again.args }, again],
      classify, 'turn-2')).toEqual([progress, { words: sent!.words, ended: 'failed' }, { words: sent!.words, ended: 'held', plan_id: 'p-end', plan_turn_id: 'turn-2' }]);
    // No more than its own turn's list holds.
    expect(remadeActedOnActions([...Array.from({ length: ACTED_ON_ACTIONS_MAX - 1 }, () => progress!), sent!], [again, again], classify, 'turn-2'))
      .toHaveLength(ACTED_ON_ACTIONS_MAX);
    // A held write is no sent-back one, whatever its arguments.
    expect(remadeActedOnActions([progress!], [{ ...again, args: { kind: 'asset', id: 'p-run' } }], classify, 'turn-2')).toBeUndefined();
  });

  it('changes the writes of the statement whose turn is named, and of no other', () => {
    __clearUnfoldedUserMessages();
    const sent = { words: 'work.create (Add a task) with kind: task, title: Book the boiler service', ended: 'not_asked' as const,
      sent_back: { tool: 'work.create', args_hash: 'h' } };
    appendUnfoldedUserMessage('u', 'First'); markStatementActedOn('u', statementMark('u'), { turn_id: 't1', actions: [sent] });
    appendUnfoldedUserMessage('u', 'Second'); markStatementActedOn('u', statementMark('u'), { turn_id: 't2', actions: [sent] });
    const made = { words: sent.words, ended: 'held' as const, plan_id: 'p-boiler', plan_turn_id: 't3' };
    expect(remakeStatementActions('u', 't2', () => [made])).toBe(true);
    expect(peekActedOnUserStatements('u')).toEqual([{ text: 'First', turn_id: 't1', actions: [sent] }, { text: 'Second', turn_id: 't2', actions: [made] }]);
    // None for a turn no statement names, nor when nothing changes.
    expect(remakeStatementActions('u', 't9', () => [made])).toBe(false);
    expect(remakeStatementActions('u', 't1', () => undefined)).toBe(false);
    expect(peekActedOnUserStatements('u')[0]).toEqual({ text: 'First', turn_id: 't1', actions: [sent] });
    __clearUnfoldedUserMessages();
  });

  it('says what came of a held write from its card and its run, and that it was held when nothing says', () => {
    const held = { words: 'work.create (Add a task) with kind: task, title: Podcast', ended: 'held' as const, plan_id: 'p-1' };
    const plan = (patch: Record<string, unknown> = {}) => ({ ...planApproval.buildPlanProposal({ session_id: 's', turn_id: 't',
      tool: 'work.create', tier: 1, classification: 'write', args: { kind: 'task', title: 'Podcast' }, mintId: () => 'p-1', now: () => 1 }), ...patch });
    const outcome = (record?: Parameters<typeof actedOnActionEntry>[1]) => actedOnActionEntry(held, record).outcome;
    expect(outcome()).toBe(ACTED_ON_OUTCOME_WORDS.held);
    expect(outcome({ plan: plan() })).toBe(ACTED_ON_OUTCOME_WORDS.waiting);
    expect(outcome({ plan: plan({ hold: { run_id: 'r', lapsed_at: 5 } }) })).toBe(ACTED_ON_OUTCOME_WORDS.expired);
    expect(outcome({ plan: plan({ status: 'cancelled' }) })).toBe(ACTED_ON_OUTCOME_WORDS.declined);
    expect(outcome({ plan: plan({ status: 'cancelled', hold: { run_id: 'r', lapsed_at: 5 } }) })).toBe(ACTED_ON_OUTCOME_WORDS.expired);
    expect(outcome({ plan: plan({ status: 'cancelled', hold: { run_id: 'r', replaced_at: 5 } }) })).toBe(ACTED_ON_OUTCOME_WORDS.withdrawn);
    expect(outcome({ plan: plan({ status: 'approved' }) })).toBe(ACTED_ON_OUTCOME_WORDS.approved);
    expect(outcome({ plan: plan({ status: 'approved' }), execution: { status: 'completed', turn_id: 't', result_ref: 'r' } }))
      .toBe(ACTED_ON_OUTCOME_WORDS.approved_done);
    expect(outcome({ plan: plan({ status: 'approved' }), execution: { status: 'failed', turn_id: 't', reason: 'execution_error' } as never }))
      .toBe(ACTED_ON_OUTCOME_WORDS.approved_failed);
    // Its words as the card holds them; a card whose arguments cannot be read (a locked vault) keeps the turn's.
    expect(actedOnActionEntry(held, { plan: plan({ args: { kind: 'task', title: 'Podcast', due_on: '2026-11-13' } }) }).action)
      .toBe('work.create (Add a task) with kind: task, title: Podcast, due_on: 2026-11-13');
    expect(actedOnActionEntry(held, { plan: plan({ args: null }) }).action).toBe(held.words);
    // 2026-12-16 (D-342 §81) — a milestone's ending as its card names it, by the names the card was given; without them, as
    //   its arguments say: the turns after the wedding's yes read "work.update (Change a thing you own)".
    const ending = { kind: 'asset', id: 'm-1', ended_as: 'reached' };
    expect(actedOnActionEntry(held, { plan: plan({ tool: 'work.update', args: ending, value_labels: { kind: { asset: 'Milestone' } } }) }).action)
      .toBe('work.update (Mark a milestone reached) with kind: asset, id: m-1, ended_as: reached');
    expect(actedOnActionEntry(held, { plan: plan({ tool: 'work.update', args: ending }) }).action)
      .toBe('work.update (Mark a pursuit reached) with kind: asset, id: m-1, ended_as: reached');
    // A write that ran in its own turn needs no card.
    expect(actedOnActionEntry({ words: 'work.update', ended: 'done' })).toEqual({ action: 'work.update', outcome: ACTED_ON_OUTCOME_WORDS.done });
    expect(actedOnActionEntry({ words: 'work.update', ended: 'failed' })).toEqual({ action: 'work.update', outcome: ACTED_ON_OUTCOME_WORDS.failed });
  });

  it('the answer sent after its record is made leaves with the close\'s other statements, and no later turn reads it', async () => {
    // A reply to the morning's notice about today: its day is not over, so only what was said after the close began leaves
    //   (§10.47 ends no day here), and the note said before it stays.
    const f = await answered(true, { ...evening, title: 'Agenda · Sat 7 Nov' });
    expect(waiting()).toEqual(['No calls before nine on Sundays, please.']);
    await f.send('What is on tomorrow?', 'next');
    await f.settled(4);
    expect(f.packet(f.callCount() - 1).pending_user_statements).toEqual(['No calls before nine on Sundays, please.']);
  });

  // 2026-12-11 (D-343 §10.47) — the evening's: its record ends the day, so the day's earlier note leaves with it.
  it('the evening\'s: the answer sent after its record is made and the day\'s earlier note leave, and no later turn reads them', async () => {
    const f = await answered(true);
    expect(waiting()).toEqual([]);
    await f.send('What is on tomorrow?', 'next');
    await f.settled(4);
    expect(f.packet(f.callCount() - 1).pending_user_statements ?? []).toEqual([]);
  });

  // 2026-12-11 (D-343 §10.47) — the year's evenings came over Telegram, where a turn is the messenger's own
  //   (`runMessengerTurn`): a message there that finds the close's day recorded, with no turn after the yes having taken the
  //   close's statements, ends the day as the app's does.
  it('on the messenger too: a message there that finds the close\'s day recorded takes the day\'s earlier note', async () => {
    let recorded = false;
    const f = fixture(undefined, undefined, { recorded: (day) => recorded && day === '2026-11-07' });
    __clearUnfoldedUserMessages();
    f.store.setRollingBriefEnabled(true);
    await f.send('No calls before nine on Sundays, please.', 'earlier');
    await f.settled(1);
    const notice = await f.notify(evening);
    await f.send('Ran 5 km.', 'closing', notice.id);
    await f.settled(2);
    expect(waiting()).toEqual(['No calls before nine on Sundays, please.', expect.stringContaining('"message":"Ran 5 km."')]);
    recorded = true;
    const source = { channel: 'messenger', actor: 'user_self', vendor: 'telegram', from: '42' } as const;
    await f.raw.runMessengerTurn({
      channel: { surface: 'messenger-telegram', onInbound: () => undefined, deliver: async () => undefined },
      sessionStore: f.raw.sessionStore, owner_verified: true,
      inbound: { session_id: 's', surface: 'messenger-telegram', text: 'Yes, that was the whole course.', from: '42', source,
        dispatch_depth: 0, ts: Date.now() },
    });
    expect(waiting()).toEqual([]);
  });

  it('its record refused, the day not recorded: nothing holds them, and they stay, as before', async () => {
    await answered(false);
    expect(waiting()).toEqual(['No calls before nine on Sundays, please.', expect.stringContaining('"message":"Ran 5 km."'),
      'Yes, that was the whole course. I have done what I set out to do.']);
  });
});

describe('D-410 slice 10 — a reply to a day message leaves its "Waiting to go" out (§4.1)', () => {
  const morning = 'Reminders\n1. Boiler\nThe boiler is due.\n\nWaiting to go\n2. Reply to an email · Ana asks about Saturday\n'
    + '3. Reply to an email\nThey go at 08:30 unless you stop them.\nAnd 2 more in Recued.\n\nComing up\nWed 21 Oct · Dentist';
  const evening = '07:00 Run 5 km\n\nReply to this with what you did.\n\nWaiting to go\n1. Reply to an email · Ana asks about '
    + 'Saturday\nIt goes at 22:00 unless you stop it.';

  it('the quote a turn gives the model: "Your day" and Close the day with their "Waiting to go" left out, saying so; every '
    + 'other notice as it was', () => {
    expect(noticeQuoteText({ content: morning, notice: { vendor: 'telegram', title: 'Your day · Mon 19 Oct' } })).toBe(
      `Your day · Mon 19 Oct\nReminders\n1. Boiler\nThe boiler is due.\n\n${WAITING_TO_GO_LEFT_OUT}\n\nComing up\nWed 21 Oct · Dentist`);
    expect(noticeQuoteText({ content: evening, notice: { vendor: 'app', title: 'Close the day · Sat 7 Nov' } })).toBe(
      `Close the day · Sat 7 Nov\n07:00 Run 5 km\n\nReply to this with what you did.\n\n${WAITING_TO_GO_LEFT_OUT}`);
    // Alone in its message too.
    expect(noticeQuoteText({ content: 'Waiting to go\n1. Reply to an email\nIt goes at 09:00 unless you stop it.',
      notice: { vendor: 'telegram', title: 'Your day · Mon 19 Oct' } })).toBe(`Your day · Mon 19 Oct\n${WAITING_TO_GO_LEFT_OUT}`);
    // One that lists none, another notice, or a line that only reads so inside another part, is as it was.
    expect(noticeQuoteText({ content: '07:00 Run 5 km', notice: { vendor: 'app', title: 'Your day · Mon 19 Oct' } }))
      .toBe('Your day · Mon 19 Oct\n07:00 Run 5 km');
    expect(noticeQuoteText({ content: evening, notice: { vendor: 'telegram', title: 'Agenda · Sat 7 Nov' } }))
      .toBe(`Agenda · Sat 7 Nov\n${evening}`);
    expect(noticeQuoteText({ content: evening, notice: { vendor: 'telegram' } })).toBe(evening);
    const inside = 'Reminders\n1. Pack\nWaiting to go\n\nComing up';
    expect(noticeQuoteText({ content: inside, notice: { vendor: 'telegram', title: 'Your day · Mon 19 Oct' } }))
      .toBe(`Your day · Mon 19 Oct\n${inside}`);
  });

  it('a reply to Close the day closes the day as it did, its turn never shown what waits', async () => {
    const f = fixture();
    const notice = await f.notify({ title: 'Close the day · Sat 7 Nov', text: evening });
    await f.send('Ran it.', 'closing', notice.id);
    await f.settled(1);
    const quote = { title: 'Close the day · Sat 7 Nov', from: '2026-11-07', to: '2026-11-07' };
    expect(f.notes(0)).toContain(closingDayNote(quote, undefined, true));
    const sent = JSON.parse(f.notes(0).split('\n', 1)[0]!) as { reply_to: { role: string; text: string } };
    expect(sent.reply_to).toMatchObject({ role: 'notice', text: expect.stringContaining(WAITING_TO_GO_LEFT_OUT) });
    expect(f.notes(0)).not.toContain('Ana asks about Saturday');
    expect(f.notes(0)).not.toContain('It goes at 22:00');
  });
});

describe('D-343 §10.50 (2026-12-11) — an answer that says nothing of the items asked about mentions none of them', () => {
  const quote = { title: 'Close the day · Tue 15 Dec', from: '2026-12-15', to: '2026-12-15' };
  const items = [{ title: 'Team stand-up', ref: { collection: 'calendar', id: 'c1' } },
    { title: 'Learn Spanish', ref: { collection: 'asset', id: 'a1' } }];
  const CLAUSE = ' (an answer that says nothing of the items you asked about, like "That\'s everything for today", mentions none of them)';
  const RECORD_STEP = `nothing for an item they said to leave out or did not mention${CLAUSE}, but a pursuit among the items `
    + 'they said nothing of, or said to leave out, goes in `left_out`, by its ref; their other pursuits were not '
    + 'asked about and never go in `left_out`, though what they said of one is still recorded, citing it.';
  it('the answer to the ask, and a turn carrying the close on after it, are told it in the record step', () => {
    expect(closingFollowUpNote(quote, items, false, true)).toContain(RECORD_STEP);
    // A close that ends no day (a reply to the morning's Agenda) and one whose items are not listed are told it too.
    expect(closingFollowUpNote(quote, items, false, false)).toContain(RECORD_STEP);
    expect(closingFollowUpNote(quote, undefined, false, true)).toContain(RECORD_STEP);
    expect(closingContinuedNote(quote, items, false, [], true)).toContain(RECORD_STEP);
  });
  // 2026-12-23 (D-343 §10.59) — the record after the ask takes their first reply too: a no until a day it held for the
  //   record (case 1's Connemara week) was lost when the answer named only a skip.
  it('records from their first reply as much as the answer, and the days ahead (D-343 §10.59)', () => {
    const ahead = 'record now, from everything they said about the day and the days ahead, in their first reply as in ';
    expect(closingFollowUpNote(quote, items, false, true)).toContain(`${ahead}this answer, leaving out any item`);
    // Carrying on after a held write, the turn has no answer of its own.
    expect(closingContinuedNote(quote, items, false)).toContain(`${ahead}their answer, leaving out any item`);
    // The reply to the notice asks first, and its own turn has no first reply before it.
    expect(closingDayNote(quote, items)).not.toContain('the days ahead');
    expect(closingContinuedNote(quote, items, true)).not.toContain('the days ahead');
  });
  it('not as a step of its own: the first step says only not to ask again (said there, it held back a move they asked for)', () => {
    expect(closingFollowUpNote(quote, items, false, true)).toContain('Close it now:\n1. Do not ask about the items '
      + 'again: record now, from everything they said about the day and the days ahead, in their first reply as in '
      + 'this answer, leaving out any item they did not mention.\n2. ');
    expect(closingFollowUpNote(quote, items, false, true).split(CLAUSE)).toHaveLength(2);
  });
  it('the reply that asks, a turn carrying on before the ask, a record waiting for its yes, and the tool close are not', () => {
    expect(closingDayNote(quote, items, true)).toContain('ask once about the ones they left out');
    expect(closingDayNote(quote, items, true)).not.toContain('says nothing of the items');
    expect(closingContinuedNote(quote, items, true, [], true)).not.toContain('says nothing of the items');
    expect(closingFollowUpNote(quote, items, true, true)).not.toContain('says nothing of the items');
    expect(closingToolSteps('2026-12-15')).not.toContain('says nothing of the items');
    expect(closingToolSteps('2026-12-15')).toContain('nothing for an item they said to leave out or did not mention, but a pursuit');
  });
});

describe('D-342 §78 (2026-12-13) — `left_out` takes only a pursuit the evening asked about', () => {
  // Live, every season with piano (its evenings never asked about it) named it in `left_out` in 39 of 46 records ("Learn
  // piano is a pursuit they said nothing of, so it goes in left_out"), and the reply told the owner so, seven times as
  // what they did or chose ("Piano was left out as you requested"). Nothing is stored for it. "never go in `left_out`"
  // alone dropped "no run today" from the record (replayed, 4 of 24): what they said of one is still recorded.
  const quote = { title: 'Close the day · Wed 16 Dec', from: '2026-12-16', to: '2026-12-16' };
  const items = Object.assign([{ title: 'Team stand-up', ref: { collection: 'calendar', id: 'c1' } },
    { title: 'Learn Spanish', ref: { collection: 'asset', id: 'a1' } }],
  { cite_only: [{ title: 'Learn piano', ref: { collection: 'asset', id: 'a2' } }] });
  const NEVER = '; their other pursuits were not asked about and never go in `left_out`, though what they said of one is still recorded, '
    + 'citing it.';
  // The list the words mean, by the words its header gives.
  const OTHERS = 'their other pursuits, each with its ref:\n- Learn piano';
  it('every note that asks for the record says so, beside the list of their other pursuits it means', () => {
    for (const note of [closingDayNote(quote, items), closingDayNote(quote, items, true), closingFollowUpNote(quote, items),
      closingFollowUpNote(quote, items, false, true), closingContinuedNote(quote, items, true, [], true),
      closingContinuedNote(quote, items, false, [], true)]) {
      expect(note.split(NEVER)).toHaveLength(2);
      expect(note).toContain(OTHERS);
    }
    expect(closingToolSteps('2026-12-16').split(NEVER)).toHaveLength(2);
  });
  it('a record waiting for its yes, proposed again, the same', () => {
    const note = closingFollowUpNote(quote, items, true);
    expect(note).toContain('a pursuit among the items they said nothing of, or said to leave out, in `left_out`, '
      + 'by its ref (their other pursuits were not asked '
      + 'about and never go in it, though what they said of one is still recorded, citing it); ');
    expect(note).toContain(OTHERS);
  });
  it('and the tool, for a record made outside a close', () => {
    const schema = TIER1_TOOL_DESCRIPTORS['episode.record'].arg_schema as { properties: { left_out: { description: string } } };
    expect(schema.properties.left_out.description)
      .toMatch(/^The pursuits the evening asked about that they said nothing of or said to leave out, each by its `ref`; never one it did not ask about\. And what/u);
  });
});
