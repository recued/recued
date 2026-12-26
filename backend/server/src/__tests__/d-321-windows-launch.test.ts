/** D-321 — on Windows npm installs a program as a script (`eslint.cmd`), and a pack runs it like any other. What starts a
 *  script has tests of its own (`windows-program-start.test.ts`). Here: an action, a version check and a location the owner
 *  set all start it that way, and none of them opens a window. */

import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SpawnOptions } from 'node:child_process';

import { createCliInvocationExecutor, createLaunchingSpawn } from '../cli-invocation-executor.js';
import { unreachableInterpreter } from '../cli-owner-location.js';
import { createCliToolStatus } from '../cli-tool-status.js';

type Exec = ReturnType<typeof createCliInvocationExecutor>;
type Spawn = Parameters<typeof createLaunchingSpawn>[0];

const NPM = 'C:\\Users\\ann\\AppData\\Roaming\\npm';
const NODE = 'C:\\Program Files\\nodejs';
/** What npm writes: the lines that find its own folder, then what it starts. */
const shim = (last: string): string => ['@ECHO off', 'GOTO start', ':find_dp0', 'SET dp0=%~dp0', 'EXIT /b', ':start', 'SETLOCAL', 'CALL :find_dp0', last, ''].join('\r\n');
const ESLINT = shim('  SET "_prog=node"\r\n"%_prog%"  "%dp0%\\node_modules\\eslint\\bin\\eslint.js" %*');
const NATIVE = shim('"%dp0%\\node_modules\\opencode-ai\\bin\\opencode.exe"   %*');

/** A program that starts, prints `out` and ends well; `started` holds how. */
const programs = (out = ''): { spawn: NonNullable<Spawn>; started: { command: string; args: string[]; options: SpawnOptions }[] } => {
  const started: { command: string; args: string[]; options: SpawnOptions }[] = [];
  const spawn = ((command: string, args: string[], options: SpawnOptions) => {
    started.push({ command, args: [...args], options });
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: null, pid: undefined, kill: () => true });
    queueMicrotask(() => {
      child.emit('spawn');
      child.stdout.end(out);
      child.stderr.end();
      child.stdout.once('close', () => { child.emit('exit', 0, null); child.emit('close', 0, null); });
      child.stdout.resume();
    });
    return child;
  }) as unknown as NonNullable<Spawn>;
  return { spawn, started };
};

/** `process.platform` while `act` runs. */
const on = async <T>(platform: NodeJS.Platform, act: () => Promise<T>): Promise<T> => {
  const here = process.platform;
  Object.defineProperty(process, 'platform', { value: platform });
  try { return await act(); } finally { Object.defineProperty(process, 'platform', { value: here }); }
};

const dirs: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("an action's program", () => {
  const files: Record<string, string> = {
    [`${NPM}\\eslint.cmd`]: ESLINT, [`${NODE}\\node.exe`]: '', 'C:\\bin\\rg.exe': '', 'C:\\gradle\\bin\\gradle.bat': '@java -jar x.jar %*',
  };
  const launch = (command: string, args: string[], platform: NodeJS.Platform = 'win32', cwd = 'C:\\work') => {
    const { spawn, started } = programs();
    createLaunchingSpawn(spawn, platform, { isExecutable: path => path in files, readScript: path => files[path]! })(
      command, args, { env: { Path: `C:\\bin;${NPM};${NODE};C:\\gradle\\bin` }, cwd, shell: false });
    return started;
  };

  it('that npm installed is started by Node, by its name or by a full path the owner set', () => {
    for (const command of ['eslint', `${NPM}\\eslint.cmd`]) {
      const [started] = launch(command, ['--fix', 'a "b" & c\n']);
      expect(started).toMatchObject({ command: `${NODE}\\node.exe`, args: [`${NPM}\\node_modules\\eslint\\bin\\eslint.js`, '--fix', 'a "b" & c\n'] });
      // Node is told its own name, not the script's.
      expect(started!.options).not.toHaveProperty('argv0');
      expect(started!.options).toMatchObject({ cwd: 'C:\\work', shell: false, windowsVerbatimArguments: undefined });
    }
  });

  it('of any other kind starts as before, under the name the pack gives it', () => {
    expect(launch('rg', ['a|b'])).toMatchObject([{ command: 'C:\\bin\\rg.exe', args: ['a|b'], options: { argv0: 'rg' } }]);
    // Not a full path: from the folder it starts in, as given.
    expect(launch('.\\tools\\rg', ['x'])).toMatchObject([{ command: '.\\tools\\rg', args: ['x'] }]);
    expect(launch('/usr/bin/rg', ['x'], 'linux')).toMatchObject([{ command: '/usr/bin/rg', args: ['x'] }]);
  });

  it('that is another script gets its line as it is, and nothing `cmd.exe` acts on', () => {
    expect(launch('gradle', ['test'])).toMatchObject([{ args: ['/d', '/e:on', '/v:off', '/s', '/c', '""C:\\gradle\\bin\\gradle.bat" test"'], options: { windowsVerbatimArguments: true } }]);
    expect(() => launch('gradle', ['test', 'a & del b'])).toThrow('gradle.bat is a script, and is given no argument');
    expect(() => launch('gradle', ['test'], 'win32', '\\\\nas\\work')).toThrow('cannot run in a network folder');
  });

  it('that is nowhere fails as missing, also by a full path', () => {
    for (const command of ['prettier', `${NPM}\\prettier.cmd`]) {
      expect(() => launch(command, [])).toThrow(expect.objectContaining({ code: 'ENOENT', path: command }));
    }
  });
});

