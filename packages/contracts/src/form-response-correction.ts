import type { FormResponse } from './form-response.js';
import type { InboxItem } from './reception-inbox.js';

export const RECEPTION_FORM_CORRECTION_PATH = '/reception/correction';
export const FORM_CORRECTION_MESSAGE_MAX = 500;

export interface FormCorrectionAddress {
  submission_id: string;
  correction_id: string;
}

export type FormCorrectionState = 'awaiting' | 'received' | 'applied' | 'cancelled' | 'expired';

export interface FormCorrectionSummary extends FormCorrectionAddress {
  state: FormCorrectionState;
  created_at: number;
  expires_at: number;
  received_at?: number;
  applied_at?: number;
}

export interface FormCorrectionQuestion {
  name: string;
  label: string;
  attachment?: true;
}

export type FormCorrectionFile = NonNullable<InboxItem['attachment']>;

export interface FormCorrectionComparison extends FormCorrectionQuestion {
  original: string | null;
  current: string | null;
  proposed: string | null;
  files?: {
    original: FormCorrectionFile | null;
    current: FormCorrectionFile | null;
    proposed: FormCorrectionFile | null;
  };
}

export interface FormCorrectionDetail {
  request: FormCorrectionSummary;
  fields: FormCorrectionComparison[];
  original_available: boolean;
  message: string;
  review_revision?: string;
  share_url?: string;
}

export interface FormCorrectionListRequest {
  submission_id: string;
  offset?: number;
}

export interface FormCorrectionList {
  fields: FormCorrectionQuestion[];
  requests: FormCorrectionSummary[];
  next_offset?: number;
}

export interface FormCorrectionCreateRequest extends FormCorrectionAddress {
  field_names: string[];
  message?: string;
}

export interface FormCorrectionApplyRequest extends FormCorrectionAddress {
  review_revision: string;
}

export interface FormCorrectionApplyResult {
  request: FormCorrectionSummary;
  response: FormResponse;
}

export type FormCorrectionRpcMethod =
  | 'reception.form_correction.list'
  | 'reception.form_correction.get'
  | 'reception.form_correction.create'
  | 'reception.form_correction.apply'
  | 'reception.form_correction.cancel';
