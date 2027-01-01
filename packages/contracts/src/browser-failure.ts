import type { BrowserCollectViolation } from './browser-collect.js';
import { isBrowserDocumentResponseStatus } from './browser-read-state.js';
import { BRIDGE_TABLE_NAVIGATION_LIMITS, isBridgeTableNavigationLinks, type BridgeTableNavigationLink } from './bridge.js';
import { BROWSER_COLLECTION_LIMITS, BROWSER_COLLECT_MAX_VIOLATIONS } from './browser-collect.js';
import { isBrowserControlEvidence, type BrowserControlEvidence } from './browser-controls.js';
import { isBrowserComparisonIssues, isBrowserDataFailure, type BrowserComparisonIssue, type BrowserDataFailure } from './browser-data-failure.js';
import { BROWSER_DATA_REF, isBrowserDataSchemaStep, type BrowserDataSchemaStep } from './browser-data.js';
import { browserItemReferences } from './browser-item-path.js';
import { isBrowserExtractionTargets, type BrowserExtractionTargets } from './browser-extraction.js';
import { BROWSER_COMPLETED_DATA_CHARS, isBrowserCompletedData, type BrowserCompletedData } from './browser-retained-data.js';
import { BROWSER_RECORD_FAILURES, isBrowserPostActionState, isBrowserConditionFailure, isBrowserReadinessFailure, isBrowserFailureObservation, type BrowserReadinessFailure, type BrowserConditionFailure, type BrowserFailureObservation, type BrowserPostActionState } from './browser-post-action.js';
import { isBrowserFieldEvidence, type BrowserFieldEvidence } from './browser-field-evidence.js';
import { isBrowserJsonColumnOrder, isBrowserJsonRowKey } from './browser-interactions.js';
import { BROWSER_COMPLETED_FILES_CHARS, isBrowserCompletedFile, type BrowserCompletedFile } from './browser-file-receipts.js';
export { isBrowserFieldEvidence } from './browser-field-evidence.js';
export type { BrowserEvidenceValue, BrowserEvidenceItem, BrowserFieldEvidence } from './browser-field-evidence.js';

interface ChangedLine { line?: number; text: string; truncated?: true }
export interface BrowserPageObservation {
  state: 'changed' | 'unchanged' | 'snapshot' | 'unavailable';
  comparison?: 'outline'; page?: string; requested_page?: string; url?: string; title?: string;
  loading?: boolean; source_truncated?: boolean; reason?: 'read_failed' | 'missing_html';
  /** When the action opened a document, facts from its own fresh snapshot. */
  document_response_status?: number; settled?: boolean;
  changes?: { added: ChangedLine[]; removed: ChangedLine[]; added_total: number; removed_total: number; complete: boolean; next_line?: number };
  range?: { from: number; to: number; total: number; next?: number };
  field_evidence?: BrowserFieldEvidence; control_evidence?: BrowserControlEvidence; truncated?: true; omitted?: string[];
  extraction_targets?: BrowserExtractionTargets;
}
export const BROWSER_PAGE_OBSERVATION_CHARS = 4_000;
export const BROWSER_COMPLETED_READS_CHARS = 5_000;
export const BROWSER_FAILURE_DETAILS_CHARS = 12_000;
export interface BrowserCompletedRead {
  step: number;
  observation: BrowserPageObservation;
  form: 'outline' | 'text' | 'lines';
  content: string;
  truncated?: true;
}
/** Acknowledged commands may still have failed their subsequent checks.
 * Attempted commands without acknowledgements must be inspected before replay.
 * Only step numbers and counts cross this seam, never typed values or secrets. */
export interface BrowserBatchProgress {
  total_steps: number;
  failed_step: number;
  completed_steps: number[];
  effects: Array<{ step: number; attempted: number; acknowledged: number }>;
  page_state?: 'ready' | 'loading' | 'closed' | 'unknown';
  current_page?: string;
  /** Legacy read advice, accepted for stored receipts. New outcomes do not emit it. */
  next_step?: { do: 'read'; page: string; form: 'outline' };
  /** Legacy advice, accepted for stored receipts and omitted from agent projections. */
  recovery?: 'inspect_before_repeating_actions';
}
/** The sole text field in an accessible retained object rejected by a fill. */
export interface BrowserPreparedTextRecovery {
  failed_step: number;
  source: string;
  expression: string;
}
export type BrowserJsonRowConcatenation =
  | { first?: 'array' | 'input'; flatten?: true }
  | { parts: Array<string | { path: string; columns: string[] }> };
export type BrowserJsonRowsRecoveryGroup =
  | { key?: string; columns: string[]; omitted_columns?: string[] }
  | { key: string; columns: string[]; preserve: true }
  | { key: string; columns: string[]; positional_source: string }
  | { key: string; columns: string[]; retained_rows: string[] }
  | { key: string; columns: string[]; concatenate: BrowserJsonRowConcatenation };

/** Paths in the exact JSON text prepared for an observed form. A projection
 * lists the original keys in the form's column order. Positional groups
 * preserve or join cell arrays that were checked against the form, or
 * project cells using the exact retained column positions. */
