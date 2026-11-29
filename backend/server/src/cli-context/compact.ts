/** D-403 slice 3 — `recued compact`: give the space that deletes freed inside the database back to
 *  the disk, with the server stopped.
 *
 *  The owner, 2026-11-27: compacting is *"a command, because restart has a problem it is conflicting
 *  with update"*. So it never runs at a restart: the owner stops the server, runs this, and starts
 *  it again. For the whole run it holds the install's update lease, which an update and a server's
 *  boot both refuse to start under; an install without a lease (a source checkout, an image) holds
 *  the server's own instance lock on the server's port instead. The work and its checks are in
 *  `storage/compact-database.ts`.
 *
 *  ⚠ A keyfile sealed with a passphrase needs it, as the server does: from RECUED_IDENTITY_PASSPHRASE
 *  (or the file RECUED_IDENTITY_PASSPHRASE_FILE names) when the shell has it, else asked for once,
 *  never echoed, never from argv. */
import { dirname, join, resolve } from 'node:path';
import type { BootTrace } from '../cli/boot-trace.js';
import { getArg, getFlag } from '../cli/parse.js';
import { promptSecret } from '../cli/password-prompt.js';
import { resolveBindPort } from '../cli/resolve-bind-port.js';
import { resolveDatabaseKeyFromServerFiles } from '../database-encryption.js';
import { readIdentityPassphrase } from '../identity/passphrase-env.js';
import { createInstanceLock, liveServerHolding, LockHeldError } from '../lifecycle/instance-lock.js';
import { processStartIdentity } from '../lifecycle/process-identity.js';
import { openApplicationDatabase } from '../open-application-database.js';
import { openDatabase } from '../open-database.js';
import { runningAsPackagedBinary } from '../packaged-binary.js';
import { resolveRealmDbPath } from '../realm-db-path.js';
import { osFreeBytes } from '../storage/disk-free.js';
import { compactDatabase, CompactRefusedError } from '../storage/compact-database.js';
import { resolveDistributionChannel, SELF_APPLY_CHANNELS, updateLeasePathForInstall } from '../update/install-paths.js';
import { acquireUpdateLease, UpdateLeaseHeldError } from '../update/update-lease.js';

export interface CompactProfileOptions {
  args: string[];
  bootTrace?: BootTrace;
  env?: NodeJS.ProcessEnv;
  out?: (line: string) => void;
  /** Injectable so a test needs no TTY. */
  readSecret?: (prompt: string) => Promise<string>;
}

const megabytes = (bytes: number): string => (bytes >= 1024 ** 3
  ? `${(bytes / 1024 ** 3).toFixed(2)} GB`
  : `${(bytes / 1024 ** 2).toFixed(1)} MB`);

/** The lease, or the instance lock where the install has none. Refused while an update holds it. */
const holdInstall = (env: NodeJS.ProcessEnv, args: string[], dbPath: string) => (): (() => void) => {
  const leasePath = updateLeasePathForInstall(env, runningAsPackagedBinary);
  if (SELF_APPLY_CHANNELS.has(resolveDistributionChannel(env)) && leasePath !== null) {
    try {
      const lease = acquireUpdateLease({ leasePath, operation: 'compact', identify: processStartIdentity });
      return () => lease.release();
    } catch (error) {
      if (error instanceof UpdateLeaseHeldError) {
        throw new CompactRefusedError('update_running',
          `An update or another compaction is running on this install (pid ${String(error.holder.pid)}, `
          + `${error.holder.operation}). Run \`recued compact\` once it has finished.`);
      }
      throw error;
    }
  }
  const lock = createInstanceLock({ lockPath: join(dirname(resolve(dbPath)), 'recued-server.lock') });
  try {
    lock.claim({ boot_at: Date.now(), bind_port: resolveBindPort({ args, env }) });
  } catch (error) {
    if (error instanceof LockHeldError) {
      throw new CompactRefusedError('server_running',
        `The server is running on this database (pid ${String(error.holder.pid)}). Stop it first with \`recued stop\`, then compact.`);
    }
    throw error;
  }
  return () => lock.release();
};

export async function runCompactProfile(options: CompactProfileOptions): Promise<void> {
  const env = { ...(options.env ?? process.env) };
  const out = options.out ?? ((line: string) => process.stdout.write(`${line}\n`));
  const ask = options.readSecret ?? (async (prompt: string) => (await promptSecret(prompt)).trim());
  const dbPath = resolveRealmDbPath(getArg(options.args, 'db') ?? env.DB_PATH);
  const keepOld = getFlag(options.args, 'keep-old');

  out('');
  out(`Compacting ${dbPath}`);
  out('  Deletes free space inside the database, which Recued fills before the file grows again.');
  out('  This writes a compacted copy, checks it, and swaps it in, giving that space back to the disk.');
  out('  Nothing is deleted: the copy holds every row. Updates and server starts wait until it is done.');
  out('');

  /** The realm's key; asks for the keyfile's passphrase once when the shell does not carry it. */
  const resolveKey = async (): Promise<Uint8Array | null> => {
    try {
      return await resolveDatabaseKeyFromServerFiles(dbPath, { env });
    } catch (error) {
      if (readIdentityPassphrase(env) || !/sealed with a passphrase/u.test(error instanceof Error ? error.message : '')) throw error;
      env.RECUED_IDENTITY_PASSPHRASE = await ask('Keyfile passphrase: ');
      return resolveDatabaseKeyFromServerFiles(dbPath, { env });
    }
  };

  options.bootTrace?.mark('compact-start');
  try {
    const result = await compactDatabase({
      dbPath,
      // ⛔ Not this process: on an install without a lease the hold IS the server's lock, claimed by
      // this command, and the check after taking it must not read that as a server.
      serverHolding: () => { const holder = liveServerHolding(dbPath); return holder && holder.pid !== process.pid ? holder : null; },
      hold: holdInstall(env, options.args, dbPath),
      resolveKey,
      open: (path) => openApplicationDatabase({ dbPath: path, env }),
      openWithKey: (path, key) => openDatabase(path, { databaseKey: key, readonly: true, writeLockWarning: false }),
      freeBytes: (dir) => { try { return osFreeBytes(dir); } catch { return null; } },
      keepOld,
      log: (line) => out(`  ${line}`),
    });
    out('');
    if (!result.compacted) {
      out(`✔ Nothing to give back: ${megabytes(result.free_bytes)} of the ${megabytes(result.before_bytes)} database is free inside it.`);
      return;
    }
    out(`✔ Compacted: ${megabytes(result.before_bytes)} → ${megabytes(result.after_bytes)} `
      + `(${megabytes(Math.max(0, result.before_bytes - result.after_bytes))} given back to the disk).`);
    if (result.kept_old) out(`  The original is kept at ${result.kept_old}; delete it once the server starts cleanly.`);
    out('  Start the server again when you are ready.');
  } catch (error) {
    if (error instanceof CompactRefusedError) {
      console.error(`\n✘ ${error.message}\n`);
      process.exitCode = 1;
      return;
    }
    throw error;
  }
}
