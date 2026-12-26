/** D-410 slice 12g, its second part — the comments on the owner's YouTube channel, read by a sweep (§7.5, §12 slice 12g;
 *  ruling 35), as the store orders' sweep reads a store (`store-orders.ts`).
 *
 *  Which automation reads which channel: each AI automation switched over and on whose recipe declares that it works
 *  comments (`works: 'comments'`), on the YouTube connection its dish names, else the one D-320's rule gives a run that
 *  names none. Two on one channel leave it to the owner, read by neither. One paused, or every automation paused, reads
 *  nothing, and catches up when it resumes.
 *
 *  What a sweep reads, through YouTube's pack as installed (`readRecord`, past the catalog gate and its audit): the
 *  channel the connection's account owns (`channel.read`, mine), then the comment threads on every one of its videos
 *  (`comment_thread.list`, newest first, 100 a page), until a page holds nothing posted since a little before its last
 *  read, 20 pages at most. YouTube's reference does not say whether a list orders a thread by its first comment or its latest reply, and
 *  no field gives a thread's latest reply, so the thread of each open case is read again by id, 50 to a read, for its
 *  replies. A list holds at most 5 of a thread's replies: a thread with more is read whole (`comment.list`, by its top
 *  comment) before its case takes it.
 *
 *  The title of each open case's video is read once (`video.read`), for its AI and for the owner's question: "Can I
 *  freeze it?" does not say what. A title that cannot be read holds nothing up.
 *
 *  A thread opens a case on a comment someone other than the channel posted after the automation started on it, its
 *  sender that commenter (`openCommentCase`). Its case takes each read (`takeCommentThread`): what it has not been told
 *  waits in it, in the order it was posted, each commenter's comment sealed, to be rated and answered, and each reply of
 *  the channel's own, made at YouTube, as the owner answering (the second step of this part works them). Nothing here
 *  writes to YouTube.
 *
 *  Not read: a reply in a thread from before the automation started that has no case, unless a list shows it among the
 *  replies it holds; comments on community posts, which YouTube's list leaves out; and, of more new threads than one
 *  sweep reads, the oldest, which YouTube's list cannot be asked for by time (said in the log). */
import {
  COMMENT_TEXT_MAX, commentAuthorOf, commentThreadReadOf, commentVideoTitleOf, isYouTubeChannelId, isYouTubeCommentId, switchedOverAiAutomation,
  type AiAutomationCommentChannel, type AiAutomationWorks, type CommentCaseLife, type CommentRead, type CommentThreadRead, type DishAiAutomation, type ExecutionSource,
  type IngredientManifest,
} from '@recued/contracts';

import type { OpProofRpcDeps } from '../op-proof-rpc.js';
import type { AiAutomationCase, AiAutomationStore } from './ai-automation-store.js';

/** The most threads one list read returns: YouTube's most (1 to 100). */
export const YOUTUBE_THREAD_PAGE = 100;
/** The most pages of threads one sweep reads: 2,000 threads posted in or answered since the last sweep, a few minutes
 *  before. Past them, the oldest are not read (YouTube's list cannot be asked for older ones by time), which the log
 *  says. */
export const COMMENT_PAGES_PER_SWEEP = 20;
/** The most threads, or videos, YouTube reads by id at once. */
export const YOUTUBE_THREADS_BY_ID = 50;
/** The most pages of one thread's replies (100 each) one sweep reads. */
export const COMMENT_REPLY_PAGES = 10;
/** A sweep reads from this long before its last read: YouTube's list can lag, and what was read again is told once. */
export const COMMENT_READ_OVERLAP_MS = 10 * 60_000;
export const AI_AUTOMATION_COMMENT_SWEEP_FIRST_MS = 50_000;
export const AI_AUTOMATION_COMMENT_SWEEP_EVERY_MS = 5 * 60_000;

const YOUTUBE_CATALOG = 'youtube';
const YOUTUBE_CHANNELS = 'channel.read';
const YOUTUBE_THREADS = 'comment_thread.list';
const YOUTUBE_REPLIES = 'comment.list';
const YOUTUBE_VIDEOS = 'video.read';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

