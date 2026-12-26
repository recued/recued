/** D-125 P4.2 (B3b) — `child_process`-backed spawner for the
 *  `connection.mcp` stdio transport.
 *
 *  `packages/ingredients/src/connection-mcp.ts` is portable engine code
 *  (it can't import the Node-only `child_process`), so it spawns stdio MCP
 *  servers through an injected `StdioSpawn`. This is the server's
 *  implementation:
 *    - `shell: false` + an explicit args array → no shell parsing, so no
 *      shell-injection surface. The command is user-enrolled (Settings →
 *      Connections), never pack-injected (packs reference connections by
 *      name; they don't carry executable config). On Windows a script such
 *      as `npx.cmd` goes through `cmd.exe`, every argument quoted for it
 *      (`windows-program-start.ts`).
 *    - A curated MINIMAL env — `PATH` + `HOME` (on Windows, the few folders
 *      `npx` works in too) + the spec's own `env`
 *      — NOT a full `process.env` inherit, which would hand a user
 *      subprocess the server's entire environment (potentially other
 *      connections' secrets passed via env).
 *    - Newline-delimited JSON-RPC framing over the child's stdin/stdout
 *      (the MCP stdio transport: one JSON message per line, no embedded
 *      newlines). stderr is drained (so the pipe never fills + blocks the
 *      child) with a bounded tail kept for the close diagnostic. ⛔ That
 *      tail is the program's own words, and programs quote the key they were
 *      given ("cannot sign in with …"). It goes into run errors, the audit
 *      trail and the connection's saved health, so the spec's `secrets` are
 *      hidden here, before any of those can read it (D-418).
 *    - SIGTERM → SIGKILL teardown; on Windows the whole tree at once. */

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createHiddenTail } from '@recued/ingredients';
import type { StdioClientHandle, StdioSpawn } from '@recued/ingredients';
import { killProcessGroup } from './supervision/process-group-kill.js';
import { windowsProgramStart, type ProgramStart } from './windows-program-start.js';

/** Max stderr tail kept for diagnostics (the child's logs go to stderr;
 *  we drain it so the pipe never fills + blocks the child, and surface a
 *  bounded tail in the close reason). */
const STDERR_TAIL_MAX = 4096;

/** Grace period between SIGTERM and SIGKILL on teardown. */
const KILL_GRACE_MS = 2000;

/** What a program is told of its computer. `PATH`: launchers like `npx`/`uvx`/`node` are found there. `HOME`: npm's and uv's
 *  caches. On Windows those are under `APPDATA` and `LOCALAPPDATA`: without them npm downloads into the owner's home folder,
 *  and looks for its global programs in one called `${APPDATA}`. A server that drives a browser looks for it in the other
 *  two. libuv adds `SYSTEMROOT`, `TEMP`, `USERPROFILE` and the like by itself. */
const COMPUTER = ['PATH', 'HOME'];
const WINDOWS_COMPUTER = [...COMPUTER, 'APPDATA', 'LOCALAPPDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)'];

/** Build the curated child environment: deliberately minimal, `COMPUTER` + the connection's explicit `config.env`, NOT a
 *  full `process.env` inherit (see the file header). */
export const buildStdioMcpEnvironment = (
  extra: Record<string, string> = {},
  platform: NodeJS.Platform = process.platform,
): Record<string, string> => {
  const windows = platform === 'win32';
  const env: Record<string, string> = {};
  for (const name of windows ? WINDOWS_COMPUTER : COMPUTER) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  for (const [name, value] of Object.entries(extra)) {
    // Windows reads names in any case: `Path` is `PATH` there, not a second one.
    const upper = name.toUpperCase();
    env[windows && WINDOWS_COMPUTER.includes(upper) ? upper : name] = value;
  }
  return env;
};

/** On Windows a signal ends the one process it is sent to, and `npx` is three or four: `cmd.exe`, npm, and the server under
 *  them, which would stay. ⛔ Only while it runs: Windows soon gives the number of an ended one to another program. */
const stopTree = ({ pid, exitCode, signalCode }: ChildProcessWithoutNullStreams): void => {
  if (pid !== undefined && exitCode === null && signalCode === null) killProcessGroup(pid);
};

