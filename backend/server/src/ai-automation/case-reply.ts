/** D-410 slice 4a, part 1's fourth step — the case's reply (`case.reply`, §3.3, §7; ruling 11).
 *
 *  - **Reachable by name, listed nowhere.** The tool registry answers `case.reply` by name, so the chat's gate finds
 *    it and a held reply resumes once the owner approves it (`dispatchResumedTier1Call` runs it through the raw
 *    registry). `list()` never shows it, so neither the owner's chat, `tools.search`, the MCP wire nor a door's grant
 *    picker offers it; the automation's turn is given it by its own catalog (`AI_AUTOMATION_ONLY_TOOL_ENTRIES`).
 *  - **Only an automation's own turn runs it**: a source that carries an automation and no contract. Anything else is
 *    refused here, and earlier at the chat's dispatch, before any ask.
 *  - **Never twice.** Each send carries one reconciliation id per thing it settles (the email it answers, or the
 *    reminder that follows it up), so the mail collection's send claim (D-207) refuses to send the same answer twice,
 *    and the copy that lands back in the mailbox is known as the automation's own (`isAiAutomationReplyReconciliationId`
 *    and the claim), never as the owner answering.
 *
 *  Spec: D-410 §3.3, §5, §7, §12 (slice 4a), §15.2, §15.4. */
import { createHash } from 'node:crypto';

import {
  AI_AUTOMATION_ONLY_TOOL_ENTRIES,
  aiAutomationOf,
  executionSourceContractId,
  isAiAutomationOnlyTool,
  type ChatDispatchContext,
  type ChatDispatchResult,
  type ExecutionSource,
  type InternalToolRegistry,
} from '@recued/contracts';

import { AI_AUTOMATION_ONLY_TOOL_REFUSED } from './turn-text.js';

/** Every reply's reconciliation id starts so. */
export const AI_AUTOMATION_REPLY_RECONCILIATION_PREFIX = 'ai-automation-reply:';

/** The reconciliation id a case's reply is sent with: the same on every attempt at the same answer, so the send claim
 *  never lets it go twice. */
export const aiAutomationReplyReconciliationId = (case_id: string, settles: string): string =>
  `${AI_AUTOMATION_REPLY_RECONCILIATION_PREFIX}${createHash('sha256').update(`${case_id}\n${settles}`).digest('hex').slice(0, 32)}`;

/** Whether a stored message's reconciliation id is a case's reply's. ⛔ Its header is anyone's to write: a message is
 *  the automation's own only when Recued's own send claims hold the id too (`sentByRecued`). */
export const isAiAutomationReplyReconciliationId = (value: unknown): value is string =>
  typeof value === 'string' && value.startsWith(AI_AUTOMATION_REPLY_RECONCILIATION_PREFIX);

/** Whether a source is an automation's own turn: one carrying an automation and no contract. */
export const isAiAutomationTurnCall = (source: ExecutionSource | undefined): boolean =>
  source !== undefined && aiAutomationOf(source) !== undefined && executionSourceContractId(source) === undefined;

/** 2026-12-25 — a write its cell let run, as its automation's log knows it: what it came to is told by it. */
export interface AiAutomationRun {
  readonly source: ExecutionSource;
  readonly turn_id: string;
  readonly tool_name: string;
  readonly args_hash: string;
}

/** What runs one of the automation's own tools: does it, or says why not. */
export type AiAutomationToolHandler = (args: unknown, ctx: ChatDispatchContext) => Promise<ChatDispatchResult>;

/** The handler for each of the automation's own tools, by its name (`AI_AUTOMATION_ONLY_TOOL_ENTRIES`). */
export type AiAutomationToolHandlers = Readonly<Record<string, AiAutomationToolHandler>>;

/** The raw tool registry with the automation's own tools: answered by name and run for an automation's turn alone,
 *  never listed. Applied to the raw registry, under the chat's wrappers and the MCP door, so a held reply resumes.
 *  ⛔ Each tool runs its own handler, found by its name: a tool with none is refused, never handed to another's. */
export const wrapRegistryWithAiAutomationTools = (
  inner: InternalToolRegistry,
  handlers: AiAutomationToolHandlers,
): InternalToolRegistry => {
  const entries = new Map(AI_AUTOMATION_ONLY_TOOL_ENTRIES.map((entry) => [entry.name, entry]));
  return {
    ...inner,
    getByName: (name, view) => entries.get(name) ?? inner.getByName(name, view),
    dispatch: async (name, args, ctx) => {
      if (!isAiAutomationOnlyTool(name)) return inner.dispatch(name, args, ctx);
      const handler = Object.hasOwn(handlers, name) ? handlers[name] : undefined;
      if (!isAiAutomationTurnCall(ctx.execution_source) || handler === undefined) {
        return { ok: false, reason: 'unknown_tool', detail: AI_AUTOMATION_ONLY_TOOL_REFUSED };
      }
      return handler(args, ctx);
    },
    // `checkBeforeAsking`, `askValueLabels` and `askNotices` stay the raw registry's, which answers nothing for a name
    // outside the Tier-1 list: a reply's own refusals come before the gate (`prepareCall`).
  };
};