// ────────────────────────────────────────────────────────────────
// What YouTube answers
// ────────────────────────────────────────────────────────────────

/** YouTube's body in a read's answer: the executor's envelope (`{ status, headers, result }`, as `readRecord` returns
 *  every read: its items at `result.items`, and the next page's token beside them), or the body itself. */
const bodyOf = (answer: unknown): unknown => (isRecord(answer) && 'result' in answer ? answer.result : answer);

/** One page of a YouTube list: its items, and the next page's token where YouTube gives one. Null: not a list. */
export const youtubeListPage = (answer: unknown): { readonly items: readonly unknown[]; readonly next?: string } | null => {
  const body = bodyOf(answer);
  if (!isRecord(body) || !Array.isArray(body.items)) return null;
  return {
    items: body.items,
    ...(typeof body.nextPageToken === 'string' && body.nextPageToken !== '' ? { next: body.nextPageToken } : {}),
  };
};

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/gu;

/** One comment as YouTube returns it (a `comment` resource): its words as written (`textOriginal`; else as shown, which
 *  this asks for in plain text), the name its author shows and their channel where YouTube gives one, and when it was
 *  posted. Null: not one. */
export const youtubeCommentOf = (item: unknown, mode: 'sweep' | 'approval' = 'sweep'): CommentRead | null => {
  if (!isRecord(item) || !isYouTubeCommentId(item.id) || !isRecord(item.snippet)) return null;
  const snippet = item.snippet;
  const text = typeof snippet.textOriginal === 'string' ? snippet.textOriginal
    : typeof snippet.textDisplay === 'string' ? snippet.textDisplay : undefined;
  const published_at = typeof snippet.publishedAt === 'string' ? Date.parse(snippet.publishedAt) : Number.NaN;
  const name = typeof snippet.authorDisplayName === 'string' ? snippet.authorDisplayName.replace(CONTROL, ' ').trim().slice(0, 256) : '';
  const channel = isRecord(snippet.authorChannelId) ? snippet.authorChannelId.value : undefined;
  const author = commentAuthorOf({ name, ...(isYouTubeChannelId(channel) ? { channel_id: channel } : {}) });
  if (text === undefined || author === null || !Number.isSafeInteger(published_at) || published_at <= 0) return null;
  // The case can store a prefix. A prefix cannot establish that the reviewed question is unchanged.
  if (mode === 'approval' && text.length > COMMENT_TEXT_MAX) return null;
  return { comment_id: item.id, author, text: text.slice(0, COMMENT_TEXT_MAX), published_at };
};

/** A thread as YouTube lists it (a `commentThread` resource): its top comment and the replies the list holds, how many
 *  replies it has in all, and whether a reply can go under it. */
export interface YouTubeThread {
  readonly read: CommentThreadRead;
  /** Its replies in all (`totalReplyCount`): when the list holds fewer, the thread is read whole before its case takes it. */
  readonly replies: number;
}

const byTime = (a: CommentRead, b: CommentRead): number =>
  a.published_at - b.published_at || (a.comment_id < b.comment_id ? -1 : a.comment_id > b.comment_id ? 1 : 0);

/** A thread from its top comment and replies, each once, the replies oldest first. Null when YouTube's thread is not
 *  its top comment's (`commentThreadReadOf`). */
const threadFrom = (
  thread_id: string, video_id: unknown, top: CommentRead, replies: readonly CommentRead[], can_reply: boolean,
): CommentThreadRead | null => {
  const once = [...new Map(replies.filter((one) => one.comment_id !== top.comment_id).map((one) => [one.comment_id, one])).values()];
  return commentThreadReadOf({
    thread_id, ...(isYouTubeCommentId(video_id) ? { video_id } : {}), comments: [top, ...once.sort(byTime)], can_reply,
  });
};

/** An edit can keep both the message ID and its posting time. Compare the original words before
 *  posting and use the author's stable ID when present. A change of display name alone is harmless. */
export const sameReviewedComment = (reviewed: CommentRead, current: CommentRead): boolean =>
  current.comment_id === reviewed.comment_id && current.text === reviewed.text
  && current.published_at === reviewed.published_at && current.author.channel_id === reviewed.author.channel_id
  && (reviewed.author.channel_id !== undefined || current.author.name === reviewed.author.name);

