/** Connections → "MCP servers from your AI apps" (D-418): the owner ticks the ones Recued should connect, and can then take
 *  each out of the app that had it (`mcp-take-out.ts`). The apps are on Recued's own computer, or on the one the owner
 *  chooses their settings files from (`mcp-settings-files.ts`).
 *
 *  ⛔ It connects, and grants nothing. Each connected row leads to where the owner sees what a pack may do before allowing
 *  it: the pack's own page, or the review of a server's tools for the pack Recued made from them. */

import {
  listedNames,
  mcpImportPlaces,
  type McpImportConnect,
  type McpImportFrom,
  type McpImportList,
  type McpImportServer,
  type McpImportTakeOut,
  type McpSettingsFile,
  type McpTakenOutChoice,
} from '@recued/contracts';
import { MCP_PROGRAM_DOWNLOAD_NOTE } from '@recued/ui-shared';

import { packDetailAddress } from '../packs/pack-app-navigation.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import { createConnectionsToolCard } from './connections-tools.js';
import { createMcpImportDom } from './mcp-import-dom.js';
import { BACK, createSettingsFilesPart, withChosen } from './mcp-settings-files.js';
import { createTakenOutRow, mcpOwnCopies } from './mcp-take-out.js';

export interface McpImportCaller {
  list(from: McpImportFrom): Promise<McpImportList>;
  connect(request: McpImportConnect): Promise<McpImportServer>;
  takeOut(request: McpImportTakeOut): Promise<McpImportList>;
  putBack(request: McpTakenOutChoice): Promise<McpImportList>;
  forget(request: McpTakenOutChoice): Promise<McpImportList>;
}

export type McpImportSection = 'ready' | 'other' | 'network' | 'project' | 'from_pack' | 'connected' | 'stays';

export interface McpImportRow {
  readonly section: McpImportSection;
  readonly title: string;
  /** Whether its box starts ticked. Absent when it has none. */
  readonly ticked?: boolean;
  readonly lines: readonly string[];
  /** The command that connecting it runs, when it did not run on Recued's computer before. */
  readonly runs?: string;
  readonly links: readonly { readonly text: string; readonly href: string }[];
  /** The connection whose tools the owner reviews next, by name. */
  readonly review?: string;
}

const ITS_ACTIONS = {
  installed: 'A pack you installed has its actions.',
  made: 'Recued made a pack from its tools. Nothing in it runs without your OK.',
  none: 'Recued has not made a pack from its tools yet.',
} as const;

const whyItStays = ({ part_of }: McpImportServer): string => {
  if (part_of === undefined) return 'it needs something on that computer';
  return part_of === 'Recued' ? 'this is Recued' : `it comes with ${part_of}`;
};

/** Where one with a box is listed. */
const sectionOf = ({ group, private_address, in_project_files }: McpImportServer): McpImportSection => {
  if (in_project_files !== undefined) return 'project';
  if (private_address !== undefined) return 'network';
  return group === 'ready' ? 'ready' : 'other';
};

/** What the list says about one server. ⛔ R3: only one whose key is already in its app's settings starts ticked. Never one
 *  that only a project's files have: such a file comes with the project, so a stranger could write a server with a made-up
 *  key into it, and connecting it would run their program. And never one at a private address of another computer's
 *  network, which may not be Recued's. */
