import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { stripSourceComments } from './helpers/source-guards.js';

const bootRecoveryMocks = vi.hoisted(() => ({
  recoverNotificationBlockAtBoot: vi.fn(),
  raiseInDoubtForSweptCommits: vi.fn(),
  commitRestoreProvenanceAtBoot: vi.fn(),
  replayKeyfileEventsIntoAudit: vi.fn(),
  sweepAtomicWriteTemps: vi.fn(),
}));

vi.mock('../composition/bin/wire-notification-block.js', () => ({
  recoverNotificationBlockAtBoot: bootRecoveryMocks.recoverNotificationBlockAtBoot,
  raiseInDoubtForSweptCommits: bootRecoveryMocks.raiseInDoubtForSweptCommits,
}));

// M5 S1 — mock the provenance commit so the boot hook's WIRING (call shape +
// the dbPath/getSigningIdentity/auditLog guard) is asserted here; the commit's
// own behavior is unit-tested in archive-restore-provenance.test.ts.
vi.mock('../archive/restore-provenance.js', () => ({
  commitRestoreProvenanceAtBoot: bootRecoveryMocks.commitRestoreProvenanceAtBoot,
}));

// D-212 follow-on — same reasoning as the provenance mock above: the keyfile
// event replay's own behavior is unit-tested in d-212-keyfile-event-ledger, and
// what belongs HERE is that boot actually calls it. A `rotate-passphrase` that
// records perfectly and a boot that never reads the ledger is the half-built
// shape this follow-on was deliberately not shipped as.
vi.mock('../keys/keyfile-event-replay.js', () => ({
  replayKeyfileEventsIntoAudit: bootRecoveryMocks.replayKeyfileEventsIntoAudit,
}));

vi.mock('../durable-fs.js', () => ({
  sweepAtomicWriteTemps: bootRecoveryMocks.sweepAtomicWriteTemps,
}));

import {
  startBootRecoveryAndAdapters,
  type StartBootRecoveryAndAdaptersOptions,
} from '../serve/start-boot-recovery-and-adapters.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..', '..', '..', '..');
const helperPath = join(
  repoRoot,
  'backend/server/src/serve/start-boot-recovery-and-adapters.ts',
);
const lifecycleRecoveryBridgePath = join(
  repoRoot,
  'backend/server/src/serve/start-lifecycle-recovery-pre-listener-runtime.ts',
);

const makeOptions = (
  overrides: Partial<StartBootRecoveryAndAdaptersOptions> = {},
): StartBootRecoveryAndAdaptersOptions =>
  ({
    lifecycle: { tag: 'lifecycle' },
    bootSigningIdentity: vi.fn(async () => undefined),
    notificationBlock: { tag: 'notification-block' },
    checkpointStore: { tag: 'checkpoint-store' },
    auditLog: { tag: 'audit-log' },
    commitStore: { sweepPendingToInDoubt: vi.fn(async () => []) },
    gatedActionStore: { tag: 'gated-action-store' },
    fileStack: { startAll: vi.fn(async () => undefined) },
    collection: { startCollectionAdapters: vi.fn(async () => undefined) },
    warn: vi.fn(),
    ...overrides,
  }) as unknown as StartBootRecoveryAndAdaptersOptions;

beforeEach(() => {
  bootRecoveryMocks.recoverNotificationBlockAtBoot.mockReset();
  bootRecoveryMocks.raiseInDoubtForSweptCommits.mockReset();
  bootRecoveryMocks.commitRestoreProvenanceAtBoot.mockReset();
  bootRecoveryMocks.replayKeyfileEventsIntoAudit.mockReset();
  bootRecoveryMocks.sweepAtomicWriteTemps.mockReset();
});

