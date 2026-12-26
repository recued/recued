/** D-410 slice 12g, its second part — the comments on the owner's YouTube channel, read by a sweep (ruling 35): which
 *  automation reads which channel, what a read of YouTube is taken as, which thread opens a case, and what each case
 *  keeps of what its thread says, in order, read once. A stand-in YouTube answers as its reference says: threads newest
 *  first, at most 5 replies on each, the rest by their top comment, and threads by id. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { aiAutomationCommentCaseKey, COMMENT_TEXT_MAX, type AiAutomationWorks } from '@recued/contracts';

import { createAiAutomationStore } from '../ai-automation-store.js';
import {
  COMMENT_READ_OVERLAP_MS, createAiAutomationComments, youtubeCommentOf, youtubeListPage, youtubeThreadOf,
  type CommentDish, type YouTubeCommentReads,
} from '../comments.js';
import { ensureChatSchema } from '../../storage/chat-store.js';
import { createPreapprovalCodec } from '../../storage/preapproval-codec.js';

const NOW = Date.UTC(2026, 11, 13, 9, 0);
const MINUTE = 60_000;
const DAY = 86_400_000;
const CHANNEL = 'UCowner00000000000000000';
const ANA = { name: 'Ana', channel: 'UCana0000000000000000000' };
const BEN = { name: 'Ben', channel: 'UCben0000000000000000000' };
const OWNER = { name: 'Ana\'s Bakery', channel: CHANNEL };
const SETTINGS = { switched_over: true, grid: { preset: 'balanced' } };
const iso = (at: number): string => new Date(at).toISOString();

interface StandInComment {
  readonly id: string; readonly who: { name: string; channel?: string }; readonly text: string; readonly at: number; readonly video?: string;
}

/** A comment as YouTube's `comment` resource gives it. */
const commentItem = (c: StandInComment, parent?: string): Record<string, unknown> => ({
  kind: 'youtube#comment', id: c.id,
  snippet: {
    channelId: CHANNEL, videoId: c.video ?? 'vid_1', authorDisplayName: c.who.name,
    ...(c.who.channel !== undefined ? { authorChannelId: { value: c.who.channel } } : {}),
    textDisplay: c.text, textOriginal: c.text, publishedAt: iso(c.at), updatedAt: iso(c.at),
    ...(parent !== undefined ? { parentId: parent } : {}),
  },
});

