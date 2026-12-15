import { isHeldRunAnchorStatus, RpcError, type RecipeBatchItemState } from '@recued/contracts';
import type { AuditLogStore } from '@recued/storage';
import { releasedAtStop, settleWithin, STOP_GRACE_MS } from './lifecycle/settle-within.js';
import { isRunRefusedForNow } from './pause-approval.js';
import type { ExecuteResponse } from './types.js';

interface BatchWorkerDeps<Row, Input> {
  store: {
    active(): Row[];
    claim(): Row | null;
    bindRun(row: Row, runId: string): boolean;
    settle(row: Row, state: RecipeBatchItemState, detail?: string): unknown;
  };
  auditLog: Pick<AuditLogStore, 'get'>;
  canRun(): boolean;
  isRunActive?(runId: string): boolean;
  prepare(row: Row): Input;
  execute(input: Input, beforeRunStart: (runId: string) => void): Promise<ExecuteResponse>;
  basisChanged: { code: string; message: string };
  retryMessage: string;
  uncertainMessage: string;
}

/** The run-id binding is the durable start boundary. A surviving run stays
 * under its normal approval and audit lifecycle across worker restarts. */
export const createRecipeBatchWorker = <Row extends { run_id: string | null }, Input>(deps: BatchWorkerDeps<Row, Input>) => {
  const { store } = deps;
  const stopping = new AbortController();
  let ticking: Promise<void> | undefined;
  const canRun = () => !stopping.signal.aborted && deps.canRun();

  const reconcile = async (row: Row): Promise<void> => {
    if (!row.run_id) {
      store.settle(row, 'queued');
      return;
    }
    if (deps.isRunActive?.(row.run_id)) return;
    const anchor = await deps.auditLog.get(row.run_id);
    if (deps.isRunActive?.(row.run_id)) return;
    const state = anchor?.commit_status;
    if (isHeldRunAnchorStatus(state)) {
      if (state === 'awaiting_approval' || state === 'awaiting_peer') store.settle(row, state);
    } else if (state === 'succeeded' && (anchor?.run_yield?.items_failed ?? 0) > 0) {
      store.settle(row, 'failed', 'Some items in the run failed. Review the run for its outcome.');
    } else if (state === 'succeeded' || state === 'failed' || state === 'cancelled' || state === 'killed') {
      store.settle(row, state === 'killed' ? 'cancelled' : state);
    } else {
      store.settle(row, 'needs_review', deps.uncertainMessage);
    }
  };

  const run = async (row: Row): Promise<void> => {
    let crossedStart = false;
    try {
      const input = deps.prepare(row);
      const result = await deps.execute(input, runId => {
        if (!canRun()) throw new RpcError('draining', 'The batch will continue when the server is ready.', 503);
        deps.prepare(row);
        if (!store.bindRun(row, runId)) throw new RpcError('conflict', 'This item is no longer queued.', 409);
        crossedStart = true;
      });
      if (result.awaiting_approval) store.settle(row, 'awaiting_approval');
      else if (result.awaiting_peer) store.settle(row, 'awaiting_peer');
      else if (result.success && !result.trigger_skipped && !result.steps.some(step => (step.foreach?.failed ?? 0) > 0)) {
        store.settle(row, 'succeeded');
      } else if (!crossedStart) {
        store.settle(row, 'retryable', deps.retryMessage);
      } else {
        store.settle(row, 'failed', 'Review this run for its outcome.');
      }
    } catch (error) {
      if (crossedStart) store.settle(row, 'needs_review', deps.uncertainMessage);
      else if (isRunRefusedForNow(error)) store.settle(row, 'queued');
      else if (error instanceof RpcError && error.code === deps.basisChanged.code) store.settle(row, 'blocked', deps.basisChanged.message);
      else store.settle(row, 'retryable', deps.retryMessage);
    }
  };

  return {
    tick(): Promise<void> {
      if (ticking || !canRun()) return Promise.resolve();
      ticking = (async () => {
        for (const row of store.active()) await reconcile(row);
        if (!canRun()) return;
        const row = store.claim();
        if (row) await run(row);
      })().finally(() => { ticking = undefined; });
      return releasedAtStop(ticking, stopping.signal, undefined);
    },
    async stop(): Promise<void> {
      stopping.abort();
      if (ticking) await settleWithin(ticking, STOP_GRACE_MS);
    },
  };
};
