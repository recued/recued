/** D-418 slice 0 — how each MCP server in the owner's AI apps would come into Recued (D-418 §4).
 *
 *  Recued's own pack first (R2), else the server itself, whose pack Recued makes from its tools (D-225).
 *
 *  ⛔ Nothing a `McpScan` holds is a key: only the names of the settings that hold one. */

import { MCP_INBOUND_TOKEN_PREFIX, type McpImportGroup, type McpImportUse } from '@recued/contracts';

import { readAppSettings, type AppSettings, type Computer, type McpServerEntry } from './app-settings.js';
import { headerArguments, keysOf, namedArguments, wordsOf, type ServerKeys } from './found-keys.js';
import { KNOWN_SERVICES, type KnownService } from './known-services.js';
import { programOf, started } from './server-program.js';

export interface McpScanServer {
  readonly group: McpImportGroup;
  /** Every app that has it, with the name each gives it. The first is the one it is listed under. */
  readonly used_by: readonly McpImportUse[];
  /** The service whose pack Recued ships; absent when Recued would connect the server itself. */
  readonly service?: KnownService;
  /** The setting that holds the key the pack or the server can use. */
  readonly key_setting?: string;
  /** Settings that hold a key the pack cannot use. */
  readonly other_keys: readonly string[];
  readonly from_variables: readonly string[];
  readonly hosted: boolean;
  /** For `stays`: Recued itself, or the app the program belongs to. Absent for one that needs its own computer. */
  readonly part_of?: string;
}

export interface McpScan {
  readonly servers: readonly McpScanServer[];
  /** The settings that hold a key as plain text, by file. */
  readonly plain_text_keys: readonly { readonly file: string; readonly settings: readonly string[] }[];
  readonly found: readonly string[];
  readonly absent: readonly string[];
  readonly unreadable: readonly { readonly app: string; readonly file: string }[];
  /** The apps that have Recued as a plugin, and those that may have it. */
  readonly recued_plugin: readonly string[];
  readonly plugin_unseen: readonly string[];
}

/** `npx mcp-remote <address>` is how an app that starts only local programs reaches a hosted server. What it reaches is
 *  the server; the program is a way there. */
