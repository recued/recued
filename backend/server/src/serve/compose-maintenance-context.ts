import { dirname, join, resolve } from 'node:path';

import {
  createAutoRunSettingsStore,
  createCircuitBreakerStore,
  type AutoRunSettingsStore,
  type CircuitBreakerStore,
} from '../auto-run-scheduler.js';
import type { BackgroundServiceRegistry } from '../composition/bin/wire-background-services.js';
import type { SchedulersBundle } from '../composition/bin/wire-schedulers.js';
import type { MigrateDeps } from '../migration/auth-migrate-handler.js';
import { createMigrationStateStore } from '../migration/migration-state.js';
import { createVerificationStore } from '../migration/verification-store.js';
import type { DishHandlerDeps } from '../dish-handler.js';
import { createDishContextStore, type DishContextStore } from '../dish-context-store.js';
import { createDishStore, type DishStore } from '../dish-store.js';
import { createDishGroupStore, type DishGroupStore } from '../dish-group-store.js';
import type { ScheduleHandlerDeps } from '../schedule-handler.js';
import { createScheduleStore, type ScheduleStore } from '../schedule-store.js';
import type { EventTriggerDispatcher } from '../triggers/dispatcher.js';
import type { PollManagerHandle } from '../watch/poll-manager.js';
import type { AppContext } from './compose-app-context.js';
import type { StorageContext } from './compose-storage-context.js';

export interface MaintenanceContext {
  readonly scheduleStore: ScheduleStore | undefined;
  readonly scheduleDeps: ScheduleHandlerDeps | undefined;
  /** D-179 P1 — standing-dish store + per-dish continuity store +
   *  the `dishes.*` rpc deps. Same one-instance-per-boot posture as
   *  schedules; undefined on dbless boots. */
  readonly dishStore: DishStore | undefined;
  /** D-179 P3 — dish-group store (workflow containers). */
  readonly dishGroupStore: DishGroupStore | undefined;
  readonly dishContextStore: DishContextStore | undefined;
  readonly dishDeps: DishHandlerDeps | undefined;
  readonly circuitStoreRef: CircuitBreakerStore | undefined;
  /** Reactive-substrate slice 1 — per-recipe auto-run arm/disarm
   *  store. One instance threads to BOTH the scheduler boot
   *  (roster consult) and the `auto_run.*` rpc deps (toggle writes),
   *  mirroring how `circuitStoreRef` is shared. */
  readonly autoRunSettingsStoreRef: AutoRunSettingsStore | undefined;
  readonly migrateDeps: MigrateDeps | undefined;
  /** D-188 — stop / re-arm the server's autonomous execution. The SAME
   *  enter/exit the migration maintenance window uses; the master "Pause
   *  server" wires it to `bootstrapDeps.onPauseChanged`. Always present
   *  (the getters are late-bound, so it's safe to construct dbless). */
  readonly executionControl: AutonomousExecutionControl;
}

/** D-188 — the autonomous-execution pause primitive, shared by the master
 *  pause AND the migration maintenance window so the two can never drift.
 *  `stop()` halts every `kind:'scheduler'` background service (cron /
 *  auto-run / housekeeping + the trigger subscriptions + watch loops);
 *  `rearm()` rebuilds them. The owner's contract-free HID + the resume rpc
 *  are NOT background services, so they stay live across a stop (the
 *  "paired-live, can resume" property). */
export interface AutonomousExecutionControl {
  /** Halt all autonomous execution (pause engage / maintenance enter). */
  stop(): Promise<void>;
  /** Re-arm all autonomous execution (pause release / maintenance exit). */
  rearm(): Promise<void>;
}

/** Build an {@link AutonomousExecutionControl} over the late-bound
 *  scheduler / trigger / watch getters. Stateless; safe to construct
 *  before the bundles are published (the getters resolve at call time). */
