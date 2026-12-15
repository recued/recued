import type Database from 'better-sqlite3';
import {
  RECUED_BUILTIN_SOURCE_ID, RpcError, type Project, type ProjectForecastTask, type ProjectTimeEstimate,
  type ProjectTimeEstimateRequest, type ProjectTimeForecast, type Task,
} from '@recued/contracts';
import { PROJECT_TABLE, TASK_TABLE, type WorkEntityStore } from './storage/work-entity-store.js';

const LOCAL_TASK = RECUED_BUILTIN_SOURCE_ID('task');
const LOCAL_PROJECT = RECUED_BUILTIN_SOURCE_ID('project');
const emptyEstimate: ProjectTimeEstimate = { estimated_minutes: null, revision: 0 };

type EstimateRow = ProjectTimeEstimate & { task_id: string; task_created_at: number };
const taskKey = (id: string, createdAt: number) => JSON.stringify([id, createdAt]);

export const createProjectTimeForecast = (db: Database.Database, work: Pick<WorkEntityStore, 'readProject' | 'readTask'>) => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS project_task_time_estimates (
      project_id TEXT NOT NULL REFERENCES ${PROJECT_TABLE}(id) ON DELETE CASCADE,
      project_created_at INTEGER NOT NULL,
      task_id TEXT NOT NULL REFERENCES ${TASK_TABLE}(id) ON DELETE CASCADE,
      task_created_at INTEGER NOT NULL,
      estimated_minutes INTEGER CHECK (estimated_minutes > 0),
      revision INTEGER NOT NULL,
      PRIMARY KEY (project_id, project_created_at, task_id, task_created_at)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS project_task_time_estimates_task ON project_task_time_estimates(task_id);
  `);
  const estimates = db.prepare<[string, number], EstimateRow>(`
    SELECT task_id,task_created_at,estimated_minutes,revision FROM project_task_time_estimates
    WHERE project_id=? AND project_created_at=?`);
  const read = db.prepare<[string, number, string, number], ProjectTimeEstimate>(`
    SELECT estimated_minutes,revision FROM project_task_time_estimates
    WHERE project_id=? AND project_created_at=? AND task_id=? AND task_created_at=?`);
  const write = db.prepare(`
    INSERT INTO project_task_time_estimates (project_id,project_created_at,task_id,task_created_at,estimated_minutes,revision)
    VALUES (?,?,?,?,?,?) ON CONFLICT(project_id,project_created_at,task_id,task_created_at) DO UPDATE
    SET estimated_minutes=excluded.estimated_minutes,revision=excluded.revision`);

  const change = db.transaction((input: ProjectTimeEstimateRequest): ProjectTimeEstimate => {
    if (typeof input?.project_id !== 'string' || !input.project_id.trim()
      || typeof input.task_id !== 'string' || !input.task_id.trim()
      || !Number.isSafeInteger(input.project_created_at) || input.project_created_at < 0
      || !Number.isSafeInteger(input.task_created_at) || input.task_created_at < 0
      || !Number.isSafeInteger(input.expected_revision) || input.expected_revision < 0
      || input.estimated_minutes !== null && (!Number.isSafeInteger(input.estimated_minutes) || input.estimated_minutes < 1)) {
      throw new RpcError('bad_request', 'Choose an open project task and enter a positive estimate in whole minutes.', 400);
    }
    const project = work.readProject(input.project_id);
    const task = work.readTask(input.task_id);
    if (project?.created_at !== input.project_created_at || project.source_id !== LOCAL_PROJECT
      || project.sync_state !== 'live' || project.deleted_at != null || project.time_budget_minutes === undefined
      || task?.created_at !== input.task_created_at || task.parent_project_id !== project.id
      || task.source_id !== LOCAL_TASK || task.sync_state !== 'live' || task.deleted_at != null || task.pending_write || task.done) {
      throw new RpcError('resource_changed', 'The project or task changed. Refresh the forecast before saving an estimate.', 409);
    }
    const key = [project.id, project.created_at, task.id, task.created_at] as const;
    const saved = read.get(...key) ?? emptyEstimate;
    if (saved.estimated_minutes === input.estimated_minutes) return saved;
    if (saved.revision !== input.expected_revision) {
      throw new RpcError('resource_changed', 'This task’s estimate changed. Refresh the forecast to see the saved estimate.', 409);
    }
    const revision = saved.revision + 1;
    write.run(...key, input.estimated_minutes, revision);
    return { estimated_minutes: input.estimated_minutes, revision };
  }).immediate;

  const summarize = (
    project: Project, budget: number, logged: number, openTasks: readonly Task[], loggedFor: (task: Task) => number,
    offset: number | undefined, pageSize: number,
  ): ProjectTimeForecast => {
    const saved = new Map(estimates.all(project.id, project.created_at).map(
      ({ task_id, task_created_at, ...estimate }) => [taskKey(task_id, task_created_at), estimate] as const));
    let needsEstimate = 0, needsReestimate = 0, connected = 0, remaining = 0;
    const rows: ProjectForecastTask[] = [];
    for (const task of openTasks) {
      if (task.source_id !== LOCAL_TASK) {
        connected++;
        continue;
      }
      const estimate = saved.get(taskKey(task.id, task.created_at)) ?? emptyEstimate;
      const loggedMinutes = loggedFor(task);
      const left = estimate.estimated_minutes === null ? undefined : estimate.estimated_minutes - loggedMinutes;
      const usable = left !== undefined && left > 0 ? left : undefined;
      if (left === undefined) needsEstimate++;
      else if (usable === undefined) needsReestimate++;
      else remaining += usable;
      if (offset !== undefined) rows.push({ task_id: task.id, task_created_at: task.created_at, title: task.title,
        logged_minutes: loggedMinutes, estimate, ...(usable === undefined ? {} : { remaining_minutes: usable }) });
    }
    const projected = logged + remaining;
    if (!Number.isSafeInteger(projected) || projected < 0) {
      throw new RpcError('records_query_budget', 'The forecast exceeds the supported time range.', 400);
    }
    const summary: ProjectTimeForecast = {
      budget_minutes: budget, projected_minutes: projected, remaining_minutes: remaining,
      needs_estimate: needsEstimate, needs_reestimate: needsReestimate, connected_tasks: connected,
      complete: needsEstimate + needsReestimate + connected === 0,
    };
    if (offset !== undefined) {
      rows.sort((a, b) => a.title.localeCompare(b.title) || a.task_id.localeCompare(b.task_id));
      const end = offset + pageSize;
      summary.page = { tasks: rows.slice(offset, end), task_count: rows.length,
        ...(offset > 0 ? { previous_offset: Math.max(0, offset - pageSize) } : {}),
        ...(end < rows.length ? { next_offset: end } : {}) };
    }
    return summary;
  };

  return { summarize, change };
};
