/** D-410 slice 12g, its second part, its second step — what waits in a comment's case, worked in order (ruling 35): the
 *  owner's own reply as their answer, each commenter's comment rated by its own pass (never its writer's name sent), the
 *  case's rank taken from it and never lowered, a case that becomes Critical told to the owner once, a comment its pass
 *  could not rate tried again and then worked unrated, which is Critical. Its third step — the case's turn, once what
 *  waited is worked: in its own Chat, under a comment case's source, with Recued's own message; none when the owner
 *  answered last, whose answer withdraws what waits for them. The model is scripted; the store is real. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { aiAutomationOf, type CommentRead, type CommentThreadRead, type DishAiAutomation, type ExecutionSource } from '@recued/contracts';

import { createAiAutomationStore } from '../ai-automation-store.js';
import { AI_AUTOMATION_COMMENT_RATING_TRIES, createAiAutomationCommentWork } from '../comment-work.js';
import { AI_AUTOMATION_COMMENT_RATING_SYSTEM_PROMPT } from '../rating.js';
import { aiAutomationCommentTurnMessage } from '../turn-text.js';
import { ensureChatSchema } from '../../storage/chat-store.js';
import { createPreapprovalCodec } from '../../storage/preapproval-codec.js';

const NOW = Date.UTC(2026, 11, 13, 9, 0);
const MINUTE = 60_000;
const DAY = 86_400_000;
const CHANNEL = 'UCowner00000000000000000';
const ANA = { name: 'Ana Ruiz', channel_id: 'UCana0000000000000000000' };
const BEN = { name: 'Ben', channel_id: 'UCben0000000000000000000' };
const OWNER = { name: 'Hale\'s Bakery', channel_id: CHANNEL };
const SETTINGS: DishAiAutomation = { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1',
  knowledge: { memory_ids: ['note-hours'] } } as DishAiAutomation;
const DISH = { dish_id: 'dsh_channel', recipe_id: 'answer-comments-youtube' };

const comment = (id: string, author: CommentRead['author'], at: number, text: string): CommentRead =>
  ({ comment_id: id, author, text, published_at: at });
const thread = (...comments: CommentRead[]): CommentThreadRead =>
  ({ thread_id: comments[0]!.comment_id, video_id: 'vid_1', comments, can_reply: true });

const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()!.close(); });

/** A turn the work started, as the chat was handed it. */
interface Turn {
  readonly session_id: string; readonly title: string; readonly message: string; readonly source: ExecutionSource;
  readonly model_source_id: string;
}