export interface BrowserJsonRowsRecovery {
  page: string;
  ref: string;
  fill_step: number;
  source: string;
  source_kind?: 'object';
  groups: BrowserJsonRowsRecoveryGroup[];
  ordered_data_ref?: string;
  /** Fingerprint of an acknowledged literal, for checked recipe lowering. */
  literal_sha256?: string;
  comparison_issues?: BrowserComparisonIssue[];
  stage?: 'before_fill' | 'after_schema_rejection';
}
const JSON_ROW_PROBLEMS = ['not_array', 'object_rows', 'row_not_array', 'wrong_width', 'non_text_cell'] as const;
export interface BrowserJsonRowIssue {
  key: string;
  expected_cells: number;
  problem: (typeof JSON_ROW_PROBLEMS)[number];
  rows?: Array<{ row: number; cells: number }>;
  missing_columns?: string[];
  missing_concat_inputs?: number;
}
export interface BrowserJsonNestedRowGroup {
  key: string;
  columns: string[];
  row_count: number;
}
export interface BrowserJsonNamedGroupMismatch {
  required: string[];
  missing: string[];
  extra_group_count: number;
  non_object?: true;
}
export interface BrowserJsonDecisionCoverage {
  group: string;
  key_columns: string[];
  expected_keys: number;
  missing_keys: string[][];
  unexpected_key_count?: number;
  repeated_key_count?: number;
  source_counts?: Array<{ url: string; expected: number; actual: number }>;
  source_replacement?: string;
  verified_replacement?: { group: string; expected: number };
  reason_replacement?: number;
}
/** The form's observed named row shape differs from retained text and the fill did not run. */
export interface BrowserJsonRowMismatch {
  page: string;
  ref: string;
  fill_step: number;
  source: string;
  source_kind?: 'object';
  groups: BrowserJsonRowIssue[];
  named_groups?: BrowserJsonNamedGroupMismatch;
  coverage?: BrowserJsonDecisionCoverage;
  nested_groups?: BrowserJsonNestedRowGroup[];
  retained_groups?: Array<{ key: string; data_ref: string; columns?: string[] }>;
}
export const BROWSER_SEARCH_FAILURE_REASONS = [
  'http_error', 'access_notice', 'response_unconfirmed', 'page_loading', 'readiness_unknown', 'not_settled', 'page_busy',
  'page_truncated', 'scope_unverified', 'search_not_applied', 'empty_unconfirmed', 'empty_filter_unverified', 'conflicting_results', 'inventory_mismatch',
  'number_format_mismatch', 'number_out_of_range', 'number_count_mismatch', 'ineligible_row',
  'capacity_unverified', 'capacity_insufficient', 'selection_unverified',
  'route_not_applied', 'route_endpoints_unverified', 'route_mode_unverified', 'route_measure_unverified', 'route_count_mismatch',
  'row_count_mismatch', 'row_identity_mismatch', 'row_value_mismatch',
  'top_range_unverified', 'top_range_gap', 'top_range_overlap', 'top_range_total_changed', 'top_range_size_mismatch', 'top_range_next_mismatch',
  'top_scope_unverified', 'top_sort_unverified', 'top_filter_unverified', 'top_filter_mismatch', 'top_column_mismatch',
  'top_number_unverified', 'top_unit_mismatch', 'top_order_mismatch', 'top_cutoff_tied', 'top_too_few_records',
  'row_filter_mismatch', 'repeated_item', 'max_pages', 'max_items', 'max_seconds', 'output_limit', 'unexpected_page', 'repeated_page',
  'different_site', 'next_not_a_link', 'invalid_next_address', 'ambiguous_next', 'field_unverified', 'incomplete_collection',
] as const;
export interface BrowserSearchFailure {
  step: number;
  status: 'blocked' | 'unverified';
  reason: typeof BROWSER_SEARCH_FAILURE_REASONS[number];
  page: number;
  scanned: number;
  http_status?: number;
  rechecked_page?: number;
  automatic_retry: false;
}
const draftFailures = ['source_unverified', 'source_mismatch', 'identifier_unverified', 'message_mismatch', 'form_unverified', 'field_mismatch', 'document_changed'] as const;
export type BrowserDraftFailure = typeof draftFailures[number];
export interface BrowserFailureDetails {
  draft_failure?: BrowserDraftFailure;
  executed?: false;
  violations?: readonly BrowserCollectViolation[];
  violations_truncated?: true;
  page_observation?: BrowserPageObservation;
  batch_progress?: BrowserBatchProgress;
  post_action?: BrowserPostActionState;
  check_failure?: BrowserConditionFailure;
  ready_failure?: BrowserReadinessFailure;
  before_change?: 'already_present' | 'baseline_unverified';
  record_failure?: typeof BROWSER_RECORD_FAILURES[number];
  search_failure?: BrowserSearchFailure;
  failure_observation?: BrowserFailureObservation;
  binding_mismatch?: BrowserDocumentBindingMismatch;
  navigation_boundary?: BrowserFormNavigationBoundary;
  completed_reads?: BrowserCompletedRead[];
  completed_reads_truncated?: true;
  completed_data?: BrowserCompletedData[];
  completed_data_truncated?: true;
  completed_files?: BrowserCompletedFile[];
  completed_files_truncated?: true;
  control_correction?: BrowserControlCorrection;
  control_blocked?: BrowserControlBlocked;
  control_lookup?: BrowserControlLookup;
  click_obstruction?: BrowserClickObstruction;
  target_mismatch?: BrowserTargetMismatch;
  data_failure?: BrowserDataFailure;
  data_schema_step?: BrowserDataSchemaStep;
  linked_read_recovery?: {
    failed_step: number; source: string; requested_field: string; link_field: string; rows: number;
    table_navigation?: { url: string; links: BridgeTableNavigationLink[] };
  };
  prepared_text_recovery?: BrowserPreparedTextRecovery;
  json_rows_recovery?: BrowserJsonRowsRecovery;
  json_row_mismatch?: BrowserJsonRowMismatch;
}
export interface BrowserDocumentBindingMismatch {
  kind: 'document_binding_mismatch';
  source: 'host_navigation_lineage';
  executed: false;
  requested_page: string;
  page: string;
  url: string;
  refs_scope: 'document';
  ref_step: number;
}
export interface BrowserFormNavigationBoundary {
  kind: 'unobserved_form_document';
  source: 'host_navigation';
  before_page: string;
  page: string;
  after_step: number;
  pending_step: number;
}
/** Closed reasons from the pre-press check. Keep URLs, selectors and
 *  page-supplied identifiers out of the refusal shown directly in Chat. */
export const BROWSER_TARGET_MISMATCH = {
  url: 'The current page URL does not match the required target.',
  frame: 'The required target must be on the top page.',
  changed: 'The page or control changed before the click.',
  container: 'The control is outside the required record.',
  identifier: 'The record needs one visible identifier.',
  record: 'The record identifier does not match the required target.',
  submitter: 'The Save control is not a verified submit button for the required form.',
  form_control: 'A required form field is missing, ambiguous, protected or unavailable. Review the form before submitting.',
  form_value: 'A required form value differs from the intended value. Review the form before submitting.',
  selector: 'The record selector could not be checked.',
  hidden: 'The required target has no visible box.',
} as const;
export type BrowserTargetMismatch = keyof typeof BROWSER_TARGET_MISMATCH;
export const isBrowserTargetMismatch = (value: unknown): value is BrowserTargetMismatch =>
  typeof value === 'string' && Object.hasOwn(BROWSER_TARGET_MISMATCH, value);

/** Evidence about one refused click, not a claim that its batch had no effects.
 * Labels are observed page text, not an inferred advertisement classification. */
export interface BrowserClickObstruction {
  operation: 'click';
  executed: false;
  reason: 'target_occluded';
  source: 'hit_test';
  target: { tag: string; ref?: string };
  blocker: { tag: string; ref?: string; label?: string; label_truncated?: true; role?: string };
  waited_ms: number;
}
export interface BrowserClickRefusal { message: string; obstruction: BrowserClickObstruction }
export interface BrowserControlLookup {
  source: 'page_read';
  /** Eligible controls in the current interaction, excluding blocked background controls. */
  scope: 'interaction';
  page: string;
  url?: string;
  complete: boolean;
  total: number;
  controls: Array<{ ref: string; kind: string; name: string }>;
}
export interface BrowserControlCorrection {
  ref: string;
  kind: string;
  name?: string;
  requested_action: 'type';
  supported_actions: ['click'];
  source: 'fresh_kept_read';
}
/** 2026-11-21 — the element text was refused for sits behind the dialog open on the page, as the host's own fresh,
 *  whole read after the refusal shows it: the Bridge types into nothing outside an open dialog, so nothing was typed.
 *  Evidence about one refused step, not about the batch. */
export interface BrowserControlBlocked {
  ref: string;
  kind: string;
  name?: string;
  requested_action: 'type';
  blocked_by: 'dialog';
  source: 'fresh_kept_read';
}
export interface BrowserFailure { slug: string; details: BrowserFailureDetails }

