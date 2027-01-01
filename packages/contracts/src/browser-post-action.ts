import { isBrowserReadState, type BrowserReadState } from './browser-read-state.js';
import { isBrowserControlEvidence, type BrowserControlEvidence } from './browser-controls.js';
import { isBrowserFieldEvidence, type BrowserFieldEvidence } from './browser-field-evidence.js';
import { isBrowserExtractionTargets, type BrowserExtractionTargets } from './browser-extraction.js';
import { isBrowserInteractionTargets, type BrowserInteractionTargets } from './browser-interactions.js';
import { BROWSER_ACT_MAX_STEPS, BROWSER_ACT_MAX_WAIT_SECONDS } from './browser-act.js';

/** Optional display index into one shortened, retained block. Never a locator map. */
export interface BrowserRecordBlock {
  block: string;
  total: number;
  titles: Array<{ ref: string; title: string }>;
}
export interface BrowserCurrentView {
  record_block?: BrowserRecordBlock;
  page: string; url?: string; title?: string; outline: string; read_state: BrowserReadState;
  control_evidence?: BrowserControlEvidence; field_evidence?: BrowserFieldEvidence; extraction_targets?: BrowserExtractionTargets;
  interaction_targets?: BrowserInteractionTargets;
  omitted?: Array<'control_evidence' | 'field_evidence' | 'extraction_targets' | 'interaction_targets'>;
}
export interface BrowserConditionMatchCounts {
  matched: number;
  visible: number;
  text_matched: number;
}
export const isBrowserConditionMatchCounts = (value: unknown): value is BrowserConditionMatchCounts => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const counts = value as Record<string, unknown>;
  return Object.keys(counts).length === 3 && ['matched', 'visible', 'text_matched'].every(key => Object.hasOwn(counts, key) && Number.isSafeInteger(counts[key]) && Number(counts[key]) >= 0)
    && Number(counts.text_matched) <= Number(counts.visible) && Number(counts.visible) <= Number(counts.matched);
};
export const browserConditionMatchState = (counts: BrowserConditionMatchCounts): 'absent' | 'hidden' | 'text_mismatch' | 'present' =>
  counts.matched === 0 ? 'absent' : counts.visible === 0 ? 'hidden' : counts.text_matched === 0 ? 'text_mismatch' : 'present';
export interface BrowserConditionFailure {
  step: number;
  status: 'failed';
  kind: 'condition_not_met';
  selector: string;
  selector_truncated?: true;
  until: 'shown' | 'gone';
  text?: string;
  text_truncated?: true;
  timeout_ms: number;
  waited_ms?: number;
  /** Legacy Bridges report only found:false, not DOM match/visibility counts. */
  match_state: 'unknown' | ReturnType<typeof browserConditionMatchState>;
  match_counts?: BrowserConditionMatchCounts;
}
export interface BrowserReadinessFailure {
  step: number;
  status: 'failed';
  kind: 'readiness_not_established';
  timeout_ms: number;
}
export interface BrowserFailureObservation {
  step: number;
  diagnostic_only: true;
  current_page: string;
  view_status: 'fresh' | 'unavailable';
  view?: BrowserCurrentView;
  reason?: 'read_failed' | 'not_fresh' | 'cancelled';
}

/** A passive observation after an action, independent of whether a later check
 * passed or the application accepted the requested operation. No replay token. */
export interface BrowserActionTarget {
  source: 'kept_read';
  ref: string;
  tag: string;
  type?: string;
  label?: string;
  /** Origin/path only; no credentials, query or fragment. */
  href?: string;
}
export const isBrowserActionTarget = (value: unknown): value is BrowserActionTarget => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return Object.keys(v).every(key => ['source', 'ref', 'tag', 'type', 'label', 'href'].includes(key))
    && v.source === 'kept_read' && typeof v.ref === 'string' && /^e[1-9]\d{0,8}$/.test(v.ref)
    && typeof v.tag === 'string' && /^[a-z][a-z0-9:-]{0,47}$/.test(v.tag)
    && (v.type === undefined || typeof v.type === 'string' && /^[a-z][a-z0-9-]{0,47}$/.test(v.type))
    && (v.label === undefined || typeof v.label === 'string' && v.label.length <= 160)
    && (v.href === undefined || typeof v.href === 'string' && v.href.length <= 512 && (() => {
      try { const url = new URL(v.href as string); return ['http:', 'https:'].includes(url.protocol)
        && !url.username && !url.password && !url.search && !url.hash; } catch { return false; }
    })());
};
/** Facts collected during browser-generated submit events on the target form.
 * No field values, page exception text, stack traces or page-authored labels. */
