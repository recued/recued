/** D-411 — where the local MCP door's socket lives, and the checks both ends make.
 *
 *  The server opens its MCP door on a Unix socket in the realm's folder, and
 *  `recued --mcp` pipes to it (`mcp-local-pipe.ts`). It is a socket and never
 *  `127.0.0.1:<port>` because whatever listens on a port gets the contract key,
 *  and while the server is stopped any program may listen there. A socket in a
 *  folder only this account can open cannot have been made by another account.
 *
 *  ⚠ Light on purpose (`node:` only): `recued --mcp` reads it at every start. */

import { createHash } from 'node:crypto';
import { lstatSync, realpathSync, type Stats } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';

/** The folder beside the realm database that holds the socket (mode 0700). */
export const LOCAL_MCP_DOOR_FOLDER = 'run';

/** The header a pipe names its app in (`--app` / `PLUGIN_DATA`, URI-encoded): the
 *  app a saved key is looked up for, and the app a start is recorded under.
 *  Honoured by the local door only; the network door never reads it. */
export const LOCAL_MCP_APP_HEADER = 'x-recued-mcp-app';

/** Present until one of a start's requests is answered: the door then records
 *  the app's start, so `recued mcp-key set` offers it (D-334). */
export const LOCAL_MCP_START_HEADER = 'x-recued-mcp-start';

/** D-411 slice 2 — a start with no key of its own runs under the key saved for
 *  its app (or for every app). The pipe names the saved key's id it was given at
 *  start, and the door serves the request only while that is still the key saved
 *  for the app, so a key the owner changed or cleared is never used, and never
 *  silently swapped for another. */
export const LOCAL_MCP_SAVED_KEY_HEADER = 'x-recued-mcp-saved-key';

/** The door's answer to "which key is saved for this app": `200 { for, token_id }`,
 *  or `404 { error: { code, message } }` with a code from `LOCAL_MCP_SAVED_KEY_REFUSALS`. */
export const LOCAL_MCP_SAVED_KEY_PATH = '/local/saved-key';

/** Why the door will not serve a saved key; each message says what to do. */
export const LOCAL_MCP_SAVED_KEY_REFUSALS = [
  'no_saved_key',
  'saved_key_unusable',
  'saved_key_changed',
  'saved_keys_unavailable',
] as const;
export type LocalMcpSavedKeyRefusal = (typeof LOCAL_MCP_SAVED_KEY_REFUSALS)[number];

/** The longest path a Unix socket address holds here: `sun_path` less its NUL. */
const MAX_SOCKET_PATH_BYTES: Partial<Record<NodeJS.Platform, number>> = {
  darwin: 103,
  freebsd: 103,
  openbsd: 103,
  linux: 107,
};

/** Why `path` is too long for a socket address here, or null when it fits. */
const socketPathTooLong = (path: string, platform: NodeJS.Platform): string | null => {
  const max = MAX_SOCKET_PATH_BYTES[platform];
  if (max === undefined) return null;
  const bytes = Buffer.byteLength(path);
  return bytes > max ? `its path is ${String(bytes)} bytes, and a socket path may have ${String(max)} here` : null;
};

/** The realm's database path as the file system names its folder, so that two
 *  spellings of one realm (`/tmp/…` and `/private/tmp/…` on a Mac, a link) reach
 *  one door. A folder that does not exist yet keeps the path as given. */
const realmPathOf = (dbPath: string): string => {
  const db = resolve(dbPath);
  try { return join(realpathSync.native(dirname(db)), basename(db)); } catch { return db; }
};

/** The per-user folder a realm's door moves to when its own folder's path is too
 *  long for a socket: `~/.recued/run`, `~/.recued` being where Recued already
 *  keeps per-user state. The same checks hold there: 0700, owned by this account. */
export const LOCAL_MCP_DOOR_HOME_FOLDER = '.recued';

/** The home folder both ends use for `LOCAL_MCP_DOOR_HOME_FOLDER`: `HOME` from the
 *  environment they were given, as `os.homedir()` reads it from the process's. */
export const localMcpDoorHome = (env: NodeJS.ProcessEnv = process.env) => (): string =>
  (env.HOME !== undefined && env.HOME !== '' ? env.HOME : homedir());

