import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  isAssetDate, isRecordsExecutionBinding, RECORDS_MAX_ID_BYTES, RECORDS_MAX_IN_ITEMS, RECUED_BUILTIN_SOURCE_ID, RecordsContractError, RpcError, TASK_TIME_DESCRIPTION_MAX,
  type IngredientManifest, type Project, type ProjectTaskTime, type ProjectTimeEstimateRequest, type ProjectTimeReadRequest, type ProjectTimeView, type Task, type TaskTimeChangeRequest,
  type RecordsExecutionBinding, type RecordsFriendlyRecord, type TaskTimeEngagement, type TaskTimeEngagementPage,
  type TaskTimeEngagementRequest, type TaskTimeEntry, type TaskTimeEntryDraft, type TaskTimeEntryValues,
  type TaskTimeLogTarget, type TaskTimeMoveReview, type TaskTimeMoveReviewRequest, type TaskTimeRef, type TaskTimeReviewPage, type TaskTimeReviewRequest,
  type TaskTimeReviewTimer, type TaskTimeSplitReview, type TaskTimeSplitReviewRequest, type TaskTimeView,
} from '@recued/contracts';
import { commitLocalTransaction } from './local-transaction.js';
import { BILLABLE_HOURS_OWNER, type RecordsStore } from './records/store.js';
import { TASK_TABLE, type WorkEntityStore } from './storage/work-entity-store.js';
import { createProjectTimeForecast } from './project-time-forecast.js';

export { BILLABLE_HOURS_OWNER };

const LOCAL_TASK = RECUED_BUILTIN_SOURCE_ID('task');
const LOCAL_PROJECT = RECUED_BUILTIN_SOURCE_ID('project');
const PAGE_SIZE = 20;
const PROJECT_TIME_PAGE_SIZE = 50;
const STOPPED_FOR_REVIEW = 'stopped_at IS NOT NULL AND save_hash IS NULL AND discarded=0';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const revisionPattern = /^[a-f0-9]{64}$/u;
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const bad = (message: string): never => { throw new RpcError('bad_request', message, 400); };
const changed = (message: string): never => { throw new RpcError('resource_changed', message, 409); };
const unavailable = (): never => { throw new RpcError('not_configured', 'Install or update Billable Hours to save time from a task.', 503); };

interface TimerRow {
  timer_id: string;
  task_id: string;
  task_created_at: number;
  started_at: number;
  stopped_at: number | null;
  discarded: number;
  save_hash: string | null;
  switched_from_timer_id: string | null;
}

interface TimeEntryReceipt { input_hash: string; entry_incarnation: string }
interface TimeSplitReceipt extends TimeEntryReceipt { destination_incarnation: string }

// The task incarnation is part of the existing ledger reference, so a later
// task that reuses the same ID cannot inherit its time entries.
const ledgerRef = (task: Pick<Task, 'id' | 'created_at'>) => `recued/task/${task.id}/${task.created_at}`;

const logTarget = (task: Task, project: Project | null): TaskTimeLogTarget => ({
  project_title: project?.title ?? null,
  revision: hash([task.id, task.created_at, task.parent_project_id ?? null, project?.created_at ?? null, project?.title ?? null]),
});

const entryValues = (input: TaskTimeEntryValues): TaskTimeEntryValues => {
  const { worked_on, minutes, description, billable } = input;
  if (!Number.isSafeInteger(minutes) || minutes < 1 || !isAssetDate(worked_on)
    || typeof description !== 'string' || description.length > TASK_TIME_DESCRIPTION_MAX
    || typeof billable !== 'boolean') {
    return bad('Enter a valid work date, whole minutes, and a description within the length limit.');
  }
  return { worked_on, minutes, description: description.trim(), billable };
};

const entryDraft = (input: TaskTimeEntryDraft): TaskTimeEntryDraft => {
  const { engagement_id, engagement_revision } = input;
  if (typeof engagement_id !== 'string' || !engagement_id
    || typeof engagement_revision !== 'string' || !revisionPattern.test(engagement_revision)) {
    return bad('Choose an active engagement before saving your time.');
  }
  return { engagement_id, engagement_revision, ...entryValues(input) };
};

const entryBilling = (row: RecordsFriendlyRecord): TaskTimeEntry['billing'] => {
  const reference = typeof row.invoice_ref === 'string' ? row.invoice_ref.trim() : '';
  return reference || row.invoiced === true || typeof row.invoiced_at === 'string'
    ? { reference: reference || null } : undefined;
};

const entryRevision = (
  activation: number,
  { record, incarnation }: NonNullable<ReturnType<RecordsStore['reviewSnapshot']>>,
): string => hash([activation, incarnation, record.id, record._record.version, record._record.revision]);

const taskTimeRow = (task_id: string, task_created_at: number, title: string, done: boolean): ProjectTaskTime =>
  ({ task_id, task_created_at, title, done, total_minutes: 0, billable_minutes: 0, non_billable_minutes: 0 });

const addMinutes = (row: ProjectTaskTime, minutes: number, billable: number): void => {
  row.total_minutes += minutes;
  row.billable_minutes += billable;
  row.non_billable_minutes += minutes - billable;
};

