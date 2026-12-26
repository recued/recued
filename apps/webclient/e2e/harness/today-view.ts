import type { CollectionRecord, SourceRegistration, TaskPriority, WorkEntity } from '@recued/contracts';

const NOW = Date.parse('2026-09-08T12:00:00-07:00');
const HOUR = 3_600_000;
const source = (kind: 'task' | 'commitment' | 'note'): SourceRegistration => ({
  id: `recued.${kind}`, top_tier_kind: kind, source_kind: 'builtin', source_label: 'Recued',
  write_capable: true, registered_at: NOW,
});
const base = { sync_state: 'live', conflict_policy: 'source_wins', last_seen_at: NOW, created_at: NOW, updated_at: NOW } as const;
const task = (id: string, title: string, due_at: number): WorkEntity => ({ ...base,
  _kind: 'task', id, title, source_id: 'recued.task', due_at, done: false, blocks_task_ids: [],
});
const entities: WorkEntity[] = [
  task('late/task', 'Send the proposal', NOW - HOUR),
  task('task-today', 'Review the brief', NOW + HOUR),
  task('task-tomorrow', 'Prepare the demo', NOW + 24 * HOUR),
  { ...base, _kind: 'commitment', id: 'promise', source_id: 'recued.commitment', statement: 'Deliver the draft to Maya',
    direction: 'outbound', promised_at: NOW, promised_for_at: NOW + 2 * HOUR, lifecycle_state: 'pending',
    due_status: 'due_soon', expiry_policy: 'escalate_overdue', state_changed_at: NOW,
    lifecycle_changed_at: NOW, due_status_changed_at: NOW, derivation: 'user_declared', blocks_task_ids: [], blocks_project_ids: [],
  },
];
const taskStateKey = 'recued-test-today-entities';
const currentEntities = (): WorkEntity[] => {
  const saved = sessionStorage.getItem(taskStateKey);
  return saved ? JSON.parse(saved) as WorkEntity[] : entities;
};
const records: CollectionRecord[] = [
  { record_id: 'cal:event/one', source_id: 'original-event', received_at: NOW, modified_at: NOW, size_bytes: 0,
    hot_fields: { summary: 'Design review', start_at: NOW + 3 * HOUR, end_at: NOW + 4 * HOUR, status: 'confirmed', is_all_day: false } },
  { record_id: 'cal:offsite', source_id: 'offsite', received_at: NOW, modified_at: NOW, size_bytes: 0,
    hot_fields: { summary: 'Team offsite', start_at: Date.parse('2026-09-08T00:00:00Z'), end_at: Date.parse('2026-09-09T00:00:00Z'), status: 'confirmed', is_all_day: true } },
];
/** D-267 — the FRESH-INSTALL state, which had no fixture at all until Today
 *  became what a tabless `#data` resolves to. `?data=today-empty` answers every
 *  Today read with a real, EMPTY, RESOLVED result — no work entities, no
 *  calendar instances — which is the one state a new owner actually sees and
 *  the only one in which the zero-state capture offer renders.
 *
 *  ⛔ NOT the same as leaving the reads unstubbed. An unanswered method in this
 *  harness never settles, so Today sits on "Loading Today…" forever and every
 *  assertion about the empty state reads as absent rather than as pending — a
 *  false negative that looks exactly like a missing feature. (In the product a
 *  read cannot hang like that: `rpc-conn.ts` carries a 30s per-call timeout and
 *  sweeps in-flight calls when the connection goes unusable.) */
export const todayEmptyDemoReply = (method: string): { result?: unknown } | null => {
  if (new URLSearchParams(location.search).get('data') !== 'today-empty') return null;
  if (method === 'work_entity.source.list') return { result: { sources: [source('task'), source('commitment')] } };
  if (method === 'work_entity.list') return { result: { entities: [], total: 0 } };
  if (method === 'collection.listInstances') return { result: { instances: [] } };
  if (method === 'collection.list') return { result: { records: [] } };
  if (method === 'contact.list') return { result: { contacts: [], total: 0 } };
  if (method === 'data.timeline') return { result: { entries: [] } };
  return null;
};