export interface BridgeFormObservation {
  submit_events: number;
  script_error?: true;
  /** Native required controls participating in constraint validation, at the
   * first submit event. Custom application requirements are outside this count. */
  required_controls?: { total: number; missing: number };
  check_was_unmet?: true;
}
export const BRIDGE_FORM_OBSERVATION_KEY = 'form_observation';
/** Private command metadata. An attempt is associated with a form only by
 * the Bridge, in the isolated world, on an observed trusted submit event. */
export interface BridgeFormGuard {
  attempt: string;
  blocked: string[];
}
const formAttempt = (id: unknown) => typeof id === 'string'
  && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id);
export const isBridgeFormGuard = (v: unknown): v is BridgeFormGuard =>
  object(v) && keys(v, ['attempt', 'blocked']) && formAttempt(v.attempt)
    && Array.isArray(v.blocked) && v.blocked.every(formAttempt);

export const isBridgeFormObservation = (v: unknown): v is BridgeFormObservation => {
  if (!object(v) || !keys(v, ['submit_events', 'script_error', 'required_controls', 'check_was_unmet'])
    || !Number.isSafeInteger(v.submit_events) || Number(v.submit_events) < 1
    || v.script_error !== undefined && v.script_error !== true
    || v.check_was_unmet !== undefined && v.check_was_unmet !== true) return false;
  const counts = v.required_controls;
  return counts === undefined || object(counts) && keys(counts, ['total', 'missing'])
    && Number.isSafeInteger(counts.total) && Number(counts.total) > 0
    && Number.isSafeInteger(counts.missing) && Number(counts.missing) >= 0 && Number(counts.missing) <= Number(counts.total);
};

export const BROWSER_RECORD_FAILURES = ['read_failed', 'unexpected_document', 'response_unverified', 'page_incomplete',
  'record_ambiguous', 'identity_mismatch', 'value_mismatch'] as const;
const savedIssues = [...BROWSER_RECORD_FAILURES, 'destination_unverified', 'control_unverified', 'control_mismatch',
  'append_count_mismatch', 'unexpected_change'] as const;
export type BrowserSavedIssue = typeof savedIssues[number];

/** A receipt and, when requested, a separate observation of the record.
 * Neither proves write causation or durable storage at the remote service. */
export type BrowserSubmission = { automatic_retry: false; observation?: BridgeFormObservation } & (
  | { status: 'confirmed'; reason: 'confirmation_observed' }
  | { status: 'confirmed'; reason: 'saved_state_observed'; checked_fields: number; form?: true; change?: 'one_item_appended' | 'fields_replaced' }
  | { status: 'unverified'; reason: 'saved_state_unverified'; issue: BrowserSavedIssue }
  | { status: 'rejected'; reason: 'native_validation' | 'failure_condition' }
  | { status: 'unverified'; reason: 'confirmation_missing' | 'confirmation_not_fresh' | 'page_problem' | 'check_incomplete' }
);
const submissionValid = (v: unknown, action: unknown, after: unknown, check: unknown): boolean => {
  if (!object(v) || v.automatic_retry !== false || v.observation !== undefined && !isBridgeFormObservation(v.observation)) return false;
  const common = ['status', 'reason', 'automatic_retry', 'observation'];
  if (v.reason === 'saved_state_observed' || v.reason === 'saved_state_unverified') {
    if (action !== 'acknowledged' || Number(after) >= BROWSER_ACT_MAX_STEPS) return false;
    return v.reason === 'saved_state_observed'
      ? keys(v, [...common, 'checked_fields', 'change', 'form'])
        && (v.form === undefined || v.form === true && v.change === undefined)
        && (v.change === undefined || v.change === 'one_item_appended' || v.change === 'fields_replaced') && v.status === 'confirmed' && check === 'passed'
        && Number.isInteger(v.checked_fields) && Number(v.checked_fields) >= 1 && Number(v.checked_fields) <= (v.form ? 8 : 4)
      : keys(v, [...common, 'issue']) && v.status === 'unverified' && check === 'failed' && savedIssues.some(issue => issue === v.issue);
  }
  if (!keys(v, common)) return false;
  if (v.reason === 'native_validation') return v.status === 'rejected' && v.observation === undefined
    && (action === 'refused' || action === 'acknowledged');
  if (action !== 'acknowledged') return false;
  if (v.status === 'confirmed') return v.reason === 'confirmation_observed';
  if (v.status === 'rejected') return v.reason === 'failure_condition';
  return v.status === 'unverified' && (v.reason === 'confirmation_missing' || v.reason === 'confirmation_not_fresh'
    || v.reason === 'page_problem' || v.reason === 'check_incomplete');
};
export interface BrowserPostActionState {
  submission?: BrowserSubmission;
  target?: BrowserActionTarget;
  /** One visible region controlled by the acknowledged target on this document. */
  controlled_region_ref?: string;
  after_step: number;
  /** The adapter took a separate observation after later reads in this batch. */
  view_after_reads?: true;
  action_status: 'acknowledged' | 'refused' | 'uncertain';
  /** Actual latest predicate outcome; unknown when its result was not observed.
   * A subsequent read/data failure does not change an earlier passed check. */
  check_status: 'passed' | 'failed' | 'unknown' | 'not_requested';
  application_outcome: 'unverified';
  before_page: string;
  current_page?: string;
  transition: 'same_document' | 'new_document' | 'unknown';
  file_links_absent_before?: true;
  view_status: 'fresh' | 'unavailable';
  view?: BrowserCurrentView;
  reason?: 'delivery_uncertain' | 'document_unavailable' | 'page_loading' | 'page_closed' | 'read_failed' | 'not_fresh' | 'cancelled';
}
export const BROWSER_POST_ACTION_CHARS = 5_000;
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const keys = (v: Record<string, unknown>, allowed: readonly string[]) => Object.keys(v).every(k => allowed.includes(k));
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const step = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 1 && Number(v) <= 20;
export const isBrowserRecordBlock = (v: unknown): v is BrowserRecordBlock => object(v)
  && keys(v, ['block', 'total', 'titles']) && typeof v.block === 'string' && /^b[1-9]\d{0,9}$/u.test(v.block)
  && Array.isArray(v.titles) && v.titles.length >= 2 && v.titles.length <= 8
  && Number.isSafeInteger(v.total) && Number(v.total) >= v.titles.length && Number(v.total) <= 32
  && v.titles.every(item => object(item) && keys(item, ['ref', 'title']) && text(item.title, 120)
    && typeof item.ref === 'string' && /^e[1-9]\d{0,8}$/u.test(item.ref))
  && new Set(v.titles.map(item => item.ref)).size === v.titles.length && JSON.stringify(v).length <= 720;
