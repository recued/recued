/** D-418, D-321 — how Windows starts a program that may be a script. npm installs every program there as one, `codex.cmd`,
 *  and only `cmd.exe` runs those: `spawn` looks for `codex.exe` alone, and refuses a `.cmd` it is given (Node, since
 *  CVE-2024-27980).
 *
 *  🔑 WHAT NPM WRITES ONLY STARTS A FILE BESIDE IT, so that file is started instead, by Node. No shell reads the
 *  arguments, so each arrives as it was written, with its line breaks too, which `cmd.exe` cannot pass on.
 *
 *  Any other script (`npx.cmd`, `gradle.bat`) goes through `cmd.exe`. ⛔ AN ARGUMENT IS THEN READ THREE TIMES: by `cmd.exe`,
 *  by it again where the script passes its arguments on (`%*`), and by the program. It has to come out as it was written, so:
 *    - it stands in quotes, where `&`, `|`, `<`, `>` and `^` are text in both of `cmd.exe`'s reads, and a quote in it is
 *      doubled, which the program reads as one;
 *    - `%` names a variable even there. `%cd:~,%` stands for nothing, and no name can begin right after it.
 *  Rust starts scripts this way since CVE-2024-24576 (`make_bat_command_line`). */

import { readFileSync } from 'node:fs';
import { win32 } from 'node:path';
import { createCliBinaryPathResolver, type CliBinaryReachabilityOptions } from './cli-binary-reachability.js';

export interface ProgramStart {
  readonly command: string;
  readonly args: readonly string[];
  /** The arguments are already written for the program, so `spawn` must not quote them again. */
  readonly windowsVerbatimArguments?: true;
}

export interface ProgramStartOptions {
  /** The owner wrote the arguments, as an MCP server's. ⛔ Otherwise a script that only `cmd.exe` runs is given none with a
   *  sign `cmd.exe` acts on: in quotes it is text, but a script may take the quotes off again. An action's come from an AI. */
  readonly ownersArguments?: boolean;
  /** The folder it will start in. */
  readonly cwd?: string;
  /** Default: `process.platform`. */
  readonly platform?: NodeJS.Platform;
  /** The files there are, and a script's text. Injected by tests. */
  readonly isExecutable?: CliBinaryReachabilityOptions['isExecutable'];
  readonly readScript?: (path: string) => string;
}

const SCRIPT = /\.(?:bat|cmd)$/i;