/** Adapt a spawned child to the portable `StdioClientHandle`. */
const adaptChild = (
  child: ChildProcessWithoutNullStreams,
  secrets: readonly string[],
): StdioClientHandle => {
  let buffer = '';
  const stderrTail = createHiddenTail(STDERR_TAIL_MAX, secrets);
  // Drain stderr so the pipe never fills + blocks the child; keep a tail
  // for the close diagnostic.
  child.stderr.on('data', (chunk: Buffer) => {
    stderrTail.add(chunk.toString('utf8'));
  });
  // Swallow stdin EPIPE — writing to a child that already exited would
  // otherwise emit an unhandled 'error' on the stdin stream; the pending
  // request is rejected via the 'exit' → onClose path instead.
  child.stdin.on('error', () => { /* surfaced via onClose */ });

  return {
    send: (data) => {
      child.stdin.write(`${data}\n`);
    },
    onMessage: (listener) => {
      child.stdout.on('data', (chunk: Buffer) => {
        buffer += chunk.toString('utf8');
        let nl = buffer.indexOf('\n');
        while (nl !== -1) {
          const line = buffer.slice(0, nl);
          buffer = buffer.slice(nl + 1);
          if (line.trim() !== '') listener(line);
          nl = buffer.indexOf('\n');
        }
      });
    },
    onClose: (listener) => {
      // 'close' (not 'exit') — fires AFTER both stdio streams have ended, so
      // a final JSON-RPC response written just before the child exits is
      // routed to its waiting request before we fail the rest as closed.
      child.on('close', (code, signal) => {
        listener({
          code: code ?? undefined,
          reason: stderrTail.text().trim() || (signal ? `signal ${signal}` : undefined),
        });
      });
    },
    onError: (listener) => {
      child.on('error', (err) => listener(err));
    },
    close: () => {
      if (process.platform === 'win32') {
        stopTree(child);
        return;
      }
      try {
        child.kill('SIGTERM');
        const t = setTimeout(() => {
          try { child.kill('SIGKILL'); } catch { /* already exited */ }
        }, KILL_GRACE_MS);
        t.unref();
      } catch { /* already exited */ }
    },
  };
};

/** Build the server-side `StdioSpawn`. One instance is shared by the
 *  executor + watch-poll mcp handlers (both read the same `connectionMcp`
 *  deps at the boot site). Resolves once the child has started ('spawn');
 *  rejects on spawn failure ('error' — ENOENT, EACCES, …) or signal abort
 *  (with an `AbortError`-named error → STEP_TIMEOUT at the handler). */
export const createStdioSpawn = (): StdioSpawn =>
  (spec, opts) =>
    new Promise<StdioClientHandle>((resolve, reject) => {
      // Don't spawn a doomed process for an already-aborted signal.
      if (opts.signal?.aborted) {
        const err = new Error('stdio MCP spawn aborted');
        err.name = 'AbortError';
        reject(err);
        return;
      }

      let child: ChildProcessWithoutNullStreams;
      try {
        const env = buildStdioMcpEnvironment(spec.env);
        const start: ProgramStart = process.platform === 'win32'
          ? windowsProgramStart(spec.command, spec.args, env.PATH) : spec;
        child = spawn(start.command, [...start.args], {
          shell: false,
          stdio: ['pipe', 'pipe', 'pipe'],
          env,
          windowsVerbatimArguments: start.windowsVerbatimArguments,
          // A Recued without a window of its own would open one for each program.
          windowsHide: true,
        });
      } catch (e) {
        reject(e instanceof Error ? e : new Error(String(e)));
        return;
      }

      let settled = false;
      const finish = (fn: () => void): void => {
        if (settled) return;
        settled = true;
        opts.signal?.removeEventListener('abort', onAbort);
        fn();
      };
      function onAbort(): void {
        finish(() => {
          try { child.kill('SIGKILL'); } catch { /* ignore */ }
          const err = new Error('stdio MCP spawn aborted');
          err.name = 'AbortError';
          reject(err);
        });
      }

      // Wire the spawn / error listeners BEFORE the abort listener so a
      // synchronous-ish 'error' (bad command) is never missed.
      child.once('spawn', () => {
        finish(() => resolve(adaptChild(child, spec.secrets ?? [])));
      });
      // Pre-start failure (the command doesn't exist / isn't executable).
      child.once('error', (err: Error) => {
        finish(() => reject(err));
      });

      opts.signal?.addEventListener('abort', onAbort, { once: true });
    });
