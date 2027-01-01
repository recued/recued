/** D-265: the production admission/worker boundary for durable conversations. */
import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { RpcError, type ChatQueuedTurnStatus, type ChatWithdrawnDraft, type ChatTurnAcceptance, type ChatTurnQueueSnapshot } from '@recued/contracts';
import type { ChatBroadcastEmitter, ChatOrchestrator, ChatTurnInput, ChatTurnAck } from './chat-orchestrator.js';
import type { ChatKeyProvider, ChatStore } from './storage/chat-store.js';
import { createChatTurnQueueStore, isChatQueueTerminal, type QueuedChatCommand } from './storage/chat-turn-queue-store.js';
import { resolveChatProcedures, type ReadChatProcedure } from './chat-procedure-context.js';
import { OWNER_MESSAGE_FAMILIES, type ChatModelCallWatch } from './chat-model-call-watch.js';

export interface ChatTurnQueue {
  ensureSession(session: string, title?: string): void;
  routing(session: string): ChatTurnInput['model_routing_snapshot'];
  nativeSession(receipt: NonNullable<QueuedChatCommand['native_receipt']>): string | null | undefined;
  nativeReply(session: string, vendor: string, message: string): Promise<{ message_id: string; role: string; text: string } | undefined>;
  snapshot(session: string): Promise<ChatTurnQueueSnapshot>;
  /** A full wait also ends on cancellation, interruption and failure. */
  completed(turn: string): boolean;
  /** D-419 slice 3 — how a turn ended, once it has, one that never began too: `gone` when its conversation was deleted,
   *  `closed` when this worker stopped first and what became of it is not known here. */
  ended(turn: string): Promise<ChatQueuedTurnStatus | 'gone' | 'closed'>;
  withdraw(session: string, turn: string): Promise<ChatWithdrawnDraft>;
  cancel(session: string, turn: string): Promise<void>;
  retry(session: string, turn: string, submission: string): Promise<ChatTurnAcceptance>;
  /** beforeInsert runs synchronously in the admission transaction, only for a new turn. */
  submit(command: QueuedChatCommand, submission: string, repeat?: boolean,
    beforeInsert?: (turn_id: string) => undefined): Promise<ChatTurnAcceptance>;
  register(family: string, execute: (command: QueuedChatCommand, turn: string, assertActive: () => void, complete: () => void) => Promise<ChatTurnAck>): void;
  /** D-337 — when the newest of `turn` and the turns of `family` queued right behind it was
   *  admitted. */
  lastAdmitted(turn: string, family: string): number | undefined;
  /** D-337 — fold the turns of `family` queued right behind `turn`, which this worker is running,
   *  into it: each is settled `completed` and its command returned, in order. `inTransaction`
   *  records them in the same transaction, given the turns taken. */
  fold(turn: string, family: string,
    inTransaction?: (taken: readonly string[]) => undefined): Promise<QueuedChatCommand[]>;
  /** D-337 — the command a turn was admitted with, whatever became of it. */
  commandOf(turn: string): Promise<QueuedChatCommand | undefined>;
  /** D-337 — be told once recovery has run: after the first round that could (the vault open), and
   *  whenever a round finds turns a stopped worker left running, now `interrupted`. */
  whenRecovered(listener: () => void): () => void;
  close(): void;
}

const processStartedAt = Date.now() - Math.round(process.uptime() * 1000);
const workerAlive = (pid: number, started: number): boolean => {
  if (pid === process.pid) return Math.abs(started - processStartedAt) < 2000;
  try { process.kill(pid, 0); return true; } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
};

