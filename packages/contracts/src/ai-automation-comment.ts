/** D-410 slice 12g, its first part — a comment on the owner's YouTube channel as an AI automation's case (§7.5, §12 slice
 *  12g; ruling 35).
 *
 *  A thread of comments under one of the owner's videos is one case, keyed by the channel's connection and the thread's
 *  id (`comment:<connection>:<thread_id>`). Its sender is the commenter whose comment opened it, by their channel, as
 *  YouTube names it: YouTube signs a commenter in, so who wrote is YouTube's word, not an address whose mail has to pass a
 *  check, and a commenter is no address, so no sender floor of an email's case reads them. Each comment is rated as an
 *  email is: a threat or a legal claim is Critical.
 *
 *  Its answer is a reply under the comment, which anyone can read: YouTube's `comment.reply` is declared a Reply whose
 *  counterparty is the public (`comment-op-terms.ts`), so inside an AI automation it asks the owner every time, whatever
 *  its cell, and their yes teaches nothing (ruling 35's "Asks every time"; `PUBLIC_REACH_WORDS`).
 *
 *  Nothing here reads YouTube: the server maps each thread a read returns to a {@link CommentThreadRead} (part 2). */
import { CONNECTION_NAME_REGEX } from './platform-record-id.js';

const PREFIX = 'comment:';

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/u;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** YouTube's reference gives no format for its ids (read 2026-12-13): an id is taken as letters, digits, `_`, `-` and `.`
 *  (a reply's id is its thread's, a dot, and its own), at most 128 characters. */
const YOUTUBE_ID = /^[A-Za-z0-9_.-]{1,128}$/u;
export const isYouTubeCommentId = (value: unknown): value is string => typeof value === 'string' && YOUTUBE_ID.test(value);
/** A channel's id: letters, digits, `_` and `-`, at most 64 characters (`UC` and 22 more, as YouTube gives them today). */
export const isYouTubeChannelId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/u.test(value);

/** Discord snowflakes stay strings on the wire and in storage. No signs, rounding or path fragments. */
export const isDiscordSnowflake = (id: unknown): id is string =>
  typeof id === 'string' && /^[1-9][0-9]{16,19}$/u.test(id) && BigInt(id) <= 18446744073709551615n;

export interface DiscordCommentChannel {
  readonly guild_id: string;
  readonly channel_id: string;
  readonly bot_id: string;
}
export const isDiscordCommentChannel = (value: unknown): value is DiscordCommentChannel =>
  isRecord(value) && isDiscordSnowflake(value.guild_id) && isDiscordSnowflake(value.channel_id) && isDiscordSnowflake(value.bot_id);

/** Discord puts user, role and channel IDs directly into message text. Show the owner the original and
 *  strip these tokens in both model inputs, including quoted messages in a case. */
