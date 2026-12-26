/** D-418 slice 3 — settings files the owner chose on another computer: which app each is from, and what of it can work on
 *  the computer Recued runs on.
 *
 *  ⛔ What must hold whatever else changes: `localhost` in such a file never becomes this computer. A server there would get
 *  a key that was meant for another one. */

import { describe, expect, it } from 'vitest';
import { MCP_SETTINGS_FILES_MAX_BYTES, type McpSettingsFile } from '@recued/contracts';

import { readChosenFiles, settingsPaths } from '../mcp-scan/chosen-files.js';
import { findMcpServers } from '../mcp-scan/scan.js';
import { RPC_WS_MAX_PAYLOAD_BYTES } from '../ws-server.js';

const KEY = 'made-up-key-one';
const chosen = (name: string, body: object | string): McpSettingsFile =>
  ({ name, text: typeof body === 'string' ? body : JSON.stringify(body) });
const read = (file: McpSettingsFile) => readChosenFiles([file]);
const one = (server: object) => read(chosen('mcp.json', { mcpServers: { one: server } })).entries[0];

describe('the app a file is from', () => {
  const servers = { mcpServers: { notes: { command: 'notes' } } };

  it.each([
    ['claude_desktop_config.json', servers, 'Claude Desktop'],
    ['.claude.json', { projects: { '/work/site': servers } }, 'Claude Code'],
    ['config.toml', '[mcp_servers.notes]\ncommand = "notes"\n', 'Codex'],
    ['mcp.json', servers, 'Cursor'],
    ['mcp-config.json', servers, 'VS Code'],
    ['settings.json', servers, 'Gemini CLI'],
    // Another app's file, and a copy, go by their own name.
    ['mcp_config.json', servers, 'mcp_config.json'],
    ['claude copy.json', { projects: { '/work/site': servers } }, 'claude copy.json'],
    ['config copy.toml', '[mcp_servers.notes]\ncommand = "notes"\n', 'config copy.toml'],
  ])('%s', (name, body, app) => {
    const { entries, found } = read(chosen(name, body));
    expect(entries.map(entry => [entry.app, entry.name, entry.file, entry.in_project_files])).toEqual([[app, 'notes', name, undefined]]);
    expect(found).toEqual([app]);
  });

  it('is no app\'s own when it came with a project', () => {
    expect(read(chosen('.mcp.json', servers)).entries).toMatchObject([{ app: 'Claude Code', in_project_files: true }]);
  });

  it('is named when the file cannot be read, with nothing from it', () => {
    const { entries, found, unreadable } = readChosenFiles([chosen('mcp.json', `{"mcpServers": "${KEY}`), chosen('.claude.json', servers)]);
    expect([entries.map(({ app }) => app), found, unreadable]).toEqual([['Claude Code'], ['Claude Code'], [{ app: 'Cursor', file: 'mcp.json' }]]);
  });

  it('says whether it has Recued as a plugin, when that is in this file', () => {
    const codex = (on: boolean) => read(chosen('config.toml', `[plugins."recued@recued"]\nenabled = ${on}\n`));
    expect([codex(true), codex(false), read(chosen('.claude.json', servers))].map(({ recued_plugin, plugin_unseen }) => [recued_plugin, plugin_unseen]))
      .toEqual([[['Codex'], []], [[], []], [[], ['Claude Code']]]);
  });
});

describe('a program from another computer', () => {
  const start = (command: string, args: string[]) => {
    const entry = one({ command, args });
    return [entry.command, ...entry.args].join(' ');
  };

  it('is started by the name of what starts it, wherever that is here', () => {
    expect(start('/opt/homebrew/bin/npx', ['-y', 'notes-mcp'])).toBe('npx -y notes-mcp');
    expect(start('/Users/ann/.local/bin/uvx', ['notes-mcp'])).toBe('uvx notes-mcp');
    expect(start('cmd', ['/c', 'npx', '-y', 'notes-mcp'])).toBe('npx -y notes-mcp');
    expect(start('C:\\Program Files\\nodejs\\npx.cmd', ['-y', 'notes-mcp'])).toBe('npx -y notes-mcp');
    // Only its path says which program this is.
    expect(start('/opt/acme/notes', [])).toBe('/opt/acme/notes');
  });

  it('is not given the other computer\'s folders', () => {
    expect(one({ command: 'npx', env: { PATH: '/opt/homebrew/bin', Home: '/Users/ann', NOTES_KEY: KEY } }).env).toEqual({ NOTES_KEY: KEY });
  });

  it('may take a variable in either way Gemini CLI writes one', () => {
    const { entries: [{ env }] } = read(chosen('settings.json', { mcpServers: { one: { command: 'npx', env: { A_KEY: '%A_KEY%', B_KEY: '$B_KEY' } } } }));
    expect(env).toEqual({ A_KEY: '${A_KEY}', B_KEY: '${B_KEY}' });
  });
});