export const isBrowserCurrentView = (v: unknown): v is BrowserCurrentView => object(v)
  && keys(v, ['page', 'url', 'title', 'outline', 'read_state', 'control_evidence', 'field_evidence', 'extraction_targets', 'interaction_targets', 'omitted', 'record_block']) && text(v.page, 512) && !/^https?:/i.test(v.page)
  && (v.url === undefined || text(v.url, 2_048)) && (v.title === undefined || typeof v.title === 'string' && v.title.length <= 200)
  && typeof v.outline === 'string' && v.outline.length <= 3_000 && isBrowserReadState(v.read_state)
  && v.read_state.source === 'bridge_read' && v.read_state.scope.form === 'outline'
  && (v.record_block === undefined || isBrowserRecordBlock(v.record_block) && v.read_state.complete && !v.read_state.truncated
    && v.read_state.loading === false && v.read_state.scope.kind === 'page' && v.outline.includes('…(' + v.record_block.block + ')'))
  && (v.control_evidence === undefined || isBrowserControlEvidence(v.control_evidence))
  && (v.field_evidence === undefined || v.read_state.loading !== true && isBrowserFieldEvidence(v.field_evidence))
  && (v.extraction_targets === undefined || isBrowserExtractionTargets(v.extraction_targets)
    && (v.read_state.loading !== true || v.extraction_targets.source_complete === false))
  && (v.interaction_targets === undefined || isBrowserInteractionTargets(v.interaction_targets)
    && (v.read_state.loading !== true || v.interaction_targets.source_complete === false))
  && (v.omitted === undefined || Array.isArray(v.omitted) && v.omitted.length > 0 && v.omitted.length <= 4
    && v.omitted.every((key, index, all) => typeof key === 'string' && ['control_evidence', 'field_evidence', 'extraction_targets', 'interaction_targets'].includes(key)
      && all.indexOf(key) === index && v[key] === undefined));
const checkTimeout = (milliseconds: unknown): boolean => typeof milliseconds === 'number'
  && milliseconds > 0 && milliseconds <= BROWSER_ACT_MAX_WAIT_SECONDS * 1_000;

