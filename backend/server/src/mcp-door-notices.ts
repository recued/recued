/** D-411 slice 3 — the MCP door's own pushes of Recued's two notices, on a
 *  2025-era client's `GET /mcp` stream.
 *
 *  Until now only the standalone `recued --mcp` copy pushed them (to its stdio
 *  client, after `notifications/initialized`): `notifications/recued/action-status`
 *  when a held call it made moves, and `notifications/recued/recipe-callback`
 *  when a recipe leaves the key a pointer. A client of the door, over HTTP or
 *  through the pipe, polled `recued_actionStatus` instead. Both notices are
 *  declared hints (`notificationsAreHints`), so polling stays correct; these
 *  only save the client the wait.
 *
 *  ⛔ ONLY ON THE 2025-ERA STREAM. A 2026-07-28 client's `subscriptions/listen`
 *  takes a CLOSED filter, and its acknowledgement must list exactly what the
 *  server will send (`mcp-subscriptions.ts`), so a notice it did not and could
 *  not ask for has no place on that feed. A 2025-era stream has no filter, and a
 *  client that does not know a notification's method ignores it.
 *
 *  ⛔ AUTHORITY IS RE-DERIVED, NOT CAPTURED. Who a bearer is comes from the door's
 *  own resolver, at open and again before every notice (`principalOf`): a key
 *  revoked while its stream is open hears nothing more. A recipe callback is
 *  also authorized per delivery by the key's live tool check, as for the copy.
 *
 *  🔑 The action notices need no polling here. The copy ran in another process
 *  from the server that settles an approval, so it polled the database; the
 *  door runs in that server, so the action store's own events are enough.
 *
 *  ⛔⛔ A NOTICE SENT WHILE NO STREAM IS OPEN IS LOST, UNLESS THE STREAM RESUMES.
 *  The action store's events reach only the streams open at that moment, so a
 *  client reconnecting after a drop or a server restart missed whatever moved
 *  in the gap (an approval the owner gave meanwhile). So every action notice
 *  carries an SSE event id that names a point in the store's history
 *  (`mcpDoorNoticeCursor`), the stream's opening carries one too, and a stream
 *  that comes back with `Last-Event-ID` (MCP's resumability; the `recued --mcp`
 *  pipe sends it) is told, first, every action of its key that moved since: the
 *  durable store, not the stream, is what remembers. Each action is told once
 *  more at most, at its current state, so a step it moved through in the gap
 *  (`running`) is not repeated. Recipe callbacks needed none of this: their
 *  outbox keeps a callback until a stream takes it. */

import {
  MCP_ACTION_NOTIFICATION_METHOD,
  MCP_ACTION_STATUS_TOOL_NAME,
  projectMcpActionPublicState,
  type McpActionRecord,
  type McpActionStore,
  type McpActionStoreEvent,
} from './mcp-action-store.js';
import {
  MCP_RECIPE_CALLBACK_NOTIFICATION_METHOD,
  createMcpRecipeCallbackWatcher,
  type McpRecipeCallbackPointer,
} from './mcp-recipe-callback.js';
import type { SharedStore } from './storage/shared-store.js';

/** How often a stream looks for recipe callbacks, as the copy did. */
export const MCP_DOOR_CALLBACK_POLL_MS = 1_000;

/** Who a bearer is, as far as these notices care. */
export interface McpDoorNoticePrincipal {
  /** The async-action principal its calls are recorded under (`mcpTokenId`). */
  readonly principal_id: string;
  /** Present only for a key that may receive recipe callbacks (a contract-bound
   *  door key): its live check of one pointer. */
  readonly authorizeCallback?: (pointer: McpRecipeCallbackPointer) => boolean;
}

export type McpDoorNoticeFrame = {
  jsonrpc: '2.0';
  method: string;
  params: Record<string, unknown>;
};

