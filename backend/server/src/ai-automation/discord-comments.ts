/** D-410 §12g. Read the single Discord channel confirmed at switch-over. This never subscribes to
 *  Gateway events or imports the owner's messenger conversations. */
import {
  COMMENT_TEXT_MAX, isDiscordSnowflake, switchedOverAiAutomation,
  type AiAutomationCommentChannel, type AiAutomationWorks, type CommentRead, type DiscordCommentChannel,
} from '@recued/contracts';
import type { AiAutomationCase, AiAutomationStore } from './ai-automation-store.js';
import type { AiAutomationCommentWork } from './comment-work.js';
import { AI_AUTOMATION_COMMENT_READ_SOURCE, sameReviewedComment, type CommentDish, type createYouTubeCommentReads } from './comments.js';

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const body = (answer: unknown): unknown => record(answer) && 'result' in answer ? answer.result : answer;
const PAGE = 100;
const PAGES = 20;
const DISCORD_EPOCH = 1420070400000;

// The final snowflake of the millisecond when this automation started reading. Keep all 64 bits.
const afterStart = (since: number): string => (((BigInt(since) - BigInt(DISCORD_EPOCH) + 1n) << 22n) - 1n).toString();
const postedAt = (id: string): number => Number(BigInt(id) >> 22n) + DISCORD_EPOCH;

export const createDiscordCommentReads = (deps: Parameters<typeof createYouTubeCommentReads>[0]) => () => {
  const operations = deps.manifestOf('discord')?.operations;
  if (!['user.current', 'channel.read', 'channel.message.search', 'channel.message.read', 'channel.message.send'].every(key => operations?.[key])) return undefined;
  const read = (connection: string, operation_key: string, args: Record<string, unknown>) =>
    deps.readRecord({ ingredient_id: 'discord', operation_key, connection, args, source: AI_AUTOMATION_COMMENT_READ_SOURCE }).then(body);
  return {
    bot: (connection: string) => read(connection, 'user.current', {}),
    channel: (connection: string, channel_id: string) => read(connection, 'channel.read', { channel_id }),
    message: (connection: string, channel_id: string, message_id: string) =>
      read(connection, 'channel.message.read', { channel_id, message_id }),
    messages: (connection: string, channel_id: string, after: string) =>
      read(connection, 'channel.message.search', { channel_id, 'query.after': after, 'query.limit': PAGE }),
  };
};

type Reads = NonNullable<ReturnType<ReturnType<typeof createDiscordCommentReads>>>;
export interface DiscordCommentInputs {
  readonly reads: () => Reads | undefined;
  readonly defaultConnection: () => string | undefined;
  readonly connectionSlot: () => string;
}
interface Dish extends CommentDish {
  readonly config_overlay?: Readonly<Record<string, unknown>>;
}
interface Deps extends DiscordCommentInputs {
  readonly dishes: () => readonly Dish[];
  readonly worksOf: (recipe_id: string) => AiAutomationWorks | undefined;
  readonly isSetUp?: (connection: string) => boolean;
  readonly store: Pick<AiAutomationStore, 'commentReadsOf' | 'startDiscordRead' | 'discordAfter' | 'noteDiscordRead'
    | 'discordMessageCase' | 'openCommentCase' | 'takeCommentThread' | 'caseById'>;
  readonly isPaused: () => boolean;
  readonly work: AiAutomationCommentWork['work'];
  readonly now?: () => number;
  readonly log?: (message: string, detail: Record<string, unknown>) => void;
}

type Failure = 'access' | 'content' | 'read';
class ChannelError extends Error {
  constructor(readonly why: Failure) { super(why); }
}

const channelOf = async (reads: Reads, connection: string, channel_id: string): Promise<DiscordCommentChannel> => {
  const bot = await reads.bot(connection);
  if (!record(bot) || bot.bot !== true || !isDiscordSnowflake(bot.id)) throw new ChannelError('access');
  const channel = await reads.channel(connection, channel_id);
  // Guild text, announcements or a public thread expressly named by its own id. Never DMs, categories or child channels.
  if (!record(channel) || channel.id !== channel_id || !isDiscordSnowflake(channel.guild_id)
    || typeof channel.type !== 'number' || ![0, 5, 10, 11].includes(channel.type)) throw new ChannelError('access');
  return { channel_id, guild_id: channel.guild_id, bot_id: bot.id };
};

interface Message {
  readonly comment: CommentRead;
  readonly reply_to?: string;
}

/** Read the message's text only. The nested referenced message, embeds, attachments and mention lists are outside
 *  the channel's intake. A reply to a message we didn't read starts a fresh case. */
