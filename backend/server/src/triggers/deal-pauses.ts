import type Database from 'better-sqlite3';
import {
  automationTraceDealRule, parsePlatformRecordTargetId, RpcError,
  type AutomationDealPauseStart, type AutomationDealPausesView,
} from '@recued/contracts';
import type { WarehouseEvent } from '@recued/warehouse-events';
import type { EventTriggersStore } from './store.js';
import type { AutomationTrace } from './trace.js';

const TABLE = 'event_trigger_deal_pauses';

interface PauseRow {
  trigger_id: string;
  pause_id: string;
  deal_id: string;
  title: string;
  source: string;
  platform: string;
  slug: string;
  entity: string;
  vendor: string;
  enrolled_at: number;
  native_id: string;
  resume_at: number;
}

/** A resume leaves a cutoff for earlier events. A late delivery of a change
 * skipped during the pause must never start work after the pause expires. */
export const createDealTriggerPauses = (
  db: Database.Database,
  triggers: Pick<EventTriggersStore, 'get'>,
  deals: Pick<AutomationTrace, 'resolveDeal' | 'sameSource'>,
  now = Date.now,
) => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${TABLE} (
      trigger_id TEXT NOT NULL REFERENCES event_triggers(trigger_id) ON DELETE CASCADE,
      pause_id TEXT NOT NULL,
      deal_id TEXT NOT NULL,
      title TEXT NOT NULL,
      source TEXT NOT NULL,
      platform TEXT NOT NULL,
      slug TEXT NOT NULL,
      entity TEXT NOT NULL,
      vendor TEXT NOT NULL,
      enrolled_at INTEGER NOT NULL,
      native_id TEXT NOT NULL,
      resume_at INTEGER NOT NULL,
      resumed_at INTEGER,
      PRIMARY KEY (trigger_id, pause_id)
    );
    CREATE INDEX IF NOT EXISTS event_trigger_deal_pause_scope
      ON ${TABLE} (trigger_id, platform, slug, entity, native_id);
  `);
  const remainsCurrent = (row: PauseRow): boolean =>
    deals.sameSource({ slug: row.slug, vendor: row.vendor, enrolledAt: row.enrolled_at });
  const requireRule = (id: string): void => {
    const trigger = triggers.get(id);
    if (!trigger) throw new RpcError('not_found', 'This automation rule is unavailable.', 404);
    if (!automationTraceDealRule(trigger.pattern)) throw new RpcError('bad_request', 'Choose a CRM deal-change rule.', 400);
  };
  const active = db.prepare(`SELECT * FROM ${TABLE} WHERE trigger_id=? AND resumed_at IS NULL AND resume_at>?
    ORDER BY resume_at ASC, pause_id ASC`);
  const list = (triggerId: string): AutomationDealPausesView => {
    requireRule(triggerId);
    return { pauses: (active.all(triggerId, now()) as PauseRow[]).filter(remainsCurrent).map(row => ({
      pause_id: row.pause_id, resume_at: row.resume_at, deal: { id: row.deal_id, title: row.title, source: row.source },
    })) };
  };

  const get = db.prepare(`SELECT * FROM ${TABLE} WHERE trigger_id=? AND pause_id=?`);
  const insert = db.prepare(`INSERT INTO ${TABLE} (trigger_id,pause_id,deal_id,title,source,
    platform,slug,entity,vendor,enrolled_at,native_id,resume_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
  const start = db.transaction((input: AutomationDealPauseStart): AutomationDealPausesView => {
    requireRule(input.trigger_id);
    const prior = get.get(input.trigger_id, input.request_id) as PauseRow | undefined;
    if (prior) {
      if (prior.deal_id !== input.deal_id || prior.resume_at !== input.resume_at) {
        throw new RpcError('resource_changed', 'This pause request already names a different deal or time.', 409);
      }
      return list(input.trigger_id);
    }
    const at = now();
    if (!Number.isSafeInteger(input.resume_at) || input.resume_at <= at || input.resume_at > 8.64e15) {
      throw new RpcError('bad_request', 'Choose a resume time in the future.', 400);
    }
    const { deal, selection, nativeId } = deals.resolveDeal(input.trigger_id, input.deal_id);
    if ((active.all(input.trigger_id, at) as PauseRow[]).some(row => row.deal_id === deal.id
      && row.enrolled_at === selection.enrolledAt)) {
      throw new RpcError('conflict', 'This deal already has a pause. Refresh the rule to see it.', 409);
    }
    insert.run(input.trigger_id, input.request_id, deal.id, deal.title, deal.source,
      selection.platform, selection.slug, selection.entity, selection.vendor, selection.enrolledAt, nativeId, input.resume_at);
    return list(input.trigger_id);
  });
  const resumeOne = db.prepare(`UPDATE ${TABLE} SET resumed_at=? WHERE trigger_id=? AND pause_id=?
    AND resumed_at IS NULL AND resume_at>?`);
  const resume = db.transaction((triggerId: string, pauseId: string): AutomationDealPausesView => {
    requireRule(triggerId);
    const at = now();
    resumeOne.run(at, triggerId, pauseId, at);
    return list(triggerId);
  });
  const blocked = db.prepare(`SELECT * FROM ${TABLE} WHERE trigger_id=? AND platform=? AND slug=? AND entity=?
    AND (deal_id=? OR native_id=?) AND COALESCE(resumed_at,resume_at)>?`);

  return {
    list,
    start: (input: AutomationDealPauseStart) => start.immediate(input),
    resume: (triggerId: string, pauseId: string) => resume.immediate(triggerId, pauseId),
    blocks(triggerId: string, event: WarehouseEvent): boolean {
      if (event.event_kind !== 'created' && event.event_kind !== 'updated') return false;
      // Only provider records can be paused. Mail and local work events
      // never consult the store.
      if (!event.platform.startsWith('connection.api.')) return false;
      const horizon = Math.min(now(), event.at);
      const rows = blocked.all(triggerId, event.platform, event.slug, event.entity_type,
        event.record_id, event.record_id, horizon) as PauseRow[];
      return rows.some(row => (row.deal_id === event.record_id
        || parsePlatformRecordTargetId(event.record_id) === null) && remainsCurrent(row));
    },
  };
};

export type DealTriggerPauses = ReturnType<typeof createDealTriggerPauses>;