/** The SSE event id of a point in the action store's history: `r1.<ms>` for a
 *  stream's opening, `r1.<ms>.<revision>.<action_ref>` for one action notice
 *  (`ms` is its `updated_at`). Nothing in it but digits, letters, `.` and `_`,
 *  so it is safe on an SSE `id:` line and in a header. */
export const mcpDoorNoticeCursor = (
  ms: number,
  record?: Pick<McpActionRecord, 'revision' | 'action_ref'>,
): string => (record === undefined ? `r1.${String(ms)}` : `r1.${String(ms)}.${String(record.revision)}.${record.action_ref}`);

/** A `Last-Event-ID` this door wrote, or null for none or another server's. */
export const readMcpDoorNoticeCursor = (
  id: string | undefined,
): { readonly ms: number; readonly revision?: number; readonly action_ref?: string } | null => {
  if (id === undefined || id.length > 160) return null;
  const match = /^r1\.(\d{1,15})(?:\.(\d{1,9})\.([A-Za-z0-9_-]{1,100}))?$/.exec(id);
  if (match === null) return null;
  const ms = Number(match[1]);
  return match[2] === undefined ? { ms } : { ms, revision: Number(match[2]), action_ref: match[3]! };
};

export interface McpDoorNoticesDeps {
  /** `listOwned` is what a resuming stream is told from. */
  readonly actionStore?: Pick<McpActionStore, 'subscribe' | 'listOwned'>;
  readonly callbackStore?: Pick<SharedStore, 'list' | 'read' | 'compareAndSet'>;
  /** The door's resolver, asked live: null once the bearer no longer authenticates. */
  readonly principalOf: (token: string) => Promise<McpDoorNoticePrincipal | null>;
  readonly callbackPollMs?: number;
  /** Deferred-work seam; returns a cancel. Defaults to an unref'd interval. */
  readonly scheduleInterval?: (fn: () => void, ms: number) => () => void;
  readonly log?: (message: string) => void;
  readonly now?: () => number;
}

