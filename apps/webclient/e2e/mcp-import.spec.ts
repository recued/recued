import { expect, test, type Page } from '@playwright/test';
import type { McpImportConnect, McpImportFrom, McpImportList, McpImportServer, McpSettingsFile } from '@recued/contracts';
import { HARNESS_ORIGIN } from './helpers/harness-origin.js';

/** D-418 — the MCP servers in the owner's AI apps, on Connections. The server that answers is made up here; the real one is
 *  in `backend/server/src/__tests__/d-418-import.test.ts` and `d-418-take-out.test.ts`. */

const server = (id: string, over: Partial<McpImportServer>): McpImportServer =>
  ({ id, group: 'ready', used_by: [{ app: 'Cursor', name: id, off: false }], ask_for: [], key_in_address: false, ...over });
const service = (name: string, slug: string, title: string) => ({ name, signs_in: false, packs: [{ slug, title, installed: false }] });

const LIST: McpImportList = {
  servers: [
    server('github', { service: service('GitHub', 'github-pack', 'GitHub Pack'), key_setting: 'Authorization',
      used_by: [{ app: 'Claude Code', name: 'github', off: false }, { app: 'Cursor', name: 'gh', off: false }] }),
    server('notes', { key_setting: 'NOTES_KEY' }),
    server('wiki', { group: 'needs_key', ask_for: ['WIKI_KEY'] }),
    server('time', { group: 'no_key' }),
    server('deploy', { key_setting: 'DEPLOY_KEY', used_by: [{ app: 'Claude Code', name: 'deploy', project: '/work/site', off: false }],
      in_project_files: { file: '/work/site/.mcp.json' }, runs: 'DEPLOY_KEY=… npx -y @acme/deploy-mcp --key=${DEPLOY_KEY}' }),
    server('drive', { group: 'needs_key', service: { ...service('Google Drive', 'gdrive', 'Google Drive Storage'), signs_in: true } }),
    server('recued', { group: 'stays', part_of: 'Recued' }),
  ],
  taken_out: [], found: ['Claude Code', 'Cursor'], absent: ['Codex'], unreadable: [{ app: 'Gemini CLI', file: '~/.gemini/settings.json' }],
  settings_files: [{ app: 'Cursor', path: { mac: '~/.cursor/mcp.json', windows: '%USERPROFILE%\\.cursor\\mcp.json', linux: '~/.cursor/mcp.json' } }],
};
const NOTHING_HERE: McpImportList = { ...LIST, servers: [], found: [], unreadable: [] };

/** What each connect answers with, by id: a server that is now connected, or the reason it is not. */
const ANSWERS: Record<string, McpImportServer | string> = {
  github: { ...LIST.servers[0], connected: { kind: 'api', name: 'github', display_name: 'GitHub' } },
  notes: 'It refused the keys it was given. Nothing was added to Recued.',
  wiki: { ...LIST.servers[2], connected: { kind: 'mcp', name: 'wiki', display_name: 'wiki', pack: 'made' } },
};

/** `next`: what each change to an app's settings answers with, in turn: the list after it, or why it did not work.
 *  `sent`: the files each list was asked for with. `elsewhere`: what is in them. */
type Fixture = {
  requests: object[]; list: McpImportList | null; next: (McpImportList | string)[]; sent: (readonly McpSettingsFile[])[]; elsewhere?: McpImportList;
};
const fixture = (page: Page) => page.evaluate(() => (window as unknown as { __mcpImport: Fixture }).__mcpImport);

