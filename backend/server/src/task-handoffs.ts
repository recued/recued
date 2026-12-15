import { createHash, createHmac, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  RECEPTION_TASK_HANDOFF_PATH, RECUED_BUILTIN_SOURCE_ID, RpcError, TASK_HANDOFF_BATCH_MAX, TASK_HANDOFF_LIFETIME_MS, TASK_HANDOFF_NOTE_MAX,
  type ContactRecord, type Task, type TaskHandoffCompletion, type TaskHandoffCompletionReport,
  type TaskHandoffBatch, type TaskHandoffBatchCreateRequest, type TaskHandoffBatchReview,
  type TaskHandoffCreateRequest, type TaskHandoffReceipt, type TaskHandoffState, type TaskHandoffView,
} from '@recued/contracts';
import { computeBearerHmac } from './ports/reception/server-secret-pepper.js';
import { generateEndpointId, verifyBearerSecret } from './ports/reception/token-primitives.js';
import type { WorkEntityStore } from './storage/work-entity-store.js';

type Decision = 'accepted' | 'declined';
type PublicOutcome = Decision | 'closed';
type HandoffRow = {
  handoff_id: string;
  task_id: string;
  contact_id: string;
  task_revision: string;
  request_hash: string;
  title: string;
  due_at: number | null;
  note: string;
  state: TaskHandoffState;
  bearer_hmac: Buffer;
  created_at: number;
  expires_at: number;
  closed_at: number | null;
};

type CompletionRow = { accepted_revision: string | null; revoked_at: number | null; reported_at: number | null; note: string | null };
type BatchRow = {
  batch_id: string;
  request_hash: string;
  bearer_hmac: Buffer;
  expires_at: number;
  revoked_at: number | null;
};
type PublicHandoff = { state: 'pending'; title: string; due_at: number | null; note: string }
  | { state: 'reportable'; title: string; due_at: number | null }
  | { state: Decision | 'reported' }
  | { state: 'closed' };
type PublicBatchItem = { id: string } & (
  | { state: Exclude<PublicHandoff['state'], 'closed'>; title: string; due_at: number | null }
  | { state: 'closed' }
);
type PublicReportOutcome = 'reported' | 'closed' | 'invalid';
const completionReport = (row: CompletionRow | undefined): TaskHandoffCompletionReport | undefined =>
  row?.note != null && row.reported_at !== null ? { note: row.note, reported_at: row.reported_at } : undefined;
const localTask = RECUED_BUILTIN_SOURCE_ID('task');
const idPattern = /^[A-Za-z0-9_-]{22}$/;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const requestPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const validRevision = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const validReference = (id: unknown): id is string => typeof id === 'string' && !!id.trim() && id.length <= 512;
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const revision = (task: Task) => digest([task.id, task.created_at, task.updated_at, task.title, task.due_at, task.assigned_contact_id]);
const bearerFor = (id: string, pepper: Buffer, batch = false) =>
  createHmac('sha256', pepper).update(batch ? 'reception:task-handoff-batch:v1\0' : 'reception:task-handoff:v1\0').update(id).digest('base64url');
const conflict = (message: string): never => { throw new RpcError('resource_changed', message, 409); };
const validOffer = (input: Pick<TaskHandoffCreateRequest, 'contact_id' | 'request_id' | 'note'> | undefined): boolean =>
  !!input && validReference(input.contact_id) && typeof input.request_id === 'string' && requestPattern.test(input.request_id)
  && (input.note === undefined || (typeof input.note === 'string' && input.note.length <= TASK_HANDOFF_NOTE_MAX));
const validateTaskIds = (ids: unknown): string[] => {
  if (!Array.isArray(ids) || ids.length < 2 || ids.length > TASK_HANDOFF_BATCH_MAX
    || !ids.every(validReference) || new Set(ids).size !== ids.length) {
    throw new RpcError('bad_request', `Choose between 2 and ${TASK_HANDOFF_BATCH_MAX} different tasks.`, 400);
  }
  return ids;
};