/** A stand-in YouTube: the channels the account owns, and the threads on its videos. */
const youtube = (opts: { readonly page?: number } = {}) => {
  const threads = new Map<string, { top: StandInComment; replies: StandInComment[] }>();
  const calls: Array<{ op: string; args: Record<string, unknown> }> = [];
  let channels: Array<{ id: string }> = [{ id: CHANNEL }];
  let fails: string | undefined;
  let repliesFail: string | undefined;
  let videosFail: string | undefined;
  const titles = new Map<string, string>();
  const page = opts.page ?? 100;
  const answer = (body: Record<string, unknown>) => ({ status: 200, headers: {}, result: body });
  const threadItem = (id: string): Record<string, unknown> => {
    const thread = threads.get(id)!;
    return {
      kind: 'youtube#commentThread', id,
      snippet: {
        channelId: CHANNEL, videoId: thread.top.video ?? 'vid_1', topLevelComment: commentItem(thread.top), canReply: true,
        totalReplyCount: thread.replies.length, isPublic: true,
      },
      // A list holds at most 5 of a thread's replies.
      ...(thread.replies.length > 0 ? { replies: { comments: thread.replies.slice(0, 5).map((one) => commentItem(one, id)) } } : {}),
    };
  };
  const pageOf = <T>(all: readonly T[], token: unknown): { items: T[]; next?: string } => {
    const start = typeof token === 'string' ? Number(token) : 0;
    const items = all.slice(start, start + page);
    return { items, ...(start + page < all.length ? { next: String(start + page) } : {}) };
  };
  const api: YouTubeCommentReads = {
    channels: async (connection) => {
      calls.push({ op: 'channels', args: { connection } });
      if (fails !== undefined) throw new Error(fails);
      return answer({ kind: 'youtube#channelListResponse', items: channels });
    },
    threads: async (connection, channel_id, page_token) => {
      calls.push({ op: 'threads', args: { connection, channel_id, ...(page_token !== undefined ? { page_token } : {}) } });
      if (fails !== undefined) throw new Error(fails);
      const newest = [...threads.keys()].sort((a, b) => threads.get(b)!.top.at - threads.get(a)!.top.at);
      const { items, next } = pageOf(newest, page_token);
      return answer({ items: items.map(threadItem), ...(next !== undefined ? { nextPageToken: next } : {}) });
    },
    threadsById: async (connection, ids) => {
      calls.push({ op: 'threadsById', args: { connection, ids: [...ids] } });
      return answer({ items: ids.filter((id) => threads.has(id)).map(threadItem) });
    },
    commentById: async (connection, comment_id) => {
      calls.push({ op: 'commentById', args: { connection, comment_id } });
      return answer({ items: [...threads].flatMap(([parent, thread]) =>
        thread.replies.filter(one => one.id === comment_id).map(one => commentItem(one, parent))) });
    },
    replies: async (connection, parent_id, page_token) => {
      calls.push({ op: 'replies', args: { connection, parent_id, ...(page_token !== undefined ? { page_token } : {}) } });
      if (repliesFail !== undefined) throw new Error(repliesFail);
      const { items, next } = pageOf(threads.get(parent_id)?.replies ?? [], page_token);
      return answer({ items: items.map((one) => commentItem(one, parent_id)), ...(next !== undefined ? { nextPageToken: next } : {}) });
    },
    videos: async (connection, ids) => {
      calls.push({ op: 'videos', args: { connection, ids: [...ids] } });
      if (videosFail !== undefined) throw new Error(videosFail);
      return answer({ items: ids.filter((id) => titles.has(id)).map((id) => ({ kind: 'youtube#video', id, snippet: { title: titles.get(id) } })) });
    },
  };
  return {
    api, calls, titles,
    comment: (id: string, who: StandInComment['who'], at: number, text = `comment ${id}`, video?: string) => {
      threads.set(id, { top: { id, who, text, at, ...(video !== undefined ? { video } : {}) }, replies: [] });
    },
    reply: (thread: string, id: string, who: StandInComment['who'], at: number, text = `reply ${id}`) => {
      threads.get(thread)!.replies.push({ id: `${thread}.${id}`, who, text, at });
    },
    set channels(list: Array<{ id: string }>) { channels = list; },
    set fails(why: string | undefined) { fails = why; },
    set repliesFail(why: string | undefined) { repliesFail = why; },
    set videosFail(why: string | undefined) { videosFail = why; },
  };
};

const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()!.close(); });

const setup = (opts: {
  readonly dishes?: CommentDish[]; readonly connection?: string | undefined; readonly installed?: boolean;
  readonly page?: number; readonly limits?: { readonly pages_per_sweep?: number; readonly reply_pages?: number };
  readonly slot?: string; readonly setUp?: readonly string[]; readonly older_pack?: boolean;
} = {}) => {
  const db = new Database(':memory:');
  dbs.push(db);
  ensureChatSchema(db);
  let clock = NOW;
  const store = createAiAutomationStore(db, createPreapprovalCodec(() => new Uint8Array(32).fill(7)), () => clock);
  const dishes: CommentDish[] = opts.dishes ?? [
    { dish_id: 'dsh_desk', recipe_id: 'front-desk', ai_automation: SETTINGS },
    { dish_id: 'dsh_channel', recipe_id: 'answer-comments', ai_automation: SETTINGS },
  ];
  const works: Record<string, AiAutomationWorks> = { 'front-desk': 'mail', 'answer-comments': 'comments' };
  const tube = youtube(opts.page !== undefined ? { page: opts.page } : {});
  const logs: Array<{ message: string; detail?: Record<string, unknown> }> = [];
  const worked: string[] = [];
  let paused = false;
  const comments = createAiAutomationComments({
    store, dishes: () => dishes, worksOf: (recipe_id) => works[recipe_id],
    defaultConnection: () => ('connection' in opts ? opts.connection : 'youtube'),
    ...(opts.slot !== undefined ? { connectionSlot: () => opts.slot! } : {}),
    ...(opts.setUp !== undefined ? { isSetUp: (connection: string) => opts.setUp!.includes(connection) } : {}),
    reads: () => (opts.installed === false ? undefined : opts.older_pack === true ? { ...tube.api, videos: undefined } : tube.api),
    isPaused: () => paused,
    now: () => clock,
    log: (message, detail) => { logs.push({ message, ...(detail !== undefined ? { detail } : {}) }); },
    ...(opts.limits !== undefined ? { limits: opts.limits } : {}),
    work: async (dish) => { worked.push(dish.dish_id); },
  });
  const caseOf = (thread: string, connection = 'youtube') => store.commentCaseOf(connection, thread);
  const waiting = async (thread: string, connection = 'youtube') => {
    const held = caseOf(thread, connection);
    return held === null ? null : (await store.waitingComments(held.case_id))
      .map((one) => (one.by === 'commenter' ? `${one.comment.author.name}: ${one.comment.text}` : `owner ${one.comment_id}`));
  };
  return {
    db, store, comments, tube, logs, dishes, caseOf, waiting, worked,
    at: (when: number) => { clock = when; },
    set paused(value: boolean) { paused = value; },
  };
};

