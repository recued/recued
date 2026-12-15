import Database from 'better-sqlite3';
import { RECUED_BUILTIN_SOURCE_ID, WORK_ENTITY_KINDS, type Task } from '@recued/contracts';
import { createReminderDispatchers } from '../../reminders/reminder-service.js';
import { createReminderStore } from '../../storage/reminder-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../../storage/work-entity-store.js';
import { makeWorkEntityCrudHandlers } from '../../work-entity-crud-handler.js';
import { createWorkEntityDispatchers } from '../../work-entity-ingredients.js';
import { createProjectWorkHold } from '../../work-entity-project-work-hold.js';
import { createWorkEntityResolver } from '../../work-entity-resolver.js';

export const START = Date.UTC(2026, 11, 1, 18);
export const MINUTE = 60_000;
export const projectAddress = { project_id: 'launch', project_created_at: START };

export const newProjectWorkHoldFixture = () => {
  const db = new Database(':memory:');
  ensureWorkEntitySchema(db);
  const store = createWorkEntityStore(db);
  const reminders = createReminderStore(db);
  let clock = START;
  const now = () => clock;
  const reminderRpc = createReminderDispatchers({ store: reminders, timeZone: () => 'UTC',
    quietHours: () => ({ enabled: false, from_minute: 0, to_minute: 0, applies_to: [], updated_at: START }),
    readRecord: (kind, id) => store.readByKind(kind, id), now });
  for (const kind of WORK_ENTITY_KINDS) {
    store.registerSource({ id: RECUED_BUILTIN_SOURCE_ID(kind), top_tier_kind: kind,
      source_kind: 'builtin', source_label: 'Recued', write_capable: true });
  }
  store.writeProject({ id: 'launch', title: 'Client launch', source_id: 'recued.project', target_completion_at: START + 7 * 24 * 60 * MINUTE }, START);
  const resolver = createWorkEntityResolver(store);
  const dispatchers = createWorkEntityDispatchers({ store, resolver });
  const projectWorkHold = createProjectWorkHold({ db, work: store, reminders, now });
  const { handlers } = makeWorkEntityCrudHandlers({ store, resolver, dispatchers, projectWorkHold, now })!;
  const client = { instance_id: 'work-hold-owner', client_kind: 'webclient' } as Parameters<typeof handlers['work_entity.project.work_hold.apply']>[1];
  const task = (id: string, title: string, due_at?: number, project_id: string | null = 'launch') =>
    store.writeTask({ id, title, due_at, parent_project_id: project_id ?? undefined, source_id: 'recued.task' }, START);
  const addReminder = (task: Task, text: string, at: number, lead?: number) => reminders.create({
    text, at, origin: {}, time_zone: 'UTC',
    record_ref: { kind: 'task', id: task.id, source_id: task.source_id,
      source_record_id: task.source_record_id ?? null, created_at: task.created_at },
    ...(lead !== undefined ? { only_if_task_open: true, task_deadline_lead_minutes: lead } : {}),
  }, now());
  return { db, store, reminders, handlers, client, reminderRpc, projectWorkHold, now, task, addReminder, advance: (by: number) => { clock += by; } };
};
