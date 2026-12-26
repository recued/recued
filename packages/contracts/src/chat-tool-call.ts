import { isLocalMutationReceiptSummary, type LocalMutationReceiptSummary } from './resource-review.js';
import { isToolProgress, type ToolProgress } from './tool-progress.js';

/** Durable chat tool-call display state. This is evidence, never retry authority
 * or a replacement for a live process handle. Arguments/results remain in the
 * encrypted, paired chat messages. */
export interface ChatToolCallRecord {
  message_id: string;
  session_id: string;
  turn_id: string;
  tool_name: string;
  run_id?: string;
  recipe_id?: string;
  /** The installed recipe the call names, by its name as the owner sees it
   *  (`ChatToolCall.recipe_name`), so Live control lists the call by it. Display only; absent on
   *  any other call and on calls an older server recorded. */
  recipe_name?: string;
  state: 'running' | 'held' | 'succeeded' | 'failed' | 'interrupted';
  started_at: number;
  updated_at: number;
  last_signal_at?: number;
  stalled?: boolean;
  /** Most recent numeric display observation; never a model message. */
  progress?: ToolProgress;
  reviewed_at?: number;
  /** When the call first stopped to wait (an approval, another server, a pick).
   *  Kept once the call settles, so "it waited, then finished" stays readable after
   *  a reload. Absent on a call that never waited, and on one an older server
   *  recorded. */
  held_at?: number;
  /** Set on a `failed` call that never ran because its approval was refused, so
   *  "you said no" and "it broke" do not read the same. */
  denied?: true;
  /** Set on a `failed` call that never ran because no one answered its approval
   *  before it expired (D-337 slice R): "no one answered in time" is neither "you
   *  said no" nor "it broke". */
  expired?: true;
  /** 2026-12-24 — set on a `failed` call that only looks something up: whatever became of it, it changed
   *  nothing, so a run that went on and gave its answer is finished, not one to check. Absent on a call
   *  that may change something, on one Recued cannot prove only reads, and on calls an older server
   *  recorded. */
  only_read?: true;
  /** D-348 §7.8 — the change a standing permission let this call make without asking, kept with
   *  its receipt in the same transaction, so its line offers Undo. Absent on every other call. */
  local_receipt?: LocalMutationReceiptSummary;
  /** D-410 ruling 22 — held for a colleague's yes, not the owner's: the owner's check that asked them, and, once its
   *  wait ended, how (`withdrawn`: the owner stopped waiting). A `denied` or `expired` call with it was the
   *  colleague's no or silence, never the owner's. Absent on every other call. */
  colleague?: ChatToolCallColleague;
}

/** D-410 ruling 22 — the colleague a call waited for. */
export interface ChatToolCallColleague {
  /** The owner's check that asked them ("The boss's yes"). */
  name: string;
  answer?: 'yes' | 'no' | 'expired' | 'withdrawn';
}

const isChatToolCallColleague = (value: unknown): value is ChatToolCallColleague => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const colleague = value as Record<string, unknown>;
  return typeof colleague.name === 'string' && colleague.name.length > 0
    && (colleague.answer === undefined || ['yes', 'no', 'expired', 'withdrawn'].includes(colleague.answer as string));
};

export const isChatToolCallRecord = (value: unknown): value is ChatToolCallRecord => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return ['message_id', 'session_id', 'turn_id', 'tool_name'].every(key =>
    typeof row[key] === 'string' && row[key].length > 0)
    && typeof row.state === 'string'
    && ['running', 'held', 'succeeded', 'failed', 'interrupted'].includes(row.state)
    && ['started_at', 'updated_at'].every(key => typeof row[key] === 'number' && Number.isFinite(row[key]))
    && ['run_id', 'recipe_id', 'recipe_name'].every(key => row[key] === undefined || typeof row[key] === 'string')
    && ['last_signal_at', 'reviewed_at', 'held_at'].every(key => row[key] === undefined
      || typeof row[key] === 'number' && Number.isFinite(row[key]))
    && (row.stalled === undefined || typeof row.stalled === 'boolean')
    && (row.progress === undefined || isToolProgress(row.progress))
    && (row.denied === undefined || row.denied === true)
    && (row.expired === undefined || row.expired === true)
    && (row.only_read === undefined || row.only_read === true)
    && (row.local_receipt === undefined || isLocalMutationReceiptSummary(row.local_receipt))
    && (row.colleague === undefined || isChatToolCallColleague(row.colleague));
};
