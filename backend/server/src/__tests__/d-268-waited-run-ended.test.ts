/** D-268 amendment 4 (2026-12-29) — a run that an automation started, and that had waited for the owner's yes or for a peer,
 *  ends. It counts like a run that never waited, by the same rules for a schedule, a recipe's own timer and an event's start.
 *  The way from the question to these books, on a composed server: `d-268-after-a-yes-live.test.ts`. */
import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import type { NotificationMessage } from '@recued/notification';
import { createWarehouseEventBus } from '@recued/warehouse-events';

import { createCircuitBreakerStore, createServerAutoRunScheduler } from '../auto-run-scheduler.js';
import { automationThatStarted, firstErrorOf, runWasStopped, waitedRunHasEnded } from '../automation-failure-reporter.js';
import { createScheduleStore } from '../schedule-store.js';
import { createScheduler } from '../scheduler.js';
import { createEventTriggerDispatcher } from '../triggers/dispatcher.js';
import { createEventTriggersStore } from '../triggers/store.js';
import { stampExecuteResponseAuditRun, type ExecuteResponse } from '../types.js';

const NOW = Date.parse('2027-01-05T09:00:00Z');
type Tell = (notice: NotificationMessage) => void;
/** Called when an open page is told to read its automations again. */
type Hear = () => void;
interface Starter {
  readonly ended: (result: ExecuteResponse, id?: string, request?: object) => void | Promise<void>;
  /** Starts a run of its own, which never waits, and ends once `run` has. */
  readonly fires: (run: () => Promise<ExecuteResponse>) => Promise<unknown>;
  /** Whether it is on, its failures in a row where it keeps them for the app, and the error its page shows. */
  readonly books: () => { on: boolean; failures?: number; error: string | null };
  /** Whether its page can say that Recued stopped it, and over what. */
  readonly saysWhy: () => boolean;
  readonly ownerSwitches: (on: boolean) => void | Promise<void>;
  readonly serverStops: () => void | Promise<void>;
}

const aSchedule = (tell: Tell, hear: Hear, row: Record<string, unknown> = {}) => {
  const store = createScheduleStore(new Database(':memory:'));
  store.set({ schedule_id: 'u', recipe_id: 'r', cron_expression: '* * * * *', enabled: true, created_at: 1, last_run_at: 1,
    next_run_at: NOW + 1, last_status: 'skipped', last_error: null, held_run_id: 'run-1', ...row } as never);
  let run: () => Promise<ExecuteResponse>;
  const scheduler = createScheduler({ store, now: () => NOW, onAutomationFailure: tell, execute: () => run(),
    executeDeps: { recipeStore: { get: () => null }, eventBus: { emit: hear } } as never });
  return {
    store,
    ended: (result: ExecuteResponse, id = 'u', request: object = { recipe_id: 'r' }) => scheduler.waitedRunEnded!(id, result, request),
    // It last ran long ago: a schedule runs once a minute.
    fires: (own: typeof run) => { run = own; store.updateRun('u', { next_run_at: NOW, last_run_at: 1 }); return scheduler.tick(); },
    books: () => { const { enabled, consecutive_failures: failures = 0, last_error: error } = store.get('u')!; return { on: enabled, failures, error }; },
    saysWhy: () => !store.get('u')!.enabled && store.get('u')!.consecutive_failures! > 0,
    // As the owner's own switch writes it (`schedule-handler.ts`).
    ownerSwitches: (enabled: boolean) => store.updateRun('u', { enabled, consecutive_failures: 0 }),
    serverStops: () => scheduler.stop(),
  };
};

