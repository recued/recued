export const RECEPTION_INTAKE_DETAILS_PATH = '/reception/intake-details';
export const INTAKE_DETAILS_TEXT_MAX = 2_000;
export const INTAKE_DETAILS_LINK_DAYS = 7;

export interface IntakeDetailsAddress {
  readonly submission_id: string;
}

export interface IntakeDetailsCursor extends IntakeDetailsAddress {
  readonly received_at: number;
}

export interface IntakeDetailsSummary extends IntakeDetailsCursor {
  readonly endpoint_id: string;
  readonly form_name: string;
  readonly reviewed_at: number | null;
  readonly has_form_response: boolean;
}

export interface IntakeDetailsNote extends IntakeDetailsSummary {
  readonly text: string;
}

export interface IntakeDetailsListRequest {
  readonly before?: IntakeDetailsCursor;
}

export interface IntakeDetailsSetting {
  readonly endpoint_id: string;
  readonly allow_additional_details: boolean;
}

export interface IntakeDetailsPage {
  readonly notes: ReadonlyArray<IntakeDetailsSummary>;
  readonly next_cursor?: IntakeDetailsCursor;
}

export type IntakeDetailsRpcMethod =
  | 'reception.intake_details.list'
  | 'reception.intake_details.get'
  | 'reception.intake_details.review';
