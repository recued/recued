/** D-425 § 3 — the public port, put together from the parts the server uses: the
 *  names and the certificates in the database, and the coordinator with the
 *  empty certificate holder of production.
 *
 *  ⛔ Until 2026-12-25 no server answered over https at all: the port asked an
 *  empty holder whether to speak it, and after a restart the store found no
 *  certificate it had not stored itself. Both passed every test, because each
 *  part was tested with what it was handed. */

import Database from 'better-sqlite3';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { afterEach, describe, expect, it } from 'vitest';
import { PATH_ROLES, type PathResolution, type PathRole } from '@recued/contracts';
import { createCertChainHolder } from '@recued/server-tls';
import { selfSigned } from '../../../../packages/server-tls/src/__tests__/helpers/self-signed.js';
import { createHostnameSniBindingLookup } from '../hostname/sni-dispatch.js';
import {
  createProductionPathListenerCoordinator,
  type ProductionPathListenerCoordinator,
} from '../network/path-listener-coordinator.js';
import { createHostnameRegistryStore } from '../storage/hostname-registry.js';
import { createNodeTlsVerifiers } from '../tls/cert-verifiers.js';
import { createSqliteTlsDomainStore, ensureTlsDomainSchema } from '../tls/domain-store.js';

const NAME = 'shop.example.test';
const own = selfSigned(NAME);

const onlyHealth = (): Record<PathRole, PathResolution> =>
  Object.fromEntries(PATH_ROLES.map((role) => [role, { lan: false, public: role === 'health' }])) as
    Record<PathRole, PathResolution>;

const running: ProductionPathListenerCoordinator[] = [];
afterEach(async () => { await Promise.all(running.splice(0).map((one) => one.stop())); });

/** One start of the server on this database. */
const start = async (db: Database.Database) => {
  const names = createHostnameRegistryStore(db);
  const certificates = createSqliteTlsDomainStore({
    db, getKey: () => new Uint8Array(32).fill(9), verifiers: createNodeTlsVerifiers(), acceptSelfSigned: true,
  });
  let port = 0;
  const coordinator = createProductionPathListenerCoordinator({
    handlers: { health: (_req, res) => { res.end('ok'); } },
    upgradeHandlers: {},
    cert_chain: createCertChainHolder(null),
    hostname_binding_lookup: createHostnameSniBindingLookup(names),
    tls_domain_lookup: (name) => certificates.lookup(name),
    tls_domain_prepare: (name) => certificates.prepare(name),
    lan_port: 0,
    public_port: 0,
    on_applied: (statuses) => { port = statuses.find((one) => one.listener === 'public')!.port; },
  });
  running.push(coordinator);
  await coordinator.apply({ resolution: onlyHealth(), bind_addresses: { lan: '127.0.0.1', public: '127.0.0.1' } });
  return { names, certificates, port };
};

const visit = (port: number, secure: boolean): Promise<string> => new Promise((resolve, reject) => {
  const req = (secure ? httpsRequest : httpRequest)({
    host: '127.0.0.1', port, path: '/health', agent: false, headers: { host: NAME },
    ...(secure ? { servername: NAME, ca: own.cert_pem } : {}),
  }, (res) => {
    let text = '';
    res.setEncoding('utf8');
    res.on('data', (part: string) => { text += part; });
    res.on('end', () => resolve(`${String(res.statusCode)} ${text}`));
  });
  req.on('error', reject);
  req.end();
});

const newDatabase = (): Database.Database => {
  const db = new Database(':memory:');
  ensureTlsDomainSchema(db);
  return db;
};
const NAMED = {
  hostname: NAME, server_identity_id: 'server-1', cert_source: 'byo_uploaded',
  ownership_status: 'verified', enabled: true,
} as const;
const CERTIFICATE = { domain: NAME, ...own, source: 'byo_upload' } as const;

describe('the public port of a server that holds a certificate', () => {
  it('answers over https from the moment the certificate is stored', async () => {
    const it_ = await start(newDatabase());
    it_.names.upsert(NAMED);
    await expect(visit(it_.port, true)).rejects.toThrow();
    await it_.certificates.upload(CERTIFICATE);
    expect(await visit(it_.port, true)).toBe('200 ok');
    expect(await visit(it_.port, false)).toBe('200 ok');
  });

  it('answers the first visitor after a restart over https', async () => {
    const db = newDatabase();
    const before = await start(db);
    before.names.upsert(NAMED);
    await before.certificates.upload(CERTIFICATE);

    const after = await start(db);
    expect(await visit(after.port, true)).toBe('200 ok');
  });

  it('closes a name that is switched off, though its certificate is there', async () => {
    const it_ = await start(newDatabase());
    it_.names.upsert(NAMED);
    await it_.certificates.upload(CERTIFICATE);
    it_.names.setEnabled(NAME, false);
    await expect(visit(it_.port, true)).rejects.toThrow();
  });
});
