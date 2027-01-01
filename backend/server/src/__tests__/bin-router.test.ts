import { spawn, spawnSync, type SpawnSyncOptionsWithStringEncoding } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import type { BootTraceEvent } from '../cli/boot-trace.js';
import { formatUrlList } from '../cli/url-enumerate.js';
import { serverEntry } from './helpers/server-bundle.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..', '..', '..', '..');
const binPath = join(repoRoot, 'backend/server/src/bin.ts');
const serveEntryPath = join(repoRoot, 'backend/server/src/serve-entry.ts');
const serverTsconfigPath = join(repoRoot, 'backend/server/tsconfig.json');
const moduleLoadRecorderPath = join(
  repoRoot,
  'backend/server/src/__tests__/helpers/module-load-recorder.mjs',
);

let tmp: string | undefined;

afterEach(() => {
  if (tmp) rmSync(tmp, { recursive: true, force: true });
  tmp = undefined;
});

const makeTmp = (): string => {
  tmp = mkdtempSync(join(tmpdir(), 'recued-bin-router-'));
  return tmp;
};

/** How long one synchronous child (`node --import tsx bin.ts …`, `npx tsx -e …`) may run.
 *  ⚠ Was 20 s for `runBin` and 10 s for the two inline imports. A full sweep runs at the lowest
 *  CPU priority, and at load ~15 with memory in swap importing serve-entry went past 10 s: the
 *  child was stopped and came back as "expected 143 to be +0" (sweep at `dd8839641`,
 *  2026-10-22). This file took 293 s in that sweep and 28 s alone. */
const CHILD_LIMIT_MS = 90_000;
/** A test's own bound for `children` synchronous runs, plus its checks. ⚠ Vitest fails a
 *  synchronous test that ran past its timeout even though its timer could not fire while the
 *  child blocked, so the bound must cover every child the test waits on. */
const forChildren = (children: number): number => children * CHILD_LIMIT_MS + 30_000;

/** `spawnSync` under `CHILD_LIMIT_MS`. A child the limit stops fails in words: spawnSync reports
 *  it as `ETIMEDOUT`, while the exit code it leaves (143 here) says nothing about why. */
const spawnChild = (command: string, args: string[], options: SpawnSyncOptionsWithStringEncoding) => {
  const result = spawnSync(command, args, { ...options, timeout: CHILD_LIMIT_MS });
  if ((result.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT') {
    throw new Error(`the child was still running after ${CHILD_LIMIT_MS / 1000} s and was stopped: a hang, or a machine too loaded to start it (${command} ${args[0] ?? ''})`);
  }
  return result;
};

const runBin = (
  args: string[],
  /** `input` is what the child reads on stdin, as a piped key is. */
  options: { env?: Record<string, string | undefined>; loaderTracePath?: string; input?: string } = {},
) => spawnChild(
  process.execPath,
  [
    '--import',
    'tsx',
    ...(options.loaderTracePath ? ['--loader', moduleLoadRecorderPath] : []),
    binPath,
    ...args,
  ],
  {
    cwd: repoRoot,
    encoding: 'utf8',
    ...(options.input !== undefined ? { input: options.input } : {}),
    env: {
      ...process.env,
      TSX_TSCONFIG_PATH: serverTsconfigPath,
      ...options.env,
      ...(options.loaderTracePath ? { RECUED_MODULE_LOAD_TRACE: options.loaderTracePath } : {}),
    },
  },
);

const parseBootTrace = (stderr: string): BootTraceEvent[] =>
  stderr
    .split('\n')
    .filter((line) => line.startsWith('[recued boot] '))
    .map((line) => JSON.parse(line.slice('[recued boot] '.length)) as BootTraceEvent);

interface ModuleLoadEntry {
  specifier: string;
  parentURL?: string;
  url: string;
}

const readModuleLoads = (path: string): ModuleLoadEntry[] => {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as ModuleLoadEntry);
};

const moduleLoadValues = (entry: ModuleLoadEntry): string[] => [
  entry.specifier,
  entry.parentURL ?? '',
  entry.url,
];

const loadedModuleMatches = (entry: ModuleLoadEntry, predicate: (value: string) => boolean): boolean =>
  moduleLoadValues(entry).some(predicate);

const seedPairHome = (dir: string): string => {
  const home = join(dir, 'home');
  const stateDir = join(home, '.recued');
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(
    join(stateDir, 'state.json'),
    JSON.stringify({ public_ip: { ip: '203.0.113.42', fetched_at: Date.now() } }),
    'utf8',
  );
  return home;
};

const normalizePairOutput = (stdout: string): string =>
  stdout
    .replace(/\r\n/g, '\n')
    .replace(/Pairing code: [2-9A-HJ-NP-Za-km-z]{8}\s+\(TTL\s+\d+\s+min\)/g, 'Pairing code: <code> (TTL <ttl>)')
    .replace(/\?code=[2-9A-HJ-NP-Za-km-z]{8}/g, '?code=<code>');

/** One `Server reachable at:` row, its padding collapsed: the column follows the longest address
 *  (`formatUrlList`), so one new address can re-pad every row. */
const URL_ROW = /^\s+(\S+:\/\/\S+)\s+(configured|this machine|LAN|public IP)\s*$/;

/** Two runs' `pair generate` output, normalized, each keeping only the LAN rows both printed, in its
 *  own order. The machine's network interfaces are not the test's to hold still: one that came up
 *  between the runs (`http://192.168.215.0:8123`, a virtual machine's bridge, in the sweep at
 *  `e3fd7d5cb`) is a change in the machine, not in the output. */
const comparablePairOutputs = (first: string, second: string): [string, string] => {
  const rows = (stdout: string): string[] => normalizePairOutput(stdout).split('\n')
    .map((line) => line.replace(URL_ROW, '$1 $2'));
  const isLan = (line: string): boolean => /^\S+:\/\/\S+ LAN$/.test(line);
  const [a, b] = [rows(first), rows(second)];
  const shared = (mine: string[], other: string[]): string =>
    mine.filter((line) => !isLan(line) || other.includes(line)).join('\n');
  return [shared(a, b), shared(b, a)];
};