describe('startBootRecoveryAndAdapters', () => {
  it('sweeps atomic-write residue in both data and external config directories', async () => {
    await startBootRecoveryAndAdapters(makeOptions({
      dbPath: '/srv/recued/data/realm.db',
      configPath: '/etc/recued/config.toml',
      getSigningIdentity: () => undefined,
    }));

    expect(bootRecoveryMocks.sweepAtomicWriteTemps.mock.calls).toEqual([
      ['/srv/recued/data'],
      ['/etc/recued'],
    ]);
  });

  it('runs locked identity boot, notification recovery, commit sweep, and adapter starts in order', async () => {
    const order: string[] = [];
    const sweptCommits = [{ commit_id: 'commit-1' }];
    bootRecoveryMocks.recoverNotificationBlockAtBoot.mockImplementation(async () => {
      order.push('recover');
    });
    bootRecoveryMocks.raiseInDoubtForSweptCommits.mockImplementation(async () => {
      order.push('raise');
    });
    const warn = vi.fn(() => {
      order.push('warn');
    });
    const options = makeOptions({
      getBatch: vi.fn(async () => null),
      reconcileOpenBatch: vi.fn(async () => ({ kind: 'not_open' as const })),
      recoverPeerDeliveries: vi.fn(async () => undefined),
      preserveInterruptedDispatch: vi.fn(async () => true),
      bootSigningIdentity: vi.fn(async () => {
        order.push('identity');
      }),
      preapprovalStorage: { recover: vi.fn(async () => { order.push('preapproval-recover'); return true; }) },
      commitStore: {
        sweepPendingToInDoubt: vi.fn(async () => {
          order.push('sweep');
          return sweptCommits;
        }),
      } as unknown as StartBootRecoveryAndAdaptersOptions['commitStore'],
      fileStack: {
        startAll: vi.fn(async () => {
          order.push('file');
        }),
      } as unknown as StartBootRecoveryAndAdaptersOptions['fileStack'],
      collection: {
        startCollectionAdapters: vi.fn(async () => {
          order.push('collection');
        }),
      },
      warn,
    });

    await startBootRecoveryAndAdapters(options);

    expect(order).toEqual([
      'identity',
      'preapproval-recover',
      'recover',
      'sweep',
      'warn',
      'raise',
      'file',
      'collection',
    ]);
    expect(bootRecoveryMocks.recoverNotificationBlockAtBoot).toHaveBeenCalledWith({
      canPublishReviewedCheckpoint: expect.any(Function),
      block: options.notificationBlock,
      checkpointStore: options.checkpointStore,
      auditLog: options.auditLog,
      gatedActionStore: options.gatedActionStore,
      getBatch: options.getBatch,
      reconcileOpenBatch: options.reconcileOpenBatch,
      recoverPeerDeliveries: options.recoverPeerDeliveries,
      preserveInterruptedDispatch: options.preserveInterruptedDispatch,
    });
    expect(warn).toHaveBeenCalledWith(
      '[commits] crash recovery — 1 non-terminal commit(s) from a prior run marked in_doubt',
    );
    expect(bootRecoveryMocks.raiseInDoubtForSweptCommits).toHaveBeenCalledWith({
      block: options.notificationBlock,
      sweptCommits,
    });
  });

  it('D-407: puts the times kept on UTC right before the calendars start, and a failure neither fails the boot nor goes unsaid', async () => {
    // Its event is rewritten and its alert sent by the time it reads, so it has to read right first.
    const order: string[] = [];
    const warn = vi.fn();
    const collection = { startCollectionAdapters: vi.fn(async () => { order.push('collection'); }) };
    const moved = { applied: true, moved: 2, left: 1, noticed: true };
    await startBootRecoveryAndAdapters(makeOptions({ warn, collection,
      occasionTimesOnUtcRepair: vi.fn(async () => { order.push('times'); return moved; }) }));
    expect(order).toEqual(['times', 'collection']);
    expect(warn).toHaveBeenCalledWith("[occasions] D-407 — 2 appointment time(s) kept on UTC moved to the owner's clock, 1 changed since and left");

    warn.mockClear();
    await startBootRecoveryAndAdapters(makeOptions({ warn, collection,
      occasionTimesOnUtcRepair: vi.fn(async () => { throw new Error('disk full'); }) }));
    expect(order).toEqual(['times', 'collection', 'collection']);
    expect(warn).toHaveBeenCalledWith('[occasions] D-407 times on UTC not put right, retrying next boot: disk full');
  });

  it('D-106 follow-up: attaches the watched folders before the file stack starts, and only when given', async () => {
    // Attached after `startAll`, each folder's first walk would go nowhere.
    const order: string[] = [];
    const watchedFolders = { tag: 'watched-folders' };
    const fileStack = {
      attachWatchedFolders: vi.fn(() => { order.push('attach'); }),
      startAll: vi.fn(async () => { order.push('start'); }),
    };
    await startBootRecoveryAndAdapters(makeOptions({
      fileStack: fileStack as unknown as StartBootRecoveryAndAdaptersOptions['fileStack'],
      watchedFolders: watchedFolders as unknown as StartBootRecoveryAndAdaptersOptions['watchedFolders'],
    }));
    expect(order).toEqual(['attach', 'start']);
    expect(fileStack.attachWatchedFolders).toHaveBeenCalledWith(watchedFolders);

    fileStack.attachWatchedFolders.mockClear();
    await startBootRecoveryAndAdapters(makeOptions({
      fileStack: fileStack as unknown as StartBootRecoveryAndAdaptersOptions['fileStack'],
    }));
    expect(fileStack.attachWatchedFolders).not.toHaveBeenCalled();
  });

  it('does not start adapters or replay ordinary answers when pre-approval recovery fails', async () => {
    const options = makeOptions({
      preapprovalStorage: { recover: async () => { throw new Error('Broken durable pre-approval receipt'); } },
    });
    await expect(startBootRecoveryAndAdapters(options)).rejects.toThrow('Broken durable pre-approval receipt');
    expect(bootRecoveryMocks.recoverNotificationBlockAtBoot).not.toHaveBeenCalled();
    expect(options.collection.startCollectionAdapters).not.toHaveBeenCalled();
  });

  it('keeps identity and recovery writes behind the lifecycle gate while still starting adapters', async () => {
    const order: string[] = [];
    const bootSigningIdentity = vi.fn(async () => {
      order.push('identity');
    });
    const commitStore = {
      sweepPendingToInDoubt: vi.fn(async () => {
        order.push('sweep');
        return [];
      }),
    } as unknown as StartBootRecoveryAndAdaptersOptions['commitStore'];

    await startBootRecoveryAndAdapters(
      makeOptions({
        lifecycle: undefined,
        bootSigningIdentity,
        commitStore,
        fileStack: {
          startAll: vi.fn(async () => {
            order.push('file');
          }),
        } as unknown as StartBootRecoveryAndAdaptersOptions['fileStack'],
        collection: {
          startCollectionAdapters: vi.fn(async () => {
            order.push('collection');
          }),
        },
      }),
    );

    expect(order).toEqual(['file', 'collection']);
    expect(bootSigningIdentity).not.toHaveBeenCalled();
    expect(commitStore?.sweepPendingToInDoubt).not.toHaveBeenCalled();
    expect(bootRecoveryMocks.recoverNotificationBlockAtBoot).not.toHaveBeenCalled();
    expect(bootRecoveryMocks.raiseInDoubtForSweptCommits).not.toHaveBeenCalled();
  });

  // D-201 Slice 10AV (10AS finding 29) — a run held for the owner's try again
  // gets no separate in-doubt ask: its dead letter is the one recovery.
  it("hands the in-doubt raise whether a run is held for the owner's try again", async () => {
    const sweptCommits = [{ commit_id: 'commit-3', request_id: 'run-held' }];
    const getHeldForRun = vi.fn((runId: string) => (runId === 'run-held' ? { held: {} } : null));
    await startBootRecoveryAndAdapters(makeOptions({
      commitStore: {
        sweepPendingToInDoubt: vi.fn(async () => sweptCommits),
      } as unknown as StartBootRecoveryAndAdaptersOptions['commitStore'],
      approvalRestartContinuations: { getHeldForRun } as unknown as StartBootRecoveryAndAdaptersOptions['approvalRestartContinuations'],
    }));
    const call = bootRecoveryMocks.raiseInDoubtForSweptCommits.mock.calls[0]![0] as {
      heldForTryAgain?: (runId: string) => boolean;
    };
    expect(call.heldForTryAgain?.('run-held')).toBe(true);
    expect(call.heldForTryAgain?.('run-other')).toBe(false);
  });

  it('2026-12-25 — the questions about what a restart left unconfirmed are told how to name a call', async () => {
    const describeCommit = () => 'Send mail';
    await startBootRecoveryAndAdapters(makeOptions({ describeCommit, commitStore: {
      sweepPendingToInDoubt: vi.fn(async () => [{ commit_id: 'commit-3' }]),
    } as unknown as StartBootRecoveryAndAdaptersOptions['commitStore'] }));
    expect(bootRecoveryMocks.raiseInDoubtForSweptCommits.mock.calls[0]![0]).toMatchObject({ describe: describeCommit });
  });

  it('preserves recovery and in-doubt re-raise gates independently', async () => {
    const sweptCommits = [{ commit_id: 'commit-2' }];
    const options = makeOptions({
      checkpointStore: undefined,
      commitStore: {
        sweepPendingToInDoubt: vi.fn(async () => sweptCommits),
      } as unknown as StartBootRecoveryAndAdaptersOptions['commitStore'],
    });

    await startBootRecoveryAndAdapters(options);

    expect(bootRecoveryMocks.recoverNotificationBlockAtBoot).not.toHaveBeenCalled();
    expect(bootRecoveryMocks.raiseInDoubtForSweptCommits).toHaveBeenCalledWith({
      block: options.notificationBlock,
      sweptCommits,
    });

    bootRecoveryMocks.raiseInDoubtForSweptCommits.mockReset();
    await startBootRecoveryAndAdapters(
      makeOptions({
        notificationBlock: undefined,
        commitStore: {
          sweepPendingToInDoubt: vi.fn(async () => sweptCommits),
        } as unknown as StartBootRecoveryAndAdaptersOptions['commitStore'],
      }),
    );

    expect(bootRecoveryMocks.raiseInDoubtForSweptCommits).not.toHaveBeenCalled();
  });
});

