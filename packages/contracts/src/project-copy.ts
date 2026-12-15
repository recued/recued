import { isDateOnlyDue, localDayAsDateOnly, timedDueMs } from './due-day.js';
import { zonedWallClockToEpochMs, zoneOffsetMsAt } from './zoned-wall-clock.js';
import type { Task } from './work-entities.js';

export interface ProjectCopySourceRequest {
  project_id: string;
  offset?: number;
}

export interface ProjectCopySourcePage {
  project: { id: string; title: string; revision: string; target_completion_at?: number };
  tasks: Array<{ id: string; title: string; due_at?: number; blocks_task_ids: readonly string[]; revision?: string }>;
  next_offset?: number;
}

export interface ProjectCopyRequest {
  project_id: string;
  revision: string;
  request_id: string;
  title: string;
  target_date?: string;
  time_zone: string;
  include_descriptions: boolean;
  tasks: Array<{ id: string; revision: string; due_at?: number }>;
}

export interface ProjectCopyResult {
  project_id: string;
  task_count: number;
}

export type ProjectCopyExportRequest = Pick<ProjectCopyRequest,
  'project_id' | 'revision' | 'title' | 'include_descriptions' | 'tasks'>;

export interface ProjectCopySnapshot {
  title: string;
  description?: string;
  target_completion_at?: number;
  /** IDs here identify tasks within this copy. The destination assigns its own IDs. */
  tasks: Array<Pick<Task, 'id' | 'title' | 'body' | 'due_at' | 'priority' | 'blocks_task_ids'>>;
}

export interface ProjectCopyImportRequest {
  request_id: string;
  copy: ProjectCopySnapshot;
}

/** The new target is a date-only due. Preserve the old task's local time of
 * day when shifting a timed due across a change of UTC offset. */
export const projectCopyTaskDue = (
  due: number | undefined,
  originalTarget: number | undefined,
  newTarget: number | undefined,
  timeZone: string,
): number | undefined => {
  if (due === undefined || originalTarget === undefined || newTarget === undefined) return undefined;
  const originalDay = projectCopyDateTarget(originalTarget, timeZone);
  const shift = newTarget - originalDay;
  const valid = (instant: number) => {
    const year = new Date(instant).getUTCFullYear();
    return year >= 1 && year <= 9999;
  };
  if (!valid(originalTarget) || !valid(due) || !valid(due + shift)) {
    throw new RangeError('A selected deadline falls outside the supported date range.');
  }
  if (shift === 0 || isDateOnlyDue(due)) return due + shift;
  const second = Math.floor(due / 1000) * 1000;
  const wall = new Date(second + zoneOffsetMsAt(second, timeZone) + shift);
  const resolved = zonedWallClockToEpochMs(wall.toISOString().slice(0, 19), timeZone);
  if (resolved === null || !valid(resolved)) throw new RangeError('A selected deadline could not be shifted.');
  return timedDueMs(resolved + (due - second));
};

/** Format a date-only anchor on the UTC day grid. */
const projectCopyDateTarget = (due: number, timeZone: string): number =>
  isDateOnlyDue(due) ? due : localDayAsDateOnly(due, timeZone);