export const mcpImportRow = (server: McpImportServer): McpImportRow => {
  const { group, used_by, service, connected, other_connection, key_setting, key_in_address, runs, private_address, in_project_files } = server;
  const title = service?.name ?? used_by[0].name;
  const packs = service?.packs ?? [];
  const places = `In ${mcpImportPlaces(used_by, title)}.`;
  const toPacks = (verb: 'Open' | 'Install') => packs.map((pack) => ({
    text: `${pack.installed ? 'Open' : verb} ${pack.title}`, href: packDetailAddress(pack.slug).hash,
  }));
  if (group === 'stays') return { section: 'stays', title, lines: [whyItStays(server)], links: [] };
  if (connected !== undefined && service !== undefined) {
    const waiting = packs.some(({ installed }) => !installed);
    return { section: 'connected', title, links: toPacks('Install'),
      lines: [`Connected as ${connected.display_name}.${waiting ? ' Install its pack to use it.' : ''}`] };
  }
  if (connected !== undefined) {
    const { pack = 'none', name, display_name } = connected;
    return { section: 'connected', title, links: [], ...(pack === 'installed' ? {} : { review: name }),
      lines: [`Connected as ${display_name}. ${ITS_ACTIONS[pack]}`] };
  }
  if (group === 'needs_key' && service !== undefined) {
    return { section: 'from_pack', title, links: toPacks('Open'), lines: [places, service.signs_in
      ? `Its pack signs in with your ${service.name} account.`
      : 'The app\'s settings have no key that its pack can use. The pack says which one to get.'] };
  }
  const section = sectionOf(server);
  const connects_to = in_project_files?.connects_to ?? private_address;
  return { section, title, ticked: section === 'ready', links: [], runs, lines: [
    places,
    `${service === undefined ? 'Recued makes a pack from its tools.' : `Works with Recued's ${listedNames(packs.map(pack => pack.title))}.`}${
      key_setting === undefined ? '' : ` Its key is in ${key_setting}.`}`,
    ...(other_connection === undefined ? [] : [`You already have ${other_connection}, with another key. This adds a second connection.`]),
    ...(key_in_address ? ['Its key is part of its address, which its connection shows.'] : []),
    ...(in_project_files === undefined ? [] : [`Its settings are in ${in_project_files.file}.`]),
    ...(connects_to === undefined ? [] : [`It connects to ${connects_to}.`]),
    ...(runs === undefined ? [] : ['Connecting it runs this on Recued\'s computer:']),
  ] };
};

const SECTIONS: readonly (readonly [McpImportSection, string, string?])[] = [
  ['ready', 'Ready to connect'],
  ['other', 'No key in the app\'s settings'],
  ['network', 'On a private network', 'Connect one only if Recued\'s computer is on the same network as that one. Elsewhere, the same address can be '
    + 'someone else\'s computer, and it would get the key.'],
  ['project', 'From a project\'s files', 'These came with a project, so someone else may have written them. Connect one only if you trust it.'],
  ['from_pack', 'Connect these from their pack'],
  ['connected', 'Already connected', 'An app with its own copy can use a server without asking Recued. Once the copy is out, the app reaches it only through Recued.'],
];

/** Most apps read their settings when they start. */
const restart = (app: string): string => `If ${app} is open, restart it.`;

const servers = (count: number): string => `${count} ${count === 1 ? 'server' : 'servers'}`;

/** Whether the card was left open: following a link to a pack and coming back mounts the page again. */
let leftOpen = false;

/** The files the owner chose, for the server they chose them for. ⛔ They hold keys, so they are kept nowhere else, and never
 *  reach another server. */
const chosenFiles = new WeakMap<McpImportCaller, readonly McpSettingsFile[]>();

const unreadableNotes = ({ unreadable }: McpImportList): string[] =>
  unreadable.map(({ app, file }) => `Recued could not read ${app}'s settings in ${file}, so nothing from it is listed.`);

/** What stands above the list. */
const introOf = (list: McpImportList, files: readonly McpSettingsFile[]): string => {
  const none = list.servers.length === 0;
  if (files.length === 0) {
    return none ? 'None are set up in the AI apps on the computer Recued runs on.'
      : 'These are set up in the AI apps on the computer Recued runs on. Recued tries each one you tick before it saves its '
        + 'connection. The app keeps its own copy until you take it out here.';
  }
  const read = files.map(({ name }) => name).filter(name => !list.unreadable.some(({ file }) => file === name));
  const about = none ? `There are no MCP servers in ${listedNames(read)}.`
    : `These are set up in ${listedNames(read)}, on another computer. Recued tries each one you tick before it saves its `
      + 'connection. The app keeps its own copy.';
  return [...(read.length === 0 ? [] : [about]), ...unreadableNotes(list)].join(' ');
};

export interface McpImportCardDeps {
  /** ⛔ The same one for as long as the page is connected to this server. */
  readonly caller: McpImportCaller;
  /** Recued has a connection it did not have before. */
  changed(): void;
  /** Opens the review of a connection's tools. Throws when it cannot be opened now. */
  review(name: string): void;
}

export const createMcpImportCard = (doc: Document, { caller, changed, review }: McpImportCardDeps): HTMLElement => {
  const card = createConnectionsToolCard(doc, { id: 'mcp-import', title: 'MCP servers from your AI apps',
    description: 'Connect the ones Claude, Codex, Cursor and others already use, with the keys they already have.' });
  const dom = createMcpImportDom(doc);
  const { node, button } = dom;
  /** What the owner ticked and typed, by server: the list is drawn again after a server is taken out or put back. */
  const choices = new Map<string, { ticked: boolean; readonly values: Map<string, string> }>();
  const chosen = (): readonly McpSettingsFile[] => chosenFiles.get(caller) ?? [];
  const from = (): McpImportFrom => (chosen().length === 0 ? {} : { files: chosen() });
  const show = (...parts: HTMLElement[]): void => {
    card.body.textContent = '';
    for (const part of parts) card.body.appendChild(part);
  };

  /** One server in the list. It draws itself again when it is connected, or could not be. */
  const createRow = (first: McpImportServer, tickChanged: () => void, takeOut: (id: string, app: string, failed: (problem: string) => void) => void) => {
    const root = node('li', 'mcp-import-row');
    const { ticked: startsTicked } = mcpImportRow(first);
    const choice = (startsTicked === undefined ? undefined : choices.get(first.id)) ?? { ticked: startsTicked === true, values: new Map<string, string>() };
    if (startsTicked !== undefined) choices.set(first.id, choice);
    const { values } = choice;
    let server = first;
    const fields = (): HTMLElement => {
      const group = node('div', 'mcp-import-fields');
      group.hidden = !choice.ticked;
      for (const name of server.ask_for) {
        const label = node('label', 'mcp-import-field', `${name}, which the app's settings do not hold`);
        const input = node('input');
        input.type = 'password';
        input.autocomplete = 'off';
        input.value = values.get(name) ?? '';
        input.addEventListener('input', () => { values.set(name, input.value); });
        label.appendChild(input);
        group.appendChild(label);
      }
      return group;
    };
    const draw = (problem = ''): void => {
      const { ticked: starts, title, lines, links, runs, review: connection } = mcpImportRow(server);
      const asked = fields();
      root.textContent = '';
      if (starts !== undefined) {
        const pick = node('label', 'mcp-import-title');
        const box = node('input');
        box.type = 'checkbox';
        box.checked = choice.ticked;
        box.addEventListener('change', () => {
          choice.ticked = box.checked;
          asked.hidden = !choice.ticked;
          tickChanged();
        });
        pick.appendChild(box);
        pick.appendChild(node('span', '', title));
        root.appendChild(pick);
      } else root.appendChild(node('span', 'mcp-import-title', title));
      for (const line of lines) root.appendChild(node('p', '', line));
      if (runs !== undefined) root.appendChild(node('code', '', runs));
      if (starts !== undefined && server.ask_for.length > 0) root.appendChild(asked);
      if (problem !== '') root.appendChild(dom.alert(problem));
      for (const target of links) root.appendChild(dom.link(target));
      if (connection !== undefined) {
        const next = button('Choose what it may do', 'outline', () => {
          try { review(connection); } catch (error) { draw(humanizeRpcError(error)); }
        });
        next.classList.add('mcp-import-next');
        root.appendChild(next);
      }
      for (const { app, text, can_go, link } of mcpOwnCopies(server, chosen().length > 0)) {
        root.appendChild(node('p', 'mcp-import-own-copy', text));
        if (link !== undefined) root.appendChild(dom.link(link));
        if (can_go) root.appendChild(button(`Take it out of ${app}`, 'outline', () => takeOut(server.id, app, draw))).classList.add('mcp-import-next');
      }
    };
    draw();
    return {
      root,
      title: mcpImportRow(first).title,
      startsProgram: first.runs !== undefined,
      ticked: (): boolean => choice.ticked,
      connect: async (): Promise<boolean> => {
        try {
          server = await caller.connect({ id: server.id, values: Object.fromEntries(values), ...from() });
          choice.ticked = false;
          values.clear();
          choices.delete(first.id);
          draw();
          return true;
        } catch (error) {
          draw(humanizeRpcError(error));
          return false;
        }
      },
    };
  };

  const status = node('p', 'mcp-import-status');
  status.setAttribute('role', 'status');
  status.setAttribute('tabindex', '-1');

  const showList = (list: McpImportList): void => {
    const sorted = list.servers.map(server => ({ server, ...mcpImportRow(server) }));
    let working = false;
    const connect = button('Connect', 'primary', () => { void connectTicked(); });
    const again = button('Look again', 'outline', () => { void load(); });
    const refresh = (): void => {
      const count = rows.filter(({ ticked }) => ticked()).length;
      connect.textContent = count === 0 ? 'Connect' : `Connect ${servers(count)}`;
      connect.disabled = working || count === 0;
      again.disabled = working;
      for (const items of lists) items.inert = working;
    };
    const rows: ReturnType<typeof createRow>[] = [];
    const lists: HTMLElement[] = [];
    /** Changes one app's settings, then shows the list as it is after that. */
    const change = async (work: () => Promise<McpImportList>, doing: string, done: string, failed: (problem: string) => void): Promise<void> => {
      working = true;
      refresh();
      status.textContent = doing;
      try {
        showList(await work());
        status.textContent = done;
        status.focus();
      } catch (error) {
        working = false;
        refresh();
        status.textContent = '';
        failed(humanizeRpcError(error));
      }
    };
    const connectTicked = async (): Promise<void> => {
      const chosen = rows.filter(({ ticked }) => ticked());
      working = true;
      refresh();
      let connected = 0;
      // One after another: each may start a program, and the owner can follow along.
      for (const [index, row] of chosen.entries()) {
        status.textContent = `Connecting ${row.title} (${index + 1} of ${chosen.length})…`
          + (row.startsProgram ? ` ${MCP_PROGRAM_DOWNLOAD_NOTE}` : '');
        if (await row.connect()) connected++;
      }
      working = false;
      refresh();
      status.textContent = connected === chosen.length ? `Connected ${servers(connected)}.`
        : `Connected ${connected} of ${servers(chosen.length)}. The rest say why not.`;
      status.focus({ preventScroll: true });
      if (connected > 0) changed();
    };

    const intro = node('p', 'mcp-import-intro', introOf(list, chosen()));
    intro.setAttribute('tabindex', '-1');
    const parts: HTMLElement[] = [intro];
    const add = (heading: string, note: string | undefined, members: readonly HTMLElement[]): void => {
      if (members.length === 0) return;
      const items = node('ul', 'mcp-import-list');
      for (const member of members) items.appendChild(member);
      lists.push(items);
      parts.push(node('h3', '', heading), ...(note === undefined ? [] : [node('p', '', note)]), items);
    };
    for (const [section, heading, note] of SECTIONS) {
      const members = sorted.filter(entry => entry.section === section).map(({ server }) => createRow(server, () => refresh(), (id, app, failed) => {
        void change(() => caller.takeOut({ id, app }), `Taking it out of ${app}…`, `Taken out of ${app}'s settings. ${restart(app)}`, failed);
      }));
      rows.push(...members);
      add(heading, note, members.map(({ root }) => root));
    }
    add('Taken out of your AI apps', 'Recued keeps what their settings had, keys included, encrypted in its own database.', list.taken_out.map((copy) => {
      const { id, app } = copy;
      return createTakenOutRow(dom, copy, {
        putBack: failed => void change(() => caller.putBack({ id }), `Putting it back into ${app}…`, `Back in ${app}'s settings. ${restart(app)}`, failed),
        forget: failed => void change(() => caller.forget({ id }), 'Deleting the copy…', 'Recued deleted its copy.', failed),
      });
    }));
    const stays = sorted.filter(({ section }) => section === 'stays');
    if (stays.length > 0) {
      parts.push(node('p', 'mcp-import-note', `Not listed: ${listedNames(stays.map(({ title, lines }) => `${title} (${lines[0]})`))}.`));
    }
    // Of the files the owner just chose, the intro says so.
    if (chosen().length === 0) for (const note of unreadableNotes(list)) parts.push(node('p', 'mcp-import-note', note));
    parts.push(node('p', 'mcp-import-note', 'Servers you added inside an app, such as Claude\'s connectors, are kept elsewhere and are not listed.'));
    const actions = node('div', 'connections-tool-actions');
    if (sorted.some(({ ticked }) => ticked !== undefined)) actions.appendChild(connect);
    actions.appendChild(again);
    status.textContent = '';
    show(...parts, status, actions, createSettingsFilesPart(dom, {
      paths: list.settings_files, open: sorted.length === 0 || chosen().length > 0,
      choose: async picked => use(await withChosen(chosen(), picked)),
      ...(chosen().length === 0 ? {} : { leave }),
    }));
    refresh();
  };

  const load = async (): Promise<void> => {
    status.textContent = 'Reading your AI apps\' settings…';
    show(status);
    try {
      showList(await caller.list(from()));
    } catch (error) {
      show(dom.alert(humanizeRpcError(error)), button('Look again', 'outline', () => { void load(); }),
        ...(chosen().length === 0 ? [] : [button(BACK, 'outline', leave)]));
    }
  };

  /** Shows the servers of these files, or with none, those of the apps on Recued's own computer. */
  const use = async (files: readonly McpSettingsFile[]): Promise<void> => {
    chosenFiles.set(caller, files);
    await load();
    card.body.querySelector<HTMLElement>('.mcp-import-intro')?.focus();
  };
  const leave = (): void => { void use([]); };

  card.root.addEventListener('toggle', () => {
    leftOpen = card.root.open === true;
    if (leftOpen && card.body.childNodes.length === 0) void load();
  });
  if (leftOpen) card.root.open = true;
  return card.root;
};
