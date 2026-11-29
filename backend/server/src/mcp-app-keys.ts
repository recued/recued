/** Contract keys Recued keeps for the AI apps that start `recued --mcp`.
 *
 *  ⛔⛔ AN APP THAT LOADS RECUED AS A PLUGIN HAS NO WAY TO HAND IT A KEY. An
 *  Agent Plugins 1.0 package may carry no secret in its MCP config, and an app
 *  may start the server with an environment of its own choosing: Codex 0.164
 *  passes PATH, HOME, PLUGIN_ROOT, PLUGIN_DATA and a few more, never
 *  RECUED_MCP_TOKEN, whatever the owner's shell or Codex's config says (verified
 *  2026-10-29). So the owner gives the key to Recued instead (`recued mcp-key
 *  set`), for one app or for every app, and the server's local MCP door looks it
 *  up for a `recued --mcp` start with none of its own (D-411 slice 2).
 *
 *  An app is named by `--app <name>` in its config, else by the folder its
 *  plugin host gives the plugin (`PLUGIN_DATA`: one per installed plugin, kept
 *  across plugin updates, Agent Plugins 1.0 §9.1). Its own key comes first,
 *  then the key for every app, then nothing — D-228: no contract, no tools.
 *
 *  ⚠ A NAME IS NOT AN IDENTITY. Any program running as this user can start
 *  `recued --mcp` under any name. A saved key decides which contract each app is
 *  offered; it does not stop one local program posing as another, any more than
 *  a key in an app's config file did.
 *
 *  🔑 Only the key's id is stored. The bearer is used for nothing but finding
 *  its record, so the id is all a later start needs, and a copy of this table is
 *  no use at the HTTP door, which asks for the key itself.
 *
 *  Here, not in `cli-context/`: the server's local door and `recued mcp-key`
 *  both use it, and a profile may load only its own context module
 *  (`bin-router.test.ts`, the profile boundary). */

import type Database from 'better-sqlite3';
import { EVERY_APP } from './mcp-app-name.js';

export {
  EVERY_APP,
  MCP_APP_NAME_MAX_LENGTH,
  displayMcpAppName,
  mcpAppNameProblem,
  mcpAppOfStart,
  normalizeMcpAppName,
} from './mcp-app-name.js';

export interface McpAppKeyRow {
  /** The app's name or folder, or `EVERY_APP`. */
  app: string;
  /** The saved contract key's id; null for an app that started with none saved. */
  token_id: string | null;
  saved_at: number | null;
  /** The last time this app started `recued --mcp`. Never set for `EVERY_APP`. */
  last_started_at: number | null;
}

export interface McpAppKeyStore {
  /** The key `app` is offered: its own, else the key for every app. */
  keyFor(app: string | null): { token_id: string; for: 'app' | 'every_app' } | null;
  /** Record that `app` started, so `recued mcp-key set` can offer it. */
  noteStarted(app: string, now: number): void;
  save(app: string, token_id: string, now: number): void;
  /** Remove `app`'s row: its key and its place in the list. True when there was one. */
  remove(app: string): boolean;
  /** The key for every app first, then the apps, the most recently started first. */
  list(): McpAppKeyRow[];
}

/** One row per app, each written by one statement, so apps starting at the same
 *  moment never overwrite each other's rows. */
export const createMcpAppKeyStore = (db: Database.Database): McpAppKeyStore => {
  db.exec(`CREATE TABLE IF NOT EXISTS mcp_app_keys (
    app             TEXT PRIMARY KEY,
    token_id        TEXT,
    saved_at        INTEGER,
    last_started_at INTEGER
  )`);
  const keyStmt = db.prepare(`SELECT token_id FROM mcp_app_keys WHERE app = ? AND token_id IS NOT NULL`);
  const startedStmt = db.prepare(`INSERT INTO mcp_app_keys (app, last_started_at) VALUES (?, ?)
    ON CONFLICT (app) DO UPDATE SET last_started_at = excluded.last_started_at`);
  const saveStmt = db.prepare(`INSERT INTO mcp_app_keys (app, token_id, saved_at) VALUES (?, ?, ?)
    ON CONFLICT (app) DO UPDATE SET token_id = excluded.token_id, saved_at = excluded.saved_at`);
  const removeStmt = db.prepare(`DELETE FROM mcp_app_keys WHERE app = ?`);
  const listStmt = db.prepare(`SELECT app, token_id, saved_at, last_started_at FROM mcp_app_keys
    ORDER BY app = '${EVERY_APP}' DESC, last_started_at DESC, app`);
  const tokenOf = (app: string): string | null =>
    (keyStmt.get(app) as { token_id: string } | undefined)?.token_id ?? null;
  return {
    keyFor(app) {
      const own = app === null ? null : tokenOf(app);
      if (own !== null) return { token_id: own, for: 'app' };
      const every = tokenOf(EVERY_APP);
      return every === null ? null : { token_id: every, for: 'every_app' };
    },
    noteStarted(app, now) {
      startedStmt.run(app, now);
    },
    save(app, token_id, now) {
      saveStmt.run(app, token_id, now);
    },
    remove(app) {
      return removeStmt.run(app).changes > 0;
    },
    list() {
      return listStmt.all() as McpAppKeyRow[];
    },
  };
};
