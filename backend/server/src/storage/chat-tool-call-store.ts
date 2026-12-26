import type { ChatToolCallColleague } from '@recued/contracts';
import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { isChatToolCallRecord, isToolProgress, TOOL_PROGRESS_INTERVAL_MS, type ChatToolCallRecord,
  type ChatSessionChange, type ExecutionSource, type ResourceReview, type ToolProgress } from '@recued/contracts';
import { withLocalMutationScope } from '../local-mutation-context.js';
import { localMutationSummary } from '../ordinary-local-mutations.js';
import type { AppendMessageInput } from './chat-store.js';
import { createOrdinaryLocalMutationReceipts, reviewedLocalMutationKind } from './ordinary-local-mutation-receipts.js';

// Shared by all chat-store adapters in this server process. Opening another
// adapter is not a restart. No old call is ever resumed by this read model.
const PROCESS_ID = randomUUID();
export type StoredChatToolCall = ChatToolCallRecord & { process_id: string };
export interface ChatToolCallSettlement {
  message_id: string;
  state: 'succeeded' | 'failed' | 'interrupted';
  /** The call never ran because its approval was refused (`state: 'failed'`). */
  denied?: true;
  /** The call never ran because its approval expired unanswered (`state: 'failed'`). */
  expired?: true;
  /** The call only looks something up, so its failure changed nothing (`state: 'failed'`). */
  only_read?: true;
  /** D-410 ruling 22 — it waited for a colleague, and this is how its wait ended. */
  colleague?: ChatToolCallColleague;
}

const storedCall = (metadata: string | null): StoredChatToolCall | undefined => {
  try {
    const value = JSON.parse(metadata ?? '{}').tool_call as StoredChatToolCall | undefined;
    if (!isChatToolCallRecord(value) || typeof value.process_id !== 'string') {
      return undefined;
    }
    return value;
  } catch { return undefined; }
};

export const chatToolCallFromMetadata = (
  metadata: string | null,
  processId: string = PROCESS_ID,
): ChatToolCallRecord | undefined => {
  const value = storedCall(metadata);
  if (!value) return undefined;
  const { process_id, ...record } = value;
  return {
    ...record,
    state: record.state === 'running' && process_id !== processId
      ? 'interrupted' : record.state,
  };
};

/** Called inside the result row's INSERT transaction. A crash cannot leave a
 * durable result alongside an apparently still-running dispatch. */
export const settleChatToolCall = (
  db: Database.Database,
  session_id: string,
  settlement: ChatToolCallSettlement,
  ts: number,
): void => {
  // ⛔ TWO STATEMENTS, NOT ONE WITH A NULLABLE PARAMETER. `json_set` with a NULL
  // value writes `"denied": null`, which `isChatToolCallRecord` refuses — and a
  // refused record vanishes from every reader rather than reading as not denied.
  const denied = settlement.denied === true ? `, '$.tool_call.denied', json('true')` : '';
  const expired = settlement.expired === true ? `, '$.tool_call.expired', json('true')` : '';
  const onlyRead = settlement.only_read === true ? `, '$.tool_call.only_read', json('true')` : '';
  // D-410 ruling 22 — the colleague it waited for, and how; only when there was one, for the same reason.
  const colleague = settlement.colleague !== undefined ? `, '$.tool_call.colleague', json(@colleague)` : '';
  db.prepare(`UPDATE chat_messages
    SET metadata_blob = json_set(metadata_blob,
      '$.tool_call.state', @state, '$.tool_call.updated_at',
      MAX(@ts, COALESCE(json_extract(metadata_blob, '$.tool_call.updated_at'), @ts))${denied}${expired}${onlyRead}${colleague})
    WHERE message_id = @message_id AND session_id = @session_id
      AND role = 'tool' AND json_valid(metadata_blob)
      AND json_extract(metadata_blob, '$.tool_call.state') IN ('running', 'held', 'interrupted')
  `).run({ message_id: settlement.message_id, state: settlement.state, session_id, ts,
    ...(settlement.colleague !== undefined ? { colleague: JSON.stringify(settlement.colleague) } : {}) });
};

