export type BootCommandProfile =
  | 'none'
  | 'daemon'
  | 'pair'
  | 'audit'
  | 'llm'
  | 'archive'
  | 'update'
  /** D-212 §7.11 — re-create an unopenable keyfile from the recovery key. Its
   *  own profile because it must run when the server cannot boot. */
  | 'recover-keyfile'
  /** D-212 — re-seal the keyfile under a new passphrase. Separate from
   *  recovery: it keeps the identity, and needs no recovery key. */
  | 'rotate-passphrase'
  /** D-178 — the outer supervisor's verdict. Its own profile because it must run
   *  when the LIVE binary cannot start at all; `recued.old` executes it. */
  | 'report-boot-failure'
  /** The outer supervisor `recued start` runs on Windows. Its own profile for
   *  the same reason: it outlives every update, so it must load nothing from
   *  the install directory beyond its own executable. */
  | 'supervise'
  | 'revert-release'
  | 'self-test'
  /** Owner-facing diagnosis of an install that will not start or will not pair.
   *  Its own profile for the same reason as its siblings above: it must run when
   *  the server cannot boot, so it may boot nothing itself. */
  | 'doctor'
  /** D-348 §8 slice 0 — prints what the dark measure kept. Its own profile because, like `doctor`, it only opens
   *  the database (read-only) and boots nothing. */
  | 'measure'
  | 'update-lease'
  | 'release-floor'
  /** D-403 slice 3 — compact the database with the server stopped. Its own profile because it opens
   *  the realm alone, holding off a server's start and an update while it works. */
  | 'compact'
  /** The server's folder-watch process (`collections/file/watch-host.ts`). Its
   *  own profile because it must open nothing: it only watches folders. */
  | 'watch-host'
  | 'restore-drill-worker'
  /** The contract key each AI app's `recued --mcp` runs under (`mcp-app-keys.ts`). */
  | 'mcp-key'
  /** D-418 — the MCP servers in the owner's AI apps. Its own profile because it reads their settings files and opens
   *  nothing of Recued's. */
  | 'mcp-scan'
  | 'mcp'
  | 'serve'
  | 'command';

export interface BootProfileInput {
  subcommand?: string;
  version: boolean;
  help?: boolean;
  mcp: boolean;
}

export interface BootTraceEvent {
  tag: 'recued.boot';
  entrypoint: string;
  profile: BootCommandProfile;
  phase: string;
  elapsed_ms: number;
  db_open_attempted: boolean;
  cpu_user_ms?: number;
  cpu_system_ms?: number;
  command?: string;
  detail?: string;
}

export interface BootTrace {
  enabled: boolean;
  mark: (phase: string, detail?: string) => void;
  markImport: (specifier: string) => void;
  markDbOpenAttempted: (detail?: string) => void;
  finish: (phase?: string, detail?: string) => void;
}

export interface BootTraceOptions {
  entrypoint: string;
  profile: BootCommandProfile;
  command?: string;
  env?: Record<string, string | undefined>;
  now?: () => number;
  /** Read only when both boot tracing and RECUED_BOOT_TRACE_CPU=1 are enabled. */
  cpuUsage?: () => { user: number; system: number };
  sink?: (line: string) => void;
}

const DAEMON_SUBCOMMANDS = new Set([
  'start',
  'stop',
  'status',
  'restart',
  'logs',
  'auth-status',
  'unlock',
  'lock',
]);

const defaultNow = (): number => Date.now();

const defaultSink = (line: string): void => {
  process.stderr.write(`${line}\n`);
};

export const isBootTraceEnabled = (
  env: Record<string, string | undefined> = process.env,
): boolean => env.RECUED_BOOT_TRACE === '1';

export const classifyBootProfile = (input: BootProfileInput): BootCommandProfile => {
  if (input.version || input.help) return 'none';
  if (input.mcp) return 'mcp';
  if (!input.subcommand || input.subcommand === 'serve') return 'serve';
  if (DAEMON_SUBCOMMANDS.has(input.subcommand)) return 'daemon';
  if (input.subcommand === 'pair') return 'pair';
  if (input.subcommand === 'audit') return 'audit';
  if (input.subcommand === 'llm') return 'llm';
  if (input.subcommand === 'mcp-key') return 'mcp-key';
  if (input.subcommand === 'mcp-scan') return 'mcp-scan';
  if (input.subcommand === 'archive') return 'archive';
  if (input.subcommand === 'update') return 'update';
  if (input.subcommand === 'recover-keyfile') return 'recover-keyfile';
  if (input.subcommand === 'rotate-passphrase') return 'rotate-passphrase';
  if (input.subcommand === 'report-boot-failure') return 'report-boot-failure';
  if (input.subcommand === 'supervise') return 'supervise';
  // The `docker-thin` launcher's half of the same supervisor pair — see
  // `cli-context/revert-release.ts`. Its own profile rather than `command`
  // because, like its sibling, it must open nothing and boot nothing.
  if (input.subcommand === 'revert-release') return 'revert-release';
  // The installer's post-swap probe. Its own profile because, like its siblings,
  // it must boot nothing — the whole point is to load ONE thing and see if it
  // works.
  if (input.subcommand === 'self-test') return 'self-test';
  if (input.subcommand === 'doctor') return 'doctor';
  if (input.subcommand === 'measure') return 'measure';
  if (input.subcommand === 'update-lease') return 'update-lease';
  if (input.subcommand === 'release-floor') return 'release-floor';
  if (input.subcommand === 'compact') return 'compact';
  if (input.subcommand === 'watch-host') return 'watch-host';
  if (input.subcommand === 'restore-drill-worker') return 'restore-drill-worker';
  return 'command';
};

export const createBootTrace = (options: BootTraceOptions): BootTrace => {
  const enabled = isBootTraceEnabled(options.env);
  const now = options.now ?? defaultNow;
  const sink = options.sink ?? defaultSink;
  const startedAt = now();
  const cpuUsage = options.cpuUsage ?? (() => process.cpuUsage());
  const startedCpu = enabled && (options.env ?? process.env).RECUED_BOOT_TRACE_CPU === '1' ? cpuUsage() : undefined;
  let dbOpenAttempted = false;
  let finished = false;

  const emit = (phase: string, detail?: string): void => {
    if (!enabled) return;
    const cpu = startedCpu ? cpuUsage() : undefined;
    const event: BootTraceEvent = {
      tag: 'recued.boot',
      entrypoint: options.entrypoint,
      profile: options.profile,
      phase,
      elapsed_ms: Math.max(0, Math.round(now() - startedAt)),
      db_open_attempted: dbOpenAttempted,
      ...(cpu && startedCpu ? {
        cpu_user_ms: Math.max(0, Math.round((cpu.user - startedCpu.user) / 1000)),
        cpu_system_ms: Math.max(0, Math.round((cpu.system - startedCpu.system) / 1000)),
      } : {}),
      ...(options.command ? { command: options.command } : {}),
      ...(detail ? { detail } : {}),
    };
    sink(`[recued boot] ${JSON.stringify(event)}`);
  };

  const trace: BootTrace = {
    enabled,
    mark: emit,
    markImport: (specifier) => emit('import', specifier),
    markDbOpenAttempted: (detail) => {
      dbOpenAttempted = true;
      emit('db-open-attempted', detail);
    },
    finish: (phase = 'complete', detail) => {
      if (finished) return;
      finished = true;
      emit(phase, detail);
    },
  };

  emit('trace-start');
  return trace;
};
