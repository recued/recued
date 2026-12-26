/** D-418 slice 0 — the MCP servers each AI app on this computer has in its settings, read into one shape.
 *
 *  It reads files and nothing else. Where each app keeps them, and what it calls each field, is in D-418
 *  §4 with the date it was checked.
 *
 *  ⛔ A PARSER'S OWN ERROR MESSAGE NEVER LEAVES THIS FILE. `JSON.parse` and the TOML reader both quote the text they
 *  stopped at, and in these files that text can be a key. A file that cannot be read is named, with nothing from it. */

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { posix, win32 } from 'node:path';
import toml from '@iarna/toml';

import type { ServerPlace } from './settings-edit.js';

/** One MCP server as one app has it set up. Holds keys as written: never print it, never keep it. */
export interface McpServerEntry {
  readonly app: string;
  readonly file: string;
  /** The folder of the one project it is set up for; absent when the app offers it everywhere. */
  readonly project?: string;
  readonly name: string;
  readonly command?: string;
  readonly args: readonly string[];
  readonly url?: string;
  /** A value the settings take from a variable is written `${NAME}` here, whatever the app's own way to say so. */
  readonly env: Readonly<Record<string, string>>;
  readonly headers: Readonly<Record<string, string>>;
  /** Switched off in the app. */
  readonly off: boolean;
  /** ⛔ It is in a project's own files, which come with the project: someone else may have written them. */
  readonly in_project_files?: true;
  /** Set for one from a file the owner chose on another computer (`chosen-files.ts`). `bound`: it needs something that
   *  only that computer has. */
  readonly elsewhere?: 'free' | 'bound';
}

export interface AppSettings {
  readonly entries: readonly McpServerEntry[];
  /** The apps whose settings file is here, and those with none. */
  readonly found: readonly string[];
  readonly absent: readonly string[];
  /** Files that are here and could not be read. */
  readonly unreadable: readonly { readonly app: string; readonly file: string }[];
  /** The apps that have Recued as a plugin, which is not among their servers. */
  readonly recued_plugin: readonly string[];
  /** The apps that may have it: they say so in a file that is not here. */
  readonly plugin_unseen: readonly string[];
}

export interface Computer {
  readonly platform: NodeJS.Platform;
  readonly home: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The file's text, or null when there is none. Throws when it is there and cannot be opened. */
  readonly readText: (file: string) => string | null;
}

const readTextOrNull = (file: string): string | null => {
  try {
    return readFileSync(file, 'utf8');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    throw err;
  }
};

/** The computer this runs on. */
export const thisComputer = (): Computer =>
  ({ platform: process.platform, home: homedir(), env: process.env, readText: readTextOrNull });

type Fields = Readonly<Record<string, unknown>>;

const fields = (value: unknown): Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Fields : {};

const text = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);

const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter(v => typeof v === 'string') : []);

const textFields = (value: unknown): Record<string, string> =>
  Object.fromEntries(Object.entries(fields(value))
    .filter((pair): pair is [string, string | number | boolean] => ['string', 'number', 'boolean'].includes(typeof pair[1]))
    .map(([name, v]) => [name, String(v)]));

const variable = (name: string): string => `\${${name}}`;

/** What one file holds, before it is known which app and file it came from. */
type ServerFields = Omit<McpServerEntry, 'app' | 'file'>;

interface FileServers {
  readonly servers: readonly ServerFields[];
  /** Project folders the file names. Each may have a settings file of its own. */
  readonly projects: readonly string[];
}

const serverFields = (name: string, raw: unknown): ServerFields => {
  const server = fields(raw);
  const command = text(server.command);
  const url = text(server.url) ?? text(server.httpUrl);
  return {
    name,
    ...(command !== undefined ? { command } : {}),
    args: texts(server.args),
    ...(url !== undefined ? { url } : {}),
    env: textFields(server.env),
    headers: textFields(server.headers),
    off: server.enabled === false || server.disabled === true,
  };
};

/** An entry with no program and no address starts nothing: it only changes one set up elsewhere. */
const startsSomething = ({ command, url }: ServerFields): boolean => command !== undefined || url !== undefined;

const jsonServers = (value: unknown): ServerFields[] =>
  Object.entries(fields(value)).map(([name, raw]) => serverFields(name, raw)).filter(startsSomething);

const readJson = (body: string): FileServers =>
  ({ servers: jsonServers(fields(JSON.parse(body)).mcpServers), projects: [] });

/** Gemini CLI also takes `$NAME`, and `%NAME%` on Windows. ⛔ In any other app's file a value that starts with `$` is a
 *  password, so it is read as a variable only here: a variable's name is printed. */
