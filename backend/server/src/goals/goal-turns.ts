/** D-419 slice 3 — a goal's turns in its own Chat (D-419 §5.7): each stands in that Chat's line like any
 *  other, runs under the goal's own source, and is told how it ended. */

import { randomUUID } from 'node:crypto';

import type { ChatOrchestrator, ChatTurnAck } from '../chat-orchestrator.js';
import { isToolBudgetExhaustedAnswer } from '../chat-turn-budget.js';
import type { ChatTurnQueue } from '../chat-turn-queue.js';
import { chosenModelPref, type ModelPrefFor } from '../prompt-schedules.js';
import type { GoalTurn, GoalTurnEnd } from './goal-work.js';

export const GOAL_TURN_QUEUE_FAMILY = 'goal';

export interface GoalTurnsDeps {
  readonly queue: Pick<ChatTurnQueue, 'ensureSession' | 'routing' | 'submit' | 'register' | 'cancel' | 'ended'>;
  readonly runTurn: ChatOrchestrator['runTurn'];
  readonly modelPrefFor?: ModelPrefFor;
  readonly timeZone: () => string;
  /** What a turn answered, as its Chat keeps it. */
  readonly said: (session_id: string, turn_id: string) => Promise<string | undefined>;
  readonly log?: (message: string, detail?: Record<string, unknown>) => void;
}

export interface GoalTurns {
  readonly run: (turn: GoalTurn) => Promise<GoalTurnEnd>;
  readonly stop: (session_id: string, turn_id: string) => Promise<void>;
}

export const createGoalTurns = (deps: GoalTurnsDeps): GoalTurns => {
  const { queue } = deps;
  /** The turns this server put in line and waits for, by their wakes. */
  const waited = new Map<string, { readonly turn: GoalTurn; ran?: Promise<ChatTurnAck> }>();

  queue.register(GOAL_TURN_QUEUE_FAMILY, async (command, turn_id, assertActive, complete) => {
    const { wake_id } = command.input;
    const mine = typeof wake_id === 'string' ? waited.get(wake_id) : undefined;
    // One an earlier server left in line, or its owner sent again from the Chat: a goal's turns start from its record, and
    // only when it puts them in line itself.
    if (mine === undefined || mine.ran !== undefined || mine.turn.session_id !== command.session_id) {
      await queue.cancel(command.session_id, turn_id);
      return { turn_id };
    }
    const { goal, source, session_id, message, shown, opens } = mine.turn;
    const model_pref = chosenModelPref(goal.work?.model, deps.modelPrefFor);
    mine.turn.begun(turn_id);
    mine.ran = deps.runTurn({
      session_id, message: shown, model_message: message, picker_state: { current: 'self' }, model_routing_snapshot: queue.routing(session_id), time_zone: deps.timeZone(),
      ...(model_pref !== undefined ? { model_pref } : {}),
      goal_turn: source, ...(opens.length > 0 ? { goal_opens: opens } : {}), queue_turn_id: turn_id, assert_active: assertActive, complete_turn: complete,
    });
    return mine.ran;
  });

  return {
    run: async (turn) => {
      const { session_id, source: { goal_id, wake_id } } = turn;
      const mine: { readonly turn: GoalTurn; ran?: Promise<ChatTurnAck> } = { turn };
      waited.set(wake_id, mine);
      try {
        let turn_id: string;
        try {
          queue.ensureSession(session_id, turn.goal.words);
          ({ turn_id } = await queue.submit({ family: GOAL_TURN_QUEUE_FAMILY, session_id, message: turn.shown, input: { wake_id } }, randomUUID(), true));
        } catch (error) {
          deps.log?.('a goal\'s turn could not be put in its Chat\'s line', { goal_id, error: error instanceof Error ? error.message : String(error) });
          return { kind: 'refused' };
        }
        const how = await queue.ended(turn_id);
        if (how === 'closed') return { kind: 'cut' };
        // The queue marks a turn completed as its answer is stored, a moment before the turn says whether a model answered.
        const answered = await mine.ran?.then((ack) => ack.answered === true, () => false);
        if (how === 'cancelled' || how === 'gone') return { kind: 'stopped' };
        if (how !== 'completed' || answered !== true) return { kind: 'failed' };
        const text = await deps.said(session_id, turn_id).catch(() => undefined);
        // ⛔ Chat takes an answer of notes alone (`AIOutput.events`) for one. Without a word, and with no end of its own, it did nothing here.
        if (text?.trim() === '') return { kind: 'failed' };
        // Out of rounds with work left, it said nothing itself: those are Recued's words, for a chat its owner writes in.
        return { kind: 'answered', ...(text !== undefined && !isToolBudgetExhaustedAnswer(text) ? { text } : {}) };
      } finally { waited.delete(wake_id); }
    },
    stop: (session_id, turn_id) => queue.cancel(session_id, turn_id),
  };
};
