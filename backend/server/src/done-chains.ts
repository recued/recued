/** D-410 ruling 22, step 3c — AUTOMATION'S DONE: the chains that finished, newest first, each with who let its held
 *  actions through.
 *
 *  The owner (2026-12-05): "Done next to Logs, first page 7 days, more -> next, ... group one full chain per entry
 *  instead of individual checkpoint, I guess it is the final completed time in this case". A chain is a run, or a call
 *  of the owner's own conversation (by its hold's id), and it is in Done once something of the owner's decided a held
 *  action of it (`run_decisions`): the owner's answer, a colleague's, a check, a lift. A page is the seven days before
 *  `before`, by when each chain finished:
 *  - a run, by its anchor's end; one that is still held or running is not done;
 *  - a call, by its last decision; one whose last word is a colleague's yes is not done (the owner's own approval, or
 *    its re-run, is still to come).
 *  At most `DONE_PAGE_LIMIT` a page, newest first, with how many there were.
 *
 *  D-410 ruling 23, step 23a — a knot's exit, where one is kept, says when and why it ended: a held call is dated by its
 *  exit and Done stops guessing from its last decision, and a held run whose approval expired, which nothing of the
 *  owner's decided, is in Done as nobody having answered. A chain from before exits were kept is read as before. */
import {
  DONE_PAGE_LIMIT, DONE_PAGE_SPAN_MS, isCommitStatus, isTerminalCommitStatus, type DoneChain, type DoneChainWorkflow,
  type DonePage, type RunExitReason,
} from '@recued/contracts';
import type { AuditLogStore } from '@recued/storage';

import type { RunDecisionStore } from './storage/run-decision-store.js';

/** A run ends at or after its last decision: a day's margin finds one whose last decision came just before the page. */
const RUN_END_MARGIN_MS = 24 * 3_600_000;

/** How a chain ended, from its exit's reason. */
const outcomeOfReason = (reason: RunExitReason): DoneChain['outcome'] =>
  reason === 'done' ? 'done' : reason === 'failed' ? 'failed' : 'refused';

export interface DoneChainsDeps {
  readonly runDecisions: Pick<RunDecisionStore,
    'chainsEndingIn' | 'forChains' | 'keptBefore' | 'exitsFor' | 'exitsEndingIn'>;
  /** A chain with an anchor here is a run. Absent ⇒ every chain reads as a call. */
  readonly auditLog?: Pick<AuditLogStore, 'get'>;
  /** D-410 ruling 23, step 23e — the workflow each chain is a knot of (`workflow-views.ts`), so Done shows one entry
   *  per workflow. Absent ⇒ each chain its own. */
  readonly workflowsOf?: (chain_ids: readonly string[]) => ReadonlyMap<string, DoneChainWorkflow>;
}

export const listDoneChains = async (deps: DoneChainsDeps, query: { readonly before: number }): Promise<DonePage> => {
  const before = query.before;
  const from = before - DONE_PAGE_SPAN_MS;
  // The chains last decided in the page, or a day before it, and the ones whose exit is: a held run that expired has
  // an exit and no decision.
  const candidates = new Map<string, number>();
  for (const { chain_id, last_at } of deps.runDecisions.chainsEndingIn(from - RUN_END_MARGIN_MS, before)) {
    candidates.set(chain_id, last_at);
  }
  for (const { chain_id, at } of deps.runDecisions.exitsEndingIn(from - RUN_END_MARGIN_MS, before)) {
    if (!candidates.has(chain_id)) candidates.set(chain_id, at);
  }
  const ids = [...candidates.keys()];
  const decided = deps.runDecisions.forChains(ids);
  const exits = deps.runDecisions.exitsFor(ids);
  const chains: DoneChain[] = [];
  for (const [chain_id, last_at] of candidates) {
    const decisions = decided.get(chain_id) ?? [];
    const exit = exits.get(chain_id);
    if (decisions.length === 0 && exit === undefined) continue;
    const refused = decisions.some((decision) => decision.verdict === 'refused');
    let anchor = null;
    try {
      anchor = deps.auditLog !== undefined ? await deps.auditLog.get(chain_id) : null;
    } catch {
      // A run whose anchor cannot be read now is left for the next look, not shown as a call.
      continue;
    }
    if (anchor !== null) {
      if (!isCommitStatus(anchor.commit_status) || !isTerminalCommitStatus(anchor.commit_status)) continue;
      const finished_at = anchor.finished_at ?? anchor.started_at + anchor.duration_ms;
      if (finished_at < from || finished_at >= before) continue;
      chains.push({
        chain_id, finished_at,
        outcome: exit !== undefined ? outcomeOfReason(exit.reason)
          : refused ? 'refused' : anchor.commit_status === 'succeeded' ? 'done' : 'failed',
        ...(exit !== undefined ? { reason: exit.reason } : {}),
        run: {
          recipe_id: anchor.recipe_id,
          ...(anchor.dish_id !== undefined && anchor.dish_id !== null && anchor.dish_id !== '' ? { dish_id: anchor.dish_id } : {}),
          commit_status: anchor.commit_status,
        },
        decisions,
      });
      continue;
    }
    const conversation = exit?.conversation
      ?? decisions.find((decision) => decision.conversation !== undefined)?.conversation;
    // A call's exit says when and why it ended.
    if (exit !== undefined) {
      if (exit.at < from || exit.at >= before) continue;
      chains.push({
        chain_id, finished_at: exit.at, outcome: outcomeOfReason(exit.reason), reason: exit.reason,
        ...(conversation !== undefined ? { conversation } : {}),
        decisions,
      });
      continue;
    }
    // One from before exits were kept: its last decision, unless that is a colleague's yes.
    const last = decisions[decisions.length - 1]!;
    if (last.by === 'colleague' && last.verdict === 'let_through') continue;
    if (last_at < from) continue;
    chains.push({
      chain_id, finished_at: last_at, outcome: refused ? 'refused' : 'done',
      ...(conversation !== undefined ? { conversation } : {}),
      decisions,
    });
  }
  chains.sort((a, b) => b.finished_at - a.finished_at || a.chain_id.localeCompare(b.chain_id));
  const shown = chains.slice(0, DONE_PAGE_LIMIT);
  let workflows: ReadonlyMap<string, DoneChainWorkflow> = new Map();
  try {
    workflows = deps.workflowsOf?.(shown.map((chain) => chain.chain_id)) ?? workflows;
  } catch {
    // Each chain its own, as before workflows were kept.
  }
  return {
    chains: shown.map((chain) => {
      const workflow = workflows.get(chain.chain_id);
      return workflow !== undefined ? { ...chain, workflow } : chain;
    }),
    from, before, total: chains.length,
    older: deps.runDecisions.keptBefore(from),
  };
};