const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const keys = (value: Record<string, unknown>, allowed: readonly string[]) => Object.keys(value).every(key => allowed.includes(key));
const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max;
const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const optional = (value: unknown, check: (value: unknown) => boolean) => value === undefined || check(value);
const oneOf = <T extends string>(value: unknown, allowed: readonly T[]): value is T => typeof value === 'string' && allowed.some(item => item === value);
const strings = (value: unknown, max: number, allowed: readonly string[]) => Array.isArray(value) && value.length <= max && value.every(item => oneOf(item, allowed));
export const isBrowserSearchFailure = (value: unknown): value is BrowserSearchFailure => {
  if (!record(value) || !keys(value, ['step', 'status', 'reason', 'page', 'scanned', 'http_status', 'rechecked_page', 'automatic_retry'])
    || !count(value.step) || value.step < 1 || value.step > 20 || !count(value.page) || value.page < 1 || value.page > BROWSER_COLLECTION_LIMITS.pages
    || !count(value.scanned) || value.scanned > BROWSER_COLLECTION_LIMITS.items || value.automatic_retry !== false
    || !oneOf(value.reason, BROWSER_SEARCH_FAILURE_REASONS)) return false;
  if (value.rechecked_page !== undefined && (!count(value.rechecked_page) || value.rechecked_page < 1 || value.rechecked_page > value.page)) return false;
  if (['number_format_mismatch', 'number_out_of_range', 'number_count_mismatch', 'ineligible_row',
    'capacity_unverified', 'capacity_insufficient', 'selection_unverified'].includes(value.reason)
    && (value.http_status !== 200 || value.scanned === 0 && value.reason !== 'number_count_mismatch')) return false;
  if (value.reason === 'row_filter_mismatch' && (value.http_status !== 200 || !value.rechecked_page)) return false;
  if (['row_count_mismatch', 'row_identity_mismatch', 'row_value_mismatch'].includes(value.reason)
    && (value.http_status !== 200 || value.page !== 1 || value.scanned === 0 && value.reason !== 'row_count_mismatch')) return false;
  if (value.reason === 'empty_filter_unverified' && (value.http_status !== 200 || value.page !== 1
    || value.rechecked_page !== 1 || value.scanned !== 0)) return false;
  if (value.reason.startsWith('top_') && (value.http_status !== 200 || value.rechecked_page !== undefined)) return false;
  if (value.reason.startsWith('route_') && (value.http_status !== 200 || value.page !== 1 || value.rechecked_page !== undefined
    || value.scanned === 0 && value.reason !== 'route_count_mismatch')) return false;
  const status = value.http_status;
  if (status !== undefined && (!count(status) || status < 100 || status > 599)) return false;
  if (value.reason === 'http_error') return value.status === 'blocked' && status !== undefined && status >= 400;
  if (value.reason === 'access_notice') return value.status === 'blocked' && status === 200;
  return value.status === 'unverified' && (status === undefined || status < 400);
};
export const isBrowserJsonRowsRecovery = (value: unknown): value is BrowserJsonRowsRecovery => {
  if (!record(value) || !keys(value, ['page', 'ref', 'fill_step', 'source', 'source_kind', 'groups', 'ordered_data_ref', 'literal_sha256', 'comparison_issues', 'stage'])
    || !text(value.page, 512) || value.page.length === 0 || /^https?:/i.test(value.page)
    || typeof value.ref !== 'string' || !/^e[1-9]\d{0,8}$/.test(value.ref)
    || !count(value.fill_step) || value.fill_step < 1 || value.fill_step > 20
    || typeof value.source !== 'string' || !BROWSER_DATA_REF.test(value.source)
    || !optional(value.source_kind, kind => kind === 'object')
    || !optional(value.ordered_data_ref, ref => typeof ref === 'string' && ref !== value.source && BROWSER_DATA_REF.test(ref))
    || !optional(value.literal_sha256, digest => value.stage === 'after_schema_rejection' && value.ordered_data_ref !== undefined
      && typeof digest === 'string' && /^[a-f0-9]{64}$/u.test(digest))
    || !optional(value.comparison_issues, issues => value.stage === 'after_schema_rejection' && value.ordered_data_ref !== undefined
      && isBrowserComparisonIssues(issues))
    || !optional(value.stage, stage => stage === 'before_fill' ? value.ordered_data_ref === undefined
      : stage === 'after_schema_rejection' && value.source_kind === undefined)
    || !Array.isArray(value.groups) || value.groups.length === 0 || value.groups.length > 4) return false;
  const groups = value.groups;
  const retained = groups.flatMap(group => record(group) && Array.isArray(group.retained_rows) ? group.retained_rows : []);
  const serializers = value.fill_step - 1 - retained.length;
  if (retained.length && (value.source_kind !== undefined || value.stage !== 'before_fill'
    || serializers !== 1 && serializers !== groups.length || new Set(retained).size !== retained.length
    || groups.some(group => !record(group) || group.retained_rows === undefined))) return false;
  return groups.every(group => {
    if (!record(group) || !keys(group, ['key', 'columns', 'omitted_columns', 'preserve', 'concatenate', 'positional_source', 'retained_rows'])
      || (group.key === undefined ? groups.length !== 1 : !isBrowserJsonRowKey(group.key))) return false;
    if (value.stage === 'after_schema_rejection' && (group.key === undefined || group.omitted_columns !== undefined
      || group.concatenate !== undefined || group.positional_source !== undefined)) return false;
    const columns = group.columns;
    const ordered = isBrowserJsonColumnOrder(columns);
    if (group.retained_rows !== undefined) return value.stage === 'before_fill' && group.key !== undefined
      && keys(group, ['key', 'columns', 'retained_rows']) && ordered && Array.isArray(group.retained_rows)
      && group.retained_rows.length >= (serializers === 1 ? 2 : 1)
      && group.retained_rows.every(ref => typeof ref === 'string' && ref !== value.source && BROWSER_DATA_REF.test(ref));
    if (group.positional_source !== undefined) return value.stage === 'before_fill'
      && group.key !== undefined && ordered && typeof group.positional_source === 'string'
      && group.positional_source !== value.source && BROWSER_DATA_REF.test(group.positional_source)
      && group.omitted_columns === undefined && group.preserve === undefined && group.concatenate === undefined;
    if (group.preserve !== undefined || group.concatenate !== undefined) {
      if (group.key === undefined || !ordered || group.omitted_columns !== undefined) return false;
      if (group.preserve !== undefined) return group.preserve === true && group.concatenate === undefined;
      const concat = group.concatenate;
      if (!record(concat)) return false;
      if (concat.parts !== undefined) {
        if (!keys(concat, ['parts']) || !Array.isArray(concat.parts) || concat.parts.length === 0) return false;
        const paths = concat.parts.map(part => {
          if (typeof part === 'string') return part;
          if (record(part) && keys(part, ['path', 'columns']) && isBrowserJsonColumnOrder(part.columns)
            && part.columns.length === columns.length) return part.path;
        });
        return new Set(paths).size === paths.length && paths.every(part =>
          typeof part === 'string' && /^(?:\.(?:array|input|other))+(?:\[(?:0|[1-9]\d*)\])?$/u.test(part));
      }
      return keys(concat, ['first', 'flatten'])
        && optional(concat.first, first => first === 'array' || first === 'input')
        && optional(concat.flatten, flatten => flatten === true);
    }
    const omitted = group.omitted_columns;
    if (omitted !== undefined) return group.key !== undefined && ordered && Array.isArray(omitted)
      && omitted.length > 0 && omitted.length <= 12 && new Set(omitted).size === omitted.length
      && omitted.every(column => isBrowserJsonRowKey(column) && !columns.includes(column));
    return ordered || Array.isArray(columns) && columns.length === 0;
  })
    && groups.some(group => group.preserve !== true && group.columns.length > 0)
    && new Set(groups.map(group => group.key)).size === groups.length
    && JSON.stringify(value).length <= 1_800;
};
export const isBrowserJsonRowIssues = (value: unknown): value is BrowserJsonRowIssue[] => Array.isArray(value)
  && value.length > 0 && value.length <= 4
  && value.every(group => record(group) && keys(group, ['key', 'expected_cells', 'problem', 'rows', 'missing_columns', 'missing_concat_inputs'])
    && isBrowserJsonRowKey(group.key) && count(group.expected_cells) && group.expected_cells >= 2 && group.expected_cells <= 12
    && oneOf(group.problem, JSON_ROW_PROBLEMS)
    && (group.missing_concat_inputs === undefined || group.problem === 'not_array' && count(group.missing_concat_inputs)
      && group.missing_concat_inputs > 0 && group.missing_concat_inputs <= 18)
    && (group.missing_columns === undefined || group.problem === 'wrong_width' && Array.isArray(group.missing_columns)
      && group.missing_columns.length > 0 && group.missing_columns.length <= group.expected_cells
      && new Set(group.missing_columns).size === group.missing_columns.length && group.missing_columns.every(isBrowserJsonRowKey))
    && (group.rows === undefined || group.problem === 'wrong_width' && Array.isArray(group.rows)
      && group.rows.length > 0 && group.rows.length <= 4
      && group.rows.every((row, index, rows) => record(row) && keys(row, ['row', 'cells'])
        && count(row.row) && row.row >= 1 && (index === 0 || row.row > rows[index - 1].row)
        && count(row.cells) && row.cells !== group.expected_cells)))
  && new Set(value.map(group => group.key)).size === value.length;
