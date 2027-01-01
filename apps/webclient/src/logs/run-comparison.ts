import {
  isCommitStatus, isTerminalCommitStatus, runHistoryOutcomeKind, validRunYield,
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

type RecordedWork = Pick<RunAuditSummary, 'run_yield' | 'total_usage'>;

const workEvidence = ({ run_yield, total_usage }: RecordedWork) => {
  const tally = validRunYield(run_yield) ? run_yield : undefined;
  const stop = tally?.stopped_at;
  const ids = tally?.skipped_step_ids;
  const tokens = total_usage?.total_tokens;
  return {
    attempted: tally?.items_total,
    failed: tally?.items_failed,
    ran: tally?.steps_run,
    skipped: tally?.steps_skipped,
    // Older runs lack names. A skipped step without an id still counts.
    names: Array.isArray(ids) && ids.every(id => typeof id === 'string' && id.trim())
      ? ids.length ? [...ids].sort().join(', ') : tally?.steps_skipped === 0 ? 'None' : undefined
      : undefined,
    stop: stop === null ? 'No' : typeof stop === 'string' && stop.trim() ? 'At ' + stop : undefined,
    tokens: tokens !== undefined && Number.isSafeInteger(tokens) && tokens >= 0 ? tokens : undefined,
  };
};

/** Compare the audit snapshots, even when both runs succeeded and every call matched.
 * Item counts are attempts across loops. A zero is not evidence of a failure. */
export const compareRunWork = (earlier: RecordedWork, later: RecordedWork) => {
  const before = workEvidence(earlier);
  const after = workEvidence(later);
  const rows: { label: string; earlier: string | undefined; later: string | undefined }[] = [];
  const add = (label: string, key: keyof typeof before) => {
    if (before[key] !== undefined || after[key] !== undefined) {
      rows.push({ label, earlier: before[key]?.toLocaleString(), later: after[key]?.toLocaleString() });
    }
  };
  add('Items attempted', 'attempted');
  add('Items failed', 'failed');
  add('Steps run', 'ran');
  add('Steps skipped', 'skipped');
  if (before.skipped || after.skipped) add('Recorded skipped steps', 'names');
  if (before.stop !== 'No' || after.stop !== 'No') add('Stopped early', 'stop');
  add('AI tokens', 'tokens');
  const summary = before.attempted && after.attempted === 0
    ? `This run attempted no items. The earlier run attempted ${before.attempted.toLocaleString()}.`
    : undefined;
  return { rows, summary };
};

interface GatewayCallCount {
  decision: RunGatewayCallTraceEntry['decision'];
  verdict: CommitStatus;
  count: number;
}

type RecordedOperation = Pick<RunGatewayCallTraceEntry, 'ingredient' | 'tool' | 'kind' | 'operation' | 'does'>;

/** A call's technical name: its app, and which of its actions it was. What does one thing only goes by itself. */
export const gatewayCallId = ({ ingredient, tool, operation = tool }: Omit<RecordedOperation, 'kind'>): string =>
  operation === ingredient ? ingredient : `${ingredient} / ${operation}`;

interface GatewayOperationDifference extends RecordedOperation {
  earlier: GatewayCallCount[];
  later: GatewayCallCount[];
}

/** A call ID names a single dispatch. Compare recorded outcome counts per
 * operation, independent of dispatch order or IDs across different runs.
 * An app's call from before 2026-12-29 does not say which of its actions it was. With one of those on either side, all
 * calls of that app stay one row, or the same action would stand there twice, once for each run. */
export const compareGatewayOperations = (
  earlier: readonly RunGatewayCallTraceEntry[], later: readonly RunGatewayCallTraceEntry[],
): GatewayOperationDifference[] => {
  const app = ({ ingredient, tool, kind }: RecordedOperation): string => JSON.stringify([ingredient, tool, kind]);
  const unsaid = new Set([...earlier, ...later].filter(({ operation }) => operation === undefined).map(app));
  const operations = new Map<string, RecordedOperation & {
    earlier: Map<string, GatewayCallCount>;
    later: Map<string, GatewayCallCount>;
  }>();
  for (const [side, trace] of [['earlier', earlier], ['later', later]] as const) {
    for (const call of trace) {
      const { ingredient, tool, kind, decision, verdict, does } = call;
      const said = unsaid.has(app(call)) ? undefined : call.operation;
      const id = JSON.stringify([app(call), said]);
      let operation = operations.get(id);
      if (!operation) {
        operation = { ingredient, tool, kind, ...(said !== undefined && { operation: said }), ...(does !== undefined && { does }),
          earlier: new Map(), later: new Map() };
        operations.set(id, operation);
      }
      if (operation.does !== does) delete operation.does; // Several actions in one row: none of their names is right for it.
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
    || a.tool.localeCompare(b.tool) || a.kind.localeCompare(b.kind) || (a.operation ?? '').localeCompare(b.operation ?? ''));
};