const setup = (answers: Record<string, unknown> = {}, opts: { chat?: 'none'; start?: 'fails'; unread?: true } = {}) => {
  const db = new Database(':memory:');
  dbs.push(db);
  ensureChatSchema(db);
  let clock = NOW;
  const store = createAiAutomationStore(db, createPreapprovalCodec(() => new Uint8Array(32).fill(7)), () => clock);
  const asked: Array<Record<string, unknown>> = [];
  const notices: Array<{ dish_id: string; case_id: string; message: { title: string; text: string }; chat_session_id?: string }> = [];
  /** What each turn leaves without a reply, and its end. */
  let open: readonly string[] = [];
  const ends: Array<() => void> = [];
  const logs: string[] = [];
  let fails = 0;
  const turns: Turn[] = [];
  const chats: string[] = [];
  const answered: string[] = [];
  const work = createAiAutomationCommentWork({
    store,
    readKnowledge: async (ids) => ids.map((id) => ({ memory_id: id, text: 'Open Tuesday to Sunday, 8am to 4pm.' })),
    // The model's answer is scripted by the comment's words: `{"rank": …}`, or a failure while `fails` lasts.
    call: async (input) => {
      asked.push(input);
      if (fails > 0) {
        fails -= 1;
        throw new Error('the provider is unavailable');
      }
      const packet = JSON.parse(String(input['llm.prompt'])) as { prior_tool_calls: Array<{ result: { body_text?: string } }> };
      const words = packet.prior_tool_calls[0]!.result.body_text ?? '';
      return JSON.stringify(answers[words] ?? { rank: 'routine' });
    },
    notice: async (notice) => { notices.push(notice); },
    // The case's Chat, kept on the case as the composition keeps it.
    caseChat: async (held, title) => {
      if (opts.chat === 'none') return null;
      chats.push(held.case_id);
      const chat_session_id = held.chat_session_id ?? `chat-${held.case_id}`;
      db.prepare('INSERT OR IGNORE INTO chat_sessions (session_id, created_at, last_active_at, title) VALUES (?,?,?,?)')
        .run(chat_session_id, clock, clock, title);
      store.attachChat(held.case_id, chat_session_id);
      return { chat_session_id, title };
    },
    startTurn: async (args) => {
      if (opts.start === 'fails') throw new Error('the chat is busy');
      turns.push(args as Turn);
      return { turn_id: `turn-${String(turns.length)}`, ended: new Promise<void>((done) => { ends.push(done); }) };
    },
    leftOpen: async () => {
      if (opts.unread === true) throw new Error('the case could not be read');
      return open;
    },
    ownerAnswered: async (case_id) => { answered.push(case_id); },
    now: () => clock,
    log: (message) => { logs.push(message); },
  });
  /** A thread read into its case, as the sweep takes it; opened on its first commenter. */
  const read = async (read: CommentThreadRead, since = NOW - MINUTE) => {
    const opener = read.comments.find((one) => one.author.channel_id !== CHANNEL)!;
    const opened = await store.openCommentCase({ dish_id: 'dsh_channel', connection: 'youtube',
      thread: { thread_id: read.thread_id, video_id: 'vid_1' }, author: opener.author, since });
    await store.takeCommentThread(opened!.case.case_id, read, CHANNEL);
    return opened!.case.case_id;
  };
  const waiting = async (case_id: string) => (await store.waitingComments(case_id)).length;
  return {
    store, work, asked, notices, logs, read, waiting, turns, chats, answered,
    at: (when: number) => { clock = when; },
    set fails(n: number) { fails = n; },
    /** These have no reply now. */
    set left(ids: readonly string[]) { open = ids; },
    /** The newest turn ends, leaving these without a reply. */
    ended: async (...left: string[]) => {
      open = left;
      ends.at(-1)!();
      await new Promise((done) => { setTimeout(done, 0); });
    },
  };
};