export const isBrowserJsonNamedGroupMismatch = (value: unknown): value is BrowserJsonNamedGroupMismatch => {
  if (!record(value) || !keys(value, ['required', 'missing', 'extra_group_count', 'non_object'])
    || !Array.isArray(value.required) || !Array.isArray(value.missing) || value.required.length < 1 || value.required.length > 4
    || new Set(value.required).size !== value.required.length || !value.required.every(isBrowserJsonRowKey)
    || new Set(value.missing).size !== value.missing.length || value.missing.some(group => !(value.required as unknown[]).includes(group))
    || !count(value.extra_group_count) || value.extra_group_count > 9_999) return false;
  return value.non_object === true ? value.missing.length === value.required.length && value.extra_group_count === 0
    : value.non_object === undefined && (value.missing.length > 0 || value.extra_group_count > 0);
};
const jsonDecisionCoverage = (value: unknown): value is BrowserJsonDecisionCoverage => record(value)
  && keys(value, ['group', 'key_columns', 'expected_keys', 'missing_keys', 'unexpected_key_count', 'repeated_key_count',
    'source_counts', 'source_replacement', 'verified_replacement', 'reason_replacement'])
  && isBrowserJsonRowKey(value.group) && isBrowserJsonColumnOrder(value.key_columns) && value.key_columns.length <= 4
  && count(value.expected_keys) && value.expected_keys > 0 && value.expected_keys <= 64
  && Array.isArray(value.missing_keys) && value.missing_keys.length <= 6 && value.missing_keys.length <= value.expected_keys
  && value.missing_keys.every(key => Array.isArray(key) && key.length === (value.key_columns as string[]).length
    && key.every(cell => text(cell, 160) && cell.trim().length > 0))
  && [value.unexpected_key_count, value.repeated_key_count].every(total => total === undefined || count(total) && total > 0 && total <= 1_000)
  && (value.source_counts === undefined || Array.isArray(value.source_counts) && value.source_counts.length > 0
    && value.source_counts.length <= 6 && value.source_counts.every(entry => record(entry) && keys(entry, ['url', 'expected', 'actual'])
      && text(entry.url, 240) && /^https?:\/\/[^\s<>]+$/u.test(entry.url) && count(entry.expected) && count(entry.actual)
      && entry.expected > 0 && entry.expected <= 16 && entry.actual <= 1_000 && entry.expected !== entry.actual))
  && (value.source_replacement === undefined || isBrowserJsonRowKey(value.source_replacement) && value.source_replacement !== value.group
    && value.source_counts !== undefined && value.missing_keys.length === 0
    && value.unexpected_key_count === undefined && value.repeated_key_count === undefined)
  && (value.verified_replacement === undefined || record(value.verified_replacement) && keys(value.verified_replacement, ['group', 'expected'])
    && isBrowserJsonRowKey(value.verified_replacement.group) && value.verified_replacement.group !== value.group
    && count(value.verified_replacement.expected) && value.verified_replacement.expected <= value.expected_keys
    && value.missing_keys.length === 0 && value.unexpected_key_count === undefined && value.repeated_key_count === undefined
    && value.source_counts === undefined && value.source_replacement === undefined)
  && (value.reason_replacement === undefined || count(value.reason_replacement) && value.reason_replacement > 0
    && value.reason_replacement <= value.expected_keys && value.missing_keys.length === 0
    && value.unexpected_key_count === undefined && value.repeated_key_count === undefined
    && value.source_counts === undefined)
  && (value.missing_keys.length > 0 || value.unexpected_key_count !== undefined
    || value.repeated_key_count !== undefined || value.source_counts !== undefined || value.verified_replacement !== undefined
    || value.reason_replacement !== undefined);
const retainedJsonGroups = (parts: unknown, source: string, named: BrowserJsonNamedGroupMismatch): boolean =>
  Array.isArray(parts) && !named.non_object && named.extra_group_count === 0 && named.missing.length > 0
  && parts.length === named.required.length
  && parts.every((part, index) => record(part) && keys(part, ['key', 'data_ref', 'columns'])
    && part.key === named.required[index] && typeof part.data_ref === 'string' && BROWSER_DATA_REF.test(part.data_ref)
    && optional(part.columns, isBrowserJsonColumnOrder))
  && new Set(parts.map(part => part.data_ref)).size === parts.length && parts.some(part => part.data_ref === source);

export const isBrowserJsonRowMismatch = (value: unknown): value is BrowserJsonRowMismatch => record(value)
  && keys(value, ['page', 'ref', 'fill_step', 'source', 'source_kind', 'groups', 'named_groups', 'coverage', 'nested_groups', 'retained_groups'])
  && text(value.page, 512) && value.page.length > 0 && !/^https?:/i.test(value.page)
  && typeof value.ref === 'string' && /^e[1-9]\d{0,8}$/.test(value.ref)
  && count(value.fill_step) && value.fill_step >= 1 && value.fill_step <= 20
  && typeof value.source === 'string' && BROWSER_DATA_REF.test(value.source)
  && optional(value.source_kind, kind => kind === 'object')
  && (value.named_groups === undefined || isBrowserJsonNamedGroupMismatch(value.named_groups))
  && (value.coverage === undefined || jsonDecisionCoverage(value.coverage))
  && (value.retained_groups === undefined || value.source_kind === undefined && value.coverage === undefined
    && value.nested_groups === undefined && isBrowserJsonNamedGroupMismatch(value.named_groups)
    && retainedJsonGroups(value.retained_groups, value.source, value.named_groups))
  && (value.nested_groups === undefined || Array.isArray(value.nested_groups) && value.nested_groups.length > 0
    && isBrowserJsonRowIssues(value.groups) && value.nested_groups.length <= value.groups.length
    && new Set(value.nested_groups.map(group => record(group) ? group.key : undefined)).size === value.nested_groups.length
    && value.nested_groups.every(group => record(group) && keys(group, ['key', 'columns', 'row_count'])
      && isBrowserJsonRowKey(group.key) && isBrowserJsonColumnOrder(group.columns) && count(group.row_count) && group.row_count > 0
      && (value.groups as BrowserJsonRowIssue[]).some(issue => issue.key === group.key
        && issue.expected_cells === (group.columns as string[]).length)))
  && (isBrowserJsonRowIssues(value.groups) || (value.named_groups !== undefined || value.coverage !== undefined)
    && Array.isArray(value.groups) && value.groups.length === 0);
export const isBrowserPreparedTextRecovery = (value: unknown): value is BrowserPreparedTextRecovery => {
  if (!record(value) || !keys(value, ['failed_step', 'source', 'expression'])
    || !count(value.failed_step) || value.failed_step < 1 || value.failed_step > 20
    || typeof value.source !== 'string' || !BROWSER_DATA_REF.test(value.source) || !text(value.expression, 512)) return false;
  const [reference, other] = browserItemReferences(value.expression) ?? [];
  return reference !== undefined && other === undefined && reference.start === 0
    && reference.end === value.expression.length && reference.path.length > 0;
};
const flag = (value: unknown) => value === true;
const bool = (value: unknown) => typeof value === 'boolean';
const linkedReadRecovery = (value: unknown): value is NonNullable<BrowserFailureDetails['linked_read_recovery']> =>
  record(value) && keys(value, ['failed_step', 'source', 'requested_field', 'link_field', 'rows', 'table_navigation'])
  && count(value.failed_step) && value.failed_step >= 1 && value.failed_step <= 20
  && typeof value.source === 'string' && BROWSER_DATA_REF.test(value.source)
  && text(value.requested_field, 160) && value.requested_field.length > 0
  && text(value.link_field, 160) && value.link_field.length > 0 && value.requested_field !== value.link_field
  && count(value.rows) && value.rows >= 1 && value.rows <= 20
  && optional(value.table_navigation, nav => record(nav) && keys(nav, ['url', 'links'])
    && text(nav.url, BRIDGE_TABLE_NAVIGATION_LIMITS.url_chars) && /^https?:\/\//iu.test(nav.url)
    && isBridgeTableNavigationLinks(nav.links));