export const discordTextForModel = (text: string): string =>
  text.replace(/<(@[!&]?|#)[0-9]+>/gu, (_, kind: string) =>
    kind === '#' ? 'a channel' : kind === '@&' ? 'a role' : 'a member');

export const DISCORD_REPLY_MAX_CHARS = 2000;
export const DISCORD_REPLY_TOO_LONG = 'Shorten the Discord reply to 2,000 characters or fewer.';

/** The case's key: the channel's connection, by its name (which holds no ':', `CONNECTION_NAME_REGEX`), and the thread's
 *  id, which is its top comment's. */
export const aiAutomationCommentCaseKey = (connection: string, thread_id: string, discord?: DiscordCommentChannel): string =>
  discord ? `${PREFIX}${connection}:discord:${discord.channel_id}:${thread_id}` : `${PREFIX}${connection}:${thread_id}`;

export const isAiAutomationCommentCaseKey = (key: string): boolean => key.startsWith(PREFIX);

/** The channel's connection and the thread a case's key names; null for any other key. */
export const aiAutomationCommentOf = (key: string): { readonly connection: string; readonly thread_id: string; readonly discord_channel_id?: string } | null => {
  if (!key.startsWith(PREFIX)) return null;
  const rest = key.slice(PREFIX.length);
  const at = rest.indexOf(':');
  if (at <= 0) return null;
  const connection = rest.slice(0, at);
  const thread_id = rest.slice(at + 1);
  if (thread_id.startsWith('discord:')) {
    const [, channel, id, ...extra] = thread_id.split(':');
    return CONNECTION_NAME_REGEX.test(connection) && isDiscordSnowflake(channel) && isDiscordSnowflake(id) && extra.length === 0
      ? { connection, thread_id: id, discord_channel_id: channel } : null;
  }
  return CONNECTION_NAME_REGEX.test(connection) && isYouTubeCommentId(thread_id) ? { connection, thread_id } : null;
};

/** A commenter, as YouTube names them: the name they show, and their channel where YouTube gives one ("if available"). */
export interface CommentAuthor {
  readonly name: string;
  readonly channel_id?: string;
}

/** The most a comment's text holds: YouTube refuses an edit past 10,000 characters. */
export const COMMENT_TEXT_MAX = 10_000;

export const commentAuthorOf = (value: unknown): CommentAuthor | null => {
  if (!isRecord(value) || Object.keys(value).some((key) => key !== 'name' && key !== 'channel_id')) return null;
  const { name, channel_id } = value;
  if (typeof name !== 'string' || name.trim() === '' || name.length > 256 || CONTROL.test(name)) return null;
  if (channel_id !== undefined && !isYouTubeChannelId(channel_id)) return null;
  return { name, ...(channel_id !== undefined ? { channel_id } : {}) };
};

/** One comment, as a read of its thread returns it: its text as its author wrote it (YouTube's `textOriginal`), and when
 *  it was posted. An edit keeps its time, so an edited comment is not news again. */
export interface CommentRead {
  readonly comment_id: string;
  readonly author: CommentAuthor;
  readonly text: string;
  readonly published_at: number;
}

/** The most of a video's title a comment's case keeps (YouTube's own most is 100 characters). */
export const COMMENT_VIDEO_TITLE_MAX = 200;

/** A video's title, on one line, as a comment's case keeps it; undefined when there is none. */
export const commentVideoTitleOf = (value: unknown): string | undefined => {
  // eslint-disable-next-line no-control-regex
  const title = typeof value === 'string' ? value.replace(/[\s\u0000-\u001f\u007f]+/gu, ' ').trim().slice(0, COMMENT_VIDEO_TITLE_MAX).trim() : '';
  return title === '' ? undefined : title;
};

/** What one read of a thread says: its top comment and its replies, and whether a reply can go under it (YouTube says
 *  so per viewer: `canReply`). A list of threads holds at most 5 of each one's replies, so the host reads a thread's
 *  replies whole before it steps its case (part 2). */
export interface CommentThreadRead {
  readonly thread_id: string;
  readonly video_id?: string;
  readonly comments: readonly CommentRead[];
  readonly can_reply: boolean;
}

const commentReadOf = (value: unknown): CommentRead | null => {
  if (!isRecord(value)) return null;
  const author = commentAuthorOf(value.author);
  const { comment_id, text, published_at } = value;
  return author !== null && isYouTubeCommentId(comment_id) && typeof text === 'string' && text.length <= COMMENT_TEXT_MAX
    && typeof published_at === 'number' && Number.isSafeInteger(published_at) && published_at > 0
    ? { comment_id, author, text, published_at } : null;
};

/** A thread's read, checked whole: its top comment is the thread's own (YouTube gives a thread its top comment's id), each
 *  comment has an id, an author and a time, and no id comes twice. Null for anything else. */
export const commentThreadReadOf = (value: unknown): CommentThreadRead | null => {
  if (!isRecord(value) || !isYouTubeCommentId(value.thread_id) || typeof value.can_reply !== 'boolean'
    || !Array.isArray(value.comments) || value.comments.length === 0) {
    return null;
  }
  if (value.video_id !== undefined && !isYouTubeCommentId(value.video_id)) return null;
  const comments = value.comments.map(commentReadOf);
  if (comments.some((comment) => comment === null)) return null;
  const read = comments as CommentRead[];
  if (read[0]!.comment_id !== value.thread_id || new Set(read.map((comment) => comment.comment_id)).size !== read.length) {
    return null;
  }
  return {
    thread_id: value.thread_id, ...(value.video_id !== undefined ? { video_id: value.video_id as string } : {}),
    comments: read, can_reply: value.can_reply,
  };
};

/** How far a case has read its thread: every comment posted up to `read_to`, those posted at exactly `read_to` by their
 *  ids (`read_edge`: YouTube gives a comment's time to the second, and two can share one), and the replies its own
 *  automation posted (`posted`), which a read returns as the channel's own and which are not the owner answering. */
export interface CommentReadMark {
  readonly read_to: number;
  readonly read_edge: readonly string[];
  readonly posted: readonly string[];
}

/** The most ids a mark keeps of the replies its automation posted: those a read has passed are dropped. */
export const COMMENT_POSTED_KEPT = 20;

/** What a read of a thread tells its case, oldest first: a commenter's comment, which its pass rates and its turn answers;
 *  or the channel's own reply, made at YouTube, which is the owner answering. */
export type CommentNews =
  | { readonly by: 'commenter'; readonly comment: CommentRead }
  | { readonly by: 'owner'; readonly comment_id: string; readonly at: number };

const unseen = (mark: CommentReadMark, comment: CommentRead): boolean =>
  comment.published_at > mark.read_to
  || (comment.published_at === mark.read_to && !mark.read_edge.includes(comment.comment_id));

/** What a read says that its case has not been told, and the mark that read leaves. A comment by the channel itself
 *  (`channel_id`, the owner's) is the owner answering, save one its automation posted; any other is a commenter's. Read
 *  twice, a thread tells nothing the second time. */
export const commentThreadNews = (
  mark: CommentReadMark, read: CommentThreadRead, channel_id: string,
): { readonly news: readonly CommentNews[]; readonly mark: CommentReadMark } => {
  const fresh = read.comments.filter((comment) => unseen(mark, comment))
    .sort((a, b) => a.published_at - b.published_at || (a.comment_id < b.comment_id ? -1 : a.comment_id > b.comment_id ? 1 : 0));
  if (fresh.length === 0) return { news: [], mark };
  const read_to = fresh[fresh.length - 1]!.published_at;
  const read_edge = [
    ...(read_to === mark.read_to ? mark.read_edge : []),
    ...fresh.filter((comment) => comment.published_at === read_to).map((comment) => comment.comment_id),
  ];
  const passed = new Set(fresh.map((comment) => comment.comment_id));
  const news: CommentNews[] = fresh.filter((comment) => !mark.posted.includes(comment.comment_id)).map((comment) =>
    comment.author.channel_id === channel_id
      ? { by: 'owner' as const, comment_id: comment.comment_id, at: comment.published_at }
      : { by: 'commenter' as const, comment });
  return { news, mark: { read_to, read_edge, posted: mark.posted.filter((id) => !passed.has(id)) } };
};

/** D-410 slice 12g, its second part — the title of the notice a comment's case sends the owner when it becomes Critical. */
export const AI_AUTOMATION_COMMENT_NOTICE_TITLE = 'AI automation: a comment needs you';

/** The most of a comment's words its notice quotes. */
export const AI_AUTOMATION_COMMENT_NOTICE_QUOTE = 280;

/** What a notice about a comment tells the owner of it: its words, and the video it stands under, by its title, where
 *  that was read ("Can I freeze it?" does not say what). */
export interface CommentNoticeOf {
  readonly text: string;
  readonly video_title?: string;
  readonly discord?: boolean;
}

const noticeWords = (text: string): string => {
  const words = text.replace(/\s+/gu, ' ').trim();
  return words.length > AI_AUTOMATION_COMMENT_NOTICE_QUOTE
    ? `${words.slice(0, AI_AUTOMATION_COMMENT_NOTICE_QUOTE - 1).trimEnd()}…` : words;
};

const whichComment = (of: CommentNoticeOf): string => of.discord ? 'A Discord message'
  : `A comment under your video${of.video_title === undefined ? '' : ` “${of.video_title}”`}`;

/** D-410 slice 12g, its second part — the notice a comment's case sends the owner once, when it becomes Critical: the
 *  comment's words (their first 280 characters, on one line) and why: its automation rated it Critical, or could not
 *  rate it, which is Critical (§2). */
export const aiAutomationCommentNotice = (input: CommentNoticeOf & { readonly unrated: boolean }): {
  readonly title: string; readonly text: string;
} => ({
  title: input.discord ? 'AI automation: a Discord message needs you' : AI_AUTOMATION_COMMENT_NOTICE_TITLE,
  text: `${whichComment(input)} needs you: “${noticeWords(input.text)}” ${input.unrated
    ? 'It could not be rated, so it is Critical.' : 'The automation rated it Critical.'}`,
});

/** 2026-12-24 — the notice for a comment that needs an answer and got none: its automation's turn is over, no reply was
 *  posted and none waits for the owner's yes (their notes do not say, most often). Before, only its Chat said so, and a
 *  question the notes do not answer was left alone without a word to the owner's phone. 2026-12-25 — `not_started`: its
 *  turn never began, so no chat says why. That stood in the server's log alone. */
export const aiAutomationCommentOpenNotice = (input: CommentNoticeOf & { readonly not_started?: boolean }): {
  readonly title: string; readonly text: string;
} => ({
  title: input.discord ? 'AI automation: a Discord message has no reply' : 'AI automation: a comment has no reply',
  text: `${whichComment(input)} has no reply: “${noticeWords(input.text)}” ${input.not_started === true
    ? 'Recued could not start work on it, so it is yours to answer.'
    : 'The automation wrote none, so it is yours to answer. Its chat says why.'}`,
});

/** 2026-12-24 — the title of a comment's case's Chat, in the owner's own words: their video's title, where it was read
 *  before the Chat was made. Never the commenter's name or words (ruling 35). Without it every such Chat had one name. */
export const aiAutomationCommentChatTitle = (of: { readonly video_title?: string; readonly discord?: unknown }): string =>
  of.discord !== undefined ? 'A message on Discord'
    : of.video_title === undefined ? 'A comment under your video' : `A comment under “${of.video_title}”`;

/** A mark as a case keeps it, read back; null when it is not one. */
export const commentReadMarkOf = (value: unknown): CommentReadMark | null => {
  if (!isRecord(value)) return null;
  const { read_to, read_edge, posted } = value;
  const ids = (list: unknown, most: number): list is string[] =>
    Array.isArray(list) && list.length <= most && list.every(isYouTubeCommentId);
  return typeof read_to === 'number' && Number.isSafeInteger(read_to) && read_to >= 0 && ids(read_edge, 100)
    && ids(posted, COMMENT_POSTED_KEPT) ? { read_to, read_edge, posted } : null;
};
