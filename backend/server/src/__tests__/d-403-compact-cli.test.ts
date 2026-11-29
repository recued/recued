/** D-403 slice 3 — `recued compact`, the command (`cli-context/compact.ts`).
 *
 *  The owner, 2026-11-27: compacting is *"a command, because restart has a problem it is conflicting
 *  with update"*. Driven over a real realm in a temporary folder, on an install with no update lease
 *  (a source checkout), where the command holds the server's own instance lock instead. */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { runCompactProfile } from '../cli-context/compact.js';
import { processStartIdentity } from '../lifecycle/process-identity.js';
import { openDatabase } from '../open-database.js';
import { SERVER_RPC_METHODS } from '@recued/contracts';
import { classifyBootProfile } from '../cli/boot-trace.js';

const dirs: string[] = [];
const children: ChildProcess[] = [];
afterEach(() => {
  process.exitCode = 0;
  for (const child of children.splice(0)) child.kill('SIGKILL');
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const realm = async (): Promise<string> => {
  const dir = mkdtempSync(join(tmpdir(), 'recued-compact-cli-'));
  dirs.push(dir);
  const path = join(dir, 'recued-server.db');
  const db = await openDatabase(path, { databaseKey: null, writeLockWarning: false });
  db.exec('CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)');
  const insert = db.prepare('INSERT INTO notes (body) VALUES (?)');
  db.transaction(() => { for (let i = 0; i < 3000; i++) insert.run('x'.repeat(1000)); })();
  db.exec('DELETE FROM notes WHERE id > 100');
  db.close();
  return path;
};

const run = async (path: string) => {
  const lines: string[] = [];
  await runCompactProfile({ args: ['compact', '--db', path], env: { RECUED_DISTRIBUTION_CHANNEL: 'source', PORT: '7999' },
    out: (line) => lines.push(line) });
  return lines.join('\n');
};

describe('recued compact', () => {
  it('is its own command, and an AI app has no way to reach it', () => {
    expect(classifyBootProfile({ subcommand: 'compact', version: false, help: false, mcp: false })).toBe('compact');
    // Not an rpc at all: only a person at the server's own terminal runs it.
    expect(SERVER_RPC_METHODS.some((method: string) => method.includes('compact'))).toBe(false);
  });

  it('compacts a stopped realm, says what it gave back, and leaves the server\'s lock free again', async () => {
    const path = await realm();
    const before = statSync(path).size;
    const out = await run(path);
    expect(out).toMatch(/✔ Compacted: .* given back to the disk\)\./u);
    expect(statSync(path).size).toBeLessThan(before / 4);
    expect(existsSync(join(path, '..', 'recued-server.lock'))).toBe(false);
    expect(process.exitCode ?? 0).toBe(0);
  });

  it('refuses while a server holds the realm, and changes nothing', async () => {
    const path = await realm();
    const before = statSync(path).size;
    // A live server's lock, held by another process (a server is never the command's own process).
    const server = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)'], { stdio: 'ignore' });
    children.push(server);
    await new Promise((resolve) => server.once('spawn', resolve));
    writeFileSync(join(path, '..', 'recued-server.lock'), JSON.stringify({ pid: server.pid, boot_at: Date.now(), bind_port: 7999,
      proc_start: processStartIdentity(server.pid!) ?? undefined }));
    const out = await run(path);
    expect(out).not.toMatch(/✔/u);
    expect(process.exitCode).toBe(1);
    expect(statSync(path).size).toBe(before);
  });
});
