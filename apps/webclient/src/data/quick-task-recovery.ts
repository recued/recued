import { TASK_PRIORITY_SET, type TaskPriority } from '@recued/contracts';
import type { QuickTaskDraft, QuickTaskRecovery } from '../compose/quick-task-save.js';
import type { DraftRecoveryStorage } from './draft-recovery.js';

const TASK_FIELDS = ['title', 'body', 'due_at', 'priority'] as const;
const MAX_DRAFT_SIZE = 512 * 1024;
const object = (raw: unknown): Record<string, unknown> | null =>
  raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : null;

const parseDraft = (raw: unknown): QuickTaskDraft | null => {
  const snapshot = object(raw), request = object(snapshot?.request), values = object(snapshot?.values);
  if (!snapshot || !request || !values || typeof snapshot.captureText !== 'string'
    || (snapshot.phase !== 'retry' && snapshot.phase !== 'unconfirmed' && snapshot.phase !== 'checked')
    || typeof request.idempotency_key !== 'string' || !/^quick-task:[0-9a-f]{32}$/.test(request.idempotency_key)
    || typeof request.title !== 'string' || !request.title.trim()
    || (request.body !== undefined && typeof request.body !== 'string')
    || (request.due_at !== undefined && !Number.isSafeInteger(request.due_at))
    || (request.priority !== undefined && !TASK_PRIORITY_SET.has(request.priority as TaskPriority))) return null;
  const fields: Record<string, string> = {};
  for (const key of TASK_FIELDS) {
    const value = values[key];
    if (typeof value === 'string') fields[key] = value;
  }
  return {
    phase: snapshot.phase,
    captureText: snapshot.captureText,
    values: fields,
    request: {
      kind: 'task', idempotency_key: request.idempotency_key, title: request.title,
      ...(typeof request.body === 'string' ? { body: request.body } : {}),
      ...(typeof request.due_at === 'number' ? { due_at: request.due_at } : {}),
      ...(request.priority !== undefined ? { priority: request.priority as TaskPriority } : {}),
    },
  };
};

/** One attempted task per pairing and tab. Opening a draft only reads its
 * form values. A save or check starts from the corresponding owner control. */
export const createQuickTaskRecovery = (scope: string, storage?: DraftRecoveryStorage | null): QuickTaskRecovery => {
  if (storage === undefined) {
    try { storage = globalThis.sessionStorage; } catch { storage = null; }
  }
  const key = `recued.compose.task-save.v1:${encodeURIComponent(scope)}`;
  const read = () => {
    const raw = storage?.getItem(key);
    return raw && raw.length <= MAX_DRAFT_SIZE ? parseDraft(JSON.parse(raw) as unknown) : null;
  };
  return {
    load() {
      try { return read(); } catch { return null; }
    },
    save(draft) {
      try {
        const raw = JSON.stringify(draft);
        if (!storage || raw.length > MAX_DRAFT_SIZE) return false;
        storage.setItem(key, raw);
        return true;
      } catch { return false; }
    },
    discard(attempt) {
      try {
        if (read()?.request.idempotency_key === attempt) storage?.removeItem(key);
        return true;
      } catch { return false; }
    },
  };
};
