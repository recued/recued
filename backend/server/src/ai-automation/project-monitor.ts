import type Database from 'better-sqlite3';
import { RECUED_BUILTIN_SOURCE_ID, RpcError, isDuePast, type Task } from '@recued/contracts';
import { TASK_TABLE, type WorkEntityStore } from '../storage/work-entity-store.js';

const source = RECUED_BUILTIN_SOURCE_ID('task');
const fail = (message: string): never => { throw new RpcError('resource_changed', message, 409); };
const gap = () => fail('Project history is incomplete. Review the current tasks before restarting.');
const limit = 500;
interface Member { id: string; created: number; due: number | null; done: boolean; past: boolean }
export interface ProjectSnapshot {
  project: string;
  created: number;
  at: number;
  members: Member[];
  cursor: number;
}
const overdue = (item: Pick<Member,'done'|'due'>, at: number, zone: string) =>
  !item.done && item.due !== null && isDuePast(item.due, at, zone);

// The local task writer and this journal share the same SQLite transaction.
// No template, polling window or replayed notification supplies an event ID.
export const createProjectMonitor = (db: Database.Database, work: WorkEntityStore) => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS automation_project_cursor (
      job TEXT PRIMARY KEY, project TEXT NOT NULL, sequence INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS automation_project_reader ON automation_project_cursor(project);
    CREATE TABLE IF NOT EXISTS automation_project_changes (
      job TEXT NOT NULL REFERENCES automation_project_cursor(job) ON DELETE CASCADE,
      sequence INTEGER NOT NULL, task TEXT NOT NULL, created INTEGER NOT NULL,
      at INTEGER NOT NULL, due INTEGER, done INTEGER NOT NULL, removed INTEGER NOT NULL,
      PRIMARY KEY(job,sequence)
    );
  `);
  const push = (row: 'NEW' | 'OLD', removed: boolean) => `
    UPDATE automation_project_cursor SET sequence=sequence+1 WHERE project=${row}.parent_project_id;
    INSERT INTO automation_project_changes
      SELECT job, sequence, ${row}.id, ${row}.created_at,
        CASE WHEN ${row}.done=1 THEN coalesce(${row}.completed_at,${row}.updated_at) ELSE ${row}.updated_at END,
        ${row}.due_at, ${row}.done,
        ${removed ? '1' : "NEW.deleted_at IS NOT NULL OR NEW.sync_state!='live'"}
      FROM automation_project_cursor WHERE project=${row}.parent_project_id
      AND (SELECT count(*) FROM automation_project_changes c WHERE c.job=automation_project_cursor.job)<2000;
  `;
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS automation_project_add AFTER INSERT ON ${TASK_TABLE}
      WHEN NEW.source_id='${source}' AND NEW.parent_project_id IS NOT NULL BEGIN ${push('NEW',false)} END;
    CREATE TRIGGER IF NOT EXISTS automation_project_drop AFTER DELETE ON ${TASK_TABLE}
      WHEN OLD.source_id='${source}' AND OLD.parent_project_id IS NOT NULL BEGIN ${push('OLD',true)} END;
    CREATE TRIGGER IF NOT EXISTS automation_project_leave AFTER UPDATE ON ${TASK_TABLE}
      WHEN OLD.source_id='${source}' AND OLD.parent_project_id IS NOT NULL AND
        (NEW.parent_project_id IS NOT OLD.parent_project_id OR NEW.source_id!=OLD.source_id)
      BEGIN ${push('OLD',true)} END;
    CREATE TRIGGER IF NOT EXISTS automation_project_change AFTER UPDATE ON ${TASK_TABLE}
      WHEN NEW.source_id='${source}' AND NEW.parent_project_id IS NOT NULL AND
        (NEW.parent_project_id IS NOT OLD.parent_project_id OR NEW.source_id!=OLD.source_id
         OR NEW.due_at IS NOT OLD.due_at OR NEW.done!=OLD.done OR NEW.created_at!=OLD.created_at
         OR NEW.deleted_at IS NOT OLD.deleted_at OR NEW.sync_state!=OLD.sync_state)
      BEGIN ${push('NEW',false)} END;
  `);
  const read = (project: string, at: number, zone: string) => {
    const p = work.readProject(project);
    if (!p || p.source_id !== RECUED_BUILTIN_SOURCE_ID('project') || p.deleted_at != null || p.pending_write
      || p.sync_state !== 'live' || p.state !== 'active' || p.work_hold_at != null || p.connection_id)
      return fail('Choose an active, local Recued project. Other projects need a separate report.');
    const rows = work.listTasks({ parent_project_id: project, source_id: source, limit: limit + 1 });
    if (rows.length > limit || rows.some(t => t.pending_write || t.connection_id || t.sync_state !== 'live'))
      return fail('I can’t cover all tasks in this project. Review a smaller list.');
    const members = rows.map(t => {
      const due = t.due_at ?? null;
      return { id:t.id, created:t.created_at, done:t.done, due, past:overdue({ done:t.done, due }, at, zone) };
    }).sort((a,b) => a.id.localeCompare(b.id));
    return { snapshot: { project, created:p.created_at, at, members, cursor:0 }, title:p.title, rows };
  };
  const start = (job: string, project: string) => {
    db.prepare('INSERT INTO automation_project_cursor VALUES (?,?,0)').run(job,project);
  };
  const stop = (job: string) => { db.prepare('DELETE FROM automation_project_cursor WHERE job=?').run(job); };
  const advance = (job: string, before: ProjectSnapshot, at: number, zone: string) => {
    const { snapshot, rows } = read(before.project,at,zone);
    if (before.created !== snapshot.created || before.at > at) return gap();
    const cursor = db.prepare('SELECT sequence FROM automation_project_cursor WHERE job=? AND project=?')
      .pluck().get(job,before.project);
    if (typeof cursor !== 'number' || cursor < before.cursor || cursor - before.cursor > 2000) return gap();
    const changes = db.prepare('SELECT * FROM automation_project_changes WHERE job=? AND sequence>? ORDER BY sequence')
      .all(job,before.cursor) as Array<{sequence:number; task:string; created:number; at:number; due:number|null; done:number; removed:number}>;
    const state = new Map(before.members.map(m => [m.id,m]));
    const entered = new Set<string>();
    const observe = (item: Member, when: number) => {
      const past = overdue(item,when,zone);
      if (past && !item.past) entered.add(item.id);
      item.past = past;
    };
    let seq = before.cursor;
    for (const change of changes) {
      if (change.sequence !== ++seq) return gap();
      const m = state.get(change.task);
      if (m && m.created !== change.created) return gap();
      const changed = Math.max(before.at,Math.min(change.at,at));
      if (m) observe(m,changed);
      if (change.removed) state.delete(change.task);
      else {
        const next = {id:change.task,created:change.created,due:change.due,done:!!change.done,past:m?.past ?? false};
        observe(next,changed);
        state.set(next.id,next);
      }
    }
    if (seq !== cursor || snapshot.members.length !== state.size) return gap();
    for (const item of snapshot.members) {
      const last = state.get(item.id);
      if (!last || last.due !== item.due || last.done !== item.done || last.created !== item.created) return gap();
      observe(last,at);
    }
    const titles = describe(rows, snapshot, entered);
    db.prepare('DELETE FROM automation_project_changes WHERE job=? AND sequence<=?').run(job,seq);
    return { snapshot:{ ...snapshot, cursor }, titles };
  };
  return { read, start, stop, advance };
};

export const describe = (rows: Task[], snapshot: ProjectSnapshot, changed: Set<string>) => {
  const byId = new Map(rows.map(r => [r.id,r.title]));
  const active = new Set(snapshot.members.filter(m => m.past).map(m => m.id));
  return [...changed].map(id => {
    const title = byId.get(id);
    if (!title) return 'An overdue task left this project. Review the project history.';
    return title + (active.has(id) ? ' · Overdue' : ' · No longer overdue');
  });
};
