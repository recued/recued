/** D-410 slice 12g, its second part, its third step — a comment's case's own tools (§7.5, §12 slice 12g; ruling 35).
 *
 *  Its turn reads the thread as Recued keeps it (`case.comment`): the title of the video it is under, and each comment in
 *  the order it was posted, whose it is (the owner's, the commenter's who opened the case, another commenter's), its
 *  words, and which have no answer yet. No
 *  commenter's name goes to the model: their words reach it as this tool's result, which the privacy layer aliases as it
 *  aliases any, never in the turn's own message.
 *
 *  Its reply (`case.comment_reply`) goes under the thread, as the owner's channel. It is prepared at its case: the turn
 *  gives the text alone, and Recued names the thread and the comment it answers, one ask at a time for one comment. It is
 *  declared a Reply to the public (`aiAutomationCommentReplyTerms`), so it asks the owner every time, and their yes
 *  teaches nothing. Once they answer, it is posted through YouTube's pack as installed, on the case's own connection,
 *  marked as the very call its case decided (`aiAutomationCaseBookingOptions`, first made for a booking), so the pack's
 *  gate does not ask a second time for the text the owner approved. The posted reply's id moves the case, and is kept in
 *  its thread: its next read does not take it for the owner's own. A case the owner holds keeps the reply as a draft. */
import {
  AI_AUTOMATION_COMMENT_REPLY_MAX_CHARS, AI_AUTOMATION_COMMENT_WORDS, aiAutomationCommentReplySettles,
  aiAutomationCommentReplyTerms, aiAutomationOf, isExecutionSource, isYouTubeCommentId,
  type AiAutomationPreparedCall, type ChatDispatchContext, type ChatDispatchResult, type ChatPlanWithdrawal,
  type CommentAuthor, type CommentCaseLife, type CommentRead, type DiscordCommentChannel, type ExecutionSource,
  DISCORD_REPLY_MAX_CHARS, DISCORD_REPLY_TOO_LONG, discordTextForModel, isDiscordSnowflake,
} from '@recued/contracts';
import { aiAutomationCaseBookingOptions } from '@recued/engine';

import type { PreflightRunSettled } from '../preflight-resumer.js';
import { OP_TOOL_PREFIX } from '../raw-op-tool-catalog.js';
import type { AiAutomationAction, AiAutomationCase } from './ai-automation-store.js';
import type { CaseLookupDeps } from './case-lookup.js';

/** The pack operations behind a case's public replies. */
export const DISCORD_COMMENT_REPLY = {
  catalog_slug: 'discord', operation_id: 'recued-core/discord.channel.message.send', raw_op_id: 'recued-core.discord.channel.message.send',
} as const;

export const YOUTUBE_COMMENT_REPLY = {
  catalog_slug: 'youtube', operation_id: 'recued-core/youtube.comment.reply', raw_op_id: 'recued-core.youtube.comment.reply',
} as const;

/** One comment of a case's thread, as Recued keeps it: a commenter's with its author, or the owner's own. */
export interface CaseCommentKept {
  readonly comment_id: string;
  readonly by: 'commenter' | 'owner';
  readonly at: number;
  readonly unanswered?: true;
  readonly text: string;
  readonly author?: CommentAuthor;
}

/** A second approval still waiting at the pack. Its text comes from the saved provider call, including edits. */
export interface PendingCommentReply {
  readonly run_id: string;
  readonly reply_to: string;
  readonly reply_revision?: number;
  readonly text: string;
  readonly withdraw: (reason: ChatPlanWithdrawal) => Promise<boolean>;
}

