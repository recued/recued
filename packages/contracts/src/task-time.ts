export interface TaskTimeRef {
  task_id: string;
  task_created_at: number;
}

export interface TaskTimeRunning extends TaskTimeRef {
  timer_id: string;
  task_title: string;
  started_at: number;
}

export interface TaskTimeStopped {
  timer_id: string;
  started_at: number;
  stopped_at: number;
}

export interface TaskTimeReviewTimer extends TaskTimeStopped, TaskTimeRef {
  task_title: string;
  task_done: boolean;
}

export interface TaskTimeReviewCursor {
  stopped_at: number;
  timer_id: string;
}

export interface TaskTimeReviewRequest {
  cursor?: TaskTimeReviewCursor;
}

export interface TaskTimeReviewPage {
  count: number;
  available: boolean;
  timers: TaskTimeReviewTimer[];
  next_cursor?: TaskTimeReviewCursor;
}

export interface TaskTimeEntryValues {
  worked_on: string;
  minutes: number;
  description: string;
  billable: boolean;
}

export interface TaskTimeEntry extends TaskTimeEntryValues {
  id: string;
  /** Present while the owner can edit this exact saved entry. */
  edit_revision?: string;
  billing?: { reference: string | null };
}

export interface TaskTimeView {
  available: boolean;
  server_now: number;
  /** This server supports a guarded switch between tasks. */
  timer_switch_available?: true;
  entry_move_available?: true;
  entry_split_available?: true;
  moved_to_task?: string;
  split_to_task?: { title: string; minutes: number };
  running: TaskTimeRunning | null;
  stopped: TaskTimeStopped[];
  recent_entries: TaskTimeEntry[];
  /** Present when this task can log time directly. The revision binds the credited project. */
  log_target?: TaskTimeLogTarget;
}

export interface TaskTimeLogTarget {
  project_title: string | null;
  revision: string;
}

export interface ProjectTimeRequest {
  project_id: string;
  project_created_at: number;
  /** Inclusive calendar dates, as stored on Billable Hours entries. */
  from: string;
  through: string;
  offset?: number;
}

export type ProjectTimeReadRequest = ProjectTimeRequest | {
  project_id: string;
  project_created_at: number;
  scope: 'lifetime';
  offset?: number;
  /** Opt in to a page of the tasks that contribute to the forecast. */
  forecast_offset?: number;
};

export interface ProjectTimeEstimateRequest extends TaskTimeRef {
  project_id: string;
  project_created_at: number;
  expected_revision: number;
  estimated_minutes: number | null;
}

export interface ProjectTimeEstimate {
  estimated_minutes: number | null;
  revision: number;
}

export interface ProjectForecastTask extends TaskTimeRef {
  title: string;
  logged_minutes: number;
  estimate: ProjectTimeEstimate;
  remaining_minutes?: number;
}

export interface ProjectTimeForecast {
  budget_minutes: number;
  /** Includes all project time and the estimated time remaining on open tasks. */
  projected_minutes: number;
  remaining_minutes: number;
  needs_estimate: number;
  needs_reestimate: number;
  connected_tasks: number;
  complete: boolean;
  page?: {
    task_count: number;
    tasks: ProjectForecastTask[];
    previous_offset?: number;
    next_offset?: number;
  };
}


export interface LoggedMinutes {
  total_minutes: number;
  billable_minutes: number;
  non_billable_minutes: number;
}

export interface ProjectTaskTime extends TaskTimeRef, LoggedMinutes {
  title: string;
  done: boolean;
  /** At least one entry records this project independently of the task's current parent. */
  recorded_for_project?: true;
  task_unavailable?: true;
  current_assignment_minutes?: number;
}

export interface ProjectTimeView extends LoggedMinutes {
  /** Minutes attributed through current task membership because the entry has no saved project. */
  current_assignment_minutes?: number;
  /** Number of contributing tasks in the period, across all pages. */
  task_count: number;
  offset: number;
  tasks: ProjectTaskTime[];
  /** Available on a lifetime read of a project with a time budget. */
  forecast?: ProjectTimeForecast;
  previous_offset?: number;
  next_offset?: number;
}

export interface TaskTimeEngagement {
  id: string;
  label: string;
  client: string;
  revision: string;
}

export interface TaskTimeEngagementPage {
  engagements: TaskTimeEngagement[];
  next_cursor?: string;
}

export interface TaskTimeEngagementRequest extends TaskTimeRef {
  cursor?: string;
}

export const TASK_TIME_DESCRIPTION_MAX = 4_096;

export interface TaskTimeEntryDraft extends TaskTimeEntryValues {
  engagement_id: string;
  engagement_revision: string;
}

export interface TaskTimeMoveReviewRequest extends TaskTimeRef {
  entry_id: string;
  entry_revision: string;
  destination_task_id: string;
}

export interface TaskTimeMoveReview {
  revision: string;
  entry: TaskTimeEntryValues;
  source: { task_title: string; project_title: string | null };
  destination: { task_title: string; project_title: string | null };
  engagement: string;
}

export interface TaskTimeSplitReviewRequest extends TaskTimeMoveReviewRequest {
  destination_minutes: number;
}

export interface TaskTimeSplitReview extends TaskTimeMoveReview {
  source_minutes: number;
  destination_minutes: number;
}

export type TaskTimeChangeRequest = TaskTimeRef & (
  | { action: 'start' | 'stop' | 'discard'; timer_id: string }
  | { action: 'switch'; timer_id: string; expected_running_timer_id: string }
  | ({ action: 'save'; timer_id: string } & TaskTimeEntryDraft)
  | ({ action: 'log'; request_id: string; target_revision: string } & TaskTimeEntryDraft)
  | ({ action: 'edit'; entry_id: string; entry_revision: string } & TaskTimeEntryValues)
  | ({ action: 'move'; review_revision: string; request_id: string } & TaskTimeMoveReviewRequest)
  | ({ action: 'split'; review_revision: string; request_id: string } & TaskTimeSplitReviewRequest)
);
