export interface ProjectDatePlanAddress {
  readonly project_id: string;
  readonly project_created_at: number;
}

export interface ProjectDatePlanRequest extends ProjectDatePlanAddress {
  readonly offset?: number;
}

export interface ProjectDatePlanSaveRequest extends ProjectDatePlanAddress {
  readonly revision: string;
  readonly request_id: string;
}

export interface ProjectDatePlan {
  readonly saved_at: number;
  readonly target_completion_at?: number;
  readonly task_count: number;
}

export interface ProjectDatePlanTaskChange {
  readonly task_id: string;
  readonly task_created_at: number;
  readonly title: string;
  readonly change: 'deadline_changed' | 'added' | 'removed';
  readonly saved_due_at?: number;
  readonly current_due_at?: number;
  readonly completed?: boolean;
  readonly can_open: boolean;
}

export interface ProjectDatePlanComparison {
  readonly project_title: string;
  readonly revision: string;
  readonly plan?: ProjectDatePlan;
  readonly can_save: boolean;
  readonly target_completion_at?: number;
  readonly task_count: number;
  readonly changes: readonly ProjectDatePlanTaskChange[];
  readonly change_count: number;
  readonly next_offset?: number;
}
