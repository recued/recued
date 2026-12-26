/** CLI argument parsing helpers.
 *
 *  Shared between the top-level argv parse in bin.ts (which decides
 *  which subcommand to dispatch) and per-subcommand slice parsing
 *  inside commands/*.ts. Kept as free functions over an explicit
 *  `args` array so the same helpers work on `process.argv.slice(2)`
 *  and on a positional slice handed to a subcommand.
 *
 *  Error convention: helpers that accept user-supplied values
 *  (`argNumeric`, future validators) log to stderr and `process.exit(1)`
 *  on bad input. This is fine in a Node CLI — callers match the
 *  existing shape of bin.ts.
 */

/** Flags removed with their settings on 2026-10-09, each with what does its job.
 *  Nothing read their values, so `recued --db-path X` quietly opened the realm
 *  at the default path instead of X (exit 0, no warning — verified). `bin.ts`
 *  now refuses them before anything opens. Refused, not ignored: no installer,
 *  service template or doc ever passed one to the server (every past
 *  `--data-path` went to the retired `rollback.mjs`), so no installed service
 *  can be stopped by it. The config-file and env forms are ignored with a
 *  warning instead — see `@recued/config` `bootstrap-keys.ts`. */
export const RETIRED_FLAGS: ReadonlyMap<string, string> = new Map([
  ['--data-path', 'use --db <file>: the data folder is the folder that holds the database'],
  ['--db-path', 'use --db <file>'],
  ['--host', 'set "network.lan_bind_address" under [runtime] in config.toml'],
  ['--bind-host', 'set "network.lan_bind_address" under [runtime] in config.toml'],
  ['--mcp-port', 'MCP is served at /mcp on the server\'s own port (--port)'],
]);

/** The removed flags `args` uses, in order, each once — `--host=x` included. */
export const findRetiredFlags = (args: readonly string[]): string[] => {
  const found: string[] = [];
  for (const arg of args) {
    const flag = arg.startsWith('--') ? arg.split('=', 1)[0] : arg;
    if (RETIRED_FLAGS.has(flag) && !found.includes(flag)) found.push(flag);
  }
  return found;
};

/** Arguments that hold several words where one option belongs, each once, in order:
 *  `"--mcp --app chatgpt-desktop"` arriving as ONE argument. An app's settings form
 *  that takes one entry per argument hands this over when the whole line goes into
 *  one entry (the ChatGPT desktop app, 2026-12-20). `parsePositionals` skips every
 *  token that starts with `--`, so it reached no subcommand and no `--mcp`: `recued`
 *  began to SERVE on the app's pipe, and quit only because the owner's server
 *  already held the port (exit 4). With no server running it would have started
 *  one under the app. `bin.ts` refuses these before anything opens.
 *
 *  Only the name counts, the part before any `=`: `--db=/My Files/recued.db` is one
 *  option whose value has a space, and a value in its own argument is never
 *  checked. Refused, not ignored: nothing Recued writes or documents passes one
 *  (checked 2026-12-20: the LaunchAgent lists each argument; the systemd units and
 *  the daemon plist split words; `recued-supervise` forwards "$@"; the Windows
 *  shortcut's arguments are unquoted; the managed launcher spawns from an array;
 *  no doc or Connect-tab `args` joins two). */
export const findJoinedOptions = (args: readonly string[]): string[] => {
  const found: string[] = [];
  for (const arg of args) {
    if (!arg.startsWith('--')) continue;
    if (/\s/.test(arg.split('=', 1)[0]) && !found.includes(arg)) found.push(arg);
  }
  return found;
};

/** A joined argument as its refusal shows it: the option names, every other word as
 *  `…`. ⛔ Never the argument itself: it can carry a key (`"--token recued_…"`), and
 *  an app keeps what its servers print to stderr in its own log, which is how a key
 *  pasted into the wrong field reached the ChatGPT app's log (2026-12-20). */
export const describeJoinedOption = (arg: string): string =>
  arg.trim().split(/\s+/).map((word) => {
    const [name, ...value] = word.split('=');
    if (!/^--[a-z][a-z0-9-]*$/.test(name)) return '…';
    return value.length > 0 ? `${name}=…` : name;
  }).join(' ');

