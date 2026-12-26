/** D-418 slice 3 — the settings files the owner chose on another computer, for a Recued that runs apart from their AI apps
 *  (D-418 §7).
 *
 *  ⛔ NOTHING IN SUCH A FILE IS ABOUT THE COMPUTER RECUED RUNS ON. A variable is asked for and never looked up here. A
 *  program is started by its name, without the other computer's folders. A server that needs something on that computer
 *  stays there: here, `localhost` would be another program, and get the key. */

import { win32 } from 'node:path';
import type { McpSettingsFile, McpSettingsPath } from '@recued/contracts';

import { appFiles, readFile, type AppFile, type AppSettings, type McpServerEntry } from './app-settings.js';
import { startElsewhere } from './server-program.js';

/** Where the owner finds each app's settings. */
export const settingsPaths = (): McpSettingsPath[] => {
  const windows = appFiles({ platform: 'win32', home: '%USERPROFILE%', env: { APPDATA: '%APPDATA%' } });
  const linux = appFiles({ platform: 'linux', home: '~', env: {} });
  return appFiles({ platform: 'darwin', home: '~', env: {} })
    .map(({ app, file }, at) => ({ app, path: { mac: file, windows: windows[at].file, linux: linux[at].file } }));
};

/** As on Windows, where Gemini CLI writes a variable in one way more. */
const APPS = appFiles({ platform: 'win32', home: '~', env: {} });

interface Source extends Pick<AppFile, 'app' | 'file' | 'read' | 'plugin'> {
  readonly in_project_files?: true;
}

/** The app a file is from, by its name. One with another name goes by that, and is read if it is written like one of
 *  these: many more apps keep their servers under `mcpServers`. */
const sourceOf = (file: string): Source => {
  const own = APPS.find(app => win32.basename(app.file) === file);
  if (own !== undefined) return { ...own, file };
  const project = APPS.find(({ inProject }) => inProject?.file === file);
  if (project?.inProject !== undefined) return { app: project.app, file, read: project.inProject.read, in_project_files: true };
  const like = file.endsWith('.toml') ? 'Codex' : 'Claude Code';
  return { app: file, file, read: APPS.find(({ app }) => app === like)!.read };
};

/** What an environment says of the computer it was written on. */
const ITS_COMPUTER = new Set(['PATH', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TMPDIR', 'TEMP', 'TMP']);

const startedHere = (entry: McpServerEntry): McpServerEntry => {
  if (entry.command === undefined) return entry;
  return {
    ...entry,
    ...startElsewhere(entry.command, entry.args),
    env: Object.fromEntries(Object.entries(entry.env).filter(([name]) => !ITS_COMPUTER.has(name.toUpperCase()))),
  };
};

/** What only that computer has: an address that means itself, and a file in someone's home folder or beside the program. */
const ONLY_THERE = [
  /(?:^|[^\w.-])(?:[\w-]+\.)*(?:localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|host\.docker\.internal)(?![\w.-])|\[::1?\]/i,
  /(?:^|[^\w.-])(?:~|\/(?:Users|home)\/[^/]+|\/root|[a-z]:[\\/]Users[\\/][^\\/]+)[\\/]/i,
  /^\.{1,2}(?:[\\/]|$)/,
];

const isBound = ({ url = '', command = '', args, env }: McpServerEntry): boolean =>
  [url, command, ...args, ...Object.values(env)].some(written => ONLY_THERE.some(there => there.test(written)));

export const readChosenFiles = (files: readonly McpSettingsFile[]): AppSettings => {
  const entries: McpServerEntry[] = [];
  const found: string[] = [];
  const unreadable: { app: string; file: string }[] = [];
  const recued_plugin: string[] = [];
  const plugin_unseen: string[] = [];
  for (const { name, text } of files) {
    const { app, file, read, plugin, in_project_files } = sourceOf(name);
    const inFile = readFile({ readText: () => text }, { file, read });
    if (inFile === null || inFile === 'unreadable') {
      unreadable.push({ app, file });
      continue;
    }
    found.push(app);
    for (const server of inFile.servers) {
      const entry = startedHere({ ...server, app, file, ...(in_project_files ? { in_project_files } : {}) });
      entries.push({ ...entry, elsewhere: isBound(entry) ? 'bound' : 'free' });
    }
    if (plugin === undefined) continue;
    if (win32.basename(plugin.file) !== name) plugin_unseen.push(app);
    else if (plugin.isOn(text)) recued_plugin.push(app);
  }
  return { entries, found, absent: [], unreadable, recued_plugin, plugin_unseen };
};
