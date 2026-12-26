/** D-418 slice 1: the MCP servers the owner's AI apps have set up, as the list the owner chooses from
 *  (D-418 §5).
 *
 *  ⛔ Nothing here is a key. A server is known by the names its apps give it, and by an `id` that only the server that
 *  made the list can read. */

import type { ConnectionKind } from './connection.js';

/** `ready`: its key is in the settings, and Recued can use it. `needs_key`: it needs a key or a sign-in from the owner.
 *  `no_key`: there is none in its settings. `stays`: Recued itself, or a part of the app. */
export type McpImportGroup = 'ready' | 'needs_key' | 'no_key' | 'stays';

/** A settings file the owner chose on another computer, as their browser read it. ⛔ Its text holds their keys. */
export interface McpSettingsFile {
  /** What it is called there. That tells which app it is from. */
  readonly name: string;
  readonly text: string;
}

/** Where the servers are listed from: these files, or without them the AI apps on the computer Recued runs on. */
export interface McpImportFrom {
  readonly files?: readonly McpSettingsFile[];
}

/** The most the files may be together, as JSON. The server takes a message of at most 4 MiB (`RPC_WS_MAX_PAYLOAD_BYTES`). */
export const MCP_SETTINGS_FILES_MAX_BYTES = 3_500_000;

/** Where an app keeps its settings, written the way a file window takes it. */
export interface McpSettingsPath {
  readonly app: string;
  readonly path: Readonly<Record<'mac' | 'windows' | 'linux', string>>;
}

/** One app that has the server, and the app's name for it. */
export interface McpImportUse {
  readonly app: string;
  readonly name: string;
  /** The folder of the one project it is set up for; absent when the app offers it everywhere. */
  readonly project?: string;
  /** Switched off in the app. */
  readonly off: boolean;
}

/** Whether Recued can take a connected server out of an app's own settings. The app then reaches it only through Recued.
 *  `ready`: the app's contract has the server's pack. `unsure`: the app uses Recued, and Recued cannot tell with which
 *  contract. `not_shared`: its contract does not have the pack. `no_recued`: the app does not use this Recued.
 *  `project_file`: only a project's own files have the server, and Recued leaves those alone. */
export type McpTakeOut = 'ready' | 'unsure' | 'not_shared' | 'no_recued' | 'project_file';

export interface McpImportServer {
  readonly id: string;
  readonly group: McpImportGroup;
  /** Every app that has it. The first is the one it is listed under. */
  readonly used_by: readonly McpImportUse[];
  /** The service whose pack Recued ships. Absent when Recued would connect the server itself and make a pack from its
   *  tools. */
  readonly service?: {
    readonly name: string;
    /** Its pack signs in with the owner's account; no key would do. */
    readonly signs_in: boolean;
    readonly packs: readonly { readonly slug: string; readonly title: string; readonly installed: boolean }[];
  };
  /** The setting that holds its key. */
  readonly key_setting?: string;
  /** What its settings take from variables, by name. The owner enters each value. */
  readonly ask_for: readonly string[];
  /** Its key is part of its address, which a connection shows. */
  readonly key_in_address: boolean;
  /** The connection Recued already has for it. */
  readonly connected?: {
    readonly kind: ConnectionKind;
    readonly name: string;
    readonly display_name: string;
    /** For a server Recued connects itself, the pack its actions are in: the one Recued `made` from its tools, one the
     *  owner `installed`, or `none` yet. */
    readonly pack?: 'made' | 'installed' | 'none';
  };
  /** For a connected one: the apps that still have it in their own settings, in the order of `used_by`. */
  readonly own_copies?: readonly { readonly app: string; readonly take_out: McpTakeOut }[];
  /** Another connection Recued has to the same service, with another key. */
  readonly other_connection?: string;
  /** For `stays`: `Recued`, or the app it comes with. Absent for one that needs something on the computer its settings are
   *  from, when that is another one. */
  readonly part_of?: string;
  /** Where it connects, when its settings are from another computer and that is on a private network. ⛔ On Recued's network
   *  the same address can be another computer, which would get the key. */
  readonly private_address?: string;
  /** The command that connecting it runs on Recued's computer. Set when it did not run there before (its settings are from
   *  another computer), and when someone else may have written it (they are a project's own files). */
  readonly runs?: string;
  /** ⛔ Set when only a project's own files have it. They come with the project, so someone else may have written what
   *  connecting it runs, or where it connects: it says so, and it never starts ticked. Only `file` is set for a service
   *  with a pack, which Recued connects in its own way. */
  readonly in_project_files?: { readonly file: string; readonly connects_to?: string };
}

/** A server Recued took out of an app's settings. Recued keeps what the settings had, key included, until the owner
 *  deletes it. */
export interface McpTakenOut {
  readonly id: string;
  readonly app: string;
  /** The app's name for it. */
  readonly name: string;
  /** The folder of the one project it was set up for. */
  readonly project?: string;
  readonly taken_at: number;
  /** The app's settings have it again. */
  readonly back: boolean;
}

export interface McpImportList {
  readonly servers: readonly McpImportServer[];
  /** The newest first. */
  readonly taken_out: readonly McpTakenOut[];
  /** The apps whose settings were read, and those that have none here. */
  readonly found: readonly string[];
  readonly absent: readonly string[];
  readonly unreadable: readonly { readonly app: string; readonly file: string }[];
  /** Where to find each app's settings on a computer of the owner's, to choose the file there. */
  readonly settings_files: readonly McpSettingsPath[];
}

export const listedNames = (names: readonly string[]): string =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

const folderName = (path: string): string => path.split(/[\\/]/).filter(part => part !== '').at(-1) ?? path;

/** The apps that have a server listed as `title`: "Claude Code (project site) and Cursor (as gh, switched off)". */
export const mcpImportPlaces = (used_by: readonly McpImportUse[], title: string): string =>
  listedNames([...new Set(used_by.map(({ app }) => app))].map((app) => {
    const uses = used_by.filter(use => use.app === app);
    const names = [...new Set(uses.map(({ name }) => name))].filter(name => name.toLowerCase() !== title.toLowerCase());
    const projects = [...new Set(uses.map(({ project }) => project))].filter(project => project !== undefined);
    const notes = [
      ...(names.length === 0 ? [] : [`as ${listedNames(names)}`]),
      ...(uses.some(({ project }) => project === undefined) ? []
        : [projects.length === 1 ? `project ${folderName(projects[0])}` : `${projects.length} projects`]),
      ...(uses.every(({ off }) => off) ? ['switched off'] : []),
    ];
    return notes.length === 0 ? app : `${app} (${notes.join(', ')})`;
  }));

export interface McpImportConnect extends McpImportFrom {
  /** The server, by its `id` in the list from the same files. */
  readonly id: string;
  /** A value for each name in `ask_for`. */
  readonly values?: Readonly<Record<string, string>>;
}

export interface McpImportTakeOut {
  /** The server, by its `id` in the list. */
  readonly id: string;
  readonly app: string;
}

/** A server that was taken out, by its `id`. */
export interface McpTakenOutChoice {
  readonly id: string;
}
