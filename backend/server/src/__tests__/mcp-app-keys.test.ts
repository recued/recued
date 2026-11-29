/** The contract keys Recued keeps for apps that start `recued --mcp` and cannot
 *  pass one (`mcp-app-keys.ts`), and the apps it has seen start.
 *
 *  ⛔ The case this exists for: an app that loads Recued as a plugin starts the
 *  server with an environment of its own — Codex passes PLUGIN_DATA and a few
 *  basics, never RECUED_MCP_TOKEN — so the only key such an app can have is one
 *  the owner saved with `recued mcp-key set`, for it or for every app.
 *
 *  The server's local door applies these rows, with the checks the server makes
 *  on a key (`d-411-local-mcp-door.test.ts`, slice 2). Until D-411 slice 5 the
 *  standalone copy applied them itself (`resolveStdioMcpKey`, deleted). */

import { homedir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';

import {
  EVERY_APP,
  createMcpAppKeyStore,
  displayMcpAppName,
  mcpAppNameProblem,
  mcpAppOfStart,
  normalizeMcpAppName,
} from '../mcp-app-keys.js';
import { createChatInboundTokenStore, ensureChatInboundTokenSchema } from '../storage/chat-inbound-token-store.js';

const CODEX = '/Users/ann/.codex/plugins/data/agent-plugins/06f2ff51';
const CURSOR = '/Users/ann/.cursor/plugins/data/recued';

const realm = () => {
  const db = new Database(':memory:');
  ensureChatInboundTokenSchema(db);
  const tokens = createChatInboundTokenStore(db);
  const appKeys = createMcpAppKeyStore(db);
  const issue = (label: string, bearer: string) => tokens.issueToken({
    value: { label, grants: { recued_listRecipes: true }, concurrency_tier: 3, chat_mode: null },
    now: 1,
    bearer_plaintext: bearer,
  }).record;
  /** What the door records for a start: the app the pipe names (`mcpAppOfStart`). */
  const start = (env: NodeJS.ProcessEnv, args: string[] = ['--mcp'], now = 100): string | null => {
    const { app } = mcpAppOfStart(args, env);
    if (app !== null) appKeys.noteStarted(app, now);
    return app;
  };
  return { db, tokens, appKeys, issue, start };
};

describe('which saved key an app gets', () => {
  const appOf = (env: NodeJS.ProcessEnv, args: string[] = ['--mcp']) => mcpAppOfStart(args, env).app;

  it('⛔ an app with its own key gets it, and an app without one gets the key for every app', () => {
    const r = realm();
    const codex = r.issue('Codex', 'recued_codex_key');
    const personal = r.issue('Personal', 'recued_personal_key');
    r.appKeys.save(CODEX, codex.token_id, 10);
    r.appKeys.save(EVERY_APP, personal.token_id, 10);

    expect(r.appKeys.keyFor(appOf({ PLUGIN_DATA: CODEX }))).toEqual({ token_id: codex.token_id, for: 'app' });
    expect(r.appKeys.keyFor(appOf({ PLUGIN_DATA: CURSOR }))).toEqual({ token_id: personal.token_id, for: 'every_app' });
    // An app that names itself nowhere still gets the key for every app.
    expect(r.appKeys.keyFor(appOf({}))).toEqual({ token_id: personal.token_id, for: 'every_app' });
  });

  it('⛔ with no key anywhere there is none', () => {
    const r = realm();
    expect(r.appKeys.keyFor(appOf({ PLUGIN_DATA: CODEX }))).toBeNull();
    expect(r.appKeys.keyFor(null)).toBeNull();
  });

  it("⛔ an app's own key stands even revoked: the key for every app does not stand in for it", () => {
    const r = realm();
    const codex = r.issue('Codex', 'recued_codex_key');
    const personal = r.issue('Personal', 'recued_personal_key');
    r.appKeys.save(CODEX, codex.token_id, 10);
    r.appKeys.save(EVERY_APP, personal.token_id, 10);
    r.tokens.revokeToken({ token_id: codex.token_id, now: 50 });
    // The door then refuses it (`saved_key_unusable`), never Personal.
    expect(r.appKeys.keyFor(CODEX)).toEqual({ token_id: codex.token_id, for: 'app' });
  });

  it('a placeholder the app did not fill in names no app, and says it was ignored', () => {
    expect(mcpAppOfStart(['--mcp', '--app', '${PLUGIN_DATA}'], {})).toEqual({
      app: null, problem: '--app is a placeholder the app did not fill in',
    });
    const r = realm();
    r.start({}, ['--mcp', '--app', '${PLUGIN_DATA}']);
    expect(r.appKeys.list()).toEqual([]);
  });
});

describe('the apps Recued has seen', () => {
  it('records each start, and a start never touches a saved key', () => {
    const r = realm();
    const codex = r.issue('Codex', 'recued_codex_key');
    r.appKeys.save(CODEX, codex.token_id, 10);
    r.start({ PLUGIN_DATA: CODEX }, ['--mcp'], 200);
    r.start({}, ['--mcp', '--app', 'claude-code'], 300);
    // `--app` beats PLUGIN_DATA.
    r.start({ PLUGIN_DATA: CURSOR }, ['--mcp', '--app', 'claude-code'], 400);

    expect(r.appKeys.list()).toEqual([
      { app: 'claude-code', token_id: null, saved_at: null, last_started_at: 400 },
      { app: CODEX, token_id: codex.token_id, saved_at: 10, last_started_at: 200 },
    ]);
  });

  it('lists the key for every app first, and removes a row with its key', () => {
    const r = realm();
    const codex = r.issue('Codex', 'recued_codex_key');
    r.start({ PLUGIN_DATA: CODEX });
    r.appKeys.save(EVERY_APP, codex.token_id, 20);
    expect(r.appKeys.list()[0]?.app).toBe(EVERY_APP);

    expect(r.appKeys.remove(CODEX)).toBe(true);
    expect(r.appKeys.remove(CODEX)).toBe(false);
    expect(r.appKeys.keyFor(CODEX)).toEqual({ token_id: codex.token_id, for: 'every_app' });
    expect(r.appKeys.remove(EVERY_APP)).toBe(true);
    expect(r.appKeys.keyFor(CODEX)).toBeNull();
  });
});

describe('naming an app', () => {
  it('spells a folder one way, so a name copied from the list reaches the same app', () => {
    const home = homedir();
    const folder = join(home, '.codex', 'plugins', 'data', 'x');
    expect(displayMcpAppName(folder)).toBe(join('~', '.codex', 'plugins', 'data', 'x'));
    expect(normalizeMcpAppName(displayMcpAppName(folder))).toBe(folder);
    expect(normalizeMcpAppName(`${folder}/`)).toBe(folder);
    expect(normalizeMcpAppName('  claude-code ')).toBe('claude-code');
    expect(mcpAppOfStart([], { PLUGIN_DATA: `${folder}/` })).toEqual({ app: folder, problem: null });
    expect(mcpAppOfStart([], { PLUGIN_DATA: '  ' })).toEqual({ app: null, problem: null });
  });

  it('refuses a name that could not be an app', () => {
    expect(mcpAppNameProblem(EVERY_APP)).toBe('is the name kept for every app');
    expect(mcpAppNameProblem('claude\ncode')).toMatch(/line break/);
    expect(mcpAppNameProblem('x'.repeat(1025))).toMatch(/longer than 1024/);
    expect(mcpAppNameProblem('claude-code')).toBeNull();
  });
});