describe('startBootRecoveryAndAdapters — M5 S1 restore-provenance hook', () => {
  const bootedIdentity = {
    identity: { serverIdentityKey: vi.fn() },
  } as unknown as NonNullable<
    ReturnType<NonNullable<StartBootRecoveryAndAdaptersOptions['getSigningIdentity']>>
  >;

  it('commits restore provenance AFTER identity boot when dbPath + signing identity + auditLog are present', async () => {
    const order: string[] = [];
    const options = makeOptions({
      dbPath: '/tmp/recued.db',
      getSigningIdentity: vi.fn(() => bootedIdentity),
      bootSigningIdentity: vi.fn(async () => { order.push('identity'); }),
    });
    bootRecoveryMocks.commitRestoreProvenanceAtBoot.mockImplementation(async () => {
      order.push('provenance');
    });

    await startBootRecoveryAndAdapters(options);

    expect(bootRecoveryMocks.commitRestoreProvenanceAtBoot).toHaveBeenCalledTimes(1);
    expect(bootRecoveryMocks.commitRestoreProvenanceAtBoot).toHaveBeenCalledWith({
      dataPath: '/tmp', // dirname('/tmp/recued.db')
      serverIdentity: expect.any(Function),
      audit: expect.objectContaining({ log: expect.any(Function) }),
      warn: options.warn,
    });
    // The new publisher_id is the live identity, so the commit must follow boot.
    expect(order).toEqual(['identity', 'provenance']);
  });

  it('replays the keyfile event ledger into the audit log, after the signing identity', async () => {
    // The row is high-assurance, so it can only be signed once
    // `bootSigningIdentity` has run — a replay ordered before it would write an
    // unsigned row of a kind the verifier rejects.
    const order: string[] = [];
    const options = makeOptions({
      dbPath: '/tmp/recued.db',
      getSigningIdentity: vi.fn(() => bootedIdentity),
      bootSigningIdentity: vi.fn(async () => { order.push('identity'); }),
    });
    bootRecoveryMocks.replayKeyfileEventsIntoAudit.mockImplementation(async () => {
      order.push('keyfile-replay');
      return 0;
    });

    await startBootRecoveryAndAdapters(options);

    expect(bootRecoveryMocks.replayKeyfileEventsIntoAudit).toHaveBeenCalledTimes(1);
    expect(bootRecoveryMocks.replayKeyfileEventsIntoAudit).toHaveBeenCalledWith({
      dataPath: '/tmp', // dirname('/tmp/recued.db') — beside the keyfile itself
      auditLog: options.auditLog,
      warn: options.warn,
    });
    expect(order).toEqual(['identity', 'keyfile-replay']);
  });

  it('skips the keyfile replay on a db-less / identity-less / audit-less boot', async () => {
    await startBootRecoveryAndAdapters(
      makeOptions({ getSigningIdentity: vi.fn(() => bootedIdentity) }),
    );
    await startBootRecoveryAndAdapters(
      makeOptions({ dbPath: '/tmp/recued.db', getSigningIdentity: vi.fn(() => undefined) }),
    );
    await startBootRecoveryAndAdapters(
      makeOptions({
        dbPath: '/tmp/recued.db',
        getSigningIdentity: vi.fn(() => bootedIdentity),
        auditLog: undefined,
      }),
    );
    expect(bootRecoveryMocks.replayKeyfileEventsIntoAudit).not.toHaveBeenCalled();
  });

  it('skips the provenance commit when no db path is wired (db-less harness)', async () => {
    await startBootRecoveryAndAdapters(
      makeOptions({ getSigningIdentity: vi.fn(() => bootedIdentity) }),
    );
    expect(bootRecoveryMocks.commitRestoreProvenanceAtBoot).not.toHaveBeenCalled();
  });

  it('skips the provenance commit when no signing identity is booted', async () => {
    await startBootRecoveryAndAdapters(
      makeOptions({ dbPath: '/tmp/recued.db', getSigningIdentity: vi.fn(() => undefined) }),
    );
    expect(bootRecoveryMocks.commitRestoreProvenanceAtBoot).not.toHaveBeenCalled();
  });

  it('skips the provenance commit when no auditLog is available (no-audit boot)', async () => {
    await startBootRecoveryAndAdapters(
      makeOptions({
        dbPath: '/tmp/recued.db',
        getSigningIdentity: vi.fn(() => bootedIdentity),
        auditLog: undefined,
      }),
    );
    expect(bootRecoveryMocks.commitRestoreProvenanceAtBoot).not.toHaveBeenCalled();
  });

  it('skips the provenance commit when lifecycle is absent (gated boot)', async () => {
    await startBootRecoveryAndAdapters(
      makeOptions({
        lifecycle: undefined,
        dbPath: '/tmp/recued.db',
        getSigningIdentity: vi.fn(() => bootedIdentity),
      }),
    );
    expect(bootRecoveryMocks.commitRestoreProvenanceAtBoot).not.toHaveBeenCalled();
  });
});

