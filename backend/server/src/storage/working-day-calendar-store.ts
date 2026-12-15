import type Database from 'better-sqlite3';
import type { WorkingDayCalendar } from '@recued/contracts';

export const createWorkingDayCalendarStore = (db: Database.Database, reportDelta?: (bytes: number) => void) => {
  db.exec('CREATE TABLE IF NOT EXISTS schedule_closure_calendars (calendar_id TEXT NOT NULL PRIMARY KEY, data TEXT NOT NULL)');
  const byId = db.prepare('SELECT data FROM schedule_closure_calendars WHERE calendar_id = ?');
  const all = db.prepare('SELECT data FROM schedule_closure_calendars');
  const save = db.prepare(`INSERT INTO schedule_closure_calendars (calendar_id, data) VALUES (?, ?)
    ON CONFLICT (calendar_id) DO UPDATE SET data = excluded.data`);
  return {
    list(): WorkingDayCalendar[] {
      return (all.all() as { data: string }[]).map(row => JSON.parse(row.data) as WorkingDayCalendar)
        .sort((a, b) => a.name.localeCompare(b.name));
    },
    get(id: string): WorkingDayCalendar | null {
      const row = byId.get(id) as { data: string } | undefined;
      return row ? JSON.parse(row.data) as WorkingDayCalendar : null;
    },
    set(calendar: WorkingDayCalendar): void {
      const before = byId.get(calendar.calendar_id) as { data: string } | undefined;
      const data = JSON.stringify(calendar);
      save.run(calendar.calendar_id, data);
      reportDelta?.(data.length - (before?.data.length ?? 0));
    },
  };
};