export interface ChatToolCallTracker {
  get(message_id: string): ChatToolCallRecord | undefined;
  bind(message_id: string, run_id: string, recipe_id?: string): void;
  progress(message_id: string, run_id: string, at: number, stalled: boolean): boolean;
  displayProgress(message_id: string, progress: ToolProgress, at: number): boolean;
  /** D-410 ruling 22 — `colleague`: the owner's check whose colleague it waits for, not the owner. */
  hold(message_id: string, colleague?: string): void;
  interrupt(message_id: string, includeHeld?: boolean): void;
  list(session_id?: string): ChatToolCallRecord[];
  /** This chat's calls that stopped to wait, settled or not, most recently
   *  changed first. What the model is told about them on its next turn. */
  listWaited(session_id: string, limit: number): ChatToolCallRecord[];
  /** Committed local changes made under a standing permission, with their turn's address. */
  listConfirmedLocalChanges(session_id: string): ChatSessionChange[];
  findByRun(session_id: string, run_id: string): string[];
  /** Called only when an existing authorized continuation actually dispatches. */
  resumeRun(session_id: string, run_id: string): string[];
  dismiss(session_id: string, message_id: string): boolean;
  /** D-348 §7.8 — a running call a standing permission let through without asking: `dispatch`
   *  runs under its reviewed change and a receipt the call owns, stamped on its row in the same
   *  transaction (`local_receipt`), so its line offers Undo. A change Recued cannot undo, or a call
   *  not running here, runs as before. */
  runLocalMutation<T>(message_id: string, source: ExecutionSource, review: ResourceReview,
    dispatch: () => T | Promise<T>): Promise<T>;
}
export interface ChatToolCallStore extends ChatToolCallTracker {
  /** `recipe_name`: the installed recipe the call names, kept on its record for Live control. */
  start(input: AppendMessageInput & { turn_id: string; tool_name: string; recipe_name?: string }): Promise<string>;
}

