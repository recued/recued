/** Only the paired Workshop installer on this computer may register a staff
 * page. Every installation gets a fresh local TLS key. A process taking over
 * its old port cannot receive a phone's credentials or serve a new page. */
import { createHmac, randomBytes } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  canBindHostname, isProgramPort, isStaffWord, normalizeHostname, RpcError,
  type StaffProgram, type StaffProgramRemoveInput, type StaffProgramSetInput,
} from '@recued/contracts';
import type { HostnameRegistryStore } from './hostname-registry.js';

export const createStaffProgramStore = (
  db: Database.Database, names: Pick<HostnameRegistryStore, 'get'>, pepper: () => Buffer,
) => {
  db.exec(`CREATE TABLE IF NOT EXISTS workshop_staff (
    hostname TEXT NOT NULL, word TEXT NOT NULL, port INTEGER NOT NULL,
    id TEXT NOT NULL UNIQUE, nonce TEXT NOT NULL, PRIMARY KEY (hostname, word)
  )`);
  const rows = db.prepare<[], StaffProgram>('SELECT hostname, word, port, id FROM workshop_staff');
  const find = db.prepare<[string, string], StaffProgram & { nonce: string }>(
    'SELECT * FROM workshop_staff WHERE hostname = ? AND word = ?');
  const add = db.prepare(`INSERT OR IGNORE INTO workshop_staff (hostname, word, port, id, nonce)
    SELECT ?, ?, ?, ?, ? WHERE (SELECT count(*) FROM workshop_staff) < 20`);
  const drop = db.prepare('DELETE FROM workshop_staff WHERE hostname = ? AND word = ? AND id = ?');
  const validName = (hostname: string) => {
    const row = names.get(hostname);
    return !!row && canBindHostname(row) && row.cert_fingerprint !== undefined && row.program_port === undefined;
  };
  const check = (input: StaffProgramRemoveInput) => {
    if (!isStaffWord(input?.word) || typeof input.hostname !== 'string' || normalizeHostname(input.hostname) !== input.hostname
      || typeof input.id !== 'string' || !/^[a-f0-9]{32}$/.test(input.id)) {
      throw new RpcError('bad_request', 'Invalid staff application address or installation.', 400);
    }
  };
  const keyFor = (nonce: string) => createHmac('sha256', pepper()).update('workshop-staff-tls-v1:').update(nonce).digest('hex');
  return {
    list: () => rows.all(),
    any: () => rows.all().some(({ hostname }) => validName(hostname)),
    target: (hostname: string, word: string) => {
      const row = find.get(hostname, word);
      if (!row || !validName(hostname)) return null;
      return { port: row.port, secret: keyFor(row.nonce), id: row.id };
    },
    add: (input: StaffProgramSetInput, ownPorts: readonly number[]) => {
      check(input);
      const { hostname, word, id, port } = input;
      if (!validName(hostname) || !isProgramPort(port) || ownPorts.includes(port)) {
        throw new RpcError('bad_request', 'Choose an active Recued name and a separate Workshop port.', 400);
      }
      const nonce = randomBytes(32).toString('hex');
      const secret = keyFor(nonce);
      if (!add.run(hostname, word, port, id, nonce).changes) {
        throw new RpcError('bad_request', 'This staff path is taken or the list is full.', 409);
      }
      return secret;
    },
    remove: (input: StaffProgramRemoveInput) => {
      check(input);
      return drop.run(input.hostname, input.word, input.id).changes === 1;
    },
    disableAll: () => db.prepare('DELETE FROM workshop_staff').run().changes,
  };
};

export type StaffProgramStore = ReturnType<typeof createStaffProgramStore>;