const starters: Record<string, (tell: Tell, hear: Hear) => Promise<Starter>> = {
  schedule: async (tell, hear) => aSchedule(tell, hear),
  'recipe’s own timer': async (tell, hear) => {
    const circuitStore = createCircuitBreakerStore(new Database(':memory:'));
    const dish = { dish_id: 'u', recipe_id: 'r', enabled: true };
    const recipe = { recipe_id: 'r', version: 1, auto_run: { interval_ms: 60_000 }, steps: [] };
    let run: () => Promise<ExecuteResponse>;
    const scheduler = createServerAutoRunScheduler({
      recipeStore: { get: () => null, listStored: () => [{ recipe_id: 'r', recipe_json: JSON.stringify(recipe) }] } as never,
      dishStore: { get: (id: string) => (id === 'u' ? dish : null), listByRecipe: () => [dish] } as never,
      circuitStore, now: () => NOW, onAutomationFailure: tell, onFired: hear, execute: () => run(),
    });
    await scheduler.refreshRoster();
    return {
      ended: (result, id = 'u') => scheduler.waitedRunEnded!(id, result),
      fires: (own) => { run = own; scheduler.roster.get('u')!.next_run_at = NOW; return scheduler.tick(); },
      saysWhy: () => scheduler.roster.get('u')!.consecutive_failures > 0 && circuitStore.get('u')?.last_failure_reason === 'No answer.',
      // What the row keeps is what a restart reads.
      books: () => {
        const row = circuitStore.get('u');
        return { on: dish.enabled && row?.auto_disabled !== true, failures: row?.consecutive_failures ?? 0, error: row?.last_failure_reason ?? null };
      },
      ownerSwitches: async (on) => { dish.enabled = on; scheduler.resetCircuit('u'); await scheduler.refreshRoster(); },
      serverStops: () => scheduler.stop(),
    };
  },
  'start on an event': async (tell, hear) => {
    const store = createEventTriggersStore(new Database(':memory:'));
    store.create({ trigger_id: 'u', recipe_id: 'r', publisher_id: 'local', pattern: 'data.email.work.message.created', enabled: true, created_at: 1 } as never);
    const bus = createWarehouseEventBus();
    let run: () => Promise<ExecuteResponse>;
    // A failure is thrown with its code, as `wire-event-triggers.ts` hands it on.
    const runRecipe = async () => { const result = await run(); if (!result.success) throw Object.assign(new Error('Later.'), firstErrorOf(result), { run_id: 'run-2' }); };
    const dispatcher = createEventTriggerDispatcher({ store, bus, runtime: { runRecipe }, now: () => NOW,
      autoDisableAfterErrors24h: 5, onAutomationFailure: tell, eventBus: { emit: hear } } as never);
    dispatcher.rebuild();
    return {
      ended: (result, id = 'u', request: object = { recipe_id: 'r' }) => dispatcher.waitedRunEnded(id, result, request),
      fires: (own) => {
        run = own;
        bus.emit({ platform: 'email', slug: 'work', entity_type: 'message', event_kind: 'created', record_id: 'm', at: NOW, record: {} } as never);
        return dispatcher.drained();
      },
      saysWhy: () => store.get('u')!.last_error === 'No answer.',
      books: () => { const { enabled: on, last_error: error } = store.get('u')!; return { on, error }; },
      ownerSwitches: (enabled) => { store.update('u', { enabled }); dispatcher.rebuild(); },
      serverStops: () => dispatcher.dispose(),
    };
  },
};

const outcome = (result: object, run_id = 'run-1') =>
  stampExecuteResponseAuditRun({ success: true, steps: [], errors: [], ...result } as unknown as ExecuteResponse, run_id);
const done = outcome({});
const failed = (code: string, more: object = {}) => outcome({ success: false, errors: [{ code, message: 'No answer.' }], ...more });
/** Stopped: as most runs are, as a program of theirs ended, and in doubt what it did. */
const stopped = [outcome({ success: false, run_terminated: 'killed' }),
  outcome({ success: false, run_terminated: 'killed', errors: [{ code: 'LOCAL_PROGRAM_FAILED', message: 'Killed.' }] })];