/** The case's side of its tools: its row, its thread, the asks that wait, its step, and the clock. */
export interface CaseCommentCaseDeps {
  readonly pendingPackReplies: (held: AiAutomationCase) => Promise<readonly PendingCommentReply[]>;
  readonly reviewedComment: (case_id: string, comment_id: string) => Promise<CommentRead | null>;
  readonly mayReplyOnYouTube: (dish_id: string, life: CommentCaseLife, reviewed: CommentRead) => Promise<boolean>;
  readonly mayReplyOnDiscord: (dish_id: string, connection: string, channel: DiscordCommentChannel, reviewed: CommentRead) => Promise<boolean>;
  readonly caseById: (case_id: string) => AiAutomationCase | null;
  readonly commentThreadOf: (case_id: string) => Promise<readonly CaseCommentKept[]>;
  readonly waitingAskFor: (case_id: string, settles: string) => AiAutomationAction | null;
  /** An ask of the case, settled as withdrawn: what it asked was never done. */
  readonly withdrawAsk: (action_id: string) => void;
  readonly hasPostedReply: (case_id: string, reply_to: string) => boolean;
  /** Keep the confirmed reply in the thread and step the case once. */
  readonly keepPostedReply: (case_id: string, reply_to: string, posted: string, text: string, at: number) => void;
  readonly keepDraft: (held: AiAutomationCase, text: string, settles: string) => Promise<boolean>;
  readonly now: () => number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

type CommentCase = AiAutomationCase & { readonly life: Extract<AiAutomationCase['life'], { playbook: 'comment' }> };

/** The comment's case a turn's source names, of the automation the source is; null for any other. */
const commentCaseOf = (deps: CaseCommentCaseDeps, source: ExecutionSource | undefined): CommentCase | null => {
  const automation = aiAutomationOf(source);
  const held = automation?.case_id === undefined ? null : deps.caseById(automation.case_id);
  return held !== null && held.dish_id === automation?.automation_id && held.life.playbook === 'comment'
    ? held as CommentCase : null;
};

const sameAuthor = (a: CommentAuthor | undefined, b: CommentAuthor): boolean =>
  a !== undefined && (a.channel_id !== undefined && b.channel_id !== undefined ? a.channel_id === b.channel_id : a.name === b.name);

/** `case.comment`: the video's title, and the thread in the order it was posted. */
export const readCaseComment = async (deps: CaseCommentCaseDeps, source: ExecutionSource | undefined): Promise<ChatDispatchResult> => {
  const held = commentCaseOf(deps, source);
  if (held === null) return { ok: false, reason: 'classification_blocked', detail: AI_AUTOMATION_COMMENT_WORDS.not_comment };
  const thread = await deps.commentThreadOf(held.case_id);
  return {
    ok: true,
    result: {
      ...(held.life.video_title !== undefined ? { video: held.life.video_title } : {}),
      comments: thread.map((one, i) => ({
        comment: i + 1,
        by: one.by === 'owner' ? 'the owner' : sameAuthor(one.author, held.life.author)
          ? 'the commenter who opened this case' : 'another commenter',
        posted: new Date(one.at).toISOString(),
        text: held.life.discord ? discordTextForModel(one.text) : one.text,
        ...(one.unanswered ? { unanswered: true } : {}),
      })),
    },
  };
};

/** `case.comment`'s preparation: a read of its own case, nothing it settles. */
export const prepareCaseCommentRead = (deps: CaseCommentCaseDeps, source: ExecutionSource | undefined): AiAutomationPreparedCall =>
  commentCaseOf(deps, source) === null
    ? { ok: false, reason: 'classification_blocked', detail: AI_AUTOMATION_COMMENT_WORDS.not_comment }
    : { ok: true, args: {}, terms: [{ term: 'look_draft' }], settles: '' };

/** A reply to one of the case's comments waits for the owner: asked at its case, or by the pack it goes through. */
const replyWaits = async (deps: CaseCommentCaseDeps, held: CommentCase, comment_id: string): Promise<boolean> =>
  deps.waitingAskFor(held.case_id, aiAutomationCommentReplySettles(held.life.connection, held.life.thread_id, comment_id)) !== null
  || (!held.life.handed_over && (await deps.pendingPackReplies(held)).some((reply) =>
    reply.reply_to === comment_id && reply.reply_revision === held.life.reply_revision));

/** 2026-12-24 — the comments of a case that have no reply, by their ids: none was posted since, and none waits for the
 *  owner (a reply answers the newest, for all that has no answer yet). None in a case the owner holds, or a closed one. */
export const commentsLeftOpen = async (deps: CaseCommentCaseDeps, case_id: string): Promise<readonly string[]> => {
  const held = deps.caseById(case_id);
  if (held === null || held.life.playbook !== 'comment' || held.life.closed || held.life.handed_over) return [];
  const open = (await deps.commentThreadOf(case_id)).flatMap((one) => one.by === 'commenter' && one.unanswered ? [one.comment_id] : []);
  const newest = open.at(-1);
  return newest === undefined || await replyWaits(deps, held as CommentCase, newest) ? [] : open;
};

/** `case.comment_reply`'s preparation, at its case: the text the turn gave, and from the case the thread it goes under and
 *  the comment it answers (its newest from someone other than the owner). `asking`: the call is being asked for, so a
 *  thread whose every comment has its answer refuses it, and so does one already waiting for the same comment. At its
 *  run a newer question leaves the reviewed reply intact. A takeover or an answer by the owner withdraws it. */
export const prepareCaseCommentReply = async (
  deps: CaseCommentCaseDeps, source: ExecutionSource | undefined, args: unknown, asking: boolean,
): Promise<AiAutomationPreparedCall> => {
  const held = commentCaseOf(deps, source);
  if (held === null) return { ok: false, reason: 'classification_blocked', detail: AI_AUTOMATION_COMMENT_WORDS.not_comment };
  if (held.life.closed) return { ok: false, reason: 'classification_blocked', detail: AI_AUTOMATION_COMMENT_WORDS.closed };
  const raw = isRecord(args) ? args : {};
  const text = typeof raw.text === 'string' ? raw.text.trim() : '';
  if (text.length === 0 || text.length > AI_AUTOMATION_COMMENT_REPLY_MAX_CHARS) {
    return { ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_COMMENT_WORDS.bad_text };
  }
  if (held.life.discord && text.length > DISCORD_REPLY_MAX_CHARS) return { ok: false, reason: 'invalid_args', detail: DISCORD_REPLY_TOO_LONG };
  const thread = await deps.commentThreadOf(held.case_id);
  // Only a sealed call can name the earlier comment. Model arguments never choose what gets answered.
  const answering = [...thread].reverse().find((one) => one.by === 'commenter'
    && (asking || raw.reply_to === undefined || raw.reply_to === one.comment_id));
  if (answering === undefined) return { ok: false, reason: 'classification_blocked', detail: AI_AUTOMATION_COMMENT_WORDS.answered };
  const settles = aiAutomationCommentReplySettles(held.life.connection, held.life.thread_id, answering.comment_id);
  if (asking && !answering.unanswered) {
    return { ok: false, reason: 'classification_blocked', detail: AI_AUTOMATION_COMMENT_WORDS.answered };
  }
  if (asking && await replyWaits(deps, held, answering.comment_id)) {
    return { ok: false, reason: 'classification_blocked', detail: AI_AUTOMATION_COMMENT_WORDS.waiting };
  }
  // What its ask shows: the video, the comment it answers, and the reply whole.
  const rows = [
    ...(held.life.video_title !== undefined ? [{ label: 'Video', value: held.life.video_title }] : []),
    ...(held.life.discord ? [{ label: 'Discord channel', value: held.life.discord.channel_id }] : []),
    { label: held.life.discord ? 'Message' : 'Comment', value: answering.text }, { label: 'Reply', value: text, ai_written: true as const }];
  // A case the owner holds keeps it as a draft: a look, nothing posted (ruling 15).
  if (held.life.handed_over) {
    return { ok: true, args: { text, parent_id: held.life.thread_id, draft: true }, terms: [{ term: 'look_draft' }], settles, rows };
  }
  // Keep the exact comment reviewed on the sealed Chat card even if a newer comment arrives before approval.
  // Only the reply and the case's thread id go to YouTube.
  return {
    ok: true, args: { text, parent_id: held.life.thread_id, comment: answering.text, reply_to: answering.comment_id,
      ...(held.life.reply_revision !== undefined ? { reply_revision: held.life.reply_revision } : {}),
      ...(held.life.discord ? { discord_channel: held.life.discord.channel_id } : {}) },
    terms: aiAutomationCommentReplyTerms(), settles, rows,
  };
};

export interface CaseCommentReplyDeps extends Pick<CaseLookupDeps, 'manifestOf' | 'rawOpDispatch'> {
  readonly case: CaseCommentCaseDeps;
}

/** Only a receipt for the case's thread and channel can answer it, at either approval. */
const youtubeReceipt = (answer: unknown, life: CommentCaseLife) => {
  const body = isRecord(answer) && 'result' in answer ? answer.result : answer;
  if (!isRecord(body) || !isYouTubeCommentId(body.id) || !isRecord(body.snippet)) return undefined;
  const { parentId, authorChannelId, videoId, textOriginal, publishedAt } = body.snippet;
  if (parentId !== life.thread_id || (life.video_id !== undefined && videoId !== undefined && videoId !== life.video_id)
    || (life.youtube_channel_id !== undefined && (!isRecord(authorChannelId) || authorChannelId.value !== life.youtube_channel_id))
    || typeof textOriginal !== 'string' || !textOriginal.trim() || textOriginal.length > AI_AUTOMATION_COMMENT_REPLY_MAX_CHARS) return undefined;
  return { id: body.id, text: textOriginal, at: typeof publishedAt === 'string' ? Date.parse(publishedAt) : NaN };
};

/** A Discord post counts only when the bot, channel and referenced message all match the approved write. */
const discordReceipt = (answer: unknown, channel: DiscordCommentChannel, reply_to: string) => {
  const body = isRecord(answer) && 'result' in answer ? answer.result : answer;
  if (!isRecord(body) || !isDiscordSnowflake(body.id) || body.channel_id !== channel.channel_id
    || !isRecord(body.author) || body.author.id !== channel.bot_id || !isRecord(body.message_reference)
    || body.message_reference.message_id !== reply_to || body.message_reference.channel_id !== channel.channel_id
    || typeof body.content !== 'string' || !body.content.trim() || body.content.length > DISCORD_REPLY_MAX_CHARS) return undefined;
  const at = typeof body.timestamp === 'string' ? Date.parse(body.timestamp) : NaN;
  return { id: body.id, text: body.content, at };
};

/** The owner's own rule can hold the pack call after they approved the case's reply. Only the pack's completed
 *  write proves it posted. Compare the provider's receipt with the case and the target saved in the checkpoint. */
export const caseCommentRunSettled = async (deps: CaseCommentCaseDeps, settled: PreflightRunSettled): Promise<void> => {
  const { execution_source, result, state } = settled;
  if ((state !== undefined && state !== 'succeeded')
    || !isRecord(result) || result.success !== true || result.kind !== 'completed'
    || !isExecutionSource(execution_source)) return;
  const automation = aiAutomationOf(execution_source);
  const target = automation?.comment_reply;
  if (automation?.comment !== true || !isYouTubeCommentId(target?.reply_to)) return;
  const held = commentCaseOf(deps, execution_source);
  if (held === null || held.life.connection !== target.connection) return;
  if (held.life.discord) {
    if (automation.discord !== true || settled.tool_name !== DISCORD_COMMENT_REPLY.raw_op_id) return;
    const posted = discordReceipt(result.result, held.life.discord, target.reply_to);
    if (posted) deps.keepPostedReply(held.case_id, target.reply_to, posted.id, posted.text, posted.at > 0 ? posted.at : settled.ts);
    return;
  }
  if (settled.tool_name !== YOUTUBE_COMMENT_REPLY.raw_op_id) return;
  const posted = youtubeReceipt(result.result, held.life);
  if (posted) deps.keepPostedReply(held.case_id, target.reply_to, posted.id, posted.text, posted.at > 0 ? posted.at : settled.ts);
};

/** Both approvals must still be for the exact question the owner saw, in the same account and thread.
 *  Check the case again after the provider read in case the owner took over while it was in flight. */
const mayPost = async (
  deps: CaseCommentCaseDeps, source: ExecutionSource | undefined, held: CommentCase, reply_to: string,
): Promise<boolean> => {
  const automation = aiAutomationOf(source);
  if (automation?.comment !== true || held.life.closed || held.life.handed_over) return false;
  const reviewed = await deps.reviewedComment(held.case_id, reply_to);
  if (!reviewed) return false;
  const { discord, connection } = held.life;
  const allowed = discord
    ? automation.discord === true && isDiscordSnowflake(reply_to)
      && await deps.mayReplyOnDiscord(held.dish_id, connection, discord, reviewed)
    : automation.discord !== true && await deps.mayReplyOnYouTube(held.dish_id, held.life, reviewed);
  if (!allowed) return false;
  const current = commentCaseOf(deps, source);
  // Another approval can finish during the provider read. Only a receipt for this exact question
  // retires the card. Approving a different question out of order must still work.
  return !!current && !current.life.closed && !current.life.handed_over && current.life.reply_revision === held.life.reply_revision
    && !deps.hasPostedReply(held.case_id, reply_to);
};

/** Match the saved call to its case before either posting it or withdrawing it into the owner's Chat. */
export const commentReplyTargetOf = (
  held: AiAutomationCase, source: ExecutionSource, connection: string, args: Record<string, unknown>,
) => {
  const automation = aiAutomationOf(source);
  const target = automation?.comment_reply;
  if (held.life.playbook !== 'comment' || automation?.comment !== true || automation.automation_id !== held.dish_id
    || automation.case_id !== held.case_id || held.life.connection !== connection || target?.connection !== connection
    || !isYouTubeCommentId(target.reply_to)) return undefined;
  if (held.life.discord) {
    const ref = args['body.message_reference'];
    if (!automation.discord || !isRecord(ref) || ref.message_id !== target.reply_to || ref.channel_id !== held.life.discord.channel_id
      || args.channel_id !== ref.channel_id) return undefined;
  } else if (automation.discord || args['body.snippet.parentId'] !== held.life.thread_id) return undefined;
  return target;
};

/** An owner intervention retires the old approval even when the case is subsequently handed back. */
export const mayResumeCommentReply = async (
  deps: CaseCommentCaseDeps, source: ExecutionSource, connection: string, args: Record<string, unknown>,
): Promise<boolean> => {
  const held = commentCaseOf(deps, source);
  if (!held) return false;
  const target = commentReplyTargetOf(held, source, connection, args);
  if (!target || target.reply_revision !== held.life.reply_revision) return false;
  return mayPost(deps, source, held, target.reply_to);
};

/** `case.comment_reply`, run once its cell let it go or the owner said yes: decided again at its case, then posted. */
export const runCaseCommentReply = async (
  deps: CaseCommentReplyDeps, args: unknown, ctx: ChatDispatchContext,
): Promise<ChatDispatchResult> => {
  const prepared = await prepareCaseCommentReply(deps.case, ctx.execution_source, args, false);
  if (!prepared.ok) return { ok: false, reason: 'classification_blocked', detail: prepared.detail };
  const held = commentCaseOf(deps.case, ctx.execution_source);
  if (held === null || held.life.closed) return { ok: false, reason: 'classification_blocked', detail: AI_AUTOMATION_COMMENT_WORDS.closed };
  // A draft passed the gate as a read. Handing the case back during that read cannot turn it into a public write.
  if (held.life.handed_over || prepared.args.draft === true || (isRecord(args) && args.draft === true)) {
    // Asked as a reply to post, and the owner took the case over before it ran: what it asked was never done.
    if (!isRecord(args) || args.draft !== true) {
      const ask = deps.case.waitingAskFor(held.case_id, prepared.settles);
      if (ask !== null) deps.case.withdrawAsk(ask.action_id);
    }
    const kept = await deps.case.keepDraft(held, String(prepared.args.text), prepared.settles).catch(() => false);
    return kept ? { ok: true, result: { status: 'drafted', detail: AI_AUTOMATION_COMMENT_WORDS.drafted } }
      : { ok: false, reason: 'classification_blocked', detail: 'The draft could not be saved in Chat. Nothing was posted.' };
  }
  if (!isRecord(args) || args.reply_revision !== held.life.reply_revision) {
    return { ok: false, reason: 'classification_blocked', detail: 'This reply was withdrawn when you took over or answered. Nothing was posted.' };
  }
  const discord = held.life.discord;
  // Older Chat cards kept only the thread and the question's words. Never substitute the newest
  // comment for a missing ID, even when two people have asked the same thing.
  if (args.reply_to !== prepared.args.reply_to || args.comment !== prepared.args.comment
    || args.parent_id !== held.life.thread_id || args.discord_channel !== discord?.channel_id) {
    return { ok: false, reason: 'classification_blocked', detail: 'This approval cannot identify the original question. Review a fresh reply. Nothing was posted.' };
  }
  const op = discord ? DISCORD_COMMENT_REPLY : YOUTUBE_COMMENT_REPLY;
  const manifest = deps.manifestOf(op.catalog_slug);
  if (manifest === undefined || !Object.values(manifest.operations ?? {})
    .some((operation) => operation?.operation_id === op.operation_id)) {
    return { ok: false, reason: 'connection_unavailable', detail: discord ? 'Install the Discord pack to reply.' : AI_AUTOMATION_COMMENT_WORDS.no_pack };
  }
  // The connection its channel was read through; one no longer set up is refused by the dispatch, in its own words.
  const connection = held.life.connection;
  const text = String(prepared.args.text);
  const reply_to = String(prepared.args.reply_to);
  if (!await mayPost(deps.case, ctx.execution_source, held, reply_to).catch(() => false)) {
    return { ok: false, reason: 'classification_blocked',
      detail: discord ? AI_AUTOMATION_COMMENT_WORDS.discord_unverified : AI_AUTOMATION_COMMENT_WORDS.youtube_unverified };
  }
  const sent = discord ? {
    channel_id: discord.channel_id, 'body.content': text,
    'body.message_reference': { type: 0, channel_id: discord.channel_id, message_id: reply_to, fail_if_not_exists: true },
    'body.allowed_mentions': { parse: [], replied_user: false },
  } : { 'body.snippet.parentId': held.life.thread_id, 'body.snippet.textOriginal': text };
  const source = ctx.execution_source;
  const automation = aiAutomationOf(source);
  // This one write keeps the reviewed target across a pack approval, including a restart. No extra YouTube arguments.
  const comment_reply = { connection, reply_to, ...(held.life.reply_revision !== undefined ? { reply_revision: held.life.reply_revision } : {}) };
  const marked = source?.channel === 'reactive' && source.goal === undefined && automation?.comment === true
    ? { ...ctx, execution_source: { ...source, ai_automation: { ...automation, comment_reply } } }
    : ctx;
  const out = await deps.rawOpDispatch(`${OP_TOOL_PREFIX}${op.raw_op_id}`, { connection, ...sent }, marked, {
    stepOptions: aiAutomationCaseBookingOptions({ operation_id: op.operation_id, args: sent }),
  });
  // Held at the pack's gate (the owner's own "ask every time" for the op), or refused: as it came.
  if (!out.ok || out.run_held !== undefined) return out;
  if (discord) {
    const posted = discordReceipt(out.result, discord, reply_to);
    if (!posted) return { ok: false, reason: 'execution_error', detail: 'Discord did not confirm the reply. Check the channel before trying again.' };
    deps.case.keepPostedReply(held.case_id, reply_to, posted.id, posted.text, posted.at > 0 ? posted.at : deps.case.now());
    return { ok: true, result: { status: 'posted', detail: 'Replied to the message on Discord.' } };
  }
  const posted = youtubeReceipt(out.result, held.life);
  if (!posted) return { ok: false, reason: 'execution_error', detail: 'YouTube did not confirm the reply for this channel and thread. Check YouTube before trying again.' };
  deps.case.keepPostedReply(held.case_id, reply_to, posted.id, posted.text, posted.at > 0 ? posted.at : deps.case.now());
  return { ok: true, result: { status: 'posted', detail: AI_AUTOMATION_COMMENT_WORDS.posted } };
};