const messageOf = (raw: Record<string, unknown>, id: string, channel: DiscordCommentChannel): Message | undefined => {
  if (raw.channel_id !== channel.channel_id || (raw.guild_id !== undefined && raw.guild_id !== channel.guild_id)
    || raw.webhook_id !== undefined || (raw.type !== 0 && raw.type !== 19)) return undefined;
  const author = raw.author;
  if (!record(author) || !isDiscordSnowflake(author.id) || (author.bot === true && author.id !== channel.bot_id)
    || author.system === true) return undefined;
  if (typeof raw.content !== 'string' || !raw.content.trim()) return undefined;
  const name = (typeof author.global_name === 'string' ? author.global_name : typeof author.username === 'string' ? author.username : '')
    .replace(/[\u0000-\u001f\u007f]/gu, ' ').trim().slice(0, 256) || 'Discord member';
  const ref = raw.message_reference;
  const reply_to = raw.type === 19 && record(ref) && ref.channel_id === channel.channel_id
    && (ref.guild_id === undefined || ref.guild_id === channel.guild_id) && (ref.type === undefined || ref.type === 0)
    && isDiscordSnowflake(ref.message_id) ? ref.message_id : undefined;
  return {
    comment: {
      comment_id: id, published_at: postedAt(id), author: { name, channel_id: author.id },
      text: raw.content.slice(0, COMMENT_TEXT_MAX),
    },
    ...(reply_to ? { reply_to } : {}),
  };
};

// The read position belongs to this dish and channel across connection changes. The case and
// every approval stay bound to the original connection, guild and bot.
const readKey = (channel_id: string) => `discord:${channel_id}`;
const working = (dish: Dish) => {
  const settings = switchedOverAiAutomation(dish);
  return dish.enabled !== false && settings && !settings.paused && isDiscordSnowflake(settings.discord_channel_id)
    && settings.discord_channel_id === dish.config_overlay?.channel_id ? settings : undefined;
};

