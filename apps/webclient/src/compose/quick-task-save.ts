import {
  RECUED_BUILTIN_SOURCE_ID,
  taskIdFromIdempotencyKey,
  type TaskCreateInput,
  type WorkEntity,
  type WorkEntityGetRpcResponse,
  type WorkEntityUpsertRpcResponse,
} from '@recued/contracts';
import { classifyRpcError } from '../shell/rpc-error-copy.js';

export type QuickTaskCreateRequest = Pick<TaskCreateInput, 'title' | 'body' | 'due_at' | 'priority'> & {
  kind: 'task';
  idempotency_key: string;
};

export interface QuickTaskDraft {
  request: QuickTaskCreateRequest;
  captureText: string;
  values: Readonly<Record<string, string>>;
  phase: 'retry' | 'unconfirmed' | 'checked';
}

export interface QuickTaskSaveCallers {
  create(request: QuickTaskCreateRequest): Promise<WorkEntityUpsertRpcResponse>;
  read(id: string): Promise<WorkEntityGetRpcResponse>;
  recovery?: QuickTaskRecovery;
}

export interface QuickTaskRecovery {
  load(): QuickTaskDraft | null;
  save(draft: QuickTaskDraft): boolean;
  discard(key: string): boolean;
}

export const quickTaskRequestKey = (): string => `quick-task:${Array.from(
  crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0'),
).join('')}`;

export const quickTaskId = (request: QuickTaskCreateRequest): string => taskIdFromIdempotencyKey(request.idempotency_key)!;

export const confirmedQuickTask = (entity: WorkEntity | null | undefined, request: QuickTaskCreateRequest) =>
  entity?._kind === 'task' && entity.id === quickTaskId(request)
    && entity.source_id === RECUED_BUILTIN_SOURCE_ID('task') && entity.sync_state === 'live'
    && entity.deleted_at == null ? entity : null;

export const QUICK_TASK_UNCONFIRMED = 'Check whether your server saved this task before retrying.';
export const QUICK_TASK_CHECKED = 'No saved task was found. You can retry the original save or discard the draft.';
const DEFINITE_FAILURES = new Set([
  'server_offline', 'server_unresponsive', 'rpc_overloaded', 'webclient_reauth_required',
  'unauthorized', 'permission_denied', 'forbidden', 'bad_request', 'invalid_args', 'not_configured',
  'not_found', 'unknown_method', 'server_locked', 'server_paused',
]);

export const quickTaskFailure = (cause: unknown): { uncertain: boolean; message: string } => {
  const { code, copy } = classifyRpcError(cause);
  if (code === 'server_offline') {
    return { uncertain: false, message: 'Couldn’t reach your server from this device. Your draft is still here.' };
  }
  return { uncertain: code === null || !DEFINITE_FAILURES.has(code), message: copy };
};