const throughBridge = (entry: McpServerEntry): McpServerEntry => {
  const { command, args, ...server } = entry;
  if (command === undefined || programOf(command, args) !== 'mcp-remote') return entry;
  const url = args.find(arg => /^https?:\/\//.test(arg));
  if (url === undefined) return entry;
  return { ...server, args: [], url, headers: { ...entry.headers, ...Object.fromEntries(headerArguments(args)) } };
};

const isRecued = ({ name, command, args, url }: McpServerEntry, { held }: ServerKeys): boolean =>
  held.some(key => key.value.startsWith(MCP_INBOUND_TOKEN_PREFIX))
  || (url !== undefined && /^recued\b/i.test(name))
  || (command !== undefined && (programOf(command, args) === 'recued'
    || (args.includes('--mcp') && args.some(arg => /recued/i.test(arg)))));

/** A program inside an AI app's own bundle, like Codex's `node_repl`. Only macOS shows it in the path. */
const appOf = ({ command }: McpServerEntry): string | undefined =>
  /\/Applications\/((?:ChatGPT|Codex|Claude|Cursor|Visual Studio Code)(?: [^/]*)?)\.app\//.exec(command ?? '')?.[1];

const hostOf = (address: string): string | null => {
  const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(address) ? address : `https://${address}`;
  return URL.canParse(url) ? new URL(url).host : null;
};

/** Does this address belong to the service, and not to a copy the owner or their company runs? */
export const isAtService = (address: string, { domains }: KnownService): boolean => {
  const host = hostOf(address)?.replace(/:\d+$/, '') ?? '';
  return domains.some(domain => host === domain || host.endsWith(`.${domain}`));
};

const ADDRESS_WORDS = new Set(['host', 'url', 'uri', 'domain', 'endpoint']);
const OTHER_ADDRESS_WORDS = new Set(['redirect', 'callback', 'webhook', 'proxy']);

/** A setting that sends the server somewhere other than the service: a copy the owner or their company runs. An address
 *  that cannot be read, such as one from a variable, counts too: the server itself works either way, and the pack would
 *  send the key to the service. */
const isSelfHosted = ({ env, args }: McpServerEntry, service: KnownService): boolean =>
  [...Object.entries(env), ...namedArguments(args)].some(([name, value]) => {
    const words = wordsOf(name ?? '');
    if (!ADDRESS_WORDS.has(words.at(-1) ?? '') || words.some(word => OTHER_ADDRESS_WORDS.has(word))) return false;
    return value.trim() !== '' && !isAtService(value, service);
  });

const serviceOf = (entry: McpServerEntry): KnownService | undefined => {
  const host = entry.url === undefined ? null : hostOf(entry.url);
  const program = entry.command === undefined ? null : programOf(entry.command, entry.args);
  const service = KNOWN_SERVICES.find(({ hosts, programs }) =>
    (host !== null && hosts.includes(host)) || (program !== null && programs.includes(program)));
  return service !== undefined && !isSelfHosted(entry, service) ? service : undefined;
};

const useOf = ({ app, name, project, off }: McpServerEntry): McpImportUse =>
  ({ app, name, off, ...(project !== undefined ? { project } : {}) });

const sameSetting = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

interface Route {
  /** What makes it the same server as another app's. */
  readonly same: string;
  readonly server: McpScanServer;
  /** The key its service's pack can connect with. */
  readonly pack_key?: string;
}

/** One app's server and how it would come in. */
const routeOf = (entry: McpServerEntry, keys: ServerKeys): Route => {
  const base = { used_by: [useOf(entry)], from_variables: keys.from_variables, hosted: entry.url !== undefined, other_keys: [] };
  const stays = (part_of?: string): Route => ({ same: `stays ${entry.app} ${entry.name}`, server: { ...base, group: 'stays', part_of } });
  const part_of = isRecued(entry, keys) ? 'Recued' : appOf(entry);
  if (part_of !== undefined) return stays(part_of);
  const service = serviceOf(entry);
  if (service !== undefined) {
    const usable = keys.held.find(key => service.keys.some(name => sameSetting(name, key.sent_as)));
    return {
      same: `pack ${service.name} ${usable?.value ?? ''}`,
      ...(usable !== undefined
        ? { server: { ...base, group: 'ready', service, key_setting: usable.setting }, pack_key: usable.value }
        : { server: { ...base, group: 'needs_key', service, other_keys: keys.held.map(key => key.setting) } }),
    };
  }
  // A pack needs only the key. The server itself would have to run or be reached from here.
  if (entry.elsewhere === 'bound') return stays();
  const [key] = keys.held;
  const { command, args, url, env, headers } = entry;
  return {
    same: `connect ${JSON.stringify([url ?? (command === undefined ? null : started(command, args)), env, headers])}`,
    server: key !== undefined
      ? { ...base, group: 'ready', key_setting: key.setting }
      : { ...base, group: keys.from_variables.length > 0 ? 'needs_key' : 'no_key' },
  };
};

/** A server's settings in one place. ⛔ Holds its keys. */
export interface FoundPlace {
  readonly entry: McpServerEntry;
  readonly keys: ServerKeys;
}

/** One server as the import needs it: with the settings and keys that a scan leaves out. ⛔ `same`, `pack_key`, `entry`,
 *  `keys` and `places` all hold keys. */
export interface FoundServer extends Route, FoundPlace {
  /** Everywhere it is set up, in the order of `used_by`. The first is this server's own `entry` and `keys`: in a project's
   *  own files only when the owner has it nowhere else. */
  readonly places: readonly FoundPlace[];
}

export const findMcpServers = (
  { entries, found, absent, unreadable, recued_plugin, plugin_unseen }: AppSettings,
): Omit<McpScan, 'servers'> & { readonly servers: readonly FoundServer[] } => {
  const servers = new Map<string, FoundServer>();
  const plain = new Map<string, Set<string>>();
  const ownFirst = [...entries.filter(entry => !entry.in_project_files), ...entries.filter(entry => entry.in_project_files)];
  for (const raw of ownFirst) {
    const entry = throughBridge(raw);
    const keys = keysOf(entry);
    for (const { setting } of keys.held) plain.set(entry.file, (plain.get(entry.file) ?? new Set()).add(setting));
    const route = routeOf(entry, keys);
    const known = servers.get(route.same);
    const place = { entry, keys };
    servers.set(route.same, known === undefined ? { ...route, ...place, places: [place] } : { ...known, places: [...known.places, place], server: {
      ...known.server,
      used_by: [...known.server.used_by, ...route.server.used_by],
      other_keys: [...new Set([...known.server.other_keys, ...route.server.other_keys])],
      from_variables: [...new Set([...known.server.from_variables, ...route.server.from_variables])],
    } });
  }
  return {
    servers: [...servers.values()],
    plain_text_keys: [...plain].map(([file, settings]) => ({ file, settings: [...settings] })),
    found, absent, unreadable, recued_plugin, plugin_unseen,
  };
};

export const scanMcpServers = (computer: Computer): McpScan => {
  const { servers, ...rest } = findMcpServers(readAppSettings(computer));
  return { servers: servers.map(({ server }) => server), ...rest };
};