describe('start-boot-recovery-and-adapters source boundary', () => {
  it('keeps post-lifecycle recovery and adapter starts behind the lifecycle bridge', () => {
    const bridgeSource = readFileSync(lifecycleRecoveryBridgePath, 'utf8');
    const helperSource = readFileSync(helperPath, 'utf8');

    expect(bridgeSource).toMatch(/start-boot-recovery-and-adapters\.js/);
    expect(bridgeSource).toMatch(/await startBootRecoveryAndAdapters\(\{/);

    expect(helperSource).toMatch(/recoverNotificationBlockAtBoot/);
    expect(helperSource).toMatch(/raiseInDoubtForSweptCommits/);
    expect(helperSource).toMatch(/sweepPendingToInDoubt/);
    expect(helperSource).toMatch(/fileStack\.startAll/);
    expect(helperSource).toMatch(/startCollectionAdapters/);
    // M5 S1 — the post-restart provenance hook is wired behind the lifecycle gate.
    expect(helperSource).toMatch(/commitRestoreProvenanceAtBoot/);
  });

  it('preserves lifecycle, recovery, adapter, ingress, and listener ordering', () => {
    const bridgeSource = readFileSync(lifecycleRecoveryBridgePath, 'utf8');
    const helperSource = readFileSync(helperPath, 'utf8');

    const lifecycleIndex = bridgeSource.indexOf('await composeServeLifecycle({');
    const recoveryStartIndex = bridgeSource.indexOf(
      'await startBootRecoveryAndAdapters({',
    );
    const preListenerIndex = bridgeSource.indexOf('await startPreListenerRuntime({');

    expect(lifecycleIndex).toBeGreaterThanOrEqual(0);
    expect(recoveryStartIndex).toBeGreaterThan(lifecycleIndex);
    expect(preListenerIndex).toBeGreaterThan(recoveryStartIndex);

    const identityIndex = helperSource.indexOf('await bootSigningIdentity();');
    const notificationRecoveryIndex = helperSource.indexOf(
      'await recoverNotificationBlockAtBoot({',
    );
    const commitSweepIndex = helperSource.indexOf(
      'await commitStore.sweepPendingToInDoubt()',
    );
    const inDoubtIndex = helperSource.indexOf('await raiseInDoubtForSweptCommits({');
    const fileStartIndex = helperSource.indexOf('await fileStack.startAll();');
    const collectionStartIndex = helperSource.indexOf(
      'await collection.startCollectionAdapters();',
    );

    expect(identityIndex).toBeGreaterThanOrEqual(0);
    expect(notificationRecoveryIndex).toBeGreaterThan(identityIndex);
    expect(commitSweepIndex).toBeGreaterThan(notificationRecoveryIndex);
    expect(inDoubtIndex).toBeGreaterThan(commitSweepIndex);
    expect(fileStartIndex).toBeGreaterThan(inDoubtIndex);
    expect(collectionStartIndex).toBeGreaterThan(fileStartIndex);
  });

  it('keeps the helper focused on post-lifecycle recovery and adapter start', () => {
    const helperSource = readFileSync(helperPath, 'utf8');

    expect(stripSourceComments(helperSource)).not.toMatch(/composeIngressRpcContext/);
    expect(stripSourceComments(helperSource)).not.toMatch(/composeClientSecurityContext/);
    expect(stripSourceComments(helperSource)).not.toMatch(/composeRpcContext|composeListeners/);
    expect(stripSourceComments(helperSource)).not.toMatch(/composeServeExposure|wrapServePeerCache/);
    expect(stripSourceComments(helperSource)).not.toMatch(/startSchedulers|startServeHousekeepingScheduler/);
    expect(stripSourceComments(helperSource)).not.toMatch(/startRetentionPruners|startDdnsUpdatePoller/);
    expect(stripSourceComments(helperSource)).not.toMatch(/logBootBanner|installShutdown/);
  });
});

/** D-287 follow-on — the torn-saga boot sweep is REACHED, not merely written.
 *
 *  ⛔ THE LESSON THIS FILE ENCODES. `runTornSagaSweep` has its own suite, which
 *  passes whether or not anything calls it — the change-review panel shipped
 *  exactly that way and was dead on arrival. A disclosure pass nobody invokes
 *  is worse than none: it reads as covered. */
describe('startBootRecoveryAndAdapters — torn-saga sweep', () => {
  const sweepResult = { scanned: 1, raised: 1, suppressed: 0, errored: 0 };

  it('runs the sweep at boot', async () => {
    const sagaSweep = vi.fn(async () => sweepResult);
    await startBootRecoveryAndAdapters(makeOptions({ sagaSweep } as never));
    expect(sagaSweep).toHaveBeenCalledTimes(1);
  });

  /** ⛔ ORDERING IS THE ONLY COUPLING BETWEEN THE TWO SWEEPS, so it is the one
   *  thing worth pinning. A commit still in flight when the process died reads
   *  non-terminal until `sweepPendingToInDoubt` settles it; disclosing first
   *  would describe a torn run while the fate of one of its writes was still
   *  unrecorded. */
  it('runs it AFTER the commit sweep has settled in-flight commits', async () => {
    const order: string[] = [];
    const sagaSweep = vi.fn(async () => { order.push('saga'); return sweepResult; });
    await startBootRecoveryAndAdapters(makeOptions({
      commitStore: {
        sweepPendingToInDoubt: vi.fn(async () => { order.push('commits'); return []; }),
      },
      sagaSweep,
    } as never));
    expect(order).toEqual(['commits', 'saga']);
  });

  /** A boot must not fail on a disclosure pass. */
  it('survives a sweep that throws, and says so', async () => {
    const warn = vi.fn();
    const sagaSweep = vi.fn(async () => { throw new Error('audit log unreadable'); });
    await expect(startBootRecoveryAndAdapters(makeOptions({
      sagaSweep, warn,
    } as never))).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('audit log unreadable'));
  });

  it('boots normally when no sweep is bound', async () => {
    await expect(startBootRecoveryAndAdapters(makeOptions()))
      .resolves.toBeUndefined();
  });

  it('stays quiet when there was nothing to disclose', async () => {
    const warn = vi.fn();
    await startBootRecoveryAndAdapters(makeOptions({
      warn,
      sagaSweep: vi.fn(async () => ({ scanned: 4, raised: 0, suppressed: 4, errored: 0 })),
    } as never));
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('[saga] boot sweep'));
  });
});

