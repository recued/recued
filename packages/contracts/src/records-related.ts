import type { RecordsOwnerGetRequest } from './records.js';

/** An exact saved row, including the identity that survives a trash restore. */
export interface RecordsRelatedAddress extends RecordsOwnerGetRequest {
  expected_incarnation: string;
}

export interface RecordsRelatedCursor {
  linked_at: number;
  link_id: string;
}

export interface RecordsRelatedLink extends RecordsRelatedCursor {
  record: RecordsRelatedAddress;
  label: string;
  available: boolean;
}

export interface RecordsRelatedListRequest {
  row: RecordsRelatedAddress;
  before?: RecordsRelatedCursor;
}

export interface RecordsRelatedPage {
  links: RecordsRelatedLink[];
  next_cursor?: RecordsRelatedCursor;
}

export interface RecordsRelatedLinkRequest {
  row: RecordsRelatedAddress;
  related: RecordsRelatedAddress;
}

export interface RecordsRelatedUnlinkRequest {
  row: RecordsRelatedAddress;
  link_id: string;
}