export const isBrowserDocumentBindingMismatch = (v: unknown): v is BrowserDocumentBindingMismatch => record(v)
  && keys(v, ['kind', 'source', 'executed', 'requested_page', 'page', 'url', 'refs_scope', 'ref_step'])
  && v.kind === 'document_binding_mismatch' && v.source === 'host_navigation_lineage' && v.executed === false
  && text(v.requested_page, 2_048) && /^https?:\/\//i.test(v.requested_page)
  && text(v.page, 512) && v.page.length > 0 && !/^https?:/i.test(v.page)
  && text(v.url, 2_048) && /^https?:\/\//i.test(v.url) && v.refs_scope === 'document'
  && count(v.ref_step) && v.ref_step >= 1 && v.ref_step <= 20;
export const isBrowserFormNavigationBoundary = (v: unknown): v is BrowserFormNavigationBoundary => record(v)
  && keys(v, ['kind', 'source', 'before_page', 'page', 'after_step', 'pending_step'])
  && v.kind === 'unobserved_form_document' && v.source === 'host_navigation'
  && text(v.before_page, 512) && v.before_page.length > 0 && !/^https?:/i.test(v.before_page)
  && text(v.page, 512) && v.page.length > 0 && !/^https?:/i.test(v.page) && v.before_page !== v.page
  && count(v.after_step) && v.after_step >= 1 && count(v.pending_step) && v.pending_step > v.after_step && v.pending_step <= 20;
const obstructionElement = (value: unknown, blocker = false): boolean => record(value)
  && keys(value, blocker ? ['tag', 'ref', 'label', 'label_truncated', 'role'] : ['tag', 'ref'])
  && text(value.tag, 64) && /^[a-z][a-z0-9._:-]*$/.test(value.tag)
  && optional(value.ref, ref => typeof ref === 'string' && /^e[1-9]\d{0,8}$/.test(ref))
  && optional(value.label, label => text(label, 80) && label.trim().length > 0)
  && optional(value.label_truncated, flag) && (value.label_truncated !== true || text(value.label, 80) && value.label.length === 80)
  && optional(value.role, role => text(role, 48) && role.trim().length > 0);
export const isBrowserClickObstruction = (value: unknown): value is BrowserClickObstruction => record(value)
  && keys(value, ['operation', 'executed', 'reason', 'source', 'target', 'blocker', 'waited_ms'])
  && value.operation === 'click' && value.executed === false && value.reason === 'target_occluded' && value.source === 'hit_test'
  && obstructionElement(value.target) && obstructionElement(value.blocker, true) && count(value.waited_ms);
export const isBrowserClickRefusal = (value: unknown): value is BrowserClickRefusal => record(value)
  && keys(value, ['message', 'obstruction']) && text(value.message, 512) && value.message.trim().length > 0
  && isBrowserClickObstruction(value.obstruction);
export const isBrowserControlLookup = (value: unknown): value is BrowserControlLookup => record(value)
  && keys(value, ['source', 'scope', 'page', 'url', 'complete', 'total', 'controls']) && value.source === 'page_read' && value.scope === 'interaction'
  && text(value.page, 512) && value.page.length > 0 && optional(value.url, url => text(url, 2_048))
  && bool(value.complete) && count(value.total) && Array.isArray(value.controls) && value.controls.length <= 6
  && value.controls.every(control => record(control) && keys(control, ['ref', 'kind', 'name'])
    && text(control.ref, 32) && /^e\d+$/.test(control.ref) && text(control.kind, 48) && text(control.name, 160))
  && value.total >= value.controls.length && (!value.complete || value.total === value.controls.length);
export const isBrowserControlCorrection = (value: unknown): value is BrowserControlCorrection => record(value)
  && keys(value, ['ref', 'kind', 'name', 'requested_action', 'supported_actions', 'source'])
  && text(value.ref, 32) && /^e\d+$/.test(value.ref) && text(value.kind, 48) && optional(value.name, name => text(name, 160))
  && value.requested_action === 'type' && value.source === 'fresh_kept_read'
  && Array.isArray(value.supported_actions) && value.supported_actions.length === 1 && value.supported_actions[0] === 'click';
export const isBrowserControlBlocked = (value: unknown): value is BrowserControlBlocked => record(value)
  && keys(value, ['ref', 'kind', 'name', 'requested_action', 'blocked_by', 'source'])
  && text(value.ref, 32) && /^e\d+$/.test(value.ref) && text(value.kind, 48) && optional(value.name, name => text(name, 160))
  && value.requested_action === 'type' && value.blocked_by === 'dialog' && value.source === 'fresh_kept_read';

const progress = (value: unknown): value is BrowserBatchProgress => {
  if (!record(value) || !keys(value, ['total_steps', 'failed_step', 'completed_steps', 'effects', 'page_state', 'current_page', 'next_step', 'recovery'])
    || !count(value.total_steps) || value.total_steps < 1 || value.total_steps > 20
    || !count(value.failed_step) || value.failed_step < 1 || value.failed_step > value.total_steps
    || !optional(value.recovery, value => value === 'inspect_before_repeating_actions')
    || !optional(value.page_state, value => oneOf(value, ['ready', 'loading', 'closed', 'unknown']))
    || !optional(value.current_page, value => text(value, 512) && value.length > 0)
    || value.current_page !== undefined && !oneOf(value.page_state, ['ready', 'loading', 'unknown'])) return false;
  const failed = value.failed_step, total = value.total_steps;
  if (value.next_step !== undefined && (!record(value.next_step) || !keys(value.next_step, ['do', 'page', 'form'])
    || value.next_step.do !== 'read' || value.next_step.form !== 'outline' || value.page_state !== 'ready'
    || typeof value.current_page !== 'string' || value.next_step.page !== value.current_page
    || !Array.isArray(value.effects) || value.effects.some(effect => !record(effect) || effect.attempted !== effect.acknowledged))) return false;
  return Array.isArray(value.completed_steps) && value.completed_steps.length < value.total_steps
    && value.completed_steps.every((step, i, all) => count(step) && step > 0 && step < failed && (i === 0 || step > all[i - 1]))
    && Array.isArray(value.effects) && value.effects.length <= value.total_steps
    && value.effects.every((effect, i, all) => record(effect) && keys(effect, ['step', 'attempted', 'acknowledged'])
      && count(effect.step) && effect.step > 0 && effect.step <= total && (i === 0 || effect.step > all[i - 1].step)
      && count(effect.attempted) && effect.attempted > 0 && effect.attempted <= 64
      && count(effect.acknowledged) && effect.acknowledged <= effect.attempted);
};

const lines = (value: unknown): boolean => Array.isArray(value) && value.length <= 16 && value.every(line => record(line)
  && keys(line, ['line', 'text', 'truncated']) && optional(line.line, count) && text(line.text, 200) && optional(line.truncated, flag));

/** Only the bounded shape produced by an ordinary browser read may cross the
 * error seam. Unknown fields are refused rather than spreading adapter details. */