describe('D-410 slice 12g, its second part, its second step — what waits in a comment\'s case, worked in order', () => {
  it('rates each commenter\'s comment, takes its rank, and steps the owner\'s own reply as their answer, in order', async () => {
    const w = setup({ 'And can I freeze it?': { rank: 'normal' } });
    const case_id = await w.read(thread(
      comment('Ugx1', ANA, NOW, 'Are you open on Sundays?'), comment('Ugx1.r1', OWNER, NOW + MINUTE, 'Yes, 8 to 4.'),
      comment('Ugx1.r2', ANA, NOW + 2 * MINUTE, 'And can I freeze it?'),
    ));
    await w.work.work(DISH, SETTINGS);
    const held = w.store.caseById(case_id)!;
    expect(held).toMatchObject({ rank: 'normal', rated_max: 'normal' });
    // Routine, answered by the owner, then a new comment: open again, quiet from it.
    expect(held.life).toMatchObject({ playbook: 'comment', state: 'open', quiet_since: NOW + 2 * MINUTE });
    expect(await w.waiting(case_id)).toBe(0);
    expect(w.asked).toHaveLength(2);
    expect(w.notices).toEqual([]);
  });

  it('asks its own pass, with the owner\'s notes and on the dish\'s model, of the comment\'s words alone', async () => {
    const w = setup();
    await w.read(thread(comment('Ugx1', ANA, NOW, 'Lovely video'), comment('Ugx1.r1', BEN, NOW + MINUTE, 'Agreed!')));
    await w.work.work(DISH, SETTINGS);
    const [top, reply] = w.asked;
    expect(top!['llm.system_prompt']).toBe(AI_AUTOMATION_COMMENT_RATING_SYSTEM_PROMPT);
    expect(top).toMatchObject({ 'llm.output_format': 'json', 'llm.force_layer': 'byok', 'llm.pin_slot': 'slot_1' });
    const packet = (input: Record<string, unknown>) => JSON.parse(String(input['llm.prompt'])) as {
      prior_tool_calls: Array<{ tool_name: string; args: Record<string, unknown>; result: Record<string, unknown> }>;
    };
    expect(packet(top!).prior_tool_calls.map((call) => [call.tool_name, call.result])).toEqual([
      ['youtube.comment.read', { written: 'under the owner\'s video', body_text: 'Lovely video' }],
      ['knowledge.read', { notes: [{ id: 'note-hours', text: 'Open Tuesday to Sunday, 8am to 4pm.' }] }],
    ]);
    expect(packet(reply!).prior_tool_calls[0]!.result).toEqual({ written: 'as a reply under a comment on the owner\'s video', body_text: 'Agreed!' });
    // Never its writer's name, nor their channel.
    expect(JSON.stringify(w.asked)).not.toMatch(/Ana Ruiz|Ben|UCana|UCben/u);
  });

  it('tells the owner once when a comment makes its case Critical, quoting it; a rank never falls', async () => {
    const w = setup({ 'I know where your shop is.': { rank: 'critical' }, 'Sorry, I was angry.': { rank: 'routine' } });
    const case_id = await w.read(thread(
      comment('Ugx1', ANA, NOW, 'I know where your shop is.'), comment('Ugx1.r1', ANA, NOW + MINUTE, 'Sorry, I was angry.'),
    ));
    await w.work.work(DISH, SETTINGS);
    expect(w.store.caseById(case_id)).toMatchObject({ rank: 'critical', rated_max: 'critical' });
    expect(w.notices).toEqual([{ dish_id: 'dsh_channel', case_id, message: {
      title: 'AI automation: a comment needs you',
      text: 'A comment under your video needs you: “I know where your shop is.” The automation rated it Critical.',
    } }]);
  });

  it('tries a comment its pass could not rate again at the next sweep, holding what follows it, then works it unrated', async () => {
    const w = setup();
    const case_id = await w.read(thread(
      comment('Ugx1', ANA, NOW, 'Hello?'), comment('Ugx1.r1', OWNER, NOW + MINUTE, 'Hi!'),
    ));
    w.fails = 10;
    for (let sweep = 1; sweep < AI_AUTOMATION_COMMENT_RATING_TRIES; sweep += 1) {
      await w.work.work(DISH, SETTINGS);
      expect(await w.waiting(case_id), `sweep ${String(sweep)}`).toBe(2);
    }
    expect(w.logs.filter((message) => message.includes('not rated'))).toHaveLength(AI_AUTOMATION_COMMENT_RATING_TRIES - 1);
    await w.work.work(DISH, SETTINGS);
    expect(await w.waiting(case_id)).toBe(0);
    expect(w.store.caseById(case_id)).toMatchObject({ rank: 'critical' });
    expect(w.store.caseById(case_id)!.life).toMatchObject({ state: 'answered' });
    expect(w.notices.map((notice) => notice.message.text)).toEqual([
      'A comment under your video needs you: “Hello?” It could not be rated, so it is Critical.',
    ]);
  });

  it('opens a closed case again on a new comment, and rates nothing for an automation with no model', async () => {
    const w = setup();
    const case_id = await w.read(thread(comment('Ugx1', ANA, NOW, 'Nice')));
    await w.work.work(DISH, SETTINGS);
    w.store.step(case_id, { kind: 'timer', at: NOW + 31 * DAY });
    expect(w.store.caseById(case_id)).toMatchObject({ state: 'closed' });
    await w.store.takeCommentThread(case_id, thread(comment('Ugx1', ANA, NOW, 'Nice'),
      comment('Ugx1.r1', BEN, NOW + 32 * DAY, 'Is the shop still open?')), CHANNEL);
    const { model_source_id: _none, ...noModel } = SETTINGS;
    await w.work.work(DISH, noModel as DishAiAutomation);
    await w.work.work(DISH, noModel as DishAiAutomation);
    expect(await w.waiting(case_id)).toBe(1);
    expect(w.logs.filter((message) => message.includes('wait for a model'))).toHaveLength(1);
    await w.work.work(DISH, SETTINGS);
    expect(w.store.caseById(case_id)).toMatchObject({ state: 'open' });
    expect(w.store.caseById(case_id)!.life).toMatchObject({ reopened: 1, state: 'open' });
  });
});