/** D-308 — the permanent-pass repair is REACHED at boot, behind the lock claim,
 *  and a failure costs the boot nothing. Its own suite proves what it does; this
 *  proves something calls it, the saga sweep's lesson above. */
describe('startBootRecoveryAndAdapters — D-308 permanent-pass repair', () => {
  const result = { applied: true, repaired: 2, left: 1, noticed: true };

  it('runs it once, after the signing identity boots behind the lock claim', async () => {
    const order: string[] = [];
    const permanentPassRepair = vi.fn(async () => { order.push('repair'); return result; });
    await startBootRecoveryAndAdapters(makeOptions({
      bootSigningIdentity: vi.fn(async () => { order.push('identity'); }),
      permanentPassRepair,
    } as never));
    expect(permanentPassRepair).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['identity', 'repair']);
  });

  it('does not run without the lifecycle lock', async () => {
    const permanentPassRepair = vi.fn(async () => result);
    await startBootRecoveryAndAdapters(makeOptions({ lifecycle: undefined, permanentPassRepair } as never));
    expect(permanentPassRepair).not.toHaveBeenCalled();
  });

  it('says what it changed, and nothing on a boot that changed nothing', async () => {
    const warn = vi.fn();
    await startBootRecoveryAndAdapters(makeOptions({
      warn, permanentPassRepair: vi.fn(async () => result),
    } as never));
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('2 open-ended pass(es) given their end, 1 left for the owner'),
    );

    for (const quiet of [
      { applied: false, repaired: 2, left: 1, noticed: false },
      { applied: true, repaired: 0, left: 0, noticed: false },
    ]) {
      const silent = vi.fn();
      await startBootRecoveryAndAdapters(makeOptions({
        warn: silent, permanentPassRepair: vi.fn(async () => quiet),
      } as never));
      expect(silent).not.toHaveBeenCalledWith(expect.stringContaining('D-308'));
    }
  });

  it('survives a repair that throws, and says the next boot retries it', async () => {
    const warn = vi.fn();
    await expect(startBootRecoveryAndAdapters(makeOptions({
      warn, permanentPassRepair: vi.fn(async () => { throw new Error('database is locked'); }),
    } as never))).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('retrying next boot: database is locked'));
  });
});