const withRecordsErrors = <T>(action: () => T): T => {
  try { return action(); }
  catch (error) {
    if (error instanceof RecordsContractError) {
      throw new RpcError(error.code, error.message, ['records_not_ready', 'records_stale_operation'].includes(error.code) ? 409 : 400);
    }
    throw error;
  }
};

export const createTaskTimeTracking = (deps: {
  db: Database.Database;
  work: Pick<WorkEntityStore, 'readTask' | 'readProject' | 'listTasks'>;
  records: Pick<RecordsStore, 'getNamespace' | 'getNamespaceState' | 'reviewSnapshot' | 'ownerSearch'
    | 'ownerGroupedAggregate' | 'ownerProjectTimeEntries' | 'readTaskTimeProject' | 'recordTaskTimeProject' | 'execute'>;
  manifest: () => IngredientManifest | null;
  now?: () => number;
}) => {
  const { db, work, records } = deps;
  const now = deps.now ?? Date.now;
  const forecasts = createProjectTimeForecast(db, work);
  db.exec(`
    CREATE TABLE IF NOT EXISTS task_work_timers (
      timer_id TEXT PRIMARY KEY, task_id TEXT NOT NULL, task_created_at INTEGER NOT NULL,
      started_at INTEGER NOT NULL, stopped_at INTEGER,
      discarded INTEGER NOT NULL DEFAULT 0, save_hash TEXT, switched_from_timer_id TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_running_task_timer ON task_work_timers((1)) WHERE stopped_at IS NULL;
    CREATE INDEX IF NOT EXISTS task_work_timers_to_review ON task_work_timers(task_id, task_created_at, stopped_at, timer_id)
      WHERE ${STOPPED_FOR_REVIEW};
    CREATE INDEX IF NOT EXISTS task_work_timers_review_order ON task_work_timers(stopped_at DESC, timer_id)
      WHERE ${STOPPED_FOR_REVIEW};
    CREATE TRIGGER IF NOT EXISTS stop_timer_on_task_delete AFTER UPDATE OF deleted_at ON ${TASK_TABLE}
      WHEN NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL
      BEGIN UPDATE task_work_timers SET stopped_at=max(started_at, NEW.deleted_at)
        WHERE task_id=NEW.id AND task_created_at=NEW.created_at AND stopped_at IS NULL; END;
    CREATE TRIGGER IF NOT EXISTS delete_task_work_timers AFTER DELETE ON ${TASK_TABLE}
      BEGIN DELETE FROM task_work_timers WHERE task_id=OLD.id; END;
    CREATE TABLE IF NOT EXISTS task_manual_time_receipts (
      request_id TEXT PRIMARY KEY NOT NULL,
      input_hash TEXT NOT NULL,
      entry_incarnation TEXT NOT NULL
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS task_time_move_receipts (
      request_id TEXT PRIMARY KEY NOT NULL,
      input_hash TEXT NOT NULL,
      entry_incarnation TEXT NOT NULL
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS task_time_split_receipts (
      request_id TEXT PRIMARY KEY NOT NULL,
      input_hash TEXT NOT NULL,
      entry_incarnation TEXT NOT NULL,
      destination_incarnation TEXT NOT NULL
    ) WITHOUT ROWID;
  `);

  db.transaction(() => {
    const column = db.prepare("SELECT 1 FROM pragma_table_info('task_work_timers') WHERE name='switched_from_timer_id'");
    if (!column.get()) db.exec('ALTER TABLE task_work_timers ADD COLUMN switched_from_timer_id TEXT');
  }).immediate();

  const byId = db.prepare('SELECT * FROM task_work_timers WHERE timer_id=?');
  const running = db.prepare('SELECT * FROM task_work_timers WHERE stopped_at IS NULL');
  const insert = db.prepare(`INSERT INTO task_work_timers
    (timer_id,task_id,task_created_at,started_at,switched_from_timer_id) VALUES(?,?,?,?,?)`);
  const stop = db.prepare('UPDATE task_work_timers SET stopped_at=max(started_at, ?) WHERE timer_id=? AND stopped_at IS NULL');
  const discard = db.prepare('UPDATE task_work_timers SET discarded=1 WHERE timer_id=?');
  const save = db.prepare('UPDATE task_work_timers SET save_hash=? WHERE timer_id=?');
  const reviewRows = db.prepare(`SELECT timer_id, started_at, stopped_at FROM task_work_timers
    WHERE task_id=? AND task_created_at=? AND ${STOPPED_FOR_REVIEW}
    ORDER BY stopped_at DESC, timer_id LIMIT ?`);
  const reviewableTimers = `FROM task_work_timers AS timer
    JOIN ${TASK_TABLE} AS task ON task.id=timer.task_id AND task.created_at=timer.task_created_at
    WHERE ${STOPPED_FOR_REVIEW} AND task.source_id=@source_id AND task.sync_state='live'
      AND task.deleted_at IS NULL AND task.pending_write_blob IS NULL`;
  const pendingCount = db.prepare(`SELECT count(*) ${reviewableTimers}`).pluck();
  const pendingPage = db.prepare(`SELECT timer.timer_id, timer.task_id, timer.task_created_at,
      timer.started_at, timer.stopped_at, task.title AS task_title, task.done AS task_done
    ${reviewableTimers}
      AND (@stopped_at IS NULL OR timer.stopped_at<@stopped_at
        OR (timer.stopped_at=@stopped_at AND timer.timer_id>@timer_id))
    ORDER BY timer.stopped_at DESC, timer.timer_id LIMIT ${PAGE_SIZE + 1}`);
  const manualReceipt = db.prepare('SELECT input_hash, entry_incarnation FROM task_manual_time_receipts WHERE request_id=?');
  const recordManualReceipt = db.prepare('INSERT INTO task_manual_time_receipts(request_id, input_hash, entry_incarnation) VALUES(?,?,?)');
  const moveReceipt = db.prepare<[string], TimeEntryReceipt>('SELECT input_hash, entry_incarnation FROM task_time_move_receipts WHERE request_id=?');
  const recordMove = db.prepare('INSERT INTO task_time_move_receipts(request_id, input_hash, entry_incarnation) VALUES(?,?,?)');
  const splitReceipt = db.prepare<[string], TimeSplitReceipt>(
    'SELECT input_hash, entry_incarnation, destination_incarnation FROM task_time_split_receipts WHERE request_id=?');
  const recordSplit = db.prepare(`INSERT INTO task_time_split_receipts
    (request_id, input_hash, entry_incarnation, destination_incarnation) VALUES(?,?,?,?)`);

  const localTask = (task: Task | null): task is Task => task?.source_id === LOCAL_TASK
    && task.deleted_at == null && task.sync_state === 'live' && !task.pending_write;

  const taskFor = (ref: TaskTimeRef): Task => {
    if (!ref || typeof ref.task_id !== 'string' || !ref.task_id || !Number.isSafeInteger(ref.task_created_at) || ref.task_created_at < 0) {
      return bad('Open the task to track its time.');
    }
    const task = work.readTask(ref.task_id);
    if (!localTask(task) || task.created_at !== ref.task_created_at) {
      return changed('Reopen the current Recued task to track its time.');
    }
    return task;
  };

  const billing = () => {
    const state = records.getNamespaceState(BILLABLE_HOURS_OWNER);
    if (state?.state !== 'ready') return null;
    const operations = Object.values(deps.manifest()?.surfaces?.records?.executes ?? {});
    const entryBinding = (action: 'create' | 'update') => operations.find((op): op is RecordsExecutionBinding =>
      isRecordsExecutionBinding(op) && op.entity === 'entry' && op.action === action
      && op.owner.publisher === BILLABLE_HOURS_OWNER.publisher && op.owner.pack_slug === BILLABLE_HOURS_OWNER.pack_slug
      && op.pack_version === state.version && op.declaration_hash === state.declaration_hash
      && op.storage_schema_hash === state.storage_schema_hash);
    const binding = entryBinding('create');
    if (!binding) return null;
    const namespace = records.getNamespace(BILLABLE_HOURS_OWNER);
    if (!namespace?.schema.entities.entry?.fields.some(field => field.key === 'task_ref' && field.kind === 'string')) return null;
    return { binding, updateBinding: entryBinding('update'), activation: namespace.activation_generation };
  };

  const engagement = (id: string, activation: number): TaskTimeEngagement | null => {
    const snapshot = records.reviewSnapshot(BILLABLE_HOURS_OWNER, 'engagement', id);
    if (!snapshot) return null;
    const { record } = snapshot;
    if (record.status !== 'active' || typeof record.label !== 'string' || typeof record.client !== 'string') return null;
    const revision = hash([activation, snapshot.incarnation, id, record._record.version, record._record.revision]);
    return { id, label: record.label, client: record.client, revision };
  };

  const creditedProject = (task: Task): Project | null => {
    const parent = task.parent_project_id ? work.readProject(task.parent_project_id) : null;
    return parent?.source_id === LOCAL_PROJECT && parent.deleted_at == null && parent.sync_state === 'live' ? parent : null;
  };

  const creditEntry = (entry_id: string, task: Task, project: Project | null, incarnation?: string): void => {
    records.recordTaskTimeProject({ entry_id, task_id: task.id, task_created_at: task.created_at,
      project_id: project?.id ?? null, project_created_at: project?.created_at ?? null },
    incarnation === undefined ? undefined : { expected_incarnation: incarnation });
  };

  const insertEntry = (entry_id: string, binding: RecordsExecutionBinding, task: Task, project: Project | null,
    engagement_ref: string, values: TaskTimeEntryValues): void => {
    records.execute({ binding, principal: 'user_self', args: { id: entry_id, values: {
      engagement_ref, worked_on: values.worked_on, period: values.worked_on.slice(0, 7),
      minutes: values.minutes, description: values.description, billable: values.billable, invoiced: false,
      logged_at: new Date(now()).toISOString(), task_ref: ledgerRef(task),
    } } });
    creditEntry(entry_id, task, project);
  };

  const saveEntry = (entry_id: string, task: Task, project: Project | null, draft: TaskTimeEntryDraft): void => {
    const current = billing() ?? unavailable();
    const target = engagement(draft.engagement_id, current.activation);
    if (target?.revision !== draft.engagement_revision) return changed('The engagement changed. Choose it again before saving.');
    insertEntry(entry_id, current.binding, task, project, 'engagement/' + target.id, draft);
  };

  const savedValues = (record: RecordsFriendlyRecord): TaskTimeEntryValues | null =>
    typeof record.worked_on === 'string' && typeof record.minutes === 'number' ? {
      worked_on: record.worked_on, minutes: record.minutes,
      description: typeof record.description === 'string' ? record.description : '', billable: record.billable === true,
    } : null;

  const view = (task: Task): TaskTimeView => {
    const current = billing();
    const available = current !== null;
    const active = running.get() as TimerRow | undefined;
    const activeTask = active ? work.readTask(active.task_id) : null;
    const recentEntries = current ? records.ownerSearch({
      owner: BILLABLE_HOURS_OWNER, entity: 'entry', filters: { task_ref: ledgerRef(task) },
      sort: '-logged_at', limit: PAGE_SIZE, include_orphaned: false,
    }).records.flatMap((row): TaskTimeEntry[] => {
      const values = savedValues(row);
      if (!values) return [];
      const savedBilling = entryBilling(row);
      const snapshot = !savedBilling && current.updateBinding
        ? records.reviewSnapshot(BILLABLE_HOURS_OWNER, 'entry', row.id) : null;
      return [{ id: row.id, ...values,
        ...(savedBilling ? { billing: savedBilling } : {}),
        ...(snapshot ? { edit_revision: entryRevision(current.activation, snapshot) } : {}),
      }];
    }) : [];
    return {
      available, server_now: now(), timer_switch_available: true,
      ...(current?.updateBinding ? { entry_move_available: true as const, entry_split_available: true as const } : {}),
      ...(available ? { log_target: logTarget(task, creditedProject(task)) } : {}),
      running: active && activeTask?.created_at === active.task_created_at
        ? { timer_id: active.timer_id, task_id: active.task_id, task_created_at: active.task_created_at,
          task_title: activeTask.title, started_at: active.started_at } : null,
      stopped: reviewRows.all(task.id, task.created_at, PAGE_SIZE) as TaskTimeView['stopped'],
      recent_entries: recentEntries,
    };
  };

  const readPending = (input: TaskTimeReviewRequest): TaskTimeReviewPage => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return bad('Open the stopped timers to review time.');
    const { cursor } = input;
    if (cursor !== undefined && (!cursor || !Number.isSafeInteger(cursor.stopped_at) || cursor.stopped_at < 0
      || typeof cursor.timer_id !== 'string' || !uuid.test(cursor.timer_id))) {
      return bad('Choose a valid page of stopped timers.');
    }
    const rows = pendingPage.all({ source_id: LOCAL_TASK, stopped_at: cursor?.stopped_at ?? null,
      timer_id: cursor?.timer_id ?? null }) as (Omit<TaskTimeReviewTimer, 'task_done'> & { task_done: number })[];
    const timers = rows.slice(0, PAGE_SIZE).map(row => ({ ...row, task_done: row.task_done !== 0 }));
    const last = timers.at(-1);
    return {
      available: billing() !== null, count: pendingCount.get({ source_id: LOCAL_TASK }) as number, timers,
      ...(last && rows.length > PAGE_SIZE ? { next_cursor: { stopped_at: last.stopped_at, timer_id: last.timer_id } } : {}),
    };
  };

  const readProject = (input: ProjectTimeReadRequest): ProjectTimeView => {
    const offset = input?.offset ?? 0;
    if (!input || typeof input.project_id !== 'string' || !input.project_id.trim()
      || !Number.isSafeInteger(input.project_created_at) || input.project_created_at < 0) {
      return bad('Open a Recued project to view its logged time.');
    }
    const lifetime = 'scope' in input;
    if (lifetime && input.scope !== 'lifetime') return bad('Choose a valid scope for the report.');
    // Records work dates are four-digit calendar dates. Use the full range
    // for lifetime totals, through the same attribution path as date reports.
    const { from, through } = lifetime ? { from: '0000-01-01', through: '9999-12-31' } : input;
    const forecastOffset = lifetime ? input.forecast_offset : undefined;
    const validOffset = (value: number) => Number.isSafeInteger(value) && value >= 0
      && value <= Number.MAX_SAFE_INTEGER - PROJECT_TIME_PAGE_SIZE;
    if (!isAssetDate(from) || !isAssetDate(through) || from > through || !validOffset(offset)
      || forecastOffset !== undefined && !validOffset(forecastOffset)) {
      return bad('Choose a valid start and end date for the report.');
    }
    return withRecordsErrors(() => db.transaction(() => {
      const project = work.readProject(input.project_id);
      if (!project || project.created_at !== input.project_created_at || project.source_id !== LOCAL_PROJECT
        || project.deleted_at != null || project.sync_state !== 'live') {
        return changed('Reopen the current Recued project to view its logged time.');
      }
      const state = records.getNamespaceState(BILLABLE_HOURS_OWNER);
      const fields = state?.state === 'ready'
        ? records.getNamespace(BILLABLE_HOURS_OWNER)?.schema.entities.entry?.fields : undefined;
      if (!fields || ![['task_ref', 'string'], ['worked_on', 'date'], ['minutes', 'number'], ['billable', 'boolean']]
        .every(([key, kind]) => fields.some(field => field.key === key && field.kind === kind))) {
        throw new RpcError('not_configured', 'Install or update Billable Hours to view logged time on this project.', 503);
      }
      const byTask = new Map<string, ProjectTaskTime>();
      for (const entry of records.ownerProjectTimeEntries({ project_id: project.id, project_created_at: project.created_at, from, through })) {
        const ref = ledgerRef({ id: entry.task_id, created_at: entry.task_created_at });
        let row = byTask.get(ref);
        if (!row) {
          const task = work.readTask(entry.task_id);
          const available = task?.created_at === entry.task_created_at && task.source_id === LOCAL_TASK
            && task.deleted_at == null && task.sync_state === 'live';
          row = taskTimeRow(entry.task_id, entry.task_created_at, available ? task.title : 'Task unavailable', available && task.done);
          row.recorded_for_project = true;
          if (!available) row.task_unavailable = true;
          byTask.set(ref, row);
        }
        addMinutes(row, entry.minutes, entry.billable === 1 ? entry.minutes : 0);
      }

      const openTasks = lifetime && project.time_budget_minutes !== undefined ? [] as Task[] : undefined;
      let current_assignment_minutes = 0;
      // Entries without a captured project decision still use the current
      // task incarnation. Captured entries (including unassigned time) are
      // excluded even if their task has moved into this project.
      for (let first = 0; ; first += RECORDS_MAX_IN_ITEMS) {
        const members = work.listTasks({ parent_project_id: project.id, ...(openTasks ? {} : { source_id: LOCAL_TASK }),
          sync_states: ['live'], limit: RECORDS_MAX_IN_ITEMS, offset: first });
        if (openTasks) openTasks.push(...members.filter(task => !task.done));
        const local = members.filter(task => task.source_id === LOCAL_TASK);
        if (local.length > 0) {
          const filters = [
            { task_ref: { op: 'in', value: local.map(ledgerRef) }, worked_on: { op: 'gte', value: from } },
            { worked_on: { op: 'lte', value: through } },
          ];
          const sumByTask = (where: readonly Record<string, unknown>[]) => {
            const report = records.ownerGroupedAggregate({ owner: BILLABLE_HOURS_OWNER, entity: 'entry',
              scope_field: 'task_ref', group_by: 'task_ref', select: { minutes: { fn: 'sum', field: 'minutes' } }, filters: where,
              exclude_task_time_attributions: true });
            if (!report.complete) throw new RpcError('records_query_budget', 'Choose a shorter date range for this project.', 400);
            return new Map(report.groups.map(({ key, values }) => [key, Number(values.minutes ?? 0)]));
          };
          const saved = sumByTask(filters);
          if (saved.size > 0) {
            const billed = sumByTask([...filters, { billable: true }]);
            for (const member of local) {
              const ref = ledgerRef(member);
              const minutes = saved.get(ref);
              if (minutes === undefined) continue;
              const row = byTask.get(ref) ?? taskTimeRow(member.id, member.created_at, member.title, member.done);
              addMinutes(row, minutes, billed.get(ref) ?? 0);
              row.current_assignment_minutes = minutes;
              current_assignment_minutes += minutes;
              byTask.set(ref, row);
            }
          }
        }
        if (members.length < RECORDS_MAX_IN_ITEMS) break;
      }
      const tasks = [...byTask.values()];
      tasks.sort((a, b) => b.total_minutes - a.total_minutes || a.title.localeCompare(b.title)
        || a.task_id.localeCompare(b.task_id) || a.task_created_at - b.task_created_at);
      const total_minutes = tasks.reduce((sum, row) => sum + row.total_minutes, 0);
      const billable_minutes = tasks.reduce((sum, row) => sum + row.billable_minutes, 0);
      const end = offset + PROJECT_TIME_PAGE_SIZE;
      const forecast = openTasks && project.time_budget_minutes !== undefined
        ? forecasts.summarize(project, project.time_budget_minutes, total_minutes, openTasks,
          task => byTask.get(ledgerRef(task))?.total_minutes ?? 0, forecastOffset, PROJECT_TIME_PAGE_SIZE)
        : undefined;
      return { total_minutes, billable_minutes, non_billable_minutes: total_minutes - billable_minutes,
        current_assignment_minutes, ...(forecast ? { forecast } : {}),
        task_count: tasks.length, offset, tasks: tasks.slice(offset, end),
        ...(offset > 0 ? { previous_offset: Math.max(0, offset - PROJECT_TIME_PAGE_SIZE) } : {}),
        ...(end < tasks.length ? { next_offset: end } : {}) };
    })());
  };

  const engagements = (input: TaskTimeEngagementRequest): TaskTimeEngagementPage => {
    taskFor(input);
    const current = billing() ?? unavailable();
    const page = records.ownerSearch({
      owner: BILLABLE_HOURS_OWNER, entity: 'engagement', filters: { status: 'active' }, sort: '-_record.updated_at',
      limit: PAGE_SIZE, include_orphaned: false, ...(input.cursor !== undefined ? { cursor: input.cursor } : {}),
    });
    return {
      engagements: page.records.flatMap(row => {
        const currentEngagement = engagement(row.id, current.activation);
        return currentEngagement ? [currentEngagement] : [];
      }),
      ...(page.next_cursor ? { next_cursor: page.next_cursor } : {}),
    };
  };

  const editableEntry = (task: Task, input: { entry_id: string; entry_revision: string }) => {
    if (typeof input.entry_id !== 'string' || !input.entry_id || Buffer.byteLength(input.entry_id) > RECORDS_MAX_ID_BYTES
      || typeof input.entry_revision !== 'string' || !revisionPattern.test(input.entry_revision)) {
      return bad('Open a saved time entry before changing it.');
    }
    const current = billing();
    if (!current?.updateBinding) return unavailable();
    const snapshot = records.reviewSnapshot(BILLABLE_HOURS_OWNER, 'entry', input.entry_id);
    if (!snapshot || snapshot.record.task_ref !== ledgerRef(task)) return changed('This time entry is no longer on this task.');
    if (entryBilling(snapshot.record)) return changed('Billing has claimed this time entry. Close the editor to see the billing reference.');
    if (entryRevision(current.activation, snapshot) !== input.entry_revision) {
      return changed('This time entry changed. Close the editor and open it again to review the latest values.');
    }
    return { binding: current.updateBinding, createBinding: current.binding, snapshot };
  };

  const moveDestination = (source: Task, id: string): Task => {
    if (typeof id !== 'string' || !id || id === source.id) return bad('Choose another Recued task for this entry.');
    const task = work.readTask(id);
    if (!localTask(task)) return changed('The destination task is unavailable. Choose another Recued task.');
    return task;
  };

  const prepareMove = (source: Task, destination: Task, input: TaskTimeMoveReviewRequest) => {
    const editable = editableEntry(source, input);
    const { snapshot } = editable;
    const entry = savedValues(snapshot.record);
    if (!entry) return bad('This time entry needs a work date and duration before it can be moved.');

    const savedProject = records.readTaskTimeProject(input.entry_id, snapshot.incarnation);
    const originalProject = savedProject
      ? savedProject.project_id !== null ? work.readProject(savedProject.project_id) : null
      : creditedProject(source);
    const originalTitle = savedProject?.project_id
      ? originalProject?.created_at === savedProject.project_created_at && originalProject.source_id === LOCAL_PROJECT
        ? originalProject.title : 'Unavailable project'
      : originalProject?.title ?? null;
    const destinationProject = creditedProject(destination);

    const engagementRef = typeof snapshot.record.engagement_ref === 'string' ? snapshot.record.engagement_ref : '';
    const engagement = engagementRef.startsWith('engagement/')
      ? records.reviewSnapshot(BILLABLE_HOURS_OWNER, 'engagement', engagementRef.slice('engagement/'.length)) : null;
    const engagementName = engagement?.record.label;
    const client = engagement?.record.client;
    const details: Omit<TaskTimeMoveReview, 'revision'> = {
      entry,
      source: { task_title: source.title, project_title: originalTitle },
      destination: { task_title: destination.title, project_title: destinationProject?.title ?? null },
      engagement: typeof engagementName === 'string' && engagementName
        ? typeof client === 'string' && client ? `${engagementName} · ${client}` : engagementName
        : engagementRef || 'No engagement recorded',
    };
    const revision = hash([input.entry_revision, savedProject ?? logTarget(source, originalProject).revision,
      logTarget(destination, destinationProject).revision, engagement?.incarnation, engagement?.record._record.revision, details]);
    return { ...editable, savedProject, originalProject, destinationProject, engagementRef, engagement, review: { ...details, revision } };
  };

  const moveEntry = (source: Task, input: Extract<TaskTimeChangeRequest, { action: 'move' }>): TaskTimeView => {
    if (typeof input.request_id !== 'string' || !uuid.test(input.request_id)
      || typeof input.review_revision !== 'string' || !revisionPattern.test(input.review_revision)
      || typeof input.entry_id !== 'string' || !input.entry_id || Buffer.byteLength(input.entry_id) > RECORDS_MAX_ID_BYTES
      || typeof input.entry_revision !== 'string' || !revisionPattern.test(input.entry_revision)) {
      return bad('Review the time entry and choose the destination task before moving it.');
    }
    const destination = moveDestination(source, input.destination_task_id);
    const inputHash = hash([source.id, source.created_at, destination.id, destination.created_at,
      input.entry_id, input.entry_revision, input.review_revision]);
    const prior = moveReceipt.get(input.request_id);
    if (prior) {
      if (prior.input_hash !== inputHash) return changed('This request already moved a different time entry.');
      const saved = records.reviewSnapshot(BILLABLE_HOURS_OWNER, 'entry', input.entry_id);
      if (saved?.incarnation !== prior.entry_incarnation || saved.record.task_ref !== ledgerRef(destination)) {
        return changed('This time entry was moved earlier and has since changed.');
      }
      return { ...view(source), moved_to_task: destination.title };
    }

    const { binding, snapshot, destinationProject, review } = prepareMove(source, destination, input);
    if (review.revision !== input.review_revision) return changed('The time entry or its destination changed. Review the move again.');
    const record = snapshot.record;
    records.execute({ binding, principal: 'user_self', args: {
      id: record.id, expected_version: record._record.version, expected_revision: record._record.revision,
      set: { task_ref: ledgerRef(destination) },
    } });
    creditEntry(record.id, destination, destinationProject, snapshot.incarnation);
    recordMove.run(input.request_id, inputHash, snapshot.incarnation);
    return { ...view(source), moved_to_task: destination.title };
  };

  const prepareSplit = (source: Task, destination: Task, input: TaskTimeSplitReviewRequest) => {
    const plan = prepareMove(source, destination, input);
    const { entry } = plan.review;
    const { destination_minutes } = input;
    if (!Number.isSafeInteger(entry.minutes) || entry.minutes < 2 || !isAssetDate(entry.worked_on))
      return bad('This time entry needs a work date and at least two whole minutes to split.');
    if (!Number.isSafeInteger(destination_minutes) || destination_minutes < 1 || destination_minutes >= entry.minutes)
      return bad(`Move between 1 and ${entry.minutes - 1} minutes to the destination task.`);
    if (!plan.engagement) return changed('This time entry needs a saved engagement before it can be split.');
    const review: TaskTimeSplitReview = { ...plan.review, source_minutes: entry.minutes - destination_minutes,
      destination_minutes, revision: hash(['split-time', plan.review.revision, destination_minutes]) };
    return { ...plan, review };
  };

  const splitEntry = (source: Task, input: Extract<TaskTimeChangeRequest, { action: 'split' }>): TaskTimeView => {
    if (typeof input.request_id !== 'string' || !uuid.test(input.request_id)
      || typeof input.review_revision !== 'string' || !revisionPattern.test(input.review_revision)
      || typeof input.entry_id !== 'string' || !input.entry_id || Buffer.byteLength(input.entry_id) > RECORDS_MAX_ID_BYTES
      || typeof input.entry_revision !== 'string' || !revisionPattern.test(input.entry_revision)
      || !Number.isSafeInteger(input.destination_minutes) || input.destination_minutes < 1) {
      return bad('Review the time entry, minutes, and destination task before splitting it.');
    }
    const destination = moveDestination(source, input.destination_task_id);
    const entryId = 'task-split-time-' + input.request_id;
    const inputHash = hash([source.id, source.created_at, destination.id, destination.created_at,
      input.entry_id, input.entry_revision, input.review_revision, input.destination_minutes]);
    const result = () => ({ ...view(source), split_to_task: { title: destination.title, minutes: input.destination_minutes } });
    const prior = splitReceipt.get(input.request_id);
    if (prior) {
      if (prior.input_hash !== inputHash) return changed('This request already split a different time entry.');
      const kept = records.reviewSnapshot(BILLABLE_HOURS_OWNER, 'entry', input.entry_id);
      const added = records.reviewSnapshot(BILLABLE_HOURS_OWNER, 'entry', entryId);
      if (kept?.incarnation !== prior.entry_incarnation || kept.record.task_ref !== ledgerRef(source)
        || added?.incarnation !== prior.destination_incarnation || added.record.task_ref !== ledgerRef(destination)) {
        return changed('This time entry was split earlier and its allocation has since changed.');
      }
      return result();
    }

    const { binding, createBinding, snapshot, savedProject, originalProject, destinationProject, engagementRef, review } =
      prepareSplit(source, destination, input);
    if (review.revision !== input.review_revision) return changed('The time entry or its destination changed. Review the split again.');
    if (records.reviewSnapshot(BILLABLE_HOURS_OWNER, 'entry', entryId))
      return changed('This split request already has a saved entry.');
    const record = snapshot.record;
    records.execute({ binding, principal: 'user_self', args: {
      id: record.id, expected_version: record._record.version, expected_revision: record._record.revision,
      set: { minutes: review.source_minutes },
    } });
    if (!savedProject) creditEntry(record.id, source, originalProject, snapshot.incarnation);
    insertEntry(entryId, createBinding, destination, destinationProject, engagementRef,
      { ...review.entry, minutes: review.destination_minutes });
    const added = records.reviewSnapshot(BILLABLE_HOURS_OWNER, 'entry', entryId);
    if (!added) throw new Error('The destination time entry was not stored.');
    recordSplit.run(input.request_id, inputHash, snapshot.incarnation, added.incarnation);
    return result();
  };

  const change = (input: TaskTimeChangeRequest): TaskTimeView => {
    const task = taskFor(input);
    if (input.action === 'move') return moveEntry(task, input);
    if (input.action === 'split') return splitEntry(task, input);
    if (input.action === 'edit') {
      const { binding, snapshot } = editableEntry(task, input);
      const values = entryValues(input);
      const set = { ...values, period: values.worked_on.slice(0, 7) };
      const record = snapshot.record;
      if (Object.entries(set).some(([field, value]) => record[field] !== value)) {
        records.execute({ binding, principal: 'user_self', args: {
          id: record.id, expected_version: record._record.version, expected_revision: record._record.revision, set,
        } });
      }
      return view(task);
    }
    if (input.action === 'log') {
      if (typeof input.request_id !== 'string' || !uuid.test(input.request_id)
        || typeof input.target_revision !== 'string' || !revisionPattern.test(input.target_revision)) {
        return bad('Open Log time to review the task and project before saving.');
      }
      const draft = entryDraft(input);
      const inputHash = hash([task.id, task.created_at, input.target_revision, draft]);
      const id = 'task-manual-time-' + input.request_id;
      const prior = manualReceipt.get(input.request_id) as TimeEntryReceipt | undefined;
      if (prior) {
        if (prior.input_hash !== inputHash) return changed('This save already recorded different time. Refresh the task to check the saved entry.');
        if (records.getNamespaceState(BILLABLE_HOURS_OWNER)?.state === 'ready'
          && records.reviewSnapshot(BILLABLE_HOURS_OWNER, 'entry', id)?.incarnation !== prior.entry_incarnation) {
          return changed('This time was saved earlier and its entry was removed.');
        }
        return view(task);
      }
      const project = creditedProject(task);
      if (logTarget(task, project).revision !== input.target_revision) {
        return changed('The credited project changed. Refresh the details before saving.');
      }
      saveEntry(id, task, project, draft);
      const saved = records.reviewSnapshot(BILLABLE_HOURS_OWNER, 'entry', id);
      if (!saved) throw new Error('The manual time entry was not stored.');
      recordManualReceipt.run(input.request_id, inputHash, saved.incarnation);
      return view(task);
    }
    if (typeof input.timer_id !== 'string' || !uuid.test(input.timer_id)) return bad('Choose a valid timer.');
    const timer = byId.get(input.timer_id) as TimerRow | undefined;
    if (timer && (timer.task_id !== task.id || timer.task_created_at !== task.created_at)) {
      return changed('This timer belongs to another task.');
    }
    switch (input.action) {
      case 'start':
        if (!timer) {
          if (!billing()) return unavailable();
          if (running.get()) return changed('A timer is already running. Refresh to see the active task.');
          insert.run(input.timer_id, task.id, task.created_at, now(), null);
        }
        break;
      case 'switch': {
        const expected = input.expected_running_timer_id;
        if (typeof expected !== 'string' || !uuid.test(expected) || expected === input.timer_id) {
          return bad('Choose the running timer to switch from.');
        }
        if (timer) {
          // The new timer doubles as a durable receipt, even after it stops.
          if (timer.switched_from_timer_id !== expected) return changed('This timer ID belongs to a different request.');
          break;
        }
        const active = running.get() as TimerRow | undefined;
        if (!active || active.timer_id !== expected || (active.task_id === task.id && active.task_created_at === task.created_at)) {
          return changed('The running timer changed. Review the current timer before switching.');
        }
        taskFor(active);
        if (!billing()) return unavailable();
        const at = Math.max(now(), active.started_at);
        stop.run(at, active.timer_id);
        insert.run(input.timer_id, task.id, task.created_at, at, active.timer_id);
        break;
      }
      case 'stop':
        if (!timer || timer.discarded) return changed('This timer is no longer available.');
        if (timer.stopped_at === null) stop.run(now(), timer.timer_id);
        break;
      case 'discard':
        if (!timer || timer.stopped_at === null || timer.save_hash !== null) return changed('Choose a stopped timer that is still awaiting review.');
        if (!timer.discarded) discard.run(timer.timer_id);
        break;
      case 'save': {
        if (!timer || timer.stopped_at === null || timer.discarded) return changed('Stop the timer before saving its time.');
        const draft = entryDraft(input);
        const digest = hash([draft.engagement_id, draft.engagement_revision, draft.worked_on, draft.minutes, draft.description, draft.billable]);
        if (timer.save_hash !== null) {
          if (timer.save_hash !== digest) return changed('Time from this timer was already saved. Refresh the task to review the entry.');
          break;
        }
        saveEntry('task-time-' + timer.timer_id, task, creditedProject(task), draft);
        save.run(digest, timer.timer_id);
        break;
      }
      default:
        return bad('Choose a task timer action.');
    }
    return view(task);
  };

  return {
    readProject,
    estimateProjectTask: (input: ProjectTimeEstimateRequest) => forecasts.change(input),
    readPending: (input: TaskTimeReviewRequest) => withRecordsErrors(() => db.transaction(() => readPending(input))()),
    read: (ref: TaskTimeRef) => withRecordsErrors(() => db.transaction(() => view(taskFor(ref)))()),
    engagements: (input: TaskTimeEngagementRequest) => withRecordsErrors(() => db.transaction(() => engagements(input))()),
    reviewMove: (input: TaskTimeMoveReviewRequest): TaskTimeMoveReview => withRecordsErrors(() => db.transaction(() => {
      const source = taskFor(input);
      return prepareMove(source, moveDestination(source, input.destination_task_id), input).review;
    })()),
    reviewSplit: (input: TaskTimeSplitReviewRequest): TaskTimeSplitReview => withRecordsErrors(() => db.transaction(() => {
      const source = taskFor(input);
      return prepareSplit(source, moveDestination(source, input.destination_task_id), input).review;
    })()),
    change: (input: TaskTimeChangeRequest) => withRecordsErrors(() => commitLocalTransaction(db, () => change(input))),
  };
};

export type TaskTimeTracking = ReturnType<typeof createTaskTimeTracking>;
