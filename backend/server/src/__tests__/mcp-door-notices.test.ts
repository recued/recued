/** D-411 slice 3 — the MCP door pushes Recued's two notices on a 2025-era
 *  `GET /mcp` stream, as the standalone copy pushed them on stdio.
 *
 *  Each case names what the door's resolver said about the bearer (`principalOf`)
 *  and what the stores held, so a notice that arrives (or does not) has one cause. */
import { describe, expect, it } from 'vitest';
import type { McpInboundTokenRecord } from '@recued/contracts';
import {
  MCP_ACTION_NOTIFICATION_METHOD,
  MCP_ACTION_STATUS_TOOL_NAME,
  type McpActionRecord,
  type McpActionStoreEvent,
} from '../mcp-action-store.js';
import {
  MCP_RECIPE_CALLBACK_NOTIFICATION_METHOD,
  enqueueMcpRecipeCallback,
} from '../mcp-recipe-callback.js';
import {
  createMcpDoorNotices,
  mcpDoorNoticeCursor,
  readMcpDoorNoticeCursor,
  type McpDoorNoticeFrame,
  type McpDoorNoticePrincipal,
} from '../mcp-door-notices.js';
import {
  SharedCompareAndSetConflictError,
  type SharedRecord,
  type SharedStore,
} from '../storage/shared-store.js';

const NOW = 1_800_000_000_000;
const TOOL = 'recued-core/mail-action-required-query';
const KEY = 'recued_door_notice_key';
/** A token id as the store mints them (16 hex): the callback parser refuses anything else. */
const TOKEN_ID = '0123456789abcdef';

/** The action store's events, emitted by hand, and the rows `listOwned` reads
 *  (by principal, as the store does). `listed` holds a read back until released. */
