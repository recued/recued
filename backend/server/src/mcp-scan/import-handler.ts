/** D-418 — the list the owner chooses from, connecting one server from it (D-418 §5), and taking a
 *  connected one out of an app's own settings (§6, `take-out.ts`). The list can also come from settings files of another
 *  computer (§7, `chosen-files.ts`), which each request then carries: Recued keeps none of them.
 *
 *  A server is checked before anything is saved, on a connection store that exists only for the check. One that refuses
 *  its key or does not answer leaves nothing in Recued to clean up. */

import { createHmac, randomBytes } from 'node:crypto';
import {
  MCP_PROGRAM_START_MS,
  RpcError,
  isPrivateHost,
  listedNames,
  type ConnectionHealth,
  type ConnectionRow,
  type HandlerSlice,
  type McpImportConnect,
  type McpImportFrom,
  type McpImportList,
  type McpImportServer,
  type McpImportTakeOut,
  type ServerRpcRegistry,
} from '@recued/contracts';
import { mcpGeneratedPackSlug } from '@recued/ingredient-authoring';

import { decodeAuthFromStorage } from '../connection-auth-storage.js';
import { handleConnectionEnroll, handleConnectionProbe, type ConnectionRpcDeps } from '../connection-handler.js';
import { hideValues } from '@recued/ingredients';
import { mcpUnreadReason } from '../mcp-unread-reason.js';
import { openDatabase } from '../open-database.js';
import { resolvePackBySlug, type PackInstallRpcDeps } from '../pack-install-handler.js';
import { getInstalledPack } from '../pack-inventory.js';
import { createConnectionStore } from '../storage/connection-store.js';
import { takeOutState, type AppKeys } from './app-access.js';
import { readAppSettings, type Computer } from './app-settings.js';
import { readChosenFiles, settingsPaths } from './chosen-files.js';
import { packAuth, serverConnection, type ServerConnection } from './import-connection.js';
import { findMcpServers, isAtService, type FoundServer } from './scan.js';
import { started } from './server-program.js';
import { putBack, takeOut, takenOutServers } from './take-out.js';
import type { TakenOutStore } from './taken-out-store.js';

/** What taking a server out of an app needs of the server Recued runs on. */
export interface TakeOutDeps {
  readonly appKeys: AppKeys;
  readonly takenOut: TakenOutStore;
}

export interface McpImportDeps extends TakeOutDeps {
  readonly connections: ConnectionRpcDeps;
  readonly packs: PackInstallRpcDeps;
  readonly computer: () => Computer;
}

type Scan = ReturnType<typeof findMcpServers>;

const scanOf = ({ computer }: McpImportDeps, files: McpImportFrom['files']): Scan => {
  if (files === undefined) return findMcpServers(readAppSettings(computer()));
  if (!Array.isArray(files) || files.some(file => typeof file?.name !== 'string' || typeof file.text !== 'string')) {
    throw new RpcError('bad_request', 'Choose the settings file again.');
  }
  return findMcpServers(readChosenFiles(files));
};

/** Everything `handleConnectionEnroll` is given but the name, which is chosen last. */
type Wanted = Omit<Parameters<typeof handleConnectionEnroll>[1], 'name' | 'kind'> & { kind: 'api' | 'mcp' };

/** New with every start, so an id tells nothing about the key it stands for. */
const ID_SECRET = randomBytes(32);
const idOf = ({ same }: FoundServer): string => createHmac('sha256', ID_SECRET).update(same).digest('hex');

interface Saved {
  readonly row: ConnectionRow;
  readonly config: Readonly<Record<string, unknown>>;
  /** What it signs in with, and its address, as text: only to see whether a key is in it. */
  readonly secrets: string;
}

const savedConnections = ({ store, getEncryptionKey }: ConnectionRpcDeps): Promise<Saved[]> =>
  Promise.all(store.list().filter(({ kind }) => kind !== 'notification').map(async (row) => {
    // One that cannot be read now is listed without its key: it then matches no server that has one.
    const auth = await decodeAuthFromStorage(row.auth_ciphertext, row, getEncryptionKey).catch(() => null);
    const config = JSON.parse(row.config_json) as Record<string, unknown>;
    return { row, config, secrets: JSON.stringify([auth, config.endpoint]) };
  }));

/** Whole: a short key can be part of another one. */
const holds = ({ secrets }: Saved, keys: readonly string[]): boolean => keys.every((key) => {
  const around = secrets.split(JSON.stringify(key).slice(1, -1));
  return around.some((before, at) => at + 1 < around.length && !/[\w-]$/.test(before) && !/^[\w-]/.test(around[at + 1]));
});

interface Matched {
  /** The connection that already does this server's work. */
  readonly same?: Saved;
  /** One to the same service, with another key. */
  readonly other?: Saved;
}