const inDoubt = outcome({ success: false, run_terminated: 'killed', errors: [{ code: 'ACTION_DELIVERY_UNCERTAIN', message: 'It may be out.' }] });
const items = (foreach: object) => outcome({ steps: [{ id: 'a', type: 'op', skipped: false, duration_ms: 1, error: null, foreach }] });

describe.each(Object.entries(starters))('a %s, when a run of it that had waited ends', (name, start) => {
  const setUp = async (reaches: () => void = () => {}) => {
    const notices: NotificationMessage[] = [];
    const heard = vi.fn();
    const starter = await start((notice) => { notices.push(notice); reaches(); }, heard);
    const end = async (times: number, result: ExecuteResponse) => { for (let n = 0; n < times; n += 1) await starter.ended(result); };
    return { ...starter, notices, heard, end, titles: () => notices.map(({ title }) => title) };
  };

  it('⛔ tells the first failure in a row, and stops after as many as without a wait', async () => {
    const { end, titles, notices, books, heard } = await setUp();
    await end(4, failed('NETWORK_ERROR'));
    expect(heard).toHaveBeenCalledTimes(4);
    expect(notices).toEqual([expect.objectContaining({ title: 'r failed', text: 'No answer. Recued will stop this automation if it fails 5 times.' })]);
    expect(books()).toMatchObject({ on: true, error: 'No answer.' });
    await end(1, failed('NETWORK_ERROR'));
    expect(titles()).toEqual(['r failed', 'r has stopped']);
    // The owner knows now that it stopped, and its page why: what had waited beside these neither says more nor changes it.
    const stopped = books();
    expect(stopped).toMatchObject({ on: false, error: 'No answer.' });
    await end(1, failed('NETWORK_ERROR')); await end(1, done);
    expect(titles()).toHaveLength(2);
    expect(books()).toEqual(stopped);
  });

  it('counts anew after a success', async () => {
    const { end, titles, books } = await setUp();
    await end(4, failed('NETWORK_ERROR')); await end(1, done); await end(4, failed('NETWORK_ERROR'));
    expect(titles()).toEqual(['r failed', 'r failed']);
    expect(books().on).toBe(true);
  });

  it('keeps one count with the runs that never waited, one under way among them, though no notice gets through', async () => {
    const { end, fires, titles, books } = await setUp(() => { throw new Error('No notice gets through.'); });
    await fires(async () => { await end(3, failed('NETWORK_ERROR')); return failed('NETWORK_ERROR'); });
    expect([titles(), books().on]).toEqual([['r failed'], true]);
    await end(1, failed('NETWORK_ERROR'));
    expect([titles(), books().on]).toEqual([['r failed', 'r has stopped'], false]);
  });

  it.each([['fails too', failed('OAUTH_EXPIRED', { errors: [{ code: 'OAUTH_EXPIRED', message: 'Later.' }] })], ['works', done],
    ['is cut off by a restart', failed('run_killed', { run_terminated: 'killed' })]])(
    '⛔ stops at once over what no other run would get past, and says so once, though a run then under way %s', async (how, own) => {
      const { end, fires, titles, books, saysWhy, serverStops } = await setUp();
      await fires(async () => { await end(1, failed('OAUTH_REVOKED')); if (how.startsWith('is cut off')) void serverStops(); return own; });
      expect([titles(), books().on, saysWhy()]).toEqual([['r has stopped'], false, true]);
    });

  it('counts a run that was refused every item, though it completed, and one that a check of its own ended not at all', async () => {
    const { end, titles, books } = await setUp();
    await end(6, failed('RECIPE_GUARD_TRIGGERED'));
    expect(titles()).toEqual([]);
    await end(5, items({ items: 2, failed: 2 }));
    expect(titles()).toEqual(['r failed', 'r has stopped']);
    expect(books()).toMatchObject({ on: false, error: null });
  });

  it('⛔ stays on after a run that the owner stopped, whether it had waited or not, and says nothing and counts nothing', async () => {
    const { end, fires, titles, books } = await setUp();
    await end(4, failed('NETWORK_ERROR'));
    // Where it is in doubt what the run did, too.
    for (const result of [inDoubt, ...stopped]) {
      const own = vi.fn(async () => result);
      await end(1, result); await fires(own);
      expect(own).toHaveBeenCalledOnce();
    }
    expect(titles()).toEqual(['r failed']);
    // A schedule's page says how its last run ended, the others keep what last failed.
    expect({ failures: 4, ...books() }).toEqual({ on: true, failures: 4, error: name === 'schedule' ? 'The run was stopped before it finished.' : 'No answer.' });
    // It clears no count either.
    await end(1, failed('NETWORK_ERROR'));
    expect([titles(), books().on]).toEqual([['r failed', 'r has stopped'], false]);
  });

  it('tells of files that could not be saved, and stays on', async () => {
    const { end, notices, books } = await setUp();
    await end(1, items({ items: 3, failed: 1, files_unsaved: 1 }));
    expect(notices.map(({ text }) => text)).toEqual(['One file could not be saved. The run says which and why. The automation keeps running.']);
    expect(books()).toMatchObject({ on: true, error: null });
  });

  it('⛔ once the owner has switched it off, says what failed and neither counts it nor speaks of stopping', async () => {
    const { end, notices, books, ownerSwitches } = await setUp();
    // Off by the owner now, although Recued stopped it before.
    await end(1, failed('OAUTH_REVOKED'));
    await ownerSwitches(true); await ownerSwitches(false);
    notices.length = 0;
    await end(1, failed('OAUTH_REVOKED')); await end(1, items({ items: 3, failed: 1, files_unsaved: 1 }));
    expect(notices.map(({ title, text }) => `${title}. ${text}`)).toEqual(['r failed. No answer.',
      'r did not save every file. One file could not be saved. The run says which and why.']);
    // A schedule that is off with failures on its count reads as one that Recued stopped.
    expect({ failures: 0, ...books() }).toMatchObject({ on: false, failures: 0 });
  });

  it('⛔ says nothing of a run that the stopping server ended, nor of one whose automation is gone', async () => {
    const { ended, end, titles, books, serverStops } = await setUp();
    await ended(failed('NETWORK_ERROR'), 'gone');
    await serverStops();
    await end(1, inDoubt);
    expect(titles()).toEqual([]);
    expect(books()).toMatchObject({ on: true, error: null });
  });
});

