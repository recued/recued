/** Storage-gate implementation.
 *
 *  Single-producer, single-consumer state machine. Usage is tracked as
 *  an opaque byte count — the gate never scans storage itself; callers
 *  (vault, shared_store, cache, audit, schedules) inform it via
 *  `setUsed` or incremental `addUsed` / `subUsed` each time they commit
 *  or evict a row.
 *
 *  Phase A ships the interface + wiring only. Phase B will plug in an
 *  eviction cascade (cache LRU → audit rotation → user-content block)
 *  that listens on the state-change events emitted here. */

import {
  MAX_RESERVE_FRACTION,
  MIN_RESERVE_BYTES,
  type CanWriteOptions,
  type DiskRoom,
  type GateConfig,
  type GateInfo,
  type StateChangeEvent,
  type StateChangeListener,
  type StorageGate,
  type StorageState,
  type WriteCheck,
} from './types.js';

export interface CreateGateOptions extends GateConfig {
  /** Time source — injectable for deterministic tests. */
  now?: () => number;
  /** ⛔ AUTHORITATIVE USAGE, PULLED INSTEAD OF PUSHED. When supplied, this is
   *  the surface's byte total and the internal `used` counter is never read.
   *
   *  WHY IT EXISTS. `used` is maintained by callers — `addUsed` on write,
   *  `setUsed` on re-anchor — and a caller that mutates the surface WITHOUT
   *  reporting it silently desynchronises the gate. That is not hypothetical:
   *  `audit-compaction` deletes audit rows through raw SQL and reports nothing,
   *  so the audit gate over-reported until the hourly retention pass
   *  re-anchored it. Once the pressure read-out surfaced `used_bytes` to the
   *  owner, that stale number became visible.
   *
   *  Threading a gate into every deleter would RELOCATE the obligation, not
   *  remove it — the next deleter forgets too. A provider removes it: the gate
   *  asks the source of truth, so no writer anywhere has to remember.
   *
   *  ⚠ MUST BE CHEAP. It is called on every read and every state recompute. The
   *  audit surface can afford it only because `readAuditUsageBytes` is an
   *  O(1) indexed row read backed by SQLite triggers; before that counter
   *  existed a provider would have meant a full table scan per call, which is
   *  far worse than the drift it fixes.
   *
   *  ⚠ A provider that throws or returns a non-finite/negative value falls back
   *  to the internal counter rather than corrupting the gate. */
  usageProvider?: () => number;
  /** D-403 — NO QUOTA OF ITS OWN: the disk's room is the limit. When supplied, `quota` and
   *  `reservePct` are not used (nor patched by `reconfigure`): the quota is what the surface holds
   *  plus the room the disk has left, and the state follows the disk's level, so the surface
   *  grows as far as the disk allows and no further. Read on every `info()`, like a usage
   *  provider, so a disk that fills from elsewhere shows without a write here. Must be cheap: the
   *  probe behind it is cached. A room that throws reads as unmeasured, which leaves the gate open. */
  room?: () => DiskRoom;
}

const DEFAULT_PRESSURE_RATIO = 0.8;