export const createDiscordComments = (deps: Deps) => {
  const now = deps.now ?? Date.now;
  const failures = new Map<string, { key: string; why: Failure }>();
  const dishes = () => deps.dishes().filter(d => deps.worksOf(d.recipe_id) === 'discord');
  const connectionOf = (dish: Dish) => dish.connections?.[deps.connectionSlot()] ?? deps.defaultConnection();
  const channelFor = (dish_id: string): AiAutomationCommentChannel => {
    if (!deps.reads()) return { none: 'not_installed' };
    const all = dishes();
    const dish = all.find(d => d.dish_id === dish_id);
    if (!dish) return { none: 'gone' };
    const channel_id = dish.config_overlay?.channel_id;
    const settings = switchedOverAiAutomation(dish);
    if (!isDiscordSnowflake(channel_id) || settings?.discord_channel_id !== channel_id || settings.discord_since === undefined) {
      return { none: 'consent' };
    }
    const connection = connectionOf(dish);
    if (!connection) return { none: 'no_channel' };
    if (deps.isSetUp?.(connection) === false) return { none: 'gone' };
    // A Discord channel has one globally unique id even when two bots can see it.
    const shared = all.filter(d => d.dish_id !== dish_id && working(d)?.discord_channel_id === channel_id).map(d => d.dish_id);
    const key = readKey(channel_id);
    const last = deps.store.commentReadsOf(dish_id, key);
    const failed = failures.get(dish_id);
    return {
      connection, shared, ...(last ? { read_to: last.read_to } : {}),
      ...(failed?.key === key ? { failed: failed.why } : {}),
    };
  };

  const activeSince = (dish_id: string, connection: string, channel_id: string) => {
    if (deps.isPaused()) return undefined;
    const all = dishes();
    const dish = all.find(d => d.dish_id === dish_id);
    const settings = dish && working(dish);
    if (!dish || settings?.discord_channel_id !== channel_id || connectionOf(dish) !== connection
      || deps.isSetUp?.(connection) === false || all.some(d => d !== dish && working(d)?.discord_channel_id === channel_id)) return undefined;
    return settings.discord_since;
  };

  const take = async (dish_id: string, connection: string, channel: DiscordCommentChannel, since: number, message: Message) => {
    const { comment, reply_to } = message;
    if (comment.published_at <= since) return;
    const own = comment.author.channel_id === channel.bot_id;
    const find = (id: string) => deps.store.discordMessageCase(dish_id, connection, channel, id);
    const seen = find(comment.comment_id);
    // Another app can use this same bot. Only consume an echo we recorded at approval.
    if (own && !seen) return;
    if (seen && !own) return;
    let held = seen ?? (reply_to && postedAt(reply_to) > since ? find(reply_to) : null);
    if (!held) {
      // A human message quoting older history gets only its own words.
      const opened = await deps.store.openCommentCase({
        dish_id, connection, thread: { thread_id: comment.comment_id, discord: channel }, since, author: comment.author,
      });
      if (!opened) throw new ChannelError('read');
      held = opened.case;
    }
    if (held.dish_id !== dish_id || held.life.playbook !== 'comment' || held.life.discord?.bot_id !== channel.bot_id
      || held.life.discord.guild_id !== channel.guild_id || held.life.discord.channel_id !== channel.channel_id) return;
    await deps.store.takeCommentThread(held.case_id, {
      thread_id: held.life.thread_id, comments: [comment], can_reply: true,
    }, channel.bot_id);
    // The store rejects a read if a concurrent case step overtook sealing. Retry this page with the old cursor.
    if (!own && !find(comment.comment_id)) throw new ChannelError('read');
  };

  const readOne = async (dish: Dish, connection: string, channel_id: string, reads: Reads) => {
    const { dish_id } = dish;
    const key = readKey(channel_id);
    const since = working(dish)?.discord_since;
    const allowed = () => activeSince(dish_id, connection, channel_id) === since;
    if (since === undefined || !allowed()) return;
    deps.store.startDiscordRead(dish_id, key, since);
    const channel = await channelOf(reads, connection, channel_id);
    let after = deps.store.discordAfter(dish_id, key) ?? afterStart(since);
    let hidden = false;
    let visible = false;
    for (let page = 0; page < PAGES; page++) {
      if (!allowed()) return;
      const raw = await reads.messages(connection, channel_id, after);
      if (!Array.isArray(raw) || raw.length > PAGE) throw new ChannelError('read');
      const rows = raw.map(item => {
        if (!record(item) || !isDiscordSnowflake(item.id) || item.channel_id !== channel_id
          || (item.guild_id !== undefined && item.guild_id !== channel.guild_id)) throw new ChannelError('read');
        return { item, id: item.id };
      }).filter(one => BigInt(one.id) > BigInt(after)).sort((a, b) => a.id === b.id ? 0 : BigInt(a.id) < BigInt(b.id) ? -1 : 1);
      for (const { item, id } of rows) {
        const message = messageOf(item, id, channel);
        if (message) {
          if (!allowed()) return;
          if (message.comment.author.channel_id !== channel.bot_id) visible = true;
          await take(dish_id, connection, channel, since, message);
        } else if ((item.type === 0 || item.type === 19) && record(item.author) && !item.author.bot && !item.webhook_id
          && !item.content && !(Array.isArray(item.attachments) && item.attachments.length)) hidden = true;
        after = id;
      }
      if (!allowed()) return;
      deps.store.noteDiscordRead(dish_id, key, after, now());
      if (raw.length < PAGE || !rows.length) break;
    }
    if (hidden) failures.set(dish_id, { key, why: 'content' });
    else if (visible || failures.get(dish_id)?.why !== 'content') failures.delete(dish_id);
    const accepts = (held: AiAutomationCase) => held.life.playbook === 'comment' && held.life.connection === connection
      && held.life.discord?.channel_id === channel_id && held.life.discord.bot_id === channel.bot_id
      && held.life.discord.guild_id === channel.guild_id && postedAt(held.life.thread_id) > since && allowed();
    const current = dishes().find(d => d.dish_id === dish_id);
    const settings = current && working(current);
    if (settings && allowed()) await deps.work({ dish_id, recipe_id: dish.recipe_id, accepts }, settings);
  };

  const sweepOnce = async () => {
    if (deps.isPaused()) return;
    for (const dish of dishes()) {
      const settings = working(dish);
      const channel_id = settings?.discord_channel_id;
      if (!channel_id) continue;
      const { dish_id } = dish;
      let key = '';
      try {
        const choice = channelFor(dish_id);
        const reads = deps.reads();
        if (!('connection' in choice) || choice.shared.length || !reads) continue;
        key = readKey(channel_id);
        await readOne(dish, choice.connection, channel_id, reads);
      } catch (error) {
        const why = error instanceof ChannelError ? error.why : 'read';
        failures.set(dish_id, { key, why });
        deps.log?.('Could not check a Discord channel', { dish_id, why });
      }
    }
  };
  let running: Promise<void> | undefined;
  return {
    channelFor,
    sweep: () => running ??= sweepOnce().finally(() => { running = undefined; }),
    /** Re-read only the approved message in the authorized channel. Discord keeps its ID across edits. */
    mayReply: async (dish_id: string, connection: string, target: DiscordCommentChannel, reviewed: CommentRead) => {
      const reply_to = reviewed.comment_id;
      const reads = deps.reads();
      const since = activeSince(dish_id, connection, target.channel_id);
      if (!reads || since === undefined || !isDiscordSnowflake(reply_to) || postedAt(reply_to) <= since) return false;
      const current = await channelOf(reads, connection, target.channel_id);
      const allowed = () => activeSince(dish_id, connection, target.channel_id) === since;
      if (current.bot_id !== target.bot_id || current.guild_id !== target.guild_id || !allowed()) return false;
      const raw = await reads.message(connection, target.channel_id, reply_to);
      if (!record(raw) || raw.id !== reply_to || raw.content !== reviewed.text || !allowed()) return false;
      const message = messageOf(raw, reply_to, current);
      return !!message && sameReviewedComment(reviewed, message.comment);
    },
  };
};
