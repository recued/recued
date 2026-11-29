/** The names AI apps start `recued --mcp` under (D-334), apart from the keys
 *  saved for them (`mcp-app-keys.ts`).
 *
 *  ⚠ Light on purpose: `recued --mcp` reads the app's name before it decides
 *  whether to pipe to the running server (D-411, `mcp-local-pipe.ts`), so this
 *  imports nothing beyond `node:` and the argument parser. */

import { homedir } from 'node:os';
import { isAbsolute, resolve, sep } from 'node:path';
import { getArg } from './cli/parse.js';

/** The row for every app that has no key of its own. No app may take this name. */
export const EVERY_APP = '*';

export const MCP_APP_NAME_MAX_LENGTH = 1024;

// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTER = /[\x00-\x1f\x7f]/;

/** Why `raw` cannot name an app, or null when it can. */
export const mcpAppNameProblem = (raw: string): string | null => {
  const name = raw.trim();
  if (name.length === 0) return 'is empty';
  if (name === EVERY_APP) return 'is the name kept for every app';
  // An app that does not fill in the plugin's placeholders hands them over as written.
  if (name.includes('${')) return 'is a placeholder the app did not fill in';
  if (name.length > MCP_APP_NAME_MAX_LENGTH) return `is longer than ${MCP_APP_NAME_MAX_LENGTH} characters`;
  if (CONTROL_CHARACTER.test(name)) return 'contains a line break or another control character';
  return null;
};

/** One spelling per app: a folder, `~/…` included, becomes its absolute path;
 *  any other name is kept as given. `list` shows folders under the home folder
 *  as `~/…`, so a name copied from it reaches the same app. */
export const normalizeMcpAppName = (raw: string, home: string = homedir()): string => {
  const name = raw.trim();
  const expanded = name === '~' || name.startsWith('~/') || name.startsWith(`~${sep}`)
    ? `${home}${name.slice(1)}`
    : name;
  return isAbsolute(expanded) ? resolve(expanded) : expanded;
};

/** How an app is shown to the owner: a folder under the home folder as `~/…`. */
export const displayMcpAppName = (app: string, home: string = homedir()): string =>
  home.length > 1 && (app === home || app.startsWith(`${home}${sep}`))
    ? `~${app.slice(home.length)}`
    : app;

/** The app this `recued --mcp` was started for: `--app <name>`, else
 *  `PLUGIN_DATA`. `problem` says why a name that was given cannot be used. */
export const mcpAppOfStart = (
  args: string[],
  env: NodeJS.ProcessEnv,
): { app: string | null; problem: string | null } => {
  const given = getArg(args, 'app');
  const [raw, source] = given !== undefined ? [given, '--app'] : [env.PLUGIN_DATA, 'PLUGIN_DATA'];
  if (raw === undefined || raw.trim().length === 0) return { app: null, problem: null };
  const problem = mcpAppNameProblem(raw);
  return problem === null
    ? { app: normalizeMcpAppName(raw), problem: null }
    : { app: null, problem: `${source} ${problem}` };
};
