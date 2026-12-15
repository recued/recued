export interface SchedulePausePreviewRequest {
  schedule_id: string;
  until_at: number;
}

export interface SchedulePausePreview extends SchedulePausePreviewRequest {
  first_run_at: number;
  time_zone: string;
  revision: string;
  reviewed_run_at?: number;
}

export interface SchedulePauseChange {
  schedule_id: string;
  /** Null resumes an active pause at the current time. */
  until_at: number | null;
  expected_revision: string;
}

export interface SchedulePauseState {
  can_pause: boolean;
  time_zone: string;
  pending?: {
    until_at: number;
    first_run_at: number | null;
    resume_revision: string;
  };
}
