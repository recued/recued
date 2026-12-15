import type { RecordsOwnerDeleteRequest, RecordsPackRef } from './records.js';

export interface RecordsTrashScope {
  owner: RecordsPackRef;
  entity: string;
}

export interface RecordsTrashMoveRequest extends RecordsOwnerDeleteRequest {
  expected_incarnation: string;
}

export interface RecordsTrashTarget extends RecordsTrashScope {
  trash_id: string;
}

export interface RecordsTrashCursor {
  deleted_at: number;
  trash_id: string;
}

export interface RecordsTrashEntry extends RecordsTrashCursor {
  id: string;
  label?: string;
  expires_at: number;
}

export interface RecordsTrashListRequest extends RecordsTrashScope {
  before?: RecordsTrashCursor;
}

export interface RecordsTrashPage {
  entries: RecordsTrashEntry[];
  next_cursor?: RecordsTrashCursor;
}

export interface RecordsTrashRestored {
  id: string;
  incarnation: string;
}