/** A thread as YouTube lists it; null when it is not one, or not one this reads. */
export const youtubeThreadOf = (item: unknown, channel_id?: string, mode: 'sweep' | 'approval' = 'sweep'): YouTubeThread | null => {
  if (!isRecord(item) || !isYouTubeCommentId(item.id) || !isRecord(item.snippet)) return null;
  // An id lookup can return a public thread from a different account after the connection changes.
  if (channel_id !== undefined && item.snippet.channelId !== channel_id) return null;
  const top = youtubeCommentOf(item.snippet.topLevelComment, mode);
  if (top === null) return null;
  const listed = isRecord(item.replies) && Array.isArray(item.replies.comments) ? item.replies.comments : [];
  const replies = listed.map(one => youtubeCommentOf(one, mode)).filter((one): one is CommentRead => one !== null);
  const read = threadFrom(item.id, item.snippet.videoId, top, replies, item.snippet.canReply === true);
  if (read === null) return null;
  const total = item.snippet.totalReplyCount;
  return { read, replies: typeof total === 'number' && Number.isSafeInteger(total) && total >= 0 ? total : read.comments.length - 1 };
};

// ────────────────────────────────────────────────────────────────
// The reads, as the owner's own server makes them
// ────────────────────────────────────────────────────────────────

/** Who reads a channel's comments: the owner's own server, reading its own channel, as the store orders' sweep reads a
 *  store. */
export const AI_AUTOMATION_COMMENT_READ_SOURCE: ExecutionSource = {
  channel: 'user', actor: 'user_self', user_id: 'local', client_token_id: 'ai-automation-comments',
};

/** A channel's comments, read through YouTube's pack on a connection. Each throws what its read threw. */
export interface YouTubeCommentReads {
  /** The channels the connection's account owns. */
  readonly channels: (connection: string) => Promise<unknown>;
  /** One page of the comment threads on every video of a channel, newest first. */
  readonly threads: (connection: string, channel_id: string, page_token?: string) => Promise<unknown>;
  /** Threads by their ids, at most `YOUTUBE_THREADS_BY_ID`. */
  readonly threadsById: (connection: string, thread_ids: readonly string[]) => Promise<unknown>;
  /** Read a particular reply even if it was omitted from the thread preview. */
  readonly commentById: (connection: string, comment_id: string) => Promise<unknown>;
  /** One page of the replies to a top comment. */
  readonly replies: (connection: string, parent_id: string, page_token?: string) => Promise<unknown>;
  /** Videos by their ids, at most `YOUTUBE_THREADS_BY_ID`, for their titles. Absent: the installed pack reads none. */
  readonly videos?: (connection: string, video_ids: readonly string[]) => Promise<unknown>;
}

/** YouTube's reads, through its pack (`channel.read`, `comment_thread.list`, `comment.list`, and `video.read` where it has
 *  one); undefined while a pack with the first three is not installed. Each asks for plain text, so a comment's words
 *  come as written. */
