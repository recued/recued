import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RpcError } from '@recued/contracts';
import type { WarehouseEvent, WarehouseEventBus } from '@recued/warehouse-events';

import {
  composeEventTriggers,
  type ComposeEventTriggersInput,
} from '../composition/bin/wire-event-triggers.js';
import { handleExecute } from '../execute-handler.js';
import { FILES_TOLD_TOGETHER_MS } from '../triggers/dispatcher.js';
import { createEventTriggersStore, type EventTriggersStore } from '../triggers/store.js';
import { createInstanceStore } from '../collections/instance-store.js';
import { watchedFileRecordId } from '../collections/file/watched-folder-collection.js';

vi.mock('../execute-handler.js', () => ({
  handleExecute: vi.fn(),
}));

type Subscription = {
  pattern: string;
  handler: (event: WarehouseEvent) => void;
};

const okResult = {
  recipe_id: 'r1',
  recipe_hash: 'hash',
  success: true,
  output: { sidebar: [] },
  errors: [],
  steps: [],
  duration_ms: 1,
  validation_issues: [],
};

const makeBus = (handlers: Subscription[]): WarehouseEventBus => ({
  subscribe: vi.fn((pattern: string, handler: (event: WarehouseEvent) => void) => {
    handlers.push({ pattern, handler });
    return () => {};
  }),
} as unknown as WarehouseEventBus);

const makeEvent = (overrides: Partial<WarehouseEvent> = {}): WarehouseEvent => ({
  platform: 'webhook',
  slug: 'work',
  entity_type: 'message',
  event_kind: 'created',
  record_id: 'm1',
  at: 123,
  ...overrides,
});

const seedTrigger = (
  store: EventTriggersStore,
  patch: {
    trigger_id?: string;
    recipe_id?: string;
    pattern?: string;
    dish_id?: string | null;
    fills?: string;
  } = {},
) => store.create({
  trigger_id: patch.trigger_id ?? 't-1',
  recipe_id: patch.recipe_id ?? 'r1',
  publisher_id: 'p',
  pattern: patch.pattern ?? 'data.webhook.**',
  enabled: true,
  dish_id: patch.dish_id ?? null,
  created_at: 1,
  ...(patch.fills !== undefined ? { fills: patch.fills } : {}),
});