export const isBrowserConditionFailure = (v: unknown): v is BrowserConditionFailure => object(v)
  && keys(v, ['step', 'status', 'kind', 'selector', 'selector_truncated', 'until', 'text', 'text_truncated', 'timeout_ms', 'waited_ms', 'match_state', 'match_counts'])
  && step(v.step) && v.status === 'failed' && v.kind === 'condition_not_met' && text(v.selector, 1_000)
  && (v.selector_truncated === undefined || v.selector_truncated === true && typeof v.selector === 'string' && v.selector.length === 1_000)
  && ['shown', 'gone'].includes(String(v.until)) && (v.text === undefined || text(v.text, 256))
  && (v.text_truncated === undefined || v.text_truncated === true && typeof v.text === 'string' && v.text.length === 256)
  && checkTimeout(v.timeout_ms)
  && (v.waited_ms === undefined || Number.isSafeInteger(v.waited_ms) && Number(v.waited_ms) >= 0 && Number(v.waited_ms) <= 120_000)
  && (v.match_counts === undefined ? v.match_state === 'unknown'
    : isBrowserConditionMatchCounts(v.match_counts) && v.match_state === browserConditionMatchState(v.match_counts)
      && (v.until === 'shown' ? v.match_counts.text_matched === 0 : v.match_counts.text_matched > 0));
export const isBrowserReadinessFailure = (v: unknown): v is BrowserReadinessFailure => object(v)
  && keys(v, ['step', 'status', 'kind', 'timeout_ms']) && step(v.step) && v.status === 'failed' && v.kind === 'readiness_not_established'
  && checkTimeout(v.timeout_ms);
export const isBrowserFailureObservation = (v: unknown): v is BrowserFailureObservation => object(v)
  && keys(v, ['step', 'diagnostic_only', 'current_page', 'view_status', 'view', 'reason'])
  && step(v.step) && v.diagnostic_only === true && text(v.current_page, 512) && !/^https?:/i.test(v.current_page)
  && (v.view_status === 'fresh' ? v.reason === undefined && isBrowserCurrentView(v.view) && v.view.page === v.current_page
    : v.view_status === 'unavailable' && v.view === undefined && ['read_failed', 'not_fresh', 'cancelled'].includes(String(v.reason)))
  && JSON.stringify(v).length <= BROWSER_POST_ACTION_CHARS;
export const isBrowserPostActionState = (v: unknown): v is BrowserPostActionState => {
  if (!object(v) || !keys(v, ['target', 'controlled_region_ref', 'after_step', 'view_after_reads', 'action_status', 'check_status', 'application_outcome', 'before_page', 'current_page', 'transition', 'view_status', 'view', 'reason', 'file_links_absent_before', 'submission'])
    || v.submission !== undefined && !submissionValid(v.submission, v.action_status, v.after_step, v.check_status)
    || v.target !== undefined && !isBrowserActionTarget(v.target)
    || !Number.isSafeInteger(v.after_step) || Number(v.after_step) < 1 || Number(v.after_step) > BROWSER_ACT_MAX_STEPS
    || v.view_after_reads !== undefined && (v.view_after_reads !== true || v.view_status !== 'fresh'
      || v.action_status !== 'acknowledged' || Number(v.after_step) === BROWSER_ACT_MAX_STEPS)
    || !['acknowledged', 'refused', 'uncertain'].includes(String(v.action_status))
    || !['passed', 'failed', 'unknown', 'not_requested'].includes(String(v.check_status)) || v.application_outcome !== 'unverified'
    || !text(v.before_page, 512) || /^https?:/i.test(v.before_page)
    || v.current_page !== undefined && (!text(v.current_page, 512) || /^https?:/i.test(v.current_page))
    || !['same_document', 'new_document', 'unknown'].includes(String(v.transition))
    || v.file_links_absent_before !== undefined && (v.file_links_absent_before !== true || v.transition !== 'same_document'
      || v.action_status !== 'acknowledged' || v.before_page !== v.current_page)) return false;
  if (v.view_status === 'unavailable') return v.view === undefined && v.controlled_region_ref === undefined
    && (v.reason === 'document_unavailable'
      ? v.action_status === 'refused' && v.transition === 'unknown' && v.current_page === undefined
      : ['delivery_uncertain', 'page_loading', 'page_closed', 'read_failed', 'not_fresh', 'cancelled'].includes(String(v.reason)))
    && JSON.stringify(v).length <= BROWSER_POST_ACTION_CHARS;
  const view = v.view;
  return v.view_status === 'fresh' && v.reason === undefined && v.action_status !== 'uncertain'
    && isBrowserCurrentView(view) && view.page === v.current_page
    && (v.controlled_region_ref === undefined || v.action_status === 'acknowledged' && v.check_status === 'failed'
      && v.transition === 'same_document' && isBrowserActionTarget(v.target)
      && typeof v.controlled_region_ref === 'string' && /^e[1-9]\d{0,8}$/u.test(v.controlled_region_ref)
      && v.controlled_region_ref !== v.target.ref && view.read_state.loading === false && view.read_state.scope.kind === 'page')
    && (v.transition === 'same_document' ? view.page === v.before_page : v.transition === 'new_document' && view.page !== v.before_page)
    && JSON.stringify(v).length <= BROWSER_POST_ACTION_CHARS;
};
