/** A recent, complete sync of this exact mailbox is required at schedule admission. */
export interface ScheduleMailboxSyncRequirement {
  slug: string;
  incarnation: string;
  max_age_minutes: number;
}

export interface ScheduleMailboxSyncSkip {
  /** This cron or catch-up occurrence was handled without starting a run. */
  at: number;
  slug: string;
  reason: 'mailbox_unavailable' | 'initial_sync' | 'sync_unhealthy' | 'sync_too_old';
  last_synced_at: number | null;
}
