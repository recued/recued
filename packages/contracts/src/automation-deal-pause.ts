import type { AutomationTraceDeal } from './automation-trace.js';

export interface AutomationDealPause {
  pause_id: string;
  deal: AutomationTraceDeal;
  resume_at: number;
}

export interface AutomationDealPauseStart {
  trigger_id: string;
  deal_id: string;
  request_id: string;
  resume_at: number;
}

export interface AutomationDealPausesView {
  pauses: AutomationDealPause[];
}