const readGemini = (platform: NodeJS.Platform) => (body: string): FileServers => {
  const names = platform === 'win32' ? /\$([A-Za-z_]\w*)|%([A-Za-z_]\w*)%/g : /\$([A-Za-z_]\w*)/g;
  const one = (value: string): string => value.replace(names, (_, name?: string, windows?: string) => variable(name ?? windows ?? ''));
  const all = (values: Readonly<Record<string, string>>): Record<string, string> =>
    Object.fromEntries(Object.entries(values).map(([name, value]) => [name, one(value)]));
  const servers = readJson(body).servers.map(server => ({
    ...server,
    args: server.args.map(one),
    env: all(server.env),
    headers: all(server.headers),
    ...(server.url !== undefined ? { url: one(server.url) } : {}),
  }));
  return { servers, projects: [] };
};

/** Claude Code keeps each project's own servers, and which of them are switched off, beside the ones for everywhere. */
const readClaudeCode = (body: string): FileServers => {
  const settings = fields(JSON.parse(body));
  const projects = Object.entries(fields(settings.projects));
  const own = projects.flatMap(([project, raw]) => {
    const off = new Set(texts(fields(raw).disabledMcpServers));
    return jsonServers(fields(raw).mcpServers).map(server => ({ ...server, project, off: server.off || off.has(server.name) }));
  });
  return { servers: [...jsonServers(settings.mcpServers), ...own], projects: projects.map(([project]) => project) };
};

/** Codex names a variable in a field of its own where the other apps write `${NAME}` in the value. */
const codexServer = (name: string, raw: unknown): ServerFields => {
  const server = fields(raw);
  const bearer = text(server.bearer_token_env_var);
  const passed = (Array.isArray(server.env_vars) ? server.env_vars : [])
    .map(entry => text(entry) ?? text(fields(entry).name))
    .filter(entry => entry !== undefined);
  return {
    ...serverFields(name, raw),
    env: { ...Object.fromEntries(passed.map(entry => [entry, variable(entry)])), ...textFields(server.env) },
    headers: {
      ...(bearer !== undefined ? { Authorization: `Bearer ${variable(bearer)}` } : {}),
      ...Object.fromEntries(Object.entries(textFields(server.env_http_headers)).map(([header, from]) => [header, variable(from)])),
      ...textFields(server.http_headers),
    },
  };
};

/** Codex reads a project's own settings only once the owner has trusted the folder. */
const readCodex = (body: string): FileServers => {
  const settings = fields(toml.parse(body));
  return {
    servers: Object.entries(fields(settings.mcp_servers)).map(([name, raw]) => codexServer(name, raw)).filter(startsSomething),
    projects: Object.entries(fields(settings.projects))
      .filter(([, project]) => fields(project).trust_level === 'trusted').map(([project]) => project),
  };
};

export interface AppFile {
  readonly app: string;
  readonly file: string;
  readonly read: (body: string) => FileServers;
  /** For an app whose own file lists its projects: the settings file each project folder may hold. */
  readonly inProject?: { readonly file: string; readonly read: (body: string) => FileServers };
  readonly format: ServerPlace['format'];
  /** The way to its servers in the file: the ones for everywhere, or for one project. */
  readonly servers: (project?: string) => readonly string[];
  /** It takes a lock while it writes the file (`editAppFile`). */
  readonly locks: boolean;
  /** The file that says so when it has Recued as a plugin. */
  readonly plugin?: { readonly file: string; readonly isOn: (body: string) => boolean };
}

const JSON_FILE = { format: 'json', servers: () => ['mcpServers'], locks: false } as const;

/** Recued's own plugins, as Claude Code and Codex name them with the marketplace they came from. */
const RECUED_PLUGIN = /^recued(?:-local)?@/;