it.each(['schedule', 'start on an event'])('⛔ a %s that was given something else to run meanwhile: names what failed, and counts nothing', async (kind) => {
  const notices: NotificationMessage[] = [];
  const { ended, books } = await starters[kind]!((notice) => { notices.push(notice); }, () => {});
  for (const request of [{ recipe_id: 'before' }, { recipe_id: 'r', dish_id: 'before' }]) await ended(failed('OAUTH_REVOKED'), 'u', request);
  expect(notices.map(({ title, text }) => `${title}. ${text}`)).toEqual(['before failed. No answer.', 'r failed. No answer.']);
  expect({ failures: 0, ...books() }).toMatchObject({ on: true, failures: 0 });
});

describe('a schedule’s row', () => {
  it('says how its last run went, not how one from before it ended', () => {
    const { store, ended } = aSchedule(() => {}, () => {});
    ended(outcome({ success: false, errors: [{ code: 'NETWORK_ERROR', message: 'Too late.' }] }, 'run-0'));
    expect(store.get('u')).toMatchObject({ last_status: 'skipped', last_error: null, held_run_id: 'run-1', consecutive_failures: 1 });
    ended(failed('NETWORK_ERROR'));
    expect(store.get('u')).toMatchObject({ last_status: 'error', last_error: 'No answer.', consecutive_failures: 2 });
    expect(store.get('u')).not.toHaveProperty('held_run_id');
  });

  it('that runs once: its failure is told, and there is nothing to stop', () => {
    const notices: NotificationMessage[] = [];
    const { store, ended } = aSchedule((notice) => { notices.push(notice); }, () => {}, { mode: 'one_shot', run_at: NOW - 1 });
    ended(failed('OAUTH_REVOKED'));
    expect(notices.map(({ title, text }) => `${title}. ${text}`)).toEqual(['r failed. No answer.']);
    expect(store.get('u')).toMatchObject({ last_status: 'error', last_error: 'No answer.' });
    expect(store.get('u')!.consecutive_failures ?? 0).toBe(0);
  });
});

