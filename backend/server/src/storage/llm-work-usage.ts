import type Database from 'better-sqlite3';
import type { ServerLlmUsageByWork } from '@recued/contracts';

type WorkKind = Exclude<keyof ServerLlmUsageByWork['tokens'], 'unattributed'>;
export type ScheduledRecipeBudgetOrigin = { schedule_id: string; recipe_id: string };
export type LlmBudgetOrigin =
  | { kind: Exclude<WorkKind, 'recipe'> }
  | { kind: 'recipe'; schedule?: ScheduledRecipeBudgetOrigin };

/** Aggregates only the tokens the owner budget records. Scheduled recipes are
 * part of recipe usage. Each reported result contributes to exactly one kind. */
export const createLlmWorkUsageStore = (db: Database.Database) => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS llm_work_usage (
      day TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('chat', 'scheduled_prompt', 'recipe', 'housekeeping')),
      schedule_id TEXT NOT NULL,
      recipe_id TEXT NOT NULL,
      tokens INTEGER NOT NULL CHECK(tokens >= 0),
      PRIMARY KEY(day, kind, schedule_id, recipe_id)
    );
  `);
  const add = db.prepare(`INSERT INTO llm_work_usage (day,kind,schedule_id,recipe_id,tokens) VALUES (?,?,?,?,?)
    ON CONFLICT(day,kind,schedule_id,recipe_id) DO UPDATE SET tokens=llm_work_usage.tokens+excluded.tokens`);
  const read = db.prepare(`SELECT kind,schedule_id,recipe_id,tokens FROM llm_work_usage
    WHERE day=? ORDER BY tokens DESC,schedule_id,recipe_id`);
  return {
    record(day: string, tokens: number, origin: LlmBudgetOrigin): void {
      if (!Number.isSafeInteger(tokens) || tokens <= 0) return;
      const schedule = origin.kind === 'recipe' ? origin.schedule : undefined;
      add.run(day, origin.kind, schedule?.schedule_id ?? '', schedule?.recipe_id ?? '', tokens);
    },
    breakdown(day: string, total: number): ServerLlmUsageByWork {
      const tokens = { chat: 0, scheduled_prompt: 0, recipe: 0, housekeeping: 0, unattributed: total };
      const schedules: ServerLlmUsageByWork['schedules'] = [];
      const rows = read.all(day) as Array<{ kind: WorkKind; schedule_id: string; recipe_id: string; tokens: number }>;
      for (const row of rows) {
        tokens[row.kind] += row.tokens;
        tokens.unattributed -= row.tokens;
        if (row.kind === 'recipe' && row.schedule_id) {
          schedules.push({ schedule_id: row.schedule_id, recipe_id: row.recipe_id, tokens: row.tokens });
        }
      }
      return { tokens, schedules };
    },
    deleteOlderDays(day: string): void {
      db.prepare('DELETE FROM llm_work_usage WHERE day<>?').run(day);
    },
  };
};
