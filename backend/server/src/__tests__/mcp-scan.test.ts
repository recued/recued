/** `recued mcp-scan` (D-418 slice 0) over made-up settings files.
 *
 *  ⛔ What must hold whatever else changes: no key leaves the scan, in its result or in what it prints; and a server
 *  whose settings point at a company's own copy of a service is never sent to Recued's pack, which would hand that key
 *  to the public one. */

import { describe, expect, it } from 'vitest';

import { describeMcpScan } from '../cli-context/mcp-scan.js';
import { readAppSettings, type Computer } from '../mcp-scan/app-settings.js';
import { scanMcpServers, type McpScan, type McpScanServer } from '../mcp-scan/scan.js';
import { programOf } from '../mcp-scan/server-program.js';

const HOME = '/Users/ann';
const CLAUDE_DESKTOP = `${HOME}/Library/Application Support/Claude/claude_desktop_config.json`;
const CLAUDE_CODE = `${HOME}/.claude.json`;
const CODEX = `${HOME}/.codex/config.toml`;
const CURSOR = `${HOME}/.cursor/mcp.json`;
const VS_CODE = `${HOME}/.copilot/mcp-config.json`;
const GEMINI = `${HOME}/.gemini/settings.json`;

/** A computer holding these files and no others: an object is written as JSON. */
const computer = (files: Readonly<Record<string, string | object>>, platform: NodeJS.Platform = 'darwin'): Computer => ({
  platform,
  home: HOME,
  env: {},
  readText: (file) => {
    const body = files[file];
    return body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body);
  },
});

const cursor = (mcpServers: object): Computer => computer({ [CURSOR]: { mcpServers } });

const only = ({ servers }: McpScan): McpScanServer => {
  expect(servers).toHaveLength(1);
  return servers[0];
};

const printed = (scan: McpScan): string => describeMcpScan(scan, HOME).join('\n');