describe('a window', () => {
  const call = {
    slug: 'recued-core/eslint', operation_key: 'lint', operation_id: 'recued-core/eslint.lint', args: {}, timeout_ms: 5_000,
    binding: { kind: 'cli_invocation', argv_template: ['eslint', '.'], shape: 'text', exit_code_handling: 'zero_is_success' },
  } as unknown as Parameters<Exec>[0];

  it.each([['win32', false], ['darwin', true], ['linux', true]] as const)('on %s an action leads a group of its own: %s', async (platform, detached) => {
    const { spawn, started } = programs('done');
    await on(platform, () => createCliInvocationExecutor({ spawn })(call));
    // A detached program on Windows has no console, so what it starts opens one.
    expect(started).toMatchObject([{ options: { detached, windowsHide: true } }]);
  });

  it.each([['win32', false], ['linux', true]] as const)('and so does a version check on %s: %s', async (platform, detached) => {
    const dir = mkdtempSync(join(tmpdir(), 'recued-windows-launch-'));
    dirs.push(dir);
    const file = join(dir, 'opencode.cmd');
    writeFileSync(file, NATIVE, { mode: 0o755 });
    const { spawn, started } = programs('1.18.35');
    const report = await createCliToolStatus({ platform, spawn, env: () => ({ PATH: dir }) })
      .check({ probe: [file, '--version'], tested: { from: '1.18.35', before: '2.0.0' } });
    expect(report).toMatchObject({ state: 'ready', probe_result: { kind: 'version', version: '1.18.35' } });
    expect(started).toMatchObject([{ args: ['--version'], options: { detached, windowsHide: true } }]);
    expect(started[0]!.command.endsWith(platform === 'win32' ? 'opencode-ai\\bin\\opencode.exe' : 'opencode.cmd')).toBe(true);
  });
});

describe('a program that starts with Node, with no Node there', () => {
  it('is broken on its page and in its version check, which say what is missing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'recued-windows-launch-'));
    dirs.push(dir);
    const [byNode, native] = ['eslint.cmd', 'opencode.cmd'].map(name => join(dir, name)) as [string, string];
    writeFileSync(byNode, ESLINT, { mode: 0o755 });
    writeFileSync(native, NATIVE, { mode: 0o755 });
    expect(unreachableInterpreter(byNode, [dir], 'C:\\bin', 'win32')).toBe('node.exe');
    expect(unreachableInterpreter(native, [dir], 'C:\\bin', 'win32')).toBeUndefined();
    const { spawn, started } = programs('9.1.0');
    const report = await createCliToolStatus({ platform: 'win32', spawn, env: () => ({ Path: dir }) })
      .check({ probe: [byNode, '--version'], tested: { from: '9.0.0', before: '10.0.0' } });
    expect(report).toMatchObject({
      state: 'broken',
      probe_result: { cause: 'start', error: 'eslint.cmd starts with Node, and node.exe is neither on its PATH nor beside it' },
    });
    expect(started).toEqual([]);
  });
});
