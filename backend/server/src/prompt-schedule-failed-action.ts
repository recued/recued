/** 2026-12-25 — which action of a scheduled request failed, and why, for its failure notice.
 *
 *  The notice said that the request "reported a failure or an interrupted run" and to open its conversation, so on a phone
 *  nobody could tell a mailbox that refused its password from a calendar that was not connected. The conversation keeps
 *  both: the action, and the error's own words, sealed there. They are read when the notice goes out.
 *
 *  ⛔ The reason goes into the message that is sent, as an answer does (D-338 slice 2), and never into the notice's line in
 *  the history, which is kept unsealed (`promptScheduleFailureMessage`): that names the action only. */

import { tier1CallTitle, type ChatPlanRecord } from '@recued/contracts';
import { failedActionWhy } from './chat-failed-run-outcome.js';
import { toolCallArgsFromRow, toolResultFromRow } from './chat-tool-row.js';
import { failureDetailForRecord } from './chat-turn-executor.js';
import type { PromptScheduleFailureNotice, PromptScheduleFailureSignal } from './prompt-schedule-health.js';
import type { ChatStore } from './storage/chat-store.js';

export interface PromptScheduleFailedAction {
  /** As its owner knows it: the workflow's name, or what the call does ("Send an email"). Absent when nothing names it. */
  readonly title?: string;
  /** The error's own words, on one line. */
  readonly why?: string;
  /** It started, and nothing says how it ended. */
  readonly unknown?: true;
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

/** The error of a call's saved result: a run's, the call's own, or the first one of a run that ended after its approval. */
const detailOf = (result: Record<string, unknown> | undefined): string | undefined => {
  if (result === undefined) return undefined;
  const first = Array.isArray(result.errors) ? record(result.errors[0]) : record(result.error);
  return [record(result.run_failed)?.detail, result.detail, first?.message, result.error]
    .find((said): said is string => typeof said === 'string' && said.trim() !== '');
};
const whyOf = (detail: string | undefined): { why?: string } => {
  const why = detail === undefined ? undefined : failedActionWhy(failureDetailForRecord(detail));
  return why === undefined ? {} : { why };
};

export const readPromptScheduleFailedAction = async (
  notice: Pick<PromptScheduleFailureNotice, 'session_id' | 'plan_id' | 'message_id'>,
  signal: Pick<PromptScheduleFailureSignal, 'turn_id'> | undefined,
  deps: {
    readonly store: Pick<ChatStore, 'listMessagePage' | 'toolCalls'>;
    readonly readPlans: (session: string, turn: string) => Promise<ReadonlyArray<ChatPlanRecord>>;
    /** An installed recipe's name (`recipeToolTitle`). */
    readonly recipeTitle?: ((recipe_ref: string) => string | undefined) | undefined;
  },
): Promise<PromptScheduleFailedAction | undefined> => {
  if (notice.plan_id !== null && signal !== undefined) {
    const saved = (await deps.readPlans(notice.session_id, signal.turn_id)).find(({ plan }) => plan.plan_id === notice.plan_id);
    if (saved === undefined) return undefined;
    const { plan, execution } = saved;
    const title = tier1CallTitle(plan.tool, plan.args, plan.value_labels) ?? deps.recipeTitle?.(plan.tool);
    return { ...(title === undefined ? {} : { title }),
      ...(execution?.status === 'failed' ? whyOf(execution.detail) : { unknown: true as const }) };
  }
  const call = notice.message_id === null ? undefined : deps.store.toolCalls?.get(notice.message_id);
  if (call === undefined) return undefined;
  const row = async (id: string): Promise<string | undefined> =>
    (await deps.store.listMessagePage(notice.session_id, 1, undefined, { around_message_id: id })).messages.find(message => message.id === id)?.content;
  const title = call.recipe_name ?? tier1CallTitle(call.tool_name, toolCallArgsFromRow(await row(call.message_id) ?? '', call.tool_name));
  if (call.state !== 'failed') return { ...(title === undefined ? {} : { title }), unknown: true };
  // A call that waited for its approval settles in its run's own row.
  const saved = await row(`${call.message_id}:result`) ?? (call.run_id === undefined ? undefined : await row(`settle:${call.run_id}`));
  return { ...(title === undefined ? {} : { title }), ...whyOf(detailOf(saved === undefined ? undefined : toolResultFromRow(saved))) };
};