export const withQueuedChatTurns = (
  base: ChatOrchestrator,
  options: { db: Database.Database; store: ChatStore; getKey?: ChatKeyProvider | undefined;
    messengerBridge?: import('./chat-messenger-bridge.js').ChatMessengerBridge;
    broadcast?: ChatBroadcastEmitter | undefined; pollMs?: number; recoverAlive?: typeof workerAlive;
    readChatProcedure?: ReadChatProcedure;
    /** D-188 — the master "Pause server" flag. While it is on, no turn is started: the pause
     *  is a lockdown and chat stops with everything else (the owner's ruling of 2026-11-08).
     *  A turn sent meanwhile is kept and starts after Resume; one already running ends on its
     *  own, its tool calls refused. Absent ⇒ never paused. */
    isPaused?: () => boolean;
    /** D-342 §70 — told who waits on the owner's running model calls: the owner's messages queued behind a
     *  session's running turn, and whether a turn waits for a slot; and the owner's cancel of a running turn. */
    modelCallWatch?: ChatModelCallWatch;
    /** D-433 — is a line of this card still open? The list of turns names one that says nothing yet (`quiet`). */
    cardIsOpen?: (session_id: string, card: string) => Promise<boolean> },
): ChatOrchestrator => {
  const journal = createChatTurnQueueStore(options.db, options.getKey, options.cardIsOpen);
  const worker = { id: randomUUID(), pid: process.pid, started_at: processStartedAt };
  const handlers = new Map<string, Parameters<ChatTurnQueue['register']>[1]>();
  const active = new Set<string>();
  const retired = new Set<string>();
  const waiters = new Map<string, Array<(ack: ChatTurnAck) => void>>();
  let closed = false;
  let pumping = false;
  let indexing = false;
  const recoveredListeners = new Set<() => void>();
  let recoveredOnce = false;
  const notify = (session: string, field: 'queue' | 'composer_draft' = 'queue'): void => {
    try { options.broadcast?.emit({ kind: 'chat.session_changed', session_id: session, field, value: true }); }
    catch { /* Durable snapshots recover an unavailable broadcast. */ }
    // D-342 §70 — the owner's messages waiting in the session, after each change to its turns.
    if (field === 'queue' && options.modelCallWatch !== undefined && options.db.open) {
      try { options.modelCallWatch.waiting(session, journal.queuedIn(session, OWNER_MESSAGE_FAMILIES)); }
      catch { /* The next change counts again. */ }
    }
  };
  const flushWaiters = (): void => {
    if (!options.db.open) return;
    for (const [turn, callbacks] of waiters) {
      const row = journal.get(turn);
      if (row && !isChatQueueTerminal(row.status)) continue;
      waiters.delete(turn);
      for (const done of callbacks) done({ turn_id: turn });
    }
  };
  const pump = (): void => {
    if (closed || !options.db.open || pumping || (options.getKey && !options.getKey())) return;
    if (journal.needsAttachmentIndexing()) {
      if (!indexing) {
        indexing = true;
        void journal.indexLegacyAttachments().then(() => { indexing = false; pump(); })
          .catch(() => { indexing = false; });
      }
    }
    pumping = true;
    try {
      for (const turn of retired) {
        const row = journal.get(turn);
        journal.settle(turn, worker.id, 'interrupted'); retired.delete(turn);
        if (row && !isChatQueueTerminal(row.status)) notify(row.session_id);
      }
      const recovered = journal.recover(options.recoverAlive ?? workerAlive);
      for (const session of recovered) notify(session);
      if (!recoveredOnce || recovered.length > 0) {
        recoveredOnce = true;
        for (const listener of recoveredListeners) {
          queueMicrotask(() => { try { listener(); } catch { /* the listener's own concern */ } });
        }
      }
      flushWaiters();
      while (active.size < 4 && options.isPaused?.() !== true) {
        const row = journal.claim([...handlers.keys()], worker);
        if (!row) break;
        const execute = handlers.get(row.family)!;
        active.add(row.turn_id);
        notify(row.session_id);
        const assertActive = (): void => {
          if (closed || !options.db.open) throw new Error('Conversation worker is shutting down.');
          const current = journal.get(row.turn_id);
          if (closed || current?.status !== 'running' || current.worker_id !== worker.id) {
            throw new Error('Conversation turn is no longer active.');
          }
        };
        void (async () => {
          try {
            const command = await journal.read(row);
            assertActive();
            if (!options.store.getSession(row.session_id)) throw new Error('Conversation deleted.');
            await execute(command, row.turn_id, assertActive,
              () => { journal.settle(row.turn_id, worker.id, 'completed'); notify(row.session_id); });
            if (options.db.open) journal.settle(row.turn_id, worker.id, 'completed');
          } catch (error) {
            if (!options.db.open) return;
            journal.settle(row.turn_id, worker.id, closed ? 'interrupted' : 'failed');
            // Status is durable and contains no error text or user payload. The log says where it was
            // thrown, never what it said (`turnFailureWhere`).
            if (journal.get(row.turn_id)?.status === 'failed') console.error('[chat queue] turn failed', row.turn_id, turnFailureWhere(error));
          } finally {
            active.delete(row.turn_id);
            retired.add(row.turn_id);
            notify(row.session_id);
            try { flushWaiters(); } catch { /* Retry after SQLite becomes available. */ }
            queueMicrotask(pump);
          }
        })().catch(() => { /* A failed terminal write is retried as interrupted; never rerun the operation. */ });
      }
      // D-342 §70 — every slot taken, and a turn could start but for one.
      options.modelCallWatch?.queueFull(active.size >= 4 && options.isPaused?.() !== true
        && journal.startableWaiting([...handlers.keys()]));
    } catch { /* No in-memory acceptance fallback. The durable rows survive a busy/full database. */
    } finally { pumping = false; }
  };
  // A closed database never opens again, so the timer ends with it: left running, it holds the whole server in memory.
  const timer = setInterval(() => { if (options.db.open) pump(); else clearInterval(timer); }, options.pollMs ?? 1000);
  timer.unref();
  const submit = async (command: QueuedChatCommand, submission: string, repeat?: boolean,
    beforeInsert?: (turn_id: string) => undefined, savedDraftRevision?: string): Promise<ChatTurnAcceptance> => {
    if (closed) throw new Error('Conversation worker is shutting down.');
    const ack = await journal.admit(command, submission, repeat, beforeInsert, savedDraftRevision);
    notify(command.session_id);
    if (savedDraftRevision && ack.disposition !== 'replayed') notify(command.session_id, 'composer_draft');
    // Defer execution until the admission caller has received its receipt.
    queueMicrotask(pump);
    return ack;
  };
  const queue: ChatTurnQueue = {
    ensureSession(session, title) {
      if (!options.store.getSession(session)) {
        options.store.createSession({ id: session, ...(title ? { title } : {}) });
        try { options.broadcast?.emit({ kind: 'chat.session_changed', session_id: session, field: 'title', value: title ?? null }); }
        catch { /* Listing recovers a missed announcement. */ }
      }
    },
    routing: (session) => options.store.getSession(session)?.model_routing,
    nativeSession: journal.nativeSession,
    async nativeReply(session, vendor, message) {
      const target = options.db.prepare(`SELECT m.message_id FROM chat_native_receipts r
        JOIN chat_messages m ON m.session_id = r.session_id AND m.turn_id = r.turn_id AND m.role = 'user'
        WHERE r.session_id = ? AND r.vendor = ? AND r.message_id = ? LIMIT 1`).get(session, vendor, message) as { message_id: string } | undefined;
      if (!target) return undefined;
      const page = await options.store.listMessagePage(session, 1, undefined, { around_message_id: target.message_id });
      const row = page.messages.find(m => m.id === target.message_id);
      return row ? { message_id: row.id, role: row.role, text: row.content } : undefined;
    },
    snapshot: journal.snapshot,
    async withdraw(session, turn) {
      const draft = await journal.withdraw(session, turn);
      notify(session); flushWaiters(); pump();
      return draft;
    },
    async cancel(session, turn) {
      journal.cancel(session, turn);
      // D-342 §70 — a running turn the owner cancels stops its model call now; it used to end at Node's limit.
      if (journal.get(turn)?.status === 'cancelling') options.modelCallWatch?.cancel(session);
      notify(session); flushWaiters(); pump();
    },
    async retry(session, turn, submission) {
      const row = journal.get(turn);
      if (!row || row.session_id !== session) throw new RpcError('not_found', 'Turn not found in this conversation.', 404);
      return queue.submit(await journal.read(row), submission, true);
    },
    submit,
    register(family, execute) { handlers.set(family, execute); queueMicrotask(pump); },
    lastAdmitted(turn, family) {
      const row = journal.get(turn);
      if (!row) return undefined;
      return Math.max(row.created_at, ...journal.following(turn, family).map((next) => next.created_at));
    },
    async fold(turn, family, inTransaction) {
      const rows = journal.following(turn, family);
      // Decrypted before the transaction. One that cannot be read ends the fold: it and those
      // behind it run as their own turns, in order.
      const read: Array<{ row: (typeof rows)[number]; command: QueuedChatCommand }> = [];
      for (const row of rows) {
        try {
          read.push({ row, command: await journal.read(row) });
        } catch {
          break;
        }
      }
      if (read.length === 0) return [];
      const taken = new Set(journal.fold(turn, worker.id, read.map((entry) => entry.row), inTransaction));
      if (taken.size > 0) notify(read[0]!.row.session_id);
      return read.filter((entry) => taken.has(entry.row.turn_id)).map((entry) => entry.command);
    },
    completed: (turn) => options.db.open && journal.get(turn)?.status === 'completed',
    ended: (turn) => new Promise((resolve) => {
      if (closed) { resolve('closed'); return; }
      waiters.set(turn, [...waiters.get(turn) ?? [], () => {
        const status = closed || !options.db.open ? 'closed' as const : journal.get(turn)?.status ?? 'gone' as const;
        resolve(status);
      }]);
      flushWaiters();
    }),
    async commandOf(turn) {
      const row = journal.get(turn);
      return row === undefined ? undefined : journal.read(row);
    },
    whenRecovered(listener) {
      recoveredListeners.add(listener);
      // Recovery already ran: this listener hears it now.
      if (recoveredOnce) queueMicrotask(() => { try { listener(); } catch { /* its own concern */ } });
      return () => { recoveredListeners.delete(listener); };
    },
    close() {
      closed = true; clearInterval(timer); options.messengerBridge?.close();
      for (const [turn, callbacks] of waiters) for (const done of callbacks) done({ turn_id: turn });
      waiters.clear();
    },
  };
  queue.register('chat', (command, turn, assertActive) => base.runTurn({
    ...(command.input as unknown as ChatTurnInput), queue_turn_id: turn, assert_active: assertActive,
    complete_turn: () => { journal.settle(turn, worker.id, 'completed'); notify(command.session_id); },
  }));
  return {
    ...base,
    turnQueue: queue,
    ...(options.messengerBridge ? { messengerBridge: options.messengerBridge } : {}),
    async runMessengerTurn(input) {
      if (!input.queue_turn_id || !input.assert_active) throw new Error('Messenger execution requires a durable queue claim.');
      input.assert_active();
      return base.runMessengerTurn(input);
    },
    async runTurn(input) {
      const stored = Object.fromEntries(Object.entries(input).filter(([key]) =>
        !['on_accepted', 'queue_turn_id', 'assert_active', 'complete_turn', 'submission_id', 'repeat', 'saved_draft_revision'].includes(key)));
      stored.model_routing_snapshot = options.store.getSession(input.session_id)?.model_routing;
      const thread = options.messengerBridge?.binding(input.session_id)?.default_thread;
      if (thread) stored.delivery_thread_id = thread;
      const ack = await submit({ family: 'chat', session_id: input.session_id, message: input.message, input: stored },
        input.submission_id ?? randomUUID(), input.repeat, () => {
          resolveChatProcedures(input.message, input.picker_state.current === 'self' && input.automation_source === undefined
            && input.scheduled_prompt === undefined && input.held_results === undefined, options.readChatProcedure);
        }, input.saved_draft_revision);
      try { input.on_accepted?.(ack); } catch { /* The durable receipt still stands. */ }
      const row = journal.get(ack.turn_id);
      if (!row || isChatQueueTerminal(row.status)) return { turn_id: ack.turn_id };
      return new Promise<ChatTurnAck>((resolve) => {
        const callbacks = waiters.get(ack.turn_id) ?? [];
        callbacks.push(resolve);
        waiters.set(ack.turn_id, callbacks);
        flushWaiters();
      });
    },
  };
};

/** D-343 (2026-11-15) — where a failed turn's error was thrown, for the log: its name and the first
 *  frames of its stack as `function (file:line)`, never its message, which can carry the owner's words
 *  or data. "turn failed <id>" alone hid a reply the chat store refused (`recallCandidatesFor`): it took
 *  a patched build to find. */
export const turnFailureWhere = (error: unknown): string => {
  if (!(error instanceof Error)) return `(${typeof error})`;
  const frames = (error.stack ?? '').split('\n').slice(1)
    .map((line) => /^\s*at\s+(?:(.+?)\s+\()?(?:.*[/\\])?([^/\\():]+):(\d+):\d+\)?\s*$/u.exec(line))
    .filter((match): match is RegExpExecArray => match !== null)
    .slice(0, 3)
    .map((match) => `${match[1] ?? '<anonymous>'} (${match[2]!}:${match[3]!})`);
  return `${error.name}${frames.length > 0 ? ` at ${frames.join(' < ')}` : ''}`;
};
