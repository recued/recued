/** D-410 §15.5 — on an AI automation's ask sent to a messenger, a line that says how many more asks of its kind wait in
 *  Approvals: "2 more like this wait in Approvals." The owner first chose a link to their selection (2026-12-17: "a link
 *  to the selection, not a button"), then kept D-336 the same day ("Name only"): a messenger's ask sends no address and
 *  no id through Telegram or Slack, so the line names the page and links nothing. It needs no public address, then, and
 *  shows whenever others of its kind wait. The messenger keeps only this ask's own answers; approving every ask of one kind
 *  stays the Approvals page's selection in the paired app, so a press in a group approves nothing.
 *
 *  The kind is the one its card shows (`createAskKindReader`): the automation, the action's term and the case's rank. */
import type { AiAutomationAskKind } from '@recued/contracts';
import type { NotificationBlock, PendingAsk } from '@recued/notification';
import { createAskKindReader, type AskAiAutomationDeps } from '../history-handler.js';

/** The line: how many others of its kind wait, and where. Names the page, never an address. */
export const aiAutomationAskKindLineWords = (others: number): string =>
  `${String(others)} more like this ${others === 1 ? 'waits' : 'wait'} in Approvals.`;

export interface AskKindLineDeps {
  /** The asks still unresolved (the notification block's `listOpenAsks`). */
  readonly waitingAsks: () => Promise<readonly PendingAsk[]>;
  /** An ask's kind as its card shows it; null for an ask that has none. */
  readonly kindOf: (ask: PendingAsk) => Promise<{ readonly kind: AiAutomationAskKind } | null>;
}

/** The line for one ask as it goes: undefined for an ask of no kind, or one alone of its kind. "More" counts the others:
 *  the asks still open whose kind is this one's. */
export const createAskKindLine = (deps: AskKindLineDeps) => async (ask_id: string): Promise<string | undefined> => {
  const waiting = (await deps.waitingAsks()).filter((each) => each.status === 'open');
  const ask = waiting.find((each) => each.ask_id === ask_id);
  if (ask === undefined) return undefined;
  const own = await deps.kindOf(ask);
  if (own === null) return undefined;
  let others = 0;
  for (const each of waiting) {
    if (each.ask_id !== ask_id && (await deps.kindOf(each))?.kind.key === own.kind.key) others += 1;
  }
  return others === 0 ? undefined : aiAutomationAskKindLineWords(others);
};

/** The line as the server composes it (`compose-listeners.ts`; the composed tests' server calls this same function): the
 *  asks the block keeps, each read as its card's kind is (`createAskKindReader`), and a call held a moment ago by its
 *  note (`heldCallOf`) while the log has no entry of it yet. Undefined while the server has no block or no asks' kinds
 *  to read: then no ask carries a line. */
export const composeAskKindLine = (input: {
  readonly block: Pick<NotificationBlock, 'listOpenAsks'> | undefined;
  readonly askDeps: AskAiAutomationDeps | undefined;
  readonly heldCallOf: (hold_run_id: string) => ReturnType<NonNullable<AskAiAutomationDeps['actionByHold']>> | undefined;
}): ((ask_id: string) => Promise<string | undefined>) | undefined => {
  const { block, askDeps } = input;
  if (block === undefined || askDeps === undefined) return undefined;
  return createAskKindLine({
    waitingAsks: () => block.listOpenAsks(),
    kindOf: createAskKindReader({
      ...askDeps,
      actionByHold: (hold_run_id) => askDeps.actionByHold?.(hold_run_id) ?? input.heldCallOf(hold_run_id) ?? null,
    }),
  });
};