export const createAutonomousExecutionControl = (refs: {
  backgroundServices: BackgroundServiceRegistry;
  getSchedulersBundle: () => SchedulersBundle | undefined;
  getEventTriggerDispatcher: () => EventTriggerDispatcher | undefined;
  getWatchManager: () => PollManagerHandle | undefined;
}): AutonomousExecutionControl => ({
  async stop() {
    // Stops cron / auto-run / housekeeping schedulers AND the disposes the
    // trigger subscriptions + watch loops (all registered `kind:'scheduler'`).
    await refs.backgroundServices.stopAll({ kind: 'scheduler' });
    // ⛔ THEN WAIT FOR WHAT THEY HAD STARTED, WITH NO BOUND. Each stop waits
    // for its in-flight work at most `STOP_GRACE_MS`, for a restart's sake: a
    // restart kills the runs still going and exits. Nothing kills them here,
    // and the maintenance window rewrites the database next, so it must be
    // quiet first — as it was when every stop waited in full. A pause waits the
    // same way, as it always did.
    await refs.backgroundServices.settledAll({ kind: 'scheduler' });
  },
  async rearm() {
    // Mirror of `stop()` — rebuild each subsystem the stopAll tore down.
    //
    // ⛔ EVERY stage is attempted even when an earlier one throws. This is the
    // one seam where a single throw used to leave enabled trigger rows with
    // ZERO live subscriptions until the next boot: `stop()` disposed them, a
    // `rebuildAll()` throw skipped `dispatcher.rebuild()`, and the result was
    // a live process whose store said "enabled" while nothing delivered —
    // silent, because a dead subscription and a quiet week persist
    // identically (round-13 D1 residue; the only reachable dead-subscription
    // seam found). The failure still surfaces — as one AggregateError AFTER
    // every subsystem that can come back has.
    const failures: Error[] = [];
    const attempt = (label: string, run: () => void): void => {
      try {
        run();
      } catch (e) {
        failures.push(
          new Error(
            `rearm ${label} failed: ${e instanceof Error ? e.message : String(e)}`,
            { cause: e },
          ),
        );
      }
    };
    attempt('schedulers.rebuildAll', () => refs.getSchedulersBundle()?.rebuildAll());
    // Re-subscribe the enabled trigger set the stop disposed.
    attempt('triggers.rebuild', () => refs.getEventTriggerDispatcher()?.rebuild());
    // Re-arm the watch loops the stop drained (recompute clears the stopped
    // latch + re-arms every demanded loop from persisted state).
    attempt('watches.recompute', () => refs.getWatchManager()?.recompute());
    if (failures.length > 0) {
      throw new AggregateError(failures, 'rearm completed partially');
    }
  },
});

export type MaintenanceStorageContext = Omit<
  Pick<
    StorageContext,
    'db' | 'gateRegistry' | 'serverInstanceId' | 'auditLog' | 'eventBus'
  >,
  'db'
> & {
  readonly db: StorageContext['db'] | undefined;
  /** D-410 ruling 22, step 3b — a dish's History reads who decided each run's held actions. */
  readonly runDecisionStore?: StorageContext['runDecisionStore'];
};

export interface ComposeMaintenanceContextOptions {
  readonly dbPath: string;
  readonly storage: MaintenanceStorageContext;
  readonly app: Pick<AppContext, 'keys' | 'bundleStoreRef'>;
  readonly backgroundServices: BackgroundServiceRegistry;
  readonly getSchedulersBundle: () => SchedulersBundle | undefined;
  /** Reactive-substrate slice 1 (codex HIGH fold) — late-bound
   *  event-trigger dispatcher. Maintenance enter stops it via the
   *  background-services `kind: 'scheduler'` walk; exit re-subscribes
   *  the enabled trigger set here, alongside `rebuildAll()`. Without
   *  this, a migration would leave every armed trigger silently
   *  unsubscribed until daemon restart or an unrelated trigger CRUD
   *  call. Same late-binding contract as `getSchedulersBundle` — the
   *  dispatcher composes with the listeners, after this context. */
  readonly getEventTriggerDispatcher: () => EventTriggerDispatcher | undefined;
  /** Poll-manager / G6 — late-bound watch manager, same contract as
   *  the dispatcher getter above. Maintenance enter stops it via the
   *  background-services `kind: 'scheduler'` walk; exit recomputes
   *  here (recompute clears the manager's stopped latch + re-arms
   *  every demanded loop from persisted state). */
  readonly getWatchManager: () => PollManagerHandle | undefined;
}