describe('D-410 slice 12g, its second part, its third step — a comment case\'s turn, once what waited is worked', () => {
  it('starts one turn in the case\'s own Chat, under a comment case\'s source, with Recued\'s own message', async () => {
    const w = setup();
    const case_id = await w.read(thread(
      comment('Ugx1', ANA, NOW, 'Are you open on Sundays?'), comment('Ugx1.r1', BEN, NOW + MINUTE, 'Do you deliver?'),
    ));
    await w.work.work(DISH, SETTINGS);
    expect(w.turns).toHaveLength(1);
    const [turn] = w.turns;
    expect(turn).toMatchObject({ session_id: `chat-${case_id}`, title: 'A comment under your video', model_source_id: 'slot_1' });
    expect(aiAutomationOf(turn!.source)).toMatchObject({
      automation_id: 'dsh_channel', case_id, incident_rank: 'routine', comment: true, notes: true,
    });
    expect(turn!.source).toMatchObject({ source_recipe: 'answer-comments-youtube' });
    expect(turn!.message).toBe(aiAutomationCommentTurnMessage({ case_id, rank: 'routine', held: false, unrated: false, notes: true }));
    // Its words are Recued's: no comment's, nor any name.
    expect(turn!.message).not.toMatch(/Sundays|deliver|Ana|Ben/u);
    expect(w.store.caseById(case_id)).toMatchObject({ chat_session_id: `chat-${case_id}` });
    // Worked again with nothing new: no second turn.
    await w.work.work(DISH, SETTINGS);
    expect(w.turns).toHaveLength(1);
  });

  it('starts none when the owner answered last, and withdraws what waits for them; one when someone writes after them', async () => {
    const w = setup();
    const case_id = await w.read(thread(comment('Ugx1', ANA, NOW, 'Are you open on Sundays?'), comment('Ugx1.r1', OWNER, NOW + MINUTE, 'Yes, 8 to 4.')));
    await w.work.work(DISH, SETTINGS);
    expect(w.turns).toEqual([]);
    expect(w.answered).toEqual([case_id]);
    await w.store.takeCommentThread(case_id, thread(comment('Ugx1', ANA, NOW, 'Are you open on Sundays?'),
      comment('Ugx1.r1', OWNER, NOW + MINUTE, 'Yes, 8 to 4.'), comment('Ugx1.r2', ANA, NOW + 2 * MINUTE, 'Thanks! And Mondays?')), CHANNEL);
    await w.work.work(DISH, SETTINGS);
    expect(w.turns.map((turn) => aiAutomationOf(turn.source)?.case_id)).toEqual([case_id]);
    expect(w.answered).toEqual([case_id]);
  });

  it('tells a turn in a case the owner holds that it drafts; one whose comment could not be rated that it is Critical', async () => {
    const held = setup();
    const case_id = await held.read(thread(comment('Ugx1', ANA, NOW, 'Hello?')));
    held.store.step(case_id, { kind: 'take_over', at: NOW + MINUTE });
    await held.work.work(DISH, SETTINGS);
    expect(held.turns[0]!.message).toBe(aiAutomationCommentTurnMessage({ case_id, rank: 'routine', held: true, unrated: false, notes: true }));
    expect(held.turns[0]!.message).toContain('kept as a draft for them');
    const unrated = setup();
    const other = await unrated.read(thread(comment('Ugx1', ANA, NOW, 'Hello?')));
    unrated.fails = 10;
    for (let sweep = 0; sweep < AI_AUTOMATION_COMMENT_RATING_TRIES; sweep += 1) await unrated.work.work(DISH, SETTINGS);
    expect(unrated.turns).toHaveLength(1);
    expect(unrated.turns[0]!.message).toBe(aiAutomationCommentTurnMessage({ case_id: other, rank: 'critical', held: false, unrated: true, notes: true }));
  });

  it('says which notes it may use: none, for an automation the owner gave no notes', async () => {
    const w = setup();
    const case_id = await w.read(thread(comment('Ugx1', ANA, NOW, 'Hello?')));
    const { knowledge: _none, ...bare } = SETTINGS;
    await w.work.work(DISH, bare as DishAiAutomation);
    expect(aiAutomationOf(w.turns[0]!.source)).not.toHaveProperty('notes');
    expect(w.turns[0]!.message).toBe(aiAutomationCommentTurnMessage({ case_id, rank: 'routine', held: false, unrated: false, notes: false }));
    expect(w.turns[0]!.message).toContain('the owner gave this automation no notes');
  });

  it('starts none with no Chat, saying so; a start that failed is not tried again', async () => {
    const none = setup({}, { chat: 'none' });
    await none.read(thread(comment('Ugx1', ANA, NOW, 'Hello?')));
    await none.work.work(DISH, SETTINGS);
    expect(none.turns).toEqual([]);
    expect(none.logs.filter((message) => message.includes('it has no Chat'))).toHaveLength(1);
    const failing = setup({}, { start: 'fails' });
    const case_id = await failing.read(thread(comment('Ugx1', ANA, NOW, 'Hello?')));
    await failing.work.work(DISH, SETTINGS);
    await failing.work.work(DISH, SETTINGS);
    expect(failing.logs.filter((message) => message.includes('turn was not started'))).toHaveLength(1);
    expect(await failing.waiting(case_id)).toBe(0);
  });
});