const matchedIn = (saved: readonly Saved[], found: FoundServer): Matched => {
  const { service, group } = found.server;
  // One Google address serves many packs, so only the pack can tell whether it is signed in.
  if (group === 'stays' || service?.connects_with === 'sign_in') return {};
  if (service !== undefined) {
    const there = saved.filter(({ row, config }) =>
      row.kind === 'api' && typeof config.base_url === 'string' && isAtService(config.base_url, service));
    const same = there.find(connection => holds(connection, found.pack_key === undefined ? [] : [found.pack_key]));
    return { same, other: same === undefined ? there[0] : undefined };
  }
  const { config } = serverConnection(found);
  const target = ({ endpoint, command, args }: Readonly<Record<string, unknown>>): string =>
    JSON.stringify(endpoint !== undefined ? [URL.parse(String(endpoint))?.href] : started(String(command), Array.isArray(args) ? args : []));
  return { same: saved.find(connection => connection.row.kind === 'mcp'
    && target(connection.config) === target(config) && holds(connection, found.keys.held.map(({ value }) => value))) };
};

/** The command that connecting it runs. ⛔ The variables it sets are named too: one like `npm_config_registry` or `PATH`
 *  makes a harmless command run something else. Their values can be keys, so the owner reads those in the file. */
const commandOf = ({ config, auth }: ServerConnection): string => {
  const { command, args } = config as { command: string; args: readonly string[] };
  const variables = auth.type === 'env' ? auth.variables.map(({ env_name }) => `${env_name}=…`) : [];
  const words = [command, ...args].map(word => (/[\s"]/.test(word) ? JSON.stringify(word) : word));
  return [...variables, ...words].join(' ');
};

/** What connecting it does, for one from a project's own files or from another computer. */
const whatItDoes = (
  { entry: { in_project_files, elsewhere, file } }: FoundServer, own: ServerConnection | undefined,
): Pick<McpImportServer, 'runs' | 'private_address' | 'in_project_files'> => {
  const { endpoint } = (own?.config ?? {}) as { endpoint?: string };
  const address = URL.parse(endpoint ?? '');
  return {
    ...(own?.subtype === 'stdio' && (in_project_files || elsewhere) ? { runs: commandOf(own) } : {}),
    ...(elsewhere && address !== null && isPrivateHost(address.hostname) ? { private_address: address.host } : {}),
    ...(in_project_files ? { in_project_files: { file,
      ...(endpoint === undefined ? {} : { connects_to: address?.host ?? 'an address Recued cannot read' }) } } : {}),
  };
};

const isInstalled = ({ contractStore }: PackInstallRpcDeps, slug: string): boolean =>
  contractStore !== undefined && getInstalledPack(contractStore, slug) !== null;

/** The installed packs that have a connected server's actions, and, for a server Recued connects itself, which kind its
 *  pack is. */
const packsOf = async ({ connections, packs }: McpImportDeps, { server: { service } }: FoundServer, { row }: Saved): Promise<{
  readonly slugs: readonly string[];
  readonly pack?: 'made' | 'installed' | 'none';
}> => {
  if (service !== undefined) return { slugs: service.packs.map(({ slug }) => slug).filter(slug => isInstalled(packs, slug)) };
  const made = await mcpGeneratedPackSlug({ name: row.name, kind: 'mcp' });
  // A pack the owner installed for this server is used in place of a made one (D-225).
  const installed = connections.curatedCatalogsFor?.(row.name, made) ?? [];
  if (installed.length > 0) return { slugs: installed, pack: 'installed' };
  return isInstalled(packs, made) ? { slugs: [made], pack: 'made' } : { slugs: [], pack: 'none' };
};

/** What the list says of the connection Recued has for a server, and of the apps that still have it themselves. */
const connectedOf = async (deps: McpImportDeps, scan: Scan, found: FoundServer, same: Saved): Promise<Pick<McpImportServer, 'connected' | 'own_copies'>> => {
  const { slugs, pack } = await packsOf(deps, found, same);
  const { kind, name, display_name } = same.row;
  // An app that Recued does not know goes by the name of its file, and cannot be told what it needs.
  const apps = [...new Set(found.places.map(({ entry }) => entry).filter(({ app, file }) => app !== file).map(({ app }) => app))];
  // The keys saved here are for apps on this computer. On another one, `recued --mcp` starts that one's Recued.
  const keys = found.entry.elsewhere ? { ...deps.appKeys, saved: () => null } : deps.appKeys;
  return {
    connected: { kind, name, display_name, ...(pack === undefined ? {} : { pack }) },
    own_copies: apps.map(app => ({ app, take_out: takeOutState({ found, app, packs: slugs }, scan, keys) })),
  };
};

const rowOf = async (deps: McpImportDeps, scan: Scan, found: FoundServer, { same, other }: Matched): Promise<McpImportServer> => {
  const { group, used_by, service, key_setting, part_of } = found.server;
  const own = service === undefined && group !== 'stays' ? serverConnection(found) : undefined;
  return {
    id: idOf(found), group, used_by, key_setting, part_of,
    ...(service === undefined ? {} : { service: {
      name: service.name,
      signs_in: service.connects_with === 'sign_in',
      packs: service.packs.map(({ slug, title }) => ({ slug, title, installed: isInstalled(deps.packs, slug) })),
    } }),
    ask_for: own?.ask_for ?? [],
    key_in_address: own?.key_in_address ?? false,
    ...(same === undefined ? {} : await connectedOf(deps, scan, found, same)),
    ...(other === undefined ? {} : { other_connection: other.row.display_name }),
    ...whatItDoes(found, own),
  };
};

const list = async (deps: McpImportDeps, files?: McpImportFrom['files']): Promise<McpImportList> => {
  const scan = scanOf(deps, files);
  const { found, absent, unreadable } = scan;
  const saved = await savedConnections(deps.connections);
  const servers = await Promise.all(scan.servers.map(server => rowOf(deps, scan, server, matchedIn(saved, server))));
  // Recued takes servers out of the apps on its own computer only.
  const taken_out = files === undefined ? await takenOutServers({ computer: deps.computer(), takenOut: deps.takenOut }) : [];
  return { servers, taken_out, found, absent, unreadable, settings_files: settingsPaths() };
};

/** The server the owner chose, as its apps have it now. */
const chosen = ({ servers }: Scan, id: unknown): FoundServer => {
  const found = servers.find(server => idOf(server) === id);
  if (found === undefined || found.server.group === 'stays') {
    throw new RpcError('not_found', 'Its settings changed after this list was made. Look again, then choose it.');
  }
  return found;
};

/** The service's own connection, with the key the app has. What it connects to is in the pack, not here. */
const forItsPack = async (deps: McpImportDeps, { server, pack_key }: FoundServer): Promise<{ wanted: Wanted; name: string }> => {
  const { name, packs: [pack] } = server.service!;
  if (pack_key === undefined) throw new RpcError('bad_request', `Open ${pack.title} under Packs to connect ${name}.`);
  const { manifest } = await resolvePackBySlug(deps.packs, { slug: pack.slug });
  const requirement = manifest?.connection_requirements?.[0];
  const auth = requirement === undefined ? null : packAuth(requirement, pack_key);
  if (requirement === undefined || auth === null) {
    throw new RpcError('unavailable', `Recued could not open ${pack.title}. Check that this computer is online, then try again.`);
  }
  return {
    name: manifest?.connection_hints?.[0]?.connection ?? requirement.vendor.replaceAll('_', '-'),
    wanted: { kind: 'api', display_name: name, config: { base_url: requirement.api_base, vendor: requirement.vendor }, auth },
  };
};

const forTheServer = (found: FoundServer, given: ReadonlyMap<string, string>): { wanted: Wanted; name: string } => {
  const { subtype, config, auth, ask_for } = serverConnection(found, given);
  if (ask_for.length > 0) throw new RpcError('bad_request', `Enter a value for ${listedNames(ask_for)}.`);
  const { name } = found.entry;
  return {
    name: name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'mcp-server',
    wanted: { kind: 'mcp', subtype, display_name: name, config: { ...config }, auth },
  };
};

/** Signs in, and lists a server's tools, without saving anything. */
const check = async (deps: ConnectionRpcDeps, wanted: Wanted): Promise<{ health: ConnectionHealth; health_json?: string }> => {
  const db = await openDatabase(':memory:');
  try {
    const { getEncryptionKey, fetcher, resolveFetch, wsConnect, spawnStdioMcp, programStartMs, now } = deps;
    const store = createConnectionStore(db);
    const trial = { store, getEncryptionKey, fetcher, resolveFetch, wsConnect, spawnStdioMcp, programStartMs, now };
    const connection = { kind: wanted.kind, name: 'check' };
    await handleConnectionEnroll(trial, { ...wanted, ...connection });
    const { health } = await handleConnectionProbe(trial, connection);
    return { health, health_json: store.get(wanted.kind, 'check')?.health_json };
  } finally {
    db.close();
  }
};

const refusalOf = ({ server, entry, keys }: FoundServer, wanted: Wanted, { status, last_error = '' }: ConnectionHealth, programStartMs: number): string | null => {
  const { service, hosted, used_by: [{ app }] } = server;
  // A service's address may answer without looking at the key. Its pack's first run then tells.
  if (status === 'ok' || (service !== undefined && status === 'unknown')) return null;
  const nothing = 'Nothing was added to Recued.';
  if (status === 'auth_failed') {
    if (service !== undefined) return `${service.name} refused the key in ${server.key_setting}. ${nothing}`;
    if (wanted.auth.type !== 'none') return `It refused the keys it was given. ${nothing}`;
    return hosted ? `It asks you to sign in, which Recued cannot do for it yet. It stays in ${app}.` : `It started, then refused to list its tools. ${nothing}`;
  }
  // The check has hidden what the connection signs in with. A key that stays in the address is not part of that.
  return `${mcpUnreadReason(hideValues(last_error, keys.held.map(({ value }) => value)), entry.command, programStartMs)} ${nothing}`;
};

const connect = async (deps: McpImportDeps, request: McpImportConnect): Promise<McpImportServer> => {
  const connections = { programStartMs: MCP_PROGRAM_START_MS, ...deps.connections };
  const scan = scanOf(deps, request?.files);
  const found = chosen(scan, request?.id);
  const given = new Map(Object.entries(request.values ?? {}).filter(([, value]) => typeof value === 'string' && value !== ''));
  const matched = matchedIn(await savedConnections(deps.connections), found);
  if (matched.same !== undefined) return rowOf(deps, scan, found, matched);

  const { wanted, name } = found.server.service === undefined ? forTheServer(found, given) : await forItsPack(deps, found);
  const { health, health_json } = await check(connections, wanted);
  const refusal = refusalOf(found, wanted, health, connections.programStartMs);
  if (refusal !== null) throw new RpcError('unavailable', refusal);

  const { store } = deps.connections;
  // Saving under a name in use would replace that connection.
  let free = 1;
  while (store.get(wanted.kind, free === 1 ? name : `${name}-${free}`) !== null) free++;
  const { connection } = await handleConnectionEnroll(connections, {
    ...wanted, name: free === 1 ? name : `${name}-${free}`,
    display_name: free === 1 ? wanted.display_name : `${wanted.display_name} ${free}`,
  });
  // A made pack's first check fills this in for a server; a service has had its only check.
  if (wanted.kind === 'api' && health_json !== undefined) store.setHealth('api', connection.name, health_json);
  return rowOf(deps, scan, found, { same: (await savedConnections(deps.connections))
    .find(({ row }) => row.kind === wanted.kind && row.name === connection.name) });
};

const takeOutOf = async (deps: McpImportDeps, { id, app }: McpImportTakeOut): Promise<void> => {
  const scan = scanOf(deps, undefined);
  const found = chosen(scan, id);
  const { same } = matchedIn(await savedConnections(deps.connections), found);
  const packs = same === undefined ? [] : (await packsOf(deps, found, same)).slugs;
  // The owner chose from a list that can be older than the app's contract, its settings and the packs.
  const state = takeOutState({ found, app, packs }, scan, deps.appKeys);
  if (state !== 'ready' && state !== 'unsure') {
    throw new RpcError('bad_request', `${app} cannot use it through Recued now, so Recued left it in ${app}'s settings.`);
  }
  await takeOut({ computer: deps.computer(), takenOut: deps.takenOut }, found, app);
};

type Methods = `collection.connection.mcpImport${'List' | 'Connect' | 'TakeOut' | 'PutBack' | 'Forget'}`;

export const makeMcpImportHandlers = (deps: McpImportDeps | undefined): HandlerSlice<ServerRpcRegistry, Methods> | undefined => {
  if (deps === undefined) return undefined;
  // One at a time: a second click finds the connection the first one made, two servers never take one name, and an app's
  // file is never changed twice at once.
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const done = last.then(work);
    last = done.catch(() => undefined);
    return done;
  };
  const thenList = (work: () => Promise<void>): Promise<McpImportList> => inTurn(async () => {
    await work();
    return list(deps);
  });
  return {
    methods: [
      'collection.connection.mcpImportList', 'collection.connection.mcpImportConnect', 'collection.connection.mcpImportTakeOut',
      'collection.connection.mcpImportPutBack', 'collection.connection.mcpImportForget',
    ],
    handlers: {
      'collection.connection.mcpImportList': from => list(deps, from?.files),
      'collection.connection.mcpImportConnect': request => inTurn(() => connect(deps, request)),
      'collection.connection.mcpImportTakeOut': request => thenList(() => takeOutOf(deps, request)),
      'collection.connection.mcpImportPutBack': ({ id }) => thenList(() => putBack({ computer: deps.computer(), takenOut: deps.takenOut }, id)),
      'collection.connection.mcpImportForget': ({ id }) => thenList(async () => deps.takenOut.remove(id)),
    },
  };
};