describe('a server that needs something on its own computer', () => {
  it.each([
    [{ url: 'http://localhost:8931/mcp', headers: { Authorization: `Bearer ${KEY}` } }],
    [{ url: 'http://127.0.0.1:8931/mcp' }],
    [{ url: 'http://[::1]:8931/mcp' }],
    [{ command: 'npx', args: ['mcp-remote', 'http://app.localhost:3000/mcp'] }],
    [{ command: 'npx', args: ['-y', 'postgres-mcp', 'postgresql://ann:secret@localhost/notes'] }],
    [{ command: 'npx', args: ['-y', 'files-mcp', '/Users/ann/Documents'] }],
    [{ command: 'npx', args: ['-y', 'files-mcp', '.'] }],
    [{ command: 'node', args: ['C:\\Users\\ann\\notes\\server.js'] }],
    [{ command: '/home/ann/bin/notes' }],
    [{ command: 'uvx', args: ['notes-mcp'], env: { NOTES_KEY: KEY, NOTES_FILE: '~/notes.db' } }],
  ])('stays there: %j', (server) => {
    const { servers: [found] } = findMcpServers(read(chosen('mcp.json', { mcpServers: { one: server } })));
    expect(found.server).toMatchObject({ group: 'stays', part_of: undefined });
  });

  it.each([
    [{ url: 'https://localhost.example/home/ann/mcp' }],
    [{ url: 'http://192.168.1.20:8000/mcp' }],
    [{ command: '/Users/ann/.nvm/versions/node/v20/bin/npx', args: ['-y', '@acme/notes-mcp', '--style=a/home/b'], env: { NOTES_KEY: KEY } }],
  ])('and one that does not is offered: %j', (server) => {
    const { servers: [found] } = findMcpServers(read(chosen('mcp.json', { mcpServers: { one: server } })));
    expect(found.server.group).not.toBe('stays');
  });

  it('comes in through its pack when Recued has one, which needs only the key', () => {
    const github = { command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'], env: { GITHUB_PERSONAL_ACCESS_TOKEN: KEY, NODE_EXTRA_CA_CERTS: '/Users/ann/ca.pem' } };
    const { servers: [{ server }] } = findMcpServers(read(chosen('mcp.json', { mcpServers: { github } })));
    expect(server).toMatchObject({ group: 'ready', service: { name: 'GitHub' } });
  });
});

it('says where each app keeps its settings, the way a file window takes it', () => {
  const paths = Object.fromEntries(settingsPaths().map(({ app, path }) => [app, path]));
  expect(Object.keys(paths)).toEqual(['Claude Desktop', 'Claude Code', 'Codex', 'Cursor', 'VS Code', 'Gemini CLI']);
  expect(paths['Claude Desktop']).toEqual({
    mac: '~/Library/Application Support/Claude/claude_desktop_config.json',
    windows: '%APPDATA%\\Claude\\claude_desktop_config.json',
    linux: '~/.config/Claude/claude_desktop_config.json',
  });
  expect(paths.Cursor).toEqual({ mac: '~/.cursor/mcp.json', windows: '%USERPROFILE%\\.cursor\\mcp.json', linux: '~/.cursor/mcp.json' });
});

it('are together small enough for one message to the server, with room for the rest of it', () => {
  expect(MCP_SETTINGS_FILES_MAX_BYTES).toBeLessThan(RPC_WS_MAX_PAYLOAD_BYTES - 500_000);
});
