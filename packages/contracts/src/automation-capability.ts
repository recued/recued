/** Automation v3. The paired UI chooses references, the server supplies all evidence.
 * These inputs are never a model tool schema or an authorisation to run. */
export const AUTOMATION_REVIEW_VERSION = 3 as const;
/** Limits the paired server enforces when saving and running a desk.
 * Absence means the client must keep the new restrictions out of activation. */
export interface AutomationDeskLimits {
  booking_days?: true;
  draft_only?: true;
  /** D-444 — a start on a mail fact is kept with the automation it follows. */
  email_steps?: true;
  /** D-444 §10 — a template can read a word that stands alone, and ask the owner about any other answer. */
  one_word_answers?: true;
}
export const AUTOMATION_SELECTION_LIMIT = 50;
export const AUTOMATION_REPORT_LIMIT = 500;
export type AutomationTaskScope =
  | { kind: 'selected'; ids: string[] }
  | { kind: 'open' | 'due_week'; source_id: string };

export type AutomationCapabilityRequest =
  | { action: 'check_tasks'; scope: AutomationTaskScope; destination: 'today' }
  | { action: 'private_recipe'; recipe_id: string; destination: 'today' };

export type AutomationObstacle =
  | 'unavailable' | 'selection' | 'account' | 'permission' | 'coverage' | 'completion'
  | 'stale' | 'effects' | 'destination' | 'timing' | 'changed' | 'overlap' | 'expired';

export type AutomationRefusal = {
  verdict: 'unavailable' | 'needs_choice';
  reason: AutomationObstacle;
  message: string;
  /** Original recipe settings only. A timer switch cannot prove a run or grant authority. */
  recipe_timer?: { interval_ms: number; configured?: number; switched_on?: number };
};

export interface AutomationTaskEvidence {
  title: string;
  status: 'open' | 'done' | 'unknown';
  checked_at: number;
}

export interface AutomationReadProof {
  verdict: 'ready_for_review';
  source: string;
  source_version: string;
  coverage: 'selected' | 'whole_list';
  completion: 'recued' | 'todoist' | 'google-tasks';
  destination: 'today';
  effects: ['read_tasks', 'private_result'];
  checked_at: number;
  tasks: AutomationTaskEvidence[];
  /** Opaque, scoped to this server. Never a substitute for checking the facts again. */
  revision: string;
}

export type AutomationCapability = AutomationReadProof | AutomationRefusal;