export const isBrowserPageObservation = (value: unknown): value is BrowserPageObservation => {
  if (!record(value) || !keys(value, ['state', 'comparison', 'page', 'requested_page', 'url', 'title', 'loading', 'source_truncated',
    'document_response_status', 'settled', 'reason', 'changes', 'range', 'field_evidence', 'control_evidence', 'extraction_targets', 'truncated', 'omitted'])) return false;
  if ((value.settled !== undefined || value.document_response_status !== undefined)
    && (value.state !== 'snapshot' || !optional(value.settled, bool) || !optional(value.document_response_status, isBrowserDocumentResponseStatus))) return false;
  if (!oneOf(value.state, ['changed', 'unchanged', 'snapshot', 'unavailable'])
    || !optional(value.page, value => text(value, 512)) || !optional(value.requested_page, value => text(value, 512))
    || !optional(value.url, value => text(value, 2_048)) || !optional(value.title, value => text(value, 200))
    || !optional(value.loading, bool) || !optional(value.source_truncated, bool) || !optional(value.truncated, flag)
    || !optional(value.omitted, value => strings(value, 8, ['page', 'url', 'title', 'title_suffix', 'range', 'field_evidence', 'control_evidence', 'extraction_targets', 'changes']))) return false;
  if (value.state === 'unavailable') {
    if (!oneOf(value.reason, ['read_failed', 'missing_html']) || !keys(value, ['state', 'requested_page', 'reason'])) return false;
  } else if (!bool(value.loading) || !bool(value.source_truncated) || value.reason !== undefined || value.requested_page !== undefined
    || (value.state === 'snapshot' ? value.comparison !== undefined : value.comparison !== 'outline')) return false;
  if (!optional(value.field_evidence, isBrowserFieldEvidence) || value.loading === true && value.field_evidence !== undefined) return false;
  if (!optional(value.control_evidence, isBrowserControlEvidence) || value.loading === true && value.control_evidence !== undefined) return false;
  if (value.extraction_targets !== undefined) {
    if (!isBrowserExtractionTargets(value.extraction_targets)) return false;
    if ((value.loading === true || value.source_truncated === true)
      && (value.extraction_targets.source_complete || value.extraction_targets.tables_complete)) return false;
  }
  if (!optional(value.changes, delta => record(delta) && keys(delta, ['added', 'removed', 'added_total', 'removed_total', 'complete', 'next_line'])
    && lines(delta.added) && lines(delta.removed) && count(delta.added_total) && count(delta.removed_total)
    && bool(delta.complete) && optional(delta.next_line, count))) return false;
  if (!optional(value.range, range => record(range) && keys(range, ['from', 'to', 'total', 'next'])
    && count(range.from) && count(range.to) && count(range.total) && optional(range.next, count))) return false;
  return JSON.stringify(value).length <= BROWSER_PAGE_OBSERVATION_CHARS;
};

const violations = (value: unknown): value is readonly BrowserCollectViolation[] => Array.isArray(value)
  && value.length > 0 && value.length <= BROWSER_COLLECT_MAX_VIOLATIONS && value.every(item => record(item)
    && keys(item, ['path', 'code', 'message', 'expected_type', 'min', 'max', 'received'])
    && text(item.path, 128) && /^steps\[\d+\]\.[A-Za-z_][A-Za-z0-9_.]*$/.test(item.path)
    && oneOf(item.code, ['invalid_value', 'required', 'invalid_type', 'out_of_range']) && text(item.message, 256)
    && optional(item.expected_type, value => value === 'integer') && optional(item.min, count) && optional(item.max, count)
    && optional(item.received, value => typeof value === 'number' && Number.isFinite(value)));

const readReceipts = (value: unknown, completed: readonly number[]): value is BrowserCompletedRead[] => Array.isArray(value)
  && value.length <= 8 && value.every((read, i, all) => record(read) && keys(read, ['step', 'observation', 'form', 'content', 'truncated'])
    && count(read.step) && completed.includes(read.step) && (i === 0 || read.step > all[i - 1].step)
    && isBrowserPageObservation(read.observation) && read.observation.state === 'snapshot' && typeof read.observation.page === 'string'
    && oneOf(read.form, ['outline', 'text', 'lines']) && text(read.content, 3_000) && optional(read.truncated, flag))
  && JSON.stringify(value).length <= BROWSER_COMPLETED_READS_CHARS;

const dataReceipts = (value: unknown, completed: readonly number[]): value is BrowserCompletedData[] => Array.isArray(value)
  && value.length <= 8 && value.every((item, index, all) => isBrowserCompletedData(item) && completed.includes(item.step)
    && (index === 0 || item.step >= all[index - 1].step)
    && all.findIndex(other => other.step === item.step && other.data_ref === item.data_ref) === index)
  && JSON.stringify(value).length <= BROWSER_COMPLETED_DATA_CHARS;

/** Explicit carrier, like cli_failure: the engine never forwards arbitrary
 * IngredientError.details. This decoder performs no browser I/O or model call. */
