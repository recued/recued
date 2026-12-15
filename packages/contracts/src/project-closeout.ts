import type { ProjectState } from './work-entities.js';

export interface ProjectCloseoutAddress {
  project_id: string;
  project_created_at: number;
}

export interface ProjectCloseoutProject {
  id: string;
  title: string;
  created_at: number;
  state: ProjectState;
}

export interface ProjectCloseoutItem {
  kind: 'task' | 'commitment';
  id: string;
  source_id: string;
  source_record_id?: string;
  created_at: number;
  title: string;
  can_move: boolean;
}

export interface ProjectCloseoutReviewRequest extends ProjectCloseoutAddress {
  offset?: number;
}

export interface ProjectCloseoutReview {
  project: ProjectCloseoutProject;
  revision: string;
  items: ProjectCloseoutItem[];
  open_task_count: number;
  blocking_commitment_count: number;
  warnings: string[];
  has_closeout: boolean;
  next_offset?: number;
}

export type ProjectCloseoutDestination = Pick<ProjectCloseoutProject, 'id' | 'created_at' | 'title'>;

export interface ProjectCloseoutApplyRequest extends ProjectCloseoutAddress {
  request_id: string;
  revision: string;
  move_task_ids: string[];
  destination?: ProjectCloseoutDestination;
}

export interface ProjectCloseoutReceipt {
  id: string;
  project: ProjectCloseoutProject;
  closed_at: number;
  destination?: ProjectCloseoutDestination;
  moved_count: number;
  remaining_count: number;
  warnings: string[];
}

export interface ProjectCloseoutRecordedItem extends Omit<ProjectCloseoutItem, 'can_move'> {
  moved: boolean;
}

export interface ProjectCloseoutHistoryRequest extends ProjectCloseoutAddress {
  id?: string;
  offset?: number;
}

export interface ProjectCloseoutHistory {
  receipt: ProjectCloseoutReceipt | null;
  items: ProjectCloseoutRecordedItem[];
  next_offset?: number;
  previous_id?: string;
}

export interface StoredProjectCloseout {
  receipt: ProjectCloseoutReceipt;
  items: ProjectCloseoutRecordedItem[];
}
