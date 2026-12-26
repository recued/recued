/** D-418 slice 0 — which package, image or program a local MCP server is, behind whatever starts it: `npx -y <package>`,
 *  `uvx <package>`, `docker run … <image>`, `cmd /c npx …`, or the program itself. Null when it is a script of the
 *  owner's own, whose path says nothing about the service. */

/** The options of each starter that take a value, so the value is not read as the package. */
const NODE_VALUED = new Set(['--registry', '--userconfig', '--cache', '--prefix']);
const PYTHON_VALUED = new Set([
  '--python', '--with', '--index', '--index-url', '--extra-index-url', '--directory', '--env-file', '-p', '-i',
]);
const CONTAINER_VALUED = new Set([
  '-e', '--env', '--env-file', '-v', '--volume', '--mount', '--name', '--network', '--net', '-p', '--publish', '-w',
  '--workdir', '-u', '--user', '--entrypoint', '--platform', '--pull', '--add-host', '-l', '--label', '-m', '--memory',
  '--cpus', '-h', '--hostname', '--cap-drop', '--security-opt',
]);

const SCRIPT_RUNNERS = new Set(['node', 'deno', 'bun', 'tsx', 'ts-node', 'python', 'python3', 'py', 'bash', 'sh', 'zsh']);

const baseName = (command: string): string =>
  (command.split(/[\\/]/).pop() ?? command).toLowerCase().replace(/\.(?:exe|cmd|bat|ps1)$/, '');

/** The first argument that is not an option, or the value of the option that names the package outright. */
const firstOperand = (args: readonly string[], valued: ReadonlySet<string>, naming: readonly string[] = []): string | null => {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const [option, given] = arg.split(/=(.*)/s);
    if (naming.includes(option)) return given ?? args[i + 1] ?? null;
    if (valued.has(arg)) i++;
    else if (!arg.startsWith('-')) return arg;
  }
  return null;
};

const nodePackage = (args: readonly string[]): string | null =>
  firstOperand(args, NODE_VALUED, ['-p', '--package'])?.replace(/(.)@[^@/]*$/, '$1') ?? null;

const pythonPackage = (args: readonly string[]): string | null =>
  firstOperand(args, PYTHON_VALUED, ['--from'])?.replace(/(?:\[.*\])?(?:[=<>~!@].*)?$/, '') ?? null;

const image = (args: readonly string[]): string | null =>
  firstOperand(args, CONTAINER_VALUED)
    ?.replace(/@sha256:.*$/, '').replace(/:[^:/]*$/, '').replace(/^docker\.io\/(?:library\/)?/, '') ?? null;

/** A starter spelled as two words, by its program and the word after it. */
const TWO_WORDS: Readonly<Record<string, (args: readonly string[]) => string | null>> = {
  'npm exec': nodePackage, 'npm x': nodePackage, 'pnpm dlx': nodePackage, 'yarn dlx': nodePackage, 'bun x': nodePackage,
  'pipx run': pythonPackage, 'docker run': image, 'podman run': image,
};

interface Start {
  readonly command: string;
  readonly args: readonly string[];
}

/** What `cmd /c …` starts, the way Windows needs `npx` and others started. Null when it is no such command. */
const behindCmd = (command: string, args: readonly string[]): Start | null => {
  const at = baseName(command) === 'cmd' ? args.findIndex(arg => arg.toLowerCase() === '/c') : -1;
  return at === -1 || args[at + 1] === undefined ? null : { command: args[at + 1], args: args.slice(at + 2) };
};

/** What is started, whichever way it is written: on Windows, Claude Code has `cmd /c npx …` where Cursor has `npx …`. */
export const started = (command: string, args: readonly string[]): Start => behindCmd(command, args) ?? { command, args };

const STARTERS = new Set([
  ...SCRIPT_RUNNERS, 'npx', 'bunx', 'pnpx', 'npm', 'pnpm', 'yarn', 'uv', 'uvx', 'pipx', 'docker', 'podman',
]);

/** The same start on another computer than the one it was written for. `/opt/homebrew/bin/npx` is `npx` there, wherever it
 *  is. A program of the owner's own stays as it is written: only its path says which one it is. */
export const startElsewhere = (command: string, args: readonly string[]): Start => {
  const behind = behindCmd(command, args);
  if (behind !== null) return startElsewhere(behind.command, behind.args);
  const program = baseName(command);
  return { command: STARTERS.has(program) ? program : command, args };
};

export const programOf = (command: string, args: readonly string[]): string | null => {
  const program = baseName(command);
  const behind = behindCmd(command, args);
  if (behind !== null) return programOf(behind.command, behind.args);
  if (program === 'cmd') return null;
  if (program === 'npx' || program === 'bunx' || program === 'pnpx') return nodePackage(args);
  if (program === 'uvx') return pythonPackage(args);
  if (program === 'uv' && args[0] === 'tool' && args[1] === 'run') return pythonPackage(args.slice(2));
  const starter = TWO_WORDS[`${program} ${args[0] ?? ''}`];
  if (starter !== undefined) return starter(args.slice(1));
  const module = args.indexOf('-m');
  if (program.startsWith('python') && module !== -1) return args[module + 1]?.replace(/_/g, '-') ?? null;
  return SCRIPT_RUNNERS.has(program) || program === 'uv' ? null : program;
};
