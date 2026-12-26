/** D-410 slice 12g, its second part, its second step — what waits in a comment's case, worked in the order it was posted
 *  (§7.5, §12 slice 12g; ruling 35).
 *
 *  A reply of the owner's own, made at YouTube, is the owner answering: the case steps on it (`reply_sent`, by the
 *  owner), withdrawing what waits. A commenter's comment is rated as an email is, by its own pass
 *  (`buildAiAutomationCommentRatingInput`: its words, never its writer's name, on the email pass's ranks; measured live),
 *  through the same privacy layer and on the dish's model: the case takes the rank (never below the highest rated
 *  before, `incidentRankOf`) and steps on the comment as a message. A case that becomes Critical is told to the owner
 *  once, quoting the comment; its place is the automation's page while a comment's case has no Chat.
 *
 *  A comment its pass could not rate is tried again at the next sweep, `AI_AUTOMATION_COMMENT_RATING_TRIES` times in all
 *  (what follows it in its case waits, so the case moves in order), then worked unrated, which is Critical (§2). An
 *  automation with no model rates nothing: its comments wait.
 *
 *  Its third step — a case a commenter's comment moved on (`keep_going`) gets its turn once what waited in it is worked:
 *  in the case's own Chat, made for it the first time (`caseChat`), under the comment case's source, which offers the
 *  comment's own tools (`case.comment`, `case.comment_reply`), on the dish's model, with Recued's own message
 *  (`aiAutomationCommentTurnMessage`). One turn for what one pass worked, however many comments it was. The owner's own
 *  reply withdraws what waits for them in the case (`ownerAnswered`): they answered it themselves.
 *
 *  2026-12-24 — a comment rated above Routine that its turn left without a reply (its question is not in the owner's
 *  notes, or the turn failed) is told to the owner once, quoting it; its place is the case's Chat, whose last words say
 *  why. A Routine one with none is left alone: there was nothing to answer. 2026-12-25 — and one whose turn could not
 *  even be started, which was only written in the log: told the same way, its place the automation's page. */
import {
  aiAutomationCommentChatTitle, aiAutomationCommentNotice, aiAutomationCommentOpenNotice, aiAutomationOf, aiAutomationTurnSource, incidentRankOf, type AiAutomationTurnSource, type ChatModelSourceId,
  type CommentRead, type DishAiAutomation, type IncidentRank,
} from '@recued/contracts';

import type { AiAutomationCase, AiAutomationStore } from './ai-automation-store.js';
import { buildAiAutomationCommentRatingInput, parseAiAutomationRating, type AiAutomationKnowledgeNote } from './rating.js';
import { aiAutomationCommentTurnMessage } from './turn-text.js';

/** How many times a comment's pass is tried, one sweep apart, before the comment is worked unrated. */
export const AI_AUTOMATION_COMMENT_RATING_TRIES = 3;

export interface CommentWorkDeps {
  readonly store: Pick<AiAutomationStore,
    'caseById' | 'commentCasesWaiting' | 'waitingComments' | 'doneComment' | 'rate' | 'step'>;
  /** The owner's notes the automation may use, as the service reads them. */
  readonly readKnowledge: (memory_ids: readonly string[]) => Promise<readonly AiAutomationKnowledgeNote[]>;
  /** One call through the chat's privacy layer, on the model the input pins, as the service rates an email. */
  readonly call: (input: Record<string, unknown>, opts: { readonly timeout_ms: number }) => Promise<unknown>;
  /** One notice to the owner, its place the automation's page, or the case's Chat it names. Absent: none is sent. */
  readonly notice?: (notice: {
    readonly dish_id: string; readonly case_id: string; readonly message: { readonly title: string; readonly text: string };
    readonly chat_session_id?: string;
  }) => Promise<void>;
  /** Its third step — the case's own Chat, made under `title` the first time its turn needs one; null when none can be.
   *  Absent: no turn is started. */
  readonly caseChat?: (held: AiAutomationCase, title: string) => Promise<{ readonly chat_session_id: string; readonly title: string } | null>;
  /** …its turn, in that Chat; `ended` settles once it is over, however it ended. */
  readonly startTurn?: (args: {
    readonly session_id: string; readonly title: string; readonly message: string; readonly source: AiAutomationTurnSource;
    readonly model_source_id: ChatModelSourceId;
  }) => Promise<{ readonly turn_id: string; readonly ended?: Promise<void> }>;
  /** 2026-12-24 — the comments of a case that have no reply, by their ids: none posted, none waiting for the owner
   *  (`case-comment.ts`). Absent: the owner is told of none. */
  readonly leftOpen?: (case_id: string) => Promise<readonly string[]>;
  /** …and what waits for the owner in a case they answered themselves at YouTube, withdrawn. */
  readonly ownerAnswered?: (case_id: string) => Promise<void>;
  readonly now?: () => number;
  readonly log?: (message: string, detail?: Record<string, unknown>) => void;
  readonly timeoutMs?: number;
}