export const readBrowserFailure = (error: unknown): BrowserFailure | undefined => {
  if (!record(error) || !oneOf(error.code, ['DOM_SELECTOR_MISSING', 'DOM_SELECTOR_NOT_FOUND', 'DOM_WRITE_FAILED', 'DOM_PAGE_NOT_MATCHING', 'DOM_CHECK_FAILED',
    'ACTION_DELIVERY_UNCERTAIN', 'INGREDIENT_ADAPTER_ALL_FAILED', 'INGREDIENT_SCOPE_INSUFFICIENT', 'ROLE_RESTRICTION'])) return undefined;
  const value = error.browser_failure;
  if (!record(value) || !keys(value, ['slug', 'details']) || !oneOf(value.slug, ['dom-act', 'dom-write', 'dom-click', 'dom-wait', 'dom-scroll'])) return undefined;
  const details = value.details;
  if (!record(details) || !keys(details, ['executed', 'violations', 'violations_truncated', 'page_observation', 'batch_progress', 'post_action', 'check_failure', 'ready_failure', 'before_change', 'record_failure', 'draft_failure', 'search_failure', 'failure_observation', 'binding_mismatch', 'navigation_boundary', 'completed_reads', 'completed_reads_truncated', 'completed_data', 'completed_data_truncated', 'completed_files', 'completed_files_truncated', 'control_correction', 'control_blocked', 'control_lookup', 'click_obstruction', 'target_mismatch', 'data_failure', 'data_schema_step', 'linked_read_recovery', 'prepared_text_recovery', 'json_rows_recovery', 'json_row_mismatch'])
    || !optional(details.executed, value => value === false)
    || !optional(details.violations_truncated, flag) || !optional(details.violations, violations)
    || !optional(details.page_observation, isBrowserPageObservation) || !optional(details.batch_progress, progress)
    || !optional(details.post_action, isBrowserPostActionState)
    || !optional(details.check_failure, isBrowserConditionFailure) || !optional(details.ready_failure, isBrowserReadinessFailure) || !optional(details.failure_observation, isBrowserFailureObservation)
    || !optional(details.binding_mismatch, isBrowserDocumentBindingMismatch) || !optional(details.navigation_boundary, isBrowserFormNavigationBoundary)
    || !optional(details.completed_reads_truncated, flag) || !optional(details.completed_data_truncated, flag) || !optional(details.control_correction, isBrowserControlCorrection)
    || !optional(details.control_blocked, isBrowserControlBlocked)
    || !optional(details.control_lookup, isBrowserControlLookup) || !optional(details.click_obstruction, isBrowserClickObstruction)
    || !optional(details.data_failure, isBrowserDataFailure) || !optional(details.data_schema_step, isBrowserDataSchemaStep)
    || !optional(details.prepared_text_recovery, isBrowserPreparedTextRecovery)
    || !optional(details.json_rows_recovery, isBrowserJsonRowsRecovery)
    || !optional(details.json_row_mismatch, isBrowserJsonRowMismatch)) return undefined;
  if (details.check_failure !== undefined && (!isBrowserConditionFailure(details.check_failure) || value.slug !== 'dom-act'
    || error.code !== 'DOM_CHECK_FAILED' || !progress(details.batch_progress) || details.check_failure.step !== details.batch_progress.failed_step)) return undefined;
  if (details.draft_failure !== undefined && (!oneOf(details.draft_failure, draftFailures) || value.slug !== 'dom-act'
    || error.code !== 'DOM_CHECK_FAILED' || !progress(details.batch_progress) || details.post_action !== undefined
    || details.batch_progress.effects.some(e => e.attempted !== e.acknowledged))) return undefined;
  if (details.record_failure !== undefined && (!oneOf(details.record_failure, BROWSER_RECORD_FAILURES)
    || value.slug !== 'dom-act' || error.code !== 'DOM_CHECK_FAILED' || !progress(details.batch_progress)
    || details.batch_progress.total_steps !== 1 || details.batch_progress.failed_step !== 1 || details.batch_progress.completed_steps.length
    || details.post_action !== undefined || details.batch_progress.effects.some(effect => effect.step !== 1 || effect.attempted !== 1))) return undefined;
  if (details.before_change !== undefined && (details.before_change !== 'already_present' && details.before_change !== 'baseline_unverified'
    || value.slug !== 'dom-act' || error.code !== 'DOM_CHECK_FAILED' || !progress(details.batch_progress)
    || details.batch_progress.failed_step !== 1 || details.batch_progress.total_steps < 3 || details.batch_progress.completed_steps.length
    || details.post_action !== undefined || details.batch_progress.effects.some(effect => effect.step !== 1 || effect.attempted !== 1))) return undefined;
  if (details.search_failure !== undefined && (!isBrowserSearchFailure(details.search_failure) || value.slug !== 'dom-act'
    || error.code !== 'DOM_CHECK_FAILED' || !progress(details.batch_progress) || details.search_failure.step !== details.batch_progress.failed_step
    || details.check_failure !== undefined || details.ready_failure !== undefined || details.binding_mismatch !== undefined || details.navigation_boundary !== undefined)) return undefined;
  if (details.ready_failure !== undefined && (!isBrowserReadinessFailure(details.ready_failure) || value.slug !== 'dom-act'
    || error.code !== 'DOM_CHECK_FAILED' || !progress(details.batch_progress) || details.ready_failure.step !== details.batch_progress.failed_step
    || details.check_failure !== undefined || details.binding_mismatch !== undefined || details.navigation_boundary !== undefined)) return undefined;
  const failureObservation = isBrowserFailureObservation(details.failure_observation) ? details.failure_observation : undefined;
  const lookupView = failureObservation?.view;
  // Address-bound lookups can fail in their first step. A settled whole-page
  // diagnostic can report that reached document even with no completed step.
  const selectorMiss = error.code === 'DOM_SELECTOR_NOT_FOUND' && progress(details.batch_progress)
    && (details.batch_progress.completed_steps.length > 0 || details.batch_progress.page_state === 'ready'
      && lookupView?.url !== undefined && lookupView.read_state.scope.kind === 'page'
      && lookupView.read_state.loading === false && lookupView.read_state.settled === true)
    && details.batch_progress.effects.every(effect => effect.attempted === effect.acknowledged);
  if (details.failure_observation !== undefined && (!failureObservation || value.slug !== 'dom-act'
    || !progress(details.batch_progress) || failureObservation.step !== details.batch_progress.failed_step
    || details.batch_progress.current_page !== failureObservation.current_page
    || !isBrowserConditionFailure(details.check_failure) && !isBrowserReadinessFailure(details.ready_failure) && !isBrowserDocumentBindingMismatch(details.binding_mismatch)
      && !selectorMiss
    || details.post_action !== undefined)) return undefined;
  if (details.binding_mismatch !== undefined && (!isBrowserDocumentBindingMismatch(details.binding_mismatch) || value.slug !== 'dom-act'
    || error.code !== 'DOM_SELECTOR_MISSING' || !progress(details.batch_progress) || details.batch_progress.current_page !== details.binding_mismatch.page
    || details.batch_progress.completed_steps.length !== 0 || details.batch_progress.effects.length !== 0
    || details.binding_mismatch.ref_step > details.batch_progress.total_steps || details.post_action !== undefined
    || details.navigation_boundary !== undefined || details.check_failure !== undefined)) return undefined;
  const boundary = details.navigation_boundary;
  if (boundary !== undefined && (!isBrowserFormNavigationBoundary(boundary) || value.slug !== 'dom-act'
    || error.code !== 'DOM_CHECK_FAILED' || !progress(details.batch_progress)
    || boundary.pending_step !== details.batch_progress.failed_step
    || boundary.page !== details.batch_progress.current_page
    || !details.batch_progress.completed_steps.includes(boundary.after_step)
    || !details.batch_progress.effects.some(effect => effect.step === boundary.after_step && effect.attempted > 0 && effect.attempted === effect.acknowledged)
    || details.check_failure !== undefined)) return undefined;
  if (details.data_schema_step !== undefined && (details.executed !== false || value.slug !== 'dom-act' || error.code !== 'DOM_SELECTOR_MISSING')) return undefined;
  if (details.data_failure !== undefined && (value.slug !== 'dom-act' || error.code !== 'DOM_CHECK_FAILED')) return undefined;
  const linkedRead = details.linked_read_recovery;
  if (linkedRead !== undefined && (!linkedReadRecovery(linkedRead) || value.slug !== 'dom-act' || error.code !== 'DOM_CHECK_FAILED'
    || progress(details.batch_progress) && (details.batch_progress.failed_step !== linkedRead.failed_step
      || details.batch_progress.effects.some(effect => effect.step === linkedRead.failed_step)))) return undefined;
  const preparedText = details.prepared_text_recovery;
  if (isBrowserPreparedTextRecovery(preparedText) && (value.slug !== 'dom-act' || error.code !== 'DOM_CHECK_FAILED'
    || progress(details.batch_progress) && (details.batch_progress.failed_step !== preparedText.failed_step
      || details.batch_progress.effects.some(effect => effect.step === preparedText.failed_step && effect.attempted > 0)))) return undefined;
  if (details.post_action !== undefined && (!isBrowserPostActionState(details.post_action) || !progress(details.batch_progress) || value.slug !== 'dom-act'
    || details.post_action.after_step > details.batch_progress.failed_step)) return undefined;
  const rows = details.json_rows_recovery;
  if (isBrowserJsonRowsRecovery(rows)) {
    if (value.slug !== 'dom-act') return undefined;
    if (rows.stage === 'before_fill') {
      const batch = details.batch_progress;
      if (error.code !== 'DOM_CHECK_FAILED' || !progress(batch) || batch.failed_step !== rows.fill_step
        || batch.current_page !== rows.page || details.post_action !== undefined
        || batch.effects.some(effect => effect.step >= rows.fill_step)) return undefined;
    } else if (!isBrowserPostActionState(details.post_action)
      || (rows.stage === 'after_schema_rejection'
        ? error.code !== 'DOM_CHECK_FAILED' || !progress(details.batch_progress)
          || details.batch_progress.failed_step !== details.post_action.after_step
        : error.code !== 'DOM_CHECK_FAILED' && error.code !== 'INGREDIENT_ADAPTER_ALL_FAILED')) return undefined;
  }
  const mismatch = details.json_row_mismatch;
  if (isBrowserJsonRowMismatch(mismatch)) {
    const batch = details.batch_progress;
    if (value.slug !== 'dom-act' || error.code !== 'DOM_CHECK_FAILED' || !progress(batch)
      || batch.failed_step !== mismatch.fill_step || batch.current_page !== mismatch.page
      || details.post_action !== undefined || rows !== undefined
      || batch.effects.some(effect => effect.step >= mismatch.fill_step)) return undefined;
  }
  if (isBrowserPostActionState(details.post_action) && progress(details.batch_progress)) {
    const post = details.post_action;
    const effect = details.batch_progress.effects.find(effect => effect.step === post.after_step);
    if (!effect || post.action_status === 'acknowledged' && effect.attempted !== effect.acknowledged
      || post.action_status !== 'acknowledged' && effect.attempted === effect.acknowledged) return undefined;
    if (post.submission?.reason === 'saved_state_observed') return undefined;
    if (post.submission?.reason === 'saved_state_unverified' && (error.code !== 'DOM_CHECK_FAILED'
      || post.after_step + 1 !== details.batch_progress.failed_step || details.batch_progress.failed_step !== details.batch_progress.total_steps
      || !details.batch_progress.completed_steps.includes(post.after_step) || effect.attempted !== 1)) return undefined;
    if (post.reason === 'document_unavailable'
      && (error.code !== 'DOM_SELECTOR_NOT_FOUND' || post.after_step !== details.batch_progress.failed_step)) return undefined;
    if (isBrowserJsonRowsRecovery(rows) && (post.action_status !== 'acknowledged' || post.view_status !== 'fresh'
      || post.transition !== 'same_document' || post.current_page !== rows.page || rows.fill_step >= post.after_step
      || !details.batch_progress.completed_steps.includes(rows.fill_step)
      || !details.batch_progress.effects.some(fill => fill.step === rows.fill_step && fill.attempted > 0 && fill.attempted === fill.acknowledged))) return undefined;
  }
  if (record(details.batch_progress) && details.batch_progress.next_step !== undefined
    && ['ACTION_DELIVERY_UNCERTAIN', 'DOM_PAGE_NOT_MATCHING'].includes(String(error.code))) return undefined;
  if (details.click_obstruction !== undefined && (error.code !== 'DOM_WRITE_FAILED'
    || !oneOf(value.slug, ['dom-click', 'dom-act']))) return undefined;
  if (details.target_mismatch !== undefined) {
    const batch = details.batch_progress;
    if (!isBrowserTargetMismatch(details.target_mismatch) || value.slug !== 'dom-act' || error.code !== 'DOM_WRITE_FAILED'
      || !progress(batch) || !batch.effects.some(e => e.step === batch.failed_step && e.attempted === 1 && e.acknowledged === 0)
      || details.click_obstruction !== undefined || details.post_action !== undefined && (!isBrowserPostActionState(details.post_action)
        || details.post_action.after_step !== batch.failed_step || details.post_action.action_status !== 'refused')) return undefined;
  }
  if (details.control_lookup !== undefined && error.code !== 'DOM_SELECTOR_NOT_FOUND') return undefined;
  if (details.control_correction !== undefined && error.code !== 'DOM_WRITE_FAILED') return undefined;
  if (details.completed_reads !== undefined) {
    if (!progress(details.batch_progress) || !readReceipts(details.completed_reads, details.batch_progress.completed_steps)) return undefined;
  } else if (details.completed_reads_truncated !== undefined) return undefined;
  if (details.completed_data !== undefined) {
    if (!progress(details.batch_progress) || !dataReceipts(details.completed_data, details.batch_progress.completed_steps)) return undefined;
  } else if (details.completed_data_truncated !== undefined) return undefined;
  const repair = isBrowserDataFailure(details.data_failure) ? details.data_failure.source_repair : undefined;
  if (repair?.capture_step !== undefined && (details.completed_data_truncated === true || !Array.isArray(details.completed_data)
    || !details.completed_data.some(capture => isBrowserCompletedData(capture) && capture.from === 'table'
      && capture.step === repair.capture_step && capture.data_ref === repair.step.source
      && capture.kind === 'array' && capture.source_complete && capture.fields_complete
      && repair.missing_fields.every(field => capture.fields.some(column => column.field === field))))) return undefined;
  if (details.completed_files !== undefined) {
    const files = details.completed_files, batch = details.batch_progress;
    if (!progress(batch) || !Array.isArray(files) || files.length > 8
      || !files.every(file => isBrowserCompletedFile(file) && file.step <= batch.failed_step)
      || JSON.stringify(files).length > BROWSER_COMPLETED_FILES_CHARS
      || !optional(details.completed_files_truncated, flag)) return undefined;
  } else if (details.completed_files_truncated !== undefined) return undefined;
  if ((details.completed_reads === undefined ? 0 : JSON.stringify(details.completed_reads).length)
    + (details.completed_data === undefined ? 0 : JSON.stringify(details.completed_data).length) > BROWSER_COMPLETED_READS_CHARS) return undefined;
  if (details.executed === false && (value.slug !== 'dom-act' || error.code !== 'DOM_SELECTOR_MISSING' || details.page_observation !== undefined)
    || details.violations !== undefined && details.executed !== false
    || details.violations_truncated !== undefined && details.violations === undefined
    || details.batch_progress !== undefined && (value.slug !== 'dom-act' || details.executed !== undefined)
    || details.executed === undefined && details.page_observation === undefined && details.batch_progress === undefined && details.control_correction === undefined
      && details.control_lookup === undefined && details.click_obstruction === undefined && details.data_failure === undefined && linkedRead === undefined
      && preparedText === undefined) return undefined;
  if (JSON.stringify(details).length > BROWSER_FAILURE_DETAILS_CHARS) return undefined;
  return { slug: value.slug, details: {
    ...(details.executed === false ? { executed: false as const } : {}),
    ...(violations(details.violations) ? { violations: details.violations } : {}),
    ...(details.violations_truncated === true ? { violations_truncated: true as const } : {}),
    ...(isBrowserPageObservation(details.page_observation) ? { page_observation: details.page_observation } : {}),
    ...(progress(details.batch_progress) ? { batch_progress: details.batch_progress } : {}),
    ...(isBrowserPostActionState(details.post_action) ? { post_action: details.post_action } : {}),
    ...(isBrowserConditionFailure(details.check_failure) ? { check_failure: details.check_failure } : {}),
    ...(isBrowserReadinessFailure(details.ready_failure) ? { ready_failure: details.ready_failure } : {}),
    ...(oneOf(details.draft_failure, draftFailures) ? { draft_failure: details.draft_failure } : {}),
    ...(oneOf(details.record_failure, BROWSER_RECORD_FAILURES) ? { record_failure: details.record_failure } : {}),
    ...(details.before_change === 'already_present' || details.before_change === 'baseline_unverified' ? { before_change: details.before_change } : {}),
    ...(isBrowserSearchFailure(details.search_failure) ? { search_failure: details.search_failure } : {}),
    ...(isBrowserFailureObservation(details.failure_observation) ? { failure_observation: details.failure_observation } : {}),
    ...(isBrowserDocumentBindingMismatch(details.binding_mismatch) ? { binding_mismatch: details.binding_mismatch } : {}),
    ...(isBrowserFormNavigationBoundary(details.navigation_boundary) ? { navigation_boundary: details.navigation_boundary } : {}),
    ...(progress(details.batch_progress) && readReceipts(details.completed_reads, details.batch_progress.completed_steps) ? { completed_reads: details.completed_reads } : {}),
    ...(details.completed_reads_truncated === true ? { completed_reads_truncated: true as const } : {}),
    ...(progress(details.batch_progress) && dataReceipts(details.completed_data, details.batch_progress.completed_steps) ? { completed_data: details.completed_data } : {}),
    ...(details.completed_data_truncated === true ? { completed_data_truncated: true as const } : {}),
    ...(Array.isArray(details.completed_files) ? { completed_files: details.completed_files as BrowserCompletedFile[] } : {}),
    ...(details.completed_files_truncated === true ? { completed_files_truncated: true as const } : {}),
    ...(isBrowserControlCorrection(details.control_correction) ? { control_correction: details.control_correction } : {}),
    ...(isBrowserControlBlocked(details.control_blocked) ? { control_blocked: details.control_blocked } : {}),
    ...(isBrowserControlLookup(details.control_lookup) ? { control_lookup: details.control_lookup } : {}),
    ...(isBrowserClickObstruction(details.click_obstruction) ? { click_obstruction: details.click_obstruction } : {}),
    ...(isBrowserTargetMismatch(details.target_mismatch) ? { target_mismatch: details.target_mismatch } : {}),
    ...(isBrowserDataFailure(details.data_failure) ? { data_failure: details.data_failure } : {}),
    ...(isBrowserDataSchemaStep(details.data_schema_step) ? { data_schema_step: details.data_schema_step } : {}),
    ...(linkedReadRecovery(linkedRead) ? { linked_read_recovery: linkedRead } : {}),
    ...(isBrowserPreparedTextRecovery(preparedText) ? { prepared_text_recovery: preparedText } : {}),
    ...(isBrowserJsonRowsRecovery(details.json_rows_recovery) ? { json_rows_recovery: details.json_rows_recovery } : {}),
    ...(isBrowserJsonRowMismatch(mismatch) ? { json_row_mismatch: mismatch } : {}),
  } };
};