export const todayDemoReply = (method: string, raw: unknown): { result?: unknown; error?: { code: string; message: string } } | null => {
  const params = new URLSearchParams(location.search);
  if (params.get('data') !== 'today') return null;
  const args = raw as { kind?: string; id?: string; done?: boolean; due_at?: number; clear_due_at?: boolean;
    title?: string; body?: string; priority?: TaskPriority; blocks_task_ids?: readonly string[];
    source_id?: string; related_contact_ids?: readonly string[]; related_calendar_event_ids?: readonly string[];
    related_mail_thread_ids?: readonly string[]; related_project_ids?: readonly string[];
    slug?: string; record_id?: string; offset?: number; limit?: number; calendar_window?: { from: number; before: number }; filters?: { is_all_day?: boolean } };
  if (method === 'work_entity.source.list') {
    if (params.get('today_source_failure') === '1') return { error: { code: 'UNAVAILABLE', message: 'Task source is unavailable.' } };
    return { result: { sources: [
      { ...source('task'), write_capable: params.get('today_readonly') !== '1' && document.documentElement.dataset.todayReadonly !== '1' },
      source('commitment'),
      { ...source('note'), write_capable: document.documentElement.dataset.notesReadonly !== '1' },
      { ...source('note'), id: 'imported.note', source_label: 'Imported notes', write_capable: false },
    ] } };
  }
  const visible = currentEntities().filter(entity => entity.id !== document.documentElement.dataset.todayHideTask);
  if (method === 'work_entity.list') {
    const rows = visible.filter((entity) => entity._kind === args.kind && (!args.source_id || entity.source_id === args.source_id));
    return { result: { entities: rows.slice(args.offset ?? 0, (args.offset ?? 0) + (args.kind === 'note' ? args.limit ?? 100 : 1)), total: rows.length } };
  }
  if (method === 'work_entity.get') return { result: { entity: visible.find((entity) => entity.id === args.id) ?? null } };
  if (method === 'work_entity.upsert' && args.kind === 'note') {
    const log = JSON.parse(sessionStorage.getItem('recued-test-today-mutations') ?? '[]') as unknown[];
    log.push({ method, args }); sessionStorage.setItem('recued-test-today-mutations', JSON.stringify(log));
    const original = visible.find(entity => entity._kind === 'note' && entity.id === args.id);
    if (document.documentElement.dataset.todayWriteFailure === '1') return { error: { code: 'unavailable', message: 'Note could not be saved. Try again.' } };
    if (document.documentElement.dataset.notesReadonly === '1' || original?.source_id === 'imported.note') return { error: { code: 'forbidden', message: 'This source is read-only.' } };
    if (args.id && original?._kind !== 'note') return { error: { code: 'not_found', message: 'Note is no longer available.' } };
    if (document.documentElement.dataset.todayVendorWon === '1' && original) return { result: { entity: original } };
    const starting = original?._kind === 'note' ? original : { ...base,
      _kind: 'note' as const, id: 'note-created', body: '', source_id: args.source_id ?? 'recued.note',
      last_user_action_at: NOW, related_contact_ids: [], related_calendar_event_ids: [], related_mail_thread_ids: [], related_project_ids: [] };
    const updated: Extract<WorkEntity, { _kind: 'note' }> = { ...starting, updated_at: Date.now(), last_user_action_at: Date.now(),
      ...(args.title !== undefined ? { title: args.title } : {}), ...(args.body !== undefined ? { body: args.body } : {}),
      ...(args.related_contact_ids !== undefined ? { related_contact_ids: args.related_contact_ids } : {}),
      ...(args.related_calendar_event_ids !== undefined ? { related_calendar_event_ids: args.related_calendar_event_ids } : {}),
      ...(args.related_mail_thread_ids !== undefined ? { related_mail_thread_ids: args.related_mail_thread_ids } : {}),
      ...(args.related_project_ids !== undefined ? { related_project_ids: args.related_project_ids } : {}),
      ...(document.documentElement.dataset.todayAwaitingVerify === '1' ? { pending_write: {
        staged_at: Date.now(), operation: 'update' as const, dirty_fields: ['body'], state: 'awaiting_verify' as const,
      } } : {}),
    };
    sessionStorage.setItem(taskStateKey, JSON.stringify(original
      ? currentEntities().map(entity => entity.id === updated.id ? updated : entity) : [...currentEntities(), updated]));
    return { result: { entity: updated } };
  }
  if (method === 'work_entity.commitment.fulfill' || method === 'work_entity.commitment.cancel' || method === 'work_entity.commitment.reopen') {
    const log = JSON.parse(sessionStorage.getItem('recued-test-today-mutations') ?? '[]') as unknown[];
    log.push({ method, args });
    sessionStorage.setItem('recued-test-today-mutations', JSON.stringify(log));
    if (document.documentElement.dataset.todayWriteFailure === '1') return { error: { code: 'unavailable', message: 'Commitment close failed. Try again.' } };
    const original = visible.find(entity => entity._kind === 'commitment' && entity.id === args.id);
    if (original?._kind !== 'commitment') return { error: { code: 'not_found', message: 'Commitment is no longer available.' } };
    const updated = { ...original, lifecycle_state: method.endsWith('fulfill') ? 'fulfilled' : method.endsWith('cancel') ? 'cancelled' : 'pending', lifecycle_changed_at: Date.now(), updated_at: Date.now() };
    sessionStorage.setItem(taskStateKey, JSON.stringify(currentEntities().map(entity => entity.id === updated.id ? updated : entity)));
    return { result: { entity: updated } };
  }
  if (method === 'work_entity.task.mark_done' || (method === 'work_entity.upsert' && args.kind === 'task')) {
    const log = JSON.parse(sessionStorage.getItem('recued-test-today-mutations') ?? '[]') as unknown[];
    log.push({ method, args });
    sessionStorage.setItem('recued-test-today-mutations', JSON.stringify(log));
    if (document.documentElement.dataset.todayWriteFailure === '1') {
      return { error: { code: 'unavailable', message: 'Task source rejected the change. Try again.' } };
    }
    const original = visible.find(entity => entity._kind === 'task' && entity.id === args.id);
    if (original?._kind !== 'task') return { error: { code: 'not_found', message: 'Task is no longer available.' } };
    if (document.documentElement.dataset.todayVendorWon === '1') return { result: { entity: original } };
    const updated = { ...original, updated_at: Date.now(),
      ...(method === 'work_entity.task.mark_done' ? { done: args.done, completed_at: Date.now() } : {
        due_at: args.clear_due_at ? undefined : args.due_at ?? original.due_at,
        ...(args.title !== undefined ? { title: args.title } : {}),
        ...(args.body !== undefined ? { body: args.body } : {}),
        ...(args.priority !== undefined ? { priority: args.priority } : {}),
        ...(args.blocks_task_ids !== undefined ? { blocks_task_ids: args.blocks_task_ids } : {}),
      }),
      ...(document.documentElement.dataset.todayAwaitingVerify === '1' ? { pending_write: {
        staged_at: Date.now(), operation: method === 'work_entity.task.mark_done' ? 'complete' : 'update',
        dirty_fields: method === 'work_entity.task.mark_done' ? ['done'] : ['due_at'], state: 'awaiting_verify',
      } } : {}),
    };
    sessionStorage.setItem(taskStateKey, JSON.stringify(currentEntities().map(entity => entity.id === updated.id ? updated : entity)));
    return { result: { entity: updated } };
  }
  if (method === 'collection.listInstances') return { result: { instances: [
    { platform: 'calendar', slug: 'work-calendar', adapter_type: 'gcal', auth_state: 'healthy', caps: {}, last_synced_at: NOW - 48 * HOUR },
  ] } };
  if (method === 'collection.list') {
    if (params.get('today_failure') === '1') return { error: { code: 'UNAVAILABLE', message: 'Calendar is unavailable.' } };
    const rows = records.filter((record) => (args.calendar_window === undefined ||
      (Number(record.hot_fields.end_at) > args.calendar_window.from && Number(record.hot_fields.start_at) < args.calendar_window.before))
      && (args.filters?.is_all_day === undefined || args.filters.is_all_day === record.hot_fields.is_all_day));
    return { result: { records: rows.slice(args.offset ?? 0, (args.offset ?? 0) + (args.limit ?? 100)),
      source_freshness: { last_success_at: NOW - 48 * HOUR, age_ms: 48 * HOUR, pending: 0, degraded: false, stale: true } } };
  }
  if (method === 'collection.get') return { result: { record: records.find((record) => record.record_id === args.record_id) ?? null } };
  if (method === 'data.timeline') return { result: { entries: [] } };
  return null;
};