/** The automation whose cases are worked: its dish, and its recipe, which its turn's source names. */
export interface CommentWorkDish {
  readonly dish_id: string;
  readonly recipe_id: string;
  /** Stop work when this channel is no longer selected, including between the rating and the turn. */
  readonly accepts?: (held: AiAutomationCase) => boolean;
}

export interface AiAutomationCommentWork {
  /** Work what waits in each of an automation's comment cases, each case's in the order it was posted, and start the
   *  turn of each a commenter's comment moved on. */
  readonly work: (dish: CommentWorkDish, settings: DishAiAutomation) => Promise<void>;
}

export const createAiAutomationCommentWork = (deps: CommentWorkDeps): AiAutomationCommentWork => {
  const now = deps.now ?? Date.now;
  const log = deps.log ?? (() => undefined);
  /** How many times each comment's pass has failed, by its case and its id. */
  const failed = new Map<string, number>();
  /** The automations whose comments wait for a model, said once each. */
  const noModel = new Set<string>();

  /** A comment rated: its rank (null: unsure), or none after its tries (`unrated`); `retry` while tries are left. */
  const rateOne = async (
    held: AiAutomationCase, dish: CommentWorkDish, comment: CommentRead, thread_id: string, settings: DishAiAutomation & { model_source_id: NonNullable<DishAiAutomation['model_source_id']> },
  ): Promise<{ readonly rated: IncidentRank | null; readonly unrated: boolean } | 'retry'> => {
    const key = `${held.case_id}/${comment.comment_id}`;
    try {
      const knowledge = await deps.readKnowledge(settings.knowledge?.memory_ids ?? []);
      if (dish.accepts?.(held) === false) return 'retry';
      const body = await deps.call(buildAiAutomationCommentRatingInput({
        discord: held.life.playbook === 'comment' && held.life.discord !== undefined,
        comment: { comment_id: comment.comment_id, text: comment.text, reply: comment.comment_id !== thread_id },
        knowledge, model_source_id: settings.model_source_id, now: now(),
      }), { timeout_ms: deps.timeoutMs ?? 60_000 });
      const rating = parseAiAutomationRating(body, [], false, false);
      if (rating === null) throw new Error('the rating was not the shape asked for');
      failed.delete(key);
      return { rated: rating.rank, unrated: false };
    } catch (error) {
      const tries = (failed.get(key) ?? 0) + 1;
      if (tries < AI_AUTOMATION_COMMENT_RATING_TRIES) {
        failed.set(key, tries);
        log('ai automation: a comment was not rated; tried again at the next sweep', {
          dish_id: held.dish_id, case_id: held.case_id, error: error instanceof Error ? error.message.slice(0, 200) : 'error',
        });
        return 'retry';
      }
      failed.delete(key);
      return { rated: null, unrated: true };
    }
  };

  /** What a notice says of a comment beside its words: the video it stands under, or that it is Discord's. */
  const whereOf = (held: AiAutomationCase): { readonly video_title?: string; readonly discord?: true } => held.life.playbook !== 'comment' ? {} : {
    ...(held.life.video_title !== undefined ? { video_title: held.life.video_title } : {}), ...(held.life.discord !== undefined ? { discord: true as const } : {}),
  };

  /** Its turn is over, in this Chat, or never began (no Chat to name): the newest of the comments it had to answer that
   *  has no reply, told to the owner. */
  const tellLeftOpen = async (held: AiAutomationCase, chat_session_id: string | undefined, asking: readonly CommentRead[]): Promise<void> => {
    if (deps.notice === undefined || deps.leftOpen === undefined || asking.length === 0) return;
    try {
      const open = await deps.leftOpen(held.case_id);
      const newest = [...asking].reverse().find((one) => open.includes(one.comment_id));
      if (newest === undefined) return;
      await deps.notice({ dish_id: held.dish_id, case_id: held.case_id, ...(chat_session_id === undefined ? {} : { chat_session_id }),
        message: aiAutomationCommentOpenNotice({ ...whereOf(held), text: newest.text, not_started: chat_session_id === undefined }) });
    } catch (error) {
      log('ai automation: a comment left without a reply was not told', { case_id: held.case_id, error: error instanceof Error ? error.message : String(error) });
    }
  };

  /** Its turn, in its Chat, once what waited was worked. `asking`: the comments of this pass that need an answer. */
  const startTurn = async (
    held: AiAutomationCase, dish: CommentWorkDish, settings: DishAiAutomation & { model_source_id: ChatModelSourceId },
    unrated: boolean, asking: readonly CommentRead[],
  ): Promise<void> => {
    if (deps.caseChat === undefined || deps.startTurn === undefined || held.life.playbook !== 'comment' || held.life.closed) return;
    const chat = await deps.caseChat(held, aiAutomationCommentChatTitle(held.life));
    if (chat === null) {
      log('ai automation: a comment case\'s turn was not started: it has no Chat', { dish_id: dish.dish_id, case_id: held.case_id });
      await tellLeftOpen(held, undefined, asking);
      return;
    }
    if (dish.accepts?.(held) === false) return;
    const source = aiAutomationTurnSource({
      dish_id: dish.dish_id, recipe_id: dish.recipe_id, settings, case_id: held.case_id, incident_rank: held.rank, playbook: 'comment', discord: held.life.discord !== undefined,
    });
    try {
      const { ended } = await deps.startTurn({
        session_id: chat.chat_session_id, title: chat.title, source, model_source_id: settings.model_source_id,
        message: aiAutomationCommentTurnMessage({
          case_id: held.case_id, discord: held.life.discord !== undefined, rank: held.rank, held: held.life.handed_over, unrated, notes: aiAutomationOf(source)?.notes === true,
        }),
      });
      log('ai automation comment case turn queued', { dish_id: dish.dish_id, case_id: held.case_id });
      // The sweep does not wait for it.
      void ended?.then(() => tellLeftOpen(held, chat.chat_session_id, asking));
    } catch (error) {
      // Not tried again: a start that failed may still have queued its turn.
      log('ai automation: a comment case\'s turn was not started', {
        dish_id: dish.dish_id, case_id: held.case_id, error: error instanceof Error ? error.name : 'error',
      });
      await tellLeftOpen(held, undefined, asking);
    }
  };

  const workCase = async (
    held: AiAutomationCase, dish: CommentWorkDish,
    settings: DishAiAutomation & { model_source_id: NonNullable<DishAiAutomation['model_source_id']> },
  ): Promise<void> => {
    /** A commenter's comment moved the case on in this pass: its turn starts once the rest is worked. */
    let moved = false;
    /** …and the newest of them could not be rated. */
    let unrated = false;
    /** …and those that need an answer: rated above Routine, or not rated, and not told to the owner as Critical. */
    const asking: CommentRead[] = [];
    for (const waiting of await deps.store.waitingComments(held.case_id)) {
      const current = deps.store.caseById(held.case_id);
      if (current === null || current.life.playbook !== 'comment' || dish.accepts?.(current) === false) return;
      if (waiting.by === 'owner') {
        const stepped = deps.store.step(held.case_id, { kind: 'reply_sent', at: waiting.at, by: 'owner', offers_fix: false });
        deps.store.doneComment(held.case_id, waiting.comment_id);
        // The owner answered: what waits for them in the case is withdrawn, and a turn this pass would have started for
        // what came before their reply is not.
        if (stepped?.effects.includes('withdraw') === true) {
          moved = false;
          await deps.ownerAnswered?.(held.case_id).catch((error: unknown) => {
            log('ai automation: what waited in a comment case was not withdrawn', {
              case_id: held.case_id, error: error instanceof Error ? error.message : String(error),
            });
          });
        }
        continue;
      }
      const result = await rateOne(current, dish, waiting.comment, current.life.thread_id, settings);
      // Tried again at the next sweep: what follows it in its case waits too, so the case moves in order; its turn
      // waits for it.
      if (result === 'retry' || dish.accepts?.(current) === false) return;
      const rank = incidentRankOf({
        rated: result.rated, ...(current.rated_max !== undefined ? { case_rated_max: current.rated_max } : {}), floors: [],
      });
      await deps.store.rate(held.case_id, { rank, rated: result.rated, forged: false, variables: {} });
      const stepped = deps.store.step(held.case_id, {
        kind: 'message', at: waiting.comment.published_at, read: {}, authenticated: true, ...(result.unrated ? { unread: true } : {}),
      });
      deps.store.doneComment(held.case_id, waiting.comment.comment_id);
      if (stepped?.effects.includes('keep_going') === true) {
        moved = true;
        unrated = result.rated === null;
      }
      const critical = rank === 'critical' && current.rank !== 'critical';
      if (!critical && result.rated !== 'routine') asking.push(waiting.comment);
      if (critical && deps.notice !== undefined) {
        await deps.notice({
          dish_id: held.dish_id, case_id: held.case_id,
          message: aiAutomationCommentNotice({ ...whereOf(current), text: waiting.comment.text, unrated: result.unrated || result.rated === null }),
        }).catch((error: unknown) => {
          log('ai automation: a comment\'s notice was not sent', { case_id: held.case_id, error: error instanceof Error ? error.message : String(error) });
        });
      }
    }
    if (!moved) return;
    // Read again: the turn starts on the case as it now stands, its rank and its hold.
    const current = deps.store.caseById(held.case_id);
    if (current !== null && dish.accepts?.(current) !== false) await startTurn(current, dish, settings, unrated, asking);
  };

  const work = async (dish: CommentWorkDish, settings: DishAiAutomation): Promise<void> => {
    const { dish_id } = dish;
    const model = settings.model_source_id;
    if (model === undefined) {
      if (!noModel.has(dish_id)) log('ai automation: its comments wait for a model to rate them', { dish_id });
      noModel.add(dish_id);
      return;
    }
    noModel.delete(dish_id);
    for (const held of deps.store.commentCasesWaiting(dish_id)) {
      try {
        await workCase(held, dish, { ...settings, model_source_id: model });
      } catch (error) {
        log('ai automation: a comment case was not worked', { dish_id, case_id: held.case_id, error: error instanceof Error ? error.message : String(error) });
      }
    }
  };

  return { work };
};
