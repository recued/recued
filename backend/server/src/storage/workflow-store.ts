/** D-410 ruling 23, step 23b — WORKFLOWS AND THEIR KNOTS (`Workflow`, `WorkflowKnot`, contracts; spec §20.1, §20.7).
 *
 *  A record's workflow is kept from its first knot: one per record in each place it lives (a dish group, or a dish on
 *  its own), reused for every later event on the record. An occurrence's workflow (a schedule's run, a run by hand)
 *  is kept only once a second knot joins it, so a run that starts nothing keeps nothing here and the tables grow with
 *  workflows of more than one knot, never with every timer's tick. Its id is its first knot's chain id.
 *
 *  Step 23c — each knot keeps its end (`endKnot`), and each workflow its state as last checked (`setState`, by
 *  `workflow-states.ts`): a knot joining sets it moving, and a record's next event opens one that ended again, as a
 *  new branch (§20.2).
 *
 *  Kept `RUN_DECISION_KEEP_MS` after a workflow's newest knot, as the decisions and exits that explain it are; pruned
 *  as knots come, at most hourly. */
import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  RUN_DECISION_KEEP_MS, WORKFLOW_ID_PREFIX, isWorkflowRecordRef, isWorkflowState, workflowRecordKey,
  type RunExitReason, type Workflow, type WorkflowEnd, type WorkflowKnot, type WorkflowRecordRef, type WorkflowStall,
  type WorkflowState,
} from '@recued/contracts';

const WORKFLOWS = 'workflows';
const KNOTS = 'workflow_knots';
const PRUNE_EVERY_MS = 3_600_000;

/** A knot to keep: its time defaults to now. */
export type WorkflowKnotInput = Omit<WorkflowKnot, 'at'> & { readonly at?: number };

export interface WorkflowStore {
  /** The record's workflow in `container`: the one kept, else a new one opened now. */
  recordWorkflow(input: { readonly container: string; readonly record: WorkflowRecordRef; readonly at?: number }): Workflow;
  /** An occurrence's workflow, kept as a second knot joins it: the one kept under `workflow_id`, else a new one. */
  occurrenceWorkflow(input: { readonly workflow_id: string; readonly container: string; readonly at?: number }): Workflow;
  /** Keep a knot of a kept workflow: a second for the same chain changes nothing. Returns the knot as kept. A knot
   *  that is still going sets its workflow moving; on a record's workflow, a new branch (a knot its record's event
   *  started) opens it again when it ended. */
  join(knot: WorkflowKnotInput): WorkflowKnot;
  knotOf(chain_id: string): WorkflowKnot | undefined;
  get(workflow_id: string): Workflow | undefined;
  /** A workflow's knots, oldest first. */
  knotsOf(workflow_id: string): WorkflowKnot[];
  /** D-410 ruling 23, step 23c — keep a knot's end, once: a second changes nothing. The knot as kept; undefined when
   *  the chain is no knot of a kept workflow. */
  endKnot(chain_id: string, exit: { readonly reason: RunExitReason; readonly at?: number }): WorkflowKnot | undefined;
  /** D-410 ruling 23, step 23d — a knot withdrawn for a newer version: the knot that replaced it, kept on it. */
  setReplacedBy(chain_id: string, by: string): WorkflowKnot | undefined;
  /** D-410 ruling 23, step 23c — a workflow's state as checked: its end and its stall are what is given, else none. */
  setState(workflow_id: string, next: {
    readonly state: WorkflowState; readonly at?: number; readonly end?: WorkflowEnd; readonly stall?: WorkflowStall;
  }): Workflow | undefined;
  /** D-410 ruling 23, step 23c — a record's workflows, one in each place it lives. */
  forRecord(record: WorkflowRecordRef): Workflow[];
  /** D-410 ruling 23, step 23c — the workflows in a state, the longest in it first. */
  inState(state: WorkflowState, limit?: number): Workflow[];
  /** D-410 ruling 23, step 23c — workflows not ended, the longest unchecked first, for the sweep. */
  unended(limit: number): Workflow[];
}

const parsed = <T>(data: string, guard: (value: unknown) => value is T): T | undefined => {
  try {
    const value: unknown = JSON.parse(data);
    return guard(value) ? value : undefined;
  } catch {
    return undefined;
  }
};
const isKnot = (value: unknown): value is WorkflowKnot => value !== null && typeof value === 'object'
  && typeof (value as WorkflowKnot).chain_id === 'string' && typeof (value as WorkflowKnot).workflow_id === 'string'
  && typeof (value as WorkflowKnot).branch_id === 'string' && typeof (value as WorkflowKnot).at === 'number';