describe('D-410 slice 12g, its second part — what YouTube answers, as the sweep takes it', () => {
  it('a comment: its words as written, its author by name and channel, when it was posted; else none', () => {
    const item = commentItem({ id: 'Ugx1', who: ANA, text: 'Two years?\nOr three?', at: NOW });
    expect(youtubeCommentOf(item)).toEqual({
      comment_id: 'Ugx1', author: { name: 'Ana', channel_id: ANA.channel }, text: 'Two years?\nOr three?', published_at: NOW,
    });
    const snippet = (item.snippet as Record<string, unknown>);
    // As shown, where YouTube gives no original; a name's control characters read as spaces; no channel, none kept.
    expect(youtubeCommentOf({ ...item, snippet: { ...snippet, textOriginal: undefined, textDisplay: 'shown' } })?.text).toBe('shown');
    expect(youtubeCommentOf({ ...item, snippet: { ...snippet, authorDisplayName: 'Ana\nAdmin' } })?.author.name).toBe('Ana Admin');
    expect(youtubeCommentOf({ ...item, snippet: { ...snippet, authorChannelId: undefined } })?.author).toEqual({ name: 'Ana' });
    for (const broken of [{ publishedAt: 'yesterday' }, { authorDisplayName: '  ' }, { textOriginal: undefined, textDisplay: undefined }]) {
      expect(youtubeCommentOf({ ...item, snippet: { ...snippet, ...broken } }), JSON.stringify(broken)).toBeNull();
    }
    expect(youtubeCommentOf({ ...item, id: 'not an id' })).toBeNull();
  });

  it('a thread: its top comment and the replies listed, each once, oldest first, and its replies in all', () => {
    const tube = youtube();
    tube.comment('Ugx1', ANA, NOW);
    tube.reply('Ugx1', 'r2', BEN, NOW + 2 * MINUTE);
    tube.reply('Ugx1', 'r1', ANA, NOW + MINUTE);
    return tube.api.threads('youtube', CHANNEL).then((answer) => {
      const listed = youtubeListPage(answer)!;
      const thread = youtubeThreadOf(listed.items[0]);
      expect(thread?.replies).toBe(2);
      expect(thread?.read.comments.map((one) => one.comment_id)).toEqual(['Ugx1', 'Ugx1.r1', 'Ugx1.r2']);
      // A thread whose top comment is not its own is not one this reads.
      expect(youtubeThreadOf({ ...(listed.items[0] as Record<string, unknown>), id: 'Ugx9' })).toBeNull();
      expect(youtubeListPage({ result: { kind: 'youtube#commentThreadListResponse' } })).toBeNull();
    });
  });
});