describe('which run, and which end', () => {
  const trigger = { channel: 'reactive', actor: 'system', event_kind: 'data.email.work.message.created', source_recipe: 'r', trigger_id: 't' };
  const timer = { channel: 'reactive', actor: 'system', event_kind: 'auto_run_tick', source_recipe: 'r', dish_id: 'd' };
  const schedule = { channel: 'schedule', actor: 'system', schedule_id: 's', source_recipe: 'r' };
  const of = (execution_source: object | undefined, recipe_id: string | undefined = 'r') =>
    automationThatStarted({ recipe_id, execution_source } as never);

  it('⛔ is an automation’s by the name its starter put on it, and never a recipe’s that such a run called', () => {
    expect([of(trigger), of(timer), of(schedule)]).toEqual([{ kind: 'trigger', id: 't' }, { kind: 'auto_run', id: 'd' }, { kind: 'schedule', id: 's' }]);
    for (const source of [trigger, timer, schedule]) expect(of(source, 'called-by-r')).toBeUndefined();
    // An AI automation, a goal and a scheduled question tell the owner themselves; what the owner started, they watch.
    for (const source of [{ ...trigger, ai_automation: { trigger_id: 't' } }, { ...trigger, goal: { goal_id: 'g' } }, { ...schedule, source_recipe: undefined },
      { channel: 'user', actor: 'user_self', source_recipe: 'r' }, undefined]) expect(of(source)).toBeUndefined();
  });

  it('⛔ is no end while it waits again or its mail is paused', () => {
    // Each goes with an error too, of an earlier step that the recipe passes over.
    for (const result of [failed('NETWORK_ERROR', { awaiting_approval: true }), failed('NETWORK_ERROR', { awaiting_peer: true }),
      failed('MAIL_AUTOMATION_PAUSED'), outcome({ trigger_skipped: true })]) {
      expect(waitedRunHasEnded(result)).toBe(false);
    }
    // One that had finished when the stop came, one without a word on what went wrong, and those that were stopped.
    for (const result of [done, failed('NETWORK_ERROR'), outcome({ run_terminated: 'killed' }), outcome({ success: false }), ...stopped, inDoubt, failed('run_killed')]) {
      expect(waitedRunHasEnded(result)).toBe(true);
    }
  });

  it('⛔ was stopped by either mark, but not when it had finished, nor when a step of it was taken out of the queue: another may have failed by itself', () => {
    expect([...stopped, inDoubt, failed('run_killed')].map((run) => runWasStopped(run))).toEqual([true, true, true, true]);
    const queue = outcome({ success: false, errors: [{ code: 'AUTH_FAILED', message: 'Sign in again.' },
      { code: 'NETWORK_ERROR', message: 'Cancelled.', details: { slot_cancelled: true } }], run_terminated: 'cancelled_before_dispatch' });
    expect([outcome({ run_terminated: 'killed' }), queue].map((run) => runWasStopped(run))).toEqual([false, false]);
    expect(firstErrorOf(queue)?.message).toBe('Sign in again.');
  });

  it('says what is in doubt of one that was stopped, whichever of its errors says so', () => {
    const later = outcome({ success: false, run_terminated: 'killed', errors: [...stopped[1]!.errors, ...inDoubt.errors] });
    const words = 'The run was stopped before it finished.';
    expect([...stopped, inDoubt, later].map((run) => firstErrorOf(run))).toEqual(
      [words, words, 'It may be out.', 'It may be out.'].map((message) => ({ code: 'run_killed', message })));
  });
});
