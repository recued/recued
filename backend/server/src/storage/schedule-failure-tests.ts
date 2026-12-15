import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { RECIPE_RUN_CAPTURE_LIMITS as LIMIT, RpcError, type ScheduleFailureTestStatus } from '@recued/contracts';
import { buildRecipeRunCaptureDraft, copyRecipeCaptureJson, type ExecutionResult, type RecipeRunCaptureInput } from '@recued/engine';
import type { Schedule } from '@recued/scheduler';
import { executeResponseAuditRunId, type ExecuteResponse, type InternalExecuteOverrides } from '../types.js';
import type { PreapprovalCodec } from './preapproval-codec.js';

export interface RetainedScheduleFailure {
  capture_id: string;
  recipe_id: string;
  run_id: string;
  created_at: number;
  encrypted: string;
  current(): boolean;
}

interface FailureRow {
  generation: string;
  recipe_id: string;
  sequence: number;
  run_id: string | null;
  capture_id: string | null;
  saved_at: number | null;
  encrypted: string | null;
}

export function createScheduleFailureTests(
  db: Database.Database,
  codec: PreapprovalCodec,
  changed: () => void = () => {},
  now: () => number = Date.now,
) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schedule_failure_tests (
      schedule_id TEXT PRIMARY KEY REFERENCES schedules(schedule_id) ON DELETE CASCADE,
      recipe_id TEXT NOT NULL, generation TEXT NOT NULL,
      sequence INTEGER NOT NULL DEFAULT 0, saved_sequence INTEGER NOT NULL DEFAULT 0,
      run_id TEXT UNIQUE, capture_id TEXT, saved_at INTEGER, encrypted TEXT
    );
    CREATE TRIGGER IF NOT EXISTS clear_schedule_failure_test_on_audit_delete
    AFTER DELETE ON audit_entries BEGIN
      UPDATE schedule_failure_tests SET run_id = NULL, capture_id = NULL, saved_at = NULL, encrypted = NULL
        WHERE run_id = OLD.key;
    END;
  `);
  const get = db.prepare<[string], FailureRow>(`
    SELECT f.* FROM schedule_failure_tests f JOIN schedules s USING (schedule_id)
    WHERE f.schedule_id = ? AND f.recipe_id = s.recipe_id
  `);
  const byRun = db.prepare<[string], FailureRow>(`
    SELECT f.* FROM schedule_failure_tests f JOIN schedules s USING (schedule_id)
    JOIN audit_entries a ON a.key = f.run_id
    WHERE f.run_id = ? AND f.recipe_id = s.recipe_id
  `);
  const reserve = db.prepare<[string, string], Pick<FailureRow, 'generation' | 'sequence'>>(`
    UPDATE schedule_failure_tests SET sequence = sequence + 1
    WHERE schedule_id = ? AND recipe_id = ?
    RETURNING generation, sequence
  `);
  const totalOtherBytes = db.prepare<[string], { total: number }>(`
    SELECT COALESCE(SUM(length(encrypted)), 0) AS total FROM schedule_failure_tests WHERE schedule_id <> ?
  `);
  const save = db.prepare(`
    UPDATE schedule_failure_tests SET saved_sequence = ?, run_id = ?, capture_id = ?, saved_at = ?, encrypted = ?
    WHERE schedule_id = ? AND generation = ? AND saved_sequence < ?
      AND EXISTS (SELECT 1 FROM audit_entries WHERE key = ?)
  `);
  const publish = db.transaction((scheduleId: string, generation: string, sequence: number, runId: string, captureId: string, encrypted: string) => {
    if (get.get(scheduleId)?.generation !== generation
      || totalOtherBytes.get(scheduleId)!.total + Buffer.byteLength(encrypted) > LIMIT.retained_bytes) return false;
    return save.run(sequence, runId, captureId, now(), encrypted, scheduleId, generation, sequence, runId).changes === 1;
  }).immediate;
  const update = db.transaction((id: string, enabled: boolean) => {
    const row = db.prepare<[string], { recipe_id: string }>('SELECT recipe_id FROM schedules WHERE schedule_id = ?').get(id);
    if (!row) throw new RpcError('not_found', 'This schedule no longer exists.', 404);
    if (!enabled) return db.prepare('DELETE FROM schedule_failure_tests WHERE schedule_id = ?').run(id).changes > 0;
    if (get.get(id)) return false;
    db.prepare('DELETE FROM schedule_failure_tests WHERE schedule_id = ?').run(id);
    db.prepare('INSERT INTO schedule_failure_tests (schedule_id, recipe_id, generation) VALUES (?, ?, ?)').run(id, row.recipe_id, randomUUID());
    return true;
  }).immediate;
  let active = 0;
  const notify = (): void => { try { changed(); } catch { /* Artifact delivery is independent of execution. */ } };

  return {
    set(id: string, enabled: boolean) { if (update(id, enabled)) notify(); return { enabled }; },
    status(id: string): ScheduleFailureTestStatus {
      const row = get.get(id);
      return {
        enabled: row !== undefined,
        ...(row?.run_id && row.saved_at !== null ? { latest: { run_id: row.run_id, saved_at: row.saved_at } } : {}),
      };
    },
    hasRun(runId: string, recipeId: string): boolean { return byRun.get(runId)?.recipe_id === recipeId; },
    read(runId: string, recipeId: string): RetainedScheduleFailure | undefined {
      const row = byRun.get(runId);
      if (row?.recipe_id !== recipeId || !row.capture_id || row.saved_at === null || row.encrypted === null) return;
      const capture_id = row.capture_id;
      return {
        capture_id, recipe_id: recipeId, run_id: runId, created_at: row.saved_at, encrypted: row.encrypted,
        current: () => byRun.get(runId)?.capture_id === capture_id,
      };
    },
    begin(schedule: Pick<Schedule, 'schedule_id' | 'recipe_id'>) {
      if (active >= LIMIT.active || get.get(schedule.schedule_id)?.recipe_id !== schedule.recipe_id) return;
      codec.assertUnlocked();
      const ticket = reserve.get(schedule.schedule_id, schedule.recipe_id);
      if (!ticket) return;
      active++;
      let input: RecipeRunCaptureInput | undefined;
      let result: ExecutionResult | undefined;
      const abort = new AbortController();
      let publishing = false;
      const valid = () => {
        codec.assertUnlocked();
        return get.get(schedule.schedule_id)?.generation === ticket.generation;
      };
      const stop = () => {
        if (abort.signal.aborted) return;
        abort.abort();
        clearInterval(watch);
        input = result = undefined;
        active--;
      };
      const observe = (copy: () => void) => {
        if (abort.signal.aborted) return;
        try { if (valid()) copy(); else stop(); } catch { stop(); }
      };
      const watch = setInterval(() => { observe(() => {}); }, 200);
      watch.unref();
      const observer: NonNullable<InternalExecuteOverrides['regression_capture']> = {
        input: value => observe(() => { input = copyRecipeCaptureJson(value); }),
        result: value => {
          if (!input || value.success || value.awaiting_approval || value.awaiting_peer || value.trigger_skipped) { stop(); return; }
          observe(() => { result = copyRecipeCaptureJson({ ...value, output: { render: [], sidebar: [] } }); });
        },
      };
      return {
        observer,
        discard() { if (!publishing) stop(); },
        async keep(runId: string): Promise<void> {
          if (!input || !result || abort.signal.aborted || publishing) return;
          const sample = input, attempt = result;
          input = result = undefined;
          publishing = true;
          const captureId = randomUUID();
          const timeout = setTimeout(stop, 10_000);
          timeout.unref();
          try {
            const draft = await buildRecipeRunCaptureDraft(captureId, sample, attempt, abort.signal);
            if (abort.signal.aborted || !draft.replay_matches || !valid()) return;
            const encrypted = await codec.seal(draft);
            if (!abort.signal.aborted && valid()
              && publish(schedule.schedule_id, ticket.generation, ticket.sequence, runId, captureId, encrypted)) notify();
          } catch { /* The previous replayable failure is still available. */ }
          finally { clearTimeout(timeout); stop(); }
        },
      };
    },
  };
}

export type ScheduleFailureTests = ReturnType<typeof createScheduleFailureTests>;

export async function withScheduleFailureTest(
  tests: Pick<ScheduleFailureTests, 'begin'> | undefined,
  schedule: Pick<Schedule, 'schedule_id' | 'recipe_id'>,
  execute: (observer: InternalExecuteOverrides['regression_capture']) => Promise<ExecuteResponse>,
): Promise<ExecuteResponse> {
  let recording: ReturnType<ScheduleFailureTests['begin']>;
  try { recording = tests?.begin(schedule); }
  catch { /* The run can proceed when recording is unavailable. */ }
  try {
    const result = await execute(recording?.observer);
    const runId = executeResponseAuditRunId(result);
    if (runId && !result.success && !result.awaiting_approval && !result.awaiting_peer && !result.run_terminated) {
      void recording?.keep(runId);
    }
    return result;
  } finally { recording?.discard(); }
}