describe('each app\'s own settings', () => {
  const servers = (at: Computer) => readAppSettings(at).entries.map(({ app, name, project, off }) => ({ app, name, project, off }));

  it('reads Claude Code\'s servers for everywhere, for one project, and in a project\'s own file', () => {
    expect(servers(computer({
      [CLAUDE_CODE]: {
        mcpServers: { everywhere: { command: 'a' } },
        projects: { '/work/site': { mcpServers: { here: { command: 'b' }, quiet: { command: 'c' } }, disabledMcpServers: ['quiet'] } },
      },
      '/work/site/.mcp.json': { mcpServers: { shared: { type: 'http', url: 'https://mcp.example.com' } } },
    }))).toEqual([
      { app: 'Claude Code', name: 'everywhere', project: undefined, off: false },
      { app: 'Claude Code', name: 'here', project: '/work/site', off: false },
      { app: 'Claude Code', name: 'quiet', project: '/work/site', off: true },
      { app: 'Claude Code', name: 'shared', project: '/work/site', off: false },
    ]);
  });

  it('reads Codex\'s servers, and a project\'s only when Codex trusts the folder', () => {
    expect(servers(computer({
      [CODEX]: [
        '[mcp_servers.docs]', 'url = "https://docs.example.com/mcp"', 'enabled = false',
        '[projects."/work/site"]', 'trust_level = "trusted"',
        '[projects."/work/other"]', 'trust_level = "untrusted"',
      ].join('\n'),
      '/work/site/.codex/config.toml': '[mcp_servers.local]\ncommand = "a"',
      '/work/other/.codex/config.toml': '[mcp_servers.never]\ncommand = "a"',
    }))).toEqual([
      { app: 'Codex', name: 'docs', project: undefined, off: true },
      { app: 'Codex', name: 'local', project: '/work/site', off: false },
    ]);
  });

  it('finds Claude Desktop\'s file where each system keeps it', () => {
    const body = { mcpServers: { files: { command: 'a' } } };
    expect(servers(computer({ [CLAUDE_DESKTOP]: body }))).toHaveLength(1);
    expect(servers(computer({ [`${HOME}/.config/Claude/claude_desktop_config.json`]: body }, 'linux'))).toHaveLength(1);
    const windows = computer({ 'C:\\Users\\ann\\AppData\\Roaming\\Claude\\claude_desktop_config.json': body }, 'win32');
    expect(servers({ ...windows, home: 'C:\\Users\\ann', env: { APPDATA: 'C:\\Users\\ann\\AppData\\Roaming' } })).toHaveLength(1);
  });

  it('finds what CLAUDE_CONFIG_DIR moves', () => {
    const moved = computer({
      '/moved/.claude.json': { mcpServers: { files: { command: 'a' } } }, '/moved/settings.json': { enabledPlugins: { 'recued@recued': true } },
    });
    const { entries, recued_plugin } = readAppSettings({ ...moved, env: { CLAUDE_CONFIG_DIR: '/moved' } });
    expect([entries.map(({ name }) => name), recued_plugin]).toEqual([['files'], ['Claude Code']]);
    expect(servers(moved)).toEqual([]);
    // Set to nothing, none of them moves anything.
    const body = { mcpServers: { files: { command: 'a' } } };
    const usual = computer({ [CLAUDE_CODE]: body, [CODEX]: '[mcp_servers.files]\ncommand = "a"\n', [VS_CODE]: body });
    expect(servers({ ...usual, env: { CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', COPILOT_HOME: '' } })).toHaveLength(3);
  });

  it('knows the apps that have Recued as a plugin, while it is on', () => {
    const plugins = (on: boolean) => readAppSettings(computer({
      [`${HOME}/.claude/settings.json`]: { enabledPlugins: { 'recued@recued': on, 'other@shop': true } },
      [CODEX]: `[plugins."recued@recued"]\nenabled = ${on}\n`,
      ...(on ? { [`${HOME}/.gemini/extensions/recued/gemini-extension.json`]: { name: 'recued' } } : {}),
    })).recued_plugin;
    expect(plugins(true)).toEqual(['Claude Code', 'Codex', 'Gemini CLI']);
    expect(plugins(false)).toEqual([]);
  });

  it('names a file it cannot read, says nothing of what is in it, and still reads the rest', () => {
    // Both parsers quote the text they stopped at in their error.
    const scan = scanMcpServers(computer({
      [CURSOR]: '{"mcpServers": {"a": {"env": {"API_KEY": "fixture-key-0001" oops',
      [CODEX]: '[mcp_servers.a]\nurl = "https://a.example.com"\nkey = fixture-key-0002',
      [VS_CODE]: { mcpServers: { files: { command: 'a' } } },
    }));
    expect(scan.unreadable).toEqual([{ app: 'Codex', file: CODEX }, { app: 'Cursor', file: CURSOR }]);
    expect(scan.found).toEqual(['VS Code']);
    expect(only(scan).used_by[0].name).toBe('files');
    expect(printed(scan)).not.toContain('fixture-key');
  });
});

describe('how a server would come in', () => {
  it('uses Recued\'s own pack, with the key the settings hold', () => {
    expect(only(scanMcpServers(cursor({
      gh: { command: 'docker', args: ['run', '-i', '--rm', '-e', 'GITHUB_PERSONAL_ACCESS_TOKEN', 'ghcr.io/github/github-mcp-server:latest'],
        env: { GITHUB_PERSONAL_ACCESS_TOKEN: 'fixture-key' } },
    })))).toMatchObject({ group: 'ready', key_setting: 'GITHUB_PERSONAL_ACCESS_TOKEN', service: { name: 'GitHub' } });
  });

  it.each([
    ['no key at all', {}, { other_keys: [], from_variables: [] }],
    ['a key that only the service\'s MCP server takes', { headers: { Authorization: 'Bearer fixture-key' } },
      { other_keys: ['Authorization'], from_variables: [] }],
    ['a key from a variable', { headers: { Authorization: 'Bearer ${STRIPE_KEY}' } },
      { other_keys: [], from_variables: ['STRIPE_KEY'] }],
  ])('asks for a key for Recued\'s pack when the settings hold %s', (_, settings, expected) => {
    expect(only(scanMcpServers(cursor({ stripe: { url: 'https://mcp.stripe.com', ...settings } }))))
      .toMatchObject({ group: 'needs_key', service: { name: 'Stripe' }, ...expected });
  });

  it('connects the server itself when Recued has no pack for it', () => {
    const { servers } = scanMcpServers(cursor({
      wiki: { url: 'https://wiki.example.com/mcp', headers: { 'X-Api-Key': 'fixture-key' } },
      open: { url: 'https://open.example.com/mcp' },
    }));
    expect(servers.map(({ group, service, key_setting }) => ({ group, service, key_setting }))).toEqual([
      { group: 'ready', service: undefined, key_setting: 'X-Api-Key' },
      { group: 'no_key', service: undefined, key_setting: undefined },
    ]);
  });

  it.each([
    ['its own address', { GITLAB_API_URL: 'https://gitlab.com/api/v4' }, 'GitLab'],
    ['a company\'s address', { GITLAB_API_URL: 'https://gitlab.example.com/api/v4' }, undefined],
    ['an address that only looks like its own', { GITLAB_API_URL: 'https://notgitlab.com/api/v4' }, undefined],
    ['an address from a variable', { GITLAB_API_URL: '${GITLAB_URL}' }, undefined],
  ])('sends a key to Recued\'s pack only for the service itself: %s', (_, address, service) => {
    const server = only(scanMcpServers(cursor({
      gitlab: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-gitlab'],
        env: { GITLAB_PERSONAL_ACCESS_TOKEN: 'fixture-key', ...address } },
    })));
    expect(server.group).toBe('ready');
    expect(server.service?.name).toBe(service);
  });

  it('reads a hosted server through the local program that only passes messages to it', () => {
    // The form the bridge's own guide gives, for apps that split an argument at a space.
    expect(only(scanMcpServers(computer({ [CLAUDE_DESKTOP]: { mcpServers: { linear: {
      command: 'npx', args: ['mcp-remote', 'https://mcp.linear.app/mcp', '--header', 'Authorization:${AUTH_HEADER}'],
      env: { AUTH_HEADER: 'Bearer fixture-key' },
    } } } })))).toMatchObject({ group: 'ready', hosted: true, key_setting: 'AUTH_HEADER', service: { name: 'Linear' } });
  });

  it('leaves Recued itself, and a program that comes with the app, where they are', () => {
    const { servers } = scanMcpServers(computer({ [CODEX]: [
      '[mcp_servers.recued]', 'url = "https://ann.example.com/mcp"', 'bearer_token_env_var = "RECUED_KEY"',
      '[mcp_servers.home]', 'url = "https://ann.example.com/mcp"', 'http_headers = { Authorization = "Bearer recued_fixture" }',
      '[mcp_servers.std]', 'command = "/Users/ann/.local/bin/recued"', 'args = ["--mcp", "--app", "codex"]',
      '[mcp_servers.node_repl]', 'command = "/Applications/ChatGPT.app/Contents/Resources/node_repl"',
    ].join('\n') }));
    expect(servers.map(({ group, part_of }) => [group, part_of]))
      .toEqual([['stays', 'Recued'], ['stays', 'Recued'], ['stays', 'Recued'], ['stays', 'ChatGPT']]);
  });

  it('lists one server once for all the apps that have it, and two accounts apart', () => {
    const exa = (key: string) => ({ mcpServers: { exa: { url: `https://mcp.exa.ai/mcp?exaApiKey=${key}` } } });
    const { servers } = scanMcpServers(computer({
      [CLAUDE_CODE]: exa('fixture-key-home'), [CURSOR]: exa('fixture-key-home'), [VS_CODE]: exa('fixture-key-work'),
    }));
    expect(servers.map(server => server.used_by.map(use => use.app))).toEqual([['Claude Code', 'Cursor'], ['VS Code']]);
  });
});

describe('keys', () => {
  /** Where a key can be, and the name it goes by. Each value stands for a secret. */
  const HELD: readonly [where: string, server: object, setting: string, secret: string][] = [
    ['a program\'s environment', { command: 'a', env: { WIKI_API_KEY: 'fixture-env-1' } }, 'WIKI_API_KEY', 'fixture-env-1'],
    ['a name with its words run together', { command: 'a', env: { PGPASSWORD: 'hunter2' } }, 'PGPASSWORD', 'hunter2'],
    ['a password that starts with a dollar sign', { command: 'a', env: { DB_PASS: '$ecretword' } }, 'DB_PASS', 'ecretword'],
    ['JSON inside a setting', { command: 'a', env: { EXTRA: '{"Authorization": "Bearer fixture-json-1"}' } }, 'EXTRA', 'fixture-json-1'],
    ['a header', { url: 'https://a.example.com', headers: { Authorization: 'Bearer fixture-head-1' } }, 'Authorization', 'fixture-head-1'],
    ['a header that takes it from the setting beside it',
      { url: 'https://a.example.com', headers: { 'X-Api-Key': '${WIKI_HEADER}' }, env: { WIKI_HEADER: 'fixture-side-1' } }, 'WIKI_HEADER', 'fixture-side-1'],
    ['a header given as an argument', { command: 'a', args: ['--header', 'X-Token: fixture-head-2'] }, 'X-Token', 'fixture-head-2'],
    ['an option', { command: 'a', args: ['--api-key=fixture-arg-1'] }, '--api-key', 'fixture-arg-1'],
    ['an option and its value', { command: 'a', args: ['--api-key', 'fixture-arg-2'] }, '--api-key', 'fixture-arg-2'],
    ['a variable set for a container', { command: 'docker', args: ['run', '-e', 'WIKI_TOKEN=fixture-arg-3', 'x/wiki'] }, 'WIKI_TOKEN', 'fixture-arg-3'],
    ['a known key with no name', { command: 'a', args: ['start', 'napi_fixture0fixture0'] }, 'its arguments', 'napi_fixture0fixture0'],
    ['a database address', { command: 'a', args: ['postgres://ann:hunter3@db.example.com/x'] }, 'its arguments', 'hunter3'],
    ['an address parameter', { url: 'https://a.example.com/mcp?apiKey=fixture-url-1' }, 'apiKey', 'fixture-url-1'],
    ['an address that is private only by its length', { url: 'https://a.example.com/s/Zm9vYmFy0Zm9vYmFy1Zm9vYmFy2Zm9vYmFy3/mcp' },
      'its address', 'Zm9vYmFy0Zm9vYmFy1Zm9vYmFy2Zm9vYmFy3'],
  ];

  it.each(HELD)('names the setting and never shows the key: %s', (_, server, setting, secret) => {
    const scan = scanMcpServers(cursor({ a: server }));
    expect(scan.plain_text_keys).toEqual([{ file: CURSOR, settings: [setting] }]);
    expect(only(scan).group).toBe('ready');
    expect(JSON.stringify(scan)).not.toContain(secret);
    expect(printed(scan)).not.toContain(secret);
  });

  it('does not show a key that stands where a setting\'s name would', () => {
    // A bare key can end in `==`, and an address can be nothing but `?<key>`.
    const scan = scanMcpServers(cursor({
      a: { command: 'a', args: ['Zm9vKeyYmFyKey=='] },
      b: { url: 'https://b.example.com/mcp?Zm9vYmFyKey' },
    }));
    expect(JSON.stringify(scan)).not.toMatch(/Zm9v/);
    expect(printed(scan)).not.toMatch(/Zm9v/);
  });

  it.each([
    ['a placeholder', { WIKI_API_KEY: '<YOUR_API_KEY>' }], ['a guide\'s example', { SLACK_BOT_TOKEN: 'slack-your-bot-token' }],
    ['nothing', { WIKI_API_KEY: '' }], ['a file', { GOOGLE_CREDENTIALS: '/Users/ann/keys/google.json' }],
    ['a limit', { MAX_TOKENS: '4096' }], ['a switch', { USE_TOKEN: 'true' }], ['where keys are kept', { TOKEN_STORE: 'keychain' }],
    ['a project\'s short name', { JIRA_PROJECT_KEY: 'WEB' }], ['a key\'s number', { AWS_ACCESS_KEY_ID: 'fixture-id' }],
  ])('does not take %s for a key', (_, env) => {
    const scan = scanMcpServers(cursor({ a: { command: 'a', env } }));
    expect(scan.plain_text_keys).toEqual([]);
    expect(only(scan).group).toBe('no_key');
  });

  it('knows each app\'s way to take a key from a variable', () => {
    const from = (at: Computer) => only(scanMcpServers(at)).from_variables;
    const url = 'https://a.example.com/mcp';
    expect(from(computer({ [CODEX]: `[mcp_servers.a]\nurl = "${url}"\nbearer_token_env_var = "WIKI_TOKEN"` }))).toEqual(['WIKI_TOKEN']);
    expect(from(computer({ [CODEX]: '[mcp_servers.a]\ncommand = "a"\nenv_vars = ["WIKI_TOKEN", "LANG"]' }))).toEqual(['WIKI_TOKEN']);
    expect(from(computer({ [GEMINI]: { mcpServers: { a: { httpUrl: url, headers: { 'X-Key': '$WIKI_TOKEN' } } } } }))).toEqual(['WIKI_TOKEN']);
    expect(from(cursor({ a: { url, headers: { Authorization: 'Bearer ${env:WIKI_TOKEN}' } } }))).toEqual(['WIKI_TOKEN']);
    expect(from(computer({ [VS_CODE]: { mcpServers: { a: { url, headers: { 'X-Key': '${input:wiki-key}' } } } } }))).toEqual(['wiki-key']);
  });
});

it.each([
  ['npx -y @scope/server@1.2.3 --flag', '@scope/server'],
  ['npx --package=@scope/server run-it', '@scope/server'],
  ['npx.cmd some-server@latest', 'some-server'],
  ['cmd /c npx -y some-server', 'some-server'],
  ['pnpm dlx some-server', 'some-server'],
  ['uvx --python 3.12 some-server==1.0', 'some-server'],
  ['uvx --from some-server[extra]@2.0 run-it', 'some-server'],
  ['uv tool run some-server', 'some-server'],
  ['python3 -m some_server', 'some-server'],
  ['docker run -i --rm --name x -e KEY ghcr.io/owner/server:latest stdio', 'ghcr.io/owner/server'],
  ['docker run localhost:5000/server', 'localhost:5000/server'],
  ['/opt/homebrew/bin/some-server stdio', 'some-server'],
  ['node /Users/ann/server/index.js', null],
  ['uv --directory /Users/ann/server run main.py', null],
])('knows what `%s` starts', (line, program) => {
  const [command, ...args] = line.split(' ');
  expect(programOf(command, args)).toBe(program);
});