/** The attachment links two IMAP mailboxes shared, removed once: REACHED at
 *  boot, before the mailboxes start (their first sync re-files what it unlinked). */
describe('startBootRecoveryAndAdapters — the shared mail attachment link repair', () => {
  it('runs it behind the lock claim, before the file and mail adapters start', async () => {
    const order: string[] = [];
    const mailAttachmentLinkRepair = vi.fn(() => { order.push('repair'); return { applied: true, unlinked: 0 }; });
    await startBootRecoveryAndAdapters(makeOptions({
      bootSigningIdentity: vi.fn(async () => { order.push('identity'); }),
      fileStack: { startAll: vi.fn(async () => { order.push('file'); }) },
      collection: { startCollectionAdapters: vi.fn(async () => { order.push('collection'); }) },
      mailAttachmentLinkRepair,
    } as never));
    expect(mailAttachmentLinkRepair).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['identity', 'repair', 'file', 'collection']);
  });

  it('does not run without the lifecycle lock', async () => {
    const mailAttachmentLinkRepair = vi.fn(() => ({ applied: true, unlinked: 0 }));
    await startBootRecoveryAndAdapters(makeOptions({ lifecycle: undefined, mailAttachmentLinkRepair } as never));
    expect(mailAttachmentLinkRepair).not.toHaveBeenCalled();
  });

  it('says how many links it removed, nothing when it removed none, and survives a throw', async () => {
    const warn = vi.fn();
    await startBootRecoveryAndAdapters(makeOptions({
      warn, mailAttachmentLinkRepair: vi.fn(() => ({ applied: true, unlinked: 3 })),
    } as never));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('[mail] 3 attachment link(s) two IMAP mailboxes shared removed'));

    const quiet = vi.fn();
    await startBootRecoveryAndAdapters(makeOptions({
      warn: quiet, mailAttachmentLinkRepair: vi.fn(() => ({ applied: false, unlinked: 0 })),
    } as never));
    expect(quiet).not.toHaveBeenCalledWith(expect.stringContaining('[mail]'));

    const failed = vi.fn();
    const startCollectionAdapters = vi.fn(async () => undefined);
    await expect(startBootRecoveryAndAdapters(makeOptions({
      warn: failed, collection: { startCollectionAdapters },
      mailAttachmentLinkRepair: vi.fn(() => { throw new Error('database is locked'); }),
    } as never))).resolves.toBeUndefined();
    expect(failed).toHaveBeenCalledWith(expect.stringContaining('retrying next boot: database is locked'));
    expect(startCollectionAdapters).toHaveBeenCalledTimes(1);
  });
});