export const createStorageGate = (opts: CreateGateOptions): StorageGate => {
  const room = opts.room;
  let quota = room ? 0 : assertPositive(opts.quota, 'quota');
  let reservePct = room ? 0 : assertPct(opts.reservePct, 'reservePct');
  let pressureRatio = clampRatio(opts.pressureRatio ?? DEFAULT_PRESSURE_RATIO);
  const surface = opts.surface;
  const now = opts.now ?? (() => Date.now());

  /** The disk's room now; unmeasured when the probe throws or answers nonsense. */
  const roomNow = (): DiskRoom => {
    try {
      const value = room!();
      const headroom = value.headroom === null || (Number.isFinite(value.headroom) && value.headroom >= 0) ? value.headroom : null;
      return { headroom, level: value.level === 'low' || value.level === 'full' ? value.level : 'ok' };
    } catch {
      return { headroom: null, level: 'ok' };
    }
  };

  const usageProvider = opts.usageProvider;
  let used = 0;
  let state: StorageState = 'running';
  let haltReason: string | null = null;

  const listeners = new Set<StateChangeListener>();

  /** The surface's byte total: the provider when one is wired, else the
   *  caller-maintained counter. Every read of usage goes through here. */
  const currentUsed = (): number => {
    if (!usageProvider) return used;
    try {
      const value = usageProvider();
      return Number.isFinite(value) && value >= 0 ? value : used;
    } catch {
      // A broken provider must not take the gate down, and must not invent a
      // 0 — that reads as "empty". Fall back to the pushed counter, which is
      // stale but in the right neighbourhood.
      return used;
    }
  };

  const computeThresholds = () => {
    if (room) {
      // The surface may grow by the disk's room: its ceiling is what it holds plus that. An
      // unmeasured disk has no ceiling to show (0, which every reader takes as "no quota").
      const { headroom } = roomNow();
      const ceiling = headroom === null ? 0 : currentUsed() + headroom;
      return { reserve: 0, available: ceiling, pressureAt: ceiling, blockedAt: ceiling };
    }
    // ⛔ The floor is CLAMPED so it can never consume the whole quota. Without
    //    this, any quota at or below MIN_RESERVE_BYTES computed
    //    `available = 0`, and the gate blocks on `used >= blockedAt` — so an
    //    empty surface rejected every write, forever. See MAX_RESERVE_FRACTION.
    const desiredReserve = Math.max(MIN_RESERVE_BYTES, Math.floor(quota * (reservePct / 100)));
    const reserve = Math.min(desiredReserve, Math.floor(quota * MAX_RESERVE_FRACTION));
    const available = Math.max(0, quota - reserve);
    const pressureAt = Math.floor(available * pressureRatio);
    const blockedAt = available;
    return { reserve, available, pressureAt, blockedAt };
  };

  const buildInfo = (): GateInfo => {
    const t = computeThresholds();
    return {
      surface,
      state,
      used: currentUsed(),
      quota: room ? t.blockedAt : quota,
      ...(room ? { limit: 'disk' as const } : {}),
      reserve: t.reserve,
      available: t.available,
      pressureAt: t.pressureAt,
      blockedAt: t.blockedAt,
      haltReason,
    };
  };

  const emit = (event: StateChangeEvent) => {
    for (const l of listeners) {
      try { l(event); } catch { /* listener must not crash the gate */ }
    }
  };

  const recomputeState = () => {
    if (state === 'halted') return; // halt overrides everything
    let next: StorageState;
    if (room) {
      // The disk decides, never a ratio of a quota this surface does not have.
      const { level } = roomNow();
      next = level === 'full' ? 'writes_blocked' : level === 'low' ? 'pressure_managed' : 'running';
    } else {
      const t = computeThresholds();
      const u = currentUsed();
      if (u >= t.blockedAt) next = 'writes_blocked';
      else if (u >= t.pressureAt) next = 'pressure_managed';
      else next = 'running';
    }
    if (next !== state) {
      const previous = state;
      state = next;
      emit({ previous, next, info: buildInfo(), at: now() });
    }
  };

  const setUsed = (bytes: number) => {
    if (!Number.isFinite(bytes) || bytes < 0) {
      throw new RangeError(`gate(${surface}).setUsed: bytes must be a non-negative finite number`);
    }
    // ⚠ THE COUNTER IS MAINTAINED EVEN UNDER A PROVIDER, and that is load
    // bearing rather than tidy-mindedness. It is the FALLBACK `currentUsed`
    // returns when the provider throws or answers nonsense. The first cut
    // skipped the write under a provider, which made `used` permanently 0 — so
    // the fallback reported an EMPTY surface, the most dangerous wrong answer
    // (it clears pressure and unblocks writes on a full disk). The mutation
    // that replaced the fallback with a literal 0 passed every test, because
    // the fixture made both branches agree.
    used = bytes;
    recomputeState();
  };

  const addUsed = (delta: number) => {
    if (!Number.isFinite(delta)) {
      throw new RangeError(`gate(${surface}).addUsed: delta must be finite`);
    }
    used = Math.max(0, used + delta);
    recomputeState();
  };

  const subUsed = (delta: number) => {
    addUsed(-Math.abs(delta));
  };

  const canWrite = (bytes: number, options: CanWriteOptions = {}): WriteCheck => {
    if (!Number.isFinite(bytes) || bytes < 0) {
      throw new RangeError(`gate(${surface}).canWrite: bytes must be a non-negative finite number`);
    }
    const info = buildInfo();

    if (state === 'halted') {
      return { ok: false, reason: 'halted', info };
    }

    const reserveClass = !!options.reserve;
    if (room) {
      // At the floor nothing more is stored; below it, a write the disk has no room for is
      // refused. An unmeasured disk takes the write: the probe failing is not the disk filling.
      const { headroom, level } = roomNow();
      if (level === 'full') return { ok: false, reason: 'writes_blocked', info };
      if (headroom !== null && bytes > headroom) return { ok: false, reason: 'storage_pressure', info };
      return { ok: true, info };
    }
    const ceiling = reserveClass ? info.quota : info.blockedAt;
    const projected = currentUsed() + bytes;

    if (projected > ceiling) {
      return {
        ok: false,
        reason: reserveClass ? 'halted' : state === 'writes_blocked' ? 'writes_blocked' : 'storage_pressure',
        info,
      };
    }

    // Within ceiling but we are in pressure_managed — writes still accepted.
    return { ok: true, info };
  };

  const reconfigure = (patch: Partial<Pick<GateConfig, 'quota' | 'reservePct' | 'pressureRatio'>>) => {
    // A disk-limited surface has no quota or reserve of its own to patch.
    if (patch.quota !== undefined && !room) quota = assertPositive(patch.quota, 'quota');
    if (patch.reservePct !== undefined && !room) reservePct = assertPct(patch.reservePct, 'reservePct');
    if (patch.pressureRatio !== undefined) pressureRatio = clampRatio(patch.pressureRatio);
    recomputeState();
  };

  const halt = (reason: string) => {
    if (state === 'halted') {
      haltReason = reason;
      return;
    }
    const previous = state;
    state = 'halted';
    haltReason = reason;
    emit({ previous, next: 'halted', info: buildInfo(), at: now() });
  };

  const resume = () => {
    if (state !== 'halted') return;
    haltReason = null;
    state = 'running';
    recomputeState();
    if (state === 'running') {
      emit({ previous: 'halted', next: 'running', info: buildInfo(), at: now() });
    }
  };

  const onStateChange = (listener: StateChangeListener): (() => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };

  return {
    // ⚠ A provider-backed surface can change with NO call into the gate (a raw
    // DELETE elsewhere), so its state is recomputed at read time — that is what
    // makes `info().state` agree with `info().used`. Surfaces without a
    // provider keep the previous behaviour exactly: no recompute on read.
    info: () => {
      if (usageProvider || room) recomputeState();
      return buildInfo();
    },
    setUsed,
    addUsed,
    subUsed,
    canWrite,
    reconfigure,
    halt,
    resume,
    onStateChange,
  };
};

const assertPositive = (n: number, field: string): number => {
  if (!Number.isFinite(n) || n <= 0) {
    throw new RangeError(`${field} must be a positive finite number (got ${n})`);
  }
  return n;
};

const assertPct = (n: number, field: string): number => {
  if (!Number.isFinite(n) || n < 0 || n > 100) {
    throw new RangeError(`${field} must be in [0, 100] (got ${n})`);
  }
  return n;
};

const clampRatio = (n: number): number => {
  if (!Number.isFinite(n) || n <= 0 || n >= 1) {
    throw new RangeError(`pressureRatio must be in (0, 1) (got ${n})`);
  }
  return n;
};