export const composeMaintenanceContext = (
  options: ComposeMaintenanceContextOptions,
): MaintenanceContext => {
  const {
    dbPath,
    storage,
    app,
    backgroundServices,
    getSchedulersBundle,
    getEventTriggerDispatcher,
    getWatchManager,
  } = options;
  const {
    db,
    gateRegistry,
    serverInstanceId,
    auditLog,
    eventBus,
  } = storage;

  // D-188 — one control shared by the master pause + migration maintenance.
  const executionControl = createAutonomousExecutionControl({
    backgroundServices,
    getSchedulersBundle,
    getEventTriggerDispatcher,
    getWatchManager,
  });

  // D-179 P1 — dishes (built before scheduleDeps so the schedule rpc
  // can validate dish bindings at create time). No Phase B gate: the
  // gate registry has no `dishes` namespace yet; dish rows are small
  // (name + overlay) and user-pruned.
  const dishStore: DishStore | undefined = db ? createDishStore(db) : undefined;
  // D-179 P3 — groups share the dishes' no-gate posture.
  const dishGroupStore: DishGroupStore | undefined = db
    ? createDishGroupStore(db)
    : undefined;
  const dishContextStore: DishContextStore | undefined = db
    ? createDishContextStore(db)
    : undefined;
  const dishDeps: DishHandlerDeps | undefined = dishStore
    ? {
        store: dishStore,
        ...(dishGroupStore ? { groupStore: dishGroupStore } : {}),
        ...(dishContextStore ? { contextStore: dishContextStore } : {}),
        auditLog,
        // D-410 ruling 22, step 3b — the SAME store the gate, the owner's answers and colleagues' write who decided
        // into: a dish's History reads each run's.
        ...(storage.runDecisionStore !== undefined ? { runDecisions: storage.runDecisionStore } : {}),
      }
    : undefined;

  const scheduleStore: ScheduleStore | undefined = db
    ? createScheduleStore(db, {
        onBytesChanged: (delta) => {
          if (gateRegistry) gateRegistry.schedules.addUsed(delta);
        },
      })
    : undefined;
  const scheduleDeps: ScheduleHandlerDeps | undefined = scheduleStore
    ? {
        store: scheduleStore,
        // D-179 P2 — create-time dish-binding validation.
        ...(dishStore ? { dishStore } : {}),
        // D-179 config-on-schedule — clear the managed dish's continuity
        // snapshot when a schedule's overlay dish is dissolved on delete.
        ...(dishContextStore ? { dishContextStore } : {}),
        instanceId: serverInstanceId,
        gate: gateRegistry?.schedules,
        auditLog,
        eventBus,
        ...(storage.runDecisionStore !== undefined
          ? { runExitOf: (run_id: string) => storage.runDecisionStore!.exitsFor([run_id]).get(run_id)?.reason } : {}),
      }
    : undefined;

  const circuitStoreRef: CircuitBreakerStore | undefined = db
    ? createCircuitBreakerStore(db)
    : undefined;

  const autoRunSettingsStoreRef: AutoRunSettingsStore | undefined = db
    ? createAutoRunSettingsStore(db)
    : undefined;

  let migrateDeps: MigrateDeps | undefined;
  if (db && app.keys && app.bundleStoreRef) {
    const blobRoot = join(dirname(resolve(dbPath)), 'blobs');
    migrateDeps = {
      db,
      blobRoot,
      keys: app.keys,
      bundleStore: app.bundleStoreRef,
      migrationState: createMigrationStateStore(db),
      verifications: createVerificationStore(),
      // D-188 — the maintenance window stops/re-arms autonomous execution
      // through the SAME control the master pause uses (extracted so the two
      // can't drift). Behaviour-preserving: stop() = stopAll({scheduler});
      // rearm() = rebuildAll + triggerDispatcher.rebuild + watchManager.recompute.
      onEnterMaintenance: () => executionControl.stop(),
      onExitMaintenance: () => executionControl.rearm(),
    };
  }

  return {
    scheduleStore,
    scheduleDeps,
    dishStore,
    dishGroupStore,
    dishContextStore,
    dishDeps,
    circuitStoreRef,
    autoRunSettingsStoreRef,
    migrateDeps,
    executionControl,
  };
};
