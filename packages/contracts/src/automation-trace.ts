import { CONNECTION_VENDOR_ENTITIES } from './connection-vendors.js';
import type { RehearsalCase } from './automation-rehearsal.js';
import type { TriggerDispatchRejection } from './trigger-sugar.js';

/** The pilot uses materialized, provider-specific CRM deal rules. */
export const automationTraceDealRule = (pattern: string) => {
  const [data, connection, api, vendor, entity] = pattern.split('.');
  if (data !== 'data' || connection !== 'connection' || api !== 'api') return undefined;
  return CONNECTION_VENDOR_ENTITIES.find(item =>
    item.vendor === vendor && item.entity === entity && item.crm_alias === 'deal');
};

export interface AutomationTraceDeal {
  id: string;
  title: string;
  source: string;
}

export type AutomationTraceSkip =
  | TriggerDispatchRejection
  | { reason: 'event_pattern' | 'rule_off' | 'rule_removed' | 'source_changed' | 'source_syncing'
    | 'vault_locked' | 'paused' | 'deal_paused' | 'stopped' | 'not_admitted' | 'dish_off'
    | 'queue_full' | 'coalesced' | 'dispatch_unconfirmed' | 'start_failed' };

export type AutomationTraceDecision =
  | { state: 'waiting' | 'queued' | 'expired' | 'unresolved' }
  | ({ state: 'skipped' } & AutomationTraceSkip)
  | { state: 'started'; run_id: string };

export interface AutomationTraceView {
  id: string;
  trigger_id: string;
  deal: AutomationTraceDeal;
  observe_until: number;
  decision: AutomationTraceDecision;
  event?: { at: number; kind: 'created' | 'updated'; changed_fields?: string[] };
  scenario?: RehearsalCase;
}

export interface AutomationTraceStart {
  trigger_id: string;
  deal_id: string;
  request_id: string;
  window?: '30m' | '8h';
}
