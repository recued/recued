/** D-418 — the web app asks the real server for the list, which reads the settings files on its computer, and for changes. */

import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { createTakenOutStore } from '../mcp-scan/taken-out-store.js';
import type { PackInstallRpcDeps } from '../pack-install-handler.js';
import { createClientTokenStore } from '../pairing/client-tokens.js';
import { startServer } from '../server.js';
import { createConnectionStore } from '../storage/connection-store.js';

it('lists the servers, and answers a connect and what is done to an app\'s settings', async () => {
  const home = mkdtempSync(join(tmpdir(), 'd-418-home-'));
  mkdirSync(join(home, '.cursor'));
  writeFileSync(join(home, '.cursor/mcp.json'), JSON.stringify({ mcpServers: {
    github: { url: 'https://api.githubcopilot.com/mcp/', headers: { Authorization: 'Bearer made-up-key-one' } },
  } }));
  vi.stubEnv('HOME', home);
  const db = new Database(':memory:');
  const clientTokens = createClientTokenStore(db, { argon2_params: { t: 1, m: 8, p: 1 } });
  const server = await startServer(0, {
    clientTokens, connectionDeps: { store: createConnectionStore(db) }, packInstallDeps: { recipeStore: {} } as PackInstallRpcDeps,
    mcpTakeOutDeps: {
      appKeys: { sent: () => null, saved: () => null, packsOf: () => new Set() },
      takenOut: createTakenOutStore(db, () => new Uint8Array(32).fill(7)),
    },
  });
  const { token_id, bearer } = await clientTokens.issue({ client_kind: 'webclient', metadata: { instance_id: 'owner' } });
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws?token=${encodeURIComponent(`${token_id}.${bearer}`)}`);
  const ask = (method: string, args: object) => new Promise<{ request_id?: string; result?: unknown; error?: unknown }>((resolve) => {
    ws.on('message', (raw) => {
      const reply = JSON.parse(raw.toString()) as { request_id?: string; result?: unknown; error?: unknown };
      if (reply.request_id === method) resolve(reply);
    });
    ws.send(JSON.stringify({ type: 'rpc', request_id: method, method, args }));
  });
  try {
    await once(ws, 'open');
    expect((await ask('collection.connection.mcpImportList', {})).result)
      .toMatchObject({ servers: [{ group: 'ready', service: { name: 'GitHub' }, used_by: [{ app: 'Cursor' }] }], taken_out: [] });
    const nothing = { id: 'no-such-server', app: 'Cursor' };
    for (const change of ['Connect', 'TakeOut', 'PutBack']) {
      expect((await ask(`collection.connection.mcpImport${change}`, nothing)).error).toMatchObject({ code: 'not_found' });
    }
    expect((await ask('collection.connection.mcpImportForget', nothing)).result).toMatchObject({ taken_out: [] });
  } finally {
    ws.terminate();
    await server.close();
    db.close();
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  }
});