const seedAuditDb = (dbPath: string): void => {
  const db = new Database(dbPath);
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS audit_entries (key TEXT NOT NULL PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS audit_activities (key TEXT NOT NULL PRIMARY KEY, data TEXT NOT NULL);
    `);
    const entryInsert = db.prepare(`INSERT INTO audit_entries (key, data) VALUES (?, ?)`);
    const activityInsert = db.prepare(`INSERT INTO audit_activities (key, data) VALUES (?, ?)`);
    const entries = [
      {
        run_id: 'run-old',
        recipe_id: 'recipe-b',
        recipe_hash: 'hash-b',
        started_at: 1_700_000_000_000,
        finished_at: 1_700_000_000_120,
        duration_ms: 120,
        commit_status: 'failed',
        config_snapshot: {},
        errors: [{ code: 'boom', message: 'failed', source_step: 'step-1' }],
        trigger_url: null,
        trigger_source: 'manual',
        instance_id: 'srv-old',
      },
      {
        run_id: 'run-new',
        recipe_id: 'recipe-a',
        recipe_hash: 'hash-a',
        started_at: 1_700_000_001_000,
        finished_at: 1_700_000_001_345,
        duration_ms: 345,
        commit_status: 'succeeded',
        config_snapshot: { threshold: 3 },
        errors: [],
        trigger_url: null,
        trigger_source: 'auto_run',
        instance_id: 'srv-22223333',
      },
    ];
    const activities = [
      {
        activity_id: 'act-old',
        timestamp: 1_700_000_000_500,
        action: 'server_boot',
        target: 'server',
        detail: 'port=7717',
      },
      {
        activity_id: 'act-new',
        timestamp: 1_700_000_001_500,
        action: 'audit_export',
        target: 'audit',
        detail: 'format=json',
      },
    ];
    for (const entry of entries) {
      entryInsert.run(entry.run_id, JSON.stringify(entry));
    }
    for (const activity of activities) {
      activityInsert.run(activity.activity_id, JSON.stringify(activity));
    }
  } finally {
    db.close();
  }
};

const seedAuthDb = (dbPath: string): void => {
  const db = new Database(dbPath);
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS server_config (key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
    db.prepare(`INSERT OR REPLACE INTO server_config (key, value) VALUES ('realm_token', ?)`)
      .run('realm-test');
  } finally {
    db.close();
  }
};

const cleanLlmEnv = {
  RECUED_LLM_PROVIDER: '',
  RECUED_LLM_MODEL: '',
  RECUED_LLM_API_KEY: '',
  RECUED_LLM_BASE_URL: '',
  RECUED_LLM_SLOT2_PROVIDER: '',
  RECUED_LLM_SLOT2_MODEL: '',
  RECUED_LLM_SLOT2_API_KEY: '',
  RECUED_LLM_SLOT2_BASE_URL: '',
};

const archiveKeyHex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const forbiddenLoadedModule = (entry: ModuleLoadEntry): boolean =>
  loadedModuleMatches(entry, (value) =>
    value.includes('better-sqlite3') ||
    value.endsWith('/backend/server/src/server.ts') ||
    value.endsWith('/server.js') ||
    value.includes('/composition/bin/'),
  );

const serveRuntimeLoadedModule = (entry: ModuleLoadEntry): boolean =>
  loadedModuleMatches(entry, (value) =>
    value.endsWith('/backend/server/src/serve-entry.ts') ||
    value.endsWith('/backend/server/src/serve-entry.js') ||
    value.endsWith('/backend/server/src/server.ts') ||
    value.endsWith('/backend/server/src/server.js') ||
    value.includes('/backend/server/src/serve/') ||
    value.includes('/backend/server/src/path-listener') ||
    value.includes('/backend/server/src/listener-coordinator') ||
    value.includes('/backend/server/src/background-services'),
  );

interface ProfileBoundaryOptions {
  allowedCommands?: string[];
  allowedContexts: string[];
  allowCompositionBin?: boolean;
  allowMcpServer?: boolean;
  forbiddenLoadedValue?: (value: string, entry: ModuleLoadEntry) => boolean;
}

const profileBoundaryForbiddenLoadedModule = (
  entry: ModuleLoadEntry,
  options: ProfileBoundaryOptions,
): boolean => {
  if (serveRuntimeLoadedModule(entry)) return true;
  return loadedModuleMatches(entry, (value) => {
    if (!options.allowCompositionBin && value.includes('/backend/server/src/composition/bin/')) {
      return true;
    }
    if (!options.allowMcpServer && value.includes('/backend/server/src/mcp-server.')) {
      return true;
    }
    if (options.forbiddenLoadedValue?.(value, entry)) {
      return true;
    }

    const contextMatch = value.match(/\/backend\/server\/src\/cli-context\/([^/.]+)\.(?:ts|js)$/);
    const contextName = contextMatch?.[1];
    if (contextName && !options.allowedContexts.includes(contextName)) return true;

    const commandMatch = value.match(/\/backend\/server\/src\/commands\/([^/.]+)\.(?:ts|js)$/);
    const commandName = commandMatch?.[1];
    if (commandName && !(options.allowedCommands ?? []).includes(commandName)) {
      return true;
    }

    return false;
  });
};

const backendServerSourceValue = (value: string, source: string): boolean =>
  value.includes(`/backend/server/src/${source}.ts`) ||
  value.includes(`/backend/server/src/${source}.js`) ||
  value.includes(`/backend/server/src/${source}-`) ||
  value.includes(`/backend/server/src/${source}/`);

const contextParentValue = (entry: ModuleLoadEntry, contextName: string): string =>
  entry.parentURL?.includes(`/backend/server/src/cli-context/${contextName}.ts`) ||
    entry.parentURL?.includes(`/backend/server/src/cli-context/${contextName}.js`)
    ? entry.specifier
    : '';

const stopProcessGroup = (pid: number | undefined, signal: NodeJS.Signals): void => {
  if (!pid) return;
  try {
    process.kill(-pid, signal);
  } catch {
    try { process.kill(pid, signal); } catch { /* already gone */ }
  }
};

/** A boot helper asks its server to stop after this, and kills it this long after starting:
 *  THREE BOUNDS, ONE ORDER — stop (100 s) < kill (120 s) < the test's own bound (`forBoots`). */
const BOOT_STOP_MS = 100_000;
const BOOT_KILL_MS = 120_000;
/** A test's own bound for `boots` server boots, each killed by `BOOT_KILL_MS` at the latest.
 *  ⚠ The --mcp tests had 25 s and 60 s, below their helper's 100 s stop: under load the test
 *  timed out first and failed as "Test timed out" instead of naming the slow boot. */
const forBoots = (boots: number): number => boots * BOOT_KILL_MS + 60_000;

/** Once it is up, nobody reads its output any more, and it is asked to stop. */
const runServeUntilBanner = (dbPath: string): Promise<{
  stdout: string;
  stderr: string;
  timedOut: boolean;
  code: number | null;
}> => serverEntry().then((entry) => new Promise((resolve) => {
  // ⛔ THE BOOT OWNS ITS INSTALL. `serve` holds the update lease at
  // `dirname(<its binary>)/recued-update.lock` while it starts, and on the
  // default channel under tsx that binary is the Node runtime every spawned boot
  // on the machine shares: `last-start-error`'s boot, checking the lease
  // meanwhile, exited 4 — "an update is in progress on this install" (2 of 2
  // runs, 2026-10-09). On `docker-thin` the binary is `RECUED_BIN_DIR/recued`,
  // so a bin dir beside the realm makes the lease this boot's own, as in
  // `d-261-boot.test.ts`. ⚠ Since `updateLeasePathForInstall` (2026-10-09) the
  // default channel under tsx takes no lease at all
  // (`unpackaged-update-lease.test.ts`); `docker-thin` keeps this boot on a
  // channel that still takes one, in a folder of its own.
  const binDir = join(dirname(dbPath), 'bin');
  mkdirSync(binDir, { recursive: true });
  const child = spawn(
    process.execPath,
    [
      ...entry,
      'serve',
      '--db',
      dbPath,
      '--port',
      '0',
    ],
    {
      cwd: repoRoot,
      detached: true,
      env: {
        ...process.env,
        TSX_TSCONFIG_PATH: serverTsconfigPath,
        RECUED_BOOT_TRACE: '1',
        RECUED_DISTRIBUTION_CHANNEL: 'docker-thin',
        RECUED_BIN_DIR: binDir,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );

  let stdout = '';
  let stderr = '';
  let stopping = false;
  let timedOut = false;

  const requestStop = (): void => {
    if (stopping) return;
    stopping = true;
    stopProcessGroup(child.pid, 'SIGTERM');
  };

  // ⚠ A CEILING, NOT A DEFECT — RAISED 2026-08-10 (D-234 § 234.4 slice 2). This
  // wall bounds a FULL cold server boot (under tsx, then): D-212 identity-key generation,
  // SQLite open + migrations, the calendar stack, the MCP transport, then the
  // listener bind. At 10s it was already marginal — the same assertion failed at
  // 10,103ms in a CLEAN-HEAD worktree run earlier that day with none of these
  // changes present, and it had been failing intermittently under full-suite
  // parallelism for longer. It also passes on a good run at the old wall, which
  // is the definition of measuring the machine rather than the code.
  //
  // ⛔ The boot itself is HEALTHY: driven directly it progresses normally through
  // every stage and binds. A wall this close to the honest cost of the work
  // measures load, and a test that reds on someone else's build is one people
  // learn to ignore. Kept generous rather than removed, so a genuinely HUNG boot
  // still fails.
  const forceStop = setTimeout(() => {
    stopProcessGroup(child.pid, 'SIGKILL');
  }, BOOT_KILL_MS);
  forceStop.unref();

  const timeout = setTimeout(() => {
    timedOut = true;
    requestStop();
    // ⛔⛔ RAISED 25s → 100s (D-269 REV 26). THIS is the bound that actually
    // failed: with the vitest per-test timeout raised, the test ran to
    // completion and reported `timedOut === true` — the SPAWNED boot had blown
    // its OWN budget, which the outer timeout had been masking all along.
    // ⚠ THREE BOUNDS, ONE ORDER: inner timeout (100s) < SIGKILL (120s) < the
    // per-test vitest bound (`forBoots`, 180s for one). Invert any pair and the failure stops
    // naming its own cause — the invariant `d-261-boot` documents for its pair.
  }, BOOT_STOP_MS);

  const stopOnceUp = (): void => {
    // The banner comes a moment before its stop handler, and this line after it.
    if (!stderr.includes('"phase":"dispatch-complete"') || !stdout.includes('Recued Server')
      || !stdout.includes('[listener] path listener bound')) return;
    child.stdout.destroy();
    child.stderr.destroy();
    requestStop();
  };
  child.stdout.on('data', (chunk: Buffer) => {
    stdout += chunk.toString('utf8');
    stopOnceUp();
  });
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8');
    stopOnceUp();
  });
  child.once('exit', (code) => {
    clearTimeout(timeout);
    clearTimeout(forceStop);
    resolve({ stdout, stderr, timedOut, code });
  });
}));

const stdoutHasJsonRpcId = (stdout: string, id: number): boolean => {
  return stdout
    .split('\n')
    .filter(Boolean)
    .some((line) => {
      try {
        return (JSON.parse(line) as { id?: unknown }).id === id;
      } catch {
        return false;
      }
    });
};

const parseJsonRpcLines = (stdout: string): Array<Record<string, unknown>> =>
  stdout
    .split('\n')
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as Record<string, unknown>];
      } catch {
        return [];
      }
    });

const runMcpUntilToolsList = (
  /** `null` passes no `--db`, so the realm lands at the standard path: under
   *  the HOME / XDG_DATA_HOME / LOCALAPPDATA a test gives in `options.env`. */
  dbPath: string | null,
  /** D-228 — `token` appends `--token <bearer>` so a boot can carry a contract.
   *  Without it the server offers nothing (slice 6), which is its own test. */
  options: { loaderTracePath?: string; token?: string; env?: Record<string, string> } = {},
): Promise<{
  stdout: string;
  stderr: string;
  timedOut: boolean;
  exitCode: number | null;
}> => (options.loaderTracePath
  // A traced boot records which source modules load, so it boots from source.
  ? Promise.resolve(['--import', 'tsx', '--loader', moduleLoadRecorderPath, binPath])
  : serverEntry()).then((entry) => new Promise((resolve) => {
  const child = spawn(
    process.execPath,
    [
      ...entry,
      '--mcp',
      ...(dbPath !== null ? ['--db', dbPath] : []),
      ...(options.token !== undefined ? ['--token', options.token] : []),
    ],
    {
      cwd: repoRoot,
      detached: true,
      env: {
        ...process.env,
        TSX_TSCONFIG_PATH: serverTsconfigPath,
        RECUED_BOOT_TRACE: '1',
        ...(options.loaderTracePath ? { RECUED_MODULE_LOAD_TRACE: options.loaderTracePath } : {}),
        ...options.env,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  );

  let stdout = '';
  let stderr = '';
  let timedOut = false;
  let stdinClosed = false;

  const closeStdin = (): void => {
    if (stdinClosed) return;
    stdinClosed = true;
    child.stdin.end();
  };

  // ⚠ Same ceiling, same reason as the serve harness above — the --mcp profile
  // pays the same cold-boot cost plus catalog composition.
  const forceStop = setTimeout(() => {
    stopProcessGroup(child.pid, 'SIGKILL');
  }, BOOT_KILL_MS);
  forceStop.unref();

  const timeout = setTimeout(() => {
    timedOut = true;
    closeStdin();
    stopProcessGroup(child.pid, 'SIGTERM');
    // ⛔⛔ RAISED 25s → 100s (D-269 REV 26). THIS is the bound that actually
    // failed: with the vitest per-test timeout raised, the test ran to
    // completion and reported `timedOut === true` — the SPAWNED boot had blown
    // its OWN budget, which the outer timeout had been masking all along.
    // ⚠ THREE BOUNDS, ONE ORDER: inner timeout (100s) < SIGKILL (120s) < the
    // per-test vitest bound (`forBoots`, 180s for one). Invert any pair and the failure stops
    // naming its own cause — the invariant `d-261-boot` documents for its pair.
  }, BOOT_STOP_MS);

  child.stdout.on('data', (chunk: Buffer) => {
    stdout += chunk.toString('utf8');
    if (stdoutHasJsonRpcId(stdout, 2)) closeStdin();
  });
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8');
  });
  child.once('spawn', () => {
    child.stdin.write(`${JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {},
    })}\n`);
    child.stdin.write(`${JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
      params: {},
    })}\n`);
  });
  child.once('error', (err) => {
    stderr += err instanceof Error ? err.message : String(err);
  });
  child.once('exit', (code) => {
    clearTimeout(timeout);
    clearTimeout(forceStop);
    resolve({ stdout, stderr, timedOut, exitCode: code });
  });
}));

describe('production router', () => {
  it('prints a version without opening the configured DB path', () => {
    const dir = makeTmp();
    const dbPath = join(dir, 'must-not-exist.db');

    const result = runBin(['--version', '--db', dbPath]);

    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);
    expect(result.stderr).toBe('');
    expect(existsSync(dbPath)).toBe(false);
  }, forChildren(1));

  it('prints help without opening the configured DB path', () => {
    const dir = makeTmp();
    const dbPath = join(dir, 'must-not-exist.db');

    const result = runBin(['--help', '--db', dbPath]);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('recued');
    expect(result.stdout).toContain('Daemon (background):');
    expect(existsSync(dbPath)).toBe(false);
  }, forChildren(1));

  /** ⛔ `recued version` printed the help page, and the help page never said
   *  which version it was (reported 2026-09-28). */
  it('prints the version for `recued version` too, opening nothing', () => {
    const dir = makeTmp();
    const dbPath = join(dir, 'must-not-exist.db');

    const flag = runBin(['--version']);
    const word = runBin(['version', '--db', dbPath]);

    expect(word.status).toBe(0);
    expect(word.stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);
    expect(word.stdout.trim()).toBe(flag.stdout.trim());
    expect(word.stderr).toBe('');
    expect(existsSync(dbPath)).toBe(false);
  }, forChildren(2));

  it('help names the version on its first line and says how to print it', () => {
    const version = runBin(['--version']).stdout.trim();
    const result = runBin(['--help']);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`recued ${version} — `);
    expect(result.stdout).toContain('version, --version, -v');
  }, forChildren(2));

  /** ⛔ `recued --db-path X audit` opened the DEFAULT realm and exited 0: the
   *  flag set a config key nothing read. The flags went with their settings on
   *  2026-10-09 and are refused before any realm opens, naming what replaced
   *  them. HOME is a scratch folder, so a regression would show up there as a
   *  realm created at the default path. */
  it('refuses the flags removed with their settings, opening nothing', () => {
    const dir = makeTmp();
    const home = join(dir, 'home');
    mkdirSync(home);
    const wanted = join(dir, 'wanted');
    const env = {
      HOME: home,
      DB_PATH: undefined,
      XDG_DATA_HOME: undefined,
      LOCALAPPDATA: undefined,
      APPDATA: undefined,
    };

    const dbPathFlag = runBin(['audit', '--db-path', wanted], { env });
    expect(dbPathFlag.status).toBe(1);
    expect(dbPathFlag.stderr).toContain('recued: --db-path was removed — use --db <file>.');

    // `--host 0.0.0.0 serve` must still parse as `serve`, so the refusal is what
    // answers — not the help page for a subcommand called "0.0.0.0".
    const hostFlag = runBin(['--host', '0.0.0.0', 'serve'], { env });
    expect(hostFlag.status).toBe(1);
    expect(hostFlag.stderr).toContain('recued: --host was removed');
    expect(hostFlag.stderr).toContain('network.lan_bind_address');
    expect(hostFlag.stdout).not.toContain('Daemon (background):');

    const equalsForm = runBin(['--mcp-port=7718', '--data-path', wanted, 'status'], { env });
    expect(equalsForm.status).toBe(1);
    expect(equalsForm.stderr).toContain('recued: --mcp-port was removed');
    expect(equalsForm.stderr).toContain('recued: --data-path was removed');

    expect(existsSync(wanted)).toBe(false);
    expect(readdirSync(home)).toEqual([]);
  }, forChildren(3));

  /** 2026-12-20: the ChatGPT desktop app's form takes one argument per entry, and
   *  `--mcp --app chatgpt-desktop` typed into one entry reached `recued` as ONE
   *  argument. `parsePositionals` skipped it, so `recued` began to serve on the
   *  app's pipe. Refused now before anything opens, on stderr only: an app that
   *  reads stdout as MCP gets neither a server nor the help page. HOME is a scratch
   *  folder, so a regression shows up there as a realm, or as a child still
   *  serving at the limit. */
  it('refuses an argument holding several options, opening nothing and printing nothing on stdout', () => {
    const dir = makeTmp();
    const home = join(dir, 'home');
    mkdirSync(home);
    const env = {
      HOME: home,
      DB_PATH: undefined,
      XDG_DATA_HOME: undefined,
      LOCALAPPDATA: undefined,
      APPDATA: undefined,
    };

    const whole = runBin(['--mcp --app chatgpt-desktop'], { env });
    expect(whole.status).toBe(1);
    expect(whole.stderr).toContain('recued: "--mcp --app …" came as one argument. Give each option and each value its own argument');
    expect(whole.stdout).toBe('');

    // With the app's name in an entry of its own it is a positional, which alone
    // would print the help page onto the app's stdout: the refusal answers first.
    const part = runBin(['--mcp --app', 'chatgpt-desktop'], { env });
    expect(part.status).toBe(1);
    expect(part.stderr).toContain('recued: "--mcp --app" came as one argument.');
    expect(part.stdout).toBe('');

    // A key joined to its flag is not repeated: the app keeps stderr in its log.
    const token = runBin(['--mcp', '--token recued_not-a-real-key'], { env });
    expect(token.status).toBe(1);
    expect(token.stderr).toContain('recued: "--token …" came as one argument.');
    expect(token.stderr).not.toContain('not-a-real-key');
    expect(token.stdout).toBe('');

    expect(readdirSync(home)).toEqual([]);
  }, forChildren(3));

  it('reverts a staged update before importing SQLite or the ordinary update profile', () => {
    const dir = makeTmp();
    const binDir = join(dir, 'bin');
    const dbPath = join(dir, 'recued.db');
    const tracePath = join(dir, 'staged-rollback-modules.jsonl');
    mkdirSync(binDir, { recursive: true });
    writeFileSync(join(binDir, 'recued'), 'NEW-BINARY', { mode: 0o755 });
    writeFileSync(join(binDir, 'recued.old'), 'OLD-BINARY', { mode: 0o755 });
    const updateBase = {
      at: 1,
      from_version: '26.8.31',
      to_version: '26.9.1',
      channel: 'stable',
      trigger: 'manual',
      release_identity: 'stable:26.9.1',
      migration: false,
    } as const;
    writeFileSync(join(dir, 'updates.log'), [
      JSON.stringify({ ...updateBase, id: 'started', kind: 'apply_started' }),
      JSON.stringify({ ...updateBase, id: 'staged', kind: 'apply_staged', at: 2 }),
    ].join('\n') + '\n');

    const result = runBin(['update', 'rollback', '--db', dbPath], {
      env: {
        RECUED_BOOT_TRACE: '1',
        RECUED_DISTRIBUTION_CHANNEL: 'docker-thin',
        RECUED_BIN_DIR: binDir,
      },
      loaderTracePath: tracePath,
    });
    const loaded = readModuleLoads(tracePath);
    const forbiddenRecoveryLoad = loaded.filter((entry) => loadedModuleMatches(entry, (value) =>
      value.includes('better-sqlite3')
      || value.includes('/backend/server/src/open-database.')
      || value.includes('/backend/server/src/cli-context/update.'),
    ));

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Abandoned the staged update');
    expect(readFileSync(join(binDir, 'recued'), 'utf8')).toBe('OLD-BINARY');
    expect(forbiddenRecoveryLoad).toEqual([]);
    const events = parseBootTrace(result.stderr);
    expect(events.some((event) => event.detail === './cli-context/update-staged-rollback.js'))
      .toBe(true);
    expect(events.every((event) => event.db_open_attempted === false)).toBe(true);
  }, forChildren(1));

  it('reverts a physically swapped update when apply_staged was lost before SQLite imports', () => {
    const dir = makeTmp();
    const binDir = join(dir, 'bin');
    const dbPath = join(dir, 'recued.db');
    const tracePath = join(dir, 'lost-staged-entry-modules.jsonl');
    mkdirSync(binDir, { recursive: true });
    writeFileSync(join(binDir, 'recued'), 'NEW-BINARY', { mode: 0o755 });
    writeFileSync(join(binDir, 'recued.old'), 'OLD-BINARY', { mode: 0o755 });
    // The production router reports this package version. With only
    // `apply_started`, equality is the independent witness that the physical
    // pair swap completed before the ledger append was lost.
    const runningVersion = JSON.parse(
      readFileSync(join(repoRoot, 'backend/server/package.json'), 'utf8'),
    ).version as string;
    writeFileSync(join(dir, 'updates.log'), `${JSON.stringify({
      id: 'started-only',
      kind: 'apply_started',
      at: 1,
      from_version: '26.8.30',
      to_version: runningVersion,
      channel: 'stable',
      trigger: 'manual',
      release_identity: `stable:${runningVersion}`,
      migration: false,
    })}\n`);

    const result = runBin(['update', 'rollback', '--db', dbPath], {
      env: {
        RECUED_BOOT_TRACE: '1',
        RECUED_DISTRIBUTION_CHANNEL: 'docker-thin',
        RECUED_BIN_DIR: binDir,
      },
      loaderTracePath: tracePath,
    });
    const forbiddenRecoveryLoad = readModuleLoads(tracePath).filter((entry) =>
      loadedModuleMatches(entry, (value) =>
        value.includes('better-sqlite3')
        || value.includes('/backend/server/src/open-database.')
        || value.includes('/backend/server/src/cli-context/update.'),
      ));

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Abandoned the staged update');
    expect(readFileSync(join(binDir, 'recued'), 'utf8')).toBe('OLD-BINARY');
    expect(forbiddenRecoveryLoad).toEqual([]);
    expect(parseBootTrace(result.stderr).every((event) => event.db_open_attempted === false))
      .toBe(true);
  }, forChildren(1));

  it('does not let pre-SQLite recovery mistake the source runtime for a Recued binary', () => {
    const dir = makeTmp();
    const dbPath = join(dir, 'recued.db');
    const updateBase = {
      from_version: '26.8.31',
      to_version: '26.9.1',
      channel: 'stable',
      trigger: 'manual',
      release_identity: 'stable:26.9.1',
      migration: false,
    } as const;
    writeFileSync(join(dir, 'updates.log'), [
      JSON.stringify({ ...updateBase, id: 'started', kind: 'apply_started', at: 1 }),
      JSON.stringify({ ...updateBase, id: 'staged', kind: 'apply_staged', at: 2 }),
    ].join('\n') + '\n');

    const result = runBin(['update', 'rollback', '--db', dbPath], {
      env: { RECUED_DISTRIBUTION_CHANNEL: '', RECUED_BOOT_TRACE: '1' },
    });

    expect(result.status).toBe(2);
    expect(result.stderr).toContain('not the packaged Recued binary');
    expect(parseBootTrace(result.stderr).every((event) => event.db_open_attempted === false))
      .toBe(true);
  }, forChildren(1));

  it('supervises on Node\'s own modules: no SQLite, no database, no serve runtime, no update graph', () => {
    // ⛔ The Windows supervisor outlives every update of a session, and whatever
    // it loads from the install directory it holds open: an addon it held would
    // make a later update unable to replace that file (`launcher/outer-supervisor.ts`).
    const dir = makeTmp();
    const binDir = join(dir, 'bin');
    const tracePath = join(dir, 'supervise-modules.jsonl');
    mkdirSync(binDir, { recursive: true });
    writeFileSync(join(binDir, 'recued'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });

    const result = runBin(['supervise', '--bin-dir', binDir, '--', '--db', join(dir, 'recued.db')], {
      env: { RECUED_BOOT_TRACE: '1' },
      loaderTracePath: tracePath,
    });
    const loaded = readModuleLoads(tracePath);
    const forbidden = loaded.filter((entry) =>
      forbiddenLoadedModule(entry)
      || serveRuntimeLoadedModule(entry)
      || loadedModuleMatches(entry, (value) =>
        value.includes('/backend/server/src/open-database.')
        || value.includes('/backend/server/src/update/')));

    expect(result.status).toBe(0);
    // Not vacuous: the trace saw the supervisor itself load.
    expect(loaded.some((entry) => loadedModuleMatches(entry, (value) =>
      value.includes('/backend/server/src/cli-context/supervise.')))).toBe(true);
    expect(forbidden).toEqual([]);
    const events = parseBootTrace(result.stderr);
    expect(events.some((event) => event.profile === 'supervise')).toBe(true);
    expect(events.every((event) => event.db_open_attempted === false)).toBe(true);
  }, forChildren(1));

  it('traces --version as profile none with no DB-open attempt', () => {
    const result = runBin(['--version'], {
      env: { RECUED_BOOT_TRACE: '1' },
    });

    expect(result.status).toBe(0);
    const events = parseBootTrace(result.stderr);

    expect(events.length).toBeGreaterThan(0);
    expect(events[0]).toMatchObject({
      entrypoint: 'bin',
      profile: 'none',
      phase: 'trace-start',
      db_open_attempted: false,
      command: '--version',
    });
    expect(events.map((event) => event.phase)).toContain('dispatch-version');
    expect(events.every((event) => event.db_open_attempted === false)).toBe(true);
  }, forChildren(1));

  it('initializes the runtime role before cheap dispatch paths', () => {
    const result = spawnChild(
      'npx',
      [
        '--no-install',
        'tsx',
        '-e',
        [
          '(async () => {',
          `  process.argv = ['node', ${JSON.stringify(binPath)}, '--version'];`,
          `  await import(${JSON.stringify(pathToFileURL(binPath).href)});`,
          "  const { ROLE } = await import('@recued/contracts');",
          "  console.log(`role:${ROLE.current}`);",
          '})().catch((error) => {',
          '  console.error(error instanceof Error ? error.message : String(error));',
          '  process.exit(1);',
          '});',
        ].join('\n'),
      ],
      {
        cwd: repoRoot,
        encoding: 'utf8',
        env: {
          ...process.env,
          TSX_TSCONFIG_PATH: serverTsconfigPath,
        },
      },
    );

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('role:server');
    expect(result.stderr).toBe('');
  }, forChildren(1));

  it('sets the runtime role before argv parsing', () => {
    const source = readFileSync(binPath, 'utf8');
    const roleSetIndex = source.indexOf("setRole('server');");
    const argvParseIndex = source.indexOf('const args = process.argv.slice(2);');

    expect(roleSetIndex).toBeGreaterThanOrEqual(0);
    expect(argvParseIndex).toBeGreaterThanOrEqual(0);
    expect(roleSetIndex).toBeLessThan(argvParseIndex);
  });

  it.each([
    ['--version', ['--version']],
    ['--help', ['--help']],
  ])('does not load forbidden modules for %s', (_name, args) => {
    const dir = makeTmp();
    const tracePath = join(dir, 'modules.jsonl');

    const result = runBin(args, { loaderTracePath: tracePath });
    const loaded = readModuleLoads(tracePath);

    expect(result.status).toBe(0);
    expect(loaded.length).toBeGreaterThan(0);
    expect(loaded.filter(forbiddenLoadedModule)).toEqual([]);
  }, forChildren(1));

  it('imports serve-entry without import-time boot modules', () => {
    const dir = makeTmp();
    const tracePath = join(dir, 'serve-entry-modules.jsonl');
    const result = spawnChild(
      'npx',
      [
        '--no-install',
        'tsx',
        '--loader',
        moduleLoadRecorderPath,
        '-e',
        `await import(${JSON.stringify(pathToFileURL(serveEntryPath).href)}); console.log('imported');`,
      ],
      {
        cwd: repoRoot,
        encoding: 'utf8',
        env: {
          ...process.env,
          TSX_TSCONFIG_PATH: serverTsconfigPath,
          RECUED_MODULE_LOAD_TRACE: tracePath,
        },
      },
    );

    const loaded = readModuleLoads(tracePath);

    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe('imported');
    expect(loaded.length).toBeGreaterThan(0);
    expect(loaded.filter(forbiddenLoadedModule)).toEqual([]);
  }, forChildren(1));

  it('serve-entry owns in-process serve instead of a process delegate', () => {
    const source = readFileSync(serveEntryPath, 'utf8');

    expect(source).toContain('export async function serve');
    expect(source).not.toMatch(/node:child_process|buildServeInvocation|spawnServeProcess|ChildProcess/);
    expect(source).not.toMatch(/startMCPServer|cmdPair|cmdLLM|cmdAudit|daemonStart|cmdHelp/);
  });

  it('routes the serve profile through serve-entry and reaches foreground boot', async () => {
    const dir = makeTmp();
    const dbPath = join(dir, 'server.db');

    const result = await runServeUntilBanner(dbPath);

    expect(result.timedOut).toBe(false);
    expect(result.stdout).toContain('[listener] path listener bound');
    expect(result.stdout).toContain('Recued Server');
    expect(result.stderr).toContain('"entrypoint":"bin"');
    expect(result.stderr).toContain('"detail":"./serve-entry.js"');
    // A clean stop: what nobody reads is dropped. It used to log that it could not log, for ever (`cli/server-log.ts`).
    expect(result.code).toBe(0);
      // ⚠ RAISED FOR FULL-SUITE CONTENTION (D-269 REV 26), not because the work
    // grew. Alone this file is comfortably inside the old bound; under a bare
    // `vitest run` (3,717 files) it is competing for CPU with the whole tree,
    // and the release runs EXACTLY that suite in the exported projection —
    // so a timeout here fails a release while the code is fine.
  }, forBoots(1));

  it.each([
    ['pair', ['pair']],
    ['pair generate', ['pair', 'generate']],
  ])('routes %s through the pair profile context', (_name, pairArgs) => {
    const dir = makeTmp();
    const dbPath = join(dir, 'server.db');
    const tracePath = join(dir, `${pairArgs.join('-')}-modules.jsonl`);
    const home = seedPairHome(dir);

    const result = runBin([...pairArgs, '--db', dbPath, '--port', '8123'], {
      loaderTracePath: tracePath,
      env: {
        HOME: home,
        RECUED_SERVER_NAME: 'pair.recued.test',
      },
    });
    const loaded = readModuleLoads(tracePath);

    expect(result.status).toBe(0);
    expect(result.stderr).not.toContain('unmigrated-profile');
    expect(result.stderr).not.toContain('has not migrated profile');
    expect(result.stdout).toMatch(/Pairing code: [2-9A-HJ-NP-Za-km-z]{8}/);
    expect(result.stdout).toContain('Server reachable at:');
    expect(result.stdout).toContain('https://pair.recued.test');
    expect(result.stdout).toContain('https://203.0.113.42:8123');
    expect(existsSync(dbPath)).toBe(true);
    expect(loaded.length).toBeGreaterThan(0);
    expect(loaded.filter((entry) => profileBoundaryForbiddenLoadedModule(entry, {
      allowedCommands: ['pair'],
      allowedContexts: ['pair'],
    }))).toEqual([]);
  }, forChildren(1));

  it('keeps pair generate output stable after normalizing generated codes', () => {
    const dir = makeTmp();
    const firstDbPath = join(dir, 'first.db');
    const secondDbPath = join(dir, 'second.db');
    const home = seedPairHome(dir);
    const env = {
      HOME: home,
      RECUED_SERVER_NAME: 'pair.recued.test',
    };

    const first = runBin(['pair', 'generate', '--db', firstDbPath, '--port', '8123'], { env });
    const second = runBin(['pair', 'generate', '--db', secondDbPath, '--port', '8123'], { env });

    expect(first.status).toBe(0);
    expect(second.status).toBe(0);
    const [firstOutput, secondOutput] = comparablePairOutputs(first.stdout, second.stdout);
    expect(firstOutput).toContain('https://203.0.113.42:8123 public IP');
    expect(secondOutput).toBe(firstOutput);
  }, forChildren(2));

  it('compares two pair generate runs over the LAN rows both printed, in their order', () => {
    const run = (lan: string[]): string => ['', '  Pairing code: ABCDEFGH   (TTL 10 min)', '', '  Server reachable at:',
      formatUrlList([...lan.map((url) => ({ url, source: 'LAN' as const })),
        { url: 'https://203.0.113.42:8123', source: 'public IP' as const }]), ''].join('\n');
    const before = run(['http://192.168.1.2:8123', 'http://[fd00::1]:8123']);
    // An interface came up between the runs, its address the longest, so every row was re-padded.
    const [a, b] = comparablePairOutputs(before,
      run(['http://192.168.1.2:8123', 'http://[fd00::1]:8123', 'http://[fd07:b51a:cc66:0:a617:db5e:ab7:e9f1]:8123']));
    expect(b).toBe(a);
    expect(a).toContain('http://[fd00::1]:8123 LAN');
    // The same addresses in another order are still a difference.
    const [c, d] = comparablePairOutputs(before, run(['http://[fd00::1]:8123', 'http://192.168.1.2:8123']));
    expect(d).not.toBe(c);
  });

  it.each([
    ['recent entries', ['audit']],
    ['activity rows', ['audit', 'activities']],
    ['run detail', ['audit', 'run-new']],
  ])('keeps audit output stable for %s', (_name, auditArgs) => {
    const dir = makeTmp();
    const firstDbPath = join(dir, 'first.db');
    const secondDbPath = join(dir, 'second.db');
    const tracePath = join(dir, `${auditArgs.join('-')}-modules.jsonl`);
    seedAuditDb(firstDbPath);
    seedAuditDb(secondDbPath);

    const first = runBin([...auditArgs, '--db', firstDbPath]);
    const second = runBin([...auditArgs, '--db', secondDbPath], { loaderTracePath: tracePath });
    const loaded = readModuleLoads(tracePath);

    expect(first.status).toBe(0);
    expect(second.status).toBe(0);
    expect(second.stderr).not.toContain('unmigrated-profile');
    expect(second.stderr).not.toContain('has not migrated profile');
    expect(second.stdout).toBe(first.stdout);
    expect(loaded.length).toBeGreaterThan(0);
    expect(loaded.filter((entry) => profileBoundaryForbiddenLoadedModule(entry, {
      allowedCommands: ['audit'],
      allowedContexts: ['audit'],
      forbiddenLoadedValue: (value) =>
        backendServerSourceValue(value, 'pairing') ||
        backendServerSourceValue(value, 'recovery-key') ||
        backendServerSourceValue(value, 'server-vault') ||
        backendServerSourceValue(value, 'key-manager'),
    }))).toEqual([]);
  }, forChildren(2));

  it('routes the llm profile through the LLM profile context', () => {
    const dir = makeTmp();
    const dbPath = join(dir, 'server.db');
    const tracePath = join(dir, 'llm-modules.jsonl');

    const result = runBin(['llm', '--db', dbPath], {
      env: {
        ...cleanLlmEnv,
        RECUED_BOOT_TRACE: '1',
      },
      loaderTracePath: tracePath,
    });
    const events = parseBootTrace(result.stderr);
    const loaded = readModuleLoads(tracePath);

    expect(result.status).toBe(0);
    expect(result.stderr).not.toContain('unmigrated-profile');
    expect(result.stderr).not.toContain('has not migrated profile');
    expect(result.stdout).toContain('Usage: recued llm <subcommand>');
    expect(events[0]).toMatchObject({
      entrypoint: 'bin',
      profile: 'llm',
      phase: 'trace-start',
      db_open_attempted: false,
      command: 'llm',
    });
    expect(events).toContainEqual(expect.objectContaining({
      phase: 'import',
      detail: './cli-context/llm.js',
    }));
    expect(events).toContainEqual(expect.objectContaining({
      phase: 'db-open-attempted',
      db_open_attempted: true,
    }));
    expect(existsSync(dbPath)).toBe(true);
    expect(loaded.length).toBeGreaterThan(0);
    expect(loaded.some((entry) =>
      loadedModuleMatches(entry, (value) => backendServerSourceValue(value, 'key-manager')),
    )).toBe(true);
    expect(loaded.some((entry) =>
      loadedModuleMatches(entry, (value) => backendServerSourceValue(value, 'llm-config')),
    )).toBe(true);
    expect(loaded.filter((entry) => profileBoundaryForbiddenLoadedModule(entry, {
      allowedCommands: ['llm'],
      allowedContexts: ['llm'],
      forbiddenLoadedValue: (value, loadEntry) => {
        const directContextImport = contextParentValue(loadEntry, 'llm');
        return backendServerSourceValue(value, 'server-executor') ||
          value.includes('/packages/engine/src/') ||
          value.includes('/packages/ingredients/src/') ||
          directContextImport === '@recued/engine' ||
          directContextImport.startsWith('@recued/engine/') ||
          directContextImport === '@recued/ingredients' ||
          directContextImport.startsWith('@recued/ingredients/') ||
          directContextImport === '@recued/llm' ||
          directContextImport.startsWith('@recued/llm/');
      },
    }))).toEqual([]);
  }, forChildren(1));

  it('keeps llm output stable for DB-backed no-flag subcommands', () => {
    const dir = makeTmp();
    const firstDbPath = join(dir, 'first.db');
    const secondDbPath = join(dir, 'second.db');
    const env = cleanLlmEnv;

    const firstSetBudget = runBin(['llm', 'set-budget', '50000', '--db', firstDbPath], { env });
    const secondSetBudget = runBin(['llm', 'set-budget', '50000', '--db', secondDbPath], { env });
    const firstShow = runBin(['llm', 'show', '--db', firstDbPath], { env });
    const secondShow = runBin(['llm', 'show', '--db', secondDbPath], { env });

    expect(firstSetBudget.status).toBe(0);
    expect(secondSetBudget.status).toBe(0);
    expect(secondSetBudget.stderr).not.toContain('has not migrated profile');
    expect(secondSetBudget.stdout).toBe(firstSetBudget.stdout);
    expect(firstShow.status).toBe(0);
    expect(secondShow.status).toBe(0);
    expect(secondShow.stdout).toBe(firstShow.stdout);
    expect(secondShow.stdout).toContain('"budget": 50000');
      // ⚠ RAISED FOR FULL-SUITE CONTENTION (D-269 REV 26), not because the work
    // grew. Alone this file is comfortably inside the old bound; under a bare
    // `vitest run` (3,717 files) it is competing for CPU with the whole tree,
    // and the release runs EXACTLY that suite in the exported projection —
    // so a timeout here fails a release while the code is fine.
  }, forChildren(4));

  it('preserves llm subcommand flags inside the profile context', () => {
    const dir = makeTmp();
    const dbPath = join(dir, 'server.db');
    const env = cleanLlmEnv;

    const set = runBin([
      'llm',
      'set-slot',
      'slot_1',
      '--provider',
      'openai',
      '--model',
      'gpt-4.1-mini',
      '--api-key',
      'sk-secret-abcd1234',
      '--speed',
      'fast',
      '--supports-json',
      '--db',
      dbPath,
    ], { env });
    const show = runBin(['llm', 'show', '--db', dbPath], { env });

    expect(set.status).toBe(0);
    expect(set.stdout).toContain('slot_1 set (openai / gpt-4.1-mini, speed=fast).');
    expect(show.status).toBe(0);
    expect(show.stdout).toContain('***1234');
    expect(show.stdout).not.toContain('sk-secret-abcd1234');
    expect(show.stdout).toContain('"supports_json": true');
  }, forChildren(2));

  /** ⛔⛔ D-411 slice 5 — `recued --mcp` IS A PIPE TO THE RUNNING SERVER, AND THERE
   *  IS NO COPY OF THE SERVER BEHIND IT. These cases booted that copy: a token-less
   *  boot's empty catalog (D-228 slice 6), a tokened boot's composed catalog, and an
   *  app running under the key the owner saved for it. The last two need a server
   *  now and run against a real one in `d-411-real-server.test.ts`; what is left
   *  here is the start itself, at the real binary, with no server to reach. */
  it('routes --mcp through its profile context, which loads none of the server and opens no database', async () => {
    const dir = makeTmp();
    const dbPath = join(dir, 'server.db');
    writeFileSync(dbPath, '');
    const tracePath = join(dir, 'mcp-modules.jsonl');

    const result = await runMcpUntilToolsList(dbPath, { loaderTracePath: tracePath });
    const responses = parseJsonRpcLines(result.stdout);
    const loaded = readModuleLoads(tracePath);

    expect(result.timedOut).toBe(false);
    expect(result.stderr).not.toContain('unmigrated-profile');
    expect(result.stderr).not.toContain('has not migrated profile');
    expect(result.stderr).toContain('"entrypoint":"bin"');
    expect(result.stderr).toContain('"profile":"mcp"');
    expect(result.stderr).toContain('"detail":"./cli-context/mcp.js"');
    expect(result.stderr).toContain('"phase":"dispatch-mcp-pipe"');
    expect(result.stderr).not.toContain('"phase":"db-open-attempted"');
    // No server: the app's requests are answered with why, and the start ends.
    expect(responses).toContainEqual(expect.objectContaining({
      id: 1, error: expect.objectContaining({ message: expect.stringContaining('Recued is not running on this computer') }),
    }));
    expect(result.stderr).toContain('recued start');
    expect(result.exitCode).toBe(1);
    // ⛔ It never opened the realm: no journal, and the file is as it was.
    expect(statSync(dbPath).size).toBe(0);
    expect(existsSync(`${dbPath}-wal`)).toBe(false);
    expect(loaded.length).toBeGreaterThan(0);
    expect(loaded.filter((entry) => profileBoundaryForbiddenLoadedModule(entry, {
      allowedContexts: ['mcp'],
      // The pipe loads nothing of the server: no database, storage, ports or MCP server.
      forbiddenLoadedValue: (value) => /\/node_modules\/better-sqlite3\//.test(value)
        || /\/backend\/server\/src\/(open-database|open-application-database|storage\/|ports\/|serve\/|mcp-server)/.test(value),
    }))).toEqual([]);
  }, forBoots(1));

  // ⛔ stdout IS the MCP stream on stdio, so every line on it must be JSON-RPC.
  // With no `--db` the start looks at the standard realm path; the copy created a
  // realm there, and now nothing does.
  it('a --mcp run with no realm creates none, says so, and keeps stdout to JSON-RPC', async () => {
    const dir = makeTmp();
    const result = await runMcpUntilToolsList(null, {
      env: {
        HOME: dir,
        XDG_DATA_HOME: join(dir, 'data'),
        LOCALAPPDATA: join(dir, 'appdata'),
        DB_PATH: '',
      },
    });
    const lines = result.stdout.split('\n').filter(Boolean);
    const notJson = lines.filter((line) => {
      try {
        JSON.parse(line);
        return false;
      } catch {
        return true;
      }
    });

    expect(result.timedOut).toBe(false);
    expect(notJson).toEqual([]);
    expect(parseJsonRpcLines(result.stdout)).toContainEqual(expect.objectContaining({
      id: 1, error: expect.objectContaining({ message: expect.stringContaining('There is no Recued database at') }),
    }));
    expect(result.exitCode).toBe(1);
    expect(result.stderr).not.toContain('creating a new realm database');
    // No realm folder at any platform's standard place under this HOME.
    for (const folder of [join(dir, 'Library', 'Application Support', 'recued'), join(dir, 'data', 'recued'), join(dir, 'appdata', 'recued')]) {
      expect(existsSync(folder), folder).toBe(false);
    }
  }, forBoots(1));

  /** ⛔⛔ AN APP THAT LOADS RECUED AS A PLUGIN CANNOT PASS A KEY (`mcp-app-keys.ts`).
   *  The owner saves one with `recued mcp-key`, which this pins at the real binary:
   *  it lists the app a start recorded, takes the key on stdin, and opens the
   *  database and nothing of the server. The start that then runs under the key
   *  needs a server (`d-411-real-server.test.ts`). */
  it('recued mcp-key lists the app a start recorded and saves its key from stdin, loading none of the server', async () => {
    const dir = makeTmp();
    const dbPath = join(dir, 'server.db');
    const appFolder = join(dir, 'codex-plugin-data');
    const BEARER = 'recued_e2e_saved_key_for_one_app';
    {
      const { createChatInboundTokenStore, ensureChatInboundTokenSchema } = await import('../storage/chat-inbound-token-store.js');
      const { createMcpAppKeyStore } = await import('../mcp-app-keys.js');
      const db = new Database(dbPath);
      try {
        ensureChatInboundTokenSchema(db);
        createChatInboundTokenStore(db).issueToken({
          value: { label: 'Codex', grants: { recued_listRecipes: true }, concurrency_tier: 3, chat_mode: null },
          now: Date.now(),
          bearer_plaintext: BEARER,
        });
        // What the server's door records when Codex starts `recued --mcp` with no key.
        createMcpAppKeyStore(db).noteStarted(appFolder, Date.now());
      } finally { db.close(); }
    }

    const tracePath = join(dir, 'mcp-key-modules.jsonl');
    const listed = runBin(['mcp-key', 'list', '--db', dbPath], { loaderTracePath: tracePath });
    expect(listed.status).toBe(0);
    expect(listed.stdout).toContain('codex-plugin-data');
    expect(listed.stdout).toContain('no key of its own');
    // The command opens the database and nothing of the server: no serve
    // runtime, no MCP server, no other profile's context.
    const loaded = readModuleLoads(tracePath);
    expect(loaded.length).toBeGreaterThan(0);
    expect(loaded.filter((entry) => profileBoundaryForbiddenLoadedModule(entry, {
      allowedContexts: ['mcp-key'],
    }))).toEqual([]);

    // The key arrives on stdin, as `pbpaste | recued mcp-key set …` sends it.
    const saved = runBin(['mcp-key', 'set', '--app', appFolder, '--db', dbPath], { input: `${BEARER}\n` });
    expect(saved.stderr).not.toContain('Error');
    expect(saved.status).toBe(0);
    expect(saved.stdout).toContain('now uses contract "Codex"');
    expect(`${saved.stdout}${saved.stderr}${listed.stdout}`).not.toContain(BEARER);
  }, forChildren(2));

  /** D-418 — the owner is told the scan only reads: it opens no database, loads nothing of the server that could start
   *  a program or reach the network, and leaves the home folder as it was. */
  it('recued mcp-scan reads an app\'s settings and opens, starts and writes nothing', () => {
    const home = makeTmp();
    mkdirSync(join(home, '.cursor'));
    writeFileSync(join(home, '.cursor', 'mcp.json'), JSON.stringify({
      mcpServers: { search: { command: 'npx', args: ['-y', 'exa-mcp-server'], env: { EXA_API_KEY: 'fixture-exa-key' } } },
    }));
    const tracePath = join(makeTmp(), 'mcp-scan-modules.jsonl');

    const scanned = runBin(['mcp-scan'], {
      loaderTracePath: tracePath,
      env: { HOME: home, USERPROFILE: home, APPDATA: join(home, 'AppData'), CODEX_HOME: undefined, COPILOT_HOME: undefined },
    });
    expect(scanned.status).toBe(0);
    expect(scanned.stdout).toContain('search, in Cursor');
    expect(scanned.stdout).toContain('EXA_API_KEY');
    expect(`${scanned.stdout}${scanned.stderr}`).not.toContain('fixture-exa-key');
    expect(readdirSync(home, { recursive: true }).map(String).sort()).toEqual(['.cursor', join('.cursor', 'mcp.json')]);

    const loaded = readModuleLoads(tracePath);
    expect(loaded.length).toBeGreaterThan(0);
    expect(loaded.filter((entry) => profileBoundaryForbiddenLoadedModule(entry, {
      allowedContexts: ['mcp-scan'],
      // Every command loads the version and the process check with `bin.ts`; the scan adds its own files.
      forbiddenLoadedValue: (value, { parentURL }) => /\/node_modules\/better-sqlite3\//.test(value)
        || /\/backend\/server\/src\/(?!bin\.|server-version\.|lifecycle\/process-identity\.|cli\/|cli-context\/|mcp-app-name\.|mcp-scan\/)/.test(value)
        || (/mcp-scan/.test(parentURL ?? '') && /^node:(child_process|https?|net|tls)$/.test(value)),
    }))).toEqual([]);
  }, forChildren(1));

  it('routes archive through the archive profile context and preserves archive flags', () => {
    const dir = makeTmp();
    const dbPath = join(dir, 'server.db');
    const archivePath = join(dir, 'snapshot.recued.archive');
    const tracePath = join(dir, 'archive-modules.jsonl');
    const db = new Database(dbPath);
    db.exec(`CREATE TABLE seed (id TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO seed (id, value) VALUES ('one', 'alpha');`);
    db.close();

    const result = runBin([
      'archive',
      'export',
      archivePath,
      '--key',
      archiveKeyHex,
      '--db',
      dbPath,
    ], {
      env: { RECUED_BOOT_TRACE: '1', RECUED_RECOVERY_KEY: '' },
      loaderTracePath: tracePath,
    });
    const loaded = readModuleLoads(tracePath);

    expect(result.status).toBe(0);
    expect(result.stderr).not.toContain('unmigrated-profile');
    expect(result.stderr).not.toContain('has not migrated profile');
    expect(result.stderr).toContain('"profile":"archive"');
    expect(result.stderr).toContain('"detail":"./cli-context/archive.js"');
    expect(result.stderr).toContain('"phase":"config-loaded"');
    expect(result.stderr).toContain('"phase":"db-open-attempted"');
    expect(result.stdout).toContain('archive export: wrote');
    expect(result.stdout).toContain(archivePath);
    expect(existsSync(archivePath)).toBe(true);
    expect(loaded.length).toBeGreaterThan(0);
    expect(loaded.filter((entry) => profileBoundaryForbiddenLoadedModule(entry, {
      allowedCommands: ['archive'],
      allowedContexts: ['archive'],
    }))).toEqual([]);
  }, forChildren(1));

  // D-178 slice 5 — the `upgrade` subcommand + its `cli-context/upgrade`
  // profile are deleted (the legacy D-108 npm self-upgrade flow is superseded
  // by the D-178 release/update substrate). No routing test remains.

  it('routes daemon status through the daemon profile context', () => {
    const dir = makeTmp();
    const dbPath = join(dir, 'server.db');
    const tracePath = join(dir, 'daemon-status-modules.jsonl');
    const home = seedPairHome(dir);
    const env = {
      HOME: home,
      RECUED_SERVER_NAME: 'daemon.recued.test',
      RECUED_BOOT_TRACE: '1',
    };

    const result = runBin(['status', '--db', dbPath, '--port', '8123'], {
      env,
      loaderTracePath: tracePath,
    });
    const loaded = readModuleLoads(tracePath);

    expect(result.status).toBe(0);
    expect(result.stderr).not.toContain('unmigrated-profile');
    expect(result.stderr).not.toContain('has not migrated profile');
    expect(result.stderr).toContain('"profile":"daemon"');
    expect(result.stderr).toContain('"detail":"./cli-context/daemon.js"');
    expect(result.stdout).toContain('Status: stopped');
    expect(result.stdout).toContain('Reachable at:');
    expect(result.stdout).toContain('https://daemon.recued.test');
    expect(existsSync(dbPath)).toBe(false);
    expect(loaded.length).toBeGreaterThan(0);
    expect(loaded.filter((entry) => profileBoundaryForbiddenLoadedModule(entry, {
      allowedContexts: ['daemon'],
    }))).toEqual([]);
  }, forChildren(1));

  it('prints missing daemon log output without creating the DB path', () => {
    const dir = makeTmp();
    const dbPath = join(dir, 'server.db');
    const tracePath = join(dir, 'daemon-logs-modules.jsonl');

    const result = runBin(['logs', '--db', dbPath], { loaderTracePath: tracePath });
    const loaded = readModuleLoads(tracePath);
    const createdDb = existsSync(dbPath);

    expect(result.status).toBe(0);
    expect(result.stderr).not.toContain('has not migrated profile');
    expect(result.stdout).toContain('No log file at');
    expect(createdDb).toBe(false);
    expect(loaded.length).toBeGreaterThan(0);
    expect(loaded.filter((entry) => profileBoundaryForbiddenLoadedModule(entry, {
      allowedCommands: ['logs'],
      allowedContexts: ['daemon'],
    }))).toEqual([]);
  }, forChildren(1));

  // ⛔ RETIRED 2026-10-07. Both reached the server over the rpc socket with the
  // raw realm token, refused (401) on every release from 26.8.1 — and this test
  // asserted exactly that, `connection_error`, as its pass condition. The names
  // still route through the daemon profile and say what to do instead, rather
  // than falling through to the help screen.
  for (const [command, says] of [
    ['auth-status', 'recued auth-status has been removed.'],
    ['lock', 'recued lock has been removed.'],
  ] as const) {
    it(`${command} is retired — it says so, and what to do instead`, () => {
      const dir = makeTmp();
      const dbPath = join(dir, 'server.db');
      const tracePath = join(dir, `daemon-${command}-modules.jsonl`);
      seedAuthDb(dbPath);

      const result = runBin([command, '--db', dbPath, '--port', '1'], {
        loaderTracePath: tracePath,
      });
      const loaded = readModuleLoads(tracePath);

      expect(result.status).toBe(1);
      expect(result.stderr).not.toContain('has not migrated profile');
      expect(result.stderr).toContain(says);
      expect(result.stderr).not.toContain('connection_error');
      expect(loaded.length).toBeGreaterThan(0);
      expect(loaded.filter((entry) => profileBoundaryForbiddenLoadedModule(entry, {
        allowedCommands: ['auth'],
        allowedContexts: ['daemon'],
      }))).toEqual([]);
    }, forChildren(1));
  }

  it('has no forbidden router static imports', () => {
    const source = readFileSync(binPath, 'utf8');
    const staticImports = source
      .split('\n')
      .filter((line) => line.startsWith('import '));

    expect(staticImports.join('\n')).not.toMatch(/better-sqlite3/);
    expect(staticImports.join('\n')).not.toMatch(/['"]\.\/server\.js['"]/);
    expect(staticImports.join('\n')).not.toMatch(/['"]\.\/composition\/bin\//);
    expect(source).not.toMatch(/import\(['"]\.\/bin\.(?:js|ts)['"]\)/);
  });

});
