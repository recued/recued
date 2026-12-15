export interface ScheduleSkipState {
  can_skip: boolean;
  last_skipped_at?: number;
  pending?: {
    run_at: number;
    time_zone: string;
    undo_revision: string;
    reviewed_run_at?: number;
  };
}

export interface ScheduleSkipPreview {
  run_at: number;
  following_run_at: number | null;
  time_zone: string;
  revision: string;
  reviewed_run_at?: number;
}

export interface ScheduleSkipChange {
  schedule_id: string;
  action: 'skip' | 'undo';
  run_at: number;
  expected_revision: string;
}
