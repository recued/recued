import type Database from 'better-sqlite3';
import type { ProjectDatePlanAddress } from '@recued/contracts';

export interface ProjectDatePlanTask {
  readonly task_id: string;
  readonly task_created_at: number;
  readonly title: string;
  readonly due_at?: number;
}

export interface ProjectDatePlanSnapshot {
  readonly request_id: string;
  readonly revision: string;
  readonly saved_at: number;
  readonly target_completion_at?: number;
  readonly tasks: readonly ProjectDatePlanTask[];
}

export const ensureProjectDatePlanSchema = (db: Database.Database): void => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS project_date_plans (
      project_id TEXT PRIMARY KEY,
      project_created_at INTEGER NOT NULL,
      plan_json TEXT NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS project_date_plan_cleanup
      AFTER DELETE ON data_project FOR EACH ROW BEGIN
        DELETE FROM project_date_plans WHERE project_id = OLD.id;
      END;
  `);
};

export const createProjectDatePlanStore = (db: Database.Database) => {
  const read = (address: ProjectDatePlanAddress): ProjectDatePlanSnapshot | undefined => {
    const row = db.prepare(`SELECT plan_json FROM project_date_plans
      WHERE project_id = ? AND project_created_at = ?`)
      .get(address.project_id, address.project_created_at) as { plan_json: string } | undefined;
    return row && JSON.parse(row.plan_json) as ProjectDatePlanSnapshot;
  };
  return {
    read,
    save(address: ProjectDatePlanAddress, prepare: (prior: ProjectDatePlanSnapshot | undefined) => ProjectDatePlanSnapshot) {
      return db.transaction(() => {
        const prior = read(address);
        const next = prepare(prior);
        if (next !== prior) db.prepare(`
          INSERT INTO project_date_plans (project_id, project_created_at, plan_json) VALUES (?, ?, ?)
          ON CONFLICT(project_id) DO UPDATE SET
            project_created_at=excluded.project_created_at, plan_json=excluded.plan_json
        `).run(address.project_id, address.project_created_at, JSON.stringify(next));
        return next;
      }).immediate();
    },
  };
};

export type ProjectDatePlanStore = ReturnType<typeof createProjectDatePlanStore>;