// 2026-12-24 — played with four comments at once: "How long does it stay in the oven?", which the notes do not say, was
// left alone, rightly, and nothing reached the owner's phone. Only its Chat said so, one of three with the same name.
describe('a comment its turn left without a reply', () => {
  const OVEN = 'How long does it stay in the oven?';

  it('is told to the owner once the turn is over, quoting it, its place the case\'s Chat, named by the video', async () => {
    const w = setup({ [OVEN]: { rank: 'normal' } });
    const case_id = await w.read(thread(comment('Ugx1', ANA, NOW, OVEN)));
    expect(w.store.nameCommentVideo(case_id, 'vid_1', 'Lemon drizzle cake')).toBe(true);
    await w.work.work(DISH, SETTINGS);
    expect(w.turns[0]!.title).toBe('A comment under “Lemon drizzle cake”');
    expect(w.notices).toEqual([]);
    await w.ended('Ugx1');
    expect(w.notices).toEqual([{ dish_id: 'dsh_channel', case_id, chat_session_id: `chat-${case_id}`, message: {
      title: 'AI automation: a comment has no reply',
      text: 'A comment under your video “Lemon drizzle cake” has no reply: “How long does it stay in the oven?” The automation wrote'
        + ' none, so it is yours to answer. Its chat says why.',
    } }]);
    // Nothing new: nothing said again.
    await w.work.work(DISH, SETTINGS);
    expect(w.notices).toHaveLength(1);
  });

  it('is not told when a reply waits or was posted, or when it held nothing to answer', async () => {
    const replied = setup({ [OVEN]: { rank: 'normal' } });
    await replied.read(thread(comment('Ugx1', ANA, NOW, OVEN)));
    await replied.work.work(DISH, SETTINGS);
    await replied.ended();
    expect(replied.notices).toEqual([]);
    const thanks = setup();
    await thanks.read(thread(comment('Ugx1', ANA, NOW, 'Thank you, that was lovely!')));
    await thanks.work.work(DISH, SETTINGS);
    await thanks.ended('Ugx1');
    expect(thanks.notices).toEqual([]);
  });

  it('is the newest that needed an answer, though someone said thanks after it; none before the owner\'s own reply', async () => {
    const w = setup({ [OVEN]: { rank: 'normal' }, 'Which tin?': { rank: 'normal' } });
    await w.read(thread(comment('Ugx1', ANA, NOW, OVEN), comment('Ugx1.r1', BEN, NOW + MINUTE, 'Which tin?'),
      comment('Ugx1.r2', ANA, NOW + 2 * MINUTE, 'Thanks!')));
    await w.work.work(DISH, SETTINGS);
    await w.ended('Ugx1', 'Ugx1.r1', 'Ugx1.r2');
    expect(w.notices.map((notice) => notice.message.text)).toEqual([expect.stringContaining('“Which tin?”')]);
    const own = setup({ [OVEN]: { rank: 'normal' } });
    await own.read(thread(comment('Ugx1', ANA, NOW, OVEN), comment('Ugx1.r1', OWNER, NOW + MINUTE, '45 minutes.'),
      comment('Ugx1.r2', ANA, NOW + 2 * MINUTE, 'Thanks!')));
    await own.work.work(DISH, SETTINGS);
    await own.ended('Ugx1.r2');
    expect(own.notices).toEqual([]);
  });

  it('is not told twice when it was told as Critical; a second one in that case is', async () => {
    const w = setup({ 'I know where your shop is.': { rank: 'critical' }, 'I mean it.': { rank: 'critical' } });
    const case_id = await w.read(thread(comment('Ugx1', ANA, NOW, 'I know where your shop is.')));
    w.store.nameCommentVideo(case_id, 'vid_1', 'Lemon drizzle cake');
    await w.work.work(DISH, SETTINGS);
    await w.ended('Ugx1');
    expect(w.notices.map((notice) => notice.message)).toEqual([{ title: 'AI automation: a comment needs you',
      text: 'A comment under your video “Lemon drizzle cake” needs you: “I know where your shop is.” The automation rated it Critical.' }]);
    await w.store.takeCommentThread(case_id, thread(comment('Ugx1', ANA, NOW, 'I know where your shop is.'),
      comment('Ugx1.r1', ANA, NOW + MINUTE, 'I mean it.')), CHANNEL);
    await w.work.work(DISH, SETTINGS);
    await w.ended('Ugx1', 'Ugx1.r1');
    expect(w.notices.map((notice) => notice.message.title))
      .toEqual(['AI automation: a comment needs you', 'AI automation: a comment has no reply']);
    expect(w.notices[1]!.message.text).toContain('“I mean it.”');
  });

  // 2026-12-25 — a case whose turn could not even be started was written in the log and nowhere else.
  it.each([['its turn could not be started', { start: 'fails' as const }], ['it has no Chat', { chat: 'none' as const }]])(
    'is told when %s, its place the automation\'s page, and once', async (_why, opts) => {
      const w = setup({ [OVEN]: { rank: 'normal' } }, opts);
      const case_id = await w.read(thread(comment('Ugx1', ANA, NOW, OVEN)));
      w.store.nameCommentVideo(case_id, 'vid_1', 'Lemon drizzle cake'); w.left = ['Ugx1'];
      await w.work.work(DISH, SETTINGS); await w.work.work(DISH, SETTINGS);
      expect(w.notices).toEqual([{ dish_id: 'dsh_channel', case_id, message: {
        title: 'AI automation: a comment has no reply',
        text: 'A comment under your video “Lemon drizzle cake” has no reply: “How long does it stay in the oven?” Recued could not start'
          + ' work on it, so it is yours to answer.',
      } }]);
      // Thanks, or one already answered: nothing to tell.
      const thanks = setup({}, opts); await thanks.read(thread(comment('Ugx1', ANA, NOW, 'Thank you!'))); thanks.left = ['Ugx1'];
      await thanks.work.work(DISH, SETTINGS); expect(thanks.notices).toEqual([]);
      const replied = setup({ [OVEN]: { rank: 'normal' } }, opts); await replied.read(thread(comment('Ugx1', ANA, NOW, OVEN)));
      await replied.work.work(DISH, SETTINGS); expect(replied.notices).toEqual([]);
    });

  it('is said in the log when the case could not be read, and the sweep goes on', async () => {
    const w = setup({ [OVEN]: { rank: 'normal' } }, { unread: true });
    await w.read(thread(comment('Ugx1', ANA, NOW, OVEN)));
    await w.work.work(DISH, SETTINGS);
    await w.ended('Ugx1');
    expect(w.notices).toEqual([]);
    expect(w.logs).toContain('ai automation: a comment left without a reply was not told');
  });
});