/** The lines npm writes around the one that starts the program (its cmd-shim, 4 to 8). */
const NPM_LINES = new Set([
  '', '@echo off', 'goto start', ':find_dp0', 'set dp0=%~dp0', 'exit /b', 'exit /b %errorlevel%', ':start', 'setlocal',
  'endlocal', 'call :find_dp0', 'if exist "%dp0%\\node.exe" (', 'set "_prog=%dp0%\\node.exe"', ') else (',
  'set "_prog=node"', 'set pathext=%pathext:;.js;=;%', ')',
]);
/** That line: Node with the options on the program's own first line, and its file; or a native program's file alone. */
const NPM_START =
  /^(?:endlocal & goto #_undefined_# 2>nul \|\| title %comspec% & )?(?:"%_prog%"((?: +[^\s"%&|<>^!]+)*) +)?"%dp0%\\([^"%]+)" +%\*$/i;

interface NpmScript {
  /** The file it starts, from its own folder. */
  readonly file: string;
  /** What Node is given before it. Absent for a native program. */
  readonly nodeOptions?: readonly string[];
}

/** What the script at `path` starts, when npm wrote it and it does nothing else. Anything unknown in it, and it is a script
 *  like any other: npm's own `npx.cmd`, a package manager that writes its own form, one a person changed. */
const npmScript = (path: string, readScript: (path: string) => string): NpmScript | undefined => {
  let lines: string[];
  try {
    lines = readScript(path).split(/\r?\n/).map(line => line.trim());
  } catch {
    return undefined;
  }
  const own = lines.filter(line => !NPM_LINES.has(line.toLowerCase()));
  const [, options, file] = (own.length === 1 && NPM_START.exec(own[0]!)) || [];
  if (file === undefined) return undefined;
  const byNode = lines.some(line => line.toLowerCase() === 'set "_prog=node"');
  if (options !== undefined) return byNode ? { file, nodeOptions: options.split(' ').filter(Boolean) } : undefined;
  return /\.(?:com|exe)$/i.test(file) ? { file } : undefined;
};

/** `node.exe` for the script at `path`: the one beside it, as the script itself prefers, or the first on `PATH`. */
const nodeFor = (path: string, PATH: string | undefined, isExecutable: ProgramStartOptions['isExecutable']): string | undefined =>
  createCliBinaryPathResolver({ path: `${win32.dirname(path)};${PATH ?? ''}`, platform: 'win32', isExecutable })('node.exe');

const read = (path: string): string => readFileSync(path, 'utf8');

/** Whether the program at `path` needs Node and none is there for it: it would not start, so the pack's page says why. */
export const windowsScriptMissesNode = (path: string, PATH: string | undefined, options: ProgramStartOptions = {}): boolean =>
  SCRIPT.test(path)
  && npmScript(path, options.readScript ?? read)?.nodeOptions !== undefined
  && nodeFor(path, PATH, options.isExecutable) === undefined;

/** Nothing in it that either reader takes for more than text. */
const PLAIN = /^[\w#$*+\-./:?@\\]*[\w#$*+\-./:?@]$/;
/** What `cmd.exe` acts on once it stands outside quotes, or in them. */
// eslint-disable-next-line no-control-regex
const CMD_SIGN = /[\u0000-\u001f"%!&|<>^]/;

const quote = (arg: string): string => {
  // A backslash is only special before a quote: the ones there, and the ones before the closing quote, are doubled.
  const text = arg.replace(/(\\*)("|$)/g, (_, slashes: string, end: string) => slashes + slashes + end + end);
  return `"${text.replaceAll('%', '%%cd:~,%')}"`;
};

const throughCmd = (script: string, args: readonly string[], { ownersArguments, cwd }: ProgramStartOptions): ProgramStart => {
  const name = win32.basename(script);
  if (args.some(arg => /[\r\n]/.test(arg))) {
    throw new Error(`On Windows, ${name} is a script, and cannot be given an argument with a line break in it`);
  }
  if (ownersArguments !== true && args.some(arg => CMD_SIGN.test(arg))) {
    throw new Error(`On Windows, ${name} is a script, and is given no argument with one of these signs in it: " % ! & | < > ^`);
  }
  // `cmd.exe` says so and goes on, in the Windows folder.
  if (cwd !== undefined && /^[\\/]{2}/.test(cwd)) {
    throw new Error(`On Windows, ${name} is a script, and cannot run in a network folder (${cwd})`);
  }
  const line = [quote(script), ...args.map(arg => (PLAIN.test(arg) ? arg : quote(arg)))].join(' ');
  return {
    command: process.env.COMSPEC ?? 'cmd.exe',
    // No AutoRun, the extensions `%cd:~,%` needs, no `!name!`, and exactly this line in its outer quotes.
    args: ['/d', '/e:on', '/v:off', '/s', '/c', `"${line}"`],
    windowsVerbatimArguments: true,
  };
};

/** What starts the program at `file`: the file itself, except a script on Windows. That is what npm's script there starts, or
 *  `cmd.exe` for another. */
export const programFileStart = (
  file: string,
  args: readonly string[],
  PATH: string | undefined,
  options: ProgramStartOptions = {},
): ProgramStart => {
  if ((options.platform ?? process.platform) !== 'win32' || !SCRIPT.test(file)) return { command: file, args };
  const npm = npmScript(file, options.readScript ?? read);
  if (npm === undefined) return throughCmd(file, args, options);
  const program = win32.join(win32.dirname(file), npm.file);
  if (npm.nodeOptions === undefined) return { command: program, args };
  const node = nodeFor(file, PATH, options.isExecutable);
  if (node === undefined) {
    throw new Error(`${win32.basename(file)} starts with Node, and node.exe is neither on its PATH nor beside it`);
  }
  return { command: node, args: [...npm.nodeOptions, program, ...args] };
};

/** What starts an MCP server's `command` on Windows, found over the server's own `PATH`. */
export const windowsProgramStart = (
  command: string,
  args: readonly string[],
  PATH: string | undefined,
  options: ProgramStartOptions = {},
): ProgramStart => {
  const file = createCliBinaryPathResolver({ path: PATH ?? '', platform: 'win32', isExecutable: options.isExecutable })(command);
  if (file !== undefined) return programFileStart(file, args, PATH, { ...options, ownersArguments: true, platform: 'win32' });
  // `spawn` says itself that a program is not there, but refuses the name of a script for being one.
  if (SCRIPT.test(command)) throw new Error(`spawn ${command} ENOENT`);
  return { command, args };
};
