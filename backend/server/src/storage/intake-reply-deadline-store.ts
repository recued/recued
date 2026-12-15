import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  INTAKE_REPLY_MAIL_PREFIX, assetDateAt, calendarDayMs, dueSpan, shiftAssetDate,
  type IntakeReplyPolicy,
} from '@recued/contracts';
import { createWorkingDayCalendarStore } from './working-day-calendar-store.js';

export const ensureIntakeReplyDeadlineSchema = (db: Database.Database): void => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS reception_intake_reply_policy (
      endpoint_id TEXT PRIMARY KEY NOT NULL,
      enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
      time_zone TEXT NOT NULL,
      calendar_id TEXT,
      revision INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS reception_intake_reply_deadline (
      submission_id TEXT PRIMARY KEY NOT NULL REFERENCES reception_form_submission(submission_id) ON DELETE CASCADE,
      due_on TEXT NOT NULL,
      due_at INTEGER NOT NULL,
      time_zone TEXT NOT NULL,
      mail_ref TEXT NOT NULL UNIQUE,
      answered_at INTEGER,
      answer_note TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_intake_reply_deadlines_due
      ON reception_intake_reply_deadline(due_at, submission_id) WHERE answered_at IS NULL;
  `);
};

type PolicyRow = Omit<IntakeReplyPolicy, 'enabled'> & { enabled: 0 | 1 };
type NewIntakeReplyDeadline = { endpoint_id: string; submission_id: string; submitted_at: number };

const nextWorkingDay = (receivedAt: number, timeZone: string, closedDates: readonly string[]): string => {
  const closed = new Set(closedDates);
  let day = assetDateAt(receivedAt, timeZone);
  for (;;) {
    day = shiftAssetDate(day, { amount: 1, unit: 'days' });
    const weekday = new Date(day + 'T00:00:00Z').getUTCDay();
    if (weekday !== 0 && weekday !== 6 && !closed.has(day)) return day;
  }
};

export const createIntakeReplyDeadlineRows = (db: Database.Database) => {
  ensureIntakeReplyDeadlineSchema(db);
  const calendars = createWorkingDayCalendarStore(db);
  const read = db.prepare<[string], PolicyRow>(`
    SELECT enabled,time_zone,calendar_id,revision FROM reception_intake_reply_policy WHERE endpoint_id=?`);
  const upsert = db.prepare(`
    INSERT INTO reception_intake_reply_policy (endpoint_id,enabled,time_zone,calendar_id,revision)
    VALUES (?,?,?,?,?) ON CONFLICT(endpoint_id) DO UPDATE SET
      enabled=excluded.enabled,time_zone=excluded.time_zone,calendar_id=excluded.calendar_id,revision=excluded.revision`);
  const insert = db.prepare(`
    INSERT INTO reception_intake_reply_deadline (submission_id,due_on,due_at,time_zone,mail_ref) VALUES (?,?,?,?,?)`);
  return {
    calendars,
    getPolicy(endpointId: string): IntakeReplyPolicy | undefined {
      const row = read.get(endpointId);
      if (row) return { ...row, enabled: row.enabled === 1 };
    },
    putPolicy(endpointId: string, policy: IntakeReplyPolicy): void {
      upsert.run(endpointId, policy.enabled ? 1 : 0, policy.time_zone, policy.calendar_id, policy.revision);
    },
    /** Called inside the insert transaction, before this request is available to the drain. */
    capture(input: NewIntakeReplyDeadline): void {
      const policy = read.get(input.endpoint_id);
      if (!policy?.enabled) return;
      const { time_zone, calendar_id } = policy;
      const dates = calendar_id ? calendars.get(calendar_id)?.closed_dates ?? [] : [];
      const dueOn = nextWorkingDay(input.submitted_at, time_zone, dates);
      const dueAt = dueSpan(calendarDayMs(dueOn)!, time_zone).end;
      insert.run(input.submission_id, dueOn, dueAt, time_zone, INTAKE_REPLY_MAIL_PREFIX + randomUUID().replaceAll('-', ''));
    },
  };
};