describe('composeEventTriggers', () => {
  let db: Database.Database;
  let store: EventTriggersStore;
  let handlers: Subscription[];
  let warehouseBus: WarehouseEventBus;
  let eventBus: { emit: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    db = new Database(':memory:');
    store = createEventTriggersStore(db);
    handlers = [];
    warehouseBus = makeBus(handlers);
    eventBus = { emit: vi.fn() };
    vi.mocked(handleExecute).mockReset();
    vi.mocked(handleExecute).mockResolvedValue(okResult as never);
  });

  afterEach(() => {
    db.close();
  });

  const compose = (overrides: Partial<ComposeEventTriggersInput> = {}) =>
    composeEventTriggers({
      db,
      warehouseBus,
      // The G6 boot reconcile reads `recipeStore.listStored()` (a
      // REQUIRED ExecuteHandlerDeps field in production); everything
      // else this harness exercises goes through the mocked
      // `handleExecute`.
      executeDeps: { recipeStore: { listStored: () => [] } } as never,
      auditLog: undefined,
      eventBus: eventBus as unknown as ComposeEventTriggersInput['eventBus'],
      localManifestStore: undefined,
      ...overrides,
    });

  it('returns undefined when db is unavailable', () => {
    expect(compose({ db: undefined })).toBeUndefined();
    expect(warehouseBus.subscribe).not.toHaveBeenCalled();
  });

  it('subscribes enabled trigger patterns from the real store on compose', () => {
    seedTrigger(store, { pattern: 'mail.**' });

    compose();

    expect(warehouseBus.subscribe).toHaveBeenCalledWith('mail.**', expect.any(Function));
  });

  it('dispatches matching events through handleExecute with reactive execution metadata', async () => {
    seedTrigger(store, {});
    const bundle = compose()!;

    handlers[0]!.handler(makeEvent());
    await bundle.dispatcher.drained();

    expect(handleExecute).toHaveBeenCalledTimes(1);
    const [, request] = vi.mocked(handleExecute).mock.calls[0]!;
    expect(request).toMatchObject({
      recipe_id: 'r1',
      trigger_source: 'event_trigger',
      execution_source: {
        channel: 'reactive',
        actor: 'system',
        source_recipe: 'r1',
        event_kind: 'data.webhook.work.message.created',
        // D-341 slice B1 — which trigger fired, for that trigger's own pre-approval.
        trigger_id: 't-1',
      },
      context: {
        event: {
          topic: ['data', 'webhook', 'work', 'message', 'created'],
          kind: 'created',
          payload: {
            record_id: 'm1',
            at: 123,
            platform: 'webhook',
            slug: 'work',
            entity_type: 'message',
          },
          trigger_id: 't-1',
        },
      },
    });
    expect(request.execution_source).not.toHaveProperty('contract_id');
    expect(request).not.toHaveProperty('config');
  });

  it('D-215 amendment — a subscriber under the read contract the owner chose always dispatches with its snapshot', async () => {
    // A contract_id with no snapshot is the outage D-215 removed. The one contract a
    // background producer may stamp is this owner-selected read contract, and only
    // with the snapshot that limits the run to it.
    seedTrigger(store, {}); store.update('t-1', { read_contract_id: 'work-contract' });
    const grants = { isVerbOpGranted: () => true, isCollectionReadGranted: () => true, isTopicReadGranted: () => true };
    const bundle = compose({ executeDeps: { recipeStore: { listStored: () => [] }, executorConfig: { manifests: { slugs: () => ['work-entity-get'] } },
      situationAccess: { context: () => ({ owner: false, spheres: ['professional'], grants }) } } as never })!;
    handlers[0]!.handler(makeEvent());
    await bundle.dispatcher.drained();
    const [, request] = vi.mocked(handleExecute).mock.calls[0]!;
    expect(request.execution_source).toMatchObject({ channel: 'reactive', actor: 'system', contract_id: 'work-contract' });
    expect(request.contract_snapshot).toMatchObject({ contract_id: 'work-contract', read_spheres: ['professional'] });
  });

  it('D-215 amendment — without the reads to build that snapshot, the subscriber does not run', async () => {
    seedTrigger(store, {}); store.update('t-1', { read_contract_id: 'work-contract' });
    const bundle = compose()!;
    handlers[0]!.handler(makeEvent());
    await bundle.dispatcher.drained();
    expect(handleExecute).not.toHaveBeenCalled();
  });

  it('D-318 step 5 — the conversation’s mail in another mailbox starts no recipe; that mailbox’s own does', async () => {
    seedTrigger(store, { pattern: 'data.mail.**' });
    const bundle = compose({ isChatConversationRecord: (_slug, record_id) => record_id === 'answer-1' })!;

    handlers[0]!.handler(makeEvent({ platform: 'mail', slug: 'me', record_id: 'answer-1' }));
    handlers[0]!.handler(makeEvent({ platform: 'mail', slug: 'me', record_id: 'own-1' }));
    await bundle.dispatcher.drained();

    expect(handleExecute).toHaveBeenCalledTimes(1);
    expect(vi.mocked(handleExecute).mock.calls[0]![1]).toMatchObject({
      context: { event: { payload: { record_id: 'own-1' } } },
    });
  });

  it('stores safe copy for an internal permission invariant and logs the diagnostic', async () => {
    const internal =
      "D-153 P2.C gateRecipeAgainstPolicy: a source carrying a contract_id (actor 'system') requires a ContractSnapshot — the producer must resolve it before dispatch.";
    vi.mocked(handleExecute).mockRejectedValueOnce(new Error(internal));
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    seedTrigger(store);
    const bundle = compose()!;

    try {
      handlers[0]!.handler(makeEvent());
      await bundle.dispatcher.drained();

      expect(store.get('t-1')?.last_error).toBe(
        'Recued stopped this automation because the required permissions could not be verified. The blocked action was not run.',
      );
      expect(errorLog).toHaveBeenCalledWith(expect.stringContaining(internal));
    } finally {
      errorLog.mockRestore();
    }
  });

  it('treats trigger-gate skips as non-errors and keeps the trigger enabled', async () => {
    vi.mocked(handleExecute).mockResolvedValueOnce({
      ...okResult,
      success: false,
      trigger_skipped: true,
      errors: [{ message: 'skip' }],
    } as never);
    seedTrigger(store);
    const bundle = compose()!;

    handlers[0]!.handler(makeEvent());
    await bundle.dispatcher.drained();

    expect(store.get('t-1')).toMatchObject({
      enabled: true,
      last_error: null,
    });
  });

  it('stores the first execution error message on failure', async () => {
    // ⛔ D-268 — THE CODE DECIDES WHETHER THE TRIGGER SURVIVES THIS FAILURE. An
    // error with no code is UNCLASSIFIED and disarms at the first occurrence
    // (fail closed: nobody has decided whether waiting would help), so a
    // code-less fixture would stop testing `last_error` and start testing the
    // breaker. The subject here is the stored message; the code keeps it that.
    vi.mocked(handleExecute).mockResolvedValueOnce({
      ...okResult,
      success: false,
      errors: [{ message: 'boom', code: 'NETWORK_ERROR' }],
      steps: [],
      duration_ms: 0,
    } as never);
    seedTrigger(store);
    const bundle = compose()!;

    handlers[0]!.handler(makeEvent());
    await bundle.dispatcher.drained();

    expect(store.get('t-1')).toMatchObject({
      enabled: true,
      last_error: 'boom',
    });
  });

  it('emits reactive_fire for successful, skipped, and failed dispatches', async () => {
    vi.mocked(handleExecute)
      .mockResolvedValueOnce(okResult as never)
      .mockResolvedValueOnce({
        ...okResult,
        success: false,
        trigger_skipped: true,
        errors: [{ message: 'skip' }],
      } as never)
      .mockResolvedValueOnce({
        ...okResult,
        success: false,
        // D-268 — as above: an uncoded failure disarms, and the disarm emits its
        // own `automation_rule_changed`, which would make this a 4-emit test
        // about the breaker rather than a 3-emit test about `reactive_fire`.
        errors: [{ message: 'boom', code: 'NETWORK_ERROR' }],
      } as never);
    seedTrigger(store);
    const bundle = compose()!;

    handlers[0]!.handler(makeEvent({ record_id: 'm1' }));
    handlers[0]!.handler(makeEvent({ record_id: 'm2' }));
    handlers[0]!.handler(makeEvent({ record_id: 'm3' }));
    await bundle.dispatcher.drained();

    expect(eventBus.emit).toHaveBeenCalledTimes(3);
    expect(eventBus.emit).toHaveBeenNthCalledWith(1, {
      kind: 'reactive_fire',
      recipe_id: 'r1',
    });
    expect(eventBus.emit).toHaveBeenNthCalledWith(2, {
      kind: 'reactive_fire',
      recipe_id: 'r1',
    });
    expect(eventBus.emit).toHaveBeenNthCalledWith(3, {
      kind: 'reactive_fire',
      recipe_id: 'r1',
    });
  });

  it('D-268 — an UNCODED failure disarms the trigger and announces it', async () => {
    // The behaviour the two fixtures above were re-coded to stop exercising,
    // pinned here at the composition that actually attaches the code. A raw
    // failure carrying none is unclassified, so it stops at once rather than
    // running to the 24h cap.
    vi.mocked(handleExecute).mockResolvedValueOnce({
      ...okResult, success: false, errors: [{ message: 'boom' }],
    } as never);
    seedTrigger(store);
    const bundle = compose()!;

    handlers[0]!.handler(makeEvent());
    await bundle.dispatcher.drained();

    expect(store.get('t-1')).toMatchObject({ enabled: false, last_error: 'boom' });
    expect(eventBus.emit).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'automation_rule_changed' }),
    );
  });

  it('D-268 amendment 5 — a run that was stopped leaves its trigger on, also where it is in doubt what it did', async () => {
    // The step's own error comes first, and need not have a code.
    vi.mocked(handleExecute).mockResolvedValueOnce({ ...okResult, success: false, run_terminated: 'killed',
      errors: [{ message: 'Killed.' }, { code: 'ACTION_DELIVERY_UNCERTAIN', message: 'Check first.' }] } as never);
    seedTrigger(store);
    const bundle = compose()!;

    handlers[0]!.handler(makeEvent());
    await bundle.dispatcher.drained();

    expect(store.get('t-1')).toMatchObject({ enabled: true, last_error: null, last_fired_at: expect.any(Number) });
  });

  it('returns trigger deps carrying the live store, dispatcher, and event bus', () => {
    const bundle = compose()!;

    expect(bundle.triggersDeps.store).toBeDefined();
    expect(bundle.triggersDeps.dispatcher).toBe(bundle.dispatcher);
    expect(bundle.triggersDeps.eventBus).toBe(eventBus);
  });

  // ── D-179 P2 — dish-bound triggers ─────────────────────────────

  const composeWithDish = (dish: { enabled: boolean } | null) =>
    compose({
      executeDeps: {
        recipeStore: { listStored: () => [] },
        // D-319 — the reconcile at compose reads every dish; none here has
        // declared triggers to make rows for.
        dishStore: { get: () => (dish ? { dish_id: 'dsh_x', enabled: dish.enabled } : null), list: () => [] },
      } as never,
    })!;

  it('D-427 §3.5 — gives the run the file that arrived, in the setting its trigger fills in', async () => {
    const file = { platform: 'file', slug: 'bank', entity_type: 'file', record_id: 'file:local:YmFuaw:YS5jc3Y' };
    seedTrigger(store, { pattern: 'data.file.bank.file.created', fills: 'sheet' });
    seedTrigger(store, { trigger_id: 't-2', recipe_id: 'r2', pattern: 'data.file.bank.file.created' });
    const bundle = compose()!;

    for (const { handler } of handlers) handler(makeEvent(file));
    await bundle.dispatcher.drained();

    const configs = vi.mocked(handleExecute).mock.calls.map(([, request]) => [request.recipe_id, request.config]);
    expect(configs.sort()).toEqual([['r1', { sheet: file.record_id }], ['r2', undefined]]);
  });

  describe('D-427 §3.5 — a run handed a file from a connected folder', () => {
    /** A start on the folder, whose clock moves as it waits; `meanwhile` happens at each look. */
    const withFolder = () => {
      const start = 1_800_000_000_000;
      let time = start;
      const w = { meanwhile: (): void => {}, changing: false, notices: [] as Array<{ title?: string; text: string }>, fired: vi.fn(), told: vi.fn() };
      seedTrigger(store, { pattern: 'data.file.bank.file.created', fills: 'sheet' });
      const bundle = compose({
        executeDeps: { recipeStore: { listStored: () => [] }, preapprovalEnds: { told: w.told, unclear: () => false } } as never,
        folderFiles: {
          stat: async () => ({ exists: true, size_bytes: 5, modified_at_ms: w.changing ? time : start }),
          now: () => time,
          sleep: async (ms) => { time += ms; w.meanwhile(); },
        },
        onAutomationFailure: (notice) => { w.notices.push(notice); },
        onFired: w.fired,
      })!;
      const id = (name: string): string => watchedFileRecordId('bank', name);
      const tell = (event_kind: 'created' | 'deleted', name: string): void => {
        const event = makeEvent({ platform: 'file', slug: 'bank', entity_type: 'file', event_kind, at: time, record_id: id(name),
          [event_kind === 'created' ? 'record' : 'prev']: { filename: name, size: 5, mtime: 7 } });
        for (const { pattern, handler } of handlers) if (pattern.endsWith(event_kind)) handler(event);
      };
      return Object.assign(w, { bundle, id, tell, arrives: async (name: string): Promise<void> => {
        tell('created', name);
        await bundle.dispatcher.drained();
      } });
    };

    it('waits until it is whole before it looks whether the rule is still on, and says when it never was', async () => {
      const w = withFolder();
      w.changing = true;
      await w.arrives('endless.csv');
      expect(handleExecute).not.toHaveBeenCalled();
      expect(w.notices).toEqual([expect.objectContaining({ text: expect.stringMatching(/^“endless.csv” was still being written after 90 seconds/) })]);
      expect(store.get('t-1')!.enabled).toBe(true);

      w.changing = false;
      await w.arrives('whole.csv');
      expect(handleExecute).toHaveBeenCalledOnce();
      // Switched off while it waited: nothing runs.
      w.meanwhile = () => { store.update('t-1', { enabled: false }); };
      await w.arrives('later.csv');
      expect(handleExecute).toHaveBeenCalledOnce();
    });

    it('works on it under the name it was given while it waited, once', async () => {
      const w = withFolder();
      w.meanwhile = () => {
        w.meanwhile = () => {};
        w.tell('deleted', 'download.csv');
        w.tell('created', 'january.csv');
      };
      await w.arrives('download.csv');
      expect(vi.mocked(handleExecute).mock.calls.map(([, request]) => [request.config, request.context])).toEqual([[
        { sheet: w.id('january.csv') },
        { event: expect.objectContaining({ payload: expect.objectContaining({ record_id: w.id('january.csv'), record: expect.objectContaining({ filename: 'january.csv' }) }) }) },
      ]]);
      // The arrival under its new name counts as no start at all.
      expect(w.fired).toHaveBeenCalledOnce();
      expect(w.notices).toEqual([]);
    });

    it('asks each time whether the recipe can still take it, with the settings it has now', async () => {
      const w = withFolder();
      const assertStart = vi.fn();
      w.bundle.triggersDeps.unattendedSettings = { assertStart };
      await w.arrives('january.csv');
      expect(assertStart).toHaveBeenCalledWith({ recipe_id: 'r1', dish_id: null, fills: 'sheet' });
      expect(handleExecute).toHaveBeenCalledOnce();
      assertStart.mockImplementation(() => { throw new RpcError('dish_settings_missing', '"Import" cannot run on its own until "Account" is filled in.', 409); });
      await w.arrives('february.csv');
      expect(handleExecute).toHaveBeenCalledOnce();
      expect(store.get('t-1')!.enabled).toBe(false);
      expect(w.notices).toEqual([expect.objectContaining({ text: expect.stringContaining('until "Account" is filled in') })]);
    });

    it('tells the owner which was not taken in and why, those that follow in one notice, and stays on until no file could be', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const w = withFolder();
      const fails = (code: string, message: string) => vi.mocked(handleExecute).mockImplementation(async (_deps, _request, run) => {
        run?.onRunMinted?.('run-1');
        return { ...okResult, success: false, errors: [{ code, message }] } as never;
      });
      try {
        // Named as it is now, not as it was told of.
        w.meanwhile = () => { w.meanwhile = () => {}; w.tell('deleted', 'download.csv'); w.tell('created', 'january.csv'); };
        fails('BAD_INPUT', 'The dates are not written mm/dd/yyyy.');
        await w.arrives('download.csv');
        expect(w.notices).toEqual([{ title: 'r1 did not finish with a file', link_url: '#logs/run-1',
          text: '“january.csv”: The dates are not written mm/dd/yyyy. The automation keeps running.' }]);
        // Had the owner approved that run in advance, the approvals would now say nothing more of it.
        expect(w.told.mock.calls).toEqual([['run-1']]);
        expect(store.get('t-1')).toMatchObject({ enabled: true, last_error: 'The dates are not written mm/dd/yyyy.' });

        // More than would turn any other start off, the recipe's own refusals among them.
        fails('RECIPE_GUARD_TRIGGERED', 'This is not a photo.');
        for (let n = 0; n < 12; n += 1) await w.arrives(`${n}.csv`);
        expect(w.notices).toHaveLength(1);
        vi.advanceTimersByTime(2 * FILES_TOLD_TOGETHER_MS);
        expect(w.notices.slice(1)).toEqual([{ title: 'r1 did not finish with 12 files', link_url: '#logs/run-1',
          text: '“0.csv”, “1.csv”, “2.csv” and 9 more. About the first: This is not a photo. The automation keeps running.' }]);

        // What no file could get past stops it as before. What still waits then is told as the server stops.
        for (const name of ['a.csv', 'b.csv']) await w.arrives(name);
        fails('OAUTH_REVOKED', 'Sign in again.');
        await w.arrives('c.csv');
        expect(store.get('t-1')!.enabled).toBe(false);
        w.bundle.dispatcher.dispose();
        expect(w.notices.slice(2)).toEqual([expect.objectContaining({ text: '“a.csv”: This is not a photo. The automation keeps running.' }),
          expect.objectContaining({ title: 'r1 has stopped' }), expect.objectContaining({ text: '“b.csv”: This is not a photo.' })]);
      } finally { vi.useRealTimers(); }
    });

    it('tells the owner what an import left out of it, and stays on; a start that takes no file says nothing', async () => {
      const executeDeps = { recipeStore: { listStored: () => [] } } as unknown as ComposeEventTriggersInput['executeDeps'];
      seedTrigger(store, { pattern: 'data.file.bank.file.created', fills: 'sheet' });
      seedTrigger(store, { trigger_id: 't-plain' });
      const notices: unknown[] = [];
      const { dispatcher } = compose({ executeDeps, onAutomationFailure: (notice) => { notices.push(notice); } })!;
      const none = { rows: 9, not_recorded: 0, unreadable: 0, columns_missing: [] };
      for (const [name, left_out, enabled, went_through] of [
        ['january.csv', { ...none, not_recorded: 2, unreadable: 1, columns_missing: ['Date', 'Amount'] }, true, true],
        ['february.csv', { ...none, not_recorded: 1, unreadable: 3 }, false, true], ['march.csv', { ...none, not_recorded: 9, columns_missing: ['Date'] }, true, false]] as const) {
        store.update('t-1', { enabled });
        for (const id of ['t-1', 't-plain']) executeDeps.onImportShortfall!(id, name, left_out, went_through);
      }
      expect(notices).toEqual([{
        title: 'r1 did not take in all of a file',
        text: '“january.csv”: 2 of its 9 lines were not recorded. One value in it could not be read, and stayed empty. '
          + 'It has no column named “Date” or “Amount”, so those values are missing in what was recorded. The automation keeps running.',
        link_url: '#automation/r1',
      },
      // Switched off by then, or its run failed after that: it does not say that the automation keeps running.
      expect.objectContaining({ text: '“february.csv”: 1 of its 9 lines was not recorded. 3 values in it could not be read, and stayed empty.' }),
      expect.objectContaining({ text: '“march.csv”: None of its lines was recorded. It has no column named “Date”.' })]);
      expect(store.get('t-1')).toMatchObject({ enabled: true, last_error: null });
      // D-268 amendment 4 — one that fails after the owner's yes is told by the name its file had when it came.
      const ended = (id: string, filename: string, code: string, message: string, more: object = {}) => executeDeps.waitedRunEnded!.trigger!(id,
        { success: false, steps: [], errors: [{ code, message }], ...more } as never, { context: { event: { payload: { record: { filename } } } } } as never);
      await ended('t-1', 'april.csv', 'FILE_UNAVAILABLE', 'It is empty.');
      // So is one whose run the owner stopped, and one that the server's own stop left in doubt: neither says anything of a
      // start that takes no file (amendment 5). One that goes on after the restart is not told yet.
      for (const id of ['t-1', 't-plain']) await ended(id, 'stopped.csv', 'LOCAL_PROGRAM_FAILED', 'Killed.', { run_terminated: 'killed' });
      executeDeps.isDraining = () => true;
      await ended('t-1', 'goes-on.csv', 'LOCAL_PROGRAM_FAILED', 'Killed.', { run_terminated: 'killed' });
      for (const id of ['t-1', 't-plain']) await ended(id, 'may.csv', 'ACTION_DELIVERY_UNCERTAIN', 'The server restarted.', { run_terminated: 'killed' });
      dispatcher.dispose();
      expect(notices.slice(3)).toEqual([
        expect.objectContaining({ title: 'r1 did not finish with a file', text: '“april.csv”: It is empty. The automation keeps running.' }),
        expect.objectContaining({ title: 'r1 did not finish with 2 files',
          text: '“stopped.csv”, “may.csv”. About the first: The run was stopped before it finished. The automation keeps running.' })]);
      for (const [id, last_error] of [['t-1', 'It is empty.'], ['t-plain', null]] as const) expect(store.get(id)).toMatchObject({ enabled: true, last_error });
    });
  });

  it('threads the trigger dish_id onto the handleExecute request (overlay resolves inside)', async () => {
    seedTrigger(store, { dish_id: 'dsh_x' });
    const bundle = composeWithDish({ enabled: true });

    handlers[0]!.handler(makeEvent());
    await bundle.dispatcher.drained();

    expect(handleExecute).toHaveBeenCalledTimes(1);
    const [, request] = vi.mocked(handleExecute).mock.calls[0]!;
    expect(request).toMatchObject({ dish_id: 'dsh_x' });
    expect(request).not.toHaveProperty('config');
  });

  it('SKIPS the fire silently when the bound dish is disabled (trigger stays armed, no error)', async () => {
    seedTrigger(store, { dish_id: 'dsh_x' });
    const bundle = composeWithDish({ enabled: false });

    handlers[0]!.handler(makeEvent());
    await bundle.dispatcher.drained();

    expect(handleExecute).not.toHaveBeenCalled();
    const row = store.get('t-1')!;
    expect(row.enabled).toBe(true);
    expect(row.last_error).toBeNull();
  });

  it('SKIPS the fire silently when the bound dish no longer exists', async () => {
    seedTrigger(store, { dish_id: 'dsh_x' });
    const bundle = composeWithDish(null);

    handlers[0]!.handler(makeEvent());
    await bundle.dispatcher.drained();

    expect(handleExecute).not.toHaveBeenCalled();
    expect(store.get('t-1')!.enabled).toBe(true);
  });

  it('dispatches dishless when no dish store is wired (best-effort degradation)', async () => {
    seedTrigger(store, { dish_id: 'dsh_x' });
    const bundle = compose()!; // executeDeps without dishStore

    handlers[0]!.handler(makeEvent());
    await bundle.dispatcher.drained();

    expect(handleExecute).toHaveBeenCalledTimes(1);
    const [, request] = vi.mocked(handleExecute).mock.calls[0]!;
    expect(request).toMatchObject({ dish_id: 'dsh_x' });
  });

  it('⛔ a new mailbox\'s triggers fire once its backfill completes — no restart', async () => {
    // Production shape: the mail collection flips the flag through ITS OWN
    // instance store; the trigger composition reads through another one over
    // the same table. The lookup used to cache the drain's `false`, and
    // nothing ever invalidated it, so these triggers stayed silent until the
    // next boot built a fresh lookup.
    const collectionSide = createInstanceStore({ db });
    collectionSide.upsert({
      platform: 'mail', slug: 'work', adapter_type: 'gmail', config: {}, caps: {} as never,
      auth_state: 'healthy', last_synced_at: null,
    });
    seedTrigger(store, { pattern: 'data.mail.work.message.created' });
    const bundle = compose()!;
    const mailEvent = (record_id: string) => makeEvent({ platform: 'mail', slug: 'work', record_id });

    handlers[0]!.handler(mailEvent('during-drain'));
    await bundle.dispatcher.drained();
    expect(handleExecute).not.toHaveBeenCalled();

    collectionSide.markBackfillComplete('mail', 'work');
    handlers[0]!.handler(mailEvent('after-drain'));
    await bundle.dispatcher.drained();
    expect(handleExecute).toHaveBeenCalledTimes(1);
    expect(vi.mocked(handleExecute).mock.calls[0]![1]).toMatchObject({
      context: { event: { payload: { record_id: 'after-drain' } } },
    });
  });

  describe('D-315 §6.4 — the fire names its run, whatever became of it', () => {
    const run = async (result: Record<string, unknown>): Promise<Record<string, unknown>[]> => {
      const activities: Record<string, unknown>[] = [];
      vi.mocked(handleExecute).mockImplementationOnce(async (_deps, _request, internal) => {
        internal?.onRunMinted?.('run-9');
        return { ...okResult, ...result } as never;
      });
      seedTrigger(store);
      const bundle = compose({
        auditLog: { logActivity: async (entry: Record<string, unknown>) => { activities.push(entry); } } as never,
      })!;
      handlers[0]!.handler(makeEvent());
      await bundle.dispatcher.drained();
      return activities.filter((a) => a.action === 'trigger_fired');
    };

    it('a clean run', async () => {
      expect(await run({})).toMatchObject([{ target: 't-1|m1', detail: 'completed', run_id: 'run-9', recipe_id: 'r1' }]);
    });

    it('a failed run', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      expect(await run({ success: false, errors: [{ message: 'boom', code: 'NETWORK_ERROR' }] }))
        .toMatchObject([{ detail: 'failed', run_id: 'run-9' }]);
    });

    it('a run held for approval', async () => {
      expect(await run({ success: false, awaiting_approval: true })).toMatchObject([{ detail: 'held', run_id: 'run-9' }]);
    });
  });
});