const actionEvents = () => {
  const listeners = new Set<(event: McpActionStoreEvent) => void>();
  const owned: McpActionRecord[] = [];
  let hold: Promise<void> | undefined;
  return {
    subscribe: (listener: (event: McpActionStoreEvent) => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    listOwned: async (principal_id: string): Promise<McpActionRecord[]> => {
      if (hold !== undefined) await hold;
      return owned.filter((record) => record.principal_id === principal_id);
    },
    emit: (event: McpActionStoreEvent) => { for (const listener of listeners) listener(event); },
    listening: () => listeners.size,
    owned,
    /** The next reads wait until the returned function is called. */
    holdReads: (): (() => void) => {
      let release!: () => void;
      hold = new Promise<void>((done) => { release = done; });
      return () => { hold = undefined; release(); };
    },
  };
};

const action = (overrides: Partial<McpActionRecord> = {}): McpActionRecord => ({
  schema_version: 1,
  approval_round: 1,
  action_ref: 'mcpact_one',
  run_id: 'run-1',
  principal_id: TOKEN_ID,
  kind: 'raw_op',
  tool_name: 'work.create',
  status: 'awaiting_approval',
  status_message: 'Waiting for the owner.',
  revision: 1,
  created_at: NOW,
  updated_at: NOW,
  ...overrides,
});

/** Same rules as `mcp-recipe-callback.test.ts`'s store: CAS by revision. */
class MemoryCallbackStore implements Pick<SharedStore, 'read' | 'list' | 'compareAndSet'> {
  readonly rows = new Map<string, SharedRecord>();
  async read(key: string): Promise<SharedRecord | null> { return this.rows.get(key) ?? null; }
  async list(prefix: string): Promise<Array<{ key: string; value: unknown }>> {
    return [...this.rows.values()]
      .filter((row) => row.key === prefix || row.key.startsWith(`${prefix}.`))
      .map((row) => ({ key: row.key, value: row.value }));
  }
  async compareAndSet(
    key: string,
    expectedRevision: number | null,
    value: unknown,
    options: { author_id: string; recipe_id?: string | null },
  ): Promise<{ bytes: number; revision: number; created: boolean }> {
    const current = this.rows.get(key);
    const actual = current?.cas_revision ?? null;
    const matches = expectedRevision === null ? current === undefined : current !== undefined && actual === expectedRevision;
    if (!matches) throw new SharedCompareAndSetConflictError(key, expectedRevision, actual, current !== undefined);
    const revision = expectedRevision === null ? 0 : expectedRevision + 1;
    const bytes = Buffer.byteLength(JSON.stringify(value));
    this.rows.set(key, {
      key, value, cas_revision: revision, size_bytes: bytes, author_id: options.author_id,
      recipe_id: options.recipe_id ?? null, written_at: NOW, last_read_at: null,
    });
    return { bytes, revision, created: current === undefined };
  }
}

const doorKey = (overrides: Partial<McpInboundTokenRecord> = {}): McpInboundTokenRecord => ({
  token_id: TOKEN_ID,
  bearer_hash: 'a'.repeat(64),
  label: 'door key',
  created_at: NOW - 1_000,
  revoked_at: null,
  grants: { [TOOL]: true },
  concurrency_tier: 3,
  chat_mode: null,
  contract_id: 'ct_office',
  updated_at: NOW,
  ...overrides,
});

const enqueueCallback = (store: MemoryCallbackStore, key = doorKey(), ref = 'mcpcb_12345678') => enqueueMcpRecipeCallback(
  {
    store,
    inboundTokenStore: { listTokens: () => [key], getTokenById: (id) => (id === key.token_id ? key : null) },
    isContractLive: (id) => id === 'ct_office',
    permitsMcpDoor: () => true,
    now: () => NOW,
    newCallbackRef: () => ref,
  },
  {
    destination_contract_id: 'ct_office',
    topic: 'mail.action-required',
    query_tool: TOOL,
    arguments: { mail_slug: 'work', record_id: 'mail:abc' },
    source_recipe_id: 'mail-action-required-watch',
    ttl_seconds: 600,
  } as Parameters<typeof enqueueMcpRecipeCallback>[1],
);

const settle = () => new Promise((tick) => setTimeout(tick, 10));
const until = async (what: string, test: () => boolean, ms = 3_000): Promise<void> => {
  const deadline = Date.now() + ms;
  while (!test()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await settle();
  }
};

/** A manual clock for the callback poll. */
const manualInterval = () => {
  const ticks: Array<() => void> = [];
  return {
    schedule: (fn: () => void) => { ticks.push(fn); return () => { ticks.splice(ticks.indexOf(fn), 1); }; },
    tick: () => { for (const fn of [...ticks]) fn(); },
    scheduled: () => ticks.length,
  };
};

describe('D-411 slice 3 — held calls the key made, as they move', () => {
  it('tells a moved action with its public state, and keeps the created one silent', async () => {
    const events = actionEvents();
    const frames: McpDoorNoticeFrame[] = [];
    const notices = createMcpDoorNotices({ actionStore: events, principalOf: async () => ({ principal_id: TOKEN_ID }) });
    const stream = notices.openLegacy({ token: KEY, send: (frame) => { frames.push(frame); } });
    await until('the subscription', () => events.listening() === 1);

    events.emit({ kind: 'created', record: action() });
    await settle();
    expect(frames).toEqual([]);

    events.emit({ kind: 'updated', record: action({ status: 'completed', revision: 2, status_message: 'Done.' }) });
    await until('the notice', () => frames.length === 1);
    expect(frames[0]).toMatchObject({
      jsonrpc: '2.0',
      method: MCP_ACTION_NOTIFICATION_METHOD,
      params: { action_ref: 'mcpact_one', status: 'completed', query_tool: MCP_ACTION_STATUS_TOOL_NAME },
    });
    // The notice never carries the result: the client reads it with the query tool.
    expect(frames[0]!.params).not.toHaveProperty('result');
    stream.close();
  });

  it("tells nothing of another key's actions, an old revision, or anything after close", async () => {
    const events = actionEvents();
    const frames: McpDoorNoticeFrame[] = [];
    const notices = createMcpDoorNotices({ actionStore: events, principalOf: async () => ({ principal_id: TOKEN_ID }) });
    const stream = notices.openLegacy({ token: KEY, send: (frame) => { frames.push(frame); } });
    await until('the subscription', () => events.listening() === 1);

    events.emit({ kind: 'updated', record: action({ principal_id: 'tok-other', revision: 5 }) });
    events.emit({ kind: 'updated', record: action({ status: 'running', revision: 3 }) });
    await until('the first notice', () => frames.length === 1);
    events.emit({ kind: 'updated', record: action({ status: 'running', revision: 3 }) });
    events.emit({ kind: 'updated', record: action({ status: 'running', revision: 2 }) });
    await settle();
    expect(frames).toHaveLength(1);

    stream.close();
    expect(events.listening()).toBe(0);
    events.emit({ kind: 'updated', record: action({ status: 'completed', revision: 4 }) });
    await settle();
    expect(frames).toHaveLength(1);
  });

  it('stops telling a key the moment it no longer authenticates', async () => {
    const events = actionEvents();
    const frames: McpDoorNoticeFrame[] = [];
    let principal: McpDoorNoticePrincipal | null = { principal_id: TOKEN_ID };
    const notices = createMcpDoorNotices({ actionStore: events, principalOf: async () => principal });
    const stream = notices.openLegacy({ token: KEY, send: (frame) => { frames.push(frame); } });
    await until('the subscription', () => events.listening() === 1);

    principal = null; // revoked while the stream is open
    events.emit({ kind: 'updated', record: action({ status: 'completed', revision: 2 }) });
    await settle();
    expect(frames).toEqual([]);
    stream.close();
  });

  it('a key that does not authenticate when its stream opens gets no watcher at all', async () => {
    const events = actionEvents();
    const notices = createMcpDoorNotices({ actionStore: events, principalOf: async () => null });
    const stream = notices.openLegacy({ token: KEY, send: () => undefined });
    await settle();
    expect(events.listening()).toBe(0);
    stream.close();
  });
});

describe('D-411 slice 3 — recipe callbacks left for the key', () => {
  it('delivers a pointer once, through the key\'s live check', async () => {
    const store = new MemoryCallbackStore();
    await enqueueCallback(store);
    const clock = manualInterval();
    const frames: McpDoorNoticeFrame[] = [];
    let allowed = false;
    const notices = createMcpDoorNotices({
      callbackStore: store,
      principalOf: async () => ({ principal_id: TOKEN_ID, authorizeCallback: () => allowed }),
      scheduleInterval: clock.schedule,
    });
    const stream = notices.openLegacy({ token: KEY, send: (frame) => { frames.push(frame); } });
    await until('the poll', () => clock.scheduled() === 1);
    await settle();
    // Refused now: the row stays deliverable for when authority returns.
    expect(frames).toEqual([]);

    allowed = true;
    clock.tick();
    await until('the callback', () => frames.length === 1);
    expect(frames[0]).toMatchObject({
      jsonrpc: '2.0',
      method: MCP_RECIPE_CALLBACK_NOTIFICATION_METHOD,
      params: { callback_ref: 'mcpcb_12345678', topic: 'mail.action-required', query_tool: TOOL },
    });
    clock.tick();
    await settle();
    expect(frames).toHaveLength(1);
    stream.close();
    expect(clock.scheduled()).toBe(0);
  });

  it('a stream that closes in the middle of a poll does not use up a callback: the next stream gets it', async () => {
    const store = new MemoryCallbackStore();
    await enqueueCallback(store);
    // The first stream's poll waits on the listing until the stream has closed.
    let release!: () => void;
    const held = new Promise<void>((done) => { release = done; });
    let listed = false;
    const slow: Pick<SharedStore, 'read' | 'list' | 'compareAndSet'> = {
      list: async (prefix) => { listed = true; await held; return store.list(prefix); },
      read: (key) => store.read(key),
      compareAndSet: (key, expected, value, options) => store.compareAndSet(key, expected, value, options),
    };
    const principalOf = async () => ({ principal_id: TOKEN_ID, authorizeCallback: () => true });
    const gone: McpDoorNoticeFrame[] = [];
    const first = createMcpDoorNotices({ callbackStore: slow, principalOf, scheduleInterval: manualInterval().schedule })
      .openLegacy({ token: KEY, send: (frame) => { gone.push(frame); } });
    await until('the first poll to start', () => listed);
    first.close();
    release();
    await settle();
    expect(gone).toEqual([]);

    const frames: McpDoorNoticeFrame[] = [];
    const second = createMcpDoorNotices({ callbackStore: store, principalOf, scheduleInterval: manualInterval().schedule })
      .openLegacy({ token: KEY, send: (frame) => { frames.push(frame); } });
    await until('the callback on the next stream', () => frames.length === 1);
    second.close();
  });

  it('a key with no callback check (an owner key) gets action notices and no callbacks', async () => {
    const store = new MemoryCallbackStore();
    await enqueueCallback(store);
    const clock = manualInterval();
    const events = actionEvents();
    const frames: McpDoorNoticeFrame[] = [];
    const notices = createMcpDoorNotices({
      actionStore: events,
      callbackStore: store,
      principalOf: async () => ({ principal_id: TOKEN_ID }),
      scheduleInterval: clock.schedule,
    });
    const stream = notices.openLegacy({ token: KEY, send: (frame) => { frames.push(frame); } });
    await until('the subscription', () => events.listening() === 1);
    expect(clock.scheduled()).toBe(0);
    events.emit({ kind: 'updated', record: action({ status: 'completed', revision: 2 }) });
    await until('the action notice', () => frames.length === 1);
    expect(frames.map((frame) => frame.method)).toEqual([MCP_ACTION_NOTIFICATION_METHOD]);
    stream.close();
  });
});

/** ⛔⛔ D-411 — A NOTICE SENT WHILE NO STREAM WAS OPEN WAS LOST. The action store's
 *  events reach only the streams open at that moment, so a client that came back
 *  after a drop or a server restart never heard what moved in the gap. A stream
 *  now carries event ids, and one that comes back with `Last-Event-ID` is told,
 *  from the durable store, each action of its key that moved since. */
describe('D-411 — a stream that comes back is told what moved while it was away', () => {
  const T0 = NOW;
  type Sent = { frame: McpDoorNoticeFrame; id: string | undefined };
  const told = (sent: Sent[]) => sent.map(({ frame, id }) => [frame.params.action_ref, frame.params.status, id]);

  it('ids name a point in time or one notice, and only this door\'s are read back', () => {
    expect(mcpDoorNoticeCursor(T0)).toBe(`r1.${T0}`);
    expect(mcpDoorNoticeCursor(T0, { revision: 3, action_ref: 'mcpact_x' })).toBe(`r1.${T0}.3.mcpact_x`);
    expect(readMcpDoorNoticeCursor(`r1.${T0}`)).toEqual({ ms: T0 });
    expect(readMcpDoorNoticeCursor(`r1.${T0}.3.mcpact_x`)).toEqual({ ms: T0, revision: 3, action_ref: 'mcpact_x' });
    for (const other of [undefined, '', '42', 'r2.1', `r1.${T0}.x.y`, `r1.${T0}.3.a b`, `r1.${'9'.repeat(20)}`]) {
      expect(readMcpDoorNoticeCursor(other), String(other)).toBeNull();
    }
  });

  it("tells each of its key's actions that moved since, once, at its current state, oldest first, with ids", async () => {
    const events = actionEvents();
    events.owned.push(
      action({ action_ref: 'mcpact_done', status: 'completed', revision: 3, updated_at: T0 + 20 }),
      // Moved before the client last heard: it was told then.
      action({ action_ref: 'mcpact_old', status: 'completed', revision: 2, updated_at: T0 - 1 }),
      // Made in the gap and not moved since: its own answer told it.
      action({ action_ref: 'mcpact_new', revision: 1, updated_at: T0 + 30 }),
      action({ action_ref: 'mcpact_run', status: 'running', revision: 2, updated_at: T0 + 10 }),
      action({ action_ref: 'mcpact_theirs', principal_id: 'tok-other', status: 'completed', revision: 2, updated_at: T0 + 5 }),
    );
    const sent: Sent[] = [];
    const notices = createMcpDoorNotices({
      actionStore: events, principalOf: async () => ({ principal_id: TOKEN_ID }), now: () => T0 + 100,
    });
    const stream = notices.openLegacy({
      token: KEY, lastEventId: mcpDoorNoticeCursor(T0), send: (frame, id) => { sent.push({ frame, id }); },
    });
    expect(stream.cursor).toBe(mcpDoorNoticeCursor(T0 + 100));
    await until('the catch-up', () => sent.length === 2);
    await settle();
    expect(told(sent)).toEqual([
      ['mcpact_run', 'running', `r1.${T0 + 10}.2.mcpact_run`],
      ['mcpact_done', 'completed', `r1.${T0 + 20}.3.mcpact_done`],
    ]);
    expect(sent[1]!.frame).toMatchObject({ method: MCP_ACTION_NOTIFICATION_METHOD, params: { query_tool: MCP_ACTION_STATUS_TOOL_NAME } });
    expect(sent[1]!.frame.params).not.toHaveProperty('result');
    stream.close();
  });

  it('does not repeat the notice the client heard last, and tells it again once it moved further', async () => {
    const events = actionEvents();
    events.owned.push(action({ action_ref: 'mcpact_x', status: 'completed', revision: 3, updated_at: T0 + 20 }));
    const open = async (lastEventId: string) => {
      const sent: Sent[] = [];
      const stream = createMcpDoorNotices({ actionStore: events, principalOf: async () => ({ principal_id: TOKEN_ID }) })
        .openLegacy({ token: KEY, lastEventId, send: (frame, id) => { sent.push({ frame, id }); } });
      await until('the subscription', () => events.listening() === 1);
      await settle();
      stream.close();
      return sent;
    };
    expect(await open(mcpDoorNoticeCursor(T0 + 20, { revision: 3, action_ref: 'mcpact_x' }))).toEqual([]);
    expect(told(await open(mcpDoorNoticeCursor(T0 + 10, { revision: 2, action_ref: 'mcpact_x' }))))
      .toEqual([['mcpact_x', 'completed', `r1.${T0 + 20}.3.mcpact_x`]]);
  });

  it('a move while it catches up waits and follows, and is not told twice', async () => {
    const events = actionEvents();
    events.owned.push(action({ action_ref: 'mcpact_x', status: 'completed', revision: 3, updated_at: T0 + 20 }));
    const release = events.holdReads();
    const sent: Sent[] = [];
    const stream = createMcpDoorNotices({ actionStore: events, principalOf: async () => ({ principal_id: TOKEN_ID }) })
      .openLegacy({ token: KEY, lastEventId: mcpDoorNoticeCursor(T0), send: (frame, id) => { sent.push({ frame, id }); } });
    await until('the subscription', () => events.listening() === 1);
    events.emit({ kind: 'updated', record: action({ action_ref: 'mcpact_x', status: 'completed', revision: 3, updated_at: T0 + 20 }) });
    events.emit({ kind: 'updated', record: action({ action_ref: 'mcpact_y', status: 'running', revision: 2, updated_at: T0 + 40 }) });
    await settle();
    expect(sent).toEqual([]);
    release();
    await until('both', () => sent.length === 2);
    await settle();
    expect(told(sent)).toEqual([
      ['mcpact_x', 'completed', `r1.${T0 + 20}.3.mcpact_x`],
      ['mcpact_y', 'running', `r1.${T0 + 40}.2.mcpact_y`],
    ]);
    stream.close();
  });

  it('a stream with no id of this door\'s is told only what moved while it opened, and live moves carry ids', async () => {
    const events = actionEvents();
    events.owned.push(
      action({ action_ref: 'mcpact_before', status: 'completed', revision: 2, updated_at: T0 - 5 }),
      action({ action_ref: 'mcpact_while', status: 'completed', revision: 2, updated_at: T0 }),
    );
    const sent: Sent[] = [];
    const stream = createMcpDoorNotices({
      actionStore: events, principalOf: async () => ({ principal_id: TOKEN_ID }), now: () => T0,
    }).openLegacy({ token: KEY, lastEventId: 'another-servers-id', send: (frame, id) => { sent.push({ frame, id }); } });
    await until('the subscription', () => events.listening() === 1);
    await until('the one that moved while it opened', () => sent.length === 1);
    events.emit({ kind: 'updated', record: action({ action_ref: 'mcpact_live', status: 'running', revision: 2, updated_at: T0 + 7 }) });
    await until('the live one', () => sent.length === 2);
    expect(told(sent)).toEqual([
      ['mcpact_while', 'completed', `r1.${T0}.2.mcpact_while`],
      ['mcpact_live', 'running', `r1.${T0 + 7}.2.mcpact_live`],
    ]);
    stream.close();
  });

  it('a key that no longer authenticates when it comes back is told nothing', async () => {
    const events = actionEvents();
    events.owned.push(action({ status: 'completed', revision: 2, updated_at: T0 + 20 }));
    let principal: McpDoorNoticePrincipal | null = { principal_id: TOKEN_ID };
    const sent: Sent[] = [];
    const release = events.holdReads();
    const stream = createMcpDoorNotices({ actionStore: events, principalOf: async () => principal })
      .openLegacy({ token: KEY, lastEventId: mcpDoorNoticeCursor(T0), send: (frame, id) => { sent.push({ frame, id }); } });
    await until('the subscription', () => events.listening() === 1);
    principal = null; // revoked while the stream catches up
    release();
    await settle();
    await settle();
    expect(sent).toEqual([]);
    stream.close();
  });

  it('a stream that closes while it catches up starts no callback watcher', async () => {
    const events = actionEvents();
    const clock = manualInterval();
    const release = events.holdReads();
    const stream = createMcpDoorNotices({
      actionStore: events,
      callbackStore: new MemoryCallbackStore(),
      principalOf: async () => ({ principal_id: TOKEN_ID, authorizeCallback: () => true }),
      scheduleInterval: clock.schedule,
    }).openLegacy({ token: KEY, lastEventId: mcpDoorNoticeCursor(T0), send: () => undefined });
    await until('the subscription', () => events.listening() === 1);
    stream.close();
    release();
    await settle();
    expect(clock.scheduled()).toBe(0);
    expect(events.listening()).toBe(0);
  });
});
