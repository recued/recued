/** D-410 12g. Use the real encrypted comment store across page retries, switch-overs and process restarts. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAiAutomationStore } from '../ai-automation/ai-automation-store.js';
import { createDiscordComments } from '../ai-automation/discord-comments.js';
import { ensureChatSchema } from '../storage/chat-store.js';
import { createPreapprovalCodec } from '../storage/preapproval-codec.js';

const since = 1797031900000;
const id = (n: number) => ((BigInt(since - 1420070400000 + 1) << 22n) + BigInt(n)).toString();
const channel_id = id(1000);
const guild_id = id(1001);
const bot_id = id(1002);
const author = { id: id(1003), username: 'Sample' };
const message = (n: number) => ({ id: id(n), channel_id, author, type: 0, content: 'Question ' + n });
const reviewed = (n: number) => ({
  comment_id: id(n), text: message(n).content, published_at: since + 1, author: { name: author.username, channel_id: author.id },
});
const dish = () => ({
  dish_id: 'bakery', recipe_id: 'discord', config_overlay: { channel_id }, connections: { bot: 'bakery-bot' },
  enabled: true, ai_automation: { grid: { preset: 'balanced' }, switched_over: true, paused: false,
    discord_channel_id: channel_id, discord_since: since },
});

let db: Database.Database;
afterEach(() => db.close());

const setup = () => {
  db = new Database(':memory:');
  ensureChatSchema(db);
  const now = () => since + 10_000;
  const state = { paused: false, locked: false };
  const store = createAiAutomationStore(db, createPreapprovalCodec(() => state.locked ? null : new Uint8Array(32).fill(7)), now);
  const owner = dish();
  const dishes = [owner];
  const reads = {
    bot: vi.fn(async (_connection: string) => ({ id: bot_id, bot: true })),
    channel: vi.fn(async () => ({ id: channel_id, guild_id, type: 0 })),
    message: vi.fn(async (_connection: string, _channel: string, _id: string) => message(1)),
    messages: vi.fn(async (_connection: string, _channel: string, _after: string): Promise<unknown[]> => []),
  };
  const work = vi.fn(async () => {});
  const restart = () => createDiscordComments({
    dishes: () => dishes, worksOf: () => 'discord', reads: () => reads, defaultConnection: () => 'other',
    connectionSlot: () => 'bot', store, work, now, isPaused: () => state.paused,
  });
  return { ...restart(), restart, state, store, work, owner, dishes, reads };
};

describe('Discord channel consent and message history', () => {
  it('checks the grant, both pauses and competing bots before it reads, then checks the bot and channel type', async () => {
    const { sweep, channelFor, state, owner, dishes, reads, mayReply } = setup();
    const target = { bot_id, channel_id, guild_id };
    owner.ai_automation.switched_over = false;
    await sweep();
    owner.ai_automation.switched_over = true;
    owner.ai_automation.paused = true;
    await sweep();
    owner.ai_automation.paused = false;
    state.paused = true;
    await sweep();
    state.paused = false;
    dishes.push({ ...dish(), dish_id: 'another', connections: { bot: 'another-bot' } });
    expect(channelFor('bakery')).toMatchObject({ shared: ['another'] });
    await sweep();
    expect(await mayReply('bakery', 'bakery-bot', target, reviewed(1))).toBe(false);
    expect(reads.bot).not.toHaveBeenCalled();
    dishes.pop();
    reads.channel.mockResolvedValueOnce({ id: channel_id, guild_id, type: 1 });
    await sweep();
    expect(channelFor('bakery')).toMatchObject({ failed: 'access' });
    expect(reads.messages).not.toHaveBeenCalled();
    reads.bot.mockResolvedValueOnce({ id: id(994), bot: true });
    expect(await mayReply('bakery', 'bakery-bot', target, reviewed(1))).toBe(false);
    expect(await mayReply('bakery', 'bakery-bot', target, reviewed(1))).toBe(true);
    reads.message.mockResolvedValueOnce({ ...message(1), author: { ...author, id: id(993) } });
    expect(await mayReply('bakery', 'bakery-bot', target, reviewed(1))).toBe(false);
  });

  it('does not accept a page after switch-off and excludes messages from the gap on reauthorization', async () => {
    const { sweep, store, owner, reads, work } = setup();
    reads.messages.mockImplementationOnce(async () => {
      owner.ai_automation.switched_over = false;
      return [message(1)];
    });
    await sweep();
    expect(store.openCommentCases('bakery')).toEqual([]);
    expect(work).not.toHaveBeenCalled();
    owner.ai_automation.switched_over = true;
    owner.ai_automation.discord_since = since + 5;
    reads.messages.mockResolvedValueOnce([message(1), { ...message(2), id: id(6 * 2 ** 22) }]);
    await sweep();
    expect(store.openCommentCases('bakery').map(c => c.life)).toMatchObject([{ thread_id: id(6 * 2 ** 22) }]);
  });

  it('retries the bot reply after unlock and keeps a follow-up quoting it in the same case', async () => {
    const { sweep, channelFor, restart, state, store, reads } = setup();
    reads.messages.mockResolvedValueOnce([message(1)]);
    await sweep();
    const { case_id } = store.openCommentCases('bakery')[0]!;
    store.doneComment(case_id, id(1));
    state.locked = true;
    store.keepPostedReply(case_id, id(1), id(2), 'Open on Sundays.', since + 1);
    const reply = { ...message(2), type: 19, author: { id: bot_id, username: 'Bakery', bot: true },
      content: 'Open on Sundays.', message_reference: { message_id: id(1), channel_id } };
    const followUp = { ...message(3), type: 19, message_reference: { message_id: id(2), channel_id } };
    reads.messages.mockResolvedValue([followUp, reply]);
    await sweep();
    expect(channelFor('bakery')).toMatchObject({ failed: 'read' });
    state.locked = false;
    await restart().sweep();
    expect(reads.messages).toHaveBeenLastCalledWith('bakery-bot', channel_id, id(1));
    expect(store.openCommentCases('bakery')).toHaveLength(1);
    const thread = await store.commentThreadOf(case_id);
    expect(thread.map(one => one.text)).toEqual(['Question 1', 'Open on Sundays.', 'Question 3']);
    expect(thread.filter(one => one.unanswered).map(one => one.comment_id)).toEqual([id(3)]);
    expect(await store.waitingComments(case_id)).toMatchObject([{ by: 'commenter', comment: { comment_id: id(3) } }]);
  });

  it('resumes at the exact snowflake after a failed second page, and stitches only same-channel replies', async () => {
    const { sweep, restart, reads, store, channelFor, owner } = setup();
    const reference = { channel_id, message_id: id(1) };
    const reply = { ...message(2), type: 19, message_reference: reference };
    const ignored = Array.from({ length: 98 }, (_, i) => ({ ...message(i + 3), author: { ...author, bot: true } }));
    reads.messages.mockResolvedValueOnce([...ignored.reverse(), reply, message(1)])
      .mockResolvedValueOnce([{ ...message(101), channel_id: id(1234) }]);
    await sweep();
    expect(channelFor('bakery')).toMatchObject({ failed: 'read' });
    const root = store.openCommentCases('bakery');
    expect(root).toHaveLength(1);
    expect(await store.commentThreadOf(root[0]!.case_id)).toMatchObject([{ text: 'Question 1' }, { text: 'Question 2' }]);
    reads.messages.mockResolvedValueOnce([
      { ...message(105), type: 19, message_reference: { ...reference, channel_id: id(1234) }, referenced_message: message(99) },
      { ...message(104), webhook_id: id(1235) }, { ...message(103), type: 19,
        message_reference: reference, author: { ...author, id: bot_id, bot: true } },
      { ...message(102), type: 19, message_reference: { ...reference, message_id: id(2) } },
      { ...message(101), content: '' }, reply,
    ]);
    const next = restart();
    await next.sweep();
    expect(reads.messages).toHaveBeenLastCalledWith('bakery-bot', channel_id, id(100));
    expect(next.channelFor('bakery')).toMatchObject({ failed: 'content' });
    expect(await store.commentThreadOf(root[0]!.case_id)).toMatchObject([
      { text: 'Question 1' }, { text: 'Question 2' }, { text: 'Question 102' },
    ]);
    const other = store.openCommentCases('bakery').filter(c => c.case_id !== root[0]!.case_id);
    expect(other).toHaveLength(1);
    expect(await store.commentThreadOf(other[0]!.case_id)).toMatchObject([{ text: 'Question 105' }]);
    // Changing connections on the same channel cannot replay the messages already seen, or redirect an old reply.
    owner.connections.bot = 'replacement-bot';
    await next.sweep();
    expect(reads.messages).toHaveBeenLastCalledWith('replacement-bot', channel_id, id(105));
    expect(await next.mayReply('bakery', 'bakery-bot', { bot_id, channel_id, guild_id }, reviewed(105))).toBe(false);
  });
});
