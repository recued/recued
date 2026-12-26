/** `recued mcp-scan` — the MCP servers set up in the AI apps on this computer, and how each could come into Recued
 *  (D-418 §4).
 *
 *  It reads the apps' settings files and nothing else: it opens no database, starts no server, sends nothing and changes
 *  nothing. It prints the name of a setting that holds a key, never the key. */

import type { BootTrace } from '../cli/boot-trace.js';
import { listedNames, mcpImportPlaces, type McpImportGroup } from '@recued/contracts';
import { displayMcpAppName } from '../mcp-app-name.js';
import { thisComputer, type Computer } from '../mcp-scan/app-settings.js';
import { SERVER_ADDRESS } from '../mcp-scan/found-keys.js';
import { PROGRAM_ARGUMENT, type KnownService } from '../mcp-scan/known-services.js';
import { scanMcpServers, type McpScan, type McpScanServer } from '../mcp-scan/scan.js';

export interface McpScanProfileOptions {
  readonly bootTrace: BootTrace;
  readonly exit?: (code: number) => void;
  readonly log?: (line: string) => void;
  /** Overridden in tests. Production reads this computer. */
  readonly computer?: Computer;
}

const heading = ({ used_by }: McpScanServer): string =>
  `${used_by[0].name}, in ${mcpImportPlaces(used_by, used_by[0].name)}`;

/** What brings the server in, and `how` it signs in: Recued's own pack, or the server itself. */
const broughtInBy = (service: KnownService | undefined, how: string): string => {
  if (service === undefined) return `Recued connects to it${how === '' ? '' : ` ${how},`} and makes a pack from its tools.`;
  const titles = service.packs.map(pack => `"${pack.title}"`);
  return `Recued's ${titles.length === 1 ? 'pack' : 'packs'} ${listedNames(titles)}, ${how}.`;
};

const routeLines = ({ group, service, key_setting, other_keys, from_variables, hosted }: McpScanServer): string[] => {
  if (group === 'ready') return [broughtInBy(service, `with the key in ${key_setting}`)];
  if (group === 'no_key') {
    return [
      broughtInBy(service, ''),
      ...(hosted ? ['If you signed in to it from the app, leave it there: Recued cannot use that sign-in.'] : []),
    ];
  }
  if (service?.connects_with === 'sign_in') return [broughtInBy(service, `signed in with your ${service.name} account`)];
  return [
    broughtInBy(service, 'with a key from you'),
    ...(other_keys.length > 0 ? [`It does not reuse the one in ${listedNames(other_keys)}.`] : []),
    ...(from_variables.length > 0
      ? [`Its key comes from ${listedNames(from_variables)}, which ${from_variables.length === 1 ? 'is' : 'are'} not in the file.`] : []),
  ];
};

const GROUPS: readonly (readonly [McpImportGroup, string])[] = [
  ['ready', 'Ready: the key is in the app\'s settings'],
  ['needs_key', 'Needs a key or a sign-in from you'],
  ['no_key', 'No key in its settings'],
  ['stays', 'Stays in the app'],
];

const groupLines = (servers: readonly McpScanServer[], group: McpImportGroup, title: string): string[] => {
  const members = servers.filter(server => server.group === group);
  if (members.length === 0) return [];
  return ['', `  ${title}`, ...members.flatMap(server => (group === 'stays'
    ? [`    ${heading(server)}: ${server.part_of === 'Recued' ? 'this is Recued' : `it comes with ${server.part_of}`}`]
    : [`    ${heading(server)}`, ...routeLines(server).map(line => `      ${line}`)]))];
};

const inFile = (setting: string): string =>
  setting === PROGRAM_ARGUMENT ? 'a program\'s arguments' : setting === SERVER_ADDRESS ? 'a server\'s address' : setting;

/** The scan in the owner's words. Pure, so a test reads the same lines the command prints. */
export const describeMcpScan = (scan: McpScan, home: string): string[] => {
  const shown = (file: string): string => displayMcpAppName(file, home);
  const movable = scan.servers.some(server => server.group !== 'stays');
  return [
    '  The MCP servers in your AI apps, and how each could come into Recued',
    ...(scan.servers.length === 0 ? ['', '  None are set up in the settings files on this computer.'] : []),
    ...GROUPS.flatMap(([group, title]) => groupLines(scan.servers, group, title)),
    ...(scan.plain_text_keys.length === 0 ? [] : ['', '  Keys in plain text',
      ...scan.plain_text_keys.map(({ file, settings }) => `    ${shown(file)}: ${settings.map(inFile).join(', ')}`)]),
    '',
    ...(scan.found.length === 0 ? [] : [`  Read: ${listedNames(scan.found)}.`]),
    ...(scan.absent.length === 0 ? [] : [`  No settings file: ${listedNames(scan.absent)}.`]),
    ...scan.unreadable.map(({ app, file }) => `  Could not read ${app}'s settings in ${shown(file)}, so nothing from it is listed.`),
    '  Servers added inside an app, such as Claude\'s connectors, are not in these files.',
    ...(movable ? ['  To connect them, open Recued: Connections, then Apps & APIs, then "MCP servers from your AI apps".'] : []),
    '  This only read the files. It started no server, sent nothing and changed nothing.',
  ];
};

export function runMcpScanProfile({ bootTrace, ...options }: McpScanProfileOptions): void {
  const log = options.log ?? ((line: string) => process.stdout.write(`${line}\n`));
  const exit = options.exit ?? ((code: number) => process.exit(code));
  const computer = options.computer ?? thisComputer();
  for (const line of ['', ...describeMcpScan(scanMcpServers(computer), computer.home), '']) log(line);
  bootTrace.mark('mcp-scan', 'ok');
  exit(0);
}
