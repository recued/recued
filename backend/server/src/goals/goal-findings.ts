/** D-419 §5.13 — what a goal's automations found, for its next turn. A recipe's is what its run showed, kept with the goal as
 *  the run ends well. A scheduled prompt's is its answer, which its own Chat keeps and which is read there. An AI automation
 *  leaves emails and cases, which the goal reads where they are.
 *
 *  ⛔ Information with its source: never its owner's word, and never an instruction. An automation may have read a web page or a
 *  stranger's email before it wrote it. */

import { GOAL_RESULT_TEXT_MAX, GOAL_RESULT_TOOL, goalAutomationKey, type Goal } from '@recued/contracts';

import { answerOutsideApp } from '../chat-answer-outside-app.js';
import { isToolBudgetExhaustedAnswer } from '../chat-turn-budget.js';
import { promptRanToItsEnd } from '../prompt-schedule-outcome.js';
import type { PromptSchedules } from '../prompt-schedules.js';
import type { ChatStore } from '../storage/chat-store.js';
import { namesAddress } from './goal-email.js';
import type { GoalFinding, GoalStore, GoalWorkState } from './goal-store.js';

/** One thing an automation found, by an id that opens it whole. `missing`: how many before it nobody kept, or that there may be some. */
export interface GoalFound { readonly id: string; readonly at: number; readonly text: string; readonly missing?: number | 'maybe' }
/** What is new to a turn, by the automation, the newest first; and what it will have read once it came to its end. */
export interface GoalFoundNow {
  readonly by: ReadonlyMap<string, readonly GoalFound[]>;
  readonly heard: readonly Pick<GoalFinding, 'finding_id' | 'at'>[];
  readonly answers_read: NonNullable<GoalWorkState['answers_read']>;
  /** The Chats of the scheduled prompts that were asked. */
  readonly chats: readonly string[];
}

/** The answers of the last runs of a scheduled prompt, the newest first, each read only when it is wanted. */
export interface PromptAnswers {
  readonly last: readonly { readonly id: string; readonly read: () => Promise<{ readonly at: number; readonly text: string } | undefined> }[];
  /** There were runs before these. */
  readonly more: boolean;
  /** Its own Chat, where each of its runs is a turn. */
  readonly chat_session_id?: string;
}

/** Read in the prompt's own Chat, by what became of each of its runs: one that failed or waits for a yes has found nothing yet. */
export const readPromptAnswers = (deps: {
  readonly schedules: () => Pick<PromptSchedules, 'runs'> | undefined;
  readonly chat: () => Pick<ChatStore, 'listMessagePage'> | undefined;
  /** Whether an answer is only what the chat says where its model gave none. */
  readonly unanswered: (text: string) => boolean;
}) => async (schedule_id: string): Promise<PromptAnswers> => {
  const page = await deps.schedules()?.runs({ schedule_id });
  const last = (page?.runs ?? []).flatMap(({ outcome }) => {
    const id = promptRanToItsEnd(outcome) ? outcome.message_id : undefined;
    return id === undefined ? [] : [{ id, read: async () => {
      const answer = (await deps.chat()?.listMessagePage(page!.session_id, 1, undefined, { around_message_id: id }))?.messages.find((one) => one.id === id);
      // ⛔ Recued's own words in the place of an answer are nothing that was found.
      return answer?.role !== 'assistant' || isToolBudgetExhaustedAnswer(answer.content) || deps.unanswered(answer.content) ? undefined : { at: answer.ts, text: answerOutsideApp(answer.content) };
    } }];
  });
  return { last, more: (page?.next_cursor ?? null) !== null, ...(page !== undefined ? { chat_session_id: page.session_id } : {}) };
};

export interface GoalFindingsDeps {
  readonly store: Pick<GoalStore, 'countedFor' | 'found' | 'findings'>;
  readonly answers: (schedule_id: string) => Promise<PromptAnswers>;
  /** Whether Recued works on a goal now: what one that only watches would find, nobody reads. */
  readonly works: (goal_id: string) => boolean;
  readonly log?: (message: string, detail?: Record<string, unknown>) => void;
}

const kept = (text: string): string => {
  if (text.length <= GOAL_RESULT_TEXT_MAX) return text;
  const note = `\n… (cut here: the whole of it has ${text.length.toLocaleString('en-US')} characters)`;
  return `${text.slice(0, GOAL_RESULT_TEXT_MAX - note.length).trimEnd()}${note}`;
};

