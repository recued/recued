import {
  isCommitStatus, isTerminalCommitStatus, runHistoryOutcomeKind,
  type CommitStatus, type PolicyResult, type RunAuditSummary, type RunFeedRow, type RunGatewayCallTraceEntry,
} from '@recued/contracts';

type RunIdentity = Pick<RunAuditSummary, 'run_id' | 'recipe_id' | 'started_at' | 'finished_at' | 'status'>;
type BaselineRun = RunIdentity & Pick<RunFeedRow, 'run_yield' | 'error_category' | 'policy_result'>;

export const canCompareRun = (run: RunIdentity): boolean =>
  typeof run.run_id === 'string' && !!run.run_id.trim() && typeof run.recipe_id === 'string' && !!run.recipe_id.trim()
  && Number.isFinite(run.started_at) && Number.isFinite(run.finished_at)
  && run.finished_at >= run.started_at && isCommitStatus(run.status) && isTerminalCommitStatus(run.status);

export const isEarlierSuccessfulRun = (earlier: BaselineRun, later: RunIdentity): boolean =>
  earlier.run_id !== later.run_id && earlier.recipe_id === later.recipe_id
  && earlier.started_at < later.started_at && canCompareRun(earlier)
  && runHistoryOutcomeKind(earlier) === 'finished'
  && (earlier.policy_result === 'allowed' || earlier.policy_result === 'released-after-approval');

export const matchesComparisonBaseline = (
  expected: RunFeedRow, latest: RunAuditSummary, policy: PolicyResult, later: RunIdentity,
): boolean => latest.run_id === expected.run_id && latest.recipe_id === expected.recipe_id && latest.started_at === expected.started_at
  && latest.finished_at === expected.finished_at && isEarlierSuccessfulRun({ ...latest, policy_result: policy }, later);

interface GatewayCallCount {
  decision: RunGatewayCallTraceEntry['decision'];
  verdict: CommitStatus;
  count: number;
}

interface RecordedOperation {
  ingredient: string;
  tool: string;
  kind: RunGatewayCallTraceEntry['kind'];
}

interface GatewayOperationDifference extends RecordedOperation {
  earlier: GatewayCallCount[];
  later: GatewayCallCount[];
}

/** A call ID names a single dispatch. Compare recorded outcome counts per
 * operation, independent of dispatch order or IDs across different runs. */
export const compareGatewayOperations = (
  earlier: readonly RunGatewayCallTraceEntry[], later: readonly RunGatewayCallTraceEntry[],
): GatewayOperationDifference[] => {
  const operations = new Map<string, RecordedOperation & {
    earlier: Map<string, GatewayCallCount>;
    later: Map<string, GatewayCallCount>;
  }>();
  for (const [side, trace] of [['earlier', earlier], ['later', later]] as const) {
    for (const { ingredient, tool, kind, decision, verdict } of trace) {
      const id = JSON.stringify([ingredient, tool, kind]);
      let operation = operations.get(id);
      if (!operation) {
        operation = { ingredient, tool, kind, earlier: new Map(), later: new Map() };
        operations.set(id, operation);
      }
      const key = JSON.stringify([decision, verdict]);
      const outcome = operation[side].get(key);
      if (outcome) outcome.count++;
      else operation[side].set(key, { decision, verdict, count: 1 });
    }
  }
  const differences: GatewayOperationDifference[] = [];
  for (const { earlier: before, later: after, ...operation } of operations.values()) {
    if (before.size === after.size && [...before].every(([key, entry]) => after.get(key)?.count === entry.count)) continue;
    const counts = (map: Map<string, GatewayCallCount>) => [...map.entries()]
      .sort(([a], [b]) => a.localeCompare(b)).map(([, value]) => value);
    differences.push({ ...operation, earlier: counts(before), later: counts(after) });
  }
  return differences.sort((a, b) => a.ingredient.localeCompare(b.ingredient)
    || a.tool.localeCompare(b.tool) || a.kind.localeCompare(b.kind));
};