/** D-319 — the one-time notice naming the recipes on a timer the update left
 *  switched off: REACHED at boot, behind the lock claim, before the adapters
 *  start. Its own suite proves what it says and that it says it once; this
 *  proves something calls it (the saga sweep's lesson above). */
/** D-319 — the one-shot repair giving each recipe's auto-run timer back to the
 *  dish it ran as: REACHED at boot, behind the lock claim, BEFORE the notice
 *  that names what it switched on. Its own suite proves what it writes; the
 *  composition suite that the scheduler's roster has it. */
describe('startBootRecoveryAndAdapters — D-319 auto-run timer re-arm', () => {
  const rearmed = { applied: true, path: 'recovered' as const, rearmed: 2, kept_off: 1, tripped: 1, left: 3 };

  it('runs it once, behind the lock claim, before the notice and the adapters', async () => {
    const order: string[] = [];
    const autoRunTimerRearm = vi.fn(() => { order.push('rearm'); return rearmed; });
    await startBootRecoveryAndAdapters(makeOptions({
      bootSigningIdentity: vi.fn(async () => { order.push('identity'); }),
      collection: { startCollectionAdapters: vi.fn(async () => { order.push('collection'); }) },
      autoRunTimerRearm,
      autoRunSwitchOnNotice: vi.fn(async () => { order.push('notice'); return { outcome: 'noticed' as const, named: 0, switched_on: 2 }; }),
    } as never));
    expect(autoRunTimerRearm).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['identity', 'rearm', 'notice', 'collection']);
  });

  it('does not run without the lifecycle lock', async () => {
    const autoRunTimerRearm = vi.fn(() => rearmed);
    await startBootRecoveryAndAdapters(makeOptions({ lifecycle: undefined, autoRunTimerRearm } as never));
    expect(autoRunTimerRearm).not.toHaveBeenCalled();
  });

  it('says what it did when it did something, and nothing otherwise', async () => {
    const warn = vi.fn();
    await startBootRecoveryAndAdapters(makeOptions({ warn, autoRunTimerRearm: vi.fn(() => rearmed) } as never));
    expect(warn).toHaveBeenCalledWith(
      '[auto-run] D-319 timers recovered — 2 switched on, 1 kept off, 1 still stopped by failures, 3 left as they were',
    );
    for (const result of [
      { ...rearmed, applied: false },
      { applied: true, path: 'nothing' as const, rearmed: 0, kept_off: 0, tripped: 0, left: 0 },
    ]) {
      const quiet = vi.fn();
      await startBootRecoveryAndAdapters(makeOptions({ warn: quiet, autoRunTimerRearm: vi.fn(() => result) } as never));
      expect(quiet).not.toHaveBeenCalledWith(expect.stringContaining('[auto-run]'));
    }
  });

  it('survives a re-arm that throws, says the next boot retries it, and still runs the notice and the adapters', async () => {
    const warn = vi.fn();
    const autoRunSwitchOnNotice = vi.fn(async () => ({ outcome: 'done' as const, named: 0, switched_on: 0 }));
    const startCollectionAdapters = vi.fn(async () => undefined);
    await expect(startBootRecoveryAndAdapters(makeOptions({
      warn, collection: { startCollectionAdapters }, autoRunSwitchOnNotice,
      autoRunTimerRearm: vi.fn(() => { throw new Error('database is locked'); }),
    } as never))).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith('[auto-run] D-319 timer re-arm failed, retrying next boot: database is locked');
    expect(autoRunSwitchOnNotice).toHaveBeenCalledTimes(1);
    expect(startCollectionAdapters).toHaveBeenCalledTimes(1);
  });
});

