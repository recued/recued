export interface ProjectReplanTarget {
  readonly project_id: string;
  readonly project_created_at: number;
  /** The requested calendar day, in the same zone used to preview the dates. */
  readonly target_date: string;
  readonly time_zone: string;
}

export interface ProjectReplanReviewRequest extends ProjectReplanTarget {
  readonly offset?: number;
}

export interface ProjectReplanTask {
  readonly task_id: string;
  readonly title: string;
  readonly due_at: number;
  /** Absent when this deadline cannot be represented on the proposed day. */
  readonly proposed_due_at?: number;
}

export interface ProjectReplanReview {
  readonly project_title: string;
  readonly current_target_at: number;
  readonly target_completion_at: number;
  readonly revision: string;
  readonly tasks: readonly ProjectReplanTask[];
  readonly task_count: number;
  readonly next_offset?: number;
}

export interface ProjectReplanApplyRequest extends ProjectReplanTarget {
  readonly request_id: string;
  readonly revision: string;
  readonly move_task_ids: readonly string[];
}

export interface ProjectReplanResult {
  readonly project_id: string;
  readonly target_completion_at: number;
  readonly task_count: number;
}