/** Flags that take a following value — must skip their value when
 *  scanning for positionals. Mirrors every valued flag accepted downstream:
 *  the backend's own `--db`, plus the bootstrap flags `parseCliOverrides`
 *  (@recued/config) understands. A valued flag missing here leaks its value
 *  into the positional list, where it is mis-read as a subcommand — e.g.
 *  `--bind-port 9000 start` would route to subcommand "9000". The `--flag=value`
 *  spelling needs no entry (the whole token starts with `--` and is skipped).
 *
 *  The RETIRED flags stay listed: `--host 0.0.0.0 serve` must still parse as
 *  `serve`, so that `bin.ts` reaches its refusal instead of showing help for a
 *  subcommand called "0.0.0.0". */
export const FLAGS_WITH_VALUES = new Set([
  '--db',
  '--config',
  '--port',
  '--bind-port',
  ...RETIRED_FLAGS.keys(),
  '--webhook-port',
  // ⛔⛔ D-228 — `recued mcp --token <bearer>`. WITHOUT THIS ENTRY THE FLAG DOES
  // NOT WORK AT ALL: `parsePositionals` skips any `--flag` it does not know but
  // NOT that flag's VALUE, so the bearer lands as `positionals[0]`, is read as
  // the subcommand, misses `KNOWN_SUBCOMMANDS`, and the router prints HELP
  // instead of starting the server.
  //
  // 🔑 That made slice 1's advertised recovery path a dead end — the stderr
  // notice says "pass --token <bearer>", and slice 6 made the token-less refusal
  // total, so a user following the instruction got the help screen and no
  // server. `cli-context/mcp.ts` reads the flag correctly; nothing upstream ever
  // let it through. Found by the first end-to-end boot that actually PRESENTED a
  // token — the unit tests all called the context directly and skipped the
  // router entirely.
  '--token',
  // `recued --mcp --app <name>` and `recued mcp-key set --app <name> --key-file
  // <path>` (`mcp-app-keys.ts`). Same trap as `--token`: an app's config that
  // passes `--app claude-code` would otherwise route to a subcommand called
  // "claude-code" and get the help screen.
  '--app',
  '--key-file',
  // D-178 — `recued report-boot-failure --exit-code <n> [--bin-dir <dir>]`.
  // Same trap as `--token` directly above: an unlisted value-flag leaves its
  // value sitting in `positionals[0]`, where it is read as the subcommand.
  '--exit-code',
  '--bin-dir',
  // D-178 — `recued update-lease claim --pid <pid> --operation <text>`. This
  // verb READS `positionals[1]` (claim/release), so an unlisted value-flag does
  // not merely land harmlessly further down the list the way `--reason` does on
  // `revert-release`: it lands ON the action and the verb refuses itself.
  '--pid',
  '--operation',
  // D-178 — `recued release-floor raise --sequence <n>`. Reads `positionals[1]`
  // like the lease verb, so an unlisted value-flag lands ON the action.
  '--sequence',
]);

export const getFlag = (args: string[], name: string): boolean =>
  args.includes(`--${name}`) || (name.length === 1 && args.includes(`-${name}`));

export const getArg = (args: string[], name: string): string | undefined => {
  const idx = args.indexOf(`--${name}`);
  return idx !== -1 && idx + 1 < args.length ? args[idx + 1] : undefined;
};

/** Walk `args`, skipping `--flag`s and their values (per FLAGS_WITH_VALUES),
 *  returning bare positionals in order. `positionals[0]` is the
 *  subcommand name; `positionals[1..]` are subcommand-specific. */
export const parsePositionals = (args: string[]): string[] => {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (FLAGS_WITH_VALUES.has(args[i])) { i++; continue; }
    if (args[i].startsWith('--')) continue;
    out.push(args[i]);
  }
  return out;
};

/** Subcommand-scoped value read — same shape as `getArg` but named
 *  differently for call-site clarity inside per-subcommand code. */
export const argValue = (args: string[], flag: string): string | undefined => {
  const i = args.indexOf(`--${flag}`);
  if (i < 0 || i === args.length - 1) return undefined;
  return args[i + 1];
};

/** Subcommand-scoped flag read. */
export const argFlag = (args: string[], flag: string): boolean =>
  args.includes(`--${flag}`);

/** Parse an optional non-negative numeric flag. Returns undefined when
 *  absent; exits the process with an error message when present but
 *  unparseable, so callers don't have to re-raise. */
export const argNumeric = (args: string[], flag: string): number | undefined => {
  const raw = argValue(args, flag);
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) {
    console.error(`--${flag} must be a non-negative number (got '${raw}').`);
    process.exit(1);
  }
  return n;
};