/** `<realm folder>/run/<realm file name>.mcp.sock`: one socket per realm, so two
 *  realms in one folder never share a door.
 *
 *  ⛔ D-411 slice 5 — A SOCKET ADDRESS HOLDS 103 BYTES ON A MAC (107 ON LINUX),
 *  and a realm in a deep folder, a long account name or a synced folder passes
 *  that. Its door then goes to `~/.recued/run/<realm hash>.mcp.sock` instead,
 *  which fits unless the home folder's own path is some 60 bytes long. Both ends
 *  compute the same place from the realm's path, so nothing is published. */
export const localMcpDoorPath = (
  dbPath: string,
  platform: NodeJS.Platform = process.platform,
  home: () => string = homedir,
): string => {
  const db = realmPathOf(dbPath);
  const stem = basename(db, extname(db)) || 'realm';
  const inRealm = join(dirname(db), LOCAL_MCP_DOOR_FOLDER, `${stem}.mcp.sock`);
  if (socketPathTooLong(inRealm, platform) === null) return inRealm;
  const realm = createHash('sha256').update(db, 'utf8').digest('hex').slice(0, 16);
  return join(home(), LOCAL_MCP_DOOR_HOME_FOLDER, LOCAL_MCP_DOOR_FOLDER, `${realm}.mcp.sock`);
};

/** D-411 slice 4 — where a Windows server publishes its door (a named pipe whose
 *  name changes each boot, and the secret it proves itself with,
 *  `local-mcp-door-handshake.ts`): the user's own `%LOCALAPPDATA%\recued\run\`,
 *  one file per realm, WHATEVER FOLDER THE REALM IS IN. A realm under a shared
 *  folder would otherwise publish the secret where other accounts can read it.
 *  Both ends run as the user, so both resolve the same file. */
export const localMcpDoorRecordPath = (
  dbPath: string,
  env: NodeJS.ProcessEnv = process.env,
  home: () => string = homedir,
): string => {
  const base = env.LOCALAPPDATA !== undefined && env.LOCALAPPDATA !== ''
    ? env.LOCALAPPDATA
    : join(home(), 'AppData', 'Local');
  // A Windows path names the same file in any case.
  const realm = createHash('sha256').update(resolve(dbPath).toLowerCase(), 'utf8').digest('hex').slice(0, 16);
  return join(base, 'recued', LOCAL_MCP_DOOR_FOLDER, `${realm}.mcp-door.json`);
};

/** Why there can be no local door at `path` on this machine, or null when there can.
 *  On Windows the door is a named pipe, which has no such path limit. */
export const localMcpDoorUnavailable = (
  path: string,
  platform: NodeJS.Platform = process.platform,
): string | null => {
  if (platform === 'win32') return null;
  if (MAX_SOCKET_PATH_BYTES[platform] === undefined) return `there is no local MCP door on ${platform} yet`;
  return socketPathTooLong(path, platform);
};

const currentUid = (): number | undefined =>
  typeof process.getuid === 'function' ? process.getuid() : undefined;

const lstatOrNull = (path: string): Stats | null => {
  try { return lstatSync(path); } catch { return null; }
};

/** Why `folder` is not one only this account can use, or null when it is: a real
 *  folder (a link is refused), owned by this account, closed to group and others. */
export const privateFolderProblem = (folder: string, uid: number | undefined = currentUid()): string | null => {
  const stats = lstatOrNull(folder);
  if (stats === null) return 'it does not exist';
  if (!stats.isDirectory()) return 'it is not a folder';
  if (uid !== undefined && stats.uid !== uid) return 'another account owns it';
  if ((stats.mode & 0o077) !== 0) return 'other accounts can open it';
  return null;
};

/** Why `path` is not a socket this account made, or null when it is. */
export const ownSocketProblem = (path: string, uid: number | undefined = currentUid()): string | null => {
  const stats = lstatOrNull(path);
  if (stats === null) return 'there is no socket';
  if (!stats.isSocket()) return 'it is not a socket';
  if (uid !== undefined && stats.uid !== uid) return 'another account owns it';
  return null;
};