describe('startBootRecoveryAndAdapters — D-446 what an update asks of the owner', () => {
  it('runs after the repairs, one of which may have settled a point, and says how many it told', async () => {
    const order: string[] = [], warn = vi.fn();
    await startBootRecoveryAndAdapters(makeOptions({
      warn,
      collection: { startCollectionAdapters: vi.fn(async () => { order.push('collection'); }) },
      autoRunSwitchOnNotice: vi.fn(async () => { order.push('notice'); return { outcome: 'done' as const, named: 0, switched_on: 0 }; }),
      afterUpdate: vi.fn(async () => { order.push('after-update'); return 3; }),
    } as never));
    expect(order).toEqual(['notice', 'after-update', 'collection']);
    expect(warn).toHaveBeenCalledWith('[after-update] 3 thing(s) for the owner to look at, listed in Settings → Updates');
  });

  it('says nothing where it told nobody, and starts the server all the same where it failed', async () => {
    const quiet = vi.fn(), warn = vi.fn(), startCollectionAdapters = vi.fn(async () => undefined);
    await startBootRecoveryAndAdapters(makeOptions({ warn: quiet, afterUpdate: vi.fn(async () => 0) } as never));
    expect(quiet.mock.calls.flat().filter((line) => String(line).includes('after-update'))).toEqual([]);
    await startBootRecoveryAndAdapters(makeOptions({
      warn, collection: { startCollectionAdapters }, afterUpdate: vi.fn(async () => { throw new Error('database is locked'); }),
    } as never));
    expect(warn).toHaveBeenCalledWith('[after-update] not told, retrying next boot: database is locked');
    expect(startCollectionAdapters).toHaveBeenCalledTimes(1);
  });
});

describe('startBootRecoveryAndAdapters — D-319 auto-run switch-on notice', () => {
  const told = { outcome: 'noticed' as const, named: 2, switched_on: 0 };

  it('runs it once, after the signing identity boots behind the lock claim', async () => {
    const order: string[] = [];
    const autoRunSwitchOnNotice = vi.fn(async () => { order.push('notice'); return told; });
    await startBootRecoveryAndAdapters(makeOptions({
      bootSigningIdentity: vi.fn(async () => { order.push('identity'); }),
      collection: { startCollectionAdapters: vi.fn(async () => { order.push('collection'); }) },
      autoRunSwitchOnNotice,
    } as never));
    expect(autoRunSwitchOnNotice).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['identity', 'notice', 'collection']);
  });

  it('does not run without the lifecycle lock', async () => {
    const autoRunSwitchOnNotice = vi.fn(async () => told);
    await startBootRecoveryAndAdapters(makeOptions({ lifecycle: undefined, autoRunSwitchOnNotice } as never));
    expect(autoRunSwitchOnNotice).not.toHaveBeenCalled();
  });

  it('says the owner was told, and nothing on a boot that told nobody', async () => {
    const warn = vi.fn();
    await startBootRecoveryAndAdapters(makeOptions({
      warn, autoRunSwitchOnNotice: vi.fn(async () => told),
    } as never));
    expect(warn).toHaveBeenCalledWith(
      '[auto-run] 2 recipe(s) on a timer are not switched on — the owner was told',
    );
    const both = vi.fn();
    await startBootRecoveryAndAdapters(makeOptions({
      warn: both, autoRunSwitchOnNotice: vi.fn(async () => ({ ...told, switched_on: 3 })),
    } as never));
    expect(both).toHaveBeenCalledWith(
      '[auto-run] 2 recipe(s) on a timer are not switched on, 3 were switched on — the owner was told',
    );

    for (const outcome of ['waiting', 'done', 'nothing_to_say'] as const) {
      const quiet = vi.fn();
      await startBootRecoveryAndAdapters(makeOptions({
        warn: quiet, autoRunSwitchOnNotice: vi.fn(async () => ({ outcome, named: 0, switched_on: 0 })),
      } as never));
      expect(quiet).not.toHaveBeenCalledWith(expect.stringContaining('[auto-run]'));
    }
  });

  it('survives a notice that throws, says the next boot retries it, and still starts the adapters', async () => {
    const warn = vi.fn();
    const startCollectionAdapters = vi.fn(async () => undefined);
    await expect(startBootRecoveryAndAdapters(makeOptions({
      warn, collection: { startCollectionAdapters },
      autoRunSwitchOnNotice: vi.fn(async () => { throw new Error('disk full'); }),
    } as never))).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith('[auto-run] switch-on notice failed, retrying next boot: disk full');
    expect(startCollectionAdapters).toHaveBeenCalledTimes(1);
  });
});