export const createYouTubeCommentReads = (deps: {
  readonly manifestOf: (slug: string) => IngredientManifest | undefined;
  readonly readRecord: NonNullable<OpProofRpcDeps['readRecord']>;
}): (() => YouTubeCommentReads | undefined) => () => {
  const operations = deps.manifestOf(YOUTUBE_CATALOG)?.operations;
  if (operations?.[YOUTUBE_CHANNELS] === undefined || operations[YOUTUBE_THREADS] === undefined
    || operations[YOUTUBE_REPLIES] === undefined) {
    return undefined;
  }
  const read = (connection: string, operation_key: string, args: Record<string, unknown>): Promise<unknown> =>
    deps.readRecord({ ingredient_id: YOUTUBE_CATALOG, operation_key, connection, args, source: AI_AUTOMATION_COMMENT_READ_SOURCE });
  return {
    channels: (connection) => read(connection, YOUTUBE_CHANNELS, { 'query.mine': true }),
    threads: (connection, channel_id, page_token) => read(connection, YOUTUBE_THREADS, {
      'query.allThreadsRelatedToChannelId': channel_id, 'query.order': 'time', 'query.textFormat': 'plainText',
      'query.maxResults': YOUTUBE_THREAD_PAGE, ...(page_token !== undefined ? { 'query.pageToken': page_token } : {}),
    }),
    threadsById: (connection, thread_ids) => read(connection, YOUTUBE_THREADS, {
      'query.id': thread_ids.join(','), 'query.textFormat': 'plainText',
    }),
    commentById: (connection, comment_id) => read(connection, YOUTUBE_REPLIES, {
      'query.id': comment_id, 'query.textFormat': 'plainText',
    }),
    replies: (connection, parent_id, page_token) => read(connection, YOUTUBE_REPLIES, {
      'query.parentId': parent_id, 'query.textFormat': 'plainText', 'query.maxResults': 100,
      ...(page_token !== undefined ? { 'query.pageToken': page_token } : {}),
    }),
    ...(operations[YOUTUBE_VIDEOS] !== undefined
      ? { videos: (connection: string, video_ids: readonly string[]) => read(connection, YOUTUBE_VIDEOS, { 'query.id': video_ids.join(',') }) } : {}),
  };
};

// ────────────────────────────────────────────────────────────────
// The sweep
// ────────────────────────────────────────────────────────────────

/** A dish, as the sweep reads it. */
export interface CommentDish {
  readonly dish_id: string;
  readonly recipe_id: string;
  readonly enabled?: boolean;
  /** The connection it names for each slot (D-320): a run of it reads its channel through the one named for YouTube's. */
  readonly connections?: Readonly<Record<string, string>>;
  readonly ai_automation?: unknown;
}

export interface CommentsDeps {
  readonly store: Pick<AiAutomationStore,
    'commentCaseOf' | 'openCommentCase' | 'openCommentCases' | 'takeCommentThread' | 'commentReadsOf' | 'startCommentReads'
    | 'noteCommentReads' | 'nameCommentVideo'>;
  readonly dishes: () => readonly CommentDish[];
  /** What a recipe's automation works, as this server runs it. */
  readonly worksOf: (recipe_id: string) => AiAutomationWorks | undefined;
  /** The YouTube connection D-320's rule gives a run that names none: the one set up, or the pack's default. */
  readonly defaultConnection: () => string | undefined;
  /** The slot a dish names its YouTube connection by, as a run of it reads it; `youtube` when absent. */
  readonly connectionSlot?: () => string;
  /** Whether a connection a dish names is set up now; absent, every one is. */
  readonly isSetUp?: (connection: string) => boolean;
  /** YouTube's reads; undefined while its pack is not installed. */
  readonly reads: () => YouTubeCommentReads | undefined;
  /** Every automation paused (the owner's Pause AI, or the server's). */
  readonly isPaused: () => boolean;
  readonly now?: () => number;
  readonly log?: (message: string, detail?: Record<string, unknown>) => void;
  /** D-410 slice 12g, its second part, its second step — what waits in an automation's comment cases, worked after each
   *  read of its channel, read or not (`comment-work.ts`). Absent: it waits. */
  readonly work?: (dish: { readonly dish_id: string; readonly recipe_id: string }, settings: DishAiAutomation) => Promise<void>;
  /** Test seam: how much one sweep reads (`COMMENT_PAGES_PER_SWEEP`, `COMMENT_REPLY_PAGES`). */
  readonly limits?: { readonly pages_per_sweep?: number; readonly reply_pages?: number };
}

export interface AiAutomationComments {
  readonly channelFor: (dish_id: string) => AiAutomationCommentChannel;
  /** Read each channel an automation works, and take each thread's comments into its case. */
  readonly sweep: () => Promise<void>;
}

/** An automation reading a channel. */
interface Working {
  readonly dish: CommentDish;
  readonly settings: DishAiAutomation;
  readonly connection: string;
}

class ChannelUnavailable extends Error {
  constructor(readonly why: 'none' | 'several') {
    super(why === 'none' ? 'the account it signs in with has no YouTube channel' : 'the account it signs in with owns several YouTube channels');
  }
}

