/** D-418 slice 3 — where the owner chooses an app's settings file on the computer they are using, for a Recued that runs on
 *  another one. The list of MCP servers then comes from that file.
 *
 *  ⛔ Such a file holds keys. It is read here, kept only by the page that chose it, and sent only to the owner's server, which
 *  keeps nothing of it but what the owner connects. */

import { MCP_SETTINGS_FILES_MAX_BYTES, type McpSettingsFile, type McpSettingsPath } from '@recued/contracts';

import { resolveDeviceOs } from '../auth/device-display-name.js';
import type { McpImportDom } from './mcp-import-dom.js';

type Fields = Record<string, unknown>;

/** The part of a settings file that says which servers there are. Claude Code's also holds its owner's sign-in and history,
 *  which Recued has no use for. A file that is not JSON goes as it is: Codex's holds little else. */
export const onlyItsServers = (text: string): string => {
  try {
    const { mcpServers, projects } = JSON.parse(text) as Fields;
    const inProjects = Object.entries((projects ?? {}) as Record<string, Fields | null>)
      .filter(([, project]) => Object.keys(project?.mcpServers ?? {}).length > 0)
      .map(([folder, project]) => [folder, { mcpServers: project!.mcpServers, disabledMcpServers: project!.disabledMcpServers }]);
    return JSON.stringify({ mcpServers, projects: Object.fromEntries(inProjects) });
  } catch {
    return text;
  }
};

/** `files` with the chosen ones added. One of the same name is that file again, after a change. Throws, in words for the
 *  owner, when one cannot be read. */
export const withChosen = async (files: readonly McpSettingsFile[], picked: readonly File[]): Promise<McpSettingsFile[]> => {
  const all = new Map(files.map(file => [file.name, file]));
  for (const file of picked) {
    const text = await file.text().catch(() => { throw new Error(`Your browser could not read ${file.name}. Choose it again.`); });
    all.set(file.name, { name: file.name, text: onlyItsServers(text) });
    if (new Blob([JSON.stringify([...all.values()])]).size > MCP_SETTINGS_FILES_MAX_BYTES) {
      throw new Error(`${file.name} is too large to be an AI app's settings.`);
    }
  }
  return [...all.values()];
};

/** How to get to a file by its path, when its folder may be hidden. */
const FINDING = {
  mac: 'Each app\'s file is below. Some are in hidden folders: in the file window, press Command+Shift+G and paste the path.',
  windows: 'Each app\'s file is below. In the file window, paste its path as the file name.',
  linux: 'Each app\'s file is below. Some are in hidden folders: in the file window, press Ctrl+H to see them.',
} as const;

const SYSTEMS: Readonly<Record<string, keyof typeof FINDING>> = { macOS: 'mac', Windows: 'windows', Linux: 'linux', ChromeOS: 'linux' };

/** The path of each app's settings, and how to get there. */
const pathsPart = ({ node }: McpImportDom, paths: readonly McpSettingsPath[], system: keyof typeof FINDING): HTMLElement[] => {
  const list = node('ul', 'mcp-import-paths');
  for (const { app, path } of paths) {
    const item = node('li', '', `${app}: `);
    item.appendChild(node('code', '', path[system]));
    list.appendChild(item);
  }
  return [node('p', '', FINDING[system]), list];
};

export const BACK = 'Back to the apps on Recued\'s computer';

/** `leave` goes back to them. It is there once a file was chosen. */
export const createSettingsFilesPart = (dom: McpImportDom, { paths, open, choose, leave }: {
  readonly paths: readonly McpSettingsPath[];
  readonly open: boolean;
  /** Draws the list again. Throws, in words for the owner, when a file cannot be used. */
  choose(picked: readonly File[]): Promise<void>;
  leave?(): void;
}): HTMLElement => {
  const { node, button, alert } = dom;
  const system = SYSTEMS[resolveDeviceOs() ?? ''];
  const root = node('details', 'mcp-import-elsewhere');
  root.open = open;
  const actions = node('div', 'mcp-import-actions');
  const problem = node('div');
  if (system !== undefined) {
    const input = node('input');
    input.type = 'file';
    input.multiple = true;
    input.hidden = true;
    input.addEventListener('change', () => {
      const picked = [...input.files ?? []];
      // Else choosing the same file again would say nothing had changed.
      input.value = '';
      problem.textContent = '';
      if (picked.length > 0) void choose(picked).catch((error: Error) => problem.appendChild(alert(error.message)));
    });
    actions.appendChild(input);
    actions.appendChild(button('Choose a settings file', 'outline', () => input.click()));
  }
  if (leave !== undefined) actions.appendChild(button(BACK, 'outline', leave));
  for (const part of [
    node('summary', '', 'AI apps on another computer'),
    node('p', '', leave === undefined
      ? 'Do your AI apps run on the computer you are using now, and Recued on another one? Choose an app\'s settings file. '
        + 'Recued reads the MCP servers in it, and keeps only what you connect.'
      : 'Choose the file of another app, or the same one again after a change.'),
    ...(system === undefined ? [node('p', '', 'Open Recued in a browser on that computer to choose the file.')] : []),
    actions, problem,
    ...(system === undefined ? [] : pathsPart(dom, paths, system)),
  ]) root.appendChild(part);
  return root;
};
