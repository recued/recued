/** Signal listener (Phase C).
 *
 *  Maps process signals to lifecycle events. Replaces the ad-hoc
 *  SIGINT/SIGTERM handlers currently registered in `bin.ts` — the
 *  composition root installs one listener and everything flows
 *  through it.
 *
 *  Mapping:
 *    SIGTERM / SIGINT  → graceful drain with intent=shutdown
 *    SIGHUP            → hot-reload runtime config (no drain), or a
 *                         graceful drain when the window the server was
 *                         started in has been closed
 *    SIGUSR1           → dump lifecycle snapshot (debug)
 *    SIGUSR2           → graceful drain with intent=restart, so a
 *                         supervised server comes back under its
 *                         supervisor (`recued restart`)
 *    uncaughtException → record last_crash, exit 1 (no drain —
 *                         process state is unreliable)
 *
 *  The listener is a thin dispatcher: each event invokes a
 *  caller-provided callback. Idempotency and error-swallow live in
 *  the callback (e.g. drain coalesces; uncaughtException handler
 *  calls process.exit after best-effort write).
 */

import { windowClosed } from './window-closed.js';

export type SignalLogger = (
  level: 'info' | 'warn' | 'error',
  msg: string,
  data?: Record<string, unknown>,
) => void;

export interface SignalListenerDeps {
  /** Called for SIGTERM / SIGINT, and for SIGHUP from a window that was
   *  closed. Should kick off the drain pipeline.
   *  The callback returns a Promise the listener awaits before
   *  calling process.exit (with the code supplied by the callback). */
  onShutdown: (reason: string) => Promise<void>;
  /** Called for SIGHUP. Should re-read config.toml and apply live
   *  runtime deltas. Absent → SIGHUP logs only. */
  onReload?: (reason: string) => Promise<void>;
  /** Whether SIGHUP came from closing the window. Injected for tests. */
  windowClosed?: () => Promise<boolean>;
  /** Called for SIGUSR1. Should log the current lifecycle snapshot.
   *  Absent → SIGUSR1 logs a default "received" line. */
  onDumpSnapshot?: () => void;
  /** Called for SIGUSR2. Should drain and exit with the supervisor's
   *  RESTART code, which every supervisor relaunches on. Absent → SIGUSR2
   *  logs only. */
  onRestart?: (reason: string) => Promise<void>;
  /** Called on uncaughtException / unhandledRejection. Should write
   *  a `last_crash` entry and persist audit. Listener exits 1 after
   *  the callback resolves (or rejects — we exit regardless). */
  onUncaughtException: (err: Error, origin: string) => Promise<void>;
  /** Emit logs for every handled signal. */
  log?: SignalLogger;
  /** process.exit wrapper — injected for tests. */
  exit?: (code: number) => void;
  /** process object wrapper — injected for tests. */
  processRef?: NodeJS.Process;
}

export interface SignalListener {
  /** Register every handler on `process`. Calling `install` twice is
   *  a no-op. */
  install(): void;
  /** Unregister every handler this listener installed. Safe to call
   *  when not installed. */
  uninstall(): void;
  /** True between `install()` and `uninstall()`. */
  readonly installed: boolean;
}

const noopLog: SignalLogger = () => { /* silence */ };

export const createSignalListener = (
  deps: SignalListenerDeps,
): SignalListener => {
  const log = deps.log ?? noopLog;
  const exit = deps.exit ?? ((c: number) => process.exit(c));
  const proc = deps.processRef ?? process;

  let installed = false;

  // Track handlers so we can deregister cleanly.
  type HandlerEntry = { event: string; handler: (...args: unknown[]) => void };
  const registered: HandlerEntry[] = [];

  const register = (
    event: 'SIGTERM' | 'SIGINT' | 'SIGHUP' | 'SIGUSR1' | 'SIGUSR2' | 'uncaughtException' | 'unhandledRejection',
    handler: (...args: unknown[]) => void,
  ): void => {
    proc.on(event, handler);
    registered.push({ event, handler });
  };

  const handleShutdownSignal = (signal: 'SIGTERM' | 'SIGINT' | 'SIGHUP') => {
    log('info', 'shutdown signal received', { signal });
    void deps
      .onShutdown(signal)
      .catch((err) => {
        log('error', 'onShutdown callback rejected', { err: errShape(err) });
      });
    // We DO NOT exit here — the drain path calls process.exit via the
    // supervisor handoff. This keeps the listener generic: shutdown
    // mode decides its own exit code.
  };

  const handleHangUp = async (): Promise<void> => {
    if (await (deps.windowClosed?.() ?? windowClosed(proc))) {
      handleShutdownSignal('SIGHUP');
      return;
    }
    log('info', 'reload signal received', { signal: 'SIGHUP' });
    if (deps.onReload) {
      void deps
        .onReload('SIGHUP')
        .catch((err) => {
          log('error', 'onReload callback rejected', { err: errShape(err) });
        });
    }
  };

  const handleRestartSignal = () => {
    log('info', 'restart signal received', { signal: 'SIGUSR2' });
    if (deps.onRestart) {
      void deps
        .onRestart('SIGUSR2')
        .catch((err) => {
          log('error', 'onRestart callback rejected', { err: errShape(err) });
        });
    }
  };

  const handleDumpSignal = () => {
    log('info', 'dump signal received', { signal: 'SIGUSR1' });
    try {
      deps.onDumpSnapshot?.();
    } catch (err) {
      log('error', 'onDumpSnapshot callback threw', { err: errShape(err) });
    }
  };

  // ⛔ What fails while it goes down starts nothing new. It was logged, the log line failed in its turn, and `exit` below
  // never got its turn: 140,000 errors in 22 seconds once nobody read the output (2027-01-01).
  let goingDown = false;
  const handleFatal = async (err: Error, origin: string) => {
    if (goingDown) return;
    goingDown = true;
    log('error', 'uncaught exception — exiting 1', {
      origin,
      err: errShape(err),
    });
    try {
      await deps.onUncaughtException(err, origin);
    } catch (cbErr) {
      log('error', 'onUncaughtException callback rejected', {
        err: errShape(cbErr),
      });
    }
    exit(1);
  };

  return {
    get installed() {
      return installed;
    },

    install() {
      if (installed) return;
      installed = true;

      register('SIGTERM', () => handleShutdownSignal('SIGTERM'));
      register('SIGINT', () => handleShutdownSignal('SIGINT'));
      register('SIGHUP', () => { void handleHangUp(); });
      register('SIGUSR1', () => handleDumpSignal());
      register('SIGUSR2', () => handleRestartSignal());

      register('uncaughtException', ((err: Error, origin: string) => {
        void handleFatal(err, origin);
      }) as (...args: unknown[]) => void);
      register('unhandledRejection', ((reason: unknown) => {
        const err = reason instanceof Error
          ? reason
          : new Error(`unhandledRejection: ${String(reason)}`);
        void handleFatal(err, 'unhandledRejection');
      }) as (...args: unknown[]) => void);
    },

    uninstall() {
      if (!installed) return;
      installed = false;
      for (const { event, handler } of registered) {
        proc.off(event as Parameters<NodeJS.Process['off']>[0], handler);
      }
      registered.length = 0;
    },
  };
};

const errShape = (err: unknown): unknown => {
  if (err instanceof Error) {
    return { name: err.name, message: err.message };
  }
  return err;
};