describe('D-410 slice 12g, its second part — the comments\' sweep', () => {
  it('opens a case on a comment posted after it started, its sender the commenter, and keeps each comment in order', async () => {
    const w = setup();
    w.tube.comment('Ugx0', BEN, NOW - DAY, 'from before it started');
    // Read, being within the minutes a sweep reads back over, and still from before it started.
    w.tube.comment('Ugx00', BEN, NOW - 5 * MINUTE, 'just before it started');
    await w.comments.sweep();
    expect(w.caseOf('Ugx0')).toBeNull();
    expect(w.caseOf('Ugx00')).toBeNull();
    w.tube.comment('Ugx1', ANA, NOW + MINUTE, 'How long is the warranty?');
    w.tube.reply('Ugx1', 'r1', OWNER, NOW + 2 * MINUTE, 'Two years.');
    w.tube.reply('Ugx1', 'r2', ANA, NOW + 3 * MINUTE, 'Parts too?');
    w.at(NOW + 5 * MINUTE);
    await w.comments.sweep();
    const held = w.caseOf('Ugx1')!;
    expect(held).toMatchObject({ dish_id: 'dsh_channel', thread_key: aiAutomationCommentCaseKey('youtube', 'Ugx1'), rank: 'routine' });
    expect(held.life).toMatchObject({ playbook: 'comment', state: 'open', author: { name: 'Ana', channel_id: ANA.channel },
      read_to: NOW + 3 * MINUTE });
    // The channel's own reply is the owner answering, kept in its place among the comments.
    expect(await w.waiting('Ugx1')).toEqual(['Ana: How long is the warranty?', 'owner Ugx1.r1', 'Ana: Parts too?']);
    // Read again, nothing is kept twice; a new reply is kept after the rest.
    w.at(NOW + 10 * MINUTE);
    await w.comments.sweep();
    expect(await w.waiting('Ugx1')).toHaveLength(3);
    w.tube.reply('Ugx1', 'r3', BEN, NOW + 11 * MINUTE, 'Same question here');
    w.at(NOW + 15 * MINUTE);
    await w.comments.sweep();
    expect((await w.waiting('Ugx1'))?.at(-1)).toBe('Ben: Same question here');
    // Its words are kept sealed.
    const rows = w.db.prepare('SELECT ciphertext FROM ai_automation_comments').all() as Array<{ ciphertext: string | null }>;
    expect(rows.map((row) => row.ciphertext ?? '').join(' ')).not.toMatch(/warranty|Parts too|Same question/u);
  });

  it('checks the live thread for older cases and keeps a replacement channel out of the original case', async () => {
    const w = setup();
    await w.comments.sweep();
    w.tube.comment('Ugx1', ANA, NOW + MINUTE, 'Open on Sunday?');
    w.at(NOW + 5 * MINUTE);
    await w.comments.sweep();
    const held = w.caseOf('Ugx1')!;
    if (held.life.playbook !== 'comment') throw new Error('Expected a comment case');
    const { youtube_channel_id, ...legacy } = held.life;
    expect(youtube_channel_id).toBe(CHANNEL);
    const reviewed = (await w.store.reviewedComment(held.case_id, 'Ugx1'))!;
    expect(await w.comments.mayReply(held.dish_id, legacy, reviewed)).toBe(true);
    expect(await w.comments.mayReply(held.dish_id, { ...legacy, video_id: 'another-video' }, reviewed)).toBe(false);
    expect(await w.comments.mayReply(held.dish_id, { ...legacy, thread_id: 'removed' }, reviewed)).toBe(false);

    // The same connection name can now authenticate a different channel. Public id lookups still
    // return the old channel's thread, so checking only whether the thread exists is insufficient.
    w.tube.channels = [{ id: 'UCsecond000000000000000' }];
    expect(await w.comments.mayReply(held.dish_id, legacy, reviewed)).toBe(false);
    expect(await w.comments.mayReply(held.dish_id, held.life, reviewed)).toBe(false);
    w.tube.reply('Ugx1', 'r1', BEN, NOW + 6 * MINUTE, 'Saturday too?');
    w.at(NOW + 10 * MINUTE);
    await w.comments.sweep();
    expect(await w.waiting('Ugx1')).toEqual(['Ana: Open on Sunday?']);

    w.tube.channels = [{ id: CHANNEL }];
    await w.comments.sweep();
    expect(await w.waiting('Ugx1')).toEqual(['Ana: Open on Sunday?', 'Ben: Saturday too?']);
    expect(await w.comments.mayReply(held.dish_id, held.life, reviewed)).toBe(true);
  });

  it('opens none for a thread only the channel posted in, and none for a mail automation', async () => {
    const w = setup();
    w.tube.comment('Ugx1', OWNER, NOW + MINUTE, 'New video tomorrow!');
    w.at(NOW + 5 * MINUTE);
    await w.comments.sweep();
    expect(w.caseOf('Ugx1')).toBeNull();
    // A commenter answers the channel's own comment: the thread opens a case on them.
    w.tube.reply('Ugx1', 'r1', BEN, NOW + 6 * MINUTE, 'Can\'t wait');
    w.at(NOW + 10 * MINUTE);
    await w.comments.sweep();
    expect(w.caseOf('Ugx1')?.life).toMatchObject({ author: { name: 'Ben' } });
    expect(await w.waiting('Ugx1')).toEqual(['Ben: Can\'t wait']);
    expect(w.store.openCommentCases('dsh_desk')).toEqual([]);
  });

  it('reads a thread with more replies than a list holds whole, by its top comment, page by page', async () => {
    const w = setup({ page: 4 });
    await w.comments.sweep();
    w.tube.comment('Ugx1', ANA, NOW + MINUTE);
    for (let n = 1; n <= 9; n += 1) w.tube.reply('Ugx1', `r${String(n)}`, BEN, NOW + MINUTE + n * 1000);
    w.at(NOW + 5 * MINUTE);
    await w.comments.sweep();
    expect(await w.waiting('Ugx1')).toHaveLength(10);
    expect(w.tube.calls.filter((call) => call.op === 'replies').map((call) => call.args.page_token ?? 'first'))
      .toEqual(['first', '4', '8']);
  });

  it('does not approve an edit hidden beyond the case text limit', async () => {
    const w = setup();
    await w.comments.sweep();
    const question = 'a'.repeat(COMMENT_TEXT_MAX);
    w.tube.comment('Ugx1', ANA, NOW + MINUTE, question);
    w.at(NOW + 5 * MINUTE);
    await w.comments.sweep();
    const held = w.caseOf('Ugx1')!;
    if (held.life.playbook !== 'comment') throw new Error('Expected a comment case');
    const reviewed = (await w.store.reviewedComment(held.case_id, 'Ugx1'))!;
    expect(await w.comments.mayReply(held.dish_id, held.life, reviewed)).toBe(true);
    w.tube.comment('Ugx1', ANA, NOW + MINUTE, question + ' additional words');
    expect(await w.comments.mayReply(held.dish_id, held.life, reviewed)).toBe(false);
  });

  it('requires the exact nested question even when the thread preview omits it', async () => {
    const w = setup();
    await w.comments.sweep();
    w.tube.comment('Ugx1', ANA, NOW + MINUTE);
    for (let n = 1; n <= 6; n += 1) w.tube.reply('Ugx1', `r${n}`, BEN, NOW + MINUTE + n * 1000);
    w.at(NOW + 5 * MINUTE);
    await w.comments.sweep();
    const held = w.caseOf('Ugx1')!;
    if (held.life.playbook !== 'comment') throw new Error('Expected a comment case');
    const reviewed = (await w.store.reviewedComment(held.case_id, 'Ugx1.r6'))!;
    expect(await w.comments.mayReply(held.dish_id, held.life, reviewed)).toBe(true);
    // Same live parent, but the question was removed, then comes back with different words.
    w.tube.comment('Ugx1', ANA, NOW + MINUTE);
    expect(await w.comments.mayReply(held.dish_id, held.life, reviewed)).toBe(false);
    w.tube.reply('Ugx1', 'r6', BEN, reviewed.published_at, 'A different question');
    expect(await w.comments.mayReply(held.dish_id, held.life, reviewed)).toBe(false);
  });

  it('reads each open case\'s thread again by id, for a reply the newest threads do not bring up', async () => {
    // One thread a page, one page a sweep: the newest thread alone is listed.
    const w = setup({ page: 1, limits: { pages_per_sweep: 1 } });
    await w.comments.sweep();
    w.tube.comment('Ugx1', ANA, NOW + MINUTE);
    w.at(NOW + 5 * MINUTE);
    await w.comments.sweep();
    // Newer threads come first; an old thread's new reply is read by its id.
    w.at(NOW + 2 * DAY);
    w.tube.comment('Ugx2', BEN, NOW + 2 * DAY - MINUTE);
    w.tube.reply('Ugx1', 'r1', ANA, NOW + 2 * DAY - 30_000, 'Still waiting');
    await w.comments.sweep();
    expect(w.tube.calls.filter((call) => call.op === 'threadsById').at(-1)?.args.ids).toEqual(['Ugx1']);
    expect((await w.waiting('Ugx1'))?.at(-1)).toBe('Ana: Still waiting');
  });

  it('reads pages of threads until one holds nothing new, and no further than one sweep reads', async () => {
    const w = setup({ page: 2, limits: { pages_per_sweep: 3 } });
    // The first sweep starts it: nothing before it is news.
    await w.comments.sweep();
    for (let n = 1; n <= 8; n += 1) w.tube.comment(`Ugx${String(n)}`, BEN, NOW + n * MINUTE);
    w.at(NOW + 9 * MINUTE);
    await w.comments.sweep();
    // Three pages of two, newest first; the oldest past them are not read, and the log says so.
    expect(w.tube.calls.filter((call) => call.op === 'threads').slice(1).map((call) => call.args.page_token ?? 'first'))
      .toEqual(['first', '2', '4']);
    expect(w.store.openCommentCases('dsh_channel').map((held) => (held.life.playbook === 'comment' ? held.life.thread_id : '')).sort())
      .toEqual(['Ugx3', 'Ugx4', 'Ugx5', 'Ugx6', 'Ugx7', 'Ugx8']);
    expect(w.logs.filter((log) => log.message.startsWith('ai automation: more comments were posted'))).toHaveLength(1);
    // Read again within the window it reads back over, the same pages are read; once the window is past every thread,
    // a page with nothing new ends the read.
    w.at(NOW + 9 * MINUTE + COMMENT_READ_OVERLAP_MS + 5 * MINUTE);
    await w.comments.sweep();
    w.at(NOW + 9 * MINUTE + COMMENT_READ_OVERLAP_MS + 10 * MINUTE);
    const before = w.tube.calls.length;
    await w.comments.sweep();
    expect(w.tube.calls.slice(before).filter((call) => call.op === 'threads')).toHaveLength(1);
    expect(w.logs.filter((log) => log.message.startsWith('ai automation: more comments were posted'))).toHaveLength(2);
  });

  it('reads nothing, saying why once, when the pack is not installed, no channel or connection is set up, two automations '
    + 'share one, or it is paused', async () => {
    const said = async (opts: Parameters<typeof setup>[0]) => {
      const w = setup(opts);
      w.tube.comment('Ugx1', ANA, NOW + MINUTE);
      w.at(NOW + 5 * MINUTE);
      await w.comments.sweep();
      await w.comments.sweep();
      expect(w.caseOf('Ugx1')).toBeNull();
      return w.logs.filter((log) => log.message.includes('are not read')).map((log) => log.detail?.why);
    };
    expect(await said({ installed: false })).toEqual(['YouTube\'s pack is not installed, or a version that reads no comments']);
    expect(await said({ connection: undefined })).toEqual(['no YouTube connection is set up, or several and none named']);
    expect(await said({ slot: 'youtube', setUp: [], dishes: [{ dish_id: 'dsh_channel', recipe_id: 'answer-comments',
      ai_automation: SETTINGS, connections: { youtube: 'old-channel' } }] }))
      .toEqual(['the YouTube connection its dish names is not set up']);
    expect(await said({ dishes: [
      { dish_id: 'dsh_a', recipe_id: 'answer-comments', ai_automation: SETTINGS },
      { dish_id: 'dsh_b', recipe_id: 'answer-comments', ai_automation: SETTINGS },
    ] })).toEqual(['another automation works the same channel\'s comments: left to you',
      'another automation works the same channel\'s comments: left to you']);
    expect(await said({ dishes: [{ dish_id: 'dsh_channel', recipe_id: 'answer-comments', ai_automation: { ...SETTINGS, paused: true } }] }))
      .toEqual(['it is paused']);
    const w = setup();
    w.paused = true;
    w.tube.comment('Ugx1', ANA, NOW + MINUTE);
    await w.comments.sweep();
    expect(w.tube.calls).toEqual([]);
  });

  it('reports the same connection and conflicts to the owner without starting a read', () => {
    const w = setup({ slot: 'google', setUp: ['primary'], connection: 'primary' });
    w.dishes.push({ dish_id: 'other', recipe_id: 'answer-comments', connections: { google: 'primary' }, ai_automation: SETTINGS });
    expect(w.comments.channelFor('dsh_channel')).toEqual({ connection: 'primary', shared: ['other'] });
    w.dishes[2] = { ...w.dishes[2]!, ai_automation: { ...SETTINGS, paused: true } };
    expect(w.comments.channelFor('dsh_channel')).toEqual({ connection: 'primary', shared: [] });
    w.dishes[1] = { ...w.dishes[1]!, connections: { google: 'old' } };
    expect(w.comments.channelFor('dsh_channel')).toEqual({ none: 'gone' });
    expect(w.tube.calls).toEqual([]);
    expect(w.store.commentReadsOf('dsh_channel', 'primary')).toBeNull();
    expect(setup({ installed: false }).comments.channelFor('dsh_channel')).toEqual({ none: 'not_installed' });
  });

  it('reads none for an account with no channel, or several; and a failed read keeps its window for the next sweep', async () => {
    const w = setup();
    w.tube.channels = [];
    await w.comments.sweep();
    expect(w.comments.channelFor('dsh_channel')).toMatchObject({ failed: 'none' });
    w.tube.channels = [{ id: CHANNEL }, { id: 'UCsecond000000000000000' }];
    await w.comments.sweep();
    expect(w.logs.filter((log) => log.message.includes('are not read')).map((log) => log.detail?.why)).toEqual([
      'the channel could not be read: the account it signs in with has no YouTube channel',
      'the channel could not be read: the account it signs in with owns several YouTube channels',
    ]);
    expect(w.comments.channelFor('dsh_channel')).toMatchObject({ failed: 'several' });
    // Its first read starts it, then YouTube fails: the window it would have read is read at the next sweep.
    w.tube.channels = [{ id: CHANNEL }];
    w.at(NOW - MINUTE);
    await w.comments.sweep();
    w.tube.comment('Ugx1', ANA, NOW + MINUTE);
    w.tube.fails = 'YouTube said 500';
    w.at(NOW + 5 * MINUTE);
    await w.comments.sweep();
    expect(w.store.commentReadsOf('dsh_channel', 'youtube')).toEqual({ since: NOW - MINUTE, read_to: NOW - MINUTE });
    expect(w.comments.channelFor('dsh_channel')).toMatchObject({ failed: 'read' });
    w.tube.fails = undefined;
    w.at(NOW + 10 * MINUTE);
    await w.comments.sweep();
    expect(w.comments.channelFor('dsh_channel')).toEqual({ connection: 'youtube', shared: [], read_to: NOW + 10 * MINUTE });
    expect(await w.waiting('Ugx1')).toEqual(['Ana: comment Ugx1']);
  });

  it('works what its cases keep after each read of its channel, read or not, its pack installed or not', async () => {
    const w = setup();
    await w.comments.sweep();
    w.tube.fails = 'YouTube said 500';
    await w.comments.sweep();
    expect(w.worked).toEqual(['dsh_channel', 'dsh_channel']);
    const none = setup({ installed: false });
    await none.comments.sweep();
    expect(none.worked).toEqual(['dsh_channel']);
    const paused = setup();
    paused.paused = true;
    await paused.comments.sweep();
    expect(paused.worked).toEqual([]);
  });

  it('runs one sweep at a time, whoever asks', async () => {
    const w = setup();
    await w.comments.sweep();
    w.tube.comment('Ugx1', ANA, NOW + MINUTE);
    w.at(NOW + 5 * MINUTE);
    await Promise.all([w.comments.sweep(), w.comments.sweep()]);
    expect(await w.waiting('Ugx1')).toEqual(['Ana: comment Ugx1']);
    expect(w.tube.calls.filter((call) => call.op === 'channels')).toHaveLength(3);
  });

  // Under a cheesecake video, "Can I freeze it?" got a yes, though the owner's notes say never to freeze that one.
  it('reads the title of each open case\'s video once, for every case under it', async () => {
    const w = setup();
    await w.comments.sweep();
    w.tube.titles.set('vid_cake', 'Basque cheesecake,\n step by step ').set('vid_loaf', 'A loaf in an hour');
    w.tube.comment('Ugx1', ANA, NOW + MINUTE, 'Can I freeze it?', 'vid_cake');
    w.tube.comment('Ugx2', BEN, NOW + 2 * MINUTE, 'Which tin?', 'vid_cake');
    w.tube.comment('Ugx3', BEN, NOW + 3 * MINUTE, 'And this one?', 'vid_loaf');
    for (const later of [5, 10]) {
      w.at(NOW + later * MINUTE);
      await w.comments.sweep();
    }
    expect(['Ugx1', 'Ugx2', 'Ugx3'].map((id) => w.caseOf(id)!.life)).toMatchObject([
      { video_title: 'Basque cheesecake, step by step' }, { video_title: 'Basque cheesecake, step by step' }, { video_title: 'A loaf in an hour' },
    ]);
    const asked = w.tube.calls.filter((call) => call.op === 'videos').map((call) => [...call.args.ids as string[]].sort());
    expect(asked).toEqual([['vid_cake', 'vid_loaf']]);
  });

  it('a title it cannot read holds nothing up: a failed read is tried again, a video without one asked for once', async () => {
    const w = setup();
    await w.comments.sweep();
    w.tube.comment('Ugx1', ANA, NOW + MINUTE, 'Can I freeze it?');
    w.tube.videosFail = 'quota';
    w.at(NOW + 5 * MINUTE);
    await w.comments.sweep();
    expect(await w.waiting('Ugx1')).toEqual(['Ana: Can I freeze it?']);
    expect(w.logs.at(-1)).toMatchObject({ message: 'ai automation: the title of a video was not read', detail: { error: 'quota' } });
    // How far it read moved on all the same.
    expect(w.store.commentReadsOf('dsh_channel', 'youtube')).toMatchObject({ read_to: NOW + 5 * MINUTE });
    w.tube.videosFail = undefined;
    for (const later of [10, 15]) {
      w.at(NOW + later * MINUTE);
      await w.comments.sweep();
    }
    expect(w.tube.calls.filter((call) => call.op === 'videos')).toHaveLength(2);
    expect(w.caseOf('Ugx1')!.life).not.toHaveProperty('video_title');

    const older = setup({ older_pack: true });
    await older.comments.sweep();
    older.tube.comment('Ugx1', ANA, NOW + MINUTE, 'Can I freeze it?');
    older.at(NOW + 5 * MINUTE);
    await older.comments.sweep();
    expect(await older.waiting('Ugx1')).toEqual(['Ana: Can I freeze it?']);
  });

  it('keeps its window when a thread could not be taken, and takes it at the next sweep', async () => {
    const w = setup();
    await w.comments.sweep();
    w.tube.comment('Ugx1', ANA, NOW + MINUTE);
    for (let n = 1; n <= 6; n += 1) w.tube.reply('Ugx1', `r${String(n)}`, BEN, NOW + MINUTE + n * 1000);
    w.tube.repliesFail = 'YouTube said 503';
    w.at(NOW + 5 * MINUTE);
    await w.comments.sweep();
    expect(w.store.commentReadsOf('dsh_channel', 'youtube')).toEqual({ since: NOW, read_to: NOW });
    expect(w.logs.map((log) => log.message)).toContain('ai automation: a comment thread was not taken');
    w.tube.repliesFail = undefined;
    w.at(NOW + 10 * MINUTE);
    await w.comments.sweep();
    expect(await w.waiting('Ugx1')).toHaveLength(7);
    expect(w.store.commentReadsOf('dsh_channel', 'youtube')).toEqual({ since: NOW, read_to: NOW + 10 * MINUTE });
  });

  it('takes nothing into a case that moved while its comments were sealed, and writes none of its life over', async () => {
    const w = setup();
    await w.comments.sweep();
    w.tube.comment('Ugx1', ANA, NOW + MINUTE);
    w.at(NOW + 5 * MINUTE);
    await w.comments.sweep();
    const held = w.caseOf('Ugx1')!;
    w.tube.reply('Ugx1', 'r1', BEN, NOW + 6 * MINUTE, 'And parts?');
    const read = youtubeThreadOf(youtubeListPage(await w.tube.api.threadsById('youtube', ['Ugx1']))!.items[0])!.read;
    // The sweep's take seals first; a step lands before it writes.
    const taking = w.store.takeCommentThread(held.case_id, read, CHANNEL);
    w.store.step(held.case_id, { kind: 'reply_sent', at: NOW + 7 * MINUTE, by: 'owner', offers_fix: false });
    expect(await taking).toEqual([]);
    expect(w.caseOf('Ugx1')!.life).toMatchObject({ state: 'answered', quiet_since: NOW + 7 * MINUTE });
    expect(await w.waiting('Ugx1')).toEqual(['Ana: comment Ugx1']);
    // The next read takes it.
    expect((await w.store.takeCommentThread(held.case_id, read, CHANNEL)).map((one) => one.by)).toEqual(['commenter']);
    expect(await w.waiting('Ugx1')).toEqual(['Ana: comment Ugx1', 'Ben: And parts?']);
  });

  it('forgets how far it read and what it kept with its dish', async () => {
    const w = setup();
    await w.comments.sweep();
    w.tube.comment('Ugx1', ANA, NOW + MINUTE);
    w.at(NOW + 5 * MINUTE);
    await w.comments.sweep();
    w.store.forgetDish('dsh_channel');
    expect(w.store.commentReadsOf('dsh_channel', 'youtube')).toBeNull();
    expect(w.db.prepare('SELECT count(*) AS n FROM ai_automation_comments').get()).toEqual({ n: 0 });
    expect(w.caseOf('Ugx1')).toBeNull();
  });
});