export const createGoalFindings = ({ store, answers, works, log }: GoalFindingsDeps) => {
  // ⛔ One that is gone or cannot be read costs nothing of what the others found.
  const unread = (goal_id: string, schedule_id: string, error: unknown): void => {
    log?.('what a scheduled prompt found is not known to its goal', { goal_id, schedule_id, error: error instanceof Error ? error.message : String(error) });
  };
  /** From when on what a prompt answers is the goal's: what it found before it was in the goal is not. */
  const from = (goal: Goal, since: number): number => Math.max(since, goal.started_at ?? 0);
  /** What a scheduled prompt answered after `from` that no turn has read, and all of its last answers by their ids. */
  const answered = async (schedule_id: string, from: number, known: readonly string[] | undefined):
  Promise<{ readonly found: GoalFound[]; readonly ids: string[]; readonly chat?: string | undefined }> => {
    const { last, more, chat_session_id: chat } = await answers(schedule_id); const found: GoalFound[] = [];
    for (const { id, read } of last) {
      const one = known?.includes(id) === true ? undefined : await read();
      if (one !== undefined && one.at > from && one.text.trim() !== '') found.push({ id, at: one.at, text: kept(one.text.trim()) });
    }
    // Not one of its last is known or from before: what came before them may be new too.
    if (more && found.length > 0 && found.length === last.length) found.push({ ...found.pop()!, missing: 'maybe' });
    return { found, ids: last.map(({ id }) => id), chat };
  };
  return {
    /** A run of an automation ended well. Kept for each running goal it counts for and that Recued works on: those are returned. ⛔ `text`
     *  is asked for only then: nothing is made of what any other run showed. */
    ran: (dish_id: string, at: number, text: () => string): readonly string[] => {
      const automation = goalAutomationKey({ kind: 'dish', dish_id }); const goals = store.countedFor(automation).filter(works);
      const shown = goals.length === 0 ? '' : kept(text().trim());
      if (shown === '') return [];
      for (const goal_id of goals) store.found(goal_id, automation, { at, text: shown });
      return goals;
    },
    /** What is new to a turn that begins now. `read`: the answers its turns so far have read. */
    since: async (goal: Goal, read: GoalWorkState['answers_read']): Promise<GoalFoundNow> => {
      const by = new Map<string, readonly GoalFound[]>(); const answers_read: Record<string, readonly string[]> = {}; const shown = store.findings(goal.goal_id); const chats: string[] = [];
      for (const { finding_id: id, automation, at, text, missing } of shown) by.set(automation, [...by.get(automation) ?? [], { id, at, text, ...(missing !== undefined ? { missing } : {}) }]);
      for (const { ref, since } of goal.automations) {
        if (ref.kind !== 'prompt') continue;
        const known = read?.[ref.schedule_id];
        try {
          const { found, ids, chat } = await answered(ref.schedule_id, from(goal, since), known);
          answers_read[ref.schedule_id] = ids; if (chat !== undefined) chats.push(chat);
          if (found.length > 0) by.set(goalAutomationKey(ref), found);
        } catch (error) {
          // What was read of it stays read.
          if (known !== undefined) answers_read[ref.schedule_id] = known;
          unread(goal.goal_id, ref.schedule_id, error);
        }
      }
      return { by, heard: shown.map(({ finding_id, at }) => ({ finding_id, at })), answers_read, chats };
    },
    /** Which automation last found this address, and when: in this turn or in one before it, for as long as that is kept. */
    whoFound: async (goal: Goal, address: string): Promise<{ readonly automation: string; readonly at: number } | undefined> => {
      const all = store.findings(goal.goal_id, true).filter(({ text }) => namesAddress(text, address)).map(({ automation, at }) => ({ automation, at }));
      for (const { ref, since } of goal.automations) {
        if (ref.kind !== 'prompt') continue;
        try {
          for (const { read } of (await answers(ref.schedule_id)).last) {
            const one = await read();
            if (one === undefined || one.at <= from(goal, since) || !namesAddress(one.text, address)) continue;
            all.push({ automation: goalAutomationKey(ref), at: one.at });
            break;
          }
        } catch (error) { unread(goal.goal_id, ref.schedule_id, error); }
      }
      return all.sort((a, b) => b.at - a.at)[0];
    },
  };
};

/** How much of one finding a turn is given at once, and of all of them: the rest it reads by its id. */
const GIVEN = 3_000;
const GIVEN_ALL = 12_000;
/** Less than this of one says nothing. */
const GIVEN_LEAST = 300;

/** What a turn's record has of it, by the automation: the newest of all first, for as long as there is room. */
export const goalFindingsGiven = (by: GoalFoundNow['by'], when: (at: number) => string): ReadonlyMap<string, readonly { readonly when: string; readonly what: string }[]> => {
  let room = GIVEN_ALL; const given = new Map<string, string>();
  for (const { id, text } of [...by.values()].flat().sort((a, b) => b.at - a.at)) {
    const most = Math.min(GIVEN, room); const whole = text.length <= most;
    const part = whole ? text : most < GIVEN_LEAST ? '' : `${text.slice(0, most).trimEnd()}…`;
    room -= part.length;
    given.set(id, whole ? text : part === '' ? `(read it with ${GOAL_RESULT_TOOL}: ${id})` : `${part} (read the rest with ${GOAL_RESULT_TOOL}: ${id})`);
  }
  return new Map([...by].map(([automation, found]) => [automation, found.flatMap(({ id, at, missing }) => [{ when: when(at), what: given.get(id)! },
    // ⛔ Said, or what is here passes for all it found.
    ...(missing === undefined ? [] : [{ when: 'before that', what: missing === 'maybe' ? '(there may be more since your last turn, which is not here)' : `(${String(missing)} more since your last turn, not kept)` }])])]));
};
