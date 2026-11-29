/** D-403, 2026-11-28 — the occurrence ledgers' cleanup: what nothing reads again, and a trigger's events
 *  after 90 days.
 *
 *  `preapproval_occurrences` gets a row each time a schedule fires (`noteQualifyingOccurrence`, `due:<at>`)
 *  and each time a trigger runs on an event (`claimOrdinaryTrigger`, `event:<hash>`), and
 *  `preapproval_trigger_ingress` a row for every event a trigger sees. Nothing deleted either. The owner
 *  chose, of the options put to them, *"Unread + 90-day window"*:
 *  - the rows of a schedule or trigger that no longer exists, or was replaced by a new one under its id
 *    (its identity `present = 0`, or an older incarnation): every reader keys on the CURRENT incarnation;
 *  - a schedule's fires recorded more than 30 days ago: only a second note of the SAME fire time reads one,
 *    and a schedule does not fire a time it fired a month ago (a one-off's note is read only while its time
 *    is still ahead, `rescheduleState`);
 *  - a trigger's "this exact event already ran" rows, and the events triggers saw, after 90 days. ⚠ The
 *    one accepted risk: an exact re-delivery of an event older than that would run again. A re-delivery
 *    comes from a restart handing over what was in flight.
 *
 *  ⛔ A row tied to an approval always stays: an occurrence with `future_ref` (an approved run's slot, a
 *  cancelled one's tombstone), and the event an approved trigger was offered (`preapproval_trigger_candidates`).
 *  Sequences are AUTOINCREMENT, so a deleted event's number is never given out again, and an approval's
 *  window (`after_ingress_sequence`) keeps meaning what it meant. */
import type Database from 'better-sqlite3';

const DAY_MS = 86_400_000;
export const SCHEDULE_FIRE_NOTE_DAYS = 30;
export const TRIGGER_EVENT_DAYS = 90;

export interface PreapprovalOccurrencePrune {
  /** Rows of a schedule or trigger since deleted, or replaced by a new one under its id. */
  replaced: number;
  /** A schedule's fires noted more than 30 days ago. */
  schedule_fires: number;
  /** A trigger's "this event already ran" rows from more than 90 days ago. */
  trigger_events: number;
  /** The events triggers saw more than 90 days ago. */
  event_identities: number;
  /** One of them took a full batch: there may be more. */
  more: boolean;
}

export interface PreapprovalOccurrenceRetention {
  /** At most `limit` rows of each kind. */
  pruneBatch(now: number, limit: number): PreapprovalOccurrencePrune;
}

export const createPreapprovalOccurrenceRetention = (db: Database.Database): PreapprovalOccurrenceRetention => {
  const prepare = () => ({
    identities: db.prepare('SELECT kind, key, incarnation, present FROM preapproval_resource_identity'),
    // Through the occurrences' key (target_kind, target_key, incarnation, occurrence_key).
    allOf: db.prepare(`DELETE FROM preapproval_occurrences WHERE rowid IN (SELECT rowid FROM preapproval_occurrences
      WHERE target_kind = ? AND target_key = ? AND future_ref IS NULL LIMIT ?)`),
    before: db.prepare(`DELETE FROM preapproval_occurrences WHERE rowid IN (SELECT rowid FROM preapproval_occurrences
      WHERE target_kind = ? AND target_key = ? AND incarnation < ? AND future_ref IS NULL LIMIT ?)`),
    after: db.prepare(`DELETE FROM preapproval_occurrences WHERE rowid IN (SELECT rowid FROM preapproval_occurrences
      WHERE target_kind = ? AND target_key = ? AND incarnation > ? AND future_ref IS NULL LIMIT ?)`),
    // Through `preapproval_occurrences_unbound_age` (target_kind, consumed_at) WHERE future_ref IS NULL.
    aged: db.prepare(`DELETE FROM preapproval_occurrences WHERE rowid IN (SELECT rowid FROM preapproval_occurrences
      WHERE target_kind = ? AND future_ref IS NULL AND consumed_at < ? LIMIT ?)`),
    // Through `preapproval_trigger_ingress_received`.
    seen: db.prepare(`DELETE FROM preapproval_trigger_ingress WHERE ingress_sequence IN (
      SELECT ingress_sequence FROM preapproval_trigger_ingress
       WHERE received_at < ? AND event_key NOT IN (SELECT event_key FROM preapproval_trigger_candidates) LIMIT ?)`),
  });
  let statements: ReturnType<typeof prepare> | undefined;
  const present = (): boolean => (db.prepare(`SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN
    ('preapproval_resource_identity', 'preapproval_occurrences', 'preapproval_trigger_ingress', 'preapproval_trigger_candidates')`)
    .get() as { n: number }).n === 4;

  return {
    pruneBatch(now, limit) {
      const result: PreapprovalOccurrencePrune = { replaced: 0, schedule_fires: 0, trigger_events: 0, event_identities: 0, more: false };
      // A server that never composed reviewed executions has none of these tables.
      if (!present()) return result;
      const s = statements ??= prepare();
      db.transaction(() => {
        for (const identity of s.identities.all() as Array<{ kind: string; key: string; incarnation: string; present: number }>) {
          const room = limit - result.replaced;
          if (room <= 0) break;
          if (identity.present === 0) {
            result.replaced += s.allOf.run(identity.kind, identity.key, room).changes;
          } else {
            result.replaced += s.before.run(identity.kind, identity.key, identity.incarnation, room).changes;
            const left = limit - result.replaced;
            if (left > 0) result.replaced += s.after.run(identity.kind, identity.key, identity.incarnation, left).changes;
          }
        }
        const fires = now - SCHEDULE_FIRE_NOTE_DAYS * DAY_MS;
        result.schedule_fires = s.aged.run('next_schedule', fires, limit).changes;
        if (result.schedule_fires < limit) result.schedule_fires += s.aged.run('one_shot', fires, limit - result.schedule_fires).changes;
        const events = now - TRIGGER_EVENT_DAYS * DAY_MS;
        result.trigger_events = s.aged.run('next_trigger', events, limit).changes;
        result.event_identities = s.seen.run(events, limit).changes;
      }).immediate();
      result.more = result.replaced >= limit || result.schedule_fires >= limit
        || result.trigger_events >= limit || result.event_identities >= limit;
      return result;
    },
  };
};