export interface McpDoorNotices {
  /** Watch for one 2025-era stream, and return the event id its opening carries.
   *  With a `lastEventId` this door wrote, the stream is first told what moved
   *  since; without one, what moved while it opened. Each action notice goes to
   *  `send` with its own event id. */
  openLegacy(input: {
    token: string;
    send: (frame: McpDoorNoticeFrame, eventId?: string) => void;
    lastEventId?: string;
  }): { close(): void; readonly cursor: string };
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export const createMcpDoorNotices = (deps: McpDoorNoticesDeps): McpDoorNotices => {
  const log = deps.log ?? ((message: string) => { console.warn(message); });
  const scheduleInterval = deps.scheduleInterval ?? ((fn, ms) => {
    const timer = setInterval(fn, ms);
    timer.unref?.();
    return () => { clearInterval(timer); };
  });
  const callbackPollMs = deps.callbackPollMs ?? MCP_DOOR_CALLBACK_POLL_MS;
  const now = deps.now ?? Date.now;

  return {
    openLegacy({ token, send, lastEventId }) {
      const openedAt = now();
      const resumed = readMcpDoorNoticeCursor(lastEventId);
      let closed = false;
      const cleanups: Array<() => void> = [];
      const close = (): void => {
        if (closed) return;
        closed = true;
        for (const cleanup of cleanups.splice(0)) {
          try { cleanup(); } catch { /* already gone */ }
        }
      };

      void deps.principalOf(token).then(async (principal) => {
        if (closed || principal === null) return;
        const { principal_id } = principal;

        // ── held calls this key made, as they move ─────────────────────────
        const actionStore = deps.actionStore;
        if (actionStore !== undefined) {
          /** The revision each action was last told at. A `created` event is
           *  silent: the `tools/call` answer that made it already said so. */
          const told = new Map<string, number>();
          if (resumed?.action_ref !== undefined) told.set(resumed.action_ref, resumed.revision ?? 0);
          const tell = (record: McpActionRecord): Promise<void> => deps.principalOf(token).then((current) => {
            if (closed || current?.principal_id !== principal_id) return;
            send({
              jsonrpc: '2.0',
              method: MCP_ACTION_NOTIFICATION_METHOD,
              params: {
                ...projectMcpActionPublicState(record, { includeResult: false }),
                query_tool: MCP_ACTION_STATUS_TOOL_NAME,
              },
            }, mcpDoorNoticeCursor(record.updated_at, record));
          }, (error: unknown) => {
            log(`[mcp] an action notice could not be checked: ${messageOf(error)}`);
          });
          /** Whether an event is one this stream has not been told yet. */
          const fresh = (event: McpActionStoreEvent): boolean => {
            const { record } = event;
            if (closed || record.principal_id !== principal_id) return false;
            if ((told.get(record.action_ref) ?? -1) >= record.revision) return false;
            told.set(record.action_ref, record.revision);
            return event.kind !== 'created';
          };
          // Live events wait while the stream is told what it missed, so each
          // action is heard in order and once.
          let catchingUp = true;
          const waiting: McpActionStoreEvent[] = [];
          cleanups.push(actionStore.subscribe((event) => {
            if (catchingUp) waiting.push(event);
            else if (fresh(event)) void tell(event.record);
          }));
          // What moved since the client last heard (`Last-Event-ID`), or, for a
          // stream with none, while this one opened. A revision of 1 is a
          // creation, which its own answer told.
          const since = resumed?.ms ?? openedAt;
          let missed: McpActionRecord[] = [];
          try {
            missed = (await actionStore.listOwned(principal_id))
              .filter((record) => record.revision > 1 && record.updated_at >= since)
              .sort((a, b) => a.updated_at - b.updated_at || a.revision - b.revision
                || (a.action_ref < b.action_ref ? -1 : a.action_ref > b.action_ref ? 1 : 0));
          } catch (error) {
            log(`[mcp] a resumed stream could not be told what it missed: ${messageOf(error)}`);
          }
          for (const record of missed) {
            if (fresh({ kind: 'updated', record })) await tell(record);
          }
          catchingUp = false;
          for (const event of waiting.splice(0)) {
            if (fresh(event)) void tell(event.record);
          }
        }
        // ⚠ The catch-up awaited: a stream that closed meanwhile must not start a
        // watcher now, since its cleanups have already run.
        if (closed) return;

        // ── recipe callbacks left for this key ─────────────────────────────
        const authorizeCallback = principal.authorizeCallback;
        if (deps.callbackStore !== undefined && authorizeCallback !== undefined) {
          const watcher = createMcpRecipeCallbackWatcher({
            store: deps.callbackStore,
            token_id: principal_id,
            authorize: authorizeCallback,
            // The outbox marks a callback delivered only once this resolves, so a
            // stream that closed (even in the middle of a poll) must refuse it:
            // the row stays for the next stream.
            send: (params) => {
              if (closed) throw new Error('the stream closed');
              send({
                jsonrpc: '2.0',
                method: MCP_RECIPE_CALLBACK_NOTIFICATION_METHOD,
                params: { ...params },
              });
            },
          });
          // An open 2025-era stream is a client ready to hear (the copy waited
          // for `notifications/initialized`, which came before its stream).
          watcher.setReady();
          let polling: Promise<void> | undefined;
          const poll = (): void => {
            if (closed || polling !== undefined) return;
            polling = watcher.poll()
              .catch((error: unknown) => {
                if (!closed) log(`[mcp] recipe callbacks could not be read: ${messageOf(error)}`);
              })
              .finally(() => { polling = undefined; });
          };
          cleanups.push(scheduleInterval(poll, callbackPollMs));
          poll();
        }
      }).catch((error: unknown) => {
        // The key's resolution, or anything after it: the stream stays open, quiet.
        log(`[mcp] a stream's notices could not start: ${messageOf(error)}`);
      });

      return { close, cursor: mcpDoorNoticeCursor(openedAt) };
    },
  };
};