const open = async (page: Page, list: McpImportList | null = LIST, next: Fixture['next'] = [], elsewhere?: McpImportList) => {
  await page.addInitScript(({ list, answers, next, elsewhere }) => {
    const state: Fixture = { requests: [], list, next, sent: [], elsewhere };
    Object.assign(window, { __mcpImport: state, __connectionsFixture: async (method: string, args: unknown) => {
      if (method === 'collection.connection.mcpImportList') {
        const { files } = args as McpImportFrom;
        if (files !== undefined) {
          state.sent.push(files);
          return { result: state.elsewhere };
        }
        return state.list === null ? { error: { code: 'unknown_method', message: `Unknown rpc method: ${method}` } } : { result: state.list };
      }
      if (method === 'collection.connection.mcpPackPreview') {
        return { result: { pack_slug: 'mcp-wiki-1a2b', rows: [{ op: 'read_page_1a2b3c4d', tool: 'read_page', stored: { risk: 'write', approval: 'ask' } }] } };
      }
      const [, change] = /^collection\.connection\.mcpImport(TakeOut|PutBack|Forget)$/.exec(method) ?? [];
      if (change !== undefined) {
        state.requests.push({ change, ...args as object });
        const after = state.next.shift()!;
        return typeof after === 'string' ? { error: { code: 'unavailable', message: after } } : { result: after };
      }
      if (method !== 'collection.connection.mcpImportConnect') return undefined;
      const request = args as McpImportConnect;
      state.requests.push(request);
      const answer = answers[request.id];
      if (typeof answer === 'string') return { error: { code: 'unavailable', message: answer } };
      const listed = request.files === undefined ? 'list' : 'elsewhere';
      state[listed] = { ...state[listed]!, servers: state[listed]!.servers.map(entry => (entry.id === request.id ? answer : entry)) };
      return { result: answer };
    } });
  }, { list, answers: ANSWERS, next, elsewhere });
  await page.goto(`${HARNESS_ORIGIN}/full-app-harness.html?settle_reads=1&oauth=ready&connection=webhooks#connections/others`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await card(page).locator('summary').click();
};
const card = (page: Page) => page.locator('[data-recued-connections-tool="mcp-import"]');
const row = (page: Page, name: string) => card(page).getByRole('listitem').filter({ hasText: name });

for (const width of [360, 1280]) {
  test(`connects what is ticked, one after another, and says why one was not, at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page);
    // Only the servers whose key the app already has start ticked.
    await expect(card(page).getByRole('checkbox', { checked: true })).toHaveCount(2);
    await expect(card(page).getByRole('checkbox')).toHaveCount(5);
    // One that came with a project never does, key or not: connecting it runs what someone else may have written.
    await expect(card(page).getByRole('checkbox', { name: 'deploy' })).not.toBeChecked();
    await expect(row(page, 'deploy')).toContainText('DEPLOY_KEY=… npx -y @acme/deploy-mcp --key=${DEPLOY_KEY}');
    await expect(row(page, 'deploy')).toContainText('Its settings are in /work/site/.mcp.json.');
    await expect(card(page)).toContainText('Not listed: recued (this is Recued).');
    await expect(card(page)).toContainText('Recued could not read Gemini CLI\'s settings in ~/.gemini/settings.json');

    await expect(card(page).getByLabel('WIKI_KEY')).toBeHidden();
    await card(page).getByRole('checkbox', { name: 'wiki' }).check();
    await card(page).getByLabel('WIKI_KEY').fill('made-up-wiki-key');
    await card(page).getByRole('button', { name: 'Connect 3 servers' }).click();

    await expect(card(page).getByRole('status')).toHaveText('Connected 2 of 3 servers. The rest say why not.');
    await expect(card(page).getByRole('status')).toBeFocused();
    expect((await fixture(page)).requests).toEqual([
      { id: 'github', values: {} }, { id: 'notes', values: {} }, { id: 'wiki', values: { WIKI_KEY: 'made-up-wiki-key' } },
    ]);
    await expect(row(page, 'GitHub')).toContainText('Connected as GitHub. Install its pack to use it.');
    await expect(row(page, 'notes').getByRole('alert')).toHaveText('It refused the keys it was given. Nothing was added to Recued.');
    // What failed is still ticked, so the button tries it again.
    await expect(card(page).getByRole('button', { name: 'Connect 1 server' })).toBeEnabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

    await row(page, 'wiki').getByRole('button', { name: 'Choose what it may do' }).click();
    const tools = page.locator('[data-mcp-pack-review="wiki"]');
    await expect(tools.getByRole('heading', { name: 'Tools published by “wiki”' })).toBeInViewport();
    await expect(tools).toContainText('read_page');
    await expect(tools.getByRole('button', { name: 'Install pack' })).toBeEnabled();
  });
}

test('takes a server out of one app, puts it back, and deletes the copy', async ({ page }) => {
  const [, notes, wiki] = LIST.servers;
  const at = (...own_copies: NonNullable<McpImportServer['own_copies']>): McpImportList => ({ ...LIST, servers: [{ ...notes, own_copies,
    used_by: own_copies.map(({ app }) => ({ app, name: 'notes', off: false })),
    connected: { kind: 'mcp', name: 'notes', display_name: 'notes', pack: 'made' } }, wiki] });
  const codex = { app: 'Codex', take_out: 'no_recued' } as const;
  const copy = { id: 'copy-1', app: 'Cursor', name: 'notes', taken_at: Date.UTC(2026, 11, 22, 12), back: false };
  const refused = 'Cursor has another server named notes now. Rename or remove that one in Cursor, then put this one back.';
  const both = at({ app: 'Cursor', take_out: 'ready' }, codex);
  await open(page, both, [
    { ...at(codex), taken_out: [copy] }, refused, { ...both, taken_out: [{ ...copy, back: true }] }, both,
  ]);
  const wikiKey = card(page).getByLabel('WIKI_KEY');
  await card(page).getByRole('checkbox', { name: 'wiki' }).check();
  await wikiKey.fill('made-up-wiki-key');
  await expect(row(page, 'Connected as notes')).toContainText('Codex still has its own copy, and needs it: it is not connected to Recued.');
  await expect(row(page, 'Connected as notes').getByRole('button', { name: 'Take it out of Codex' })).toHaveCount(0);

  await row(page, 'Connected as notes').getByRole('button', { name: 'Take it out of Cursor' }).click();
  await expect(card(page).getByRole('status')).toHaveText('Taken out of Cursor\'s settings. If Cursor is open, restart it.');
  await expect(card(page).getByRole('status')).toBeFocused();
  await expect(card(page).getByRole('heading', { name: 'Taken out of your AI apps' })).toBeInViewport();
  // What the owner was doing elsewhere in the list is still there.
  await expect(card(page).getByRole('checkbox', { name: 'wiki' })).toBeChecked();
  await expect(wikiKey).toHaveValue('made-up-wiki-key');

  const taken = row(page, 'Taken out of Cursor on');
  await taken.getByRole('button', { name: 'Put it back into Cursor' }).click();
  await expect(taken.getByRole('alert')).toHaveText(refused);
  await taken.getByRole('button', { name: 'Put it back into Cursor' }).click();
  await expect(card(page).getByRole('status')).toHaveText('Back in Cursor\'s settings. If Cursor is open, restart it.');

  const back = row(page, 'Cursor has it again.');
  await expect(back.getByRole('button', { name: 'Put it back into Cursor' })).toHaveCount(0);
  await back.getByRole('button', { name: 'Delete the copy' }).click();
  await expect(back.getByRole('button', { name: 'Keep it' })).toBeFocused();
  expect((await fixture(page)).requests).toHaveLength(3);
  await back.getByRole('button', { name: 'Delete for good' }).click();
  await expect(card(page).getByRole('heading', { name: 'Taken out of your AI apps' })).toHaveCount(0);
  expect((await fixture(page)).requests).toEqual([
    { change: 'TakeOut', id: 'notes', app: 'Cursor' }, { change: 'PutBack', id: 'copy-1' }, { change: 'PutBack', id: 'copy-1' },
    { change: 'Forget', id: 'copy-1' },
  ]);
});

test('is still open, and up to date, after a visit to a pack', async ({ page }) => {
  await open(page);
  await row(page, 'Google Drive').getByRole('link', { name: 'Open Google Drive Storage' }).click();
  await expect(page).toHaveURL(/#packs\/gdrive$/);
  await expect(card(page)).toHaveCount(0);
  await page.evaluate((connected) => {
    const state = (window as unknown as { __mcpImport: Fixture }).__mcpImport;
    state.list = { ...state.list!, servers: [connected] };
  }, ANSWERS.github as McpImportServer);
  await page.goBack();
  await expect(card(page).getByRole('heading', { name: 'Already connected' })).toBeVisible();
  await expect(card(page).getByRole('checkbox')).toHaveCount(0);
});

const choose = async (page: Page, name: string, text: string) => {
  const chooser = page.waitForEvent('filechooser');
  await card(page).getByRole('button', { name: 'Choose a settings file' }).click();
  await (await chooser).setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text) });
};

test('connects servers from a settings file of another computer, and keeps the file until the owner goes back', async ({ page }) => {
  const [github, notes] = LIST.servers;
  const from: McpImportList = { ...NOTHING_HERE, found: ['Claude Code'], servers: [
    github, { ...notes, runs: 'NOTES_KEY=… npx -y notes-mcp' }, server('files', { group: 'stays' }),
  ] };
  await open(page, NOTHING_HERE, [], from);
  // Nothing is set up on Recued's own computer, so this way is open.
  await expect(card(page)).toContainText('None are set up in the AI apps on the computer Recued runs on.');
  await expect(card(page).getByText('Do your AI apps run on the computer you are using now')).toBeVisible();
  await expect(row(page, 'Cursor:')).toContainText('.cursor');

  const mcpServers = { notes: { command: 'npx', args: ['-y', 'notes-mcp'], env: { NOTES_KEY: 'made-up-notes-key' } } };
  await choose(page, '.claude.json', JSON.stringify({ mcpServers, oauthAccount: { emailAddress: 'ann@example.com' } }));
  const intro = card(page).getByText('These are set up in .claude.json, on another computer.');
  await expect(intro).toBeFocused();
  const files = [{ name: '.claude.json', text: JSON.stringify({ mcpServers, projects: {} }) }];
  expect((await fixture(page)).sent).toEqual([files]);
  await expect(row(page, 'notes')).toContainText('Connecting it runs this on Recued\'s computer:NOTES_KEY=… npx -y notes-mcp');
  await expect(card(page)).toContainText('Not listed: files (it needs something on that computer).');

  await card(page).getByRole('checkbox', { name: 'notes' }).uncheck();
  await card(page).getByRole('button', { name: 'Connect 1 server' }).click();
  await expect(card(page).getByRole('status')).toHaveText('Connected 1 server.');
  expect((await fixture(page)).requests).toEqual([{ id: 'github', values: {}, files }]);

  // The next step is on the pack's page. The list is still this one after it.
  await row(page, 'GitHub').getByRole('link', { name: 'Install GitHub Pack' }).click();
  await expect(card(page)).toHaveCount(0);
  await page.goBack();
  await expect(intro).toBeVisible();
  await expect(row(page, 'GitHub')).toContainText('Connected as GitHub.');
  expect((await fixture(page)).sent).toEqual([files, files]);

  await card(page).getByRole('button', { name: 'Back to the apps on Recued\'s computer' }).click();
  await expect(card(page)).toContainText('None are set up in the AI apps on the computer Recued runs on.');
  await expect(card(page).getByRole('button', { name: 'Back to the apps on Recued\'s computer' })).toHaveCount(0);
  expect((await fixture(page)).sent).toHaveLength(2);
});

test('says why a file cannot be used, and takes the next one', async ({ page }) => {
  await open(page, NOTHING_HERE, [], { ...NOTHING_HERE, unreadable: [{ app: 'Cursor', file: 'mcp.json' }] });
  await choose(page, 'photo.json', 'x'.repeat(4_000_000));
  await expect(card(page).getByRole('alert')).toHaveText('photo.json is too large to be an AI app\'s settings.');
  expect((await fixture(page)).sent).toEqual([]);
  await choose(page, 'mcp.json', '{');
  await expect(card(page).getByText('Recued could not read Cursor\'s settings in mcp.json, so nothing from it is listed.')).toBeFocused();
  // The same file again, after a change, takes its place. Another app's file is added.
  await choose(page, 'mcp.json', '{"mcpServers":{}}');
  await choose(page, 'config.toml', '[mcp_servers]');
  await expect.poll(async () => (await fixture(page)).sent.map(files => files.map(({ name, text }) => `${name} ${text}`))).toEqual([
    ['mcp.json {'], ['mcp.json {"mcpServers":{},"projects":{}}'], ['mcp.json {"mcpServers":{},"projects":{}}', 'config.toml [mcp_servers]'],
  ]);
});

test.describe('on a phone', () => {
  test.use({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });

  test('says where to choose the file', async ({ page }) => {
    await open(page, NOTHING_HERE);
    await expect(card(page).getByText('Open Recued in a browser on that computer to choose the file.')).toBeVisible();
    await expect(card(page).getByRole('button', { name: 'Choose a settings file' })).toHaveCount(0);
  });
});

test('asks for a newer server when this one has no such list', async ({ page }) => {
  await open(page, null);
  await expect(card(page).getByRole('alert')).toHaveText('This needs a newer Recued server. Update your server, then try again.');
  await expect(card(page).getByRole('button', { name: 'Look again' })).toBeVisible();
});