export const createTaskHandoffs = (deps: {
  db: Database.Database;
  work: WorkEntityStore;
  resolveContact: (reference: string) => ContactRecord | null;
  getPepper(): Buffer;
  getShareBaseUrl(): string;
  now(): number;
  taskWritten(after: Task, before: Task): void;
}) => {
  const { db, work, now } = deps;
  db.exec(`
    CREATE TABLE IF NOT EXISTS task_handoff (
      handoff_id TEXT NOT NULL PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES data_task(id) ON DELETE CASCADE,
      contact_id TEXT NOT NULL,
      task_revision TEXT NOT NULL,
      request_id TEXT NOT NULL UNIQUE,
      request_hash TEXT NOT NULL,
      title TEXT NOT NULL,
      due_at INTEGER,
      note TEXT NOT NULL,
      bearer_hmac BLOB NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('pending','accepted','declined','revoked','expired','changed')),
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      closed_at INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_task_handoff_pending ON task_handoff(task_id) WHERE state='pending';
    CREATE INDEX IF NOT EXISTS idx_task_handoff_history ON task_handoff(task_id,created_at DESC,handoff_id DESC);
    CREATE TABLE IF NOT EXISTS task_handoff_completion (
      handoff_id TEXT NOT NULL PRIMARY KEY REFERENCES task_handoff(handoff_id) ON DELETE CASCADE,
      accepted_revision TEXT,
      revoked_at INTEGER,
      reported_at INTEGER,
      note TEXT,
      CHECK((reported_at IS NULL) = (note IS NULL))
    );
    CREATE TABLE IF NOT EXISTS task_handoff_batch (
      batch_id TEXT NOT NULL PRIMARY KEY,
      request_id TEXT NOT NULL UNIQUE,
      request_hash TEXT NOT NULL,
      bearer_hmac BLOB NOT NULL,
      expires_at INTEGER NOT NULL,
      revoked_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS task_handoff_batch_member (
      batch_id TEXT NOT NULL REFERENCES task_handoff_batch(batch_id) ON DELETE CASCADE,
      handoff_id TEXT NOT NULL UNIQUE REFERENCES task_handoff(handoff_id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      PRIMARY KEY (batch_id, position)
    );
  `);
  const rowById = db.prepare('SELECT * FROM task_handoff WHERE handoff_id=?');
  const batchById = db.prepare<[string], BatchRow>('SELECT * FROM task_handoff_batch WHERE batch_id=?');
  const batchByRequest = db.prepare<[string], BatchRow>('SELECT * FROM task_handoff_batch WHERE request_id=?');
  const batchForMember = db.prepare<[string], BatchRow>(`SELECT b.* FROM task_handoff_batch_member m
    JOIN task_handoff_batch b ON b.batch_id=m.batch_id WHERE m.handoff_id=?`);
  const members = db.prepare<[string], HandoffRow>(`SELECT h.* FROM task_handoff_batch_member m
    JOIN task_handoff h ON h.handoff_id=m.handoff_id WHERE m.batch_id=? ORDER BY m.position`);
  const memberOf = db.prepare<[string, string], HandoffRow>(`SELECT h.* FROM task_handoff_batch_member m
    JOIN task_handoff h ON h.handoff_id=m.handoff_id WHERE m.batch_id=? AND m.handoff_id=?`);
  const pending = db.prepare("SELECT * FROM task_handoff WHERE task_id=? AND state='pending'");
  const close = db.prepare("UPDATE task_handoff SET state=?, closed_at=? WHERE handoff_id=? AND state='pending'");
  const latest = db.prepare('SELECT * FROM task_handoff WHERE task_id=? ORDER BY rowid DESC LIMIT 1');
  const latestFor = (taskId: string) => latest.get(taskId) as HandoffRow | undefined;
  const completionById = db.prepare('SELECT * FROM task_handoff_completion WHERE handoff_id=?');
  const completionFor = (id: string) => completionById.get(id) as CompletionRow | undefined;
  const taskFor = (id: string) => {
    const task = work.readTask(id);
    return task?.source_id === localTask && task.deleted_at == null && task.sync_state === 'live' ? task : null;
  };
  const writable = (task: Task | null): task is Task => !!task && !task.done
    && work.getSource(localTask)?.write_capable === true && work.taskRepeats.read(task.id)?.occurrence.status !== 'skipped';
  const contactFor = (id: string) => {
    const found = deps.resolveContact(id);
    return found && !found.merged_into ? found : null;
  };
  const hasRecipient = (id: string) => {
    const found = contactFor(id);
    return !!found && (found.contact_id ?? found.email) === id;
  };
  const effectiveState = (row: HandoffRow, task: Task | null, at: number): TaskHandoffState => {
    if (row.state !== 'pending') return row.state;
    if (row.expires_at <= at) return 'expired';
    return writable(task) && revision(task) === row.task_revision && hasRecipient(row.contact_id) ? 'pending' : 'changed';
  };
  const matchesAccepted = (row: HandoffRow, task: Task | null, completion: CompletionRow | undefined): task is Task => {
    if (!writable(task) || task.assigned_contact_id !== row.contact_id || !hasRecipient(row.contact_id)) return false;
    if (completion?.accepted_revision) return revision(task) === completion.accepted_revision;
    // Earlier acceptances recorded the decision time, title and due date.
    // An assignment written by acceptance may advance the saved clock by 1 ms.
    return row.closed_at !== null && task.created_at <= row.created_at && task.updated_at <= row.closed_at + 1
      && task.title === row.title && (task.due_at ?? null) === row.due_at;
  };
  const canReport = (row: HandoffRow, completion: CompletionRow | undefined, at: number): boolean =>
    row.expires_at > at && completion?.revoked_at == null && completion?.reported_at == null;
  const receipt = (row: HandoffRow, state: TaskHandoffState): TaskHandoffReceipt => {
    const contact = contactFor(row.contact_id);
    const completion_report = state === 'accepted' ? completionReport(completionFor(row.handoff_id)) : undefined;
    return { handoff_id: row.handoff_id, contact_id: row.contact_id, contact_name: contact ? contact.name ?? contact.email : null,
      state, created_at: row.created_at, expires_at: row.expires_at,
      closed_at: row.closed_at ?? (state === 'expired' ? row.expires_at : null),
      ...(completion_report ? { completion_report } : {}) };
  };
  const currentCompletion = (task: Task, at: number): TaskHandoffCompletion | undefined => {
    const row = latestFor(task.id);
    if (row?.state !== 'accepted') return;
    const completion = completionFor(row.handoff_id), report = completionReport(completion);
    const current = matchesAccepted(row, task, completion);
    if (!report && (!canReport(row, completion, at) || !current)) return;
    const contact = contactFor(row.contact_id);
    const details = { handoff_id: row.handoff_id, contact_name: contact ? contact.name ?? contact.email : null };
    return report ? { state: 'reported', ...details, ...report,
      ...(current ? { review: { task_created_at: task.created_at, expected_updated_at: task.updated_at } } : {}) }
      : { state: 'awaiting', ...details, expires_at: row.expires_at };
  };
  const share = (row: HandoffRow, pepper: Buffer, base: string) => {
    const token = bearerFor(row.handoff_id, pepper);
    return verifyBearerSecret({ submitted_secret: token, stored_hmac: row.bearer_hmac, pepper })
      ? `${base.replace(/\/+$/, '')}${RECEPTION_TASK_HANDOFF_PATH}/${row.handoff_id}?t=${token}` : null;
  };
  const liveBatch = (row: BatchRow | undefined, at: number): row is BatchRow =>
    !!row && row.revoked_at === null && row.expires_at > at;
  const batchReceipt = (row: BatchRow, pepper: Buffer, base: string | null): TaskHandoffBatch => {
    const token = bearerFor(row.batch_id, pepper, true);
    const response_url = base && verifyBearerSecret({ submitted_secret: token, stored_hmac: row.bearer_hmac, pepper })
      ? `${base.replace(/\/+$/, '')}${RECEPTION_TASK_HANDOFF_PATH}/batch/${row.batch_id}?t=${token}` : null;
    return { batch_id: row.batch_id, task_count: members.all(row.batch_id).length, expires_at: row.expires_at, response_url };
  };
  const ownerTask = (id: unknown) => {
    if (!validReference(id)) throw new RpcError('bad_request', 'Choose a saved task.', 400);
    const task = taskFor(id);
    if (!task) throw new RpcError('not_found', 'This local task is unavailable.', 404);
    return task;
  };
  const read = (id: string): TaskHandoffView => {
    const task = ownerTask(id), pepper = deps.getPepper(), at = now();
    const activeRow = pending.get(task.id) as HandoffRow | undefined;
    const recent = latestFor(task.id);
    const batch = recent && batchForMember.get(recent.handoff_id);
    let shared: TaskHandoffBatch | undefined;
    let active: TaskHandoffView['active'] = null;
    if (liveBatch(batch, at)) {
      let base: string | null = null;
      try { base = deps.getShareBaseUrl(); }
      catch (err) { if (!(err instanceof RpcError)) throw err; }
      shared = batchReceipt(batch, pepper, base);
    }
    if (activeRow && effectiveState(activeRow, task, at) === 'pending') {
      let url: string | null = null;
      try { if (!batchForMember.get(activeRow.handoff_id)) url = share(activeRow, pepper, deps.getShareBaseUrl()); }
      catch (err) { if (!(err instanceof RpcError)) throw err; }
      active = { ...receipt(activeRow, 'pending'), response_url: url };
    }
    const rows = db.prepare(`SELECT * FROM task_handoff WHERE task_id=? AND handoff_id<>?
      ORDER BY created_at DESC,rowid DESC LIMIT 20`).all(task.id, active?.handoff_id ?? '') as HandoffRow[];
    const completion = currentCompletion(task, at);
    return { task_id: task.id, preview: writable(task) && !active
      ? { title: task.title, due_at: task.due_at ?? null, revision: revision(task) } : null,
      active, ...(completion ? { completion } : {}), ...(shared ? { shared } : {}),
      history: rows.map(row => receipt(row, effectiveState(row, task, at))) };
  };

  const offerHash = (input: TaskHandoffCreateRequest) =>
    digest([input.task_id, input.contact_id, input.expected_revision, input.note?.trim() ?? '']);
  const saveOffer = (input: TaskHandoffCreateRequest, task: Task, recipientId: string, at: number, pepper: Buffer): string => {
    if (!writable(task) || revision(task) !== input.expected_revision)
      return conflict('The task changed. Review the current task before creating a link.');
    const old = pending.get(task.id) as HandoffRow | undefined;
    if (old) {
      const state = effectiveState(old, task, at);
      if (state === 'pending') return conflict('This task already has an open handoff. Revoke it before creating another.');
      close.run(state, state === 'expired' ? old.expires_at : at, old.handoff_id);
    }
    const handoffId = generateEndpointId();
    db.prepare(`INSERT INTO task_handoff(handoff_id,task_id,contact_id,task_revision,request_id,request_hash,
      title,due_at,note,bearer_hmac,state,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,'pending',?,?)`)
      .run(handoffId, task.id, recipientId, input.expected_revision, input.request_id, offerHash(input),
        task.title, task.due_at ?? null, input.note?.trim() ?? '', computeBearerHmac(bearerFor(handoffId, pepper), pepper), at, at + TASK_HANDOFF_LIFETIME_MS);
    return handoffId;
  };
  const create = db.transaction((input: TaskHandoffCreateRequest) => {
    if (!validOffer(input) || !validRevision(input.expected_revision)) {
      throw new RpcError('bad_request', 'Choose a saved contact and review the handoff details.', 400);
    }
    const task = ownerTask(input.task_id), at = now();
    const previous = db.prepare('SELECT * FROM task_handoff WHERE request_id=?').get(input.request_id) as HandoffRow | undefined;
    if (previous) {
      if (previous.request_hash !== offerHash(input) || effectiveState(previous, task, at) !== 'pending')
        return conflict('That handoff request has changed or closed. Review the task again.');
      return read(task.id);
    }
    if (!writable(task) || revision(task) !== input.expected_revision)
      return conflict('The task changed. Review the current task before creating a link.');
    const contact = contactFor(input.contact_id);
    if (!contact) throw new RpcError('bad_request', 'Choose a contact that is still saved.', 400);
    const pepper = deps.getPepper();
    deps.getShareBaseUrl();
    saveOffer(input, task, contact.contact_id ?? contact.email, at, pepper);
    return read(task.id);
  }).immediate;

  const reviewBatch = (taskIds: unknown): TaskHandoffBatchReview => {
    const ids = validateTaskIds(taskIds), at = now();
    return { tasks: ids.map(task_id => {
      const task = taskFor(task_id);
      if (!writable(task)) return { task_id, unavailable: 'Choose an open, writable Recued task.' };
      const old = pending.get(task_id) as HandoffRow | undefined;
      if (old && effectiveState(old, task, at) === 'pending') return { task_id, unavailable: 'This task already has an open handoff.' };
      return { task_id, title: task.title, due_at: task.due_at ?? null, expected_revision: revision(task) };
    }) };
  };
  const createBatch = db.transaction((input: TaskHandoffBatchCreateRequest): TaskHandoffBatch => {
    if (!validOffer(input) || !Array.isArray(input.tasks)
      || input.tasks.length > TASK_HANDOFF_BATCH_MAX || !input.tasks.every(task => validRevision(task?.expected_revision))) {
      throw new RpcError('bad_request', 'Choose a saved contact and review the selected tasks.', 400);
    }
    validateTaskIds(input.tasks.map(task => task.task_id));
    const at = now(), pepper = deps.getPepper(), base = deps.getShareBaseUrl(), note = input.note?.trim() ?? '';
    const request_hash = digest([input.tasks.map(task => [task.task_id, task.expected_revision]), input.contact_id, note]);
    const previous = batchByRequest.get(input.request_id);
    if (previous) {
      if (!liveBatch(previous, at) || previous.request_hash !== request_hash || !members.all(previous.batch_id).length)
        return conflict('That shared handoff changed or closed. Review the selected tasks again.');
      return batchReceipt(previous, pepper, base);
    }
    if (!hasRecipient(input.contact_id)) throw new RpcError('bad_request', 'Choose a contact that is still saved.', 400);
    const batch_id = generateEndpointId();
    const row: BatchRow = { batch_id, request_hash, expires_at: at + TASK_HANDOFF_LIFETIME_MS, revoked_at: null,
      bearer_hmac: computeBearerHmac(bearerFor(batch_id, pepper, true), pepper) };
    db.prepare(`INSERT INTO task_handoff_batch(batch_id,request_id,request_hash,bearer_hmac,expires_at)
      VALUES(?,?,?,?,?)`).run(batch_id, input.request_id, request_hash, row.bearer_hmac, row.expires_at);
    const addMember = db.prepare('INSERT INTO task_handoff_batch_member(batch_id,handoff_id,position) VALUES(?,?,?)');
    for (const [position, item] of input.tasks.entries()) {
      const task = taskFor(item.task_id);
      if (!task) return conflict('A selected task is unavailable. Review the selected tasks again.');
      const handoffId = saveOffer({ ...item, contact_id: input.contact_id, note, request_id: randomUUID() },
        task, input.contact_id, at, pepper);
      addMember.run(batch_id, handoffId, position);
    }
    return batchReceipt(row, pepper, base);
  }).immediate;

  const authorize = (id: string, token: string): HandoffRow | undefined => {
    if (!idPattern.test(id) || !tokenPattern.test(token)) return undefined;
    const row = rowById.get(id) as HandoffRow | undefined;
    return row && !batchForMember.get(id) && verifyBearerSecret({ submitted_secret: token, stored_hmac: row.bearer_hmac, pepper: deps.getPepper() })
      ? row : undefined;
  };
  const authorizeBatch = (id: string, token: string): boolean => {
    if (!idPattern.test(id) || !tokenPattern.test(token)) return false;
    const row = batchById.get(id);
    return liveBatch(row, now()) && verifyBearerSecret({ submitted_secret: token, stored_hmac: row.bearer_hmac, pepper: deps.getPepper() });
  };
  const authorizeMember = (id: string, token: string, member: string): HandoffRow | undefined =>
    idPattern.test(member) && authorizeBatch(id, token) ? memberOf.get(id, member) : undefined;

  const respond = db.transaction((authorized: () => HandoffRow | undefined, decision: Decision): {
    state: PublicOutcome; change?: { before: Task; after: Task };
  } => {
    const row = authorized(), at = now();
    if (!row || row.expires_at <= at) return { state: 'closed' };
    if (row.state === 'accepted' || row.state === 'declined') return { state: row.state };
    const task = taskFor(row.task_id);
    if (effectiveState(row, task, at) !== 'pending' || !task) return { state: 'closed' };
    const after = decision === 'accepted' && task.assigned_contact_id !== row.contact_id
      ? work.writeTask({ ...task, assigned_contact_id: row.contact_id, updated_at: Math.max(at, task.updated_at + 1) }, at) : undefined;
    close.run(decision, at, row.handoff_id);
    if (decision === 'accepted') {
      db.prepare('INSERT INTO task_handoff_completion(handoff_id,accepted_revision) VALUES(?,?)')
        .run(row.handoff_id, revision(after ?? task));
    }
    return { state: decision, ...(after ? { change: { before: task, after } } : {}) };
  }).immediate;

  const reportDone = db.transaction((authorized: () => HandoffRow | undefined, rawNote: unknown): PublicReportOutcome => {
    const row = authorized(), at = now();
    if (!row || row.state !== 'accepted' || row.expires_at <= at) return 'closed';
    const completion = completionFor(row.handoff_id);
    if (completionReport(completion)) return 'reported';
    const task = taskFor(row.task_id);
    if (!canReport(row, completion, at) || latestFor(row.task_id)?.handoff_id !== row.handoff_id
      || !matchesAccepted(row, task, completion)) return 'closed';
    const note = typeof rawNote === 'string' ? rawNote.replace(/\r\n?/g, '\n').trim() : '';
    if (!note || note.length > TASK_HANDOFF_NOTE_MAX) return 'invalid';
    db.prepare(`INSERT INTO task_handoff_completion(handoff_id,accepted_revision,reported_at,note) VALUES(?,?,?,?)
      ON CONFLICT(handoff_id) DO UPDATE SET accepted_revision=excluded.accepted_revision,reported_at=excluded.reported_at,note=excluded.note`)
      .run(row.handoff_id, revision(task), at, note);
    return 'reported';
  }).immediate;
  const closeReporting = db.prepare(`INSERT INTO task_handoff_completion(handoff_id,revoked_at) VALUES(?,?)
    ON CONFLICT(handoff_id) DO UPDATE SET revoked_at=excluded.revoked_at
    WHERE task_handoff_completion.reported_at IS NULL AND task_handoff_completion.revoked_at IS NULL`);

  const revokeRow = (row: HandoffRow, task: Task | null, at: number) => {
    if (row.state === 'pending') {
      const state = effectiveState(row, task, at);
      close.run(state === 'pending' ? 'revoked' : state, state === 'expired' ? row.expires_at : at, row.handoff_id);
    } else if (row.state === 'accepted' && canReport(row, completionFor(row.handoff_id), at)) {
      closeReporting.run(row.handoff_id, at);
    }
  };
  const publicView = (row: HandoffRow | undefined, at: number): PublicHandoff => {
    if (!row || row.expires_at <= at) return { state: 'closed' };
    const task = taskFor(row.task_id), state = effectiveState(row, task, at);
    if (state === 'accepted') {
      const completion = completionFor(row.handoff_id);
      if (completionReport(completion)) return { state: 'reported' };
      if (canReport(row, completion, at) && latestFor(row.task_id)?.handoff_id === row.handoff_id
        && matchesAccepted(row, task, completion)) return { state: 'reportable', title: row.title, due_at: row.due_at };
      return { state };
    }
    if (state === 'declined') return { state };
    return state === 'pending'
      ? { state, title: row.title, due_at: row.due_at, note: row.note } : { state: 'closed' };
  };
  const recordResponse = (authorized: () => HandoffRow | undefined, decision: Decision): PublicOutcome => {
    const result = respond(authorized, decision);
    if (result.change) deps.taskWritten(result.change.after, result.change.before);
    return result.state;
  };
  return {
    read, create, reviewBatch, createBatch,
    revokeBatch: db.transaction((id: unknown) => {
      const row = typeof id === 'string' && idPattern.test(id) ? batchById.get(id) : undefined;
      if (!row) throw new RpcError('not_found', 'The shared handoff could not be found.', 404);
      const at = now();
      if (liveBatch(row, at)) {
        db.prepare('UPDATE task_handoff_batch SET revoked_at=? WHERE batch_id=?').run(at, row.batch_id);
        for (const member of members.all(row.batch_id)) revokeRow(member, taskFor(member.task_id), at);
      }
      return { revoked: true };
    }).immediate,
    publicReportDone: (id: string, token: string, note: unknown) => reportDone(() => authorize(id, token), note),
    publicReportBatchItem: (id: string, token: string, member: string, note: unknown) =>
      reportDone(() => authorizeMember(id, token, member), note),
    publicRespondToBatchItem: (id: string, token: string, member: string, decision: Decision) =>
      recordResponse(() => authorizeMember(id, token, member), decision),
    revoke: db.transaction((taskId: string, id: string) => {
      const task = ownerTask(taskId);
      deps.getPepper();
      const row = typeof id === 'string' && idPattern.test(id) ? rowById.get(id) as HandoffRow | undefined : undefined;
      if (!row || row.task_id !== task.id) throw new RpcError('not_found', 'The handoff could not be found for this task.', 404);
      revokeRow(row, task, now());
      return read(task.id);
    }).immediate,
    revokeAll: db.transaction(() => {
      const at = now();
      db.prepare('UPDATE task_handoff_batch SET revoked_at=? WHERE revoked_at IS NULL AND expires_at>?').run(at, at);
      const pendingCount = db.prepare("UPDATE task_handoff SET state='revoked', closed_at=? WHERE state='pending' AND expires_at>?").run(at, at).changes;
      const reportingCount = db.prepare(`INSERT INTO task_handoff_completion(handoff_id,revoked_at)
        SELECT handoff_id,? FROM task_handoff WHERE state='accepted' AND expires_at>?
        ON CONFLICT(handoff_id) DO UPDATE SET revoked_at=excluded.revoked_at
        WHERE task_handoff_completion.reported_at IS NULL AND task_handoff_completion.revoked_at IS NULL`).run(at, at).changes;
      return pendingCount + reportingCount;
    }).immediate,
    publicRead: (id: string, token: string) => publicView(authorize(id, token), now()),
    publicRespond: (id: string, token: string, decision: Decision) => recordResponse(() => authorize(id, token), decision),
    publicReadBatch(id: string, token: string): { items: PublicBatchItem[]; note: string } | null {
      if (!authorizeBatch(id, token)) return null;
      const rows = members.all(id), at = now();
      const items: PublicBatchItem[] = rows.map(row => {
        const state = publicView(row, at).state;
        return state === 'closed' || !taskFor(row.task_id) ? { id: row.handoff_id, state: 'closed' }
          : { id: row.handoff_id, title: row.title, due_at: row.due_at, state };
      });
      return items.length ? { items, note: items.some(item => item.state === 'pending') ? rows[0]!.note : '' } : null;
    },
  };
};

export type TaskHandoffs = ReturnType<typeof createTaskHandoffs>;