export const appFiles = ({ platform, home, env }: Omit<Computer, 'readText'>): AppFile[] => {
  const { join } = platform === 'win32' ? win32 : posix;
  const claudeDesktop = platform === 'win32'
    ? join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'Claude')
    : join(home, ...(platform === 'darwin' ? ['Library', 'Application Support'] : ['.config']), 'Claude');
  // A variable that is set to nothing moves nothing, and must not make a path that starts wherever Recued runs.
  const codex = join(env.CODEX_HOME || join(home, '.codex'), 'config.toml');
  return [
    { ...JSON_FILE, app: 'Claude Desktop', file: join(claudeDesktop, 'claude_desktop_config.json'), read: readJson },
    {
      app: 'Claude Code', file: join(env.CLAUDE_CONFIG_DIR || home, '.claude.json'), read: readClaudeCode,
      inProject: { file: '.mcp.json', read: readJson },
      format: 'json', locks: true,
      servers: project => (project === undefined ? ['mcpServers'] : ['projects', project, 'mcpServers']),
      plugin: {
        file: join(env.CLAUDE_CONFIG_DIR || join(home, '.claude'), 'settings.json'),
        isOn: body => Object.entries(fields(fields(JSON.parse(body)).enabledPlugins)).some(([name, on]) => on === true && RECUED_PLUGIN.test(name)),
      },
    },
    {
      app: 'Codex', file: codex, read: readCodex,
      inProject: { file: join('.codex', 'config.toml'), read: readCodex },
      format: 'toml', locks: false, servers: () => ['mcp_servers'],
      plugin: {
        file: codex,
        isOn: body => Object.entries(fields(toml.parse(body).plugins)).some(([name, plugin]) => fields(plugin).enabled === true && RECUED_PLUGIN.test(name)),
      },
    },
    { ...JSON_FILE, app: 'Cursor', file: join(home, '.cursor', 'mcp.json'), read: readJson },
    { ...JSON_FILE, app: 'VS Code', file: join(env.COPILOT_HOME || join(home, '.copilot'), 'mcp-config.json'), read: readJson },
    {
      ...JSON_FILE, app: 'Gemini CLI', file: join(home, '.gemini', 'settings.json'), read: readGemini(platform),
      plugin: { file: join(home, '.gemini', 'extensions', 'recued', 'gemini-extension.json'), isOn: () => true },
    },
  ];
};

/** The settings file an app has of its own, and where in it a server is. */
export interface OwnSettings {
  readonly file: string;
  readonly locks: boolean;
  readonly place: ServerPlace;
}

export const ownSettings = (computer: Computer, { app, project, name }: Pick<McpServerEntry, 'app' | 'project' | 'name'>): OwnSettings | undefined => {
  const source = appFiles(computer).find(one => one.app === app);
  return source === undefined ? undefined
    : { file: source.file, locks: source.locks, place: { format: source.format, servers: source.servers(project), name } };
};

const hasPlugin = (computer: Computer, { plugin }: AppFile): boolean => {
  if (plugin === undefined) return false;
  try {
    const body = computer.readText(plugin.file);
    return body !== null && plugin.isOn(body);
  } catch {
    return false;
  }
};

/** The file's servers; null when there is no file; `unreadable` when there is one and it cannot be read. */
export const readFile = ({ readText }: Pick<Computer, 'readText'>, { file, read }: Pick<AppFile, 'file' | 'read'>): FileServers | 'unreadable' | null => {
  try {
    const body = readText(file);
    // An app may write a mark at the start of the file that its own reader skips and JSON.parse refuses.
    return body === null ? null : read(body.replace(/^\uFEFF/, ''));
  } catch {
    return 'unreadable';
  }
};

/** The home folder can be a project too, and its file is then the one already read. */
const projectFiles = (computer: Computer, source: AppFile, projects: readonly string[]): AppFile[] => {
  const { inProject } = source;
  if (inProject === undefined) return [];
  const { join } = computer.platform === 'win32' ? win32 : posix;
  return projects.map(project => ({
    ...source,
    plugin: undefined,
    file: join(project, inProject.file),
    read: (body: string): FileServers =>
      ({ servers: inProject.read(body).servers.map(server => ({ ...server, project, in_project_files: true })), projects: [] }),
  })).filter(({ file }) => file !== source.file);
};

export const readAppSettings = (computer: Computer): AppSettings => {
  const entries: McpServerEntry[] = [];
  const found: string[] = [];
  const absent: string[] = [];
  const unreadable: { app: string; file: string }[] = [];
  const recued_plugin: string[] = [];
  const take = (source: AppFile): FileServers | null => {
    const read = readFile(computer, source);
    if (read === 'unreadable') unreadable.push({ app: source.app, file: source.file });
    if (read === null || read === 'unreadable') return null;
    entries.push(...read.servers.map(server => ({ ...server, app: source.app, file: source.file })));
    return read;
  };
  for (const source of appFiles(computer)) {
    const before = unreadable.length;
    const read = take(source);
    if (read !== null) found.push(source.app);
    else if (unreadable.length === before) absent.push(source.app);
    if (hasPlugin(computer, source)) recued_plugin.push(source.app);
    for (const project of projectFiles(computer, source, read?.projects ?? [])) take(project);
  }
  return { entries, found, absent, unreadable, recued_plugin, plugin_unseen: [] };
};