export const createChatToolCallTracker = (
  db: Database.Database,
  processId: string = PROCESS_ID,
): ChatToolCallTracker => {
  // Existing metadata is enough; no new job table or column migration.
  db.exec(`CREATE INDEX IF NOT EXISTS idx_chat_tool_call_state
    ON chat_messages(json_extract(metadata_blob, '$.tool_call.state'), ts)
    WHERE role = 'tool' AND json_valid(metadata_blob)`);
  const get = db.prepare(`SELECT metadata_blob FROM chat_messages
    WHERE message_id = ? AND role = 'tool'`);
  const read = (id: string): StoredChatToolCall | undefined => {
    const row = get.get(id) as { metadata_blob: string | null } | undefined;
    return storedCall(row?.metadata_blob ?? null);
  };
  const update = db.prepare(`UPDATE chat_messages
    SET metadata_blob = json_set(metadata_blob, '$.tool_call', json(@call)),
        pair_id = @pair_id
    WHERE message_id = @message_id AND role = 'tool'
      AND json_extract(metadata_blob, '$.tool_call') = @previous`);
  const write = (previous: StoredChatToolCall, call: StoredChatToolCall): boolean => {
    return update.run({ message_id: call.message_id, pair_id: call.run_id ?? call.message_id,
      previous: JSON.stringify(previous), call: JSON.stringify(call) }).changes > 0;
  };
  const receipts = createOrdinaryLocalMutationReceipts(db);
  const confirmedCalls = db.prepare<[string], { message_id: string; metadata_blob: string | null; ts: number; answer_id: string | null }>(`
    SELECT m.message_id, m.metadata_blob, m.ts,
      (SELECT answer.message_id FROM chat_messages answer
        WHERE answer.session_id = m.session_id AND answer.turn_id = m.turn_id AND answer.role = 'assistant'
        ORDER BY answer.ts, answer.message_id LIMIT 1) AS answer_id
    FROM chat_messages m
    WHERE m.session_id = ? AND m.role = 'tool'
      AND EXISTS (SELECT 1 FROM local_mutation_receipts r WHERE r.owner = 'chat_call' AND r.owner_ref = m.message_id)`);
  const stampReceipt = db.prepare(`UPDATE chat_messages
    SET metadata_blob = json_set(metadata_blob, '$.tool_call.local_receipt', json(@receipt))
    WHERE message_id = @message_id AND role = 'tool' AND json_valid(metadata_blob)`);
  return {
    get(message_id) {
      const row = get.get(message_id) as { metadata_blob: string | null } | undefined;
      return chatToolCallFromMetadata(row?.metadata_blob ?? null, processId);
    },
    bind(message_id, run_id, recipe_id) {
      const call = read(message_id);
      if (!call || call.process_id !== processId || call.state !== 'running') return;
      if (call.run_id !== undefined && call.run_id !== run_id) return;
      write(call, { ...call, run_id, ...(recipe_id !== undefined ? { recipe_id } : {}) });
    },
    progress(message_id, run_id, at, stalled) {
      const call = read(message_id);
      if (!call || call.process_id !== processId || call.state !== 'running'
        || call.run_id !== run_id || !Number.isFinite(at)) return false;
      if (at < call.updated_at) return false;
      // Coalesce heartbeat/output activity to at most one write per five seconds;
      // the first observation and changes to stalled state are immediate.
      if (call.last_signal_at !== undefined
        && at - (stalled ? call.updated_at : call.last_signal_at) < TOOL_PROGRESS_INTERVAL_MS
        && Boolean(call.stalled) === stalled) return false;
      return write(call, { ...call, updated_at: Math.max(at, call.updated_at),
        ...(stalled ? {} : { last_signal_at: at }), stalled });
    },
    displayProgress(message_id, progress, at) {
      const call = read(message_id);
      if (!call || call.process_id !== processId || call.state !== 'running'
        || !Number.isFinite(at) || at < call.updated_at || !isToolProgress(progress)) return false;
      // A coalesced caption may describe an older observation. Only the live
      // run's own signals may advance liveness or clear a stall warning.
      return write(call, { ...call, progress, updated_at: at });
    },
    hold(message_id, colleague) {
      const call = read(message_id);
      if (!call || call.process_id !== processId || call.state !== 'running') return;
      const at = Math.max(Date.now(), call.updated_at);
      // The FIRST wait is kept: a resumed call that waits again is still the call
      // that started waiting then.
      write(call, { ...call, state: 'held', updated_at: at, held_at: call.held_at ?? at,
        ...(colleague !== undefined && colleague !== '' ? { colleague: { name: colleague } } : {}) });
    },
    interrupt(message_id, includeHeld = false) {
      const call = read(message_id);
      if (!call || !(call.process_id === processId && call.state === 'running'
        || includeHeld && call.state === 'held')) return;
      write(call, { ...call, state: 'interrupted', process_id: processId,
        updated_at: Math.max(Date.now(), call.updated_at) });
    },
    list(session_id) {
      const rows = db.prepare(`SELECT metadata_blob FROM chat_messages
        WHERE role = 'tool' AND json_valid(metadata_blob)
          AND json_extract(metadata_blob, '$.tool_call.state') IN ('running', 'held', 'interrupted')
          AND json_extract(metadata_blob, '$.tool_call.reviewed_at') IS NULL
          AND recall_eligibility = 'chat:owner_authenticated'
          AND recall_contract_id IS NULL
          AND (@session_id IS NULL OR session_id = @session_id)
        ORDER BY ts, message_id`).all({ session_id: session_id ?? null }) as
          Array<{ metadata_blob: string }>;
      return rows.flatMap(row => {
        const call = chatToolCallFromMetadata(row.metadata_blob, processId);
        return call ? [call] : [];
      });
    },
    listWaited(session_id, limit) {
      const rows = db.prepare(`SELECT metadata_blob FROM chat_messages
        WHERE session_id = @session_id AND role = 'tool' AND json_valid(metadata_blob)
          AND json_extract(metadata_blob, '$.tool_call.held_at') IS NOT NULL
          AND recall_eligibility = 'chat:owner_authenticated'
          AND recall_contract_id IS NULL
        ORDER BY json_extract(metadata_blob, '$.tool_call.updated_at') DESC, message_id DESC
        LIMIT @limit`).all({ session_id, limit: Math.max(0, Math.floor(limit)) }) as
          Array<{ metadata_blob: string }>;
      return rows.flatMap(row => {
        const call = chatToolCallFromMetadata(row.metadata_blob, processId);
        return call ? [call] : [];
      });
    },
    listConfirmedLocalChanges(session_id) {
      return confirmedCalls.all(session_id).flatMap(row => {
        const call = chatToolCallFromMetadata(row.metadata_blob, processId);
        if (!call || call.session_id !== session_id || call.message_id !== row.message_id) return [];
        const proof = receipts.proof('chat_call', row.message_id, {
          message_id: row.message_id, session_id, tool_name: call.tool_name,
        });
        if (!proof) return [];
        return [{
          target: { kind: 'call', id: row.message_id, message_id: row.answer_id ?? row.message_id },
          kind: proof.kind, state: 'confirmed', at: row.ts, committed_at: proof.committed_at,
          ...(call.recipe_name ? { label: call.recipe_name.slice(0, 160) } : {}),
        }];
      });
    },
    findByRun(session_id, run_id) {
      return (db.prepare(`SELECT message_id FROM chat_messages
        WHERE session_id = @session_id AND pair_id = @run_id
          AND role = 'tool' AND json_valid(metadata_blob)
          AND json_extract(metadata_blob, '$.tool_call.state') IN ('running', 'held', 'interrupted')
      `).all({ session_id, run_id }) as Array<{ message_id: string }>).map(row => row.message_id);
    },
    resumeRun(session_id, run_id) {
      return this.list(session_id).flatMap(call => {
        if (call.state !== 'held' || call.run_id !== run_id) return [];
        const prior = read(call.message_id);
        if (!prior) return [];
        return write(prior, { ...prior, state: 'running', process_id: processId,
          updated_at: Math.max(Date.now(), prior.updated_at), stalled: false })
          ? [call.message_id] : [];
      });
    },
    dismiss(session_id, message_id) {
      const call = this.list(session_id).find(row => row.message_id === message_id);
      if (call?.state !== 'interrupted') return false;
      const stored = read(message_id);
      if (!stored) return false;
      return write(stored, { ...stored, state: 'interrupted', reviewed_at: Date.now() });
    },
    async runLocalMutation(message_id, source, review, dispatch) {
      const call = read(message_id);
      if (!call || call.process_id !== processId || call.state !== 'running'
        || reviewedLocalMutationKind(review) === null) return withLocalMutationScope(undefined, dispatch);
      // The call's own row names it; the permission that let it through was spent at the gate.
      const identity = { message_id, session_id: call.session_id, tool_name: call.tool_name };
      const scope = receipts.begin({ owner: 'chat_call', ref: message_id, identity, source, review,
        current: () => identity, validate: () => undefined });
      return withLocalMutationScope({ record(connection, kind, actual) {
        scope.record(connection, kind, actual);
        const proof = receipts.proof('chat_call', message_id, identity);
        if (proof) stampReceipt.run({ message_id, receipt: JSON.stringify(localMutationSummary(proof)) });
      } }, dispatch);
    },
  };
};

export const createChatToolCallStore = (
  db: Database.Database,
  append: (input: AppendMessageInput) => Promise<unknown>,
  processId: string = PROCESS_ID,
): ChatToolCallStore => ({
  ...createChatToolCallTracker(db, processId),
  async start({ recipe_name, ...input }) {
    const ts = input.ts ?? Date.now();
    await append({ ...input, role: 'tool', pair_id: input.id, tool_call: {
      message_id: input.id, session_id: input.session_id, turn_id: input.turn_id,
      tool_name: input.tool_name, ...(recipe_name !== undefined ? { recipe_name } : {}),
      state: 'running', started_at: ts, updated_at: ts, process_id: processId,
    } });
    return input.id;
  },
});
