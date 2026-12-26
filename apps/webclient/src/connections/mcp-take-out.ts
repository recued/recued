/** D-418 R4 — what the list of MCP servers says of the apps that still have a connected server themselves, and of the
 *  servers Recued took out of them. On another computer the owner takes it out: Recued cannot change a file there. */

import { listedNames, mcpImportPlaces, type McpImportServer, type McpTakeOut, type McpTakenOut } from '@recued/contracts';

import type { McpImportDom } from './mcp-import-dom.js';

export interface McpOwnCopy {
  readonly app: string;
  readonly text: string;
  /** Whether Recued can take it out. */
  readonly can_go: boolean;
  readonly link?: { readonly text: string; readonly href: string };
}

const OWN_COPY: Readonly<Record<McpTakeOut, (app: string) => Omit<McpOwnCopy, 'app'>>> = {
  ready: app => ({ can_go: true, text: `${app} still has its own copy.` }),
  unsure: app => ({ can_go: true,
    text: `${app} still has its own copy. Recued cannot see which contract ${app} uses, so check first that it has this pack.` }),
  not_shared: app => ({ can_go: false, text: `${app} still has its own copy, and needs it: its contract does not have this pack yet.` }),
  no_recued: app => ({ can_go: false, text: `${app} still has its own copy, and needs it: it is not connected to Recued.`,
    link: { text: `Connect ${app} to Recued`, href: '#contracts' } }),
  project_file: app => ({ can_go: false, text: `${app} has it in a project's own files, which Recued leaves alone.` }),
};

/** The same on another computer, where they differ. `name` is what the app calls the server. */
const ELSEWHERE: Partial<Record<McpTakeOut, (app: string, name: string) => string>> = {
  ready: (app, name) => `${app} still has its own copy, and can now do without it. Delete ${name} from ${app}'s settings on that computer.`,
  unsure: (app, name) => `${app} still has its own copy. Recued cannot see whether ${app} can use this pack through Recued. `
    + `Once it can, delete ${name} from ${app}'s settings on that computer.`,
};

export const mcpOwnCopies = ({ own_copies = [], used_by }: McpImportServer, elsewhere = false): McpOwnCopy[] =>
  own_copies.map(({ app, take_out }) => {
    const names = [...new Set(used_by.filter(use => use.app === app).map(({ name }) => `“${name}”`))];
    const text = elsewhere ? ELSEWHERE[take_out]?.(app, listedNames(names)) : undefined;
    return { app, ...OWN_COPY[take_out](app), ...(text === undefined ? {} : { text, can_go: false }) };
  });

export const mcpTakenOutLine = ({ app, name, project, taken_at, back }: McpTakenOut): string => {
  const where = mcpImportPlaces([{ app, name, off: false, ...(project === undefined ? {} : { project }) }], name);
  return back ? `${where} has it again. Recued still keeps its copy.`
    : `Taken out of ${where} on ${new Date(taken_at).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}.`;
};

/** One server that was taken out. `failed` shows why something did not work. */
export const createTakenOutRow = ({ node, button, alert }: McpImportDom, copy: McpTakenOut, { putBack, forget }: {
  putBack(failed: (problem: string) => void): void;
  forget(failed: (problem: string) => void): void;
}): HTMLElement => {
  const root = node('li', 'mcp-import-row');
  const draw = (buttons: readonly HTMLButtonElement[], ...notes: readonly HTMLElement[]): void => {
    const actions = node('div', 'mcp-import-actions');
    for (const one of buttons) actions.appendChild(one);
    root.textContent = '';
    for (const part of [node('span', 'mcp-import-title', copy.name), node('p', '', mcpTakenOutLine(copy)), ...notes, actions]) root.appendChild(part);
  };
  const show = (problem = ''): void => draw([
    ...(copy.back ? [] : [button(`Put it back into ${copy.app}`, 'outline', () => putBack(show))]),
    button('Delete the copy', 'outline', askFirst),
  ], ...(problem === '' ? [] : [alert(problem)]));
  const askFirst = (): void => {
    const keep = button('Keep it', 'outline', () => show());
    draw([button('Delete for good', 'outline', () => forget(show)), keep], node('p', '',
      'Once deleted, you cannot put it back, and its key may be written down nowhere else. The connection in Recued stays.'));
    keep.focus();
  };
  show();
  return root;
};