export const createAiAutomationComments = (deps: CommentsDeps): AiAutomationComments & {
  readonly mayReply: (dish_id: string, life: CommentCaseLife, reviewed: CommentRead) => Promise<boolean>;
} => {
  const now = deps.now ?? Date.now;
  const log = deps.log ?? (() => undefined);
  const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

  /** Why an automation reads nothing, as last said: said again only when it changes. */
  const holding = new Map<string, string>();
  const hold = (dish_id: string, why: string): void => {
    if (holding.get(dish_id) !== why) log('ai automation: a channel\'s comments are not read', { dish_id, why });
    holding.set(dish_id, why);
  };

  /** Its channel is its dish's, as a run of it reads it (D-320): the connection the dish names for YouTube, else the one
   *  set up. One the dish names that is gone holds it: the default would be another channel. */
  const decide = (dish: CommentDish): { readonly connection: string } | { readonly none: 'no_channel' | 'gone' } => {
    const named = dish.connections?.[deps.connectionSlot?.() ?? YOUTUBE_CATALOG];
    if (named !== undefined && deps.isSetUp?.(named) === false) return { none: 'gone' };
    const connection = named ?? deps.defaultConnection();
    return connection === undefined ? { none: 'no_channel' } : { connection };
  };

  const failures = new Map<string, { connection: string; why: 'none' | 'several' | 'read' }>();
  const settingsOf = (dish: CommentDish): DishAiAutomation | undefined =>
    dish.enabled !== false && deps.worksOf(dish.recipe_id) === 'comments' ? switchedOverAiAutomation(dish) : undefined;
  // Opening the page never reads YouTube, advances the sweep or changes its log.
  const channelFor = (dish_id: string): AiAutomationCommentChannel => {
    if (deps.reads() === undefined) return { none: 'not_installed' };
    const dishes = deps.dishes();
    const dish = dishes.find((one) => one.dish_id === dish_id);
    if (dish === undefined) return { none: 'gone' };
    const choice = decide(dish);
    if ('none' in choice) return choice;
    const { connection } = choice;
    const shared = dishes.flatMap((other) => {
      if (other.dish_id === dish_id) return [];
      const settings = settingsOf(other);
      if (settings === undefined || settings.paused) return [];
      const otherChoice = decide(other);
      return 'connection' in otherChoice && otherChoice.connection === connection ? [other.dish_id] : [];
    });
    const last = deps.store.commentReadsOf(dish_id, connection);
    const failed = failures.get(dish_id);
    return {
      connection, shared,
      ...(last !== null ? { read_to: last.read_to } : {}),
      ...(failed?.connection === connection ? { failed: failed.why } : {}),
    };
  };

  /** Each automation reading a channel now, with the channel it reads: two on one channel read it neither. */
  const working = (): Working[] => {
    const all: Working[] = [];
    for (const dish of deps.dishes()) {
      const settings = settingsOf(dish);
      if (settings === undefined) continue;
      if (settings.paused === true) {
        hold(dish.dish_id, 'it is paused');
        continue;
      }
      const decided = decide(dish);
      if ('none' in decided) {
        hold(dish.dish_id, decided.none === 'gone' ? 'the YouTube connection its dish names is not set up'
          : 'no YouTube connection is set up, or several and none named');
        continue;
      }
      all.push({ dish, settings, connection: decided.connection });
    }
    return all.filter((each) => {
      if (all.filter((other) => other.connection === each.connection).length === 1) return true;
      hold(each.dish.dish_id, 'another automation works the same channel\'s comments: left to you');
      return false;
    });
  };

  /** The channel the connection's account owns, read at each sweep: an account with none, or with several, is read for
   *  none, since which channel's comments it would answer is not the account's to say. */
  const channelOf = async (connection: string, reads: YouTubeCommentReads): Promise<string> => {
    const listed = youtubeListPage(await reads.channels(connection));
    if (listed === null) throw new Error('YouTube\'s answer is not a list of channels');
    const ids = [...new Set(listed.items.flatMap((item) => (isRecord(item) && isYouTubeChannelId(item.id) ? [item.id] : [])))];
    if (ids.length === 0) throw new ChannelUnavailable('none');
    if (ids.length > 1 || listed.next !== undefined) throw new ChannelUnavailable('several');
    if (listed.items.length !== ids.length) throw new Error('YouTube returned an ambiguous list of channels');
    return ids[0]!;
  };

  /** An approval can outlive its Google sign-in. Verify both the current account and the exact public
   *  thread at the last write, including when the case predates stored channel IDs. */
  const mayReply = async (dish_id: string, life: CommentCaseLife, reviewed: CommentRead): Promise<boolean> => {
    const selected = () => {
      const choice = channelFor(dish_id);
      return !deps.isPaused() && 'connection' in choice && choice.connection === life.connection && choice.shared.length === 0;
    };
    const reads = deps.reads();
    if (!reads || life.discord || !selected()) return false;
    const owner = await channelOf(life.connection, reads);
    if (life.youtube_channel_id !== undefined && owner !== life.youtube_channel_id) return false;
    const listed = youtubeListPage(await reads.threadsById(life.connection, [life.thread_id]));
    if (listed?.items.length !== 1 || listed.next !== undefined) return false;
    const thread = youtubeThreadOf(listed.items[0], owner, 'approval');
    if (thread?.read.thread_id !== life.thread_id || !thread.read.can_reply
      || (life.video_id !== undefined && thread.read.video_id !== life.video_id) || !selected()) return false;
    const top = thread.read.comments[0]!;
    if (reviewed.comment_id === top.comment_id) return sameReviewedComment(reviewed, top);

    // YouTube posts replies under the top comment even when the card answered a nested question.
    // A live parent alone cannot tell us whether that particular question still exists.
    const page = youtubeListPage(await reads.commentById(life.connection, reviewed.comment_id));
    if (page?.items.length !== 1 || page.next !== undefined) return false;
    const item = page.items[0];
    if (!isRecord(item) || !isRecord(item.snippet) || item.snippet.parentId !== life.thread_id
      || (item.snippet.channelId !== undefined && item.snippet.channelId !== owner)
      || (item.snippet.videoId !== undefined && item.snippet.videoId !== thread.read.video_id)) return false;
    const current = youtubeCommentOf(item, 'approval');
    return current !== null && sameReviewedComment(reviewed, current) && selected();
  };

  /** A thread with every reply: as listed when the list holds them all, else read whole by its top comment. */
  const whole = async (thread: YouTubeThread, connection: string, reads: YouTubeCommentReads): Promise<CommentThreadRead> => {
    if (thread.replies <= thread.read.comments.length - 1) return thread.read;
    const top = thread.read.comments[0]!;
    const replies: CommentRead[] = [...thread.read.comments.slice(1)];
    let token: string | undefined;
    for (let page = 0; page < (deps.limits?.reply_pages ?? COMMENT_REPLY_PAGES); page += 1) {
      const listed = youtubeListPage(await reads.replies(connection, top.comment_id, token));
      if (listed === null) throw new Error('YouTube\'s answer is not a list of replies');
      for (const item of listed.items) {
        const reply = youtubeCommentOf(item);
        if (reply !== null) replies.push(reply);
      }
      if (listed.next === undefined) break;
      token = listed.next;
    }
    const read = threadFrom(thread.read.thread_id, thread.read.video_id, top, replies, thread.read.can_reply);
    if (read === null) throw new Error('a thread\'s replies could not be read');
    return read;
  };

  /** A thread its case takes; or a case opened on it, on the first comment someone other than the channel posted after
   *  the automation started on it. Another automation's case of it is that automation's. */
  const follow = async (w: Working, since: number, channel_id: string, read: CommentThreadRead): Promise<void> => {
    const held = deps.store.commentCaseOf(w.connection, read.thread_id);
    if (held !== null) {
      if (held.dish_id === w.dish.dish_id) await take(held, read, channel_id);
      return;
    }
    const opener = read.comments.filter((one) => one.published_at > since && one.author.channel_id !== channel_id).sort(byTime)[0];
    if (opener === undefined) return;
    const opened = await deps.store.openCommentCase({
      dish_id: w.dish.dish_id, connection: w.connection,
      thread: { thread_id: read.thread_id, youtube_channel_id: channel_id, ...(read.video_id !== undefined ? { video_id: read.video_id } : {}) },
      author: opener.author, since,
    });
    if (opened === null) return;
    if (opened.opened) log('ai automation comment case opened', { dish_id: w.dish.dish_id, case_id: opened.case.case_id });
    if (opened.case.dish_id === w.dish.dish_id) await take(opened.case, read, channel_id);
  };

  const take = async (held: AiAutomationCase, read: CommentThreadRead, channel_id: string): Promise<void> => {
    const news = await deps.store.takeCommentThread(held.case_id, read, channel_id);
    if (news.length > 0) {
      log('ai automation comment case read', {
        dish_id: held.dish_id, case_id: held.case_id, comments: news.filter((one) => one.by === 'commenter').length,
        owner_replies: news.filter((one) => one.by === 'owner').length,
      });
    }
  };

  /** Videos YouTube gave no title for (deleted, or private): not asked for again until a restart. */
  const untitled = new Set<string>();
  /** The title of each open case's video, for those that have none yet. */
  const nameVideos = async (w: Working, reads: YouTubeCommentReads): Promise<void> => {
    if (reads.videos === undefined) return;
    const unnamed = deps.store.openCommentCases(w.dish.dish_id).flatMap(({ case_id, life }) =>
      (life.playbook === 'comment' && life.connection === w.connection && life.video_id !== undefined
        && life.video_title === undefined && !untitled.has(life.video_id) ? [{ case_id, video_id: life.video_id }] : []));
    const ids = [...new Set(unnamed.map((one) => one.video_id))];
    for (let i = 0; i < ids.length; i += YOUTUBE_THREADS_BY_ID) {
      const asked = ids.slice(i, i + YOUTUBE_THREADS_BY_ID);
      const listed = youtubeListPage(await reads.videos(w.connection, asked));
      if (listed === null) throw new Error('YouTube\'s answer is not a list of videos');
      const titles = new Map(listed.items.flatMap((item): [unknown, unknown][] =>
        (isRecord(item) && isRecord(item.snippet) ? [[item.id, item.snippet.title]] : [])));
      for (const video_id of asked) if (commentVideoTitleOf(titles.get(video_id)) === undefined) untitled.add(video_id);
      for (const one of unnamed) deps.store.nameCommentVideo(one.case_id, one.video_id, titles.get(one.video_id));
    }
  };

  /** The threads posted in or answered since the last read, and every open case's, each taken; how far it read kept.
   *  Throws what a read threw, having kept nothing: the next sweep reads the same window again. */
  const readChannel = async (w: Working, reads: YouTubeCommentReads, at: number): Promise<void> => {
    const channel_id = await channelOf(w.connection, reads);
    const kept = deps.store.commentReadsOf(w.dish.dish_id, w.connection)
      ?? deps.store.startCommentReads(w.dish.dish_id, w.connection, at);
    const from = kept.read_to - COMMENT_READ_OVERLAP_MS;
    const found = new Map<string, YouTubeThread>();
    let unread = 0;
    let token: string | undefined;
    let more = false;
    for (let page = 0; page < (deps.limits?.pages_per_sweep ?? COMMENT_PAGES_PER_SWEEP); page += 1) {
      const listed = youtubeListPage(await reads.threads(w.connection, channel_id, token));
      if (listed === null) throw new Error('YouTube\'s answer is not a list of comment threads');
      let newer = false;
      for (const item of listed.items) {
        const thread = youtubeThreadOf(item, channel_id);
        if (thread === null) {
          unread += 1;
          continue;
        }
        if (thread.read.comments.some((one) => one.published_at > from)) {
          newer = true;
          found.set(thread.read.thread_id, thread);
        }
      }
      more = newer && listed.next !== undefined;
      if (!more) break;
      token = listed.next;
    }
    if (more) {
      log('ai automation: more comments were posted than one sweep reads: the oldest of them are not read',
        { dish_id: w.dish.dish_id });
    }
    // Its open cases' threads, for their replies: YouTube's list may not bring an old thread up for a new reply.
    const open = deps.store.openCommentCases(w.dish.dish_id).flatMap((held) =>
      (held.life.playbook === 'comment' && !held.life.discord && held.life.connection === w.connection
        && (held.life.youtube_channel_id === undefined || held.life.youtube_channel_id === channel_id) && !found.has(held.life.thread_id)
        ? [held.life.thread_id] : []));
    for (let i = 0; i < open.length; i += YOUTUBE_THREADS_BY_ID) {
      const ids = open.slice(i, i + YOUTUBE_THREADS_BY_ID);
      const listed = youtubeListPage(await reads.threadsById(w.connection, ids));
      if (listed === null) throw new Error('YouTube\'s answer is not a list of comment threads');
      for (const item of listed.items) {
        const thread = youtubeThreadOf(item, channel_id);
        if (thread === null) unread += 1;
        else if (ids.includes(thread.read.thread_id)) found.set(thread.read.thread_id, thread);
      }
    }
    if (unread > 0) log('ai automation: comment threads YouTube answered that could not be read', { dish_id: w.dish.dish_id, unread });
    let failed = false;
    for (const thread of found.values()) {
      try {
        await follow(w, kept.since, channel_id, await whole(thread, w.connection, reads));
      } catch (error) {
        failed = true;
        log('ai automation: a comment thread was not taken', { dish_id: w.dish.dish_id, error: message(error) });
      }
    }
    await nameVideos(w, reads).catch((error: unknown) => {
      log('ai automation: the title of a video was not read', { dish_id: w.dish.dish_id, error: message(error) });
    });
    // One not taken is read again: the window is kept as it was, and what was taken is not told twice.
    if (failed) throw new Error('one or more comment threads could not be read');
    deps.store.noteCommentReads(w.dish.dish_id, w.connection, at);
  };

  const sweepOnce = async (): Promise<void> => {
    if (deps.isPaused()) return;
    const all = working();
    if (all.length === 0) return;
    const reads = deps.reads();
    for (const w of all) {
      if (reads === undefined) {
        hold(w.dish.dish_id, 'YouTube\'s pack is not installed, or a version that reads no comments');
      } else {
        try {
          await readChannel(w, reads, now());
          holding.delete(w.dish.dish_id);
          failures.delete(w.dish.dish_id);
        } catch (error) {
          failures.set(w.dish.dish_id, { connection: w.connection, why: error instanceof ChannelUnavailable ? error.why : 'read' });
          hold(w.dish.dish_id, `the channel could not be read: ${message(error)}`);
        }
      }
      // What its earlier reads kept is worked whether or not this one read, its pack installed or not.
      await deps.work?.(w.dish, w.settings).catch((error: unknown) => {
        log('ai automation: a channel\'s comments were not worked', { dish_id: w.dish.dish_id, error: message(error) });
      });
    }
  };

  /** One sweep at a time, whoever asks for one: two at once would read the same comments twice. */
  let running: Promise<void> | undefined;
  const sweep = async (): Promise<void> => {
    while (running !== undefined) await running.catch(() => undefined);
    const once = sweepOnce();
    running = once;
    try {
      await once;
    } finally {
      if (running === once) running = undefined;
    }
  };

  return { sweep, channelFor, mayReply };
};

/** The comments' sweep, soon after boot and every few minutes, one at a time. Returns its stop. */
export const startAiAutomationCommentSweeps = (
  comments: Pick<AiAutomationComments, 'sweep'>,
  options: { readonly first_ms?: number; readonly every_ms?: number; readonly log?: (message: string, detail?: Record<string, unknown>) => void } = {},
): (() => void) => {
  let running = false;
  const once = (): void => {
    if (running) return;
    running = true;
    void comments.sweep()
      .catch((error: unknown) => {
        options.log?.('ai automation: the comments\' sweep failed', { error: error instanceof Error ? error.message : String(error) });
      })
      .finally(() => { running = false; });
  };
  const first = setTimeout(once, options.first_ms ?? AI_AUTOMATION_COMMENT_SWEEP_FIRST_MS);
  first.unref?.();
  const every = setInterval(once, options.every_ms ?? AI_AUTOMATION_COMMENT_SWEEP_EVERY_MS);
  every.unref?.();
  return () => {
    clearTimeout(first);
    clearInterval(every);
  };
};