const isWorkflowBody = (value: unknown): value is Omit<Workflow, 'last_at'> => value !== null && typeof value === 'object'
  && typeof (value as Workflow).workflow_id === 'string' && typeof (value as Workflow).container === 'string'
  && ((value as Workflow).entry === 'record' || (value as Workflow).entry === 'occurrence')
  && ((value as Workflow).record === undefined || isWorkflowRecordRef((value as Workflow).record))
  && ((value as Workflow).state === undefined || isWorkflowState((value as Workflow).state));

type Row = { data: string; last_at: number };

export const createWorkflowStore = (
  db: Database.Database, opts: { readonly now?: () => number } = {},
): WorkflowStore => {
  const now = opts.now ?? Date.now;
  db.exec(`CREATE TABLE IF NOT EXISTS ${WORKFLOWS} (
    workflow_id TEXT PRIMARY KEY,
    container TEXT NOT NULL,
    record_key TEXT,
    last_at INTEGER NOT NULL,
    data TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS ${WORKFLOWS}_record ON ${WORKFLOWS} (container, record_key) WHERE record_key IS NOT NULL;
  CREATE INDEX IF NOT EXISTS ${WORKFLOWS}_last ON ${WORKFLOWS} (last_at);
  CREATE INDEX IF NOT EXISTS ${WORKFLOWS}_record_key ON ${WORKFLOWS} (record_key) WHERE record_key IS NOT NULL;
  CREATE INDEX IF NOT EXISTS ${WORKFLOWS}_state ON ${WORKFLOWS} (json_extract(data, '$.state'));
  CREATE TABLE IF NOT EXISTS ${KNOTS} (
    chain_id TEXT PRIMARY KEY,
    workflow_id TEXT NOT NULL,
    at INTEGER NOT NULL,
    data TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ${KNOTS}_workflow ON ${KNOTS} (workflow_id, at);`);
  const insertWorkflow = db.prepare(
    `INSERT OR IGNORE INTO ${WORKFLOWS} (workflow_id, container, record_key, last_at, data) VALUES (?, ?, ?, ?, ?)`);
  const byRecord = db.prepare(`SELECT data, last_at FROM ${WORKFLOWS} WHERE container = ? AND record_key = ?`);
  const byRecordKey = db.prepare(`SELECT data, last_at FROM ${WORKFLOWS} WHERE record_key = ? ORDER BY rowid`);
  const byId = db.prepare(`SELECT data, last_at FROM ${WORKFLOWS} WHERE workflow_id = ?`);
  const byState = db.prepare(`SELECT data, last_at FROM ${WORKFLOWS} WHERE json_extract(data, '$.state') = ?
    ORDER BY json_extract(data, '$.state_at'), rowid LIMIT ?`);
  const notEnded = db.prepare(`SELECT data, last_at FROM ${WORKFLOWS}
    WHERE json_extract(data, '$.state') IS NULL OR json_extract(data, '$.state') != 'ended'
    ORDER BY COALESCE(json_extract(data, '$.checked_at'), 0), rowid LIMIT ?`);
  const writeData = db.prepare(`UPDATE ${WORKFLOWS} SET data = ? WHERE workflow_id = ?`);
  const touch = db.prepare(`UPDATE ${WORKFLOWS} SET last_at = MAX(last_at, ?) WHERE workflow_id = ?`);
  const insertKnot = db.prepare(`INSERT OR IGNORE INTO ${KNOTS} (chain_id, workflow_id, at, data) VALUES (?, ?, ?, ?)`);
  const writeKnot = db.prepare(`UPDATE ${KNOTS} SET data = ? WHERE chain_id = ?`);
  const knotById = db.prepare(`SELECT data FROM ${KNOTS} WHERE chain_id = ?`);
  const knotsByWorkflow = db.prepare(`SELECT data FROM ${KNOTS} WHERE workflow_id = ? ORDER BY at, rowid`);
  const pruneKnots = db.prepare(`DELETE FROM ${KNOTS}
    WHERE workflow_id IN (SELECT workflow_id FROM ${WORKFLOWS} WHERE last_at < @cutoff)
       OR (at < @cutoff AND workflow_id NOT IN (SELECT workflow_id FROM ${WORKFLOWS}))`);
  const pruneWorkflows = db.prepare(`DELETE FROM ${WORKFLOWS} WHERE last_at < @cutoff`);
  let prunedAt = 0;

  const maybePrune = (at: number): void => {
    if (at - prunedAt < PRUNE_EVERY_MS) return;
    prunedAt = at;
    const cutoff = at - RUN_DECISION_KEEP_MS;
    db.transaction(() => {
      pruneKnots.run({ cutoff });
      pruneWorkflows.run({ cutoff });
    })();
  };

  const workflowOf = (row: Row | undefined): Workflow | undefined => {
    if (row === undefined) return undefined;
    const body = parsed(row.data, isWorkflowBody);
    return body === undefined ? undefined : { ...body, last_at: row.last_at };
  };
  const read = (workflow_id: string): Workflow | undefined => workflowOf(byId.get(workflow_id) as Row | undefined);
  const knotOf = (chain_id: string): WorkflowKnot | undefined => {
    const row = knotById.get(chain_id) as { data: string } | undefined;
    return row === undefined ? undefined : parsed(row.data, isKnot);
  };
  /** A workflow's kept body: everything but `last_at`, which its own column holds. */
  const writeBody = (workflow: Workflow): void => {
    const { last_at: _last, ...body } = workflow;
    writeData.run(JSON.stringify(body), workflow.workflow_id);
  };
  const without = (workflow: Workflow): Workflow => {
    const { end: _end, stall: _stall, ...rest } = workflow;
    return rest;
  };
  const many = (rows: Row[]): Workflow[] => rows.flatMap((row) => workflowOf(row) ?? []);

  return {
    recordWorkflow: ({ container, record, at: given }) => {
      const at = given ?? now();
      const key = workflowRecordKey(record);
      const kept = workflowOf(byRecord.get(container, key) as Row | undefined);
      if (kept !== undefined) return kept;
      const body: Omit<Workflow, 'last_at'> = {
        workflow_id: `${WORKFLOW_ID_PREFIX}${randomUUID()}`, entry: 'record', container, record, opened_at: at,
      };
      insertWorkflow.run(body.workflow_id, container, key, at, JSON.stringify(body));
      maybePrune(at);
      return workflowOf(byRecord.get(container, key) as Row | undefined) ?? { ...body, last_at: at };
    },
    occurrenceWorkflow: ({ workflow_id, container, at: given }) => {
      const at = given ?? now();
      const body: Omit<Workflow, 'last_at'> = { workflow_id, entry: 'occurrence', container, opened_at: at };
      insertWorkflow.run(workflow_id, container, null, at, JSON.stringify(body));
      maybePrune(at);
      return read(workflow_id) ?? { ...body, last_at: at };
    },
    join: (input) => {
      const at = input.at ?? now();
      const knot: WorkflowKnot = { ...input, at };
      db.transaction(() => {
        const added = insertKnot.run(knot.chain_id, knot.workflow_id, at, JSON.stringify(knot)).changes > 0;
        touch.run(at, knot.workflow_id);
        const workflow = added && knot.ended_at === undefined ? read(knot.workflow_id) : undefined;
        if (workflow === undefined) return;
        // Step 23c — a knot going sets its workflow moving. One its record or the owner ended stays so, unless this is
        // its record's next event, a new branch, which opens it again (§20.2); one whose knots had all ended moves.
        const newBranch = workflow.entry === 'record' && knot.branch_id === knot.chain_id;
        if (workflow.state === 'ended' && workflow.end?.by !== 'knots' && !newBranch) return;
        writeBody({ ...without(workflow), state: 'moving', state_at: at });
      })();
      maybePrune(at);
      return knotOf(knot.chain_id) ?? knot;
    },
    knotOf,
    get: read,
    knotsOf: (workflow_id) => (knotsByWorkflow.all(workflow_id) as Array<{ data: string }>)
      .flatMap((row) => parsed(row.data, isKnot) ?? []),
    endKnot: (chain_id, exit) => {
      const knot = knotOf(chain_id);
      if (knot === undefined || knot.ended_at !== undefined) return knot;
      const ended: WorkflowKnot = { ...knot, ended_at: exit.at ?? now(), reason: exit.reason };
      writeKnot.run(JSON.stringify(ended), chain_id);
      return ended;
    },
    setReplacedBy: (chain_id, by) => {
      const knot = knotOf(chain_id);
      if (knot === undefined || knot.replaced_by !== undefined) return knot;
      const replaced: WorkflowKnot = { ...knot, replaced_by: by };
      writeKnot.run(JSON.stringify(replaced), chain_id);
      return replaced;
    },
    setState: (workflow_id, next) => {
      const workflow = read(workflow_id);
      if (workflow === undefined) return undefined;
      const at = next.at ?? now();
      const updated: Workflow = {
        ...without(workflow), state: next.state,
        // The time it came to this state: kept while it stays in it.
        state_at: workflow.state === next.state && workflow.state_at !== undefined ? workflow.state_at : at,
        ...(next.end !== undefined ? { end: next.end } : {}),
        ...(next.stall !== undefined ? { stall: next.stall } : {}),
      };
      const checked: Workflow = { ...updated, checked_at: at };
      writeBody(checked);
      return checked;
    },
    forRecord: (record) => many(byRecordKey.all(workflowRecordKey(record)) as Row[]),
    inState: (state, limit = 500) => many(byState.all(state, limit) as Row[]),
    unended: (limit) => many(notEnded.all(limit) as Row[]),
  };
};
